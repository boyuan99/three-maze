// The tasks the mazes come with, in the declarative form of format 1.0 (ADR-0005 F1, F5): a few
// states that a neuroscientist can read and change in the Task workspace. All follow the example of
// ADR-0005 F1: a trial ends with the reward, then the display is blank and running has no effect for a
// fixed time while the animal is put back to the start, and the next trial begins.
import type { Action, Block, Id, State, Task, Transition, Variable } from '../../experiment/types.ts'
import { integer, is, toggle } from './parameters.ts'
import type { Condition } from './types.ts'

const SECTION = 'Task'

/** The parameters of a task; `when` is what must hold besides for the task to make sense. */
export const taskFields = (help: string, when: readonly Condition[] = []) => ({
  task: toggle('Task', help, true, { section: SECTION, when }),
  rewardMs: integer('Reward pulse', 'How long the valve opens.', 70, 5, 2000,
    { section: SECTION, unit: 'ms', step: 5, when: [...when, is('task', true)] }),
})

/** The blank interval between trials. */
export const intervalField = (when: readonly Condition[] = []) => ({
  interval: integer('Blank interval', 'Between two trials the display is black while the animal is put back '
    + 'to the start.', 2, 1, 600, { section: SECTION, unit: 's', when: [...when, is('task', true)] }),
})

export const trialsField = (label: string, help: string, value: number, when: readonly Condition[] = []) => ({
  trials: integer(label, help, value, 1, 10000, { section: SECTION, when: [...when, is('task', true)] }),
})

const reward = (ms: number): Action => ({ reward: { durationMs: ms } })
const endTrial = (outcome: Id): Action => ({ trial: { end: outcome } })

/** The blank interval: `first` is done as it begins. */
const betweenTrials = (seconds: number, next: Id, first: Action[] = []): State => ({
  entry: [
    ...first, { display: 'blank' }, { freeze: true }, { teleport: 'start' },
    { timer: { start: 'interval', duration: seconds } },
  ],
  on: { 'timer:interval': [{ do: [{ display: 'on' }, { freeze: false }], goto: next }] },
})

/** One reward per trial, in whichever of the zones the animal reaches first. */
export function rewardAt(zones: Id[], options: { rewardMs: number, interval: number, trials: number }): Task {
  const run: State = {
    entry: [{ trial: 'start' }],
    on: Object.fromEntries(zones.map(zone => [`enter:${zone}`, [
      { do: [reward(options.rewardMs), endTrial('rewarded')], goto: 'betweenTrials' },
    ]])),
  }
  return {
    stateMachine: {
      initial: 'run', states: { run, betweenTrials: betweenTrials(options.interval, 'run') },
    },
    end: { maxTrials: options.trials },
  }
}

/**
 * There and back between two zones at the ends of a track, without a pause. A run begins where the animal leaves
 * one end and is over, with the reward, at the other; so the end it visited last gives nothing.
 */
export function rewardAtEnds(ends: { goal: Id, home: Id }, options: { rewardMs: number, trials: number }): Task {
  const run = (direction: 'out' | 'back', end: Id, next: Id): State => ({
    entry: [{ trial: 'start' }, { set: { direction } }],
    on: { [`enter:${end}`]: [{ do: [reward(options.rewardMs), endTrial('rewarded')], goto: next }] },
  })
  const rest = (end: Id, next: Id): State => ({ on: { [`exit:${end}`]: [{ goto: next }] } })
  return {
    variables: { direction: { enum: ['out', 'back'], initial: 'out' } },
    stateMachine: {
      initial: 'runOut',
      states: {
        runOut: run('out', ends.goal, 'atGoal'), atGoal: rest(ends.goal, 'runBack'),
        runBack: run('back', ends.home, 'atHome'), atHome: rest(ends.home, 'runOut'),
      },
    },
    end: { maxTrials: options.trials },
    record: { perTrial: ['direction'] },
  }
}

export const alternationFields = () => ({
  shaping: integer('Shaping trials', 'First trials, rewarded on either side.', 10, 0, 1000,
    { section: SECTION, when: [is('task', true)] }),
  trials: integer('Alternation trials', 'Trials rewarded only on the side not chosen last.', 100, 1, 10000,
    { section: SECTION, when: [is('task', true)] }),
})

interface AlternationOptions {
  /** The zones where a choice is made. */
  left: Id
  right: Id
  rewardMs: number
  shaping: number
  trials: number
}

/** What both alternation tasks share: what is a choice, the rule, the blocks, and the state that judges. */
function alternation({ left, right, rewardMs, shaping, trials }: AlternationOptions, after: Id) {
  const side = () => ({ enum: ['none', 'left', 'right'], initial: 'none' })
  const variables: Record<Id, Variable> = { choice: { ...side(), resetEachTrial: true }, lastChoice: side() }
  const other = [{ var: 'lastChoice', eq: 'none' }, { var: 'lastChoice', ne: { var: 'choice' } }]
  const blocks: Block[] = shaping > 0
    ? [{ id: 'shaping', trials: shaping, params: { rule: 'either' } },
      { id: 'alternation', trials, params: { rule: 'alternate' } }]
    : [{ id: 'alternation', trials }]
  const choices: State['on'] = {
    [`enter:${left}`]: [{ do: [{ set: { choice: 'left' } }], goto: 'judge' }],
    [`enter:${right}`]: [{ do: [{ set: { choice: 'right' } }], goto: 'judge' }],
  }
  const judge: State = {
    always: [
      { if: 'correct', do: [reward(rewardMs), endTrial('correct')], goto: after },
      { do: [endTrial('error')], goto: after },
    ],
  }
  return {
    variables,
    guards: { correct: { any: shaping > 0 ? [{ param: 'rule', eq: 'either' }, ...other] : other } },
    blocks, choices, judge,
    remember: { set: { lastChoice: { var: 'choice' } } } satisfies Action,
    record: { perTrial: ['choice', 'lastChoice'] },
  }
}

/** Rewarded alternation, trial by trial: the side not chosen last is rewarded, then back to the start. */
export function alternateByTrial(options: AlternationOptions & { interval: number }): Task {
  const { variables, guards, blocks, choices, judge, remember, record } = alternation(options, 'betweenTrials')
  return {
    variables, guards, trials: { blocks },
    stateMachine: {
      initial: 'choose',
      states: {
        choose: { entry: [{ trial: 'start' }], on: choices }, judge,
        betweenTrials: betweenTrials(options.interval, 'choose', [remember]),
      },
    },
    record,
  }
}

interface LapOptions extends AlternationOptions {
  /** Both ends of the stem; the trial starts at its foot. */
  foot: Id
  top: Id
  /** The ways back from the two sides to the foot. */
  waysBack: Id[]
}

/**
 * Continuous alternation: no interval, one lap after the other. A lap leads up the stem, to a side and round
 * by a way back, and the task goes with it from zone to zone. An animal that turns round and runs back down the
 * stem, or that goes up a way back, does not get on: that is no lap, and the stem would be run in both
 * directions.
 */
export function alternateByLap({ foot, top, waysBack, ...options }: LapOptions): Task {
  const { variables, guards, blocks, choices, judge, remember, record } = alternation(options, 'comeBack')
  const inAWayBack = (transition: () => Transition): State['on'] =>
    Object.fromEntries(waysBack.map(zone => [`enter:${zone}`, [transition()]]))
  const turnsBack = () => inAWayBack(() => ({ do: [endTrial('turnedBack')], goto: 'goHome' }))
  return {
    variables, guards, trials: { blocks },
    stateMachine: {
      initial: 'runUp',
      states: {
        runUp: { entry: [{ trial: 'start' }], on: { [`enter:${top}`]: [{ goto: 'choose' }], ...turnsBack() } },
        choose: { on: { ...choices, ...turnsBack() } },
        judge,
        comeBack: { entry: [remember], on: inAWayBack(() => ({ goto: 'goHome' })) },
        goHome: { on: { [`enter:${foot}`]: [{ goto: 'runUp' }] } },
      },
    },
    record,
  }
}

/**
 * Every arm holds one reward per round. Going back into an arm already visited gives nothing; when all
 * were visited, the round ends and the animal is put back to the start. `arms` are the arms' names by
 * the zones at their ends.
 */
export function rewardOncePerArm(
  arms: Record<Id, string>, options: { rewardMs: number, interval: number, trials: number },
): Task {
  const ends = Object.entries(arms).map(([zone, name]) => ({ zone, visited: `visited${name}` }))
  const forage: State = {
    entry: [{ trial: 'start' }],
    on: Object.fromEntries(ends.map(({ zone, visited }) => [`enter:${zone}`, [
      { if: { var: visited, eq: false }, do: [reward(options.rewardMs), { set: { [visited]: true } }] },
    ]])),
    always: [{ if: 'allVisited', do: [endTrial('allArms')], goto: 'betweenTrials' }],
  }
  const notYet = (): Variable => ({ initial: false, resetEachTrial: true })
  return {
    variables: Object.fromEntries(ends.map(({ visited }) => [visited, notYet()])),
    guards: { allVisited: { all: ends.map(({ visited }) => ({ var: visited, eq: true })) } },
    stateMachine: {
      initial: 'forage', states: { forage, betweenTrials: betweenTrials(options.interval, 'forage') },
    },
    end: { maxTrials: options.trials },
  }
}

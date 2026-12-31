// An operator steps in (src/task/engine.ts, An operator; perform()): the same actions as in a file, done
// between two samples and to completion, with a log that says who did them; what is refused, and that nothing
// has happened then; a freeze and a blank screen that are kept apart from the task's; the settings and the
// buttons that an experiment offers them; the first sample, the last, and a session that goes on from a
// snapshot. Random sessions with an operator are in
// reference.test.ts, the agent and its worlds in coreTask.test.ts, the link in ../motion/linkTask.test.ts.
import { describe, expect, it } from 'vitest'
import type { Action, State, Task } from '../../../src/experiment/types.ts'
import { createTaskEngine } from '../../../src/task/engine.ts'
import type { TaskEngine, TaskHost } from '../../../src/task/engine.ts'
import {
  askedIn, beginTrial, blank, cancel, compiled, endSession, endTrial, go, goTo, machine, move, press, reward,
  session, set, show, start, stay, stop, teleport, when,
} from './harness.ts'
import type { Session, SessionOptions } from './harness.ts'

const two: SessionOptions = { worlds: { a: { taskParams: { ms: 60 } }, b: {} }, initialWorld: 'a' }
const by = { source: 'operator' } as const
const blankFor = (duration: number, world = 'b') => goTo({ world, transition: { type: 'blank', duration } })
const over = (why: string) =>
  ({ refused: `The task has ended (${why}): nothing more can be done in this session.` })
/** A host that has one world and says nothing of its spawns. */
const silent: TaskHost = {
  log() {}, teleport: () => ({ epoch: 1, changes: [] }), freeze() {}, display() {}, reward() {},
  endSession() {},
}

/** A task that has a name for everything and does nothing by itself, but for what `on` says. */
const idle = (rest: Omit<Task, 'stateMachine'> = {}, on: State['on'] = {}) => machine({
  s: { on: { 'timer:t': stay(), 'world:switched': stay(), ...on } },
}, {
  variables: {
    n: { initial: 2 }, side: { enum: ['left', 'right'], initial: 'left' }, word: { initial: 'x' },
  },
  ...rest,
})

describe('an action of an operator', () => {
  it('is done after the last sample applied, as by the task, and its records say who it was', async () => {
    const s = session(idle(), { ...two, spawns: { door: ['exit:x', 'enter:y'], 'b/start': ['exit:y'] } })
    s.at(0).at(10, 'enter:x').lines()
    const actions: Array<[Action, lines: string[], calls: string[]]> = [
      [reward, ['1/0 reward {"durationMs":70} for trial null (operator)'],
        ['1/0@10 reward {"durationMs":70} for trial null']],
      [{ reward: { volumeUl: { var: 'n' } } }, ['1/0 reward {"volumeUl":2} for trial null (operator)'],
        ['1/0@10 reward {"volumeUl":2} for trial null']],
      [{ reward: { durationMs: { param: 'ms' } } }, ['1/0 reward {"durationMs":60} for trial null (operator)'],
        ['1/0@10 reward {"durationMs":60} for trial null']],
      [set({ side: 'right', n: { add: -0.5 } }), ['1/0 set {"n":1.5,"side":"right"} (operator)'], []],
      [start('t', 1), ['1/0 timer t due 1010 (operator)'], []],
      [cancel('t'), ['1/0 timer t cancelled (operator)'], []],
      [stop, ['1/0 freeze true (operator)'], ['1/0@10 freeze true']],
      [move, ['1/0 freeze false (operator)'], ['1/0@10 freeze false']],
      [blank, ['1/0 display "blank" (operator)'], ['1/0@10 display blank']],
      [show, ['1/0 display "on" (operator)'], ['1/0@10 display on']],
      [beginTrial, ['1/0 trial 1 starts (operator)'], []],
      [endTrial('stopped_by_hand'), ['1/0 trial 1 ends: stopped_by_hand (operator)'], []],
      [teleport('door'), [
        '1/0 teleport "door" (operator)',
        '1/1 exit:x by teleport: nothing (operator)', '1/1 enter:y by teleport: nothing (operator)',
      ], ['1/0@10 teleport door']],
      [goTo('b'), [
        '1/1 a -> b at start, cut (operator)', '1/2 exit:y by switch: nothing (operator)',
        '1/2 world:switched: transition 0 (operator)',
      ], ['1/1@10 switch to b at start: cut']],
      [endSession, ['1/2 endSession {} (operator)', '1/2 end: endSession (operator)'],
        ['1/2@10 endSession endSession']],
    ]
    for (const [action, lines, calls] of actions) {
      s.calls.length = 0
      expect(await s.answer(action), JSON.stringify(action)).toEqual({ seq: 1 })
      expect(s.lines()).toEqual(lines)
      expect(s.calls).toEqual(calls)
    }
    // a record is what it would be if the task had done it, and `source`
    const { source, ...rest } = s.log.find((r) => r.type === 'timer')!
    expect([source, rest]).toEqual(['operator', {
      type: 'timer', seq: 1, epoch: 0, t_dev_us: 10_000, edge: 'start', timer: 't', due_us: 1_010_000,
    }])
    expect(JSON.parse(JSON.stringify(s.log))).toEqual(s.log)
  })

  it('leaves the state machine where it is: only what it changes can move that on', () => {
    const s = session(machine({
      run: {
        entry: [beginTrial, start('t', 1)], exit: [reward], on: { 'timer:t': go('pause', endTrial('late')) },
      },
      pause: {},
    }), two).at(0)
    s.ask(endTrial('hit'), beginTrial, stop, teleport('start'), goTo('b'), start('t', 2))
    expect(s.engine.state).toBe('run')
    expect(s.at(1999).engine.state).toBe('run')
    expect(s.at(2000).engine.trials.map(({ trial, outcome }) => [trial, outcome]))
      .toEqual([[1, 'hit'], [2, 'late']])
    expect(s.engine.state).toBe('pause')
  })

  it('runs to completion as an event does: `always` transitions are taken, by the task', () => {
    const s = session(machine({
      practice: { always: [when({ var: 'phase', eq: 'test' }, go('test', reward))] },
      test: { entry: [beginTrial], on: { 'world:switched': stay(reward), 'enter:goal': stay(reward) } },
    }, {
      variables: { phase: { initial: 'practice' } },
    }), { ...two, spawns: { 'b/start': ['enter:goal'] } }).at(0)
    s.lines()
    s.ask(set({ phase: 'test' }))
    expect(s.lines()).toEqual([
      '0/0 set {"phase":"test"} (operator)', '0/0 always: transition 0',
      '0/0 reward {"durationMs":70} for trial null', '0/0 -> test', '0/0 trial 1 starts',
    ])
    // the task hears of the end of the switch, but not of the zone that the agent was put in
    s.ask(goTo('b'))
    expect(s.lines()).toEqual([
      '0/0 a -> b at start, cut (operator)', '0/1 enter:goal by switch: nothing (operator)',
      '0/1 world:switched: transition 0 (operator)', '0/1 reward {"durationMs":70} for trial 1',
    ])
  })

  it('has its own events later on, which say so too: a timer of theirs, the end of their switch', () => {
    const s = session(idle(), two).at(0).ask(start('t', 0.1), blankFor(0.2)).at(100).at(200)
    expect(s.only('event')).toEqual([
      '1/1 timer:t: transition 0 (operator)', '2/1 world:switched: transition 0 (operator)',
    ])
    // whoever starts it last: the timer is the task's again once that has started it
    const own = session(machine({
      s: { on: { 'enter:go': stay(start('t', 0.1), blankFor(0.1)), 'timer:t': stay() } },
    }), two).at(0).ask(start('t', 5), blankFor(5)).at(10, 'enter:go').at(200)
    expect(own.only('event').slice(1)).toEqual(['2/2 world:switched: nothing', '2/2 timer:t: transition 0'])
    const taken = own.at(300, 'enter:go').ask(start('t', 0), goTo('a')).at(301)
    expect(taken.only('event')).toEqual([
      '3/2 enter:go: transition 0', '3/4 world:switched: nothing (operator)',
      '4/4 timer:t: transition 0 (operator)',
    ])
  })

  it('takes the agent out of a zone in which the task waits: the task waits no more', () => {
    // As in public/experiments/hidden-goal-arena: a reward for an animal that has stayed in the goal
    const search = machine({
      search: { entry: [beginTrial], on: { 'enter:goal': go('wait', start('t', 1.5)) } },
      wait: { on: { 'timer:t': stay(reward, endTrial('found')), 'exit:goal': go('back', cancel('t')) } },
      back: { on: { 'enter:door': stay(reward) } },
    })
    for (const [action, cause] of [[teleport('door'), 'teleport'], [goTo('b'), 'switch']] as const) {
      const spawns = { door: ['exit:goal', 'enter:door'], 'b/start': ['exit:goal', 'enter:door'] }
      const s = session(search, { ...two, spawns })
      s.at(0).at(100, 'enter:goal').lines()
      s.ask(action)
      expect(s.lines()).toEqual(expect.arrayContaining([
        `1/1 exit:goal by ${cause}: transition 0 (operator)`, '1/1 timer t cancelled', '1/1 -> back',
        // where they put it is not told: it has not gone there
        `1/1 enter:door by ${cause}: nothing (operator)`,
      ]))
      expect(s.at(2000).lines()).toEqual([])
    }
  })

  it('can end the session by what it brings about, and the last record says so', () => {
    const last = (rest: Omit<Task, 'stateMachine'>, ...actions: Action[]) => {
      const s = session(idle(rest)).at(0).ask(...actions)
      return [s.engine.ended, s.lines().at(-1), s.calls.at(-1)]
    }
    const trials = { blocks: [{ id: 'only', trials: 1 }] }
    expect(last({ trials }, beginTrial, endTrial('x')))
      .toEqual(['whenBlocksDone', '0/0 end: whenBlocksDone (operator)', '0/0@0 endSession whenBlocksDone'])
    expect(last({ end: { maxTrials: 2 } }, beginTrial, beginTrial, endTrial('x')))
      .toEqual(['maxTrials', '0/0 end: maxTrials (operator)', '0/0@0 endSession maxTrials'])
    // and that of a session that ends by itself says nothing of an operator who was there before
    const own = session(idle({ end: { maxDuration: 1 } })).at(0).ask(beginTrial).at(1000)
    expect(own.lines().at(-1)).toBe('1/0 end: maxDuration, trial 1 open')
  })

  it('makes a trial like any other: numbered on, with its values, its rewards and its world', () => {
    const s = session(machine({ s: { entry: [beginTrial] } }, {
      variables: { laps: { initial: 0, resetEachTrial: true } },
      trials: { blocks: [{ id: 'x', trials: 3, params: { ms: 5 } }] }, record: { perTrial: ['laps', 'ms'] },
    }), two).at(0).ask(set({ laps: 4 }))
    s.lines()
    // one that is open is closed without an outcome, and a switch at the same sample counts for the new one
    s.at(10).ask(beginTrial, goTo('b'), reward).at(20).ask(endTrial('done'), reward)
    expect(s.lines()).toEqual([
      '1/0 trial 1 ends: null (operator)', '1/0 trial 2 starts (operator)',
      '1/0 a -> b at start, cut (operator)', '1/1 world:switched: nothing (operator)',
      '1/1 reward {"durationMs":70} for trial 2 (operator)',
      '2/1 trial 2 ends: done (operator)', '2/1 reward {"durationMs":70} for trial 2 (operator)',
    ])
    expect(s.engine.trials).toMatchObject([
      { trial: 1, block: 'x', world: 'a', outcome: null, values: { laps: 4, ms: 5 } },
      { trial: 2, block: 'x', world: 'b', outcome: 'done', values: { laps: 0, ms: 5 } },
    ])
  })

  it('that leads the task to a mistake of the experiment has been done: the fault is the task\'s', async () => {
    const s = session(machine({ s: { always: [when({ var: 'n', eq: 1 }, stay(set({ n: 1 })))] } },
      { variables: { n: { initial: 0 } } })).at(0)
    s.lines()
    expect(await s.answer(set({ n: 1 }))).toEqual({ seq: 0 })
    expect(s.lines().filter((line) => !line.includes('always:'))).toEqual([
      '0/0 set {"n":1} (operator)', '0/0 set {"n":1}',
      '0/0 fault: The "always" transitions go round in a circle: the task is in state "s" again, and '
      + 'nothing that a condition can see has changed.',
      '0/0 end: fault',
    ])
    expect([s.engine.ended, s.calls]).toEqual(['fault', ['0/0@0 endSession fault']])
  })
})

describe('the sample that an operator names', () => {
  it('is waited for: the action comes after all that the task does at it', async () => {
    const task = idle({}, { 'enter:go': stay(goTo('b')) })
    const waits = session(task, two).at(0)
    const answer = waits.engine.perform(set({ n: 9 }), { ...by, applySeq: 2 })
    expect(await waits.answer(teleport('start'), { applySeq: 2 })).toBeNull()
    waits.at(1).at(2, 'enter:go')
    expect(await answer).toEqual({ seq: 2 })
    waits.at(3)
    // the same as if it had been asked for in between
    const comes = session(task, two).at(0).at(1).at(2, 'enter:go').ask(set({ n: 9 }), teleport('start')).at(3)
    expect(waits.log).toEqual(comes.log)
    expect(waits.lines()).toEqual([
      '0/0 -> s', '2/0 enter:go: transition 0', '2/0 a -> b at start, cut', '2/1 world:switched: transition 0',
      '2/1 set {"n":9} (operator)', '2/1 teleport "start" (operator)',
    ])
  })

  it('means now if it is past, never then: the answer says at which sample it was', async () => {
    const s = session(idle()).at(0).at(1).at(2)
    for (const applySeq of [2, 1, 0, 2 ** 32 - 5]) {
      expect(await s.answer(reward, { applySeq })).toEqual({ seq: 2 })
    }
    expect(s.calls).toEqual(Array(4).fill('2/0@2 reward {"durationMs":70} for trial null'))
  })

  it('means the next one if it is lost; of several, the earliest comes first, then as asked for', async () => {
    const { engine, log } = session(idle())
    const at = (seq: number) => engine.sample({ seq, epoch: 0, t_dev_us: seq * 1000 }, [])
    // the numbers go round after 4,294,967,295 (device protocol v1, D3)
    const last = 2 ** 32 - 1
    at(last - 3)
    const wanted = [[2, 'c'], [last, 'a'], [2, 'd'], [last, 'b'], [9, 'late']] as const
    const asked = wanted.map(([applySeq, word]) => engine.perform(set({ word }), { ...by, applySeq }))
    at(last - 1)
    at(3)
    expect(log.flatMap((r) => (r.type === 'action' && 'set' in r.action ? [[r.seq, r.action.set.word]] : [])))
      .toEqual([[3, 'a'], [3, 'b'], [3, 'c'], [3, 'd']])
    expect(await Promise.all(asked.slice(0, 4))).toEqual(Array(4).fill({ seq: 3 }))
  })

  it('is one that a stream can have, or the action is refused', async () => {
    const s = session(idle()).at(0)
    for (const applySeq of [-1, 1.5, 2 ** 32, Number.NaN, '3' as unknown as number]) {
      expect(await s.answer(reward, { applySeq })).toEqual({
        refused: `The number of a sample is from 0 to 4294967295, and not ${JSON.stringify(applySeq)}.`,
      })
    }
    expect(s.calls).toEqual([])
  })
})

describe('what an operator is refused', () => {
  const REFUSED: Array<[Action | object, string]> = [
    [teleport('roof'), 'The world "a" has no spawn "roof".'],
    [goTo('c'), 'The experiment has no world "c".'],
    [goTo({ world: 'b', spawn: 'roof' }), 'It is wet.'],
    [goTo({ world: { var: 'word' } }), 'The experiment has no world "x".'],
    [goTo({ world: { param: 'next' } }),
      'The parameter "next" has no value: no trial has started yet, and world "a" gives none either.'],
    [set({ m: 1 }), 'The experiment has no variable "m".'],
    [set({ n: { var: 'm' } }), 'The experiment has no variable "m".'],
    [set({ n: 1, side: 'up' }), 'The variable "side" is set to "up", but it can only be "left" or "right".'],
    [set({ side: { var: 'word' } }),
      'The variable "side" is set to "x", but it can only be "left" or "right".'],
    [set({ n: true }), 'The variable "n" is set to true, but it is always a number.'],
    [set({ word: { add: 1 } }), '1 cannot be added to the variable "word", which is "x": only numbers can.'],
    [{ reward: { durationMs: 0 } },
      'A reward cannot have the size 0: it needs a number of milliseconds above 0.'],
    [{ reward: { volumeUl: { var: 'word' } } },
      'A reward cannot have the size "x": it needs a number of microlitres above 0.'],
    [start('t', -1), 'The timer "t" cannot run for -1: it needs a number of seconds, 0 or more.'],
    [start('t', { factor: 'iti' }), 'The factor "iti" has no value: no trial has started yet.'],
    [start('u', 1), 'The experiment has no timer "u".'],
    [cancel('t'), 'The timer "t" is not running.'],
    [endTrial('hit'), 'No trial is open.'],
    [{ setGain: { fwd: 2 } },
      'The action setGain is not supported: the name is reserved for a later version of the format.'],
    [{ setCue: { light: 'off' } },
      'The action setCue is not supported: the name is reserved for a later version of the format.'],
    [{ jump: 1 }, 'There is no action "jump", '
      + 'only reward, teleport, freeze, display, timer, trial, set, endSession, switchWorld.'],
    [{ freeze: 'yes' }, 'The action freeze takes true or false, not "yes".'],
  ]
  const closed = { 'a/roof': 'The world "a" has no spawn "roof".', 'b/roof': 'It is wet.' }

  it.each(REFUSED)('%j', async (action, why) => {
    const s = session(idle(), { ...two, closed }).at(0).at(1, 'enter:x')
    const before = [structuredClone(s.log), [...s.calls], s.engine.snapshot(), s.epoch]
    expect(await s.answer(action as Action)).toEqual({ refused: why })
    expect([s.log, s.calls, s.engine.snapshot(), s.epoch]).toEqual(before)
    // the task goes on, and so can the operator
    s.lines()
    expect(await s.answer(reward)).toEqual({ seq: 1 })
    expect(s.at(2, 'exit:x').lines())
      .toEqual(['1/0 reward {"durationMs":70} for trial null (operator)', '2/0 exit:x: nothing'])
  })

  it('is said at once, also for a sample to come, if nothing can make it right by then', async () => {
    const s = session(idle(), { ...two, closed }).at(0)
    const never = REFUSED.map(([action]) => action as Action).filter((action) =>
      !/"(?:var|param|factor)":"(?:word|next|iti)"|cancel|end"|add/.test(JSON.stringify(action)))
    expect(never).toHaveLength(14)
    for (const action of never) {
      expect(await s.answer(action, { applySeq: 5 }), JSON.stringify(action)).toHaveProperty('refused')
    }
    // what may be right then is judged then: a spawn that only the other world has, a trial that is open
    const elsewhere = session(idle(), { ...two, closed: { 'a/roof': 'No.' } }).at(0)
    const answers = [teleport('roof'), endTrial('x'), cancel('t')].map((action) =>
      elsewhere.engine.perform(action, { ...by, applySeq: 2 }))
    elsewhere.at(1).ask(goTo('b'), start('t', 9)).at(2)
    expect(await Promise.all(answers)).toEqual([{ seq: 2 }, { refused: 'No trial is open.' }, { seq: 2 }])
  })

  it('is everything before the first sample, unless it names the sample', async () => {
    const s = session(idle())
    expect(await s.answer(blank))
      .toEqual({ refused: 'The session has not begun: no sample has come yet after which it could be done.' })
    const answer = s.engine.perform(blank, { ...by, applySeq: 0 })
    s.engine.sample({ seq: 7, epoch: 0, t_dev_us: 0 }, [])
    expect(await answer).toEqual({ seq: 7 })
    expect(s.lines()).toEqual(['7/0 -> s', '7/0 display "blank" (operator)'])
  })

  it('is everything after the end of the task, and with it whatever still waits', async () => {
    const ways: Array<[string, (s: Session) => unknown, first?: boolean]> = [
      ['maxDuration', (s) => s.at(5000)], ['endSession', (s) => s.ask(endSession)],
      ['stopped', (s) => s.engine.stop()], ['fault', (s) => s.engine.stop('no sample for 2 s')],
      ['stopped', (s) => s.engine.stop(), true],
    ]
    for (const [why, end, atFirst] of ways) {
      const s = session(idle({ end: { maxDuration: 5 } }))
      if (!atFirst) s.at(0)
      const waits = [50, 60].map((applySeq) => s.engine.perform(reward, { ...by, applySeq }))
      end(s)
      const { length } = s.log
      expect(await Promise.all(waits)).toEqual([over(why), over(why)])
      expect([await s.answer(reward), await s.answer(show, { applySeq: 99 })]).toEqual([over(why), over(why)])
      expect(s.log).toHaveLength(length)
      expect(s.at(9000).calls.some((call) => call.includes('reward'))).toBe(false)
    }
    // of several for one sample, those behind the one that ends the session
    const s = session(idle()).at(0)
    const waits = [reward, endSession, reward].map((action) => s.engine.perform(action, { ...by, applySeq: 1 }))
    s.at(1)
    expect(await Promise.all(waits)).toEqual([{ seq: 1 }, { seq: 1 }, over('endSession')])
  })

  it('is the start of a trial that cannot come: the last one goes on, and so does the session', async () => {
    const trials = { blocks: [{ id: 'only', trials: 2 }] }
    for (const rest of [{ trials }, { end: { maxTrials: 2 } }]) {
      const s = session(idle(rest)).at(0)
      expect([await s.answer(beginTrial), await s.answer(beginTrial)]).toEqual([{ seq: 0 }, { seq: 0 }])
      s.at(10).lines()
      expect(await s.answer(beginTrial)).toEqual({ refused: 'Trial 2 is the last one: no other can start after it.' })
      expect([s.lines(), s.engine.trial?.trial, s.engine.ended]).toEqual([[], 2, null])
    }
  })

  it('is what was meant for a trial that is not the last any more, when it is to be done', async () => {
    const s = session(idle(), two)
    const end = endTrial('stopped_by_hand')
    // No trial yet: one that the task starts in this moment is not the one that was meant
    expect(await s.at(0).engine.perform(blank, { ...by, trial: 0 })).toEqual({ seq: 0 })
    await s.engine.perform(beginTrial, { ...by, trial: 0 })
    expect(await s.engine.perform(beginTrial, { ...by, trial: 0 })).toEqual({ refused: 'Trial 1 has started since.' })
    s.at(10).lines()
    // Before the trial has ended, and in the pause after it: teleport needs no open trial
    expect(await s.engine.perform(stop, { ...by, trial: 1 })).toEqual({ seq: 1 })
    expect(await s.engine.perform(end, { ...by, trial: 1 })).toEqual({ seq: 1 })
    expect(await s.engine.perform(move, { ...by, trial: 1 })).toEqual({ seq: 1 })
    expect(await s.engine.perform(end, { ...by, trial: 1 })).toEqual({ refused: 'No trial is open.' })
    // The press that comes a moment too late, now and at a later sample
    await s.at(20).engine.perform(beginTrial, by)
    s.lines()
    const waits = s.engine.perform(end, { ...by, trial: 2, applySeq: 4 })
    const late = { refused: 'Trial 2 has started since.' }
    expect(await s.engine.perform(end, { ...by, trial: 1 })).toEqual(late)
    expect(await s.engine.perform(blank, { ...by, trial: 3 })).toEqual({ refused: 'Trial 3 has not started yet.' })
    expect(s.lines()).toEqual([])
    await s.at(30).engine.perform(beginTrial, by)
    s.at(40)
    expect(await waits).toEqual({ refused: 'Trial 3 has started since.' })
    expect(s.engine.trial).toMatchObject({ trial: 3 })
    for (const trial of [1.5, -1, NaN, '3' as never]) {
      expect(await s.engine.perform(end, { ...by, trial })).toEqual({
        refused: expect.stringMatching(/^The number of a trial is 1 or more, or 0 for none yet, and not /),
      })
    }
  })

  it('is a switch between worlds where the host has only one', async () => {
    const engine = createTaskEngine(compiled(idle()), silent)
    engine.sample({ seq: 0, epoch: 0, t_dev_us: 0 }, [])
    expect(await engine.perform(goTo('world'), by)).toEqual({ refused: 'This session cannot change worlds.' })
    // a host that says nothing of its spawns has them all
    expect(await engine.perform(teleport('anywhere'), by)).toEqual({ seq: 0 })
  })
})

describe('the freeze and the blank screen of an operator', () => {
  const task = machine({
    s: {
      on: {
        'enter:stop': stay(stop, blank), 'enter:move': stay(move, show), 'enter:go': stay(blankFor(0.1)),
        'enter:back': stay(goTo('a')),
      },
    },
  })
  /** What the host is told. A step: a zone entered 10 ms later, so many samples, or what the operator does. */
  const told = (...steps: Array<string | number | Action[]>) => {
    const s = session(task, two).at(0)
    let ms = 0
    for (const step of steps) {
      if (typeof step === 'string') s.at(ms += 10, step)
      else if (typeof step === 'number') for (let i = 0; i < step; i++) s.at(ms += 10)
      else s.ask(...step)
    }
    const calls = s.calls.flatMap((call) => /(freeze|display) (?:true|false|blank|on)/.exec(call)?.[0] ?? [])
    return { calls, asked: [s.engine.frozen, s.engine.display], snapshot: s.engine.snapshot().operator }
  }

  it('hold as long as one of the two asks for them', () => {
    // the task moves on and lights the screen at its next step: not while the operator has stopped it
    expect(told([stop, blank], 'enter:stop', 'enter:move')).toEqual({
      calls: ['freeze true', 'display blank'], asked: [false, 'on'],
      snapshot: { frozen: true, display: 'blank' },
    })
    expect(told([stop, blank], 'enter:stop', 'enter:move', [move, show]).calls)
      .toEqual(['freeze true', 'display blank', 'freeze false', 'display on'])
    // and an operator who lets go ends only their own: the interval stays black, the agent held
    expect(told('enter:stop', [stop, blank], [show, move])).toEqual({
      calls: ['freeze true', 'display blank'], asked: [true, 'blank'], snapshot: undefined,
    })
    expect(told('enter:stop', [show, move], 'enter:move').calls)
      .toEqual(['freeze true', 'display blank', 'freeze false', 'display on'])
  })

  it('hold through a transition, and beyond it', () => {
    // that of the task holds the agent; the operator stops it meanwhile
    expect(told('enter:go', [stop], 20).calls).toEqual(['freeze true'])
    expect(told([stop], 'enter:go', 'enter:back').calls).toEqual(['freeze true'])
    expect(told([stop], 'enter:go', [move], 'enter:back').calls).toEqual(['freeze true', 'freeze false'])
    // and that of the operator ends as one of the task does
    expect(told([blankFor(0.05)], 20).calls).toEqual(['freeze true', 'freeze false'])
  })

  it('stay after the end of the task, as the task\'s own do', () => {
    const s = session(task, two).at(0).ask(stop, endSession)
    expect([s.calls, s.engine.frozen]).toEqual([['0/0@0 freeze true', '0/0@0 endSession endSession'], false])
  })
})

describe('a setting', () => {
  const setting = { label: 'Reward', unit: 'ms', min: 40, max: 300 }
  /** A reward and a wait that the operator can change; the task gives the double from the zone "more" on. */
  const offering = machine({
    run: {
      entry: [beginTrial],
      on: {
        'enter:goal': stay({ reward: { durationMs: { var: 'ms' } } }), 'exit:goal': go('run', endTrial('hit')),
        'enter:more': stay(set({ ms: { add: { var: 'ms' } } })),
      },
    },
  }, {
    variables: {
      ms: { initial: 70, setting }, n: { initial: 0 },
      times: { enum: [1, 2, 4, 8], initial: 1, setting: { label: 'Drops', min: 1, max: 4 } },
    },
    buttons: { much: { label: 'A feast', do: [set({ ms: 1000 })] } },
  })
  const beyond = (value: unknown, can = '40 to 300 ms', label = 'Reward') =>
    ({ refused: `The setting "${label}" can only be ${can}, not ${JSON.stringify(value)}.` })

  it('counts from the next reward on, and is refused beyond its limits, whoever sets it', async () => {
    const s = session(offering).at(0).ask(set({ ms: 300 })).at(1, 'enter:goal')
    expect(s.calls).toEqual(['1/0@1 reward {"durationMs":300} for trial 1'])
    s.lines()
    for (const [ms, given] of [[39, 39], [300.5, 300.5], ['70', '70'], [{ var: 'n' }, 0], [{ add: 0.5 }, 300.5]] as const) {
      expect(await s.answer(set({ ms })), JSON.stringify(ms)).toEqual(beyond(given))
    }
    expect(await s.answer(set({ times: 3 }))).toEqual(beyond(3, '1 or 2 or 4', 'Drops'))
    expect(await s.answer(set({ times: 8 }))).toEqual(beyond(8, '1 or 2 or 4', 'Drops'))
    // one of several is enough, and then none of them is set
    expect(await s.answer(set({ n: 5, ms: 1 }))).toEqual(beyond(1))
    expect([s.lines(), s.engine.variables]).toEqual([[], { ms: 300, n: 0, times: 1 }])
    expect(await s.answer(set({ ms: { add: -260 }, n: 5 }))).toEqual({ seq: 1 })
    expect(s.engine.variables).toEqual({ ms: 40, n: 5, times: 1 })
  })

  it('is judged at once where the value is written, else when it is to be done', async () => {
    const s = session(offering).at(0)
    expect(await s.answer(set({ ms: 301 }), { applySeq: 9 })).toEqual(beyond(301))
    const waits = [set({ ms: { var: 'n' } }), set({ ms: { var: 'n' } })].map((action, i) =>
      s.engine.perform(action, { ...by, applySeq: 1 + i }))
    s.at(1).ask(set({ n: 50 })).at(2)
    expect(await Promise.all(waits)).toEqual([beyond(0), { seq: 2 }])
    expect(s.engine.variables.ms).toBe(50)
  })

  it('has no limits for the task and its buttons', async () => {
    const s = session(offering).at(0).ask(set({ ms: 200 })).at(1, 'enter:more')
    expect(s.engine.variables.ms).toBe(400)
    // from there the operator can only come back
    expect(await s.answer(set({ ms: { add: 1 } }))).toEqual(beyond(401))
    expect(await s.answer(press('much'))).toEqual({ seq: 1 })
    expect(s.engine.variables.ms).toBe(1000)
    expect(await s.answer(set({ ms: 70 }))).toEqual({ seq: 1 })
  })

  it('is not lost with a trial, unlike what the task and its buttons have set', () => {
    const resumed = (...actions: Parameters<Session['ask']>) => {
      const s = session(offering).at(0).at(1, 'exit:goal').ask(...actions)
      const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot()))
      return session(offering, { resume: snapshot }).at(2).engine
    }
    expect(resumed(set({ ms: 100, n: 3 })).variables).toEqual({ ms: 100, n: 0, times: 1 })
    expect(resumed(set({ ms: 100 }), press('much')).variables).toEqual({ ms: 100, n: 0, times: 1 })
    expect(resumed(set({ ms: 100 })).trial).toMatchObject({ trial: 3 })
    // and between two trials nothing is lost at all
    const s = session(machine({ s: {} }, offering)).at(0).ask(set({ ms: 100, n: 3 }))
    expect(s.engine.snapshot().variables).toEqual({ ms: 100, n: 3, times: 1 })
  })
})

describe('a setting that applies from the next trial on', () => {
  const setting = { label: 'Trial ends at', unit: 'cm', min: 20, max: 90, applies: 'nextTrial' as const }
  const task = machine({
    run: { entry: [beginTrial], on: { 'enter:goal': go('pause', reward, endTrial('hit')), 'enter:more': stay(set({ far: 200 })) } },
    pause: { on: { 'exit:goal': go('run') } },
  }, {
    variables: { far: { initial: 70, setting }, ms: { initial: 70, setting: { label: 'Reward', min: 40, max: 300 } }, n: { initial: 0 } },
    buttons: { near: { label: 'Near', do: [set({ far: 25 })] } },
    record: { perTrial: ['far'] },
  })

  it('waits until one starts, whose record has it; its own says that it waits', async () => {
    const changed: Array<Record<string, unknown>> = [], s = session(task, { changed }).at(0)
    s.lines()
    expect(await s.answer(set({ far: 40 }))).toEqual({ seq: 0 })
    expect(s.lines()).toEqual(['0/0 set {"far":40} from the next trial on (operator)'])
    expect([s.engine.variables.far, s.engine.waits, changed]).toEqual([70, { far: 40 }, []])
    // the trial that runs keeps the one that it began with, also in the table
    s.at(1, 'enter:goal').at(2)
    expect(s.engine.trials[0]!.values).toEqual({ far: 70 })
    expect([s.engine.variables.far, s.engine.waits]).toEqual([70, { far: 40 }])
    s.at(3, 'exit:goal')
    expect([s.engine.variables.far, s.engine.waits, changed]).toEqual([40, {}, [{ far: 40, ms: 70, n: 0 }]])
    expect(s.log.filter((r) => r.type === 'trial' && r.edge === 'start').map((r) => 'variables' in r && r.variables.far)).toEqual([70, 40])
  })

  it('can be changed again, added to and taken back while it waits', async () => {
    const s = session(task).at(0).ask(set({ far: 40 }), set({ far: { add: 5 } }))
    expect(s.engine.waits).toEqual({ far: 45 })
    expect(await s.answer(set({ far: { add: 50 } }))).toEqual({ refused: 'The setting "Trial ends at" can only be 20 to 90 cm, not 95.' })
    s.ask(set({ far: 70 }))
    expect(s.engine.waits).toEqual({})
    expect(s.at(1, 'enter:goal').at(2, 'exit:goal').engine.variables.far).toBe(70)
  })

  it('beside one that counts at once has a record of its own', () => {
    const changed: Array<Record<string, unknown>> = [], s = session(task, { changed }).at(0)
    s.lines()
    s.ask(set({ far: 40, ms: 100, n: 1 }))
    expect(s.lines()).toEqual(['0/0 set {"far":40} from the next trial on (operator)', '0/0 set {"ms":100,"n":1} (operator)'])
    expect(changed).toEqual([{ far: 70, ms: 100, n: 1 }])
  })

  it('counts at once where the task sets it, or a button: what waits comes after it all the same', () => {
    const s = session(task).at(0).ask(set({ far: 40 }), press('near'))
    expect([s.engine.variables.far, s.engine.waits]).toEqual([25, { far: 40 }])
    s.at(1, 'enter:more')
    expect([s.engine.variables.far, s.engine.waits]).toEqual([200, { far: 40 }])
    expect(s.at(2, 'enter:goal').at(3, 'exit:goal').engine.variables.far).toBe(40)
  })

  it('is started with by a trial that an operator starts, and by one that takes the place of a lost one', () => {
    const s = session(task).at(0).ask(set({ far: 40 }), beginTrial)
    expect([s.engine.trial!.trial, s.engine.variables.far]).toEqual([2, 40])
    // The trial is lost: the one that starts in its place has what was set in it, or before it
    const again = (from: Session) => session(task, { resume: JSON.parse(JSON.stringify(from.engine.snapshot())) }).at(1).engine
    expect(again(s)).toMatchObject({ trial: { trial: 3 }, variables: { far: 40 }, waits: {} })
    expect(again(s.ask(set({ far: 60 }))).variables.far).toBe(60)
    expect(again(s.ask(set({ far: 40 }))).variables.far).toBe(40)
    // and between two trials it goes on waiting
    const between = session(task).at(0).at(1, 'enter:goal').ask(set({ far: 30 }))
    expect(between.engine.snapshot().waits).toEqual({ far: 30 })
    const resumed = session(task, { resume: between.engine.snapshot() }).at(2)
    expect([resumed.engine.variables.far, resumed.engine.waits]).toEqual([70, { far: 30 }])
    expect(resumed.at(3, 'exit:goal').engine.variables.far).toBe(30)
  })
})

describe('a button', () => {
  const offering = (actions: Action[], rest: Omit<Task, 'stateMachine'> = {}, on: State['on'] = {}) =>
    idle({ ...rest, buttons: { go: { label: 'Go on', do: actions } } }, on)

  it('does its actions in their order, and all that comes of them says who pressed it', async () => {
    const task = offering([
      set({ n: { add: 1 } }), { reward: { volumeUl: { var: 'n' } } }, beginTrial, teleport('door'), start('t', 0.5),
      blankFor(0.2),
    ], {}, { 'exit:x': stay(reward) })
    const s = session(task, { ...two, spawns: { door: ['exit:x', 'enter:y'], 'b/start': ['exit:y'] } })
    s.at(0).at(10, 'enter:x').lines()
    expect(await s.answer(press('go'))).toEqual({ seq: 1 })
    s.at(210).at(520)
    expect(s.lines()).toEqual([
      '1/0 press go (operator)', '1/0 set {"n":3} (operator)', '1/0 reward {"volumeUl":3} for trial null (operator)',
      '1/0 trial 1 starts (operator)', '1/0 teleport "door" (operator)', '1/1 timer t due 510 (operator)',
      '1/1 a -> b at start, blank until 210 (operator)',
      // where a button puts the agent is no step of the animal: the task hears of neither zone
      '1/1 exit:x by teleport: nothing (operator)', '1/1 enter:y by teleport: nothing (operator)',
      '1/2 exit:y by switch: nothing (operator)',
      '2/2 world:switched: transition 0 (operator)', '3/2 timer:t: transition 0 (operator)',
    ])
    expect(JSON.parse(JSON.stringify(s.log))).toEqual(s.log)
    // Which button it was: on the press and its six actions, not on what follows from them
    expect(s.log.filter((record) => 'button' in record).map(({ type, button }) => `${type} ${button}`)).toEqual([
      'press go', 'action go', 'action go', 'trial go', 'action go', 'timer go', 'world go',
    ])
  })

  it('puts the agent elsewhere as the task does, whose state machine hears nothing of it', () => {
    const task = offering([teleport('door')], {}, { 'exit:x': stay(reward), 'enter:y': stay(reward) })
    const told = (wanted: Action | ReturnType<typeof press>) =>
      session(task, { ...two, spawns: { door: ['exit:x', 'enter:y'] } }).at(0).at(10, 'enter:x').ask(wanted).only('event').slice(1)
    expect(told(press('go'))).toEqual(['1/1 exit:x by teleport: nothing (operator)', '1/1 enter:y by teleport: nothing (operator)'])
    // It cannot know of a teleport that nobody has written into it
    expect(told(teleport('door'))[0]).toBe('1/1 exit:x by teleport: transition 0 (operator)')
  })

  it('does what the entry of a state would do, but for the name of who did it', async () => {
    const actions = [
      stop, blank, endTrial('x'), cancel('t'), start('t', 1), beginTrial, set({ n: 9 }), show, teleport('door'), goTo('b'),
    ]
    const spawns = { door: ['exit:x'], 'b/start': ['enter:x'] }
    const always = { always: [when({ var: 'n', gt: 8 }, go('s', set({ n: 0 }), endTrial('high')))] }
    const told = (task: Task, does: (s: Session) => unknown) => {
      const s = session(task, { ...two, spawns }).at(0, 'enter:x').at(1)
      s.lines()
      s.calls.length = 0
      does(s)
      const lines = s.lines().filter((line) => !/ (?:press|-> s|enter:go)/.test(line)).map((line) => line.replace(' (operator)', ''))
      return [lines, s.calls, s.engine.frozen, s.engine.display, s.engine.snapshot().operator]
    }
    const pressed = offering(actions)
    Object.assign(pressed.stateMachine.states.s, always)
    // The same done by the task, at a sample at which nothing else happens
    const entered = idle({}, { 'enter:go': [{ do: actions }] })
    Object.assign(entered.stateMachine.states.s, always)
    const own = told(entered, (s) => s.engine.sample({ seq: 1, epoch: 0, t_dev_us: 1000 }, [{ zone: 'go', edge: 'enter' }]))
    expect(told(pressed, (s) => s.ask(press('go')))).toEqual(own)
    // What cannot be done is passed over, and the freeze is the task's
    expect(own[0]).toEqual(expect.arrayContaining([
      '1/0 trial end ignored: no trial is open', '1/0 timer t cancelled (not running)', '1/2 trial 1 ends: high',
    ]))
    expect(own.slice(2)).toEqual([true, 'on', undefined])
  })

  it('is refused if there is none of that name, or where every action is', async () => {
    const s = session(offering([reward]))
    expect(await s.answer(press('go'))).toMatchObject({ refused: expect.stringMatching(/^The session has not begun/) })
    const first = s.engine.perform(press('go'), { ...by, applySeq: 0 })
    s.at(0)
    expect(await first).toEqual({ seq: 0 })
    s.lines()
    for (const [wanted, why] of [
      [press('stop'), 'The experiment has no button "stop".'], [press('constructor'), 'The experiment has no button "constructor".'],
      [{ press: 3 }, 'The action press takes the name of a button, not 3.'],
      [{ press: 'two words' }, 'The action press takes the name of a button, not "two words".'],
      [{ press: 'go', reward: {} }, 'An action is an object with one key, its name, such as {"teleport": "start"}, '
        + 'not {"press":"go","reward":{}}.'],
    ] as const) {
      expect(await s.answer(wanted as never)).toEqual({ refused: why })
      expect(await s.answer(wanted as never, { applySeq: 9 })).toEqual({ refused: why })
    }
    expect(await s.answer(press('go'), { trial: 3 })).toEqual({ refused: 'Trial 3 has not started yet.' })
    expect(await s.answer(press('go'), { applySeq: -1 })).toHaveProperty('refused')
    expect(s.lines()).toEqual([])
    const waits = s.engine.perform(press('go'), { ...by, applySeq: 2 })
    s.at(1).ask(press('go')).at(2)
    expect(await waits).toEqual({ seq: 2 })
    expect(s.only('press')).toEqual(['1/0 press go (operator)', '2/0 press go (operator)'])
    s.ask(endSession)
    expect(await s.answer(press('go'))).toEqual(over('endSession'))
  })

  it('that comes upon a mistake of the experiment stops the session, as the task would', async () => {
    const s = session(offering([set({ n: 1 }), { reward: { durationMs: { factor: 'size' } } }, set({ n: 2 })])).at(0)
    s.lines()
    expect(await s.answer(press('go'))).toEqual({ seq: 0 })
    expect(s.lines()).toEqual([
      '0/0 press go (operator)', '0/0 set {"n":1} (operator)',
      '0/0 fault: The factor "size" has no value: no trial has started yet.', '0/0 end: fault',
    ])
  })

  it('can end the session once all of its actions are done', () => {
    const s = session(offering([endSession, reward])).at(0).ask(press('go'))
    expect(s.lines().slice(1)).toEqual([
      '0/0 press go (operator)', '0/0 endSession {} (operator)', '0/0 reward {"durationMs":70} for trial null (operator)',
      '0/0 end: endSession (operator)',
    ])
  })

  it('that goes to another world cannot be offered where the host has only one', () => {
    expect(() => createTaskEngine(compiled(offering([goTo('b')]), { worlds: { a: {}, b: {} } }), silent))
      .toThrow('the task switches between worlds, which this host cannot do')
  })
})

describe('a session with an operator', () => {
  const json = <T>(value: T): T => JSON.parse(JSON.stringify(value))
  const task = machine({
    run: {
      entry: [beginTrial, start('t', 1)],
      on: { 'timer:t': go('run', endTrial('late')), 'enter:goal': go('run', endTrial('hit')) },
    },
  }, { variables: { n: { initial: 0 } } })

  it('goes on from a snapshot with what the operator holds, whatever became of the trial', () => {
    const s = session(task, two).at(0).ask(stop).at(500).ask(blank, move, stop, start('t', 2), blankFor(4))
    const snapshot = json(s.engine.snapshot())
    // the trial is lost, and with it the timer and the switch; the operator is not
    expect(snapshot).toMatchObject({
      enter: true, timers: [], transition: null, world: 'a', operator: { frozen: true, display: 'blank' },
    })
    const again = session(task, { ...two, resume: snapshot })
    expect(again.engine.snapshot()).toEqual(snapshot)
    again.at(1000)
    expect(again.lines()).toEqual([
      '0/0 put into a', '0/0 display "blank" (operator)', '0/0 freeze true (operator)', '0/0 -> run (resumed)',
      '0/0 trial 2 starts', '0/0 timer t due 2000',
    ])
    expect(again.calls).toEqual(['0/0@1000 display blank', '0/0@1000 freeze true'])
    expect(json(again.engine.snapshot())).toMatchObject({ operator: { frozen: true, display: 'blank' } })
    // between two trials nothing is lost, and what is theirs still says so
    const between = session(idle(), two).at(0).ask(start('t', 1), blankFor(2)).at(1)
    const goesOn = session(idle(), { ...two, resume: json(between.engine.snapshot()) }).at(2).at(1500).at(2500)
    expect(goesOn.only('event')).toEqual([
      '1/0 timer:t: transition 0 (operator)', '2/0 world:switched: transition 0 (operator)',
    ])
    const nothing = session(idle(), two).at(0).ask(stop, move, blank, show).engine.snapshot()
    expect(nothing).not.toHaveProperty('operator')
  })

  it('gives the same log when it is run again from its samples and its log', () => {
    const samples: Array<[ms: number, ...events: string[]]> =
      [[0], [300, 'enter:goal'], [700, 'exit:goal'], [900], [1500], [2600, 'enter:goal'], [2700]]
    const s = session(task, two)
    const asked: Record<number, Action[]> = {
      1: [set({ n: { add: 3 } }), stop, blankFor(0.25)], 2: [start('t', { var: 'n' })],
      3: [{ reward: { volumeUl: { var: 'n' } } }, endTrial('by_hand')], 5: [move, beginTrial, cancel('t')],
      6: [endSession],
    }
    samples.forEach((sample, i) => s.at(...sample).ask(...(asked[i] ?? [])))
    expect(askedIn(s.log).map(({ applySeq }) => applySeq)).toEqual([1, 1, 1, 2, 3, 3, 5, 5, 5, 6])
    const again = session(task, two)
    for (const { action, applySeq } of askedIn(s.log)) void again.engine.perform(action, { ...by, applySeq })
    for (const sample of samples) again.at(...sample)
    expect(JSON.stringify(again.log)).toBe(JSON.stringify(s.log))
    expect(again.calls).toEqual(s.calls)
  })

  it('of which one was the press of a button: its actions come with it, those after it do not', () => {
    const offering: Task = { ...task, buttons: { next: { label: 'Next', do: [set({ n: 7 }), beginTrial, reward] } } }
    const s = session(offering, two).at(0).ask(press('next'), reward, press('next')).at(1).ask(stop)
    const asked = askedIn(s.log, s.task)
    expect(asked.map(({ action }) => Object.keys(action)[0])).toEqual(['press', 'reward', 'press', 'freeze'])
    const again = session(offering, two)
    for (const { action, applySeq } of asked) void again.engine.perform(action, { ...by, applySeq })
    expect(again.at(0).at(1).log).toEqual(s.log)
  })
})

describe('the engine and its host', () => {
  const at = (seq: number) => ({ seq, epoch: 0, t_dev_us: seq })

  it('take no action from inside a sample or another action', () => {
    const calls: Array<(engine: TaskEngine) => void> = [(engine) => engine.sample(at(1), [])]
    calls.push((engine) => { void engine.perform(reward, by) })
    for (const call of calls) {
      let engine: TaskEngine | null = null
      engine = createTaskEngine(compiled(idle()), { ...silent, reward: () => { if (engine) call(engine) } })
      engine.sample(at(0), [])
      expect(() => engine!.perform(reward, by)).toThrow(/was called while the task engine was running/)
    }
    const inside = createTaskEngine(compiled(machine({ s: { entry: [reward] } })),
      { ...silent, reward: () => { void inside.perform(stop, by) } })
    expect(() => inside.sample(at(0), []))
      .toThrow('perform() was called while the task engine was running a sample')
  })

  it('stop when the host fails: whoever called hears of it', async () => {
    const failing = () => {
      const engine = createTaskEngine(compiled(idle()),
        { ...silent, reward: () => { throw new Error('the valve is stuck') } })
      engine.sample(at(0), [])
      return engine
    }
    const now = failing()
    expect(() => now.perform(reward, by)).toThrow('the valve is stuck')
    expect(now.ended).toBe('fault')
    const later = failing()
    void later.perform(reward, { ...by, applySeq: 1 })
    const waits = later.perform(stop, { ...by, applySeq: 1 })
    expect(() => later.sample(at(1), [])).toThrow('the valve is stuck')
    expect(later.ended).toBe('fault')
    expect(await waits).toEqual(over('fault'))
  })
})

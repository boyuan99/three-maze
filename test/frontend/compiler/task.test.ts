// compileTask (src/compiler/task.ts; plan items TS-04, TS-12): every default of a task written out,
// the trial table expanded, a result that does not depend on the order of keys, and the diagnostics
// that need the table or the session's seed.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { hashJson } from '../../../src/compiler/hash.ts'
import { compileTask } from '../../../src/compiler/task.ts'
import { expandTrials } from '../../../src/compiler/trials.ts'
import { valueAt } from '../../../src/experiment/diagnostics.ts'
import type {
  Action, ExperimentFile, Factor, NumberOperand, PlainVariable, SwitchWorld, Task, Transition,
} from '../../../src/experiment/types.ts'
import { adrExample } from '../task/harness.ts'

const tmaze: ExperimentFile & { task: Task } = JSON.parse(
  readFileSync(new URL('../task/fixtures/tmazeAlternation.experiment.json', import.meta.url), 'utf8'))

/** The same JSON with the keys of every object in reverse order. */
const reversed = <T>(value: T): T => {
  if (Array.isArray(value)) return value.map(reversed) as T
  if (value === null || typeof value !== 'object') return value
  return Object.fromEntries(Object.entries(value).reverse().map(([key, v]) => [key, reversed(v)])) as T
}

describe('a compiled task', () => {
  it('has every default written out: the example of ADR-0005', () => {
    const goal = {
      if: null, do: [{ reward: { durationMs: 70 } }, { trial: { end: 'rewarded' } }], goto: 'interTrial',
    }
    expect(compileTask(adrExample().task)).toEqual({
      diagnostics: [],
      task: {
        // By itself, without the file it is from, a task has one world
        worlds: { world: { taskParams: {} } },
        initialWorld: 'world',
        variables: {},
        buttons: {},
        guards: {},
        initial: 'run',
        states: {
          run: {
            entry: [{ trial: 'start' }],
            exit: [],
            on: { 'enter:endNorth': [goal], 'enter:endSouth': [goal] },
            always: [],
          },
          interTrial: {
            entry: [
              { display: 'blank' }, { freeze: true }, { teleport: 'start' },
              { timer: { start: 'iti', duration: 2 } },
            ],
            exit: [],
            on: { 'timer:iti': [{ if: null, do: [{ display: 'on' }, { freeze: false }], goto: 'run' }] },
            always: [],
          },
        },
        end: { maxTrials: 100, maxDuration: null, whenBlocksDone: false },
        recordPerTrial: [],
        trials: null,
      },
    })
  })

  it('has its trial table, its named guards and its variables: the T-maze', () => {
    const { task, diagnostics } = compileTask(tmaze.task)
    expect(diagnostics).toEqual([])
    expect(task.trials).toEqual(expandTrials(tmaze.task.trials))
    expect(task.trials!.trials).toHaveLength(120)
    expect(task.guards).toEqual(tmaze.task.guards)
    expect(task.variables).toEqual({
      choice: { enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: true, setting: null },
      lastChoice: { enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: false, setting: null },
    })
    expect(task.states.evaluate.always).toEqual([
      { if: 'isCorrect', do: [{ reward: { volumeUl: 4 } }, { trial: { end: 'correct' } }], goto: 'consume' },
      { if: null, do: [{ trial: { end: 'error' } }], goto: 'consume' },
    ])
    expect(task.end).toEqual({ maxTrials: null, maxDuration: 3600, whenBlocksDone: true })
    expect(task.recordPerTrial).toEqual(['choice', 'lastChoice', 'itiDuration'])
  })

  /** The smallest task there is, with more parts. */
  const smallest = (rest: Partial<Task> = {}): Task =>
    ({ stateMachine: { initial: 's', states: { s: {} } }, ...rest })

  it('fills in the smallest task there is', () => {
    expect(compileTask(smallest({ variables: { n: { initial: 0 } } })).task).toEqual({
      worlds: { world: { taskParams: {} } },
      initialWorld: 'world',
      variables: { n: { enum: null, initial: 0, resetEachTrial: false, setting: null } },
      buttons: {},
      guards: {},
      initial: 's',
      states: { s: { entry: [], exit: [], on: {}, always: [] } },
      end: { maxTrials: null, maxDuration: null, whenBlocksDone: false },
      recordPerTrial: [],
      trials: null,
    })
  })

  it('has a count over the last trials as a number that begins at 0, with what it counts in full', () => {
    const { task, diagnostics } = compileTask(smallest({
      variables: {
        good: { countOf: 'hit', inLast: 10 },
        chosen: { among: ['hit', 'miss', 'late'], countOf: ['miss', 'hit'], inLast: 5 },
      },
      record: { perTrial: ['good'] },
    }))
    const number = { enum: null, initial: 0, resetEachTrial: false, setting: null }
    expect(task.variables).toEqual({
      good: { ...number, count: { countOf: ['hit'], inLast: 10, among: null } },
      chosen: { ...number, count: { countOf: ['miss', 'hit'], inLast: 5, among: ['hit', 'miss', 'late'] } },
    })
    expect([task.recordPerTrial, diagnostics]).toEqual([['good'], []])
    const list = smallest({ variables: { good: { countOf: ['hit'], inLast: 10 } } })
    expect(compileTask(list).task.variables.good).toEqual(task.variables.good)
  })

  it('has every switch between worlds in full, whichever way it is written', () => {
    const switches: Array<[SwitchWorld | string, object]> = [
      ['b', { world: 'b', spawn: 'start', transition: { type: 'cut' } }],
      [{ world: { param: 'context' }, spawn: 'door' },
        { world: { param: 'context' }, spawn: 'door', transition: { type: 'cut' } }],
      [{ world: 'b', transition: { type: 'cut' } },
        { world: 'b', spawn: 'start', transition: { type: 'cut' } }],
      // What says that nothing is kept is the same as what says nothing: no key that a session has not known
      [{ world: 'b', keep: 'none' }, { world: 'b', spawn: 'start', transition: { type: 'cut' } }],
      [{ world: 'b', keep: 'pose' }, { world: 'b', keep: 'pose', spawn: 'start', transition: { type: 'cut' } }],
      [{ world: 'b', transition: { type: 'blank', duration: 2 } },
        { world: 'b', spawn: 'start',
          transition: { type: 'blank', duration: 2, color: '#000000', motion: 'freeze' } }],
      [{ world: 'b', transition: { type: 'fade', duration: 0.5, color: '#80FF00', motion: 'continue' } },
        { world: 'b', spawn: 'start',
          transition: { type: 'fade', duration: 0.5, color: '#80ff00', motion: 'continue' } }],
    ]
    const actions = switches.map(([switchWorld]): Action => ({ switchWorld }))
    const { s } = compileTask({
      stateMachine: {
        initial: 's',
        states: { s: { entry: actions, exit: actions, on: { 'timer:t': [{ do: actions }] },
          always: [{ do: actions }] } },
      },
    }).task.states
    const full = switches.map(([, switchWorld]) => ({ switchWorld }))
    for (const list of [s.entry, s.exit, s.on['timer:t'][0].do, s.always[0].do]) expect(list).toEqual(full)
  })

  it('knows the worlds with their parameters, and where a session starts', () => {
    const worlds = { b: { taskParams: { ms: 70, side: 'left' } }, a: {} }
    const { task } = compileTask(smallest({ record: { perTrial: ['side', 'none'] } }),
      { worlds, initialWorld: 'b' })
    expect(JSON.stringify(task.worlds))
      .toBe('{"a":{"taskParams":{}},"b":{"taskParams":{"ms":70,"side":"left"}}}')
    expect([task.initialWorld, task.recordPerTrial]).toEqual(['b', ['side']])
    expect(compileTask(smallest(), { worlds }).task.initialWorld).toBe('b')
    task.worlds.b.taskParams.ms = 0
    expect(worlds.b.taskParams.ms).toBe(70)
  })

  it('ends with its blocks unless it says otherwise', () => {
    const end = (rest: Partial<Task>) => compileTask(smallest(rest)).task.end.whenBlocksDone
    const blocks = [{ id: 'a', trials: 1 }]
    expect(end({ trials: { blocks } })).toBe(true)
    expect(end({ trials: { blocks }, end: { whenBlocksDone: false } })).toBe(false)
    expect(end({ trials: { blocks: [] } })).toBe(false)
    expect(end({ trials: { seed: 1 } })).toBe(false)
  })

  it('records per trial what is not recorded anyway: variables, factors and parameters', () => {
    const recorded = (perTrial: string[], rest: Partial<Task> = {}) => compileTask(smallest({
      variables: { choice: { initial: '' } },
      trials: {
        factors: { iti: { choice: [1] } },
        blocks: [{ id: 'a', trials: 1 }, { id: 'b', trials: 1, params: { p: 1 } }],
      },
      record: { perTrial },
      ...rest,
    })).task.recordPerTrial
    expect(recorded(['p', 'outcome', 'choice', 'block', 'iti', 'trial', 'world', 'choice']))
      .toEqual(['p', 'choice', 'iti'])
    // a variable of that name is another thing
    expect(recorded(['outcome'], { variables: { outcome: { initial: 0 } } })).toEqual(['outcome'])
  })

  it('is the same for any order of the keys, down to its text', () => {
    const one = compileTask(tmaze.task).task, other = compileTask(reversed(tmaze.task)).task
    expect(Object.keys(reversed(tmaze.task))).not.toEqual(Object.keys(tmaze.task))
    expect(JSON.stringify(other)).toBe(JSON.stringify(one))
    expect(hashJson(other)).toBe(hashJson(one))
    expect(Object.keys(one.states)).toEqual(['consume', 'evaluate', 'iti', 'run'])
  })

  it('shares nothing with the file, which stays as it was', () => {
    const source = structuredClone(tmaze.task)
    const { task } = compileTask(source)
    task.states.iti.entry.length = 0
    task.states.run.on['enter:goalL'][0].do.length = 0
    ;(task.guards.isCorrect as { any: unknown[] }).any.length = 0
    task.variables.choice.enum!.length = 0
    task.recordPerTrial.length = 0
    task.trials!.trials[0].params.rewardRule = 'changed'
    expect(source).toEqual(tmaze.task)
  })
})

describe('the seed given at session start', () => {
  it('replaces the one in the file', () => {
    const own = compileTask(tmaze.task).task.trials!, given = compileTask(tmaze.task, { seed: 7 }).task.trials!
    expect([own.seed, given.seed]).toEqual([20261006, 7])
    expect(given).toEqual(expandTrials({ ...tmaze.task.trials, seed: 7 }))
    expect(hashJson(given)).not.toBe(hashJson(own))
    expect(compileTask(tmaze.task, { seed: undefined }).task.trials).toEqual(own)
  })

  it('must be a seed', () => {
    const { task, diagnostics } = compileTask(tmaze.task, { seed: -1 })
    expect(diagnostics).toEqual([{
      severity: 'error', code: 'TM105', pointer: '/task/trials/seed',
      message: 'The seed must be an integer from 0 to 9007199254740991, not -1.',
    }])
    expect(task.trials).toBeNull()
    expect(task.end.whenBlocksDone).toBe(true)
  })
})

describe('what an experiment offers the operator', () => {
  const offering = (): Task => ({
    variables: {
      wait: { initial: 5, setting: { max: 60, min: 0, label: 'Break between trials', unit: 's' } },
      n: { initial: 0 },
      drop: { initial: 4, setting: { label: 'Reward', min: 1, max: 10 } },
    },
    buttons: {
      stop: { label: 'End the session', do: [{ endSession: {} }] },
      away: { do: [{ switchWorld: 'b' }, { set: { n: 1 } }], label: 'Lights off' },
    },
    stateMachine: { initial: 's', states: { s: {}, a: {} } },
  })

  it('is in the compiled task in full', () => {
    const { task, diagnostics } = compileTask(offering())
    expect(diagnostics).toEqual([])
    expect(task.variables).toEqual({
      wait: {
        enum: null, initial: 5, resetEachTrial: false, setting: { label: 'Break between trials', unit: 's', min: 0, max: 60 },
      },
      n: { enum: null, initial: 0, resetEachTrial: false, setting: null },
      drop: { enum: null, initial: 4, resetEachTrial: false, setting: { label: 'Reward', unit: '', min: 1, max: 10 } },
    })
    expect(task.buttons).toEqual({
      stop: { label: 'End the session', do: [{ endSession: {} }] },
      away: {
        label: 'Lights off',
        do: [{ switchWorld: { world: 'b', spawn: 'start', transition: { type: 'cut' } } }, { set: { n: 1 } }],
      },
    })
  })

  it('stands there in the order of the file, which the operator sees; its hash knows no order', () => {
    const one = compileTask(offering()).task, other = compileTask(reversed(offering())).task
    expect([one, other].map(({ variables, buttons }) => [variables, buttons].map(Object.keys))).toEqual([
      [['wait', 'n', 'drop'], ['stop', 'away']], [['drop', 'n', 'wait'], ['away', 'stop']],
    ])
    expect(Object.keys(one.states)).toEqual(['a', 's'])
    expect(hashJson(other)).toBe(hashJson(one))
  })

  it('may start as the operator has chosen', () => {
    const file = offering(), { task, diagnostics } = compileTask(file, { variables: { drop: 10, wait: 0 } })
    expect(diagnostics).toEqual([])
    expect(Object.values(task.variables).map(({ initial }) => initial)).toEqual([0, 0, 10])
    expect(file).toEqual(offering())
    expect(hashJson(task)).not.toBe(hashJson(compileTask(file).task))
    // As if it had stood in the file
    const { wait, drop } = file.variables as Record<string, PlainVariable>
    wait.initial = 0
    drop.initial = 10
    expect(compileTask(file).task).toEqual(task)
  })

  it.each<[what: string, chosen: Record<string, unknown>, says: string]>([
    ['beyond the limits', { drop: 11 }, 'TM304 /task/variables/drop: The setting "Reward" can only be 1 to 10, not 11.'],
    ['below them', { wait: -1 }, 'TM304 /task/variables/wait: The setting "Break between trials" can only be 0 to 60 s, not -1.'],
    ['that is no number', { wait: '5' }, 'TM304 /task/variables/wait: The setting "Break between trials" can only be 0 to 60 s, not "5".'],
    ['that is none at all', { wait: NaN }, 'TM304 /task/variables/wait: The setting "Break between trials" can only be 0 to 60 s, not NaN.'],
    ['for a variable that is no setting', { n: 1 }, 'TM201 /task: The experiment has no setting "n"; there are "wait", "drop".'],
    ['for one that is not there', { constructor: 1 }, 'TM201 /task: The experiment has no setting "constructor"; there are "wait", "drop".'],
  ])('and says so if they have chosen a value %s', (_, chosen, says) => {
    const { task, diagnostics } = compileTask(offering(), { variables: chosen as Record<string, number> })
    expect(diagnostics.map((d) => `${d.code} ${d.pointer}: ${d.message}`)).toEqual([says])
    expect(diagnostics[0].severity).toBe('error')
    expect(task).toEqual(compileTask(offering()).task)
  })

  it('takes only the values of a list where the variable has one', () => {
    const task = offering()
    Object.assign(task.variables!.drop, { enum: [0, 2, 4, 8, 16] })
    const choose = (drop: number) => compileTask(task, { variables: { drop } }).diagnostics.map(({ message }) => message)
    expect([choose(8), choose(5), choose(16)]).toEqual([
      [], ['The setting "Reward" can only be 2 or 4 or 8, not 5.'], ['The setting "Reward" can only be 2 or 4 or 8, not 16.'],
    ])
  })
})

describe('diagnostics', () => {
  /** A task whose blocks a and b give the parameter p, with one factor f and one action list. */
  const using = (factor: Factor, actions: Action[]): Task => ({
    variables: { arm: { enum: ['left', 'right'], initial: 'left' }, count: { initial: 0 } },
    trials: {
      seed: 1,
      factors: { f: factor },
      blocks: [{ id: 'a', trials: 2, params: { p: 1 } }, { id: 'b', trials: 20, params: { p: 'no' } }],
    },
    stateMachine: { initial: 's', states: { s: { on: { 'enter:z': [{}, { do: actions }] } } } },
  })
  /** The first action of that list, in the file. */
  const at = '/task/stateMachine/states/s/on/enter:z/1/do/0'
  const wait = (duration: NumberOperand): Action => ({ timer: { start: 'iti', duration } })
  const check = (task: Task) => {
    const { diagnostics } = compileTask(task)
    for (const { pointer } of diagnostics) expect(valueAt({ task }, pointer), pointer).toBeDefined()
    return diagnostics.map((d) => `${d.severity} ${d.code} ${d.pointer}: ${d.message}`)
  }

  it('say why there is no trial table', () => {
    const { seed: _, ...unseeded } = tmaze.task.trials!
    expect(check({ ...tmaze.task, trials: unseeded })).toEqual([
      'error TM306 /task/trials: The factor "itiDuration" is drawn at random, so the trials need a seed.',
    ])
    expect(check(using({ choice: ['a', 'b'], weights: [1] }, []))).toEqual([
      'error TM405 /task/trials/factors/f/weights: The factor "f" needs one weight for each of its 2 values, '
      + 'not 1.',
    ])
  })

  it('find the planned trial in which a timer would have no duration', () => {
    const needs = 'The timer "iti" needs a number of seconds, 0 or more, but in trial'
    // the first drawn value below 0 is the one that would stop the session
    const task = using({ uniform: [-1, 9] }, [wait({ factor: 'f' })])
    const first = expandTrials(task.trials)!.trials.find((trial) => (trial.factors.f as number) < 0)!
    expect(check(task)).toEqual([
      `error TM306 ${at}/timer/duration/factor: ${needs} ${first.trial} (block "${first.block}") the factor "f" `
      + `is ${first.factors.f}.`,
    ])
    const never: Factor = { uniform: [0, 9] }
    expect(check(using(never, [wait({ factor: 'f' })]))).toEqual([])
    expect(check(using(never, [wait({ param: 'p' })]))).toEqual([
      `error TM306 ${at}/timer/duration/param: ${needs} 3 (block "b") the block parameter "p" is "no".`,
    ])
    // what a variable will hold is not known here
    expect(check(using(never, [wait({ var: 'count' })]))).toEqual([])
    // nor in which trial a button is pressed, so that every one counts
    const pressed = { ...using(never, []), buttons: { rest: { label: 'Rest', do: [{ trial: 'start' }, wait({ param: 'p' })] } } }
    expect(check(pressed as Task)).toEqual([
      `error TM306 /task/buttons/rest/do/1/timer/duration/param: ${needs} 3 (block "b") the block parameter "p" is "no".`,
    ])
  })

  it('find the planned trial in which a variable would take a value it cannot have', () => {
    const task = using({ balancedShuffle: ['left', 'right', 'both'] },
      [{ set: { arm: { factor: 'f' }, count: { param: 'p' } } }])
    const first = expandTrials(task.trials)!.trials.find((trial) => trial.factors.f === 'both')!
    expect(check(task)).toEqual([
      `error TM304 ${at}/set/arm/factor: The variable "arm" can only be "left" or "right", but in trial `
      + `${first.trial} (block "${first.block}") the factor "f" is "both".`,
      `error TM304 ${at}/set/count/param: The variable "count" is always a number, but in trial 3 (block "b") `
      + 'the block parameter "p" is "no".',
    ])
    expect(check(using({ choice: ['left', 'right'] }, [{ set: { arm: { factor: 'f' } } }]))).toEqual([])
  })

  it('find the planned trial in which a reward would have no size, or a sum no number to add', () => {
    const reward: Action = { reward: { durationMs: { factor: 'f' } } }
    const first = (task: Task, bad: (value: unknown) => boolean) =>
      expandTrials(task.trials)!.trials.find((trial) => bad(trial.factors.f))!
    const some = using({ balancedShuffle: [50, 0, 70] }, [reward])
    const { trial, block } = first(some, (value) => value === 0)
    expect(check(some)).toEqual([
      `error TM306 ${at}/reward/durationMs/factor: A reward needs a number of milliseconds above 0, but in `
      + `trial ${trial} (block "${block}") the factor "f" is 0.`,
    ])
    expect(check(using({ choice: [1] }, [{ reward: { volumeUl: { param: 'p' } } }]))).toEqual([
      `error TM306 ${at}/reward/volumeUl/param: A reward needs a number of microlitres above 0, but in trial 3 `
      + '(block "b") the block parameter "p" is "no".',
    ])
    expect(check(using({ choice: [1] }, [{ set: { count: { add: { param: 'p' } } } }]))).toEqual([
      `error TM306 ${at}/set/count/add/param: "add" needs a number to add to "count", but in trial 3 (block "b") `
      + 'the block parameter "p" is "no".',
    ])
    expect(check(using({ uniform: [1, 9] }, [reward, { set: { count: { add: { factor: 'f' } } } }])))
      .toEqual([])
  })

  it('leave a value that is missing altogether to the checks of the file', () => {
    expect(check(using({ uniform: [0, 1] }, [
      wait({ factor: 'gone' }), { set: { arm: { param: 'gone' }, gone: { param: 'p' } } },
    ]))).toEqual([])
  })

  it('warn of trials beyond the plan that read its parameters and factors', () => {
    const reading = (end: Task['end'], read: Transition): Task => {
      const task = using({ choice: [1] }, [])
      task.stateMachine.states.s.always = [read]
      return { ...task, end }
    }
    const pause: Transition = { do: [wait({ factor: 'f' })] }
    const beyond = (end: Task['end'], read = pause) => check(reading(end, read))
    const warning = 'warning TM306 /task/end/whenBlocksDone: After its 22 planned trials the session goes on '
      + 'with trials that have no parameters and factors, and stops with a fault where the task reads'
    expect(beyond({ whenBlocksDone: false })).toEqual([`${warning} "f".`])
    expect(beyond({ whenBlocksDone: false, maxTrials: 23 })).toEqual([`${warning} "f".`])
    expect(beyond({ whenBlocksDone: false }, { if: { any: [{ not: { param: 'p', eq: 1 } }] } }))
      .toEqual([`${warning} "p".`])
    expect(beyond({ whenBlocksDone: false }, { if: { var: 'count', lt: { param: 'p' } } }))
      .toEqual([`${warning} "p".`])
    // everything that an action or a guard can read counts
    for (const action of [
      { reward: { durationMs: { factor: 'f' } } }, { set: { count: { add: { factor: 'f' } } } },
      { switchWorld: { world: { factor: 'f' } } },
    ] as Action[]) expect(beyond({ whenBlocksDone: false }, { do: [action] })).toEqual([`${warning} "f".`])
    // a parameter that a world gives does not end with the plan
    const { diagnostics } = compileTask(reading({ whenBlocksDone: false }, { if: { param: 'p', eq: 1 } }),
      { worlds: { a: { taskParams: { p: 1 } } } })
    expect(diagnostics).toEqual([])
    // no trial beyond the plan, or none that reads anything
    expect(beyond({ whenBlocksDone: false, maxTrials: 22 })).toEqual([])
    expect(beyond({})).toEqual([])
    expect(beyond({ whenBlocksDone: false }, { if: { var: 'count', lt: 3 } })).toEqual([])
    const [{ fix }] = compileTask(reading({ whenBlocksDone: false }, pause)).diagnostics
    expect(fix?.patch).toEqual([{ op: 'replace', path: '/task/end/whenBlocksDone', value: true }])
  })
})

// The checks of the task (src/experiment/task.ts; TM301-TM306): what cannot work, what is never reached
// and what never ends. The task engine (src/task/engine.ts) has the last word on what is certain, so
// it runs some of the machines here.
import { describe, expect, it } from 'vitest'
import { compileTask } from '../../../src/compiler/task.ts'
import { readExperiment, validateExperiment } from '../../../src/experiment/index.ts'
import type { Task } from '../../../src/experiment/index.ts'
import { createTaskEngine } from '../../../src/task/engine.ts'
import { changedTmaze, check, fixed, hallway, placeIn, places, renameKey } from './helpers.ts'
import type { Case, Change, Json } from './helpers.ts'

const WARNINGS = ['TM301', 'TM302', 'TM303']
const each = (cases: readonly Case[]) => it.each(cases)('%s', (_, change, at, expected) => {
  const file = changedTmaze(change)
  const { code, severity } = check(file, at, expected)
  expect(severity).toBe(WARNINGS.includes(code) ? 'warning' : 'error')
  // Mistakes of the task leave a file that an editor can show and repair
  if (code.startsWith('TM3')) expect(readExperiment(JSON.stringify(file)).file).toEqual(file)
})
/** Leads the way out of `run` after a timeout to another state. */
const detour = (states: Json, more: Json): void => {
  Object.assign(states, more)
  states.run.on['timer:timeout'][0].goto = Object.keys(more)[0]
}

describe('a block that is taken out once the animals are trained', () => {
  it('leaves an experiment that runs: what still asks for its value gets a warning', () => {
    const list = validateExperiment(changedTmaze(({ file }) => { file.task.trials.blocks.shift() }))
    expect(list.map(({ severity, code, pointer }) => `${severity} ${code} ${pointer}`))
      .toEqual(['warning TM304 /task/guards/isCorrect/any/0/eq'])
    expect(list[0]!.message).toMatch(/can only be "alternate", so this comparison comes out the same every time\.$/)
  })
})

describe('states', () => {
  each([
    ['one nobody reaches', ({ states }) => { states.orphan = { entry: [{ display: 'blank' }] } },
      'TM301 S/orphan'],
    ['one that is never left', ({ states }) => { detour(states, { stop: {} }) }, 'TM302 S/stop'],
    ['one that ends its trial and stays',
      ({ states }) => { detour(states, { stop: { entry: [{ trial: { end: 'x' } }] } }) },
      'TM302 S/stop'],
  ])

  it('that are cut off together are named by the first of them', () => {
    const file = changedTmaze(({ states }) => Object.assign(states, {
      // a circle, and a chain that leads back
      a: { always: [{ goto: 'b' }] }, b: { always: [{ if: 'isCorrect', goto: 'a' }, { goto: 'iti' }] },
      c: { always: [{ goto: 'd' }] }, d: { always: [{ goto: 'iti' }] },
    }))
    const list = validateExperiment(file)
    expect(places(list)).toEqual(['TM301 S/a', 'TM301 S/c'].map(at => placeIn(file, at)))
    expect(list.map(d => d.related)).toEqual([[placeIn(file, 'S/b')], [placeIn(file, 'S/d')]])
    expect(list.map(d => d.message)).toEqual([
      'No transition leads from the initial state to the states "a" and "b".',
      'No transition leads to state "c", and only it leads to "d".',
    ])
  })

  it('may be the only one, as in foraging, if something ends the session', () => {
    const foraging = (end: Json, on: Json[]) => hallway(({ file }) => {
      const states = { forage: { on: { 'enter:endNorth': [{ do: on }] } } }
      file.task = { stateMachine: { initial: 'forage', states }, end }
    })
    const reward = { reward: { durationMs: 70 } }
    expect(validateExperiment(foraging({ maxDuration: 1800 }, [reward]))).toEqual([])
    check(foraging({}, [reward]), 'TM302 S/forage')
    check(foraging({ maxDuration: 1800 }, []), 'TM302 S/forage')
    // One state can also run trial after trial
    const trials = foraging({ maxTrials: 100 }, [{ trial: { end: 'done' } }, { trial: 'start' }])
    trials.task.stateMachine.states.forage.entry = [{ trial: 'start' }]
    expect(validateExperiment(trials)).toEqual([])
  })

  it('are not judged while a transition leads nowhere: the state it misses may be the one', () => {
    const file = changedTmaze(({ states }) => {
      states.orphan = {}
      states.run.on['timer:timeout'][0].goto = 'elsewhere'
    })
    check(file, 'TM201 S/run/on/timer:timeout/0/goto',
      { says: /there are "iti", "run", "evaluate", "consume" and "orphan"/ })
  })
})

describe('transitions behind one without a condition', () => {
  each([
    ['are never taken, whatever they wait for', ({ states }) => {
      states.run.on['timer:timeout'] = [{ goto: 'iti' }, { if: 'isLong', goto: 'consume' }]
    }, 'TM303 S/run/on/timer:timeout/1', { fix: 'none', says: /^This transition at "timer:timeout" of state "run" is never taken/ }],
  ])

  it('are fine where every one before has a condition', () => {
    expect(validateExperiment(changedTmaze(({ states }) => {
      states.run.on['timer:timeout'] = [{ if: 'isLong', goto: 'consume' }, { goto: 'iti' }]
    }))).toEqual([])
  })
})

describe('transitions that need no event', () => {
  const judge = 'TM305 S/evaluate/always/0'
  each([
    // It is all that led to "consume", which is no second mistake, nor is a state that nothing leaves then
    ['one that lacks its goto', ({ states }) => { delete states.evaluate.always[0].goto }, judge, {
      fix: 'none',
      says: /^A transition in "always" of state "evaluate" has no "goto" and changes nothing that its condition/,
    }],
    ['one that lacks its goto and stands alone', ({ states }) => {
      states.evaluate.always = [{ if: 'isRewarded', do: [{ reward: { durationMs: 70 } }] }]
    }, judge],
    ['one that sets what no guard there reads', ({ states }) => {
      states.evaluate.always.unshift({ if: 'isLong', do: [{ set: { lastChoice: 'none' } }] })
    }, judge],
    ['one that waits by going round', ({ states }) => {
      states.evaluate.always = [{ if: 'isRewarded', goto: 'consume' }, { goto: 'evaluate' }]
    }, 'TM305 S/evaluate/always/1',
    { says: /leads back to the state itself and changes nothing that the conditions before it/ }],
    ['one that waits by going round under a guard', ({ states }) => {
      states.evaluate.always.unshift({ if: { not: 'isRewarded' }, goto: 'evaluate' })
    }, judge, { says: /leads back to the state itself and changes nothing that its condition depends on/ }],
    // What is wrong there may be the very thing that would have changed something
    ['one with a misspelt variable', ({ states }) => {
      states.evaluate.always.unshift({ if: { var: 'choice', ne: 'none' }, do: [{ set: { choic: 'none' } }] })
    }, 'TM201 S/evaluate/always/0/do/0/set/choic', { meant: 'choice', fix: 'repairs' }],
    ['one whose guard misspells it', ({ states }) => {
      states.evaluate.always.unshift({ if: { var: 'choic', ne: 'none' }, do: [{ set: { choice: 'none' } }] })
    }, 'TM201 S/evaluate/always/0/if/var', { meant: 'choice', fix: 'repairs' }],
    ['one that reads a variable as a factor', ({ states }) => {
      states.evaluate.always.unshift({ if: { factor: 'choice', ne: 'none' },
        do: [{ set: { choice: 'none' } }] })
    }, 'TM201 S/evaluate/always/0/if/factor', { fix: 'repairs' }],
    ['one whose guard is misspelt', ({ task, states }) => {
      task.guards.hasChosen = { var: 'choice', ne: 'none' }
      states.evaluate.always.unshift({ if: 'hasChosn', do: [{ set: { choice: 'none' } }] })
    }, 'TM201 S/evaluate/always/0/if', { meant: 'hasChosen', fix: 'repairs' }],
    ['one behind a variable of the wrong form', ({ task, states }) => {
      task.variables.choice.resetEachTrial = 'yes'
      states.evaluate.always.unshift({ if: { var: 'choice', ne: 'none' }, do: [{ trial: 'start' }] })
    }, 'TM105 /task/variables/choice/resetEachTrial'],
    ['one with an action of the wrong form', ({ states }) => {
      states.evaluate.always.unshift({ if: { var: 'choice', ne: 'none' }, do: [{ set: 'none' }] })
    }, 'TM105 S/evaluate/always/0/do/0/set'],
  ])
})

describe('timers', () => {
  each([
    ['awaited under a misspelt name',
      ({ states }) => { renameKey(states, '/consume/on/timer:consume', 'timer:consum') },
      'TM303 S/consume/on/timer:consum', { meant: 'consume', fix: 'repairs' }],
    ['awaited in another letter case',
      ({ states }) => { renameKey(states, '/consume/on/timer:consume', 'timer:Consume') },
      'TM303 S/consume/on/timer:Consume', { meant: 'consume', fix: 'repairs' }],
    ['started and awaited nowhere',
      ({ states }) => { states.run.entry.push({ timer: { start: 'extra', duration: 3 } }) },
      'TM303 S/run/entry/1/timer/start', { fix: 'none' }],
    ['stopped but never started', ({ states }) => { states.run.exit[0].timer.cancel = 'timout' },
      'TM303 S/run/exit/0/timer/cancel', { meant: 'timeout', fix: 'repairs' }],
  ])
})

describe('values', () => {
  each([
    ['a variable is set to one it cannot have',
      ({ states }) => { states.run.on['enter:goalLeft'][0].do[0].set.choice = 'letf' },
      'TM304 S/run/on/enter:goalLeft/0/do/0/set/choice', { meant: 'left', fix: 'repairs' }],
    ['a variable is compared with one', ({ task }) => { task.guards.isCorrect.any[1].eq = 'nome' },
      'TM304 /task/guards/isCorrect/any/1/eq', { meant: 'none', fix: 'repairs' }],
    ['a parameter is compared with one no block gives it',
      ({ task }) => { task.guards.isCorrect.any[0].eq = 'anny' },
      'TM304 /task/guards/isCorrect/any/0/eq', { meant: 'any', fix: 'repairs' }],
    ['a number in quotes', ({ task }) => { task.guards.isLong.ge = '3' },
      'TM304 /task/guards/isLong/ge', { fix: 'repairs', says: /without quotes/ }],
    ['a first value that is not allowed', ({ task }) => { task.variables.choice.initial = 'nothing' },
      'TM304 /task/variables/choice/initial', { fix: 'none', says: /"none", "left" or "right"/ }],
    ['a variable set to a factor of other values',
      ({ states }) => { states.iti.entry[4].set.probe = { factor: 'rewardMs' } },
      'TM304 S/iti/entry/4/set/probe/factor', { says: /can be 50.*always true or false/ }],
    ['two that never agree', ({ task }) => { task.guards.isCorrect.any[2].ne = { factor: 'rewardMs' } },
      'TM304 /task/guards/isCorrect/any/2/ne/factor'],
    ['an order between texts', ({ task }) => { task.guards.isLong = { var: 'choice', lt: 'left' } },
      'TM306 /task/guards/isLong/var', { says: /"lt" compares numbers/ }],
  ])

  it('are wrong once, and the list is to blame where one is used all over', () => {
    const lacks = changedTmaze(({ task }) => { task.variables.lastChoice.enum = ['left', 'right'] })
    const { fix, related } = check(lacks, 'TM304 /task/variables/lastChoice/initial', { fix: 'repairs' })
    expect(fix!.label).toBe('Add "none" to its values')
    expect(related).toHaveLength(2)
    const misspelt = changedTmaze(({ task }) => { task.variables.lastChoice.enum[0] = 'noen' })
    check(misspelt, 'TM304 /task/variables/lastChoice/enum/0', { meant: 'none', fix: 'repairs' })
  })

  it('are wrong in both places where the right one is used as well', () => {
    const file = changedTmaze(({ task, states }) => {
      states.run.on['enter:goalRight'][0].do[0].set.choice = 'letf'
      task.guards.isLong = { var: 'choice', eq: 'letf' }
    })
    const { related } = check(file, 'TM304 /task/guards/isLong/eq', { meant: 'left', fix: 'repairs' })
    expect(related).toEqual([placeIn(file, 'S/run/on/enter:goalRight/0/do/0/set/choice')])
  })

  it('in quotes keep what they say without them', () => {
    const inQuotes = (text: string) => changedTmaze(({ task }) => {
      task.guards.isRewarded.all[1].not.eq = text
    })
    for (const [text, value] of [['true', true], ['False', false]] as const) {
      const file = inQuotes(text)
      const repaired = fixed(file, check(file, 'TM304 /task/guards/isRewarded/all/1/not/eq'))
      expect(repaired.task.guards.isRewarded.all[1].not.eq).toBe(value)
    }
  })

  it('of every timer have to be numbers of seconds, not only those of the first', () => {
    const file = changedTmaze(({ task, states }) => {
      // after one from a range, in "iti", and a plain one, in "run"
      task.trials.factors.rewardMs = { choice: [1, 'long'] }
      states.consume.entry[1].timer.duration = { factor: 'rewardMs' }
    })
    check(file, 'TM306 S/consume/entry/1/timer/duration/factor', { says: /can be "long"/ })
  })

  it('of something that is wrong itself are not judged, but all others are', () => {
    const file = changedTmaze(({ task, states }) => {
      task.stateMachine.states = { broken: 3, ...states }
      task.variables.choice.enum = 5
      states.run.on['enter:goalLeft'][0].do[0].set = { choice: 'left', probe: 'yes' }
      states.consume.on['timer:consume'][1].do[0].set.lastChoice = 'nome'
    })
    expect(places(validateExperiment(file))).toEqual([
      'TM105 /task/variables/choice/enum', 'TM105 S/broken',
      'TM304 S/run/on/enter:goalLeft/0/do/0/set/probe',
      'TM304 S/consume/on/timer:consume/1/do/0/set/lastChoice',
    ].map(at => placeIn(file, at)))
  })
})

describe('trials', () => {
  const only = (factor: Json): Change => ({ task, states }) => {
    const blocks = [{ id: 'main', trials: 10, params: { rewardRule: 'any' } }]
    task.trials = { factors: { itiDuration: factor }, blocks }
    states.iti.entry.splice(4, 1)
    task.guards.isCorrect.any.splice(1, 2)
    task.record.perTrial = ['choice', 'itiDuration']
  }
  each([
    ['factors without a seed', ({ task }) => { delete task.trials.seed },
      'TM306 /task/trials', { fix: 'repairs', says: /"itiDuration", "probeTrial" and "rewardMs" .*"seed"/ }],
    ['a range without a seed', only({ uniform: [2, 4] }), 'TM306 /task/trials', { fix: 'repairs' }],
    ['a choice without a seed', only({ choice: [2, 4] }), 'TM306 /task/trials', { fix: 'repairs' }],
    ['a weighted choice without a seed', only({ choice: [2, 4], weights: [0.5, 1] }), 'TM306 /task/trials',
      { fix: 'repairs' }],
    ['factors without a block', ({ task }) => { delete task.trials.blocks }, 'TM306 /task/trials',
      { fix: 'none', says: /no block/ }],
    ['factors without a block and a seed',
      ({ task }) => { delete task.trials.blocks; delete task.trials.seed },
      'TM306 /task/trials', { fix: 'none', says: /no block.*no "seed"/ }],
    ['a parameter one block does not have', ({ task }) => { delete task.trials.blocks[0].params },
      'TM306 /task/trials/blocks/0', { fix: 'none', says: /^Block "shaping" has no parameter "rewardRule"/ }],
    ['a parameter one block misspells',
      ({ task }) => { task.trials.blocks[1].params = { rewardRul: 'alternate' } },
      'TM306 /task/trials/blocks/1/params/rewardRul', { meant: 'rewardRule', fix: 'repairs' }],
    ['a duration that is a text',
      ({ states }) => { states.iti.entry[5].timer.duration = { param: 'rewardRule' } },
      'TM306 S/iti/entry/5/timer/duration/param', { says: /can be "any".*seconds/ }],
    ['a duration below 0', ({ task }) => { task.trials.factors.itiDuration = { choice: [2, -1] } },
      'TM306 S/iti/entry/5/timer/duration/factor', { says: /can be -1/ }],
    ['a duration out of a range that begins below 0',
      ({ task }) => { task.trials.factors.itiDuration.uniform = [-0.5, 4] },
      'TM306 S/iti/entry/5/timer/duration/factor', { says: /can be -0\.5/ }],
    ['trials that end but never start', ({ states }) => {
      states.iti.entry = [{ timer: { start: 'iti', duration: 2 } }]
    }, 'TM306 S/run/on/timer:timeout/0/do/0/trial', { says: /No state and no transition starts a trial/ }],
    ['a factor read before the first trial',
      ({ states }) => { states.iti.entry.push(states.iti.entry.shift()) },
      'TM306 S/iti/entry/3/set/probe/factor', { says: /before a trial has started/ }],
    ['a range upside down', ({ task }) => { task.trials.factors.itiDuration.uniform = [4, 2] },
      'TM405 /task/trials/factors/itiDuration/uniform', { fix: 'repairs' }],
    ['weights for other values', ({ task }) => { task.trials.factors.probeTrial.weights = [1, 2, 3] },
      'TM405 /task/trials/factors/probeTrial/weights', { fix: 'none', says: /3 weights for 2 values/ }],
    ['weights without a chance', ({ task }) => { task.trials.factors.probeTrial.weights = [0, 0] },
      'TM405 /task/trials/factors/probeTrial/weights', { fix: 'none' }],
    ['no seed for a rehearsal, where every session draws its own', ({ file, task }) => {
      file.version = '1.1'
      task.trials.seedPerSession = true
      delete task.trials.seed
    }, 'TM306 /task/trials', { fix: 'repairs', says: /needs a "seed", also with "seedPerSession": a rehearsal/ }],
  ])

  /** The file with a factor whose values stand for amounts of a reward. */
  const drawn = (rewardMs: Json) => changedTmaze(({ file, task }) => {
    file.version = '1.1'
    task.trials.factors.rewardMs = rewardMs
  })

  it.each<[wish: Json, says: RegExp, least: number]>([
    [{ balancedShuffle: [50, 70, 70, 70], maxRun: 2 },
      /cannot keep the value 70 to 2 in a row: it is 3 of the 4 values.* has to be 3 or more\.$/, 3],
    [{ balancedShuffle: [70, 50, 70], maxRun: 1 }, /cannot keep the value 70 from coming twice in a row/, 2],
    [{ balancedShuffle: [50, 50, 70, 70, 70, 70, 70], maxRun: 2 }, /it is 5 of the 7 values/, 3],
  ])('%j cannot be drawn: the place and the least that can are said', (wish, says, least) => {
    const found = check(drawn(wish), 'TM405 /task/trials/factors/rewardMs/maxRun', { fix: 'repairs', says })
    expect(fixed(drawn(wish), found).task.trials.factors.rewardMs.maxRun).toBe(least)
    expect(places(validateExperiment(drawn({ ...wish, maxRun: least })))).toEqual([])
  })

  it('a value that is alone cannot be kept from coming in every trial', () => {
    const found = check(drawn({ balancedShuffle: [70, 70], maxRun: 9 }), 'TM405 /task/trials/factors/rewardMs/maxRun',
      { fix: 'repairs', says: /has only the value 70, which comes in every trial/ })
    expect(fixed(drawn({ balancedShuffle: [70, 70], maxRun: 9 }), found).task.trials.factors.rewardMs)
      .toEqual({ balancedShuffle: [70, 70] })
  })

  it('what belongs to one way of drawing is not taken beside another', () => {
    const at = 'TM105 /task/trials/factors/rewardMs'
    check(drawn({ choice: [50, 70], maxRun: 3 }), at, { fix: 'none', says: /has "maxRun", which goes with "balancedShuffle" only/ })
    check(drawn({ balancedShuffle: [50, 70], weights: [1, 2] }), at, { says: /has "weights", which goes with "choice" only/ })
  })
})

describe('a value of a trial that is read before one has started', () => {
  /** The first state waits for the animal, and only then a trial starts. */
  const waiting = (wait: Json, more: Change = () => {}): Json => changedTmaze((parts) => {
    const { file, states, task } = parts
    file.version = '1.1'
    states.wait = { on: { 'enter:goalLeft': [{ goto: 'iti' }] }, ...wait }
    task.stateMachine.initial = 'wait'
    more(parts)
  })
  const probe = { factor: 'probeTrial', eq: true }

  it('stops the session at once if the first state reads it', () => {
    const says = /^The session begins with state "wait", which reads the factor "probeTrial" before a trial/
    const [first, last] = [{ goto: 'iti', if: probe }, { goto: 'iti', if: { var: 'choice', eq: 'left' } }]
    expect(check(waiting({ always: [first] }), 'TM306 S/wait/always/0/if/factor', { says }).severity).toBe('error')
    const guards: Change = ({ task }) => { task.guards.isProbe = { any: [{ not: probe }, 'isLong'] } }
    // the first comparison is made in any case, also in a guard that has a name
    check(waiting({ always: [{ if: { all: ['isProbe', probe] }, goto: 'iti' }] }, guards),
      'TM306 /task/guards/isProbe/any/0/not/factor', { says })
    // whether the second is, depends on the first
    const { severity } = check(waiting({ always: [last, first] }), 'TM306 S/wait/always/1/if/factor')
    expect(severity).toBe('warning')
  })

  it('may stop it if the task can come there before the first trial', () => {
    const file = waiting({ on: {
      'enter:goalLeft': [{ goto: 'iti' }],
      'enter:goalRight': [{ do: [{ reward: { durationMs: { factor: 'rewardMs' } } }] }],
    } })
    const { severity, related } = check(file, 'TM306 S/wait/on/enter:goalRight/0/do/0/reward/durationMs/factor', {
      says: /^State "wait" reads the factor "rewardMs", and it can come to that before the first trial has/,
    })
    expect([severity, related]).toEqual(['warning', undefined])
    // after a trial its values can still be read
    file.task.stateMachine.initial = 'iti'
    file.task.stateMachine.states.consume.on['timer:consume'][0].goto = 'wait'
    expect(places(validateExperiment(file))).toEqual([])
  })
})

describe('what a variable comes to', () => {
  const adding = (step: Json, variable: Json, more: Change = () => {}): Json => changedTmaze((parts) => {
    parts.file.version = '1.1'
    parts.task.variables.laps = variable
    parts.states.iti.entry.push({ set: { laps: { add: step } } })
    more(parts)
  })
  const at = 'S/iti/entry/6/set/laps/add', list = { enum: [0, 1, 2], initial: 0 }

  it('is an error if adding leads out of its list every time', () => {
    for (const step of [0.5, 3, -4]) check(adding(step, list), `TM304 ${at}`)
    check(adding(2, { enum: [0, 1], initial: 0 }), `TM304 ${at}`,
      { says: /^Adding 2 to the variable "laps" never gives a value that it can have: it can only be 0 or 1\.$/ })
    check(adding({ factor: 'rewardMs' }, list), `TM304 ${at}/factor`, { says: /^Adding the factor "rewardMs" to/ })
  })

  it('is a warning if it will lead out of it in the end', () => {
    const { severity } = check(adding(1, list), `TM304 ${at}`, { says: /it only ever grows: nothing sets it back/ })
    expect(severity).toBe('warning')
    check(adding(-1, { enum: [0, 1, 2], initial: 2 }), `TM304 ${at}`, { says: /only ever shrinks/ })
  })

  it.each<[why: string, variable: Json, change?: Change]>([
    ['it has no list', { initial: 0 }], ['every trial sets it back', { ...list, resetEachTrial: true }],
    ['the task sets it back', list, ({ states }) => { states.consume.entry.push({ set: { laps: 0 } }) }],
    ['it also shrinks', list, ({ states }) => { states.consume.entry.push({ set: { laps: { add: -1 } } }) }],
    ['a guard looks at it', list,
      ({ states }) => { states.evaluate.always.unshift({ if: { var: 'laps', ge: 2 }, goto: 'consume' }) }],
  ])('is no matter if %s', (_, variable, change) => {
    expect(places(validateExperiment(adding(1, variable, change)))).toEqual([])
  })

  it('is no reward and no time if it never has a value that is one', () => {
    const sized = (variable: Json, more: Change = () => {}) => changedTmaze((parts) => {
      parts.file.version = '1.1'
      parts.task.variables.size = variable
      parts.states.consume.entry.push({ reward: { durationMs: { var: 'size' } } })
      more(parts)
    })
    check(sized({ initial: 0 }), 'TM306 S/consume/entry/2/reward/durationMs/var', {
      says: /of the variable "size", which is never anything but 0; it needs a number of milliseconds above 0\.$/,
    })
    const setTo = (value: Json): Change =>
      ({ states }) => { states.iti.entry.push({ set: { size: value } }) }
    // it may well begin with 0, if it gets another value on the way
    for (const value of [70, { factor: 'rewardMs' }, { add: 10 }]) {
      expect(places(validateExperiment(sized({ initial: 0 }, setTo(value))))).toEqual([])
    }
    check(sized({ initial: 0 }, setTo(-1)), 'TM306 S/consume/entry/2/reward/durationMs/var',
      { says: /never anything but 0 or -1/ })
  })

  describe('is no reward, either, while nothing has set it yet:', () => {
    const gives = { reward: { volumeUl: { var: 'size' } } }, setsIt = { set: { size: 5 } }
    const sized = (initial: number, more: Change, variable: Json = {}) => changedTmaze((parts) => {
      parts.file.version = '1.1'
      parts.task.variables.size = { initial, ...variable }
      more(parts)
    })
    const read = (at: string) => `S/${at}/reward/volumeUl/var`

    it('a warning, if it can come to that before', () => {
      const late: Change = ({ states }) => {
        states.run.on['enter:pit'][0].do.unshift(gives)
        states.consume.entry.push(gives, setsIt)
      }
      const file = sized(0, late)
      const { severity, related } = check(file, `TM306 ${read('run/on/enter:pit/0/do/0')}`, {
        says: /^State "run" reads the variable "size" for a reward, and it can come to that while the variable still is 0/,
      })
      expect([severity, related]).toEqual(['warning', [placeIn(file, read('consume/entry/2'))]])
      expect(places(validateExperiment(sized(1, late)))).toEqual([])
    })

    it('an error, if the session begins with it', () => {
      const atOnce: Change = ({ states }) => { states.iti.entry.push(gives, setsIt) }
      const { severity } = check(sized(0, atOnce), `TM306 ${read('iti/entry/6')}`, {
        says: /^The session begins with state "iti", which reads the variable "size" for a reward, and it starts as 0:/,
      })
      expect(severity).toBe('error')
    })

    it('not if it is set on every way there, in every trial if each sets it back', () => {
      const before: Change = ({ states }) => {
        states.iti.entry.push(setsIt)
        states.consume.entry.push(gives)
      }
      expect(places(validateExperiment(sized(0, before)))).toEqual([])
      expect(places(validateExperiment(sized(0, before, { resetEachTrial: true })))).toEqual([])
      const first: Change = ({ states }) => {
        states.iti.entry.unshift(setsIt) // and then the trial starts
        states.consume.entry.push(gives)
      }
      expect(places(validateExperiment(sized(0, first)))).toEqual([])
      check(sized(0, first, { resetEachTrial: true }), `TM306 ${read('consume/entry/2')}`)
    })

    it.each([['has a name', 'isSized'], ['has none', { var: 'size', gt: 0 }]])(
      'not if a condition looks at it before, that %s', (_, guard: Json) => {
        const careful: Change = ({ task, states }) => {
          task.guards.isSized = { not: { var: 'size', le: 0 } }
          states.run.on['enter:pit'][0].if = 'isSized'
          states.consume.entry.push(setsIt)
          states.run.on['enter:goalLeft'].unshift({ if: guard, do: [gives], goto: 'evaluate' })
        }
        expect(places(validateExperiment(sized(0, careful)))).toEqual([])
      })
  })

  it('is found through a long row of variables that remember the last trials', () => {
    // each is set to the one before it at every end of a trial: three ways into each, millions through all
    const remembering = (first: Json) => changedTmaze(({ file, task, states }) => {
      file.version = '1.1'
      for (let i = 0; i < 20; i++) task.variables[`size${i}`] = { initial: 0 }
      const set = Object.fromEntries(Array.from({ length: 20 }, (_, i) =>
        [`size${i}`, i ? { var: `size${i - 1}` } : first]))
      for (const { do: actions } of states.evaluate.always) actions.push({ set })
      states.iti.entry.push({ set })
      states.consume.entry.push({ reward: { durationMs: { var: 'size19' } } })
    })
    expect(places(validateExperiment(remembering({ factor: 'rewardMs' })))).toEqual([])
    check(remembering(0), 'TM306 S/consume/entry/2/reward/durationMs/var', { says: /never anything but 0;/ })
  })
})

describe('guards', () => {
  each([
    ['one that refers to itself', ({ task }) => { task.guards.isLong = { all: ['isLong'] } },
      'TM306 /task/guards/isLong/all/0', { says: /refers to itself/ }],
    ['two that refer to each other', ({ task }) => { task.guards.isCorrect = { not: 'isRewarded' } },
      'TM306 /task/guards/isRewarded/all/0', { says: /in a circle/ }],
  ])

  /** As many named ones as said, g0 with one that uses g1, and so on; the last compares something. */
  const chain = (count: number, uses: (next: string) => Json) => changedTmaze(({ task, states }) => {
    for (let i = 0; i < count; i++) {
      task.guards[`g${i}`] = i < count - 1 ? uses(`g${i + 1}`) : { var: 'choice', eq: 'left' }
    }
    states.evaluate.always[0].if = { all: [states.evaluate.always[0].if, 'g0'] }
  })

  it('that use each other can be many, but not so many that nobody can decide them', () => {
    const twice = (next: string) => ({ any: [next, { not: next }] })
    for (const file of [chain(200, next => ({ not: next })), chain(13, twice)]) {
      expect(places(validateExperiment(file))).toEqual([])
    }
    // each uses the next one twice, so that every one more doubles the work: these would take years
    const list = validateExperiment(chain(80, twice))
    expect(places(list)).toEqual(['TM306 /task/guards/g65'])
    expect(list[0]!.message).toMatch(/^The condition "g65" makes more than 10000 comparisons with the conditions/)
    check(chain(201, next => ({ not: next })), 'TM306 /task/guards/g0', { says: /more than 200 one behind the other/ })
  })
})

describe('what is right', () => {
  it.each<[string, Change]>([
    ['a state that ends the session',
      ({ states }) => { detour(states, { stop: { entry: [{ endSession: {} }] } }) }],
    ['a guarded way out of a circle', ({ states }) => {
      states.evaluate.always = [{ if: 'isRewarded', goto: 'consume' }, { goto: 'again' }]
      states.again = { always: [{ goto: 'evaluate' }] }
    }],
    ['factors that leave nothing to chance', ({ task }) => {
      delete task.trials.seed
      task.trials.factors = {
        itiDuration: { uniform: [2, 2] },
        probeTrial: { choice: [false, true], weights: [1, 0] },
        rewardMs: { balancedShuffle: [70] },
      }
    }],
    ['a comparison by size with a number that is not on the list', ({ task }) => {
      task.variables.laps = { enum: [1, 10, 100, 'many'], initial: 1 }
      task.guards.isLong = { var: 'laps', lt: 50 }
    }],
    ['names that every object has by itself', ({ world, states, task }) => {
      world.zones.constructor = { ...world.zones.pit }
      states.run.on['exit:constructor'] = [{ goto: 'toString' }]
      states.toString = { always: [{ goto: 'iti' }] }
      task.variables.valueOf = { initial: 1 }
      task.record.perTrial.push('valueOf')
    }],
  ])('%s', (_, change) => { expect(places(validateExperiment(changedTmaze(change)))).toEqual([]) })
})

describe('the task engine agrees', () => {
  const blank = { do: [{ display: 'blank' }] }
  const end = { do: [{ endSession: {} }] }
  const set = (n: number) => ({ do: [{ set: { n } }] })
  const other = (n: number) => ({ do: [{ set: { other: n } }] })
  const b = { entry: end.do }
  const early = { timer: { start: 't', duration: { factor: 'iti' } } }

  it.each<[code: 'TM305' | 'TM306' | null, what: string, states: Json]>([
    ['TM305', 'one state leads to itself', { a: { always: [{ goto: 'a' }] } }],
    ['TM305', 'two lead to each other', {
      a: { always: [{ goto: 'b' }] }, b: { always: [{ goto: 'c' }] }, c: { always: [{ goto: 'b' }] },
    }],
    ['TM305', 'a circle ends the session, which ends only after the event',
      { a: { always: [{ ...end, goto: 'a' }] } }],
    ['TM305', 'a transition has neither a guard nor a goto', { a: { always: [blank] } }],
    ['TM305', 'it sets a variable, over and over', { a: { always: [set(2)] } }],
    ['TM305', 'its guard sees no change', { a: { always: [{ if: 'isOne', ...blank }] } }],
    ['TM305', 'its guard sees nothing of the change', { a: { always: [{ if: 'isOne', ...other(2) }] } }],
    ['TM305', 'nor does a guard before it', {
      a: { always: [{ if: { any: ['isTwo', { var: 'n', gt: 2 }] }, goto: 'b' }, other(2)] }, b,
    }],
    ['TM305', 'it waits by going round', { a: { always: [{ if: 'isTwo', goto: 'b' }, { goto: 'a' }] }, b }],
    ['TM305', 'a new trial changes nothing that its guard reads', {
      a: { always: [{ if: 'isOne', do: [{ trial: 'start' }] }] },
    }],
    ['TM305', 'a guard that does not hold comes before the circle', {
      a: { always: [{ if: 'isTwo', ...set(1) }, { goto: 'b' }] }, b: { always: [{ goto: 'a' }] },
    }],
    [null, 'its guard sees the change', { a: { always: [{ if: 'isOne', ...set(2) }] } }],
    [null, 'its guard sees it through another guard', { a: { always: [{ if: { not: 'isTwo' }, ...set(2) }] } }],
    [null, 'a guard before it sees the change', {
      a: { always: [{ if: { var: 'other', eq: 2 }, goto: 'b' }, { if: 'isOne', ...other(2) }] }, b,
    }],
    [null, 'its guard sees what the state does when it is left and entered again', {
      a: {
        entry: [{ set: { n: { var: 'other' } } }], exit: other(3).do,
        always: [{ if: { var: 'n', eq: 0 }, goto: 'a' }],
      },
    }],
    [null, 'its guard sees a variable that starts anew with the trial', {
      a: {
        entry: [{ set: { fresh: false } }],
        always: [{ if: { var: 'fresh', eq: false }, do: [{ trial: 'start' }] }],
      },
    }],
    [null, 'its guard sees the factors of the next trial', {
      a: { entry: [{ trial: 'start' }], always: [{ if: { factor: 'turn', eq: 1 }, do: [{ trial: 'start' }] }] },
    }],
    [null, 'a guard leads out before the circle closes', {
      a: { always: [{ if: 'isOne', goto: 'b' }, { goto: 'c' }] }, b, c: { always: [{ goto: 'a' }] },
    }],
    ['TM306', 'the initial state reads a factor before the first trial', {
      a: { entry: [early, { trial: 'start' }], on: { 'timer:t': [end] } },
    }],
    [null, 'it reads the factor after the trial has started', {
      a: { entry: [{ trial: 'start' }, early], on: { 'timer:t': [end] } },
    }],
  ])('%s: %s', (code, _, states) => {
    const task = {
      variables: { n: { initial: 1 }, other: { initial: 0 }, fresh: { initial: true, resetEachTrial: true } },
      guards: { isOne: { var: 'n', eq: 1 }, isTwo: { var: 'n', eq: 2 } },
      trials: {
        seed: 1, factors: { iti: { uniform: [1, 2] }, turn: { balancedShuffle: [1, 2] } },
        blocks: [{ id: 'main', trials: 6 }],
      },
      stateMachine: { initial: 'a', states },
    }
    const list = validateExperiment(hallway(({ file }) => { file.task = task }))
    const errors = list.filter(({ severity }) => severity === 'error')
    expect(errors.map(d => d.code)).toEqual(code ? [code] : [])
    const faults: string[] = []
    const engine = createTaskEngine(compileTask(task as unknown as Task).task, {
      log: (entry) => { if (entry.type === 'fault') faults.push(entry.message) },
      teleport: () => ({ epoch: 1, changes: [] }), freeze() {}, display() {}, reward() {}, endSession() {},
    })
    engine.sample({ seq: 0, epoch: 0, t_dev_us: 0 }, [])
    expect(faults).toHaveLength(code ? 1 : 0)
  })
})

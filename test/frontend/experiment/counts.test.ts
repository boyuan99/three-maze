// A variable that counts over the last trials by itself (src/experiment/types.ts, TrialCount): what is wrong
// with one, in words, and what repairs it; what can be done to it, and what can be asked of it. How it counts is
// the task engine's business (../task/counts.test.ts).
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import {
  formatExperiment, MOST_IN_LAST, neededVersion, readExperiment, validateExperiment,
} from '../../../src/experiment/index.ts'
import { schemaAt } from '../../../src/experiment/schema.ts'
import { changedTmaze, check, fixed, places, tmaze } from './helpers.ts'
import type { Case, Change, Expected, Json } from './helpers.ts'

/** The T-maze with a count of the good ones of its last ten trials, which a guard asks for and a reward begins anew. */
const counting = (change: Change = () => {}): Json => changedTmaze((parts) => {
  const { file, states, task } = parts
  file.version = '1.1'
  task.variables.right = { countOf: 'correct', inLast: 10 }
  task.guards.isTrained = { var: 'right', ge: 8 }
  states.consume.on['timer:consume'].unshift({ if: 'isTrained', do: [{ set: { right: 0 } }], goto: 'iti' })
  task.record.perTrial.push('right')
  change(parts)
})
const RIGHT = '/task/variables/right', RESET = 'S/consume/on/timer:consume/0/do/0/set/right'
const each = (cases: readonly Case[]) => it.each(cases)('%s', (_, change, at, expected) => {
  check(counting(change), at, expected)
})
const right = (change: (count: Json) => void): Change => ({ task }) => change(task.variables.right)
const trained = (change: (guard: Json) => void): Change => ({ task }) => change(task.guards.isTrained)

describe('a count over the last trials', () => {
  it('is right as it is, with one outcome or several, and with those that count as trials', () => {
    for (const count of [
      { countOf: 'correct', inLast: 1 }, { countOf: ['correct', 'probe'], inLast: MOST_IN_LAST },
      { countOf: 'correct', inLast: 10, among: ['correct', 'error'] },
    ]) {
      const file = counting(({ task }) => { task.variables.right = count })
      if (count.inLast === 1) file.task.guards.isTrained.ge = 1
      expect(places(validateExperiment(file)), JSON.stringify(count)).toEqual([])
      expect(compileExperiment(file, { rapierVersion: '0.14.0' }).ok).toBe(true)
    }
    expect(schemaAt('/$defs/trialCount/properties/inLast').maximum).toBe(MOST_IN_LAST)
  })

  it('belongs to format 1.1, and is written on one line, its keys in their order', () => {
    const file = counting()
    expect([neededVersion(tmaze()), neededVersion(file)]).toEqual(['1.0', '1.1'])
    file.version = '1.0'
    check(file, 'TM107 /version', {
      fix: 'repairs', says: /it uses a variable that counts over the last trials, which came with format 1\.1\.$/,
    })
    file.task.variables.right = { among: ['correct', 'error'], inLast: 10, countOf: 'correct' }
    const text = formatExperiment(file)
    expect(text).toContain('"version": "1.1"')
    expect(text).toContain('      "right": { "countOf": "correct", "inLast": 10, "among": ["correct", "error"] }\n')
    expect(readExperiment(text).file).toEqual({ ...file, version: '1.1' })
  })

  each([
    ['of an outcome that is misspelt', right((count) => { count.countOf = 'corect' }), `TM201 ${RIGHT}/countOf`,
      { meant: 'correct', fix: 'repairs', says: /^Variable "right" refers to the outcome "corect", which/ }],
    ['of one that no trial ends with', right((count) => { count.countOf = ['correct', 'sleepy'] }),
      `TM201 ${RIGHT}/countOf/1`, {
        fix: 'none', says: /"sleepy", which does not exist; there are "timeout", "correct", "error" and "probe"\.$/,
      }],
    ['among one that is misspelt', right((count) => { count.among = ['correct', 'eror'] }),
      `TM201 ${RIGHT}/among/1`, { meant: 'error', fix: 'repairs' }],
    ['of no outcome', right((count) => { delete count.countOf }), `TM104 ${RIGHT}`, {
      says: /^Variable "right" has no "countOf"; it must be an outcome, such as "correct", or a list of them\.$/,
    }],
    ['of a number', right((count) => { count.countOf = 8 }), `TM105 ${RIGHT}/countOf`,
      { fix: 'none', says: /must be an outcome, such as "correct", or a list of them, not 8\.$/ }],
    ['of an empty list', right((count) => { count.countOf = [] }), `TM105 ${RIGHT}/countOf`],
    ['that does not say in how many', right((count) => { delete count.inLast }), `TM104 ${RIGHT}`,
      { says: /has no "inLast"; it must be a whole number from 1 to 1000\.$/ }],
    ['in none', right((count) => { count.inLast = 0 }), `TM105 ${RIGHT}/inLast`,
      { says: /must be a whole number from 1 to 1000, not 0\.$/ }],
    ['in too many', right((count) => { count.inLast = MOST_IN_LAST + 1 }), `TM105 ${RIGHT}/inLast`],
    ['in a half', right((count) => { count.inLast = 9.5 }), `TM105 ${RIGHT}/inLast`],
    ['in a text', right((count) => { count.inLast = '10' }), `TM105 ${RIGHT}/inLast`, { fix: 'repairs' }],
    ['among one outcome that is no list', right((count) => { count.among = 'correct' }),
      `TM105 ${RIGHT}/among`, { fix: 'repairs' }],
    ['with another word for a key', ({ task }) => { task.variables.right = { countOf: 'correct', window: 10 } },
      `TM103 ${RIGHT}/window`, { meant: 'inLast', fix: 'repairs' }],
    ['that is to begin somewhere', right((count) => { count.initial = 0 }), `TM103 ${RIGHT}/initial`, {
      fix: 'repairs', says: /; one that counts over the last trials begins at 0 and goes by itself\.$/,
    }],
    ['with a list of values', right((count) => { count.enum = [0, 1] }), `TM103 ${RIGHT}/enum`, { fix: 'repairs' }],
    ['that is to begin anew with every trial', right((count) => { count.resetEachTrial = true }),
      `TM103 ${RIGHT}/resetEachTrial`, { fix: 'repairs' }],
    ['that the operator is to set', right((count) => { count.setting = { label: 'Right', min: 0, max: 10 } }),
      `TM103 ${RIGHT}/setting`, {
        fix: 'repairs',
        says: /; one that counts over the last trials goes by itself, and all that an operator can do with it is to begin it anew, with a button that sets it to 0\.$/,
      }],
    ['of an outcome that does not count as a trial', right((count) => { count.among = ['error', 'probe'] }),
      `TM304 ${RIGHT}/countOf`, {
        fix: 'repairs',
        says: /^Variable "right" counts the outcome "correct", but "among" does not have it: no trial that ended/,
      }],
  ])

  it('is the whole mistake if a task ends no trial at all', () => {
    const file = counting(({ states }) => {
      for (const way of [...states.evaluate.always, ...states.run.on['timer:timeout']]) {
        way.do = way.do.filter((action: Json) => !action.trial)
      }
    })
    check(file, `TM201 ${RIGHT}/countOf`, { fix: 'none', says: /which does not exist; there are no outcomes\.$/ })
  })

  it('is said to be of an unknown outcome only where the outcomes are known', () => {
    // The end of the trial may be what cannot be read
    check(counting(({ states }) => { states.evaluate.always[0].do[1] = 7 }), 'TM105 S/evaluate/always/0/do/1')
  })
})

describe('to a count', () => {
  each([
    ['nothing can be added', ({ states }) => { states.evaluate.always[0].do.push({ set: { right: { add: 1 } } }) },
      'TM304 S/evaluate/always/0/do/2/set/right',
      { fix: 'repairs', says: /^The variable "right" counts by itself, so nothing can be added to it\.$/ }],
  ])

  it('nor beside another variable, which the repair leaves alone', () => {
    const file = counting(({ states }) => {
      states.evaluate.always[0].do.push({ set: { right: { add: { factor: 'rewardMs' } }, lastChoice: 'left' } })
    })
    const repaired = fixed(file, check(file, 'TM304 S/evaluate/always/0/do/2/set/right', { fix: 'repairs' }))
    expect(repaired.task.stateMachine.states.evaluate.always[0].do[2]).toEqual({ set: { lastChoice: 'left' } })
  })

  const setTo = (value: Json): Change => ({ states }) => { states.consume.on['timer:consume'][0].do[0].set.right = value }
  it.each<[string, Json, Expected]>([
    ['another number', 8, {
      fix: 'none',
      says: /^The variable "right" counts by itself: it cannot be set to 8, only to 0, which begins it anew\.$/,
    }],
    ['a text', 'none', { fix: 'none' }], ['the text 0', '0', { fix: 'repairs' }], ['false', false, { fix: 'repairs' }],
    ['what is read somewhere', { factor: 'rewardMs' }, { fix: 'none', says: /cannot be set to the factor "rewardMs", only/ }],
  ])('%s cannot be given', (_, value, expected) => {
    check(counting(setTo(value)), `TM304 ${RESET}`, expected)
  })
})

describe('what is offered to the operator', () => {
  const button = (...actions: Json[]) => counting(({ task }) => { task.buttons = { own: { label: 'My own', do: actions } } })

  it('can begin a count anew, end a trial that is counted, and be the number that it has to come to', () => {
    expect(places(validateExperiment(button({ set: { right: 0 } })))).toEqual([])
    const sleepy = button({ trial: { end: 'sleepy' } })
    sleepy.task.variables.right.countOf = ['correct', 'sleepy']
    expect(places(validateExperiment(sleepy))).toEqual([])
    expect(places(validateExperiment(counting(({ task }) => {
      task.variables.enough = { initial: 8, setting: { label: 'Right ones', min: 5, max: 10 } }
      task.guards.isTrained = { var: 'right', ge: { var: 'enough' } }
    })))).toEqual([])
  })

  it('can do nothing else with a count', () => {
    check(button({ set: { right: 8 } }), 'TM304 /task/buttons/own/do/0/set/right', { fix: 'none', says: /only to 0, which begins it anew/ })
    check(button({ reward: { volumeUl: 4 } }, { set: { right: { add: 1 } } }), 'TM304 /task/buttons/own/do/1/set/right', { fix: 'repairs' })
  })

  it('is no count when a session is started: there is no value to choose', () => {
    const { diagnostics } = compileExperiment(counting(), { rapierVersion: '0.14.0', variables: { right: 0 } })
    expect(diagnostics.map(({ message }) => message)).toEqual(['The experiment has no setting "right"; there is none.'])
  })
})

describe('what is asked of a count', () => {
  const AT = '/task/guards/isTrained'
  const never = 'so this comparison comes out the same every time.'
  it.each<[string, Json]>([
    ['more than there are trials', { ge: 11 }], ['more than all of them', { gt: 10 }], ['none or more', { ge: 0 }],
    ['fewer than none', { lt: 0 }], ['all or fewer', { le: 10 }], ['a half', { eq: 8.5 }], ['not one too many', { ne: 11 }],
  ])('%s: that comes out the same every time', (_, how) => {
    const [[operator, value]] = Object.entries(how) as [[string, number]]
    const file = counting(({ task }) => { task.guards.isTrained = { var: 'right', ...how } })
    const { severity, message } = check(file, `TM304 ${AT}/${operator}`)
    expect([severity, message]).toEqual(['warning', `The variable "right" is compared with ${value}, but it can only `
      + `be a whole number from 0 to 10, ${never}`])
  })

  it.each<Json>([{ ge: 1 }, { ge: 10 }, { gt: 9 }, { gt: 0 }, { lt: 1 }, { le: 0 }, { le: 9 }, { eq: 0 }, { ne: 10 }])(
    '%j may hold or not', (how) => {
      const file = counting(({ task }) => { task.guards.isTrained = { var: 'right', ...how } })
      expect(places(validateExperiment(file))).toEqual([])
    })

  it('is the same with what is read from the blocks, on either side', () => {
    const criterion = (first: number, second: number, guard: Json) => counting(({ task }) => {
      task.trials.blocks[0].params.criterion = first
      task.trials.blocks[1].params.criterion = second
      task.guards.isTrained = guard
    })
    const asked = { var: 'right', ge: { param: 'criterion' } }, turned = { param: 'criterion', le: { var: 'right' } }
    // Eleven of ten in one of the blocks may be meant: there the task never goes on
    for (const guard of [asked, turned]) expect(places(validateExperiment(criterion(8, 11, guard)))).toEqual([])
    check(criterion(11, 12, asked), `TM304 ${AT}/ge/param`, {
      says: /with the parameter "criterion", but it can only be a whole .* and the parameter "criterion" can only be 11 or 12/,
    })
    check(criterion(11, 12, turned), `TM304 ${AT}/le/var`, { says: /^The parameter "criterion" is compared with the variable/ })
  })

  it('is said once, however often it is asked', () => {
    const file = counting(({ task }) => {
      task.guards.isTrained = { any: [{ var: 'right', ge: 11 }, { var: 'right', gt: 11 }, { var: 'right', ge: 8 }] }
    })
    expect(check(file, `TM304 ${AT}/any/0/ge`).related).toEqual([`${AT}/any/1/gt`])
  })

  each([
    ['a text is no number', trained((guard) => { guard.ge = '8' }), `TM304 ${AT}/ge`,
      { fix: 'repairs', says: /without quotes/ }],
    ['also where it is asked twice', trained((guard) => {
      delete guard.var
      delete guard.ge
      guard.any = [{ var: 'right', eq: '8' }, { var: 'right', eq: '8' }]
    }), `TM304 ${AT}/any/0/eq`, { fix: 'repairs' }],
    ['it is no world', ({ states }) => {
      states.consume.on['timer:consume'][0].do = [{ switchWorld: { world: { var: 'right' } } }]
    }, 'TM304 S/consume/on/timer:consume/0/do/0/switchWorld/world/var', { says: /never names one/ }],
    ['it is no value that another variable can take', ({ task, states }) => {
      task.variables.few = { enum: [0, 1, 2], initial: 0 }
      states.consume.on['timer:consume'][0].do.unshift({ set: { few: { var: 'right' } } })
    }, 'TM304 S/consume/on/timer:consume/0/do/0/set/few/var', { says: /which can be 3, but the variable can only be 0, 1 or 2/ }],
  ])

  it('may be how large a reward is, once there is something to count', () => {
    const reward = { reward: { volumeUl: { var: 'right' } } }
    const at = (where: 'consume' | 'iti') => counting(({ states }) => {
      if (where === 'iti') states.iti.entry.push(reward)
      else states.consume.on['timer:consume'][0].do.unshift(reward)
    })
    expect(places(validateExperiment(at('consume')))).toEqual([])
    check(at('iti'), 'TM306 S/iti/entry/6/reward/volumeUl/var', { says: /it starts as 0: a reward needs a number/ })
  })
})

describe('the end of a trial', () => {
  const passing = (guard: Json): Json => counting(({ states }) => {
    states.iti.always = [{ if: guard, do: [{ trial: { end: 'correct' } }, { trial: 'start' }] }]
  })

  it('changes what a count is, so a chain that asks for it may have an end', () => {
    // Without the count nothing that the condition sees would change
    expect(places(validateExperiment(passing({ var: 'right', lt: 3 })))).toEqual([])
    check(counting(({ states }) => {
      states.iti.always = [{ if: { var: 'lastChoice', eq: 'none' }, do: [{ trial: { end: 'correct' } }] }]
    }), 'TM305 S/iti/always/0', { says: /changes nothing that its condition depends on/ })
  })
})

describe('a repair', () => {
  it('writes the outcome that was meant wherever the count has it', () => {
    const file = counting(({ task }) => { task.variables.right = { countOf: 'corect', inLast: 10, among: ['corect', 'error'] } })
    const diagnostic = check(file, `TM201 ${RIGHT}/countOf`, { meant: 'correct', fix: 'repairs' })
    expect(diagnostic.related).toEqual([`${RIGHT}/among/0`])
    expect(fixed(file, diagnostic).task.variables.right).toEqual({ countOf: 'correct', inLast: 10, among: ['correct', 'error'] })
  })

  it('of a name that is none changes it where trials end and where they are counted', () => {
    const file = counting(({ states, task }) => {
      states.evaluate.always[0].do[1].trial.end = task.variables.right.countOf = 'all right'
    })
    const repaired = fixed(file, check(file, 'TM105 S/evaluate/always/0/do/1/trial/end', { fix: 'repairs' }))
    expect(repaired.task.variables.right.countOf).toBe('all_right')
  })
})

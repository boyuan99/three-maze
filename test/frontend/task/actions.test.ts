// What can be wrong with an action that somebody asks for in the middle of a session (src/task/actions.ts). Its
// forms are written there by hand, so they are held to the schema of the experiment file on thousands of
// actions, right ones and ones with something taken out, put in or exchanged. What the sentences say about
// names and values is in operator.test.ts.
import { describe, expect, it } from 'vitest'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import { schemaErrors } from '../../../src/experiment/schema.ts'
import { LONGEST_NAME } from '../../../src/experiment/types.ts'
import { ACTIONS, PHASE1_ACTIONS, RESERVED_ACTIONS } from '../../../src/experiment/vocabulary.generated.ts'
import { readAction } from '../../../src/task/actions.ts'
import { compiled, machine, start } from './harness.ts'

/** Has every name that is used here. */
const task = compiled(machine({ s: { entry: [start('t', 1)], on: { 'timer:iti': [] } } }, {
  variables: { n: { initial: 1 }, word: { initial: 'x' }, side: { enum: ['left', 1, true], initial: 'left' } },
}), { worlds: { a: {}, b: {} }, initialWorld: 'a' })
const refusal = (action: unknown) => {
  const read = readAction(action, task)
  return 'refused' in read ? read.refused : null
}

const RIGHT: unknown[] = [
  { reward: { durationMs: 70 } }, { reward: { volumeUl: 0.5 } }, { reward: { durationMs: { var: 'n' } } },
  { reward: { volumeUl: { param: 'size' } } }, { teleport: 'start' }, { freeze: true }, { freeze: false },
  { display: 'blank' }, { display: 'on' }, { timer: { start: 't', duration: 0 } },
  { timer: { start: 'iti', duration: { factor: 'wait' } } }, { timer: { start: 't', durationMs: 70 } },
  { timer: { start: 't', durationMs: { var: 'n' } } }, { timer: { cancel: 't' } }, { trial: 'start' },
  { trial: { end: 'hit' } }, { set: { n: 2 } }, { set: { n: { add: -1.5 }, word: '', side: true } },
  { set: { word: { param: 'cue' }, n: { add: { var: 'n' } } } }, { endSession: {} }, { switchWorld: 'b' },
  { switchWorld: { world: 'b' } }, { switchWorld: { world: { var: 'word' }, spawn: 'door' } },
  { switchWorld: { world: 'a', transition: { type: 'cut' } } },
  { switchWorld: { world: 'a', spawn: 'door', transition: { type: 'blank', duration: 2 } } },
  { switchWorld: { world: 'b', transition: { type: 'fade', duration: 0.5, color: '#1a2B3c' } } },
  { switchWorld: { world: 'b', transition: { type: 'fade', duration: 1, motion: 'continue' } } },
]

describe('the form of an action', () => {
  it('is known for every action that the format has, and for no other', () => {
    expect(new Set(RIGHT.map((action) => Object.keys(action as object)[0]))).toEqual(new Set(PHASE1_ACTIONS))
    for (const action of RIGHT) {
      expect([refusal(action), schemaErrors('/$defs/action', action)]).toEqual([null, []])
    }
    for (const name of Object.keys(ACTIONS)) {
      const isReserved = (RESERVED_ACTIONS as readonly string[]).includes(name)
      expect(refusal({ [name]: {} })?.includes('is reserved for a later version') ?? false).toBe(isReserved)
    }
  })

  it('is what the schema asks for, whatever is taken out, put in or exchanged', () => {
    const random = createSplitMix64(20261225)
    const pick = <T>(list: readonly T[]): T => list[random.below(list.length)]!
    const PIECES: unknown[] = [
      null, true, 0, -1, 2.5, '', 'on', 'start', 'two words', '1st', '#12345', '#0a0B0c', [], ['t'], {},
      { var: 'n' }, { var: 'n', param: 'p' }, { add: 1 }, { add: { var: 'n' } }, { type: 'cut' },
      { type: 'cut', duration: 1 }, { end: 'hit' }, { cancel: 't' }, { durationMs: 5 }, 'cut', 'freeze',
      { world: 'b' }, 'b',
    ]
    const KEYS = [
      'reward', 'durationMs', 'volumeUl', 'timer', 'start', 'cancel', 'duration', 'trial', 'end', 'set', 'n',
      'add', 'var', 'param', 'factor', 'world', 'spawn', 'transition', 'type', 'color', 'motion',
      'switchWorld', 'extra',
    ]
    /** The same with one thing changed somewhere in it. */
    const changed = (value: unknown): unknown => {
      const isInside = typeof value === 'object' && value !== null && !Array.isArray(value)
      if (!isInside || random.below(4) === 0) return pick(PIECES)
      const entries = Object.entries(value), at = random.below(entries.length + 1)
      if (at === entries.length) return { ...value, [pick(KEYS)]: pick(PIECES) }
      const [key, inner] = entries[at]!
      if (random.below(4) === 0) return Object.fromEntries(entries.filter((_, i) => i !== at))
      return { ...value, [key]: changed(inner) }
    }
    let right = 0, wrong = 0
    for (let n = 0; n < 40_000; n++) {
      let action = pick(RIGHT)
      for (let i = random.below(3); i >= 0; i--) action = changed(action)
      const isRight = !schemaErrors('/$defs/action', action).length
      // names that are not there and values that a variable cannot have are beyond the schema
      const refused = refusal(action)
      const isFormed = refused === null || /^The experiment has no|^The variable/.test(refused)
      expect(isFormed, `${JSON.stringify(action)}: ${refused}`).toBe(isRight)
      if (isRight) right++
      else wrong++
    }
    expect([right > 1000, wrong > 10_000]).toEqual([true, true])
    // these hardly come up by chance
    for (const color of ['#12345', '#1234567', '123456', '#12345g', '#abcdef\n', 'red']) {
      const action = { switchWorld: { world: 'b', transition: { type: 'fade', duration: 1, color } } }
      expect(schemaErrors('/$defs/action', action), color).not.toEqual([])
      expect(refusal(action), color).toMatch(/^The action switchWorld takes /)
    }
  })

  it('has names that the link can carry and numbers that are some', () => {
    const name = 'a'.repeat(LONGEST_NAME)
    expect(refusal({ trial: { end: name } })).toBeNull()
    const why = 'A name is a letter, then letters, digits or _, 64 in all at most.'
    expect(refusal({ teleport: `${name}a` }))
      .toBe(`The action teleport takes the name of a spawn, not "${name}a". ${why}`)
    expect(refusal({ trial: { end: 'two words' } }))
      .toBe(`The action trial takes "start" or {"end": "<outcome>"}, not {"end":"two words"}. ${why}`)
    expect(refusal({ trial: { stop: 'hit' } }))
      .toBe('The action trial takes "start" or {"end": "<outcome>"}, not {"stop":"hit"}.')
    // as much of it as a sentence can take
    expect(refusal({ teleport: 'x'.repeat(1e5) }))
      .toBe(`The action teleport takes the name of a spawn, not "${'x'.repeat(79)} …. ${why}`)
    // JSON can say more than a number can hold
    for (const text of ['{"set": {"n": 1e999}}', '{"timer": {"start": "t", "duration": 1e999}}',
      '{"reward": {"volumeUl": 1e999}}', '{"set": {"n": {"add": -1e999}}}']) {
      expect(refusal(JSON.parse(text)), text).toMatch(/^The action \w+ takes /)
    }
  })

  it('may be anything that comes from outside, and names of what every object has are no names here', () => {
    const twice = { freeze: true, display: 'on' }
    for (const value of [undefined, null, 3, 'reward', [], [{ freeze: true }], {}, twice]) {
      expect(refusal(value)).toBe('An action is an object with one key, its name, '
        + `such as {"teleport": "start"}, not ${JSON.stringify(value)}.`)
    }
    expect(refusal({ constructor: {} })).toMatch(/^There is no action "constructor", only reward, /)
    expect(refusal({ set: { toString: 1 } })).toBe('The experiment has no variable "toString".')
    expect(refusal({ switchWorld: 'constructor' })).toBe('The experiment has no world "constructor".')
    expect(refusal(JSON.parse('{"set": {"__proto__": 1}}'))).toMatch(/^The action set takes /)
    // a key without a value is one that is left out
    expect(readAction({ switchWorld: { world: 'b', spawn: undefined, transition: undefined } }, task))
      .toEqual({ action: { switchWorld: { world: 'b', spawn: 'start', transition: { type: 'cut' } } } })
  })
})

describe('an action that can be done', () => {
  it('is written out as the compiler writes it: every default, the keys of an object by character code', () => {
    const fade = { type: 'fade', duration: 1 }
    const wantedFade = { switchWorld: { world: 'b', transition: { ...fade, color: '#ABCDEF' } } }
    const transition = { ...fade, color: '#abcdef', motion: 'freeze' }
    expect(readAction(wantedFade, task))
      .toEqual({ action: { switchWorld: { world: 'b', spawn: 'start', transition } } })
    const wanted = { set: { word: 'y', n: 3 } }
    expect(JSON.stringify(readAction(wanted, task))).toBe('{"action":{"set":{"n":3,"word":"y"}}}')
    expect(wanted).toEqual({ set: { word: 'y', n: 3 } })
  })
})

// What nobody thought of: the same mistake at every place of a file, and files changed at random. One
// mistake is one diagnostic wherever it is made, and whatever is in a file, the checks neither fail
// nor point at something that is not there; what they let pass compiles and runs.
import { describe, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import {
  applyPatch, hasErrors, pointerToken, readExperiment, validateExperiment, valueAt,
} from '../../../src/experiment/index.ts'
import { kindOf, schemaAt, schemaErrors, schemaFor } from '../../../src/experiment/schema.ts'
import type { SchemaNode } from '../../../src/experiment/schema.ts'
import { createTaskEngine } from '../../../src/task/engine.ts'
import {
  adrExample, contexts, createRandom, lastKey, parentOf, places, pointersOf, renameKey, swapped, tmaze,
  tmazeText,
} from './helpers.ts'
import type { Json, Random } from './helpers.ts'

// Thousands of files are seconds of work, and more on a machine that is busy with something else
vi.setConfig({ testTimeout: 30_000 })

describe.each<[string, () => Json, number]>([
  ['a T-maze', tmaze, 250], ['several worlds', contexts, 180],
])('one mistake at every place of a file with %s:', (_name, read, count) => {
  const file = read()
  const all = pointersOf(file)
  /** The schema of the object that holds the value at a pointer. */
  const holderSchema = (at: string): SchemaNode => {
    const holder = parentOf(at)
    return schemaAt(kindOf(schemaFor(file, holder)!, valueAt(file, holder)))
  }
  /** Keys that the format defines, as against ids, events and list entries. */
  const formatKeys = all.filter(at => holderSchema(at).additionalProperties === false)

  it('a misspelt key is one TM103 there; the fix gives the file back, however much depends on it', () => {
    expect(formatKeys.length).toBeGreaterThan(count)
    for (const at of formatKeys) {
      const key = lastKey(at)
      const changed = read()
      renameKey(changed, at, swapped(key))
      const list = validateExperiment(changed)
      const wrong = `${parentOf(at)}/${pointerToken(swapped(key))}`
      expect(list.map(d => `${d.code} ${d.pointer} ${d.didYouMean}`), at).toEqual([`TM103 ${wrong} ${key}`])
      expect(applyPatch(changed, list[0]!.fix!.patch), at).toEqual(file)
    }
  })

  it('a strange key is one TM103 there, and the fix removes it', () => {
    for (const at of new Set(formatKeys.map(parentOf))) {
      const changed = read()
      const holder = valueAt(changed, at) as Json
      // Where one key is all there can be, a second is a mistake of another kind
      if (schemaAt(kindOf(schemaFor(file, at)!, holder)).maxProperties === 1) continue
      holder.zzyzx = { any: 'thing' }
      const list = validateExperiment(changed)
      expect(places(list), at).toEqual([`TM103 ${at}/zzyzx`])
      expect(applyPatch(changed, list[0]!.fix!.patch), at).toEqual(file)
    }
  })

  it.each<[string, (value: unknown) => unknown]>([
    ['null', () => null],
    ['a value in a list of its own', value => [value]],
    ['a list of lists', value => [[value]]],
  ])('%s is one diagnostic there', (_, change) => {
    for (const at of all) {
      const changed = read()
      const holder = valueAt(changed, parentOf(at)) as Json
      holder[lastKey(at)] = change(holder[lastKey(at)])
      const list = validateExperiment(changed)
      expect(list.map(d => `${d.pointer} ${d.message}`), at).toHaveLength(1)
      // at the value, inside it, or at the vector it is a number of
      const { pointer, severity } = list[0]!
      const near = pointer === at || pointer.startsWith(`${at}/`) || pointer === parentOf(at)
      expect([near, severity], `${at} -> ${pointer}`).toEqual([true, 'error'])
    }
  })

  it('a misspelt name, where it is defined or where it is used, is one diagnostic', () => {
    const isId = (at: string) => schemaFor(file, at) === '/$defs/id'
    const names = all.filter(at => isId(at) || holderSchema(at).propertyNames !== undefined)
    let found = 0
    for (const at of names) {
      const changed = read()
      const holder = valueAt(changed, parentOf(at)) as Json
      const key = lastKey(at)
      if (isId(at)) holder[key] = swapped(holder[key])
      else renameKey(changed, at, swapped(key))
      const list = validateExperiment(changed)
      expect(list.length, `${at}: ${places(list).join(', ')}`).toBeLessThanOrEqual(1)
      found += list.length
    }
    // The rest are names that nothing else in the file repeats: an object's id, an outcome
    expect(names.length).toBeGreaterThan(0.3 * count)
    expect(found).toBeGreaterThan(0.6 * names.length)
  })
})

describe('whatever is in a file,', () => {
  const VALUES: Json[] = [
    null, true, 0, 1, -1, 3.5, Infinity, NaN, '', 'x', 'start', 'left', 'my name', '#fff', '#ffffff',
    'maze.start', [], {}, [1, 2, 3], [0, 0], [[]], [null], { x: 1, y: 2, z: 3 }, { type: 'box' },
    { type: 'template' }, { $ref: 'a' }, { var: 'choice' }, { factor: 'itiDuration' },
    { param: 'rewardRule' }, { a: { b: 1 } }, { toString: 1, valueOf: 2 }, 'timeout', ['timeout'],
    { countOf: 'rewarded', inLast: 3 }, { countOf: 'correct' }, { inLast: 1e9 },
  ]
  const KEYS = [
    'type', 'id', 'size', 'goto', 'do', 'if', 'on', 'entry', 'timer', 'cues', 'tags', 'startTimer', 'water',
    'x', 'my key', 'yaw', 'rotation', 'rotate', 'enter:goalLeft', 'timer:iti', 'input:lick', 'enter:@tag',
    'goal', '__proto__', 'constructor', 'all', 'var', 'eq', 'start', 'end', 'material', 'children',
    'countOf', 'inLast', 'among', 'initial', 'enum',
  ]
  const put = (holder: Json, key: string, value: unknown) =>
    Object.defineProperty(holder, key, { value, writable: true, enumerable: true, configurable: true })

  /** Changes one value below a pointer: gone, replaced, renamed or doubled. */
  function mutate(file: Json, below: string, { next, pick }: Random): void {
    const at = pick(pointersOf(valueAt(file, below), below))
    if (at === undefined) return
    const holder = valueAt(file, parentOf(at)) as Json
    const key = lastKey(at)
    const chance = next()
    if (Array.isArray(holder)) {
      if (chance < 0.4) holder.splice(Number(key), 1)
      else if (chance < 0.8) holder[Number(key)] = structuredClone(pick(VALUES))
      else holder.push(structuredClone(holder[Number(key)]))
      return
    }
    const value = holder[key]
    if (chance < 0.35) delete holder[key]
    else if (chance < 0.7) put(holder, key, structuredClone(pick(VALUES)))
    else {
      delete holder[key]
      put(holder, pick(KEYS), value)
    }
  }

  it('the checks never fail, point only at what is there, and miss nothing that the schema refuses', () => {
    const random = createRandom(20261224)
    let withErrors = 0
    for (let n = 0; n < 1500; n++) {
      const file = random.pick([adrExample, tmaze, contexts, contexts])()
      for (let k = Math.floor(random.next() * 3); k >= 0; k--) mutate(file, '', random)
      const shown = JSON.stringify(file)
      const list = validateExperiment(file)
      if (schemaErrors('', file).length) {
        withErrors++
        expect(hasErrors(list), shown).toBe(true)
        // No error is left without words of its own
        expect(list.filter(d => /does not follow the format/.test(d.message)), shown).toEqual([])
      }
      for (const { pointer, related = [], message, code, fix } of list) {
        for (const at of [pointer, ...related]) {
          expect(at === '' || valueAt(file, at) !== undefined, `${code} ${at} in ${shown}`).toBe(true)
        }
        expect(message).toMatch(/^["A-Z\d].*\.$/s)
        expect(message).not.toMatch(/native code|\[object/)
        // The scene designer calls a guard a condition; only names and pieces of the file may say otherwise
        const words = `${message} ${fix?.label ?? ''}`.replace(/"(?:[^"\\]|\\.)*"/g, '')
        expect(words, message).not.toMatch(/\bguards?\b/i)
        if (!fix) continue
        const left = validateExperiment(applyPatch(file, fix.patch))
        const stays = left.some(d => d.code === code && d.pointer === pointer && d.message === message)
        expect(stays, `${fix.label} leaves ${message} in ${shown}`).toBe(false)
      }
    }
    expect(withErrors).toBeGreaterThan(600)
  })

  it('reading its text never fails either', () => {
    const { next, pick } = createRandom(7)
    for (let n = 0; n < 1500; n++) {
      const from = Math.floor(next() * tmazeText.length)
      const piece = pick(['', '}', ']', ',', '"', 'x', '{"a": 1}', '\n', '0', ':'])
      const text = tmazeText.slice(0, from) + piece + tmazeText.slice(from + Math.floor(next() * 30))
      const { file, diagnostics, positions } = readExperiment(text)
      if (diagnostics.some(d => d.code === 'TM101')) expect([file, diagnostics.length]).toEqual([null, 1])
      for (const { pointer } of diagnostics) {
        expect(positions.rangeOf(pointer), `${pointer} after ${piece} at ${from}`).not.toBeNull()
      }
    }
  })

  it('a file without an error compiles, and its task runs without a fault', () => {
    const random = createRandom(42)
    let clean = 0
    for (let n = 0; n < 600; n++) {
      const file = tmaze()
      mutate(file, '/task', random)
      const shown = JSON.stringify(file.task)
      const { ir, ok } = compileExperiment(file, { rapierVersion: '0.14.0' })
      expect(ok, shown).toBe(!hasErrors(validateExperiment(file)))
      if (!ok || !ir?.task) continue
      // Also from the seed that a session has drawn: what a check has let through does not fail at the rig
      expect(compileExperiment(file, { rapierVersion: '0.14.0', seed: n }).ok, shown).toBe(true)
      clean++
      const faults: string[] = []
      const engine = createTaskEngine(ir.task, {
        log: (entry) => { if (entry.type === 'fault') faults.push(entry.message) },
        teleport: () => ({ epoch: 1, changes: [] }), freeze() {}, display() {}, reward() {}, endSession() {},
      })
      // Two samples a second, and a zone entered now and then: every state and every trial comes up
      const zones = Object.keys(ir.world.zones)
      for (let seq = 0; seq < 300 && !engine.ended; seq++) {
        const entered = seq % 7 === 3 ? [{ zone: zones[seq % zones.length]!, edge: 'enter' as const }] : []
        engine.sample({ seq, epoch: 0, t_dev_us: seq * 500_000 }, entered)
      }
      expect(faults, shown).toEqual([])
    }
    expect(clean).toBeGreaterThan(50)
  })
})

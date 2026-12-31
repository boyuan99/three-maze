// What a person has chosen in the control window (src/control/view.ts): what is kept from one start to the next, and what a session that begins
// clears away.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { MODULES } from '../../../src/console/modules.ts'
import { clearForStart, createView } from '../../../src/control/view.ts'

const kept = new Map<string, string>()
beforeEach(() => {
  kept.clear()
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) })
})
afterEach(() => vi.unstubAllGlobals())
const open = () => effectScope().run(createView)!

it('the order of the list and the modules are kept, the rest is not', () => {
  const view = open()
  Object.assign(view, { sort: { by: 'name', down: false }, modules: ['map'], page: 'serial', note: 'Spout', known: { valve: 1 }, chosen: { kind: 'maze', id: 'Hallway04' } })
  const next = open()
  expect(next).toMatchObject({ sort: { by: 'name', down: false }, modules: ['map'], page: 'experiments', note: null, known: {}, chosen: { id: '' } })
})

it.each(['{', '5', 'null', '{"modules":"all","sort":null}', '{"sort":{"by":"colour"}}'])('what cannot be read (%s) is as at the first start', (text) => {
  kept.set('three-maze-control', text)
  const view = open()
  expect(view.modules).toEqual(MODULES.map(({ id }) => id))
  expect(view.sort).toEqual({ by: 'last', down: true })
})

it('works where nothing can be kept', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('denied') }, setItem: () => { throw new Error('denied') } })
  const view = open()
  view.sort = { by: 'name', down: false }
  expect(view.sort.by).toBe('name')
})

it('a session that begins finds a clear page, and what was prepared for the next one stays', () => {
  const view = open()
  Object.assign(view, { page: 'serial', lower: 'sessions', known: { valve: 0 }, note: 'Old', picked: 4, outcomes: { water: {} }, chosen: { kind: 'experiment', id: 'the next' }, waterShutAt: 5 })
  clearForStart(view)
  expect(view).toMatchObject({ page: 'experiments', lower: 'console', known: {}, note: null, picked: null, outcomes: {}, chosen: { id: 'the next' }, waterShutAt: 5 })
})

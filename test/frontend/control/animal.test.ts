// What somebody says of the animal before a start (src/control/rest/animal.ts): no animal gets into the record of another one, whatever is typed, in
// which order, and whatever becomes of the start. The main process is a stand-in that keeps what it is given, as electron/animals.cjs does.
import { effectScope } from 'vue'
import type { EffectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAnimal } from '../../../src/control/rest/animal.ts'
import type { Animal } from '../../../src/control/rest/animal.ts'
import { fieldsOf } from '../../../src/control/rest/subjectFields.ts'
import type { KnownAnimal, Subject } from '../../../src/electron.d.ts'

const NOW = new Date(2026, 11, 25, 9, 30).getTime(), HOUR = 3_600_000, DAY = 24 * HOUR
const ran = (subject: Subject, ago: number): KnownAnimal => ({ subject, ranAt: NOW - ago })
const M12 = ran({ id: 'm12', sex: 'female', birth: '2026-08-31', weight_g: 24.1, notes: 'left eye red' }, 3 * DAY), M11 = ran({ id: 'M11', sex: 'male', weight_g: 27 }, HOUR)

const kept = { animals: [] as KnownAnimal[], typed: null as unknown, isBroken: false }
let scopes: EffectScope[] = []
/** The form, as a window that opens has it */
async function form(...given: Parameters<typeof createAnimal>): Promise<Animal & { typeIn(name: string, text: string): void, said(): Record<string, string> }> {
  const scope = effectScope(), animal = scope.run(() => createAnimal(...given))!
  scopes.push(scope)
  await vi.advanceTimersByTimeAsync(0)
  const field = (name: string) => [animal.name, ...animal.others].find(one => one.name === name)!
  return Object.assign(animal, {
    typeIn: (name: string, text: string) => animal.type(field(name), text),
    said: () => Object.fromEntries(Object.entries(animal.typed.values).filter(([, text]) => text))
  })
}
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  Object.assign(kept, { animals: [M11, M12], typed: null, isBroken: false })
  scopes = []
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('window', { electron: {
    getAnimals: async () => { if (kept.isBroken) throw new Error('EBUSY'); return structuredClone({ animals: kept.animals, typed: kept.typed }) },
    keepTypedAnimal: async (typed: object) => { kept.typed = structuredClone(typed); return true }
  } })
})
afterEach(() => {
  for (const scope of scopes) scope.stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('an animal that has run before', () => {
  it('is chosen by one press, with what stays the same; its weight is asked for on each day, with the last one beside it', async () => {
    const animal = await form(), [weight] = animal.others.filter(({ holds }) => holds === 'daily'), notes = animal.others.find(({ name }) => name === 'notes')!
    expect([animal.asks.value, animal.known.value.map(({ subject }) => subject.id)]).toEqual(['Which animal?', ['M11', 'm12']])
    animal.choose(M12)
    expect(animal.said()).toEqual({ id: 'm12', sex: 'female', birth: '2026-08-31' })
    expect([animal.asks.value, animal.lastOf(weight!), animal.lastOf(notes), animal.lastOf(animal.others[1]!)]).toEqual(['Weight today?', '24.1', 'left eye red', ''])
    expect(animal.others.map(({ name }) => name)).toEqual(['weight_g', 'sex', 'birth', 'notes'])
    animal.typeIn('weight_g', '24.6')
    expect([animal.asks.value, animal.subject()]).toEqual(['', { id: 'm12', sex: 'female', birth: '2026-08-31', weight_g: 24.6 }])
    // The one that has run today already was on the scale today
    animal.choose(M11)
    expect([animal.said(), animal.asks.value]).toEqual([{ id: 'M11', sex: 'male', weight_g: '27' }, ''])
  })

  it('is known by its name however that is typed, and goes into the record as it is called', async () => {
    const animal = await form()
    animal.typeIn('id', ' m11 ')
    expect(animal.subject()).toEqual({ id: 'M11', sex: 'male', weight_g: 27 })
    animal.leave(animal.name)
    expect(animal.typed.values.id).toBe('M11')
    // Two that only capitals tell apart are two
    kept.animals = [M11, ran({ id: 'm11', sex: 'female' }, DAY)]
    await animal.read()
    animal.typeIn('id', 'm11')
    expect(animal.subject()).toMatchObject({ id: 'm11', sex: 'female' })
  })
})

describe('no animal gets what was said of another one', () => {
  it('also while a name is typed that begins as another one does', async () => {
    kept.animals = [ran({ id: 'm1', sex: 'male', birth: '2026-01-01', weight_g: 30 }, HOUR), M12]
    const animal = await form()
    animal.typeIn('id', 'm')
    animal.typeIn('id', 'm1')
    expect(animal.said()).toEqual({ id: 'm1', sex: 'male', birth: '2026-01-01', weight_g: '30' })
    animal.typeIn('id', 'm12')
    expect(animal.said()).toEqual({ id: 'm12', sex: 'female', birth: '2026-08-31' })
    animal.typeIn('id', 'm123')
    expect([animal.said(), animal.its.value]).toEqual([{ id: 'm123' }, null])
  })

  it('nor what was typed for that one before the name was changed', async () => {
    const animal = await form()
    animal.choose(M12)
    animal.typeIn('weight_g', '24.6')
    animal.typeIn('notes', 'limps')
    animal.typeIn('id', 'm11')
    expect(animal.said()).toEqual({ id: 'm11', sex: 'male', weight_g: '27' })
    animal.typeIn('weight_g', '26')
    animal.choose(M12)
    expect(animal.said()).toEqual({ id: 'm12', sex: 'female', birth: '2026-08-31' })
  })

  it('but a slip in the name of a new one loses nothing that was typed for it', async () => {
    const animal = await form()
    animal.typeIn('id', 'm13')
    animal.typeIn('weight_g', '22')
    animal.typeIn('sex', 'male')
    animal.typeIn('id', 'm14')
    expect(animal.said()).toEqual({ id: 'm14', weight_g: '22', sex: 'male' })
    // One that has run here is known, and its weight is asked for: nobody can tell whether that was of the other one
    animal.typeIn('id', 'm12')
    expect([animal.said(), animal.asks.value]).toEqual([{ id: 'm12', sex: 'female', birth: '2026-08-31' }, 'Weight today?'])
  })

  it('nor what is typed on once a start has taken it', async () => {
    const animal = await form()
    animal.choose(M11)
    const taken = animal.subject()
    animal.typeIn('weight_g', '99')
    animal.typeIn('id', 'm12')
    expect(taken).toEqual({ id: 'M11', sex: 'male', weight_g: 27 })
  })

  it('and nothing is left of one that has run, on the page or on the disk', async () => {
    const animal = await form()
    // Also if nobody was named, of which the main process hears nothing: the next one that opens the window is to be asked
    for (const says of [() => animal.choose(M11), animal.goWithout]) {
      says()
      await pass(1000)
      animal.used()
      expect([animal.said(), animal.typed.isNobody, animal.asks.value]).toEqual([{}, false, 'Which animal?'])
      await pass(1000)
      const next = await form()
      expect([next.said(), next.typed.isNobody, next.asks.value]).toEqual([{}, false, 'Which animal?'])
    }
  })
})

describe('what somebody has typed', () => {
  it('is there again after the window was closed, also without an animal', async () => {
    const animal = await form()
    animal.typeIn('id', 'm12')
    animal.typeIn('weight_g', '24,')
    await pass(300)
    const next = await form()
    expect([next.said(), next.asks.value]).toEqual([{ id: 'm12', sex: 'female', birth: '2026-08-31', weight_g: '24,' }, ''])
    next.goWithout()
    await pass(300)
    const last = await form()
    expect([last.typed.isNobody, last.subject(), last.asks.value, last.unready()]).toEqual([true, null, '', null])
  })

  it('goes with the day: neither its weight nor the animal is that of the next one', async () => {
    const animal = await form()
    animal.choose(M12)
    animal.typeIn('weight_g', '24.6')
    await pass(300)
    const { typed } = kept
    vi.setSystemTime(NOW + DAY)
    expect(animal.unready()).toMatchObject({ field: { name: 'id' } })
    animal.told()
    expect(animal.said()).toEqual({})
    kept.typed = typed
    expect((await form()).said()).toEqual({})
    // ... and what was weighed yesterday is not the weight of today
    kept.animals = [{ ...M12, ranAt: NOW }]
    const tomorrow = await form()
    tomorrow.choose(kept.animals[0]!)
    expect(tomorrow.asks.value).toBe('Weight today?')
  })

  it('is not written over by what was read late, nor taken if it makes no sense', async () => {
    kept.typed = { day: new Date(NOW).toDateString(), isNobody: false, values: { id: 'm12' } }
    const scope = effectScope(), animal = scope.run(() => createAnimal())!
    scopes.push(scope)
    animal.type(animal.name, 'm7')
    await pass(0)
    expect(animal.typed.values.id).toBe('m7')
    const day = new Date(NOW).toDateString()
    for (const typed of ['x', 7, [], {}, { day }, { day, values: 'x' }, { day, values: null }]) {
      kept.typed = typed
      expect((await form()).said()).toEqual({})
    }
    kept.typed = { day, isNobody: 'yes', values: { id: 'm9', weight_g: 24, gone: 'x' } }
    const read = await form()
    expect([read.said(), read.typed.isNobody]).toEqual([{ id: 'm9' }, false])
  })

  it('does without the list if that cannot be read', async () => {
    kept.isBroken = true
    const animal = await form()
    animal.typeIn('id', 'm12')
    expect(animal.subject()).toEqual({ id: 'm12' })
  })
})

it('nothing else is asked for while somebody is still typing the name', async () => {
  const animal = await form()
  animal.isNaming.value = true
  animal.typeIn('id', 'm1')
  expect(animal.asks.value).toBe('Which animal?')
  animal.isNaming.value = false
  expect(animal.asks.value).toBe('Weight today?')
  animal.isNaming.value = true
  animal.goWithout()
  expect(animal.asks.value).toBe('')
})

describe('whoever presses Run', () => {
  it('while the keyboard is still in the name sees the field that is missing', async () => {
    const animal = await form()
    animal.isNaming.value = true
    animal.typeIn('id', 'm12')
    expect(animal.unready()).toMatchObject({ field: { name: 'weight_g' } })
    animal.told()
    expect(animal.isNaming.value).toBe(false)
  })

  it('hears what is missing, and in which field, until it is right', async () => {
    const animal = await form(), why = () => { const { words, field } = animal.unready() ?? {}; return words && [words, field!.name] }
    expect(why()).toEqual(['First say which animal it is, or that it is to run without one.', 'id'])
    animal.typeIn('id', '  ')
    expect(why()).toEqual(['First say which animal it is, or that it is to run without one.', 'id'])
    animal.typeIn('id', 'm12')
    animal.typeIn('weight_g', '24.3x')
    expect([why(), animal.asks.value]).toEqual([['Weight: it is no number.', 'weight_g'], 'Check the animal'])
    animal.typeIn('weight_g', '243')
    expect([why(), animal.asks.value, animal.others.map(animal.isOdd)]).toEqual([undefined, '', [true, false, false, false]])
    animal.typeIn('birth', '2026-02-31')
    expect(why()).toEqual(['Date of birth: there is no such day.', 'birth'])
  })

  it('is asked once for what stands there on each day, and may leave it out', async () => {
    const animal = await form()
    animal.choose(M12)
    // To look whether something is missing changes nothing: only who has heard of it goes without
    for (const _ of [1, 2]) expect(animal.unready()).toMatchObject({ words: 'Weight is not said yet. Another press starts without it.', field: { name: 'weight_g' } })
    animal.told()
    expect([animal.unready(), animal.asks.value, animal.subject()]).toEqual([null, '', { id: 'm12', sex: 'female', birth: '2026-08-31' }])
    animal.choose(M12) // ... of this animal only
    expect(animal.unready()).toMatchObject({ field: { name: 'weight_g' } })
    animal.told()
    animal.typeIn('id', 'm13') // also if another name is written over this one
    expect(animal.unready()).toMatchObject({ field: { name: 'weight_g' } })
  })

  it('has to say what the lab wants for every session', async () => {
    const animal = await form(fieldsOf({ required: ['id', 'cage'], properties: { id: { title: 'Animal', type: 'string' }, cage: { title: 'Cage', type: 'integer', asked: 'once' } } }))
    animal.typeIn('id', 'm12')
    animal.told()
    expect([animal.unready(), animal.unready(), animal.asks.value]).toMatchObject([{ words: 'Cage: it is missing.' }, { words: 'Cage: it is missing.' }, 'Check the animal'])
    animal.typeIn('cage', '7')
    expect([animal.unready(), animal.subject()]).toEqual([null, { id: 'm12', cage: 7 }])
  })
})

it('what is typed is tidied when its field is left, and what is wrong stays as it is', async () => {
  const animal = await form(), leave = (name: string) => animal.leave([animal.name, ...animal.others].find(one => one.name === name)!)
  for (const [name, text, left] of [['weight_g', ' 24,30 ', '24.3'], ['birth', '2026/8/31', '2026-08-31'], ['id', ' new one ', 'new one'], ['weight_g', '24x', '24x'], ['notes', '', '']] as const) {
    animal.typeIn(name, text)
    leave(name)
    expect(animal.typed.values[name]).toBe(left)
  }
})

// With what the next session of an experiment of v1 starts (src/control/rest/startSettings.ts): what somebody types, takes back, and takes over
// from the last session.
import { reactive, ref } from 'vue'
import { expect, it } from 'vitest'
import type { Setting } from '../../../src/control/rest/cells.ts'
import { createStartSettings } from '../../../src/control/rest/startSettings.ts'

const REWARD: Setting = { name: 'ms', label: 'Reward', unit: 'ms', min: 20, max: 300, value: 70 }, PAUSE: Setting = { name: 'pause', label: 'Pause', unit: 's', min: 0.5, max: 9, value: 2 }
function form(last: Record<string, number> = {}) {
  const view = reactive({ startWith: {} as Record<string, Record<string, number>> }), offered = ref<{ id: string, settings: Setting[] } | null>({ id: 'a', settings: [REWARD, PAUSE] })
  const start = createStartSettings(view, () => offered.value, () => last)
  return { view, offered, start, texts: () => start.fields.value.map(({ text }) => text) }
}

it('is what the file says until somebody types something else, and again when that is taken back', () => {
  const { view, start, texts } = form()
  expect([texts(), start.isOther.value, start.last.value]).toEqual([['70', '2'], false, ''])
  start.type('pause', '1,5 s')
  expect([texts(), view.startWith.a, start.isOther.value]).toEqual([['70', '1,5 s'], { pause: 1.5 }, true])
  start.leave('pause')
  expect(texts()).toEqual(['70', '1.5'])
  start.type('pause', '2') // which is what the file says
  expect([view.startWith.a, start.isOther.value]).toEqual([{}, false])
  start.type('ms', '90')
  start.asInFile()
  expect([texts(), view.startWith.a]).toEqual([['70', '2'], {}])
})

it('keeps what cannot be taken in its field, so that nobody starts with another value without noticing', () => {
  const { view, start, texts } = form()
  start.type('ms', '90')
  start.type('ms', '900')
  start.leave('ms')
  expect([texts()[0], view.startWith.a, start.unready()]).toEqual(['900', {}, { words: 'Reward: it can be 20 to 300 ms.', name: 'ms' }])
  start.type('ms', '9o')
  expect(start.unready()!.words).toBe('Reward: it is no number.')
  // An empty one is as in the file, and says so: it does not show the value with which a start would begin
  start.type('ms', ' ')
  expect([start.unready(), start.fields.value[0]!.aside, start.fields.value[1]!.aside]).toEqual([null, '20 to 300, 70 in the file', '0.5 to 9'])
  start.leave('ms')
  expect(texts()[0]).toBe('70')
})

it('shows no value that a start would not take: what was asked for one session is let go while its field has the keyboard', () => {
  const { view, start, texts } = form()
  start.type('ms', '90')
  delete view.startWith.a
  expect([texts()[0], start.isOther.value]).toEqual(['70', false])
})

it('takes over what the last session ended with, as far as that still can be', () => {
  const { view, start, texts } = form({ ms: 50, pause: 20, gone: 1 })
  expect(start.last.value).toBe('Reward 50 ms')
  start.asLast()
  expect([texts(), view.startWith.a, start.last.value]).toEqual([['50', '2'], { ms: 50 }, ''])
  start.type('ms', '60')
  expect(start.last.value).toBe('Reward 50 ms')
})

it('takes over nothing that the file does not offer any more', () => {
  const { offered, view, start } = form({ laps: 3 }), laps = (...values: number[]): Setting => ({ name: 'laps', label: 'Laps', unit: '', min: 1, max: 8, value: 2, values })
  offered.value = { id: 'a', settings: [laps(1, 2, 3)] }
  expect(start.last.value).toBe('Laps 3')
  start.asLast()
  offered.value = { id: 'a', settings: [laps(1, 2, 4)] } // somebody has edited it since
  expect([view.startWith.a, start.fields.value[0]!.text, start.isOther.value, start.last.value]).toEqual([{ laps: 3 }, '2', false, ''])
})

it('is of one experiment only, and nothing for one that offers nothing', () => {
  const { offered, start, texts } = form()
  start.type('ms', '5')
  offered.value = { id: 'b', settings: [REWARD] }
  expect([texts(), start.unready()]).toEqual([['70'], null])
  offered.value = null
  expect([texts(), start.isOther.value, start.unready()]).toEqual([[], false, null])
})

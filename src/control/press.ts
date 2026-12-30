// Which presses count. What appears under the pointer, in the place of what was just pressed, is not meant by the same press:
//
// - A button that has just come, or has just got other words, takes no press for a moment.
// - What starts or ends something, or silences the alarm of the valve, takes none from a pointer that was lying there already
//   when it came: the pointer has to leave it once. An impatient hand presses the same place again after one or two seconds;
//   a hand that means it has moved. What cancels a start is a little less strict.
//
// A press counts from when it was made, event.timeStamp: a page that was busy hears of it late, when the button has been there for long.
//
// The buttons of the window have this already: parts/PressButton.vue and parts/Step.vue. v-settles stands on the button itself, takesPress()
// answers its click, and settle() is called when a page is shown again that was kept alive meanwhile: its buttons come anew.
import type { Directive } from 'vue'
import { tellAt } from './tellAt.ts'

/** 'step': only the moment counts; 'starts' and 'cancels': where the pointer lay counts, too */
export type Weight = 'step' | 'starts' | 'cancels'
export interface Settles { weight: Weight, words: string }

export const SETTLE_MS = 450
/** A pointer that rests on Cancel may have missed that the start has begun, for so long */
const REST_MS = 1500
const MOVE_AWAY = 'This place has just been pressed. Move the pointer away once, then press'

interface Known { weight: Weight, since: number, rests: boolean }
const known = new Map<Element, Known>()
/** Where the mouse is; null while it is outside the window, and for a finger, which lies nowhere */
let pointer: { x: number, y: number } | null = null

function isUnder(button: Element): boolean {
  const { left, right, top, bottom } = button.getBoundingClientRect()
  return pointer !== null && pointer.x >= left && pointer.x <= right && pointer.y >= top && pointer.y <= bottom
}
export const settle = (button: Element, weight: Weight): void => { known.set(button, { weight, since: performance.now(), rests: isUnder(button) }) }

/** On the button itself. `words`: with other ones it is another button */
export const vSettles: Directive<HTMLElement, Settles> = {
  mounted: (button, { value }) => settle(button, value.weight),
  updated(button, { value, oldValue }) {
    if (value.words !== oldValue?.words) settle(button, value.weight)
  },
  beforeUnmount: (button) => { known.delete(button) },
}

/** Whether a button takes a press that was made `at` that time. One that it does not take for the pointer's sake it answers itself */
export function takesPress(button: HTMLElement, byPointer: boolean, at = performance.now()): boolean {
  const { weight, since, rests } = known.get(button) ?? { weight: 'step', since: -Infinity, rests: false }, age = at - since
  if (age < SETTLE_MS) return false
  if (!byPointer || !rests || weight === 'step' || (weight === 'cancels' && age >= REST_MS)) return true
  tellAt(button, MOVE_AWAY, { lastsMs: 3500 })
  return false
}

/** Follows the pointer, once for the window; returns what ends it */
export function followPointer(page: Document): () => void {
  const listeners = new AbortController(), { signal } = listeners
  page.addEventListener('pointermove', ({ clientX: x, clientY: y, pointerType }) => {
    pointer = pointerType === 'touch' ? null : { x, y }
    for (const [button, one] of known) if (one.rests && !isUnder(button)) one.rests = false
  }, { capture: true, signal })
  page.documentElement.addEventListener('pointerleave', () => {
    pointer = null
    for (const one of known.values()) one.rests = false
  }, { signal })
  return () => {
    listeners.abort()
    pointer = null
  }
}

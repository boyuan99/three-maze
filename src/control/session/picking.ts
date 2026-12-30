// The trial that a person picks, or points at: the map has its path in blue, and the chart, the small plans and the list of events show it,
// too. While the session runs it is let go when the next trial ends.
import { computed } from 'vue'
import { trialNext } from '../../console/charts.ts'
import { useControl } from '../control.ts'

export function usePicking() {
  const { view, session } = useControl()
  const trials = computed(() => session.value?.trials ?? []), last = computed(() => trials.value.at(-1)?.number ?? 0)
  const picked = computed(() => last.value > view.pickedAt ? null : view.picked), number = computed(() => view.pointed ?? picked.value)
  const pick = (one: number | null) => { Object.assign(view, { picked: one, pickedAt: last.value }) }
  return {
    trials,
    picked,
    /** The one that is shown: pointed at, or else picked */
    number,
    shown: computed(() => number.value === null ? null : trials.value.find(one => one.number === number.value) ?? null),
    pick,
    /** By a press: the same once more lets it go */
    toggle: (one: number) => pick(one === picked.value ? null : one),
    point(one: number | null): void { if (one !== view.pointed) view.pointed = one },
    /** The arrow keys go from trial to trial, those up and down by `across`, and Escape lets go. Whether it was one of these keys */
    along(event: KeyboardEvent, across: number): boolean {
      const { key, ctrlKey, altKey, metaKey } = event, isLeft = key === 'Escape' && picked.value !== null
      const to = isLeft ? null : trialNext(key, picked.value, trials.value, across)
      if (ctrlKey || altKey || metaKey || (!isLeft && to === null)) return false
      event.preventDefault() // which says to the window and to a rehearsal that is steered that the key is used
      pick(to)
      view.pointed = null // the pointer can still rest on another one: that counts again as soon as it moves
      return true
    },
  }
}

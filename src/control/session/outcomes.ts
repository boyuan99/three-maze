// With what the trials of the session on the page have ended (src/console/outcomes.ts), for the chart, the sheet, the table and their key.
// `isTelling` is false in v0.3, which has no names for it, and where all trials can only end alike: then nothing of this is shown.
import { computed } from 'vue'
import { isTelling, kindFor, kindsOf, tableOf, waysOf } from '../../console/outcomes.ts'
import type { Kind, Shape } from '../../console/outcomes.ts'
import type { Trial } from '../../console/watch.ts'
import { useControl } from '../control.ts'

const NONE: readonly never[] = []

export function useOutcomes() {
  const { session, view } = useControl()
  // Neither changes before a trial ends
  const tally = computed(() => session.value?.tally ?? NONE), offers = computed(() => session.value?.status.offers)
  const kinds = computed((): readonly Kind[] => session.value?.status.isV1 ? kindsOf(tally.value, offers.value) : NONE)
  /** What can be compared, and what is: a choice that there is not here falls back to the first */
  const ways = computed(() => waysOf(tally.value)), by = computed(() => ways.value.includes(view.outcomesBy) ? view.outcomesBy : ways.value[0] ?? 'block')
  const telling = computed(() => isTelling(kinds.value))
  return {
    kinds, ways, by,
    isTelling: telling,
    table: computed(() => tableOf(tally.value, kinds.value, by.value, offers.value)),
    /** For timesOf(), which draws a trial by it; null where there is nothing to tell apart */
    shapeOf: computed((): ((trial: Trial) => Shape) | null => {
      const all = kinds.value
      return telling.value ? trial => kindFor(all, trial)?.shape ?? 'dash' : null
    }),
  }
}

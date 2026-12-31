// The experiments of v1 from above, small, for their lines in the list: each in the world in which it starts. The compiler, which is loaded for them,
// and up to some hundredths of a second for each: so they come one after the other while nobody does anything, and none while a session is on.
import { ref, shallowReactive } from 'vue'
import type { DesignPlan } from '../../console/designMap.ts'
import type { Drawing } from './pictures.ts'

/** A page that is never at rest gets them all the same, ms */
const AT_LAST_MS = 1000

/** `drawingOf`: an experiment by its id; null if it cannot be shown. `isOn`: whether a session starts or runs */
export function createPlans(drawingOf: (id: string) => Drawing | null, isOn: () => boolean) {
  /** plan: null if it cannot be drawn */
  const drawn = shallowReactive(new Map<string, { of: Drawing, plan: DesignPlan | null }>())
  const isAtWork = ref(false)
  return {
    isAtWork,
    /** null as long as there is none */
    of: (id: string): DesignPlan | null => drawn.get(id)?.plan ?? null,
    /** Draws those that are not drawn yet, or have changed since */
    async draw(ids: readonly string[]): Promise<void> {
      if (isAtWork.value) return
      isAtWork.value = true
      for (const id of ids) {
        const its = drawingOf(id)
        if (!its || drawn.get(id)?.of === its) continue
        await new Promise(resolve => requestIdleCallback(resolve, { timeout: AT_LAST_MS }))
        if (isOn()) break
        try {
          drawn.set(id, { of: its, plan: (await import('../../console/designMap.ts')).planOf(its) })
        } catch (error) {
          console.error(`${id} cannot be drawn from above:`, error)
          drawn.set(id, { of: its, plan: null })
        }
      }
      isAtWork.value = false
    },
  }
}

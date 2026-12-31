// The problems as they stood when all checks were done last. The slower checks of a world begin again
// with every change (src/designer/app/model.ts), and until they are through the list lacks what they
// find: shown as it is, it would lose half its lines and get them back a moment later.
import { shallowRef, watch } from 'vue'
import type { ShallowRef } from 'vue'
import type { Problem } from '../../app/model.ts'
import type { DesignerUi } from '../context.ts'

export function settledProblems(ui: DesignerUi): ShallowRef<readonly Problem[]> {
  const list = shallowRef(ui.problems.value)
  watch(() => [ui.problems.value, ui.status.checking || ui.live.value] as const, ([problems, waiting]) => {
    if (!waiting) list.value = problems
  }, { immediate: true })
  return list
}

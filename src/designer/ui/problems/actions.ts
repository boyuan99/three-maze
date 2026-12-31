// What one can do about a problem: go to the place it is about, or take the repair it offers.
import type { Problem } from '../../app/model.ts'
import { isPlaced } from '../../core/refs.ts'
import { applyPatch } from '../../../experiment/patch.ts'
import { useDesigner } from '../context.ts'
import { repairFor } from '../world/repairs.ts'
import type { Repair } from '../world/repairs.ts'

export interface ProblemActions {
  /** Selects the thing (in its world and workspace) and brings it into view. */
  show(problem: Problem): void
  /** What would mend it, or null: the repair the check itself offers, else one that fits the thing (../world/repairs.ts). */
  repairOf(problem: Problem): Repair | null
  /** Applies the repair as one undo step, or says that it does not fit any more. */
  repair(problem: Problem): void
}

export function useProblemActions(): ProblemActions {
  const ui = useDesigner()
  const { model, bench } = ui
  const repairOf = (problem: Problem): Repair | null => {
    const { fix } = problem
    if (!fix) return repairFor(ui, problem)
    return { label: fix.label, run: () => { model.doc.replace(fix.label, applyPatch(model.doc.file, fix.patch)) } }
  }
  return {
    repairOf,
    show(problem) {
      if (problem.world !== null && problem.world !== model.doc.worldId) model.doc.enter(problem.world)
      if (!problem.ref) {
        bench.workspace = 'file'
        return
      }
      model.doc.select([problem.ref])
      if (problem.ref.startsWith('state:')) bench.workspace = 'task'
      else if (bench.workspace !== 'file') {
        bench.workspace = 'world'
        if (isPlaced(problem.ref)) requestAnimationFrame(() => ui.viewport.value?.frame([problem.ref!]))
      }
    },
    repair(problem) {
      const repair = repairOf(problem)
      if (!repair) return
      const { revision } = model.doc
      try {
        repair.run()
      } catch {
        // The list is a moment behind the experiment: what it is about may have gone
        return ui.notify('This repair does not fit any more', { tone: 'bad' })
      }
      if (model.doc.revision !== revision) ui.notify(repair.label, { undo: true, tone: 'good' })
    },
  }
}

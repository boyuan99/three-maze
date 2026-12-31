// Following a name to the thing it names: a state, a timer, a variable is picked here, a zone or a
// spawn point is selected in the world it is in, and brought into view there.
import type { Id } from '../../../experiment/types.ts'
import { ref as refTo } from '../../core/refs.ts'
import type { Word } from '../../task/words.ts'
import { useDesigner } from '../context.ts'
import { pickExists, useTask } from './store.ts'
import type { Pick } from './store.ts'

export function useGoTo() {
  const ui = useDesigner()
  const store = useTask()

  /** Shows something of the task in the Task workspace. */
  function goToPick(pick: Pick): void {
    ui.bench.workspace = 'task'
    store.choose(pick)
    store.reveal.value = pick
  }
  function goToWorld(id: Id): void {
    ui.model.doc.enter(id)
    ui.bench.workspace = 'world'
  }
  /** The world that has a zone or a spawn point of a name: the one being edited, if it has. */
  function worldWith(kind: 'zone' | 'spawn', id: Id): Id | null {
    const { worlds } = ui.file.value
    const has = (world: Id) => Object.hasOwn((kind === 'zone' ? worlds[world]?.zones : worlds[world]?.spawns) ?? {}, id)
    return [ui.worldId.value, ...Object.keys(worlds)].find(has) ?? null
  }
  /** Shows a zone or a spawn point in the World workspace. */
  function goToPlace(kind: 'zone' | 'spawn', id: Id): void {
    const world = worldWith(kind, id)
    if (world === null) return
    goToWorld(world)
    ui.model.doc.select([refTo(kind, id)])
    // The 3D view is made when its workspace opens
    requestAnimationFrame(() => requestAnimationFrame(() => ui.viewport.value?.frame([refTo(kind, id)])))
  }
  /** What shows the thing a word names; null for a word that names none, or one that is not there. */
  function wayTo({ kind, text: id }: Word): (() => void) | null {
    switch (kind) {
      case 'zone': case 'spawn': return worldWith(kind, id) === null ? null : () => goToPlace(kind, id)
      case 'world': return Object.hasOwn(ui.file.value.worlds, id) ? () => goToWorld(id) : null
      case 'state': case 'timer': case 'variable': case 'button': case 'guard': case 'factor': case 'parameter':
        return pickExists(ui.file.value, { kind, id }) ? () => goToPick({ kind, id }) : null
      default: return null
    }
  }
  return { goToPick, goToPlace, wayTo }
}

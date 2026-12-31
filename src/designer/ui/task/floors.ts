// The floors of the experiment's worlds (src/designer/task/grounds.ts), worked out once for every version of a
// world: the rehearsals and the pictures of what the animal sees share them. They are kept by the compiled
// world, which goes when it is out of date; the undo history holds the worlds of the file (./views.ts).
import type { CompiledWorld } from '../../../compiler/ir.ts'
import type { Id } from '../../../experiment/types.ts'
import { walkableMap } from '../../analysis/index.ts'
import type { DesignerModel } from '../../app/model.ts'
import { createFloors } from '../../task/grounds.ts'
import type { Floors } from '../../task/grounds.ts'

const known = new WeakMap<CompiledWorld, Floors>()

/** The floors of a world; null as long as it cannot be compiled. */
export function floorsOf(model: DesignerModel, id: Id): Floors | null {
  const ir = model.result.worlds[id]?.ir, { rig } = model
  if (!ir) return null
  let floors = known.get(ir.world)
  if (!floors) {
    const map = walkableMap(ir, rig, { from: Object.keys(ir.world.spawns) })
    known.set(ir.world, floors = createFloors(ir.world, map, rig))
  }
  return floors
}

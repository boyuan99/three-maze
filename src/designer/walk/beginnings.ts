// Where a walk begins: at the start of the world a session starts in, at that of the world being
// edited, or at the place the author was looking at in the 3D view, with the same direction ahead. And
// the way back: the camera of the 3D view, put so that it looks at the place where the animal stands.
import type { CompileResult } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import type { SavedView } from '../core/sidecar.ts'
import type { Standpoint } from './session.ts'
import type { Ways } from './ways.ts'

/** The heading of a camera's look, rad; from straight above, the top of the picture is ahead. */
export function headingOf({ position, target }: Pick<SavedView, 'position' | 'target'>): number {
  const dx = target[0] - position[0], dz = target[2] - position[2]
  return Math.hypot(dx, dz) > 1e-3 * Math.abs(target[1] - position[1]) ? Math.atan2(-dx, -dz) : 0
}

/** A place near to what the camera looks at where the agent can stand, off the walls; null if there is none. */
export function placeInView(world: Id, view: SavedView, ways: Ways): Standpoint | null {
  const at = ways.nearest(view.target[0], view.target[2], { free: true })
  return at && { world, ...at, yaw: headingOf(view) }
}

/** The worlds a walk can begin in: the one a session starts in and, if it is another, the one being edited. */
export function worldsToBegin(result: CompileResult, edited: Id): Id[] {
  const first = result.ir?.initialWorld
  return [...new Set([first, edited].filter((id): id is Id => id !== undefined && !!result.worlds[id]?.ir?.world.spawns.start))]
}

/** How far from the animal the camera stands, cm, and how steeply it looks down, for the way back. */
const AWAY = 230
const DOWN = (42 * Math.PI) / 180

/** A view of the 3D view from behind and above the animal: what lies ahead of it is up. */
export function viewOf({ x, z, feetY, yaw }: Standpoint): SavedView {
  const level = AWAY * Math.cos(DOWN)
  return {
    kind: 'perspective', target: [x, feetY, z],
    position: [x + level * Math.sin(yaw), feetY + AWAY * Math.sin(DOWN), z + level * Math.cos(yaw)], zoom: 1,
  }
}

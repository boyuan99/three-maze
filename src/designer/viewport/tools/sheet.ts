// The plane a tool works on, the sheet: the floor when one looks down on the maze, the picture itself
// in a flat view from a side, where a drag up is a change of height. A drawing tool lays its sheet down
// with the first press and keeps to it until the shape is done.
//
// Where the pointer is over an upright face, the place meant on the floor is the foot of that face:
// one points at a wall and gets to where it stands, not to the floor hidden behind it.
import type { SceneNode, Vec3, World } from '../../../experiment/types.ts'
import { boundsCenter } from '../../core/geometry.ts'
import type { Bounds } from '../../core/geometry.ts'
import { sceneBounds } from '../../core/commands.ts'
import { groupsOf, parseRef, ref } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { findNode, walkNodes } from '../../core/tree.ts'
import type { Hit, Stage, ToolPointer } from '../stage.ts'
import { AXES, onPlane } from './vectors.ts'

export interface Sheet {
  /** The world axes that run across it and up it (on the floor: away from or toward the viewer). */
  u: 0 | 2
  v: 1 | 2
  /** The axis it is square to, and where on that axis it lies, cm. */
  n: 0 | 1 | 2
  at: number
  /** What one looks onto is the floor; false in a flat view from a side. */
  floor: boolean
  /** On which side of an upright sheet, the viewer's, a shape drawn on it stands; 0: its middle is on it. */
  towards: -1 | 0 | 1
}

export { CLICK } from '../input.ts'
/** How far the pointer is from where it was, CSS pixels. */
export const movedFrom = (a: ToolPointer, b: ToolPointer): number =>
  Math.hypot(b.clientX - a.clientX, b.clientY - a.clientY)

/** A place on something that a person can point at while drawing: no zone, and no matter what is locked. */
function solidUnder(stage: Stage, { clientX, clientY }: ToolPointer): Hit | null {
  const hit = stage.pick(clientX, clientY, { through: true, locked: true })
  return hit && parseRef(hit.ref).kind === 'object' ? hit : null
}

/** Faces that look up less than this are sides: one cannot put anything on them. */
const LEVEL = 0.7

/** The groups a thing is in, outermost first, by their references. */
export const groupRefsOf = (world: World, target: Ref): Ref[] =>
  groupsOf(world, target).map(group => ref('object', group.id))

/** Something that is drawn now, with its world bounds. */
export interface Shown {
  ref: Ref
  type: SceneNode['type'] | 'zone'
  bounds: Bounds
}
/** The shapes that are drawn now, and the zones if they are asked for. */
export function shownThings(stage: Stage, { zones = false } = {}): Shown[] {
  const { model, state } = stage
  const { world } = model.doc
  const things: Shown[] = []
  const add = (target: Ref, type: Shown['type']) => {
    const bounds = model.isHidden(target) ? null : stage.bounds(target)
    if (bounds) things.push({ ref: target, type, bounds })
  }
  for (const { node } of walkNodes(world.objects))
    if (node.type !== 'group') add(ref('object', node.id), node.type)
  if (zones && state.overlays.zones)
    for (const id of Object.keys(world.zones ?? {})) add(ref('zone', id), 'zone')
  return things
}

const within = ({ min, max }: Bounds, x: number, z: number) =>
  x >= min[0] - 1e-6 && x <= max[0] + 1e-6 && z >= min[2] - 1e-6 && z <= max[2] + 1e-6

/** The height one stands on at a place of the plan: of the highest floor or box there up to `below`, else 0. */
export function groundAt(stage: Stage, x: number, z: number, below: number): number {
  const tops = shownThings(stage)
    .filter(({ type, bounds }) => (type === 'box' || type === 'cylinder') && within(bounds, x, z))
    .map(({ bounds }) => bounds.max[1])
    .filter(top => top <= below + 1e-6)
  return tops.length ? Math.max(...tops) : 0
}

/** A slab seen from the side is a line; anything higher than half its width is something to stand before. */
const isSlab = ({ min, max }: Bounds) => max[1] - min[1] < Math.min(max[0] - min[0], max[2] - min[2]) / 2

/** The picture of a flat view along z (`n` 2: from the front or the back) or along x (0) as a sheet. */
function uprightSheet(stage: Stage, { clientX, clientY }: ToolPointer, n: 0 | 2, hit: Hit | null): Sheet {
  const base = { u: n === 0 ? 2 : 0, v: 1, n, floor: false } as const
  // How deep in the picture cannot be seen: before a wall one points at, in the middle of a floor, and
  // else in the middle of the world
  const bounds = hit && stage.bounds(hit.ref)
  if (hit && bounds && !isSlab(bounds)) {
    const away = stage.ray(clientX, clientY).direction.getComponent(n)
    return { ...base, at: hit.point[n], towards: away > 0 ? -1 : 1 }
  }
  const around = bounds ?? sceneBounds(stage.model.doc.scope)
  return { ...base, at: around ? Math.round(boundsCenter(around)[n]) : 0, towards: 0 }
}

/** The sheet for a shape that begins under the pointer. */
export function sheetAt(stage: Stage, pointer: ToolPointer): Sheet {
  const hit = solidUnder(stage, pointer)
  const axis = stage.flat?.axis ?? 1
  if (axis !== 1) return uprightSheet(stage, pointer, axis, hit)
  const floor: Sheet = { u: 0, v: 2, n: 1, at: 0, floor: true, towards: 0 }
  if (!hit) return floor
  const [x, y, z] = hit.point
  // On a level face something can stand, but not on the top of a wall
  const { node } = findNode(stage.model.doc.world, parseRef(hit.ref).id) ?? {}
  if (hit.normal[1] >= LEVEL && node?.type !== 'wall') return { ...floor, at: y }
  // At the foot of what one points at: a little before its face
  return { ...floor, at: groundAt(stage, x + 0.05 * hit.normal[0], z + 0.05 * hit.normal[2], y) }
}

/** Where the pointer is on a sheet, cm; null where the line of sight misses it. */
export function placeOnSheet(stage: Stage, sheet: Sheet, pointer: ToolPointer): Vec3 | null {
  if (sheet.floor) {
    const hit = solidUnder(stage, pointer)
    if (hit && Math.abs(hit.normal[1]) < 1 - LEVEL && hit.point[1] > sheet.at)
      return [hit.point[0], sheet.at, hit.point[2]]
  }
  return onPlane(stage, pointer, pointOf(sheet, 0, 0), AXES[sheet.n]!)
}

/** The point of a sheet with these two coordinates. */
export function pointOf(sheet: Sheet, u: number, v: number): Vec3 {
  const point: Vec3 = [0, 0, 0]
  point[sheet.u] = u
  point[sheet.v] = v
  point[sheet.n] = sheet.at
  return point
}

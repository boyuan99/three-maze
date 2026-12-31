// The things a data sheet is about, found once with where they stand, and the figures that describe
// them: read from the file for a field, and written back when the field changes.
//
// Figures are in the file's own unit and mean the world as it is drawn, also for a thing inside a
// group that is moved or turned: the numbers of a sheet agree with the pointer's place under the 3D
// view. How the change gets into the file, through the groups, is src/designer/core/geometry.ts's work.
//
// Which side gives way is what a careful colleague would do: a wall grows at its end, a floor keeps
// its top, everything else that stands keeps its foot, and turning is about the middle.
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { GroupNode, LengthUnit, Light, SceneNode, Spawn, Vec2, Vec3, Zone } from '../../../experiment/types.ts'
import { isFloor } from '../../app/describe.ts'
import { pivotOf, refBounds } from '../../core/commands.ts'
import { moveEnds } from '../../core/corners.ts'
import {
  boundsCenter, boundsSize, cosSin, eulerMatrix, groupFrame, mergeBounds, MIN_EXTENT, moveBy, moveLight, moveNode, moveSpawn,
  moveZone, multiply, nodeBounds, nodeMatrix, shapeBox, stretch, transpose, turnAbout, wallEnd, WORLD_FRAME, wrapDegrees, yawMatrix, zoneBox,
} from '../../core/geometry.ts'
import type { Bounds, Frame, Matrix3, Motion } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { idsOf, parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { walkNodes } from '../../core/tree.ts'
import type { Scope } from '../../core/tree.ts'

export type ThingKind = 'wall' | 'floor' | 'box' | 'cylinder' | 'ball' | 'panel' | 'group' | 'zone' | 'spawn' | 'light'

export interface Thing {
  ref: Ref
  kind: ThingKind
  id: string
  /** What the file holds; one of the four. */
  node: SceneNode | null
  zone: Zone | null
  spawn: Spawn | null
  light: Light | null
  /** The groups it is in, outermost first, and the frame they make. */
  groups: readonly GroupNode[]
  frame: Frame
  /** The experiment it was found in. */
  scope: Scope
  /** Its turn in the world, and its extents along its own axes, cm; null for what has none. */
  matrix: Matrix3 | null
  size: Vec3 | null
  /** Its box in the world, cm; a spawn point and a light are points. Null for an empty group and for ambient light. */
  bounds: Bounds | null
  /** A group it is in is among the things as well: it moves with that. */
  carried: boolean
}

const KINDS: Record<Exclude<SceneNode['type'], 'box'>, ThingKind> = {
  wall: 'wall', cylinder: 'cylinder', sphere: 'ball', plane: 'panel', group: 'group',
}
const kindOf = (node: SceneNode): ThingKind => node.type !== 'box' ? KINDS[node.type] : isFloor(node) ? 'floor' : 'box'

const NOTHING = { node: null, zone: null, spawn: null, light: null, groups: [], frame: WORLD_FRAME, matrix: null, size: null, carried: false }

/** The placed things among some references, in their order; what is no placed thing, or gone, is left out. */
export function thingsOf(scope: Scope, refs: readonly Ref[]): Thing[] {
  const { world, unit } = scope
  const wanted = new Set(idsOf(refs, 'object'))
  const objects = new Map<string, Thing>()
  // One walk for all of them: a drag in a field asks for a thousand at a time, sixty times a second
  for (const { node, ancestors } of walkNodes(world.objects)) {
    // Of two with one name the first is meant, as everywhere (findNode)
    if (!wanted.has(node.id) || objects.has(node.id)) continue
    const frame = groupFrame(ancestors, unit), box = shapeBox(node, frame, unit)
    objects.set(node.id, {
      ...NOTHING, scope, ref: `object:${node.id}`, id: node.id, kind: kindOf(node), node, groups: ancestors, frame,
      matrix: box?.matrix ?? multiply(frame.matrix, nodeMatrix(node as GroupNode)), size: box?.size ?? null, bounds: nodeBounds(node, frame, unit),
      carried: ancestors.some(group => wanted.has(group.id)),
    })
  }
  return refs.flatMap((ref): Thing | [] => {
    const { kind, id } = parseRef(ref), base = { ...NOTHING, scope, ref, id }
    switch (kind) {
      case 'object': return objects.get(id) ?? []
      case 'zone': {
        const zone = world.zones?.[id]
        if (!zone) return []
        const { matrix, size } = zoneBox(zone, unit)
        return { ...base, kind, zone, matrix, size, bounds: refBounds(scope, ref) }
      }
      case 'spawn': {
        const spawn = world.spawns[id]
        return spawn ? { ...base, kind, spawn, matrix: yawMatrix(spawn.heading ?? 0), bounds: refBounds(scope, ref) } : []
      }
      case 'light': {
        const light = world.lights?.[Number(id)]
        return light ? { ...base, kind, light, bounds: refBounds(scope, ref) } : []
      }
      default: return []
    }
  })
}

export const thingOf = (scope: Scope, ref: Ref): Thing | null => thingsOf(scope, [ref])[0] ?? null

/** Whether it leans: turned about more than the vertical. */
export const isTilted = ({ matrix }: Thing): boolean => matrix !== null && Math.abs(matrix[4] - 1) > 1e-9

/** The box around several things, cm. */
const boundsOf = (things: readonly Thing[]): Bounds | null => mergeBounds(things.map(thing => thing.bounds))

// ---- figures ----

export type Measure =
  /** Heights of its lowest and its highest point. */
  | 'base' | 'top'
  /** Extents along its own axes. */
  | 'length' | 'width' | 'depth' | 'height' | 'thickness' | 'diameter'
  /** Degrees; of a wall: where it runs to, as a heading. */
  | 'turned'

interface Extent {
  axis: 0 | 1 | 2
  /** The side that moves: 1 the upper or the end, -1 the lower, 0 both. */
  side: -1 | 0 | 1
}

const ABOUT_X: Extent = { axis: 0, side: 0 }, ABOUT_Z: Extent = { axis: 2, side: 0 }, UPWARD: Extent = { axis: 1, side: 1 }
const EXTENTS: Record<ThingKind, Partial<Record<Measure, Extent>>> = {
  wall: { length: { axis: 0, side: 1 }, height: UPWARD, thickness: ABOUT_Z },
  floor: { width: ABOUT_X, depth: ABOUT_Z, thickness: { axis: 1, side: -1 } },
  box: { width: ABOUT_X, depth: ABOUT_Z, height: UPWARD },
  cylinder: { diameter: ABOUT_X, height: UPWARD },
  ball: { diameter: ABOUT_X },
  panel: { width: ABOUT_X, height: UPWARD },
  zone: { width: ABOUT_X, depth: ABOUT_Z, height: UPWARD },
  group: {}, spawn: {}, light: {},
}

/** The heading (0 along -z, positive to the left) in which a wall runs, or the turn of anything else. */
function turnOf({ kind, matrix }: Thing): number | null {
  if (!matrix) return null
  return wrapDegrees((kind === 'wall' ? Math.atan2(-matrix[0], matrix[2]) : Math.atan2(matrix[2], matrix[0])) * 180 / Math.PI)
}

const written = (cm: number, unit: LengthUnit) => tidy(fromCm(tidy(cm, 9), unit))

/** One figure of a thing, in the file's unit or in degrees; null if it has no such figure. */
export function read(thing: Thing, measure: Measure): number | null {
  const { bounds, size, kind, scope: { unit } } = thing
  switch (measure) {
    case 'base': return bounds && written(bounds.min[1], unit)
    case 'top': return bounds && written(bounds.max[1], unit)
    case 'turned': return isTilted(thing) ? null : turnOf(thing)
    default: {
      const extent = EXTENTS[kind][measure]
      return extent && size ? written(size[extent.axis], unit) : null
    }
  }
}

/** What several things have in common: the figure, or null where they differ. */
export function common<T>(values: readonly T[]): T | null {
  const [first, ...rest] = values
  const same = (a: T, b: T) => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 1e-6)
  return first !== undefined && rest.every(value => same(value, first)) ? first : null
}

export const commonOf = (things: readonly Thing[], measure: Measure): number | null => common(things.map(thing => read(thing, measure)))

/** Whether every one of the things has a figure. */
export const allHave = (things: readonly Thing[], measure: Measure): boolean =>
  things.length > 0 && things.every(thing => read(thing, measure) !== null)

// ---- changes ----

/** Moves a thing of a draft by a motion of the world. */
export function carry({ node, zone, spawn, light, frame, scope: { unit } }: Thing, motion: Motion): void {
  if (node) moveNode(node, frame, unit, motion)
  else if (zone) moveZone(zone, unit, motion)
  else if (spawn) moveSpawn(spawn, unit, motion)
  else if (light) moveLight(light, unit, motion)
}

/** Gives every one of the things a figure. Those that have no such figure stay as they are. */
export function write(draft: Scope, refs: readonly Ref[], measure: Measure, value: number): void {
  for (const thing of thingsOf(draft, refs)) {
    const now = read(thing, measure), extent = EXTENTS[thing.kind][measure]
    if (now === null) continue
    if (extent) stretch(thing.zone ?? thing.node!, draft.unit, extent.axis, extent.side, toCm(value, draft.unit))
    else if (thing.carried) continue // it goes with its group
    else if (measure === 'turned') carry(thing, turnAbout(pivotOf(draft, [thing.ref])!, value - now))
    else carry(thing, moveBy([0, toCm(value, draft.unit) - thing.bounds![measure === 'base' ? 'min' : 'max'][1], 0]))
  }
}

/** Moves the lower or the upper side of a thing that stands to a height; the other side stays. */
export function spreadTo(draft: Scope, ref: Ref, side: 'base' | 'top', value: number): void {
  const thing = thingOf(draft, ref)
  if (!thing?.bounds) return
  const at = toCm(value, draft.unit), { min, max } = thing.bounds
  stretch(thing.zone ?? thing.node!, draft.unit, 1, side === 'top' ? 1 : -1, side === 'top' ? at - min[1] : max[1] - at)
}

/** The middle of the things on the floor plan, [x, z], in the file's unit; of one thing the point it turns about. */
export function middleOf(things: readonly Thing[]): Vec2 | null {
  const [first] = things, bounds = boundsOf(things)
  if (!first) return null
  const { scope, ref } = first
  const middle = things.length === 1 ? pivotOf(scope, [ref]) : bounds && boundsCenter(bounds)
  return middle && [written(middle[0], scope.unit), written(middle[2], scope.unit)]
}

/** Moves the things as one, so that their middle comes to x (axis 0) or z (axis 2). */
export function moveMiddle(draft: Scope, refs: readonly Ref[], axis: 0 | 2, value: number): void {
  const things = thingsOf(draft, refs)
  const middle = middleOf(things)
  if (!middle) return
  const offset: Vec3 = [0, 0, 0]
  offset[axis] = toCm(value, draft.unit) - toCm(middle[axis / 2]!, draft.unit)
  for (const thing of things) if (!thing.carried) carry(thing, moveBy(offset))
}

/** What the things span together, [across, up, deep], in the file's unit. */
export function spanOf(things: readonly Thing[]): Vec3 | null {
  const bounds = boundsOf(things)
  return bounds && boundsSize(bounds).map(cm => written(cm, things[0]!.scope.unit)) as Vec3
}

/** The two ends of a wall in the world, [x, z] in the file's unit. */
export function endsOf({ node, frame, scope: { unit } }: Thing): { from: Vec2, to: Vec2 } | null {
  if (node?.type !== 'wall') return null
  const placeOf = (end: 'from' | 'to'): Vec2 => {
    const [x, , z] = wallEnd(node, end, frame, unit)
    return [written(x, unit), written(z, unit)]
  }
  return { from: placeOf('from'), to: placeOf('to') }
}

/** Puts one coordinate of a wall's end somewhere else; the other end stays. */
export function moveEnd(draft: Scope, ref: Ref, end: 'from' | 'to', axis: 0 | 1, value: number): void {
  const thing = thingOf(draft, ref)
  const ends = thing && endsOf(thing)
  if (!thing || !ends) return
  const by: Vec2 = [0, 0]
  by[axis] = toCm(value, draft.unit) - toCm(ends[end][axis], draft.unit)
  moveEnds(draft, [{ id: thing.id, end }], by)
}

/** The turns of a leaning shape about its axes, degrees, as the file writes them (in its group's frame). */
export const rotationOf = (node: SceneNode | null): Vec3 =>
  !node || node.type === 'wall' ? [0, 0, 0] : node.rotation ? [...node.rotation] : [0, node.yaw ?? 0, 0]

/** Sets one of the three turns; with the first and the last at 0 it stands upright again and is written so. */
export function writeRotation(draft: Scope, ref: Ref, axis: 0 | 1 | 2, degrees: number): void {
  const thing = thingOf(draft, ref), node = thing?.node
  if (!thing || !node || node.type === 'wall') return
  const next = rotationOf(node)
  next[axis] = degrees
  if (node.type === 'group') {
    // It turns about its place, which can be far from what is in it: so the place goes round the middle
    const turn = multiply(eulerMatrix(next), transpose(nodeMatrix(node))), { matrix } = thing.frame
    carry(thing, { matrix: multiply(multiply(matrix, turn), transpose(matrix)), pivot: pivotOf(draft, [ref])!, offset: [0, 0, 0] })
  }
  delete node.rotation
  delete node.yaw
  if (next[0] !== 0 || next[2] !== 0) node.rotation = next
  else if (next[1] !== 0) node.yaw = wrapDegrees(next[1])
}

/** The smallest extent a field takes, in the file's unit. */
export const leastExtent = (unit: LengthUnit): number => fromCm(MIN_EXTENT, unit)

/** How far a field steps, in the file's unit: a round step for people who think in centimetres. */
export const stepOf = (unit: LengthUnit, cm = 1): number => fromCm(cm, unit)

/** Where a heading looks on the floor plan, a unit vector [x, z]. */
export function lookOf(heading: number): Vec2 {
  const [c, s] = cosSin(heading)
  return [-s || 0, -c || 0]
}

/** A heading in words: 'looks ahead, a little to the left'. */
export function lookWords(heading: number): string {
  const turn = Math.abs(heading), side = heading > 0 ? 'left' : 'right'
  if (turn < 1) return 'looks ahead, along \u2212z'
  if (turn > 179) return 'looks back, along +z'
  if (Math.abs(turn - 90) < 1) return `looks to the ${side}, along ${heading > 0 ? '\u2212x' : '+x'}`
  return turn < 90 ? `looks ahead and to the ${side}` : `looks back and to the ${side}`
}

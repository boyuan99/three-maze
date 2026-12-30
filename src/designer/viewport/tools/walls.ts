// The upright faces things hang on. A cue panel lies a little before the face of a wall, looking out of
// it; the panel tool puts it there, and dragging slides it over that wall and on to the next. Places on
// a face are counted from its middle, to the right and up, as seen by who stands before it.
//
// Of a long wall only the part between the walls that join it counts, so that the middle of a face is
// the middle of the room before it and no panel hangs half inside the next wall.
import type { Vec2, Vec3 } from '../../../experiment/types.ts'
import { clipLine } from '../../analysis/outline.ts'
import { MIN_EXTENT, wrapDegrees } from '../../core/geometry.ts'
import type { Matrix3, OrientedBox } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { parseRef, ref } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { snapTo } from '../../core/snapping.ts'
import type { SnapSettings } from '../../core/snapping.ts'
import { findNode } from '../../core/tree.ts'
import { bodyOf } from '../bodies.ts'
import { planOf } from '../plans.ts'
import type { Stage, ToolPointer } from '../stage.ts'
import type { Measure } from './figures.ts'
import { lengthWords } from './readout.ts'
import { shownThings } from './sheet.ts'
import { reachAt } from './snaps.ts'
import {
  along,
  column,
  cross,
  dot,
  onPlane,
  placeOnPlane,
  scale,
  sightOf,
  subtract,
  turnOf,
  unit,
  UP,
} from './vectors.ts'

export interface Face {
  /** The thing it belongs to. */
  ref: Ref
  center: Vec3
  /** Unit vectors: the way it faces, to the right for who looks at it, and up. */
  out: Vec3
  right: Vec3
  up: Vec3
  width: number
  height: number
}

/** A panel stands this far before the face it hangs on, cm: nearer the two would flicker (TM418). */
export const BEFORE = 0.05

/** The face of a thing that looks a given way, if it has a flat upright one there. */
export function faceOf(stage: Stage, target: Ref, normal: Readonly<Vec3>): Face | null {
  const { kind, id } = parseRef(target)
  const type = kind === 'object' ? findNode(stage.model.doc.world, id)?.node.type : null
  const box = type === 'wall' || type === 'box' ? stage.box(target) : null
  if (!box || Math.abs(normal[1]) > 0.2) return null
  for (const axis of [0, 2] as const) {
    const own = column(box.matrix, axis)
    const side = dot(own, normal)
    if (Math.abs(side) < 0.99) continue
    const out = scale(own, Math.sign(side))
    const right = unit(cross(UP, out))
    return {
      ref: target,
      center: along(box.center, out, box.size[axis] / 2),
      out,
      right,
      up: cross(out, right),
      width: box.size[axis === 0 ? 2 : 0],
      height: box.size[1],
    }
  }
  return null
}

/** How far before a wall's face a panel still counts as hanging on it, cm. */
const HANGS = 1

/** The thing on whose upright face a panel hangs, or null if it stands free. */
export function wallBehind(stage: Stage, { center, matrix }: OrientedBox): Ref | null {
  const out = column(matrix, 2)
  for (const { id } of stage.model.scene.ir?.world.primitives ?? []) {
    const face = faceOf(stage, ref('object', id), out)
    if (!face || dot(face.out, out) < 0.999) continue
    const from = subtract(center, face.center)
    const [a, b, before] = [dot(from, face.right), dot(from, face.up), dot(from, face.out)]
    // Its middle is before the face, up to the very end of a wall but not on its upper or lower edge
    const isOnIt = Math.abs(a) < face.width / 2 + 1e-6 && Math.abs(b) < face.height / 2 - 1e-6
    if (isOnIt && before >= -0.01 && before <= HANGS) return face.ref
  }
  return null
}

/** How far before a face something must reach to stand in the way there, cm: farther than a panel hangs. */
const JOINS = 0.2
/** What covers less than this share of a face's height lets a panel hang over or under it. */
const COVERS = 0.6

/** The part of a face around a point that nothing stands before; the whole face if none is left. */
export function openPart(stage: Stage, face: Face, near: Readonly<Vec3>): Face {
  const { center, right, width, height } = face
  const [x, , z] = along(center, face.out, JOINS)
  const [low, high] = [center[1] - height / 2, center[1] + height / 2]
  const covered: Array<[number, number]> = []
  for (const primitive of stage.model.scene.ir?.world.primitives ?? []) {
    const own = ref('object', primitive.id)
    if (own === face.ref || primitive.shape.kind === 'plane' || stage.model.isHidden(own)) continue
    const body = bodyOf(primitive)
    const { min, max } = body.bounds
    if (Math.min(max[1], high) - Math.max(min[1], low) < COVERS * height) continue
    const plan = planOf(body)
    const span = plan && clipLine(plan, x, z, right[0], right[2])
    if (span) covered.push(span)
  }
  const at = dot(subtract(near, center), right)
  let [start, best, least] = [-width / 2, null as Vec2 | null, Infinity]
  for (const [from, to] of [...covered.sort((p, q) => p[0] - q[0]), [width / 2, width / 2] as Vec2]) {
    const end = Math.min(from, width / 2)
    const away = Math.max(0, start - at, at - end)
    if (end - start > MIN_EXTENT && away < least) [best, least] = [[start, end], away]
    start = Math.max(start, to)
  }
  if (!best || best[1] - best[0] > width - 1e-6) return face
  return { ...face, center: along(center, right, (best[0] + best[1]) / 2), width: tidy(best[1] - best[0]) }
}

/** Whether two faces are the same part of the same side of a thing. */
export const isSameFace = (a: Face, b: Face): boolean =>
  a.ref === b.ref && dot(a.out, b.out) > 0.99 && Math.abs(dot(subtract(a.center, b.center), a.right)) < 1e-3

/** Where the line of sight through the pointer meets a face's plane, from its middle: right, up. */
export function onFace(stage: Stage, face: Face, { clientX, clientY }: ToolPointer): Vec2 | null {
  const point = placeOnPlane(sightOf(stage.ray(clientX, clientY)), face.center, face.out)
  if (!point) return null
  const from = subtract(point, face.center)
  return [dot(from, face.right), dot(from, face.up)]
}

/** The face under the pointer, if there is one that something can hang on. */
export function faceUnder(stage: Stage, { clientX, clientY }: ToolPointer): Face | null {
  const hit = stage.pick(clientX, clientY, { through: true, locked: true })
  const face = hit && faceOf(stage, hit.ref, hit.normal)
  return face && openPart(stage, face, hit.point)
}

/** Seen from above: the upright face that is nearest to the pointer, a few pixels away at most. */
export function faceBeside(stage: Stage, pointer: ToolPointer): Face | null {
  const at = onPlane(stage, pointer, [0, 0, 0], UP)
  if (!at) return null
  let best: Face | null = null
  let least = 3 * reachAt(stage, at)
  for (const { ref: target } of shownThings(stage)) {
    const box = stage.box(target)
    if (!box || box.size[1] <= 1 + 1e-6) continue // the rim of a floor is no wall, and floors are 1 cm thick
    for (const axis of [0, 2] as const) {
      for (const side of [1, -1]) {
        const face = faceOf(stage, target, scale(column(box.matrix, axis), side))
        if (!face) continue
        const from = subtract(at, face.center)
        const before = dot(from, face.out)
        // The side of the wall the pointer is on, also when it is just inside the wall
        const away = Math.hypot(Math.max(0, Math.abs(dot(from, face.right)) - face.width / 2), before)
        if (before > -box.size[axis] / 2 && away < least) {
          least = away
          best = face
        }
      }
    }
  }
  return best && openPart(stage, best, at)
}

/** The world point of a place on a face, a distance before it. */
export const beforeFace = (face: Face, [a, b]: Readonly<Vec2>, distance: number): Vec3 =>
  along(along(along(face.center, face.right, a), face.up, b), face.out, distance)

/** The rotation of a panel that looks out of a face. */
export const facing = ({ right, up, out }: Face): Matrix3 => [
  right[0], up[0], out[0],
  right[1], up[1], out[1],
  right[2], up[2], out[2],
]

/** The turn about +Y that brings +Z to a direction, degrees. */
export const yawOut = (out: Readonly<Vec3>): number => wrapDegrees(turnOf(out[0], out[2]) + 90)

/**
 * Where a panel of a size goes on a face when its middle is wanted at a place: inside the face if it
 * fits; its edges to the face's edges, its middle to the face's middle, its lower and upper edge to
 * `levels` (heights in the world that attract), else its lower left corner to the grid, which is counted
 * from the left end of the face and from the ground. A point is a panel without a size.
 */
export function placeOnFace(
  face: Face,
  [width, height]: Readonly<Vec2>,
  [a, b]: Readonly<Vec2>,
  settings: SnapSettings,
  reach: number,
  levels: readonly number[] = [],
): Vec2 {
  const one = (value: number, size: number, room: number, origin: number, more: readonly number[]): number => {
    const free = (room - size) / 2
    if (free <= 0) return 0
    const held = Math.max(-free, Math.min(free, value))
    if (!settings.enabled) return tidy(held, 3)
    const away = (place: number) => Math.abs(place - held)
    const [place] = (settings.objects ? [-free, 0, free, ...more] : [])
      .filter(p => away(p) <= reach)
      .sort((p, q) => away(p) - away(q))
    if (place !== undefined) return tidy(place)
    const edge = snapTo(held - size / 2 - origin, settings.grid) + origin
    return tidy(Math.max(-free, Math.min(free, edge + size / 2)))
  }
  const others = levels.flatMap(y => [y - face.center[1] + height / 2, y - face.center[1] - height / 2])
  return [one(a, width, face.width, -face.width / 2, []), one(b, height, face.height, -face.center[1], others)]
}

/** A length on a face is written if it is at least this long on the screen, CSS pixels. */
const WRITTEN = 26

/**
 * Where a thing hangs, as one would measure it: from the nearer end of the wall, and from its foot. The
 * height stands at the corner on the other side: the middle belongs to the disc of a small panel. A
 * figure too long for its line stands beyond the end of it, so both lines run away from the panel.
 */
export function hangingLengths(
  stage: Stage,
  face: Face,
  [a, b]: Readonly<Vec2>,
  [width, height]: Readonly<Vec2>,
  before: number,
): Measure[] {
  const pixel = stage.pixelSize(beforeFace(face, [a, b], before))
  const side = a > 0 ? 1 : -1
  const edge = a + (side * width) / 2
  const end = (side * face.width) / 2
  const foot = -face.height / 2
  const low = b - height / 2
  const line = (from: Vec2, to: Vec2, cm: number): Measure[] =>
    cm / pixel < WRITTEN
      ? []
      : [
          {
            from: beforeFace(face, from, before),
            to: beforeFace(face, to, before),
            offset: [0, 0, 0],
            text: lengthWords(stage, cm),
          },
        ]
  const corner = a - (side * width) / 2
  return [
    ...line([edge, b], [end, b], Math.abs(end - edge)),
    ...line([corner, low], [corner, foot], low - foot),
  ]
}

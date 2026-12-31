// The shapes of a compiled world as plain numbers: where each one stands, how it is turned, how far it
// reaches along its own axes. Everything in the 3D view that is worked out rather than drawn (what the
// pointer meets, which walls are cut, which edges are seams, where shade falls) works on these and
// runs in Node. They come from the compiled form alone (src/compiler/ir.ts), never from the file.
import type {
  CompiledPrimitive, CompiledWorld, CompiledZone, PrimitiveShape, Quat, Vec3,
} from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import { boxBounds, subtract } from '../core/geometry.ts'
import type { Bounds, Matrix3 } from '../core/geometry.ts'

export interface Body {
  readonly id: Id
  readonly kind: PrimitiveShape['kind']
  readonly center: Readonly<Vec3>
  /** Own axes in the world: column i (matrix[i], matrix[3 + i], matrix[6 + i]) is own axis i. */
  readonly matrix: Readonly<Matrix3>
  /** The same turn as a unit quaternion. */
  readonly rotation: Readonly<Quat>
  /** Half its extents along its own axes: of a cylinder [r, h / 2, r], of a panel [w / 2, h / 2, 0]. */
  readonly half: Readonly<Vec3>
  /** Around it, along the world's axes. */
  readonly bounds: Bounds
  /** Its own y axis is vertical, so that it has the same outline at every height. */
  readonly upright: boolean
  readonly material: Id | null
  /** The groups it is in, outermost first. */
  readonly groups: readonly Id[]
}

/** How far from vertical an axis may be, as 1 - |cos|: rounding, not a tilt anyone means. */
const UPRIGHT = 1e-9

/** The rotation matrix of a unit quaternion, row by row. */
export function quatMatrix([x, y, z, w]: Readonly<Quat>): Matrix3 {
  const s = 2 / (x * x + y * y + z * z + w * w)
  return [
    1 - s * (y * y + z * z), s * (x * y - z * w), s * (x * z + y * w),
    s * (x * y + z * w), 1 - s * (x * x + z * z), s * (y * z - x * w),
    s * (x * z - y * w), s * (y * z + x * w), 1 - s * (x * x + y * y),
  ]
}

function halfExtents(shape: PrimitiveShape): Vec3 {
  switch (shape.kind) {
    case 'box': return [shape.size[0] / 2, shape.size[1] / 2, shape.size[2] / 2]
    case 'plane': return [shape.size[0] / 2, shape.size[1] / 2, 0]
    case 'cylinder': return [shape.radius, shape.height / 2, shape.radius]
    case 'sphere': return [shape.radius, shape.radius, shape.radius]
  }
}

/** A shape by its form and its place, and what else is known of one that belongs to a world. */
type Placed = Pick<CompiledPrimitive, 'id' | 'shape' | 'position' | 'rotation'>
  & Partial<Pick<CompiledPrimitive, 'material' | 'groups'>>

export function bodyOf({ id, shape, position, rotation, material = null, groups = [] }: Placed): Body {
  const { kind } = shape, round = kind === 'sphere' ? 'ball' : kind === 'cylinder' ? 'cylinder' : undefined
  const matrix = quatMatrix(rotation), half = halfExtents(shape), size = half.map(h => 2 * h) as Vec3
  return {
    id, kind, center: position, matrix, rotation, half,
    bounds: boxBounds({ center: position, matrix, size, round }),
    upright: Math.abs(matrix[4]) >= 1 - UPRIGHT, material, groups,
  }
}

/** A zone as a box. */
export const zoneBody = (id: Id, { size, position, rotation }: CompiledZone): Body =>
  bodyOf({ id, shape: { kind: 'box', size }, position, rotation })

/** An upright body without what is above a height; the body itself if nothing is. */
export function cutAt(body: Body, height: number): Body {
  const bottom = body.bounds.min[1], top = Math.min(body.bounds.max[1], height)
  if (top >= body.bounds.max[1] || !body.upright) return body
  const half: Vec3 = [body.half[0], Math.max(1e-4, (top - bottom) / 2), body.half[2]]
  const center: Vec3 = [body.center[0], bottom + half[1], body.center[2]]
  return { ...body, center, half, bounds: {
    min: [body.bounds.min[0], bottom, body.bounds.min[2]],
    max: [body.bounds.max[0], bottom + 2 * half[1], body.bounds.max[2]],
  } }
}

/** A point given along a body's own axes, in the world. */
export function pointOf(
  { center: c, matrix: m }: Pick<Body, 'center' | 'matrix'>, x: number, y: number, z: number,
): Vec3 {
  return [
    c[0] + m[0] * x + m[1] * y + m[2] * z,
    c[1] + m[3] * x + m[4] * y + m[5] * z,
    c[2] + m[6] * x + m[7] * y + m[8] * z,
  ]
}

/** x, y or z. */
export type Axis = 0 | 1 | 2
/** One of its own axes in the world. */
export const axisOf = ({ matrix: m }: Pick<Body, 'matrix'>, i: Axis): Vec3 => [m[i], m[3 + i]!, m[6 + i]!]
/** About which of its own axes a body is round, and along which it ends in flat faces. */
export const FORM: Readonly<Record<Body['kind'], { round: readonly Axis[], flat: readonly Axis[] }>> = {
  box: { round: [], flat: [0, 1, 2] }, plane: { round: [], flat: [0, 1, 2] },
  cylinder: { round: [0, 2], flat: [1] }, sphere: { round: [0, 1, 2], flat: [] },
}

/** The other way round: a direction and a point of the world, given along a body's own axes. */
export const ownWay = ({ matrix: m }: Pick<Body, 'matrix'>, [x, y, z]: Readonly<Vec3>): Vec3 =>
  [m[0] * x + m[3] * y + m[6] * z, m[1] * x + m[4] * y + m[7] * z, m[2] * x + m[5] * y + m[8] * z]
export const ownPlace = (body: Body, point: Readonly<Vec3>): Vec3 => ownWay(body, subtract(point, body.center))

/** Points that stand for a circle where its silhouette is wanted. */
const RING = 24

/**
 * Points whose hull is the body, or close to it for a round one: a box's corners, two rings of a
 * cylinder. For fitting a view, for frames and for what the pointer nearly meets.
 */
export function outlinePoints(body: Body): Vec3[] {
  const { kind, half: [hx, hy, hz] } = body, list: Vec3[] = []
  if (kind === 'box' || kind === 'plane') {
    for (const i of [-1, 1]) {
      for (const j of [-1, 1]) for (const k of [-1, 1]) list.push(pointOf(body, i * hx, j * hy, k * hz))
    }
    return list
  }
  // A ball: circles of latitude, pushed out a little so that their hull holds it
  const rings = kind === 'cylinder' ? [[-hy, hx], [hy, hx]]
    : [-60, -30, 0, 30, 60].map(at => [
      Math.sin((at * Math.PI) / 180) * 1.02 * hx, Math.cos((at * Math.PI) / 180) * 1.02 * hx,
    ])
  for (const [y, r] of rings) {
    for (let i = 0; i < RING; i++) {
      const a = (2 * Math.PI * i) / RING
      list.push(pointOf(body, r! * Math.cos(a), y!, r! * Math.sin(a)))
    }
  }
  if (kind === 'sphere') list.push(pointOf(body, 0, hx, 0), pointOf(body, 0, -hx, 0))
  return list
}

/** Whether two pieces of the compiled form say the same. */
export const sameValue = (a: unknown, b: unknown): boolean => {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const [p, q] = [a as Record<string, unknown>, b as Record<string, unknown>]
  const keys = Object.keys(p)
  if (keys.length !== Object.keys(q).length) return false
  for (const key of keys) if (!sameValue(p[key], q[key])) return false
  return true
}

/** What a change of the world did to its shapes. */
export interface BodyChanges {
  /** Ids of shapes that are new or not what they were; removed ones; in the order of the world. */
  changed: Id[]
  removed: Id[]
}

export interface Bodies {
  readonly list: readonly Body[]
  readonly byId: ReadonlyMap<Id, Body>
  /** Takes over another state of the world; bodies whose primitive has the same value stay the same objects. */
  update(world: Pick<CompiledWorld, 'primitives'>): BodyChanges
}

export function createBodies(): Bodies {
  let list: readonly Body[] = []
  let byId: ReadonlyMap<Id, Body> = new Map()
  let primitives: ReadonlyMap<Id, CompiledPrimitive> = new Map()
  return {
    get list() { return list },
    get byId() { return byId },
    update(world) {
      const before = byId, changed: Id[] = []
      list = world.primitives.map((primitive) => {
        const { id } = primitive, known = before.get(id)
        if (known && sameValue(primitives.get(id), primitive)) return known
        changed.push(id)
        return bodyOf(primitive)
      })
      byId = new Map(list.map(body => [body.id, body]))
      primitives = new Map(world.primitives.map(primitive => [primitive.id, primitive]))
      return { changed, removed: [...before.keys()].filter(id => !byId.has(id)) }
    },
  }
}

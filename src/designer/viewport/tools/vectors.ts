// Arithmetic on points and directions in the world, cm, for the 3D view and its tools, and where the line of
// sight through the pointer passes a line or a plane. Plain arrays, like everywhere below the renderer.
import type * as THREE from 'three'
import type { Vec2, Vec3 } from '../../../experiment/types.ts'
import { add, subtract, turn } from '../../core/geometry.ts'
import type { Matrix3, OrientedBox } from '../../core/geometry.ts'
import type { Stage, ToolPointer } from '../stage.ts'

export { add, subtract }

export const UP: Readonly<Vec3> = [0, 1, 0]
export const AXES: ReadonlyArray<Readonly<Vec3>> = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
]

export const scale = (v: Readonly<Vec3>, k: number): Vec3 => [v[0] * k, v[1] * k, v[2] * k]
/** p + k * d */
export const along = (p: Readonly<Vec3>, d: Readonly<Vec3>, k: number): Vec3 => [
  p[0] + d[0] * k,
  p[1] + d[1] * k,
  p[2] + d[2] * k,
]
export const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
export const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
]
export const length = (v: Readonly<Vec3>): number => Math.hypot(v[0], v[1], v[2])
export const distance = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => length(subtract(a, b))
export const unit = (v: Readonly<Vec3>): Vec3 => scale(v, 1 / (length(v) || 1))
export const middle = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => scale(add(a, b), 0.5)

/** The same on the floor plan, between points [x, z]. */
export const planDistance = (a: Readonly<Vec2>, b: Readonly<Vec2>): number =>
  Math.hypot(b[0] - a[0], b[1] - a[1])
/** The turn about +Y that a direction on the floor stands for, degrees: 0 along x, positive toward -z. */
export const turnOf = (x: number, z: number): number => (Math.atan2(-z, x) * 180) / Math.PI

/** A box's own axis (0 x, 1 y, 2 z) in the world: a column of its rotation. */
export const column = (m: Matrix3, axis: 0 | 1 | 2): Vec3 => [m[axis]!, m[3 + axis]!, m[6 + axis]!]
/** A place of a box in its own coordinates, each from -1 to 1. */
export const inBox = ({ center, matrix, size }: OrientedBox, i: number, j: number, k: number): Vec3 =>
  add(center, turn(matrix, [(i * size[0]) / 2, (j * size[1]) / 2, (k * size[2]) / 2]))

/** The axes of the camera in the world: to the right and up in the picture, and back at the viewer. */
export function cameraAxes({ camera }: Stage): { right: Vec3, up: Vec3, back: Vec3 } {
  const e = camera.matrixWorld.elements
  const axis = (i: number): Vec3 => [e[i]!, e[i + 1]!, e[i + 2]!]
  return { right: axis(0), up: axis(4), back: axis(8) }
}

/** A line of sight: from the eye (or, in a flat view, from the picture) into the scene, unit length. */
interface Sight {
  origin: Vec3
  direction: Vec3
}

export const sightOf = (ray: THREE.Ray): Sight => ({
  origin: ray.origin.toArray() as Vec3,
  direction: ray.direction.toArray() as Vec3,
})

/** The angle in the picture of a way in the world, rad, counter-clockwise; null behind the eye. */
export function pictureAngle(stage: Stage, from: Readonly<Vec3>, to: Readonly<Vec3>): number | null {
  const [a, b] = [stage.toScreen(from), stage.toScreen(to)]
  return a && b && Math.atan2(a.y - b.y, b.x - a.x)
}

/** How nearly a line of sight may run along a line before the place on that line says nothing any more. */
const END_ON = 0.02

/**
 * How far along a line (from `point` in the unit direction `way`, cm) a line of sight passes closest
 * to it: what a drag along an axis goes by. Null if one looks along the line.
 */
export function placeOnLine(
  { origin, direction }: Sight,
  point: Readonly<Vec3>,
  way: Readonly<Vec3>,
): number | null {
  const between = subtract(point, origin)
  const cosine = dot(way, direction)
  const sine2 = 1 - cosine * cosine
  if (sine2 < END_ON) return null
  return (cosine * dot(between, direction) - dot(between, way)) / sine2
}

/** The same for the line of sight through the pointer. */
export const onLine = (
  stage: Stage,
  { clientX, clientY }: ToolPointer,
  point: Readonly<Vec3>,
  way: Readonly<Vec3>,
): number | null => placeOnLine(sightOf(stage.ray(clientX, clientY)), point, way)

/** Where the pointer is on a plane; null if it is beside it, or only far beyond the scene. */
export const onPlane = (
  stage: Stage,
  { clientX, clientY }: ToolPointer,
  point: Readonly<Vec3>,
  normal: Readonly<Vec3>,
): Vec3 | null => stage.onPlane(stage.ray(clientX, clientY), point, normal)

/** Where a line of sight meets a plane, however far away; null if it runs along it or away from it. */
export function placeOnPlane(
  { origin, direction }: Sight,
  point: Readonly<Vec3>,
  normal: Readonly<Vec3>,
): Vec3 | null {
  const towards = dot(direction, normal)
  if (Math.abs(towards) < 1e-6) return null
  const t = dot(subtract(point, origin), normal) / towards
  return t < 0 ? null : along(origin, direction, t)
}

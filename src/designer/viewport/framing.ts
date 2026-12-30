// Where a camera has to stand so that given points fill a given part of the plate. The interface lies
// over the edges of the 3D view (tools at the left, a line of words above, the status line below), so
// the free part is not in the middle. Both answers are exact, found in one pass over the points rather
// than by trying distances. Plain numbers: runs in Node.
import type { Vec3 } from '../../experiment/types.ts'
import type { Bounds } from '../core/geometry.ts'
import type { Rect } from './placement.ts'
import { dot } from './tools/vectors.ts'

/** What one sees in the middle of the plate, and how large things are there, CSS pixels per cm. */
export interface Middle {
  point: Readonly<Vec3>
  scale: number
}

/** Parts of the plate that are not free, CSS pixels. */
export interface Margins {
  left: number
  right: number
  top: number
  bottom: number
}

/** What the interface covers, and some air, so that a maze does not touch it. */
export const MARGINS: Readonly<Margins> = { left: 72 + 14, right: 16 + 26, top: 48 + 28, bottom: 48 + 22 }

/** A plate below one of the first two is small: so is the view cube, and the legend shows only its signs, below `low` in two columns. */
export const SMALL_PLATE = { width: 560, height: 420, low: 314 }

/** What the legend (../ui/shell/Legend.vue) covers of a plate of this size, up to its lower right corner, with 8 px of air. */
export function legendOn(width: number, height: number): Rect {
  const isSmall = width < SMALL_PLATE.width || height < SMALL_PLATE.height
  const [wide, high] = height < SMALL_PLATE.low ? [84, 92] : [isSmall ? 46 : 134, 176]
  return { x0: width - 12 - wide - 8, y0: height - 8 - high - 8, x1: width, y1: height }
}

/** The way a camera looks: right, up and forward as unit vectors of the world. */
export interface Axes {
  right: Vec3
  up: Vec3
  forward: Vec3
}

/**
 * The axes of a camera by its yaw (rad about +Y; 0 looks along -Z) and its pitch below the horizon.
 * They are defined at every pitch, also straight down, where "up" is the way it would look when level.
 */
export function axesFrom(yaw: number, pitch: number): Axes {
  const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch)
  return { right: [cy, 0, -sy], up: [-sy * sp, cp, -cy * sp], forward: [-sy * cp, -sp, -cy * cp] }
}

/** Bounds of no less than a size in the plan, about the same middle; about the origin if there are none. */
export function atLeast(bounds: Bounds | null, size: number): Bounds {
  const { min, max } = bounds ?? { min: [0, 0, 0], max: [0, 0, 0] }
  const grow = (i: 0 | 2) => Math.max(0, size - (max[i] - min[i])) / 2
  return {
    min: [min[0] - grow(0), min[1], min[2] - grow(2)], max: [max[0] + grow(0), max[1], max[2] + grow(2)],
  }
}

/** The free part of a plate, never less than a third of it: a small window has margins too. */
export function freePart(
  width: number, height: number, margins: Readonly<Margins>,
): { x0: number, x1: number, y0: number, y1: number } {
  const shrink = (size: number, a: number, b: number): [number, number] => {
    const k = Math.min(1, (size * 2) / 3 / (a + b))
    return [a * k, size - b * k]
  }
  const [x0, x1] = shrink(width, margins.left, margins.right)
  const [y0, y1] = shrink(height, margins.top, margins.bottom)
  return { x0, x1, y0, y1 }
}

const middle = (a: number, b: number) => (a + b) / 2

/**
 * The position of a perspective camera, nearest to the points, from which they all lie in the free part; or
 * so far away that a cm in their middle covers no more than `most` CSS pixels.
 * With camera coordinates (r, u, d) and the free part as slopes left..right of the axis, a point is
 * inside if left (d - cd) <= r - cr <= right (d - cd). For each side the most demanding point counts,
 * whatever the camera's position; so the farthest forward the camera can stand follows directly.
 */
export function fitPerspective(
  points: readonly Readonly<Vec3>[], axes: Axes, fov: number, width: number, height: number,
  margins: Readonly<Margins> = MARGINS, most = Infinity,
): { position: Vec3, distance: number } | null {
  if (!points.length) return null
  const slope = (2 * Math.tan(fov / 2)) / height
  const free = freePart(width, height, margins)
  const left = (free.x0 - width / 2) * slope, right = (free.x1 - width / 2) * slope
  const bottom = (height / 2 - free.y1) * slope, top = (height / 2 - free.y0) * slope
  let rightmost = -Infinity
  let leftmost = Infinity
  let highest = -Infinity
  let lowest = Infinity
  let near = Infinity
  let far = -Infinity
  for (const p of points) {
    const r = dot(p, axes.right), u = dot(p, axes.up), d = dot(p, axes.forward)
    rightmost = Math.max(rightmost, r - right * d)
    leftmost = Math.min(leftmost, r - left * d)
    highest = Math.max(highest, u - top * d)
    lowest = Math.min(lowest, u - bottom * d)
    near = Math.min(near, d)
    far = Math.max(far, d)
  }
  const depth = Math.min(
    (leftmost - rightmost) / (right - left), (lowest - highest) / (top - bottom), near - 1e-3,
    middle(near, far) - 1 / (slope * most),
  )
  const r = middle(rightmost + right * depth, leftmost + left * depth)
  const u = middle(highest + top * depth, lowest + bottom * depth)
  const position = [0, 1, 2].map(i => axes.right[i]! * r + axes.up[i]! * u + axes.forward[i]! * depth) as Vec3
  return { position, distance: Math.max(1e-3, middle(near, far) - depth) }
}

/** The middle of a flat view in which the points fill the free part, or are `most` CSS pixels per cm large. */
export function fitFlat(
  points: readonly Readonly<Vec3>[], axes: Axes, width: number, height: number,
  margins: Readonly<Margins> = MARGINS, most = Infinity,
): Middle | null {
  if (!points.length) return null
  const free = freePart(width, height, margins)
  let r0 = Infinity, r1 = -Infinity, u0 = Infinity, u1 = -Infinity, d0 = Infinity, d1 = -Infinity
  for (const p of points) {
    const r = dot(p, axes.right), u = dot(p, axes.up), d = dot(p, axes.forward)
    r0 = Math.min(r0, r)
    r1 = Math.max(r1, r)
    u0 = Math.min(u0, u)
    u1 = Math.max(u1, u)
    d0 = Math.min(d0, d)
    d1 = Math.max(d1, d)
  }
  const scale = Math.min(
    (free.x1 - free.x0) / Math.max(r1 - r0, 1e-3), (free.y1 - free.y0) / Math.max(u1 - u0, 1e-3), most,
  )
  // The points' middle belongs in the middle of the free part, not of the plate
  const r = middle(r0, r1) - (middle(free.x0, free.x1) - width / 2) / scale
  const u = middle(u0, u1) + (middle(free.y0, free.y1) - height / 2) / scale
  const d = middle(d0, d1)
  return {
    point: [0, 1, 2].map(i => axes.right[i]! * r + axes.up[i]! * u + axes.forward[i]! * d) as Vec3, scale,
  }
}

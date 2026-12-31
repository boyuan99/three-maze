// Convex outlines in the floor plan: what a box, a ball or a cylinder covers seen from above, and
// the exact measures the walkable map, the checks and the plan drawing take on them (distances,
// where a line runs through one, overlaps). Exact arithmetic on the shapes rather than on a raster:
// whether the agent fits through a doorway is decided by hundredths of a centimetre
// (docs/movement-and-collision-limits.md: 1.04 passes, 1.03 does not), far below any raster cell.
//
// The plane is (x, z) as in the experiment file, x to the right and z towards the viewer of a plan
// whose top is -Z. Points of a polygon go round with a positive shoelace sum in (x, z), so that the
// outward normal of an edge (dx, dz) is (dz, -dx). Plain numbers, no dependency.
import type { Vec2 } from '../../compiler/ir.ts'

/** A rectangle at any angle. */
export interface Rect {
  kind: 'rect'
  /** Its centre. */
  x: number
  z: number
  /** Unit vector along its first side; the second runs along (-uz, ux). */
  ux: number
  uz: number
  /** Half its sizes along the two. */
  hu: number
  hv: number
}

export interface Disc {
  kind: 'disc'
  x: number
  z: number
  r: number
}

export interface Polygon {
  kind: 'polygon'
  points: Vec2[]
}

export type Outline = Rect | Disc | Polygon

export interface Bounds {
  x0: number
  x1: number
  z0: number
  z1: number
}

/** The place of an outline nearest to a point: the result of `nearest`. */
export interface Nearest {
  /** Distance to the outline's border: negative inside. */
  distance: number
  /** Unit vector from the border to the point, outwards: the shortest way off the shape. */
  nx: number
  nz: number
}

/** Corners stand in for a circle where an exact one is no use: 64 of them miss it by 0.12 % of its radius. */
const CIRCLE_CORNERS = 64

/** Signed distance from a point to an outline, and the way out; written into `out`, which it returns. */
export function nearest(outline: Outline, x: number, z: number, out: Nearest): Nearest {
  if (outline.kind === 'rect') {
    const dx = x - outline.x, dz = z - outline.z, ux = outline.ux, uz = outline.uz
    const u = dx * ux + dz * uz, v = dz * ux - dx * uz
    const pu = Math.abs(u) - outline.hu, pv = Math.abs(v) - outline.hv
    const su = u < 0 ? -1 : 1, sv = v < 0 ? -1 : 1
    if (pu > 0 && pv > 0) { // beyond a corner
      const d = Math.sqrt(pu * pu + pv * pv), a = su * pu / d, b = sv * pv / d
      out.distance = d
      out.nx = a * ux - b * uz
      out.nz = a * uz + b * ux
    } else if (pu > pv) {
      out.distance = pu
      out.nx = su * ux
      out.nz = su * uz
    } else {
      out.distance = pv
      out.nx = -sv * uz
      out.nz = sv * ux
    }
    return out
  }
  if (outline.kind === 'disc') {
    const dx = x - outline.x, dz = z - outline.z, d = Math.sqrt(dx * dx + dz * dz)
    out.distance = d - outline.r
    out.nx = d > 1e-12 ? dx / d : 1
    out.nz = d > 1e-12 ? dz / d : 0
    return out
  }
  // Inside, the nearest border is that of the edge whose line is nearest; outside, a point of an edge
  const points = outline.points, n = points.length
  let inside = -Infinity, best = Infinity
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = points[j]![0], az = points[j]![1]
    const ex = points[i]![0] - ax, ez = points[i]![1] - az, length = Math.sqrt(ex * ex + ez * ez)
    if (length === 0) continue
    const nx = ez / length, nz = -ex / length
    const px = x - ax, pz = z - az, off = px * nx + pz * nz
    if (off > inside) {
      inside = off
      if (best === Infinity) {
        out.nx = nx
        out.nz = nz
      }
    }
    if (off > 0) {
      const t = Math.max(0, Math.min(1, (px * ex + pz * ez) / (length * length)))
      const qx = px - t * ex, qz = pz - t * ez, d = Math.sqrt(qx * qx + qz * qz)
      if (d < best) {
        best = d
        out.nx = d > 1e-12 ? qx / d : nx
        out.nz = d > 1e-12 ? qz / d : nz
      }
    }
  }
  out.distance = best === Infinity ? inside : best
  return out
}

const scratch: Nearest = { distance: 0, nx: 0, nz: 0 }

/** Signed distance from a point to an outline: negative inside. */
export const distanceTo = (outline: Outline, x: number, z: number): number =>
  nearest(outline, x, z, scratch).distance

/** The corners of an outline; a disc's are those of a polygon round it. */
export function cornersOf(outline: Outline, circle = CIRCLE_CORNERS): Vec2[] {
  if (outline.kind === 'polygon') return outline.points
  if (outline.kind === 'disc') {
    return Array.from({ length: circle }, (_, i): Vec2 => {
      const t = (2 * Math.PI * i) / circle
      return [outline.x + outline.r * Math.cos(t), outline.z + outline.r * Math.sin(t)]
    })
  }
  const { x, z, ux, uz, hu, hv } = outline
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]): Vec2 =>
    [x + a! * hu * ux - b! * hv * uz, z + a! * hu * uz + b! * hv * ux])
}

export function boundsOf(outline: Outline): Bounds {
  if (outline.kind === 'disc') {
    const { x, z, r } = outline
    return { x0: x - r, x1: x + r, z0: z - r, z1: z + r }
  }
  return boundsOfPoints(cornersOf(outline))
}

export function boundsOfPoints(points: readonly Vec2[]): Bounds {
  const box = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity }
  for (const [x, z] of points) {
    if (x < box.x0) box.x0 = x
    if (x > box.x1) box.x1 = x
    if (z < box.z0) box.z0 = z
    if (z > box.z1) box.z1 = z
  }
  return box
}

/** Its shorter side, seen from above: the thickness of a wall. */
export function thicknessOf(outline: Outline): number {
  if (outline.kind === 'rect') return 2 * Math.min(outline.hu, outline.hv)
  if (outline.kind === 'disc') return 2 * outline.r
  const { x0, x1, z0, z1 } = boundsOfPoints(outline.points)
  return Math.min(x1 - x0, z1 - z0)
}

/** Whether two bounding boxes come within `gap` of each other. */
export const boundsMeet = (a: Bounds, b: Bounds, gap = 0): boolean =>
  a.x0 <= b.x1 + gap && b.x0 <= a.x1 + gap && a.z0 <= b.z1 + gap && b.z0 <= a.z1 + gap

export const unite = (a: Bounds, b: Bounds): Bounds =>
  ({ x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), z0: Math.min(a.z0, b.z0), z1: Math.max(a.z1, b.z1) })

/** An interval of a line's parameter, or null for none. */
export type Interval = [number, number] | null

/**
 * The part of the outline between the lines z = z0 and z = z1, as its extent in x; null if the
 * outline has none there. With z0 = z1 it is the chord at that height.
 */
export function rowSpan(outline: Outline, corners: readonly Vec2[], z0: number, z1: number): Interval {
  if (outline.kind === 'disc') {
    const dz = z0 > outline.z ? z0 - outline.z : z1 < outline.z ? outline.z - z1 : 0
    if (dz >= outline.r) return null
    const w = Math.sqrt(outline.r * outline.r - dz * dz)
    return [outline.x - w, outline.x + w]
  }
  let x0 = Infinity, x1 = -Infinity
  const n = corners.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ax = corners[j]![0], az = corners[j]![1], bx = corners[i]![0], bz = corners[i]![1]
    if (bz >= z0 && bz <= z1) {
      if (bx < x0) x0 = bx
      if (bx > x1) x1 = bx
    }
    if (az === bz) continue
    for (let side = 0; side < 2; side++) {
      const z = side === 0 ? z0 : z1
      if ((az - z) * (bz - z) >= 0) continue
      const x = ax + ((bx - ax) * (z - az)) / (bz - az)
      if (x < x0) x0 = x
      if (x > x1) x1 = x
    }
  }
  return x0 <= x1 ? [x0, x1] : null
}

/** Where the line (px, pz) + t (dx, dz) runs inside the outline; (dx, dz) a unit vector. */
export function clipLine(outline: Outline, px: number, pz: number, dx: number, dz: number): Interval {
  if (outline.kind === 'disc') return clipCircle(outline.x, outline.z, outline.r, px, pz, dx, dz)
  let t0 = -Infinity, t1 = Infinity
  const cut = (off: number, along: number): boolean => { // keeps off + t along <= 0
    if (Math.abs(along) < 1e-12) return off <= 0
    const t = -off / along
    if (along > 0) t1 = Math.min(t1, t)
    else t0 = Math.max(t0, t)
    return t0 <= t1
  }
  if (outline.kind === 'rect') {
    const rx = px - outline.x, rz = pz - outline.z, { ux, uz, hu, hv } = outline
    const u = rx * ux + rz * uz, v = rz * ux - rx * uz
    const du = dx * ux + dz * uz, dv = dz * ux - dx * uz
    return cut(u - hu, du) && cut(-u - hu, -du) && cut(v - hv, dv) && cut(-v - hv, -dv) ? [t0, t1] : null
  }
  const points = outline.points, n = points.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const ex = points[i]![0] - points[j]![0], ez = points[i]![1] - points[j]![1]
    const off = (px - points[j]![0]) * ez - (pz - points[j]![1]) * ex
    if (!cut(off, dx * ez - dz * ex)) return null
  }
  return [t0, t1]
}

function clipCircle(x: number, z: number, r: number, px: number, pz: number, dx: number, dz: number): Interval {
  const rx = px - x, rz = pz - z, b = rx * dx + rz * dz, c = rx * rx + rz * rz - r * r
  const root = b * b - c
  if (root < 0) return null
  const s = Math.sqrt(root)
  return [-b - s, -b + s]
}

/** Where the line (px, pz) + t (dx, dz) comes nearer to the outline than `reach`. */
export function clipLineNear(
  outline: Outline, reach: number, px: number, pz: number, dx: number, dz: number,
): Interval {
  if (outline.kind === 'disc') return clipCircle(outline.x, outline.z, outline.r + reach, px, pz, dx, dz)
  // The grown outline is the shape, a band along every edge and a circle round every corner. It is
  // convex, so the line runs through it in one piece: from the first of them to the last
  let t0 = Infinity, t1 = -Infinity
  const add = (part: Interval) => {
    if (!part) return
    if (part[0] < t0) t0 = part[0]
    if (part[1] > t1) t1 = part[1]
  }
  add(clipLine(outline, px, pz, dx, dz))
  const corners = cornersOf(outline), n = corners.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const a = corners[j]!, b = corners[i]!
    add(clipCircle(b[0], b[1], reach, px, pz, dx, dz))
    const ex = b[0] - a[0], ez = b[1] - a[1], length = Math.hypot(ex, ez)
    if (length < 1e-12) continue
    const ox = (ez / length) * reach, oz = (-ex / length) * reach
    const points: Vec2[] = [a, [a[0] + ox, a[1] + oz], [b[0] + ox, b[1] + oz], b]
    add(clipLine({ kind: 'polygon', points }, px, pz, dx, dz))
  }
  return t0 <= t1 ? [t0, t1] : null
}

const pointToSegment = (x: number, z: number, ax: number, az: number, bx: number, bz: number): number => {
  const ex = bx - ax, ez = bz - az, l2 = ex * ex + ez * ez
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * ex + (z - az) * ez) / l2)) : 0
  const dx = x - ax - t * ex, dz = z - az - t * ez
  return Math.sqrt(dx * dx + dz * dz)
}

/** Distance from a segment to an outline, 0 if they meet. */
export function segmentDistance(outline: Outline, ax: number, az: number, bx: number, bz: number): number {
  if (outline.kind === 'disc') return Math.max(0, pointToSegment(outline.x, outline.z, ax, az, bx, bz) - outline.r)
  const length = Math.hypot(bx - ax, bz - az)
  if (length < 1e-12) return Math.max(0, distanceTo(outline, ax, az))
  const inside = clipLine(outline, ax, az, (bx - ax) / length, (bz - az) / length)
  if (inside && inside[1] >= 0 && inside[0] <= length) return 0
  let best = Math.min(distanceTo(outline, ax, az), distanceTo(outline, bx, bz))
  for (const [x, z] of cornersOf(outline)) best = Math.min(best, pointToSegment(x, z, ax, az, bx, bz))
  return Math.max(0, best)
}

/** Whether a segment comes nearer to an outline than `reach`. */
export function comesNear(
  outline: Outline, reach: number, ax: number, az: number, bx: number, bz: number,
): boolean {
  if (outline.kind === 'rect') {
    // Most moves run along a wall: both ends beyond the same side settles it
    const { x, z, ux, uz } = outline, hu = outline.hu + reach, hv = outline.hv + reach
    const ua = (ax - x) * ux + (az - z) * uz, ub = (bx - x) * ux + (bz - z) * uz
    if ((ua >= hu && ub >= hu) || (ua <= -hu && ub <= -hu)) return false
    const va = (az - z) * ux - (ax - x) * uz, vb = (bz - z) * ux - (bx - x) * uz
    if ((va >= hv && vb >= hv) || (va <= -hv && vb <= -hv)) return false
  }
  return segmentDistance(outline, ax, az, bx, bz) < reach
}

/** Distance between two outlines, 0 if they meet. */
export function gapBetween(a: Outline, b: Outline): number {
  if (a.kind === 'disc') return Math.max(0, distanceTo(b, a.x, a.z) - a.r)
  if (b.kind === 'disc') return gapBetween(b, a)
  let best = Infinity
  const corners = cornersOf(a), n = corners.length
  for (let i = 0, j = n - 1; i < n; j = i++) {
    best = Math.min(best, segmentDistance(b, corners[j]![0], corners[j]![1], corners[i]![0], corners[i]![1]))
  }
  // No edge of `a` meets `b`, yet `b` may lie inside `a`
  return best > 0 && distanceTo(a, cornersOf(b)[0]![0], cornersOf(b)[0]![1]) <= 0 ? 0 : best
}

/** The convex hull of points, in this file's order round; fewer than three points if they span no area. */
export function hullOf(points: readonly Vec2[]): Vec2[] {
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const half = (list: readonly Vec2[]): Vec2[] => {
    const chain: Vec2[] = []
    for (const p of list) {
      while (chain.length >= 2) {
        const a = chain[chain.length - 2]!, b = chain[chain.length - 1]!
        if ((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) > 1e-12) break
        chain.pop()
      }
      chain.push(p)
    }
    chain.pop()
    return chain
  }
  return [...half(sorted), ...half(sorted.reverse())]
}

/** The length of a polygon's border. */
export const lengthRound = (points: readonly Vec2[]): number => points.reduce((sum, [x, z], i) => {
  const [ax, az] = points[(i + points.length - 1) % points.length]!
  return sum + Math.hypot(x - ax, z - az)
}, 0)

/** Area of a polygon: positive in this file's order round. */
export function areaOf(points: readonly Vec2[]): number {
  let twice = 0
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    twice += points[j]![0] * points[i]![1] - points[i]![0] * points[j]![1]
  }
  return twice / 2
}

/** The part of a polygon that lies in a convex one, both in this file's order round. */
export function clipPolygon(subject: readonly Vec2[], clip: readonly Vec2[]): Vec2[] {
  let part = [...subject]
  for (let i = 0, j = clip.length - 1; i < clip.length && part.length; j = i++) {
    const [ax, az] = clip[j]!, ex = clip[i]![0] - ax, ez = clip[i]![1] - az
    const off = (p: Vec2) => (p[0] - ax) * ez - (p[1] - az) * ex // positive outside
    const kept: Vec2[] = []
    for (let k = 0, l = part.length - 1; k < part.length; l = k++) {
      const from = part[l]!, to = part[k]!, a = off(from), b = off(to)
      if ((a > 0) !== (b > 0)) {
        const t = a / (a - b)
        kept.push([from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1])])
      }
      if (b <= 0) kept.push(to)
    }
    part = kept
  }
  return part
}

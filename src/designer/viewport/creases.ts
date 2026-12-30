// The lines where two bodies that stand in each other meet: the inner corner of two walls at an angle,
// a crate let into the floor. Neither body has an edge there, and the edges they have run on inside the
// other (./edges.ts leaves those parts out), so without these lines the drawing would be open at every
// corner that is not square.
//
// Only bodies with a vertical axis are looked at, by their outlines in the plan: where two outlines cross
// there is an upright line, and where one body rises through the top of another its outline is a line on
// that top. Outlines that touch, or go on in each other as a wall does in the post at its end, make none.
// Plain numbers: runs in Node.
import type { Vec3 } from '../../experiment/types.ts'
import type { Disc, Rect } from '../analysis/outline.ts'
import type { Body } from './bodies.ts'
import { FLUSH, HAIR, holds, ringOf, within } from './edges.ts'
import { without } from './intervals.ts'
import type { Interval } from './intervals.ts'
import { planOf } from './plans.ts'
import type { Footprint } from './plans.ts'
import { along } from './tools/vectors.ts'

export interface Crease {
  from: Vec3
  to: Vec3
}

/**
 * Outlines cross only if they do so at more than this sine, and farther than this from a corner, cm; from
 * the end of a wall in a round post by this share of its radius, as made posts are a little slim.
 */
const ACROSS = 0.1
const CORNER = 0.02
const SLIM = 0.07
/** A line shorter than this is not worth drawing, cm. */
const SHORT = 0.12

/** One side of a rectangle in the plan: where it begins, its unit direction and its length. */
interface Side { x: number, z: number, dx: number, dz: number, length: number }

function sidesOf({ x, z, ux, uz, hu, hv }: Rect): Side[] {
  const at = (u: number, v: number) => ({ x: x + u * ux - v * uz, z: z + u * uz + v * ux })
  return [
    { ...at(-hu, -hv), dx: ux, dz: uz, length: 2 * hu }, { ...at(hu, -hv), dx: -uz, dz: ux, length: 2 * hv },
    { ...at(hu, hv), dx: -ux, dz: -uz, length: 2 * hu }, { ...at(-hu, hv), dx: uz, dz: -ux, length: 2 * hv },
  ]
}

/** Where a side crosses a circle. */
function throughCircle(side: Side, { x, z, r }: Disc): Array<[number, number]> {
  const ox = side.x - x, oz = side.z - z
  const middle = -(ox * side.dx + oz * side.dz), root = middle ** 2 - (ox * ox + oz * oz - r ** 2)
  if (root < (ACROSS * r) ** 2) return []
  const corner = CORNER + SLIM * r
  return [middle - Math.sqrt(root), middle + Math.sqrt(root)]
    .filter(t => t > corner && t < side.length - corner)
    .map(t => [side.x + t * side.dx, side.z + t * side.dz])
}

function crossings(a: Footprint, b: Footprint): Array<[number, number]> {
  if (a.kind === 'disc' && b.kind === 'disc') {
    const dx = b.x - a.x, dz = b.z - a.z, away = Math.hypot(dx, dz)
    if (away > a.r + b.r - CORNER || away < Math.abs(a.r - b.r) + CORNER) return []
    const t = (a.r ** 2 - b.r ** 2 + away ** 2) / (2 * away), s = Math.sqrt(Math.max(0, a.r ** 2 - t * t))
    return [s, -s].map(k => [a.x + (t * dx - k * dz) / away, a.z + (t * dz + k * dx) / away])
  }
  if (a.kind === 'disc') return crossings(b, a)
  if (b.kind === 'disc') return sidesOf(a).flatMap(side => throughCircle(side, b))
  const found: Array<[number, number]> = []
  for (const p of sidesOf(a)) {
    for (const q of sidesOf(b)) {
      const sine = p.dx * q.dz - p.dz * q.dx
      if (Math.abs(sine) < ACROSS) continue
      const ox = q.x - p.x, oz = q.z - p.z
      const s = (ox * q.dz - oz * q.dx) / sine, t = (ox * p.dz - oz * p.dx) / sine
      if (s < CORNER || s > p.length - CORNER || t < CORNER || t > q.length - CORNER) continue
      found.push([p.x + s * p.dx, p.z + s * p.dz])
    }
  }
  return found
}

/** The creases of two bodies. `thirds`: what else is there; a crease inside of one of these is not seen. */
export function creasesOf(a: Body, b: Body, thirds: readonly Body[]): Crease[] {
  const [p, q] = [planOf(a), planOf(b)]
  if (!p || !q || a.kind === 'plane' || b.kind === 'plane') return []
  const lines: Crease[] = []
  /** The parts of a line that no other body covers, `above` it for one on a top. */
  const add = (from: Vec3, way: Vec3, span: Interval, above = 0) => {
    const place: Vec3 = [from[0], from[1] + above, from[2]]
    const covered = thirds.map(body => within(body, place, way)).filter(span => span !== null)
    for (const [t0, t1] of without(span, covered)) {
      if (t1 - t0 > SHORT) lines.push({ from: along(from, way, t0), to: along(from, way, t1) })
    }
  }
  const low = Math.max(a.bounds.min[1], b.bounds.min[1]), high = Math.min(a.bounds.max[1], b.bounds.max[1])
  if (high - low > SHORT) for (const [x, z] of crossings(p, q)) add([x, low, z], [0, 1, 0], [0, high - low])

  for (const [lower, upper, plan] of [[a, b, q], [b, a, p]] as const) {
    const top = lower.bounds.max[1]
    if (upper.bounds.min[1] > top - HAIR || upper.bounds.max[1] < top + FLUSH) continue
    // Under the top the line is inside the lower body or not; what stands there covers it over the top
    const [under, over] = [top - 2 * HAIR, top + 2 * HAIR]
    if (plan.kind === 'rect') {
      for (const { x, z, dx, dz, length } of sidesOf(plan)) {
        const span = within(lower, [x, under, z], [dx, 0, dz])
        if (span) add([x, top, z], [dx, 0, dz], [Math.max(0, span[0]), Math.min(length, span[1])], 2 * HAIR)
      }
      continue
    }
    const { x, z, r } = plan, n = ringOf(r)
    for (let i = 0; i < n; i++) {
      const at = (k: number, y: number): Vec3 => {
        const turn = (2 * Math.PI * k) / n
        return [x + r * Math.cos(turn), y, z + r * Math.sin(turn)]
      }
      if (!holds(lower, at(i + 0.5, under)) || thirds.some(body => holds(body, at(i + 0.5, over)))) continue
      lines.push({ from: at(i, top), to: at(i + 1, top) })
    }
  }
  return lines
}

// The flat tone on the floors where the sun, standing at the back on the left, does not reach them. It
// says what stands on a floor and how high, without a gradient and without darkening the walls. The
// shadow of a convex shape on a level floor is the hull of its foot and of its top shifted along the
// light; each is cut to the floor it falls on. Where several meet, the drawing darkens a place once
// (./studio.ts). Plain numbers: runs in Node.
import type { Vec2, Vec3 } from '../../experiment/types.ts'
import { areaOf, clipPolygon, cornersOf, hullOf } from '../analysis/outline.ts'
import type { Body } from './bodies.ts'
import { outlinePoints } from './bodies.ts'
import { planOf } from './plans.ts'

/** Way of the shadow in x and z per cm of height. */
const SUN: Vec2 = [0.42, 0.42]
/** Corners that a round floor is taken with, and the shadow of a ball. */
const ROUND = 48

export interface Shade {
  /** Corners [x, z] of a convex polygon, and the height of the floor it lies on. */
  points: Vec2[]
  height: number
}

/** The shadow of a ball: a circle drawn out along the light. */
function ellipse({ center: [x, y, z], half: [r] }: Body, height: number): Vec2[] {
  const [sx, sz] = SUN, run = Math.hypot(sx, sz), [ux, uz] = [sx / run, sz / run], long = r * Math.hypot(1, run)
  const [cx, cz] = [x + (y - height) * sx, z + (y - height) * sz]
  return Array.from({ length: ROUND }, (_, i): Vec2 => {
    const a = (2 * Math.PI * i) / ROUND, [p, q] = [long * Math.cos(a), r * Math.sin(a)]
    return [cx + p * ux - q * uz, cz + p * uz + q * ux]
  })
}

/** The shadow of a body on one floor; null if none falls there. */
export function shadeOn(floor: Body, caster: Body): Shade | null {
  const height = floor.bounds.max[1], { min, max } = caster.bounds
  const rise = max[1] - height
  if (rise < 0.25) return null
  const [sx, sz] = SUN, f = floor.bounds
  const from = Math.max(0, min[1] - height)
  if (min[0] + from * sx > f.max[0] || max[0] + rise * sx < f.min[0]) return null
  if (min[2] + from * sz > f.max[2] || max[2] + rise * sz < f.min[2]) return null
  // What is below the floor casts nothing on it: an upright shape is cut there, another taken whole
  const cast = ([x, y, z]: Vec3): Vec2 => {
    const up = caster.upright ? Math.max(0, y - height) : y - height
    return [x + up * sx, z + up * sz]
  }
  const whole = caster.kind === 'sphere' ? ellipse(caster, height) : hullOf(outlinePoints(caster).map(cast))
  const shadow = clipPolygon(whole, cornersOf(planOf(floor)!, ROUND))
  return shadow.length > 2 && Math.abs(areaOf(shadow)) > 1e-3 ? { points: shadow, height } : null
}

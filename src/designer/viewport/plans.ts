// What upright shapes cover on the floor plan, and which of them are floors: seen from above, and stood on. How
// a scene is put together (./layout.ts), where the animal can get to (./reach.ts), where outlines cross
// (./creases.ts) and what covers a wall (./tools/walls.ts) are questions about the plan. Plain numbers: runs in
// Node.
import { boundsMeet, distanceTo, gapBetween, thicknessOf } from '../analysis/outline.ts'
import type { Bounds, Disc, Rect } from '../analysis/outline.ts'
import type { Vec2 } from '../../experiment/types.ts'
import type { Body } from './bodies.ts'

/** Shapes nearer to each other than this touch, cm. */
export const TOUCH = 0.35
/** Something is a step if one can stand on it: this wide, and this much higher than the next one, cm. */
const TREAD = 1.5
const RISE = 0.31

/** What an upright body, or a level panel, covers in the plan. */
export type Footprint = Rect | Disc

/** Which own axis of a body points up or down, or -1 if none does. */
function upAxis({ matrix: m, kind }: Body): number {
  if (kind === 'sphere') return -1
  for (const i of kind === 'cylinder' ? [1] : [1, 2, 0]) if (Math.abs(m[3 + i]!) >= 1 - 1e-9) return i
  return -1
}

export function planOf(body: Body): Footprint | null {
  const up = upAxis(body)
  if (up < 0) return null
  const [x, , z] = body.center, { matrix: m, half } = body
  if (body.kind === 'cylinder') return { kind: 'disc', x, z, r: half[0] }
  const [i, j] = up === 1 ? [0, 2] : up === 2 ? [0, 1] : [1, 2]
  return { kind: 'rect', x, z, ux: m[i]!, uz: m[6 + i]!, hu: half[i]!, hv: half[j]! }
}

/** A rectangle by its longer side: the way that runs, the way across it, and its size along both. */
export interface Lengthwise { along: Vec2, normal: Vec2, length: number, thickness: number }

export function lengthwise({ ux, uz, hu, hv }: Rect): Lengthwise {
  const u: Vec2 = [ux, uz], v: Vec2 = [-uz, ux]
  return hu >= hv
    ? { along: u, normal: v, length: 2 * hu, thickness: 2 * hv }
    : { along: v, normal: u, length: 2 * hv, thickness: 2 * hu }
}

/** Whether two shapes of the plan lie on each other by more than this; two that only touch do not. */
export function doOverlap(a: Footprint, b: Footprint, by = 0.01): boolean {
  if (b.kind === 'disc') return distanceTo(a, b.x, b.z) < b.r - by
  if (a.kind === 'disc') return doOverlap(b, a, by)
  // Along none of their sides is there a gap
  const [x, z] = [b.x - a.x, b.z - a.z]
  return [[a.ux, a.uz], [-a.uz, a.ux], [b.ux, b.uz], [-b.uz, b.ux]].every(([dx, dz]) => {
    const reach = ({ ux, uz, hu, hv }: Rect) =>
      hu * Math.abs(ux * dx! + uz * dz!) + hv * Math.abs(ux * dz! - uz * dx!)
    return Math.abs(x * dx! + z * dz!) < reach(a) + reach(b) - by
  })
}

/** An upright shape with its plan, its bounds there, and its heights. */
export interface Piece extends Bounds {
  body: Body
  plan: Footprint
  low: number
  high: number
}

/** Whether two pieces touch in the plan. */
export const doTouch = (a: Piece, b: Piece): boolean =>
  boundsMeet(a, b, TOUCH) && gapBetween(a.plan, b.plan) <= TOUCH

/** A shape one sees from above rather than from the side: flat, and wide enough to stand on. */
const isSlab = ({ plan, low, high }: Piece) => {
  const width = thicknessOf(plan)
  return width >= 1.5 && high - low <= 0.3 * width
}

/** The upright shapes of a scene as pieces: all of them, those one stands on, and those that stand up. */
export function piecesOf(bodies: readonly Body[]): { all: Piece[], floors: Piece[], upright: Piece[] } {
  const all: Piece[] = [], floors: Piece[] = [], upright: Piece[] = []
  for (const body of bodies) {
    const plan = planOf(body)
    if (!plan) continue
    const { min, max } = body.bounds
    const piece: Piece = {
      body, plan, low: min[1], high: max[1], x0: min[0], x1: max[0], z0: min[2], z1: max[2],
    }
    all.push(piece)
    if (isSlab(piece)) floors.push(piece)
    else if (body.kind !== 'plane') upright.push(piece)
  }
  // The steps of a stair are floors too, however high the block is that each of them is made of
  let steps = upright.filter(p => thicknessOf(p.plan) >= TREAD)
  for (let head = 0; steps.length && head < floors.length; head++) {
    const from = floors[head]!
    steps = steps.filter((step) => {
      if (Math.abs(step.high - from.high) > RISE || !doTouch(step, from)) return true
      floors.push(step)
      return false
    })
  }
  const isFloor = new Set(floors)
  return { all, floors, upright: upright.filter(piece => !isFloor.has(piece)) }
}

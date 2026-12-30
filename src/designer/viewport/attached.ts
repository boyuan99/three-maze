// What goes with walls in the cut-away: posts in the corners between them, panels that hang on them, and
// what stands on top of them. If it stayed where its wall is cut, it would hang in the air.
// A part of ./layout.ts. Plain numbers: runs in Node.
import { boundsMeet, distanceTo, gapBetween, thicknessOf } from '../analysis/outline.ts'
import type { Id } from '../../experiment/types.ts'
import type { Body } from './bodies.ts'
import type { Part, Wall } from './layout.ts'
import { doOverlap, doTouch, lengthwise, TOUCH } from './plans.ts'
import type { Piece } from './plans.ts'

/** What hangs this high over a floor is not in the way there, cm. */
export const OVERHEAD = 3

/** A piece that is a wall. */
export interface Standing { piece: Piece, wall: Wall }

/**
 * Whether a piece is a second layer of a wall, as the short pieces behind the face of a tight bend are
 * (src/designer/generators/bends.ts): face to face with it, as high, and not longer.
 */
function isLayer({ plan, low, high }: Piece, { plan: wall, ...of }: Piece): boolean {
  if (plan.kind === 'disc' || wall.kind === 'disc') return false
  const { along: [x, z], length } = lengthwise(wall), turned = Math.abs(plan.ux * x + plan.uz * z)
  const own = turned > 0.999 ? 2 * plan.hu : turned < 0.04 ? 2 * plan.hv : Infinity
  return own <= length && Math.abs(of.high - high) < 0.05 && Math.abs(of.low - low) < 0.05
    && gapBetween(wall, plan) <= 0.02
}

/** Whether a panel lies along a wall, and does not only touch it with its edge, in a corner. */
function liesAlong({ plan }: Piece, { plan: wall }: Piece): boolean {
  if (plan.kind === 'disc' || wall.kind === 'disc') return false
  const { along: [x, z] } = lengthwise(wall)
  return Math.abs(plan.ux * x + plan.uz * z) > 0.9
}

/** What something is that is neither floor nor wall: a post in a corner, something on a wall, or a thing. */
function joined(piece: Piece, walls: readonly Standing[]): Part {
  const { body, plan, low, high } = piece
  const touching = walls.filter(w => low < w.piece.high && high > w.piece.low && doTouch(w.piece, piece))
  if (!touching.length) return { kind: 'thing' }
  if (body.kind === 'plane') {
    const hung = touching.filter(w => liesAlong(piece, w.piece))
    if (hung.length) return { kind: 'mounted', walls: hung.map(w => w.wall.id) }
  }
  const layered = touching.filter(w => isLayer(piece, w.piece))
  if (layered.length) return { kind: 'post', walls: layered.map(w => w.wall.id) }
  const names = touching.map(w => w.wall.id)
  // A lintel from one wall to the next
  if (names.length > 1 && low >= OVERHEAD + Math.max(...touching.map(w => w.wall.floor))) {
    return { kind: 'mounted', walls: names, over: 'gap' }
  }
  const isThin = plan.kind === 'rect' && thicknessOf(plan) <= 1.5
  if (isThin && (body.kind === 'plane' || touching.some(w => low > w.wall.floor + 0.05))) {
    return { kind: 'mounted', walls: names }
  }
  const thick = Math.max(...touching.map(w => thicknessOf(w.piece.plan)))
  const half = plan.kind === 'disc' ? plan.r : Math.max(plan.hu, plan.hv)
  const post = half <= 2 * thick && high >= 0.8 * Math.max(...touching.map(w => w.piece.high))
  return post ? { kind: 'post', walls: names } : { kind: 'thing' }
}

/** Whether something stands with all of its length on others: a raster of points under it says so. */
function standsWhole({ plan }: Piece, on: readonly Piece[]): boolean {
  const { x, z, ux, uz, hu, hv } = plan.kind === 'rect' ? plan : { ...plan, ux: 1, uz: 0, hu: plan.r, hv: 0 }
  return [-0.95, -0.6, -0.3, 0, 0.3, 0.6, 0.95].every(i => [-0.8, 0, 0.8].every((j) => {
    const [u, v] = [i * hu, j * hv]
    return on.some(under => distanceTo(under.plan, x + u * ux - v * uz, z + u * uz + v * ux) <= TOUCH)
  }))
}

/** A slab on top of a wall no wider than this many times the wall is the cap of it and no floor. */
const CAP = 2.5

/**
 * What stands on walls and on nothing else goes with them, or it would hang in the air over a wall that is
 * cut: a lintel, the ball on a gatepost, the upper part of a wall.
 */
function carried(piece: Piece, pieces: readonly Piece[], parts: ReadonlyMap<Id, Part>): Part | null {
  const walls = new Set<Id>(), on: Piece[] = []
  let thick = 0
  for (const under of pieces) {
    if (under === piece || Math.abs(piece.low - under.high) > 0.12 || !boundsMeet(under, piece)) continue
    if (!doOverlap(under.plan, piece.plan)) continue
    const part = parts.get(under.body.id)!
    if (part.kind === 'floor' || part.kind === 'thing') return null
    for (const id of part.kind === 'wall' ? [under.body.id] : part.walls) walls.add(id)
    thick = Math.max(thick, thicknessOf(under.plan))
    on.push(under)
  }
  if (!walls.size) return null
  const { id, kind } = piece.body
  if (parts.get(id)!.kind !== 'thing' && thicknessOf(piece.plan) > CAP * thick) return null
  // A ball is seen as what it is wherever it lies
  const over = kind === 'sphere' ? {} : { over: standsWhole(piece, on) ? 'wall' as const : 'gap' as const }
  return { kind: 'mounted', walls: [...walls], ...over }
}

/** Where a ball rests, as a piece: a small disc under its middle. */
function ballPiece(body: Body): Piece {
  const { bounds: { min, max }, center: [x, , z], half: [r] } = body
  return {
    body, plan: { kind: 'disc', x, z, r: 0.2 * r }, low: min[1], high: max[1], x0: min[0], x1: max[0],
    z0: min[2], z1: max[2],
  }
}

/** Tells what goes with walls, from the lowest thing up: one may stand on another that goes with a wall. */
export function setJoined(
  parts: Map<Id, Part>, bodies: readonly Body[], all: readonly Piece[], walls: readonly Standing[],
  wanted: (id: Id) => boolean,
): void {
  const balls = bodies.filter(body => body.kind === 'sphere').map(ballPiece)
  for (const piece of [...all, ...balls].sort((a, b) => a.low - b.low)) {
    const { id, kind } = piece.body, before = parts.get(id)!.kind
    if (!wanted(id) || (before !== 'thing' && before !== 'floor')) continue
    const part = carried(piece, all, parts)
      ?? (before === 'thing' && kind !== 'sphere' ? joined(piece, walls) : null)
    if (part) parts.set(id, part)
  }
}

// Where one piece of wall goes on in the next one at a small angle, as in a round arena that is made of
// thirty-six flat pieces. A person sees one curve, so the drawing has no edge there but a faint seam
// (./edges.ts), and the little posts that fill the gaps behind such joints are not outlined at all.
// Plain numbers: runs in Node.
import type { Vec3 } from '../../experiment/types.ts'
import type { Body } from './bodies.ts'
import { axisOf } from './bodies.ts'
import { along, dot, scale } from './tools/vectors.ts'

/** The end of a piece: its own axis and which side of it, and the piece that goes on there. */
export interface Joint {
  axis: 0 | 2
  side: -1 | 1
  other: Body
  /** The middle of the end. */
  at: Vec3
}

/** Cosine of the largest angle that still reads as one curve: a ring of 16 pieces has 22.5 degrees. */
const BEND = Math.cos((24 * Math.PI) / 180)
/** How far apart the ends may be, as a share of how wide they are. */
const GAP = 0.3

const isUpright = (b: Body) => b.kind === 'box' && Math.abs(b.matrix[4]) > 1 - 1e-6

/** The four upright sides of a piece, each of which may be an end: its middle, the way it faces and its width. */
const endsOf = (b: Body) => ([0, 2] as const).flatMap(axis => ([-1, 1] as const).map((side) => {
  const out = scale(axisOf(b, axis), side)
  return { axis, side, out, at: along(b.center, out, b.half[axis]), wide: 2 * b.half[axis === 0 ? 2 : 0] }
}))
/** How far apart two places are in the plan. */
const apart = (a: Readonly<Vec3>, b: Readonly<Vec3>) => Math.hypot(a[0] - b[0], a[2] - b[2])

/** The ends of a body at which another one goes on. */
export function jointsOf(body: Body, neighbours: readonly Body[]): Joint[] {
  if (!isUpright(body)) return []
  const joints: Joint[] = [], ends = endsOf(body)
  for (const other of neighbours) {
    // Two that stand straight behind each other are flush, which ./edges.ts sees by their faces
    if (!isUpright(other) || Math.abs(body.bounds.max[1] - other.bounds.max[1]) > 0.12) continue
    const theirs = endsOf(other)
    for (const { axis, side, out, at, wide } of ends) {
      for (const end of theirs) {
        const isWide = Math.max(wide, end.wide) > 1.5 * Math.min(wide, end.wide)
        if (isWide || dot(out, end.out) > -BEND || apart(at, end.at) > GAP * wide) continue
        joints.push({ axis, side, other, at })
      }
    }
  }
  return joints
}

/** Whether two pieces go on in each other. */
export const goesOn = (a: Body, b: Body): boolean => jointsOf(a, [b]).length > 0

/** Whether a round post only fills the gap at such a joint. */
export function isFiller({ kind, upright, center, half: [r] }: Body, neighbours: readonly Body[]): boolean {
  if (kind !== 'cylinder' || !upright) return false
  const isNear = (at: Readonly<Vec3>, more = 0) => apart(at, center) <= 1.5 * r + more
  // Both pieces end at the post. Of all the others there may be hundreds, as in a track with bends
  const ending = neighbours.filter(b => endsOf(b).some(({ at, wide }) => isNear(at, 1.5 * GAP * wide)))
  return ending.some(wall => jointsOf(wall, ending.filter(b => b !== wall)).some(({ at }) => isNear(at)))
}

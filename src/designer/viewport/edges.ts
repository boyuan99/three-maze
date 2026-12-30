// The lines of the studio look. Every shape has its edges; where the surface goes on in a neighbour
// (two pieces of floor side by side, the pieces of a long wall, a wall flush with the slab under it)
// the edge is no edge but a seam, and is drawn faintly. Worked out along each edge, not for it as a
// whole: a floor is a seam where the next one touches it and an outline beyond.
//
// The edge between two faces of a body lies at the end of each. The surface goes on in the first one if
// a neighbour has a face in the same plane that covers the points just past the edge, and likewise in
// the second. Where the face of a wall goes over into the round side of the post at its end there is no
// edge at all, and none is drawn where it runs inside another body; the lines where two bodies that stand
// in each other meet are in ./creases.ts. Plain numbers: runs in Node.
import type { Vec3 } from '../../experiment/types.ts'
import type { Axis, Body } from './bodies.ts'
import { axisOf, FORM, ownPlace, ownWay, pointOf } from './bodies.ts'
import { clip } from './intervals.ts'
import type { Interval } from './intervals.ts'
import { jointsOf } from './joints.ts'
import { along, dot, scale, subtract } from './tools/vectors.ts'

export interface Edge {
  from: Vec3
  to: Vec3
  seam: boolean
}

/** Faces no farther apart than this are one surface to the eye, cm: made posts stand 0.1 lower than walls. */
export const FLUSH = 0.12
/** What is this deep inside a body is not on its surface, cm. */
export const HAIR = 0.01
/** How far past an edge the neighbour is asked for, cm. */
const PAST = 0.03
/** Cosine from which two directions are the same. */
const SAME = 1 - 1e-6
/** A bit of an edge shorter than this that is left between two neighbours is only rounding, cm. */
const BIT = 0.12

/** The edges of a box and of a panel by the axes they lie between and the one they run along. */
const BOX = [[0, 1, 2], [1, 2, 0], [2, 0, 1]] as const
const FRAME = [[2, 0, 1], [2, 1, 0]] as const

/** The own axis of a body whose face looks along a normal and lies in the plane through a point, or null. */
function faceIn(b: Body, normal: Readonly<Vec3>, point: Readonly<Vec3>): Axis | null {
  const offset = dot(subtract(point, b.center), normal)
  // Of a panel the two sides count, but not its rim
  for (const i of b.kind === 'plane' ? [2] as const : FORM[b.kind].flat) {
    if (Math.abs(dot(axisOf(b, i), normal)) >= SAME && Math.abs(offset - b.half[i]) <= FLUSH) return i
  }
  return null
}

/**
 * Whether a point is in a body that is larger by `more` on every side. Along the axis `over` the body counts as
 * endless: so one asks what lies over a face.
 */
function isIn(b: Body, point: Readonly<Vec3>, more: number, over?: Axis): boolean {
  const at = ownPlace(b, point), { round, flat } = FORM[b.kind]
  return (!round.length || Math.hypot(...round.map(k => at[k])) < b.half[0] + more)
    && flat.every(k => k === over || Math.abs(at[k]) < b.half[k] + more)
}

/** The part of a line (a point and a unit direction) that is in there; null if none is. */
function spanIn(
  b: Body, point: Readonly<Vec3>, direction: Readonly<Vec3>, more: number, over?: Axis,
): Interval | null {
  const at = ownPlace(b, point), way = ownWay(b, direction), { round, flat } = FORM[b.kind]
  let span: Interval | null = [-Infinity, Infinity]
  if (round.length) {
    const r = b.half[0] + more
    let a = 0, half = 0, c = -r * r
    for (const k of round) {
      a += way[k] ** 2
      half += at[k] * way[k]
      c += at[k] ** 2
    }
    const isAlong = a < 1e-12, root = half * half - a * c
    if (r <= 0 || (isAlong ? c >= 0 : root <= 0)) return null
    if (!isAlong) span = [(-half - Math.sqrt(root)) / a, (-half + Math.sqrt(root)) / a]
  }
  for (const k of flat) {
    if (span && k !== over) span = clip(span, at[k], way[k], -b.half[k] - more, b.half[k] + more)
  }
  return span
}

/** Whether a point is inside a body, deeper than a hair. */
export const holds = (b: Body, point: Readonly<Vec3>): boolean => b.kind !== 'plane' && isIn(b, point, -HAIR)
/** The part of a line that is inside a body, deeper than a hair. */
export const within = (b: Body, point: Readonly<Vec3>, direction: Readonly<Vec3>): Interval | null =>
  b.kind === 'plane' ? null : spanIn(b, point, direction, -HAIR)

/**
 * How far along an edge the surface of one of its two faces (unit normals) goes on in the side of a
 * round post without a bend; null if it does not. Made posts are a little slimmer than would be exact.
 */
function roundsOff(
  post: Body, point: Readonly<Vec3>, direction: Readonly<Vec3>, normals: ReadonlyArray<Readonly<Vec3>>,
): Interval | null {
  if (post.kind !== 'cylinder') return null
  const up = axisOf(post, 1), way = dot(direction, up)
  if (Math.abs(way) < SAME) return null
  const from = subtract(point, post.center), height = dot(from, up), r = post.half[0]
  const out = along(from, up, -height), away = Math.hypot(...out)
  if (Math.abs(away - r) > 0.06 * r + HAIR || !normals.some(n => dot(out, n) > 0.998 * away)) return null
  const reach = post.half[1] + FLUSH, [p, q] = [(-reach - height) * way, (reach - height) * way]
  return [Math.min(p, q), Math.max(p, q)]
}

/** Whether a face of a body ends within the reach of `PAST` of a point, going back against a direction. */
function endsAt(b: Body, face: Axis, point: Readonly<Vec3>, out: Readonly<Vec3>): boolean {
  if (b.kind === 'cylinder') return false
  const span = spanIn(b, along(point, out, PAST), scale(out, -1), 0, face)
  return !!span && span[1] > 0 && span[1] <= 3 * PAST
}

export const boundsTouch = (a: Body, b: Body, gap = FLUSH): boolean => {
  const { min: p, max: q } = a.bounds, { min: r, max: s } = b.bounds
  return p[0] <= s[0] + gap && r[0] <= q[0] + gap && p[1] <= s[1] + gap && r[1] <= q[1] + gap
    && p[2] <= s[2] + gap && r[2] <= q[2] + gap
}

/** Whether the bounds of a body come near a line from one point to another: of a floor most walls do not. */
function comesNear({ bounds: { min, max } }: Body, a: Readonly<Vec3>, b: Readonly<Vec3>): boolean {
  for (let i = 0; i < 3; i++) {
    if (min[i]! > Math.max(a[i]!, b[i]!) + 2 * FLUSH || max[i]! < Math.min(a[i]!, b[i]!) - 2 * FLUSH) return false
  }
  return true
}

/** Segments of a circle on the drawing: enough for its size. */
export const ringOf = (radius: number) => Math.max(32, Math.min(96, 8 * Math.round(Math.sqrt(radius) * 4)))

/** Splits an edge into the part that is a seam and the rest. */
function split(edges: Edge[], a: Vec3, b: Vec3, seams: Interval[], skips: Interval[]): void {
  const way = subtract(b, a), length = Math.hypot(...way)
  if (length < 1e-6) return
  const cuts = [0, length]
  for (const t of [...seams, ...skips].flat()) if (t > 1e-3 && t < length - 1e-3) cuts.push(t)
  cuts.sort((p, q) => p - q)
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [t0, t1] = [cuts[i]!, cuts[i + 1]!], middle = (t0 + t1) / 2
    if (t1 - t0 < (cuts.length > 2 ? Math.min(BIT, length / 4) : 1e-4)) continue
    const isAt = ([p, q]: Interval) => p < middle && middle < q
    if (skips.some(isAt)) continue
    edges.push({ from: along(a, way, t0 / length), to: along(a, way, t1 / length), seam: seams.some(isAt) })
  }
}

/** The rims of a cylinder, but for what of them is inside a neighbour. */
function rimsOf(body: Body, neighbours: readonly Body[]): Edge[] {
  const edges: Edge[] = [], [r, h] = body.half, n = ringOf(r)
  for (const sign of [-1, 1]) {
    const at = (k: number, away: number) => {
      const turn = (2 * Math.PI * k) / n
      return pointOf(body, away * Math.cos(turn), sign * h, away * Math.sin(turn))
    }
    const normal = scale(axisOf(body, 1), sign)
    const flush = neighbours.flatMap((b) => {
      const face = faceIn(b, normal, at(0, 0))
      return face === null ? [] : [{ b, face }]
    })
    for (let k = 0; k < n; k++) {
      if (neighbours.some(b => holds(b, at(k + 0.5, r)))) continue
      const past = at(k + 0.5, r + PAST), seam = flush.some(({ b, face }) => isIn(b, past, 0, face))
      edges.push({ from: at(k, r), to: at(k + 1, r), seam })
    }
  }
  return edges
}

/**
 * The edges of a body among the neighbours it touches. Two bodies that share a seam both have an edge
 * there: only the one that `first` puts first draws it. A seam on an upright face with a neighbour that
 * is `merged` is not drawn at all (a cut wall and the slab it stands on are one section), nor is one on
 * the underside, where nobody looks.
 */
export function edgesOf(
  body: Body, neighbours: readonly Body[], first: (other: Body) => boolean,
  merged: (other: Body) => boolean = () => false,
): Edge[] {
  const { half, kind } = body, edges: Edge[] = []
  if (kind === 'sphere') return edges
  if (kind === 'cylinder') return rimsOf(body, neighbours)
  const joints = jointsOf(body, neighbours)
  // Each edge runs along own axis k, between the faces across i and j. A panel has only its frame
  for (const [i, j, k] of kind === 'plane' ? FRAME : BOX) {
    for (const si of kind === 'plane' ? [1] : [-1, 1]) {
      for (const sj of [-1, 1]) {
        const end = (sign: number): Vec3 => {
          const local: Vec3 = [0, 0, 0]
          local[i] = si * half[i]
          local[j] = sj * half[j]
          local[k] = sign * half[k]
          return pointOf(body, ...local)
        }
        const a = end(-1), b = end(1), direction = axisOf(body, k)
        const seams: Interval[] = [], skips: Interval[] = []
        for (const { axis, side, other } of joints) {
          if (!((axis === i && side === si) || (axis === j && side === sj))) continue
          ;(first(other) ? seams : skips).push([0, 2 * half[k]])
        }
        const ni = scale(axisOf(body, i), si), nj = scale(axisOf(body, j), sj)
        for (const other of kind === 'plane' ? [] : neighbours) {
          if (!comesNear(other, a, b)) continue
          for (const gone of [within(other, a, direction), roundsOff(other, a, direction, [ni, nj])]) {
            if (gone) skips.push(gone)
          }
          for (const [normal, out] of [[ni, nj], [nj, ni]] as const) {
            const face = faceIn(other, normal, a)
            const span = face === null ? null : spanIn(other, along(a, out, PAST), direction, 0, face)
            if (face === null || !span) continue
            if ((Math.abs(normal[1]) < 0.01 && merged(other)) || normal[1] < -0.99) {
              skips.push(span)
              continue
            }
            seams.push(span)
            if (first(other)) continue
            const middle = (Math.max(0, span[0]) + Math.min(2 * half[k], span[1])) / 2
            if (endsAt(other, face, along(a, direction, middle), out)) skips.push(span)
          }
        }
        split(edges, a, b, seams, skips)
      }
    }
  }
  return edges
}

/** All edges of a body, whatever stands beside it. */
export const wholeEdges = (body: Body): Edge[] => edgesOf(body, [], () => true)

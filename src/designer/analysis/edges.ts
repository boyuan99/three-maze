// Open edges: where a floor the agent gets to ends with nothing beside it and no wall in front, so
// that the agent walks off (ADR-0001 R4). With `fall: "gravity"` it falls there; with `"none"` it
// stops. They are computed on the shapes, not on the raster: along each side of each floor, the
// stretches that another floor continues and those that solids keep the agent off are taken away, and
// what is left is open. Stretches of one line that touch are joined, so that a floor made of three
// boxes has one edge on either side.
import type { Vec2 } from '../../compiler/ir.ts'
import { SUB_STEP } from '../../motion/agent.ts'
import { boundsMeet, clipLineNear, clipPolygon, cornersOf } from './outline.ts'
import type { Interval, Outline } from './outline.ts'
import { outlineBetween } from './solids.ts'
import type { Surface } from './solids.ts'
import type { Space } from './space.ts'

export interface OpenEdge {
  /** The two ends of the stretch, cm, with the floor on the side opposite to `out`. */
  from: Vec2
  to: Vec2
  /** Unit vector off the floor. */
  out: Vec2
  /** Height of the floor at the edge. */
  height: number
  /** The floors it bounds and how much of it each has, cm; the one with the longest share first. */
  floors: Array<{ surface: Surface, length: number }>
  /** The floor below it that the agent would land on; null: there is none. */
  below: Surface | null
}

/** Sides of the polygon a round floor is taken as. */
const ROUND_FLOOR = 48
/** Stretches shorter than this, cm, are rounding or a corner the agent cannot use. */
const SHORTEST = 0.02
/** How far apart along an edge it is asked whether the agent gets there, cm. */
const SAMPLE = 1

export const lengthOf = ({ from, to }: OpenEdge): number => Math.hypot(to[0] - from[0], to[1] - from[1])

/**
 * Where an outline covers the strip beside a line: the part of the line p + t d, as an interval of t,
 * from which it is met between `near` and `far` in the direction n.
 */
function besideLine(outline: Outline, p: Vec2, d: Vec2, n: Vec2, near: number, far: number): Interval {
  // The outline in the line's own frame: t along it, s off it; cut to the strip
  const LONG = 1e6
  const corners = cornersOf(outline).map(([x, z]): Vec2 => {
    const dx = x - p[0], dz = z - p[1]
    return [dx * d[0] + dz * d[1], dx * n[0] + dz * n[1]]
  })
  // (d, n) is left-handed for an outward normal, so the corners go round the other way
  if (d[0] * n[1] - d[1] * n[0] < 0) corners.reverse()
  const part = clipPolygon(corners, [[-LONG, near], [LONG, near], [LONG, far], [-LONG, far]])
  if (part.length < 3) return null
  let t0 = Infinity, t1 = -Infinity
  for (const [t] of part) {
    t0 = Math.min(t0, t)
    t1 = Math.max(t1, t)
  }
  return t1 - t0 > 1e-9 ? [t0, t1] : null
}

/**
 * The open edges of the floors the agent gets to, longest first. A gap that it gets across at any
 * speed is no edge (./space.ts): one narrower than its body, which rests on both rims; without falls,
 * one that a sub-step passes over. With `everyGap` such gaps count too, for the search has to cross them.
 */
export function openEdges(space: Space, everyGap = false): OpenEdge[] {
  const { rig, body, surfaces, solids } = space
  const crossable = everyGap ? 0.01 : space.world.fall === 'gravity' ? 2 * body.reach : SUB_STEP
  const beyond = rig.reach + 0.01
  const edges: OpenEdge[] = []
  for (const surface of surfaces) {
    if (surface.round || !space.isReached(surface)) continue
    const h = surface.height
    const beside = surfaces.filter(s => s !== surface && boundsMeet(s.bounds, surface.bounds, 2 * rig.narrowest))
    const level = beside.filter(s => s.height >= h - rig.stepDown - 1e-3 && s.height <= h + rig.step + 1e-3)
    const lower = beside.filter(s => s.height < h - rig.stepDown - 1e-3)
    const walls = solids.filter(s => boundsMeet(s.bounds, surface.bounds, rig.reach))
      .flatMap(s => outlineBetween(s, h + body.low, h + body.high) ?? [])
    const corners = cornersOf(surface.outline, ROUND_FLOOR)
    for (const [i, a] of corners.entries()) {
      const b = corners[(i + 1) % corners.length]!, length = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (length < 1e-6) continue
      const d: Vec2 = [(b[0] - a[0]) / length, (b[1] - a[1]) / length], out: Vec2 = [d[1], -d[0]]
      const pointAt = (t: number): Vec2 => [a[0] + t * d[0], a[1] + t * d[1]]
      /** Whether the agent gets to the side there: another part of the floor may lie behind a wall. */
      const isReached = (t: number) => {
        const [x, z] = pointAt(t)
        return space.isReachedAt(x - 0.005 * out[0], z - 0.005 * out[1], surface)
      }
      const closed = [
        ...level.map(s => besideLine(s.outline, a, d, out, 1e-4, crossable)),
        ...walls.map(o => clipLineNear(o, rig.reach, a[0], a[1], d[0], d[1])),
      ]
      const under = lower.map(s => ({ surface: s, range: besideLine(s.outline, a, d, out, beyond, beyond + 0.02) }))
      const borders = [...closed, ...under.map(({ range }) => range)].flatMap(range => range ?? [])
      const cuts = [0, length, ...borders.filter(t => t > 0 && t < length)].sort((p, q) => p - q)
      for (let k = 0; k + 1 < cuts.length; k++) {
        const t0 = cuts[k]!, t1 = cuts[k + 1]!, middle = (t0 + t1) / 2
        const isOpen = (range: Interval) => !range || middle < range[0] || middle > range[1]
        if (t1 - t0 < 1e-6 || !closed.every(isOpen)) continue
        const below = under.filter(({ range }) => !isOpen(range))
          .reduce<Surface | null>((best, { surface: s }) => !best || s.height > best.height ? s : best, null)
        for (const [from, to] of partsWhere(isReached, t0, t1)) {
          const floors = [{ surface, length: to - from }]
          edges.push({ from: pointAt(from), to: pointAt(to), out, height: h, floors, below })
        }
      }
    }
  }
  return join(edges).filter(e => lengthOf(e) >= SHORTEST).sort((a, b) => lengthOf(b) - lengthOf(a))
}

/** The parts of a stretch in which something holds, as far as one finds out by asking every `SAMPLE`. */
function partsWhere(holds: (t: number) => boolean, t0: number, t1: number): Array<[number, number]> {
  const count = Math.max(1, Math.ceil((t1 - t0) / SAMPLE)), size = (t1 - t0) / count
  const parts: Array<[number, number]> = []
  let first = -1
  for (let s = 0; s <= count; s++) {
    const isIn = s < count && holds(t0 + (s + 0.5) * size)
    if (isIn && first < 0) first = s
    if (isIn || first < 0) continue
    parts.push([t0 + first * size, t0 + s * size])
    first = -1
  }
  return parts
}

/** What is left of an edge without the stretches from which a fall leads straight into one of the nets. */
export function withoutStretches(edge: OpenEdge, nets: readonly Outline[], reach: number): OpenEdge[] {
  const length = lengthOf(edge), [ox, oz] = edge.out, d: Vec2 = [-oz, ox]
  const covered = nets.map(net => besideLine(net, edge.from, d, edge.out, reach, reach + 0.1))
    .filter(range => range !== null)
  const left: OpenEdge[] = []
  let at = 0
  const pointAt = (t: number): Vec2 => [edge.from[0] + t * d[0], edge.from[1] + t * d[1]]
  for (const [t0, t1] of [...covered.sort((a, b) => a[0] - b[0]), [length, length] as [number, number]]) {
    if (t0 - at > SHORTEST) {
      const share = (Math.min(t0, length) - at) / length
      left.push({
        ...edge, from: pointAt(at), to: pointAt(Math.min(t0, length)),
        floors: edge.floors.map(({ surface, length: whole }) => ({ surface, length: share * whole })),
      })
    }
    at = Math.max(at, t1)
    if (at >= length) break
  }
  return left
}

/** Joins stretches of one line that touch, at one height and above one height. */
function join(edges: OpenEdge[]): OpenEdge[] {
  const lines = new Map<string, OpenEdge[]>()
  const round = (v: number) => Math.round(v * 1e4) + 0
  for (const edge of edges) {
    const { from, out: [ox, oz], height, below } = edge
    const key = [ox, oz, from[0] * ox + from[1] * oz, height, below ? below.height : NaN].map(round).join()
    const line = lines.get(key) ?? []
    line.push(edge)
    lines.set(key, line)
  }
  const joined: OpenEdge[] = []
  for (const line of lines.values()) {
    const d: Vec2 = [-line[0]!.out[1], line[0]!.out[0]]
    const at = (p: Vec2) => p[0] * d[0] + p[1] * d[1]
    line.sort((a, b) => at(a.from) - at(b.from))
    let last: OpenEdge | null = null
    for (const edge of line) {
      if (last && at(edge.from) <= at(last.to) + 1e-3) {
        if (at(edge.to) > at(last.to)) last.to = edge.to
        last.floors.push(...edge.floors)
      } else {
        last = { ...edge, floors: [...edge.floors] }
        joined.push(last)
      }
    }
  }
  for (const edge of joined) edge.floors = shares(edge.floors)
  return joined
}

/** The floors of several stretches, each once with its whole length, the longest first. */
export function shares(floors: OpenEdge['floors']): OpenEdge['floors'] {
  const total = new Map<Surface, number>()
  for (const { surface, length } of floors) total.set(surface, (total.get(surface) ?? 0) + length)
  return [...total].map(([surface, length]) => ({ surface, length }))
    .sort((a, b) => b.length - a.length || a.surface.index - b.surface.index)
}

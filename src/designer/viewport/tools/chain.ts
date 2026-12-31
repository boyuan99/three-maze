// The numbers behind the wall tool: a chain of corners on the floor, where the next one lands, and the
// walls between them.
//
// A corner lands, in this order: on the end of a wall or on the first corner, which closes the chain;
// along a step of the snap angle from the last corner, as far as the face of something or a line of the
// grid; without a last corner on faces and the grid. A new wall stands beside a floor, not half over
// its edge, also when one points exactly at that edge.
import type { Vec2 } from '../../../experiment/types.ts'
import type { PlanWall } from '../../core/corners.ts'
import { MIN_EXTENT } from '../../core/geometry.ts'
import type { Bounds } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { snapDirection, snapPoint, snapTo } from '../../core/snapping.ts'
import type { Guide, SnapLines, SnapSettings } from '../../core/snapping.ts'
import { nearestEnd, wallEnds } from './snaps.ts'
import type { Surroundings } from './snaps.ts'
import { planDistance } from './vectors.ts'

export interface Landing {
  at: Vec2
  /** On the end of a wall that is there, on the chain's first corner, or on neither. */
  on: 'end' | 'first' | null
  guides: Guide[]
}

/** What a corner meets, and the floors its wall is put beside. */
export interface Ground extends Pick<Surroundings, 'lines' | 'walls'> {
  floors: { bounds: readonly Bounds[], half: number }
}

/** Where a new floor begins this close behind the edge of one there is no edge, cm; nor where a wall stands. */
const SEAM = 0.05

/** Whether a wall stands on a place of the plan. */
function standsOn({ from: [x0, z0], to: [x1, z1], thickness }: PlanWall, x: number, z: number): boolean {
  const [dx, dz] = [x1 - x0, z1 - z0]
  const long = Math.hypot(dx, dz) || 1
  const along = ((x - x0) * dx + (z - z0) * dz) / long
  const off = ((x - x0) * dz - (z - z0) * dx) / long
  return along > -1e-6 && along < long + 1e-6 && Math.abs(off) < thickness / 2 + 1e-6
}

/**
 * A coordinate of a corner, moved out to where a wall stands beside a floor if it is at the edge of one:
 * within reach of it, or anywhere under the wall. As near as one can point, both are the same place.
 */
function besideFloor(
  axis: 0 | 2,
  value: number,
  across: number,
  { bounds: floors, half }: Ground['floors'],
  walls: readonly PlanWall[],
  reach: number,
): number {
  const other = axis === 0 ? 2 : 0
  const covers = ({ min, max }: Bounds, at: number, margin: number) =>
    at >= min[axis] - margin && at <= max[axis] + margin
    && across >= min[other] - margin && across <= max[other] + margin
  let best = value
  let least = reach
  for (const floor of floors) {
    for (const side of [-1, 1]) {
      const edge = side < 0 ? floor.min[axis] : floor.max[axis]
      const away = Math.max(0, side * (edge - value), side * (value - edge) - half)
      if (away >= least || !covers(floor, edge, half + reach)) continue
      const past = edge + side * SEAM
      if (floors.some(next => next !== floor && covers(next, past, 0))) continue
      // A wall that begins or ends at a wall meets its face: 15 long are 15 that are seen
      if (walls.some(wall => axis === 0 ? standsOn(wall, past, across) : standsOn(wall, across, past))) continue
      least = away
      best = tidy(edge + side * half)
    }
  }
  return best
}

/** The edges of floors, moved out by half a wall: a wall drawn there has its face flush with the edge. */
export function besideFloors(lines: SnapLines, floors: ReadonlySet<Bounds>, half: number): SnapLines {
  const shift = (list: SnapLines['x'], axis: 0 | 2) =>
    list.map(({ at, bounds }) => {
      if (!floors.has(bounds)) return { at, bounds }
      const by = at === bounds.min[axis] ? -half : at === bounds.max[axis] ? half : 0
      return { at: tidy(at + by), bounds }
    })
  return { x: shift(lines.x, 0), z: shift(lines.z, 2), y: lines.y }
}

/** Where a corner lands that is wanted at a point of the plan; `typed`: so far from the last one, cm. */
export function land(
  wanted: Readonly<Vec2>,
  corners: readonly Vec2[],
  ground: Ground,
  settings: SnapSettings,
  reach: number,
  typed: number | null,
): Landing {
  let landing = nextCorner(wanted, corners, ground, settings, reach)
  const last = corners.at(-1)
  if (last && typed !== null)
    landing = { at: atLength(last, landing.at, Math.abs(typed)), on: null, guides: [] }
  // It closes the chain where that began, whatever has brought it there
  const isFirst = corners.length > 2 && planDistance(landing.at, corners[0]!) < 1e-6
  return isFirst ? { ...landing, on: 'first' } : landing
}

function nextCorner(
  wanted: Readonly<Vec2>,
  corners: readonly Vec2[],
  { lines, walls, floors }: Ground,
  settings: SnapSettings,
  reach: number,
): Landing {
  const last = corners.at(-1)
  if (!settings.enabled) return { at: [tidy(wanted[0], 3), tidy(wanted[1], 3)], on: null, guides: [] }
  // The first corner attracts as soon as there are two pieces to close
  const first = corners.length > 2 ? nearestEnd(wanted, [corners[0]!], 1.5 * reach) : null
  if (first) return { at: first, on: null, guides: [] }
  const end = settings.objects ? nearestEnd(wanted, wallEnds(walls), reach) : null
  if (end && (!last || end[0] !== last[0] || end[1] !== last[1])) return { at: end, on: 'end', guides: [] }
  const beside = (axis: 0 | 2, [x, z]: Readonly<Vec2>): number => {
    const [value, across] = axis === 0 ? [x, z] : [z, x]
    return settings.objects ? besideFloor(axis, value, across, floors, walls, reach) : value
  }
  if (!last) {
    const { x, z, guides } = snapPoint(beside(0, wanted), beside(2, wanted), lines, settings, reach)
    return { at: [x, z], on: null, guides }
  }
  const toward = snapDirection(last, wanted, settings.angle)
  const [dx, dz] = [toward[0] - last[0], toward[1] - last[1]]
  const size = Math.hypot(dx, dz)
  if (size < 1e-9) return { at: [last[0], last[1]], on: null, guides: [] }
  // Along an axis the other coordinate stays exactly what it was
  if (Math.abs(dz) < 1e-6 || Math.abs(dx) < 1e-6) {
    const level = Math.abs(dz) < 1e-6
    const [wx, wz] = level ? [beside(0, toward), toward[1]] : [toward[0], beside(2, toward)]
    const { x, z, guides } = snapPoint(wx, wz, lines, settings, reach)
    return {
      at: level ? [x, last[1]] : [last[0], z],
      on: null,
      guides: guides.filter(g => g.axis === (level ? 0 : 2)),
    }
  }
  // At an angle: where the way crosses the nearest line within reach, else a whole number of steps long
  const way: Vec2 = [dx / size, dz / size]
  const met = settings.objects ? crossing(last, way, size, lines, reach) : null
  const t = met?.t ?? snapTo(size, settings.grid)
  const at: Vec2 = [tidy(last[0] + way[0] * t), tidy(last[1] + way[1] * t)]
  return { at, on: null, guides: met ? [met.guide] : [] }
}

/** Where a slanted way from a corner crosses a line that attracts, within reach of a distance along it. */
function crossing(
  from: Readonly<Vec2>,
  way: Readonly<Vec2>,
  size: number,
  lines: SnapLines,
  reach: number,
): { t: number, guide: Guide } | null {
  let best: { t: number, guide: Guide } | null = null
  for (const axis of [0, 2] as const) {
    const [i, k] = axis === 0 ? [0, 1] : [1, 0]
    for (const { at, bounds } of axis === 0 ? lines.x : lines.z) {
      const t = (at - from[i]!) / way[i]!
      const off = Math.abs(t - size)
      if (t <= 0 || off > reach || (best && off >= Math.abs(best.t - size))) continue
      const across = from[k]! + way[k]! * t
      const other = axis === 0 ? 2 : 0
      const guide = {
        axis,
        at,
        from: Math.min(bounds.min[other], across),
        to: Math.max(bounds.max[other], across),
      }
      best = { t, guide }
    }
  }
  return best
}

/** The angle at a corner between the piece that comes in and the one that goes out, 0 to 180 degrees. */
export function cornerAngle(before: Readonly<Vec2>, at: Readonly<Vec2>, after: Readonly<Vec2>): number {
  const [a, b] = [
    Math.atan2(before[1] - at[1], before[0] - at[0]),
    Math.atan2(after[1] - at[1], after[0] - at[0]),
  ]
  const between = (Math.abs(a - b) * 180) / Math.PI
  return tidy(between > 180 ? 360 - between : between, 1)
}

/** Which side of its way a chain turns away from: 1 the right one, -1 the left one, 0 if it runs straight. */
export function outsideOf(corners: readonly Readonly<Vec2>[]): -1 | 0 | 1 {
  // Twice the area it goes round, with the way back to its first corner
  const area = corners.reduce((sum, [x, z], i) => {
    const [nx, nz] = corners[(i + 1) % corners.length]!
    return sum + x * nz - nx * z
  }, 0)
  return Math.abs(area) < 1e-3 ? 0 : area > 0 ? -1 : 1
}

/** The corner that makes the last piece as long as was typed, in the direction it has now. */
export function atLength(last: Readonly<Vec2>, toward: Readonly<Vec2>, typed: number): Vec2 {
  const size = planDistance(last, toward)
  const [dx, dz] = size < 1e-9 ? [1, 0] : [(toward[0] - last[0]) / size, (toward[1] - last[1]) / size]
  return [tidy(last[0] + dx * typed), tidy(last[1] + dz * typed)]
}

/** A piece of wall, along the middle of its thickness. */
export interface Piece {
  from: Vec2
  to: Vec2
}

/** The pieces between the corners of a chain; two corners in one place make none. */
export function piecesOf(corners: readonly Vec2[]): Piece[] {
  return corners
    .slice(1)
    .map((to, i): Piece => ({ from: corners[i]!, to }))
    .filter(({ from, to }) => planDistance(from, to) >= MIN_EXTENT)
}

/**
 * The walls of a chain. They go from corner to corner, but share a square corner as the walls of the
 * maze generators do (src/designer/generators/scene.ts): the one that comes in runs on by half its
 * thickness and fills the corner, the next one begins at its side. If both ended in the middle of the
 * corner, a quarter of it would be missing outside, and their tops would lie in each other.
 */
export function wallsOf(corners: readonly Vec2[], thickness: number): Piece[] {
  const pieces = piecesOf(corners)
  const ways = pieces.map(({ from, to }): Vec2 => {
    const size = planDistance(from, to)
    return [(to[0] - from[0]) / size, (to[1] - from[1]) / size]
  })
  const closed = pieces.length > 2 && planDistance(pieces[0]!.from, pieces.at(-1)!.to) < 1e-6
  /** Whether a piece shares its corner with the next one, which must be long enough to give way. */
  const shared = pieces.map((_, i) => {
    const next = i + 1 < pieces.length ? i + 1 : closed ? 0 : null
    if (next === null || planDistance(pieces[next]!.from, pieces[next]!.to) < 2 * thickness) return false
    return Math.abs(ways[i]![0] * ways[next]![0] + ways[i]![1] * ways[next]![1]) < 1e-3
  })
  return pieces.map(({ from, to }, i) => {
    const [dx, dz] = ways[i]!
    const on = (at: Vec2, further: boolean | undefined): Vec2 =>
      further ? [tidy(at[0] + (dx * thickness) / 2), tidy(at[1] + (dz * thickness) / 2)] : at
    return { from: on(from, shared.at(i - 1)), to: on(to, shared[i]) }
  })
}

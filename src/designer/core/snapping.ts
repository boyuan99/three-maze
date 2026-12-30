// Snapping: where a point or a moved box lands when it comes near something worth meeting. The
// viewport calls this on every mouse move with positions in world cm and a tolerance that stands for
// a few pixels at the current zoom, and draws the guides it gets back.
//
// Other objects' faces and middles come before the grid: two walls that nearly meet should meet, also
// when the wall stands off the grid. Each axis snaps by itself.
import type { Vec3 } from '../../experiment/types.ts'
import type { Bounds } from './geometry.ts'
import { tidy } from '../../ui/numbers.ts'

export interface SnapSettings {
  enabled: boolean
  /** Grid step, cm. */
  grid: number
  /** Turns, degrees. */
  angle: number
  /** Whether faces of other objects attract. */
  objects: boolean
}

export const DEFAULT_SNAP: SnapSettings = { enabled: true, grid: 1, angle: 15, objects: true }

/** Grid steps a person can choose, cm. */
export const GRID_STEPS = [0.1, 0.5, 1, 2, 5, 10] as const

export const snapTo = (value: number, step: number): number => tidy(Math.round(value / step) * step)

/** A line on the floor plan along which something was met: x = at or z = at, from one place to another. */
export interface Guide {
  axis: 0 | 2
  at: number
  /** Extent along the other plan axis, cm. */
  from: number
  to: number
}

/** A place on an axis of the floor plan that attracts, with the object it belongs to. */
interface SnapLine {
  at: number
  bounds: Bounds
}
export interface SnapLines {
  x: SnapLine[]
  z: SnapLine[]
  /** Heights. */
  y: number[]
}

/** The faces and middles of the objects that do not move. */
export function snapLines(others: Iterable<Bounds>): SnapLines {
  const lines: SnapLines = { x: [], z: [], y: [0] }
  for (const bounds of others) {
    for (const [key, i] of [['x', 0], ['z', 2]] as const) {
      const [a, b] = [bounds.min[i], bounds.max[i]]
      for (const at of [a, (a + b) / 2, b]) lines[key].push({ at, bounds })
    }
    lines.y.push(bounds.min[1], bounds.max[1])
  }
  return lines
}

/** The smallest shift that brings one of `edges` onto a line, within the tolerance; null if no line attracts them. */
function nearest<Line extends { at: number }>(
  edges: readonly number[], lines: readonly Line[], { objects }: SnapSettings, tolerance: number,
): { shift: number, line: Line } | null {
  let best: { shift: number, line: Line } | null = null
  for (const line of objects ? lines : []) {
    for (const edge of edges) {
      const shift = line.at - edge
      if (Math.abs(shift) <= tolerance && (!best || Math.abs(shift) < Math.abs(best.shift) - 1e-9)) best = { shift, line }
    }
  }
  return best
}
const levels = (heights: readonly number[]) => heights.map(at => ({ at }))

/** Shows the line that was met by something which reaches from `low` to `high` on the other axis of the plan. */
function guideAlong({ at, bounds: { min, max } }: SnapLine, axis: 0 | 2, low: number, high: number): Guide {
  const other = axis === 0 ? 2 : 0
  return { axis, at, from: Math.min(min[other], low), to: Math.max(max[other], high) }
}

/**
 * How far something goes on an axis of the floor plan where nothing attracts it. If it lies on the grid by either side or
 * by its middle, as a wall drawn from corner to corner does, it goes by whole steps and stays on it; else its lower side
 * comes onto the grid.
 */
function ontoGrid(low: number, high: number, by: number, step: number): number {
  const isThere = [low, (low + high) / 2, high].some(v => Math.abs(v - snapTo(v, step)) < 1e-6)
  return isThere ? snapTo(by, step) : tidy(snapTo(low + by, step) - low)
}

/** The offset to use for moving `bounds` by `offset`: its faces and middle to other objects' lines, else to the grid. */
export function snapMove(
  bounds: Bounds, offset: Readonly<Vec3>, lines: SnapLines, settings: SnapSettings, tolerance: number,
): { offset: Vec3, guides: Guide[] } {
  const result: Vec3 = [...offset]
  const guides: Guide[] = []
  if (!settings.enabled) return { offset: result, guides }
  for (const [key, i, other] of [['x', 0, 2], ['z', 2, 0]] as const) {
    if (offset[i] === 0) continue
    const edges = [bounds.min[i], (bounds.min[i] + bounds.max[i]) / 2, bounds.max[i]].map(v => v + offset[i])
    const hit = nearest(edges, lines[key], settings, tolerance)
    result[i] = hit ? tidy(offset[i] + hit.shift) : ontoGrid(bounds.min[i], bounds.max[i], offset[i], settings.grid)
    if (hit) guides.push(guideAlong(hit.line, i, bounds.min[other] + offset[other], bounds.max[other] + offset[other]))
  }
  if (offset[1] !== 0) {
    const edges = [bounds.min[1] + offset[1], bounds.max[1] + offset[1]]
    const hit = nearest(edges, levels(lines.y), settings, tolerance)
    result[1] = hit ? tidy(offset[1] + hit.shift) : tidy(snapTo(bounds.min[1] + offset[1], settings.grid) - bounds.min[1])
  }
  return { offset: result, guides }
}

/** A point on the floor plan: to other objects' lines, else to the grid. */
export function snapPoint(
  x: number, z: number, lines: SnapLines, settings: SnapSettings, tolerance: number,
): { x: number, z: number, guides: Guide[] } {
  if (!settings.enabled) return { x: tidy(x, 3), z: tidy(z, 3), guides: [] }
  const guides: Guide[] = []
  const one = (value: number, key: 'x' | 'z', axis: 0 | 2, across: number) => {
    const hit = nearest([value], lines[key], settings, tolerance)
    if (!hit) return snapTo(value, settings.grid)
    guides.push(guideAlong(hit.line, axis, across, across))
    return tidy(hit.line.at)
  }
  return { x: one(x, 'x', 0, z), z: one(z, 'z', 2, x), guides }
}

/** One coordinate of a face being pulled: to other objects' lines, else to the grid. */
export function snapFace(value: number, attract: readonly number[], settings: SnapSettings, tolerance: number): number {
  if (!settings.enabled) return tidy(value, 3)
  const hit = nearest([value], levels(attract), settings, tolerance)
  return hit ? tidy(hit.line.at) : snapTo(value, settings.grid)
}

/** The end of a wall drawn from one point toward another, held to steps of the snap angle. */
export function snapDirection(from: readonly [number, number], to: readonly [number, number], step: number): [number, number] {
  const [dx, dz] = [to[0] - from[0], to[1] - from[1]]
  const length = Math.hypot(dx, dz)
  if (length === 0) return [...to]
  const angle = snapTo(Math.atan2(dz, dx) * 180 / Math.PI, step) * Math.PI / 180
  return [tidy(from[0] + length * Math.cos(angle)), tidy(from[1] + length * Math.sin(angle))]
}

// Which names stand on the plate, how much each matters, and where around its thing a name may be
// written (./placement.ts then chooses). Zones and spawns are always named; a shape only while it is
// selected or pointed at, or when there is a remark about it that is more than a hint.
import type { Vec2, Vec3 } from '../../experiment/types.ts'
import type { Mark } from '../app/marks.ts'
import type { Ref } from '../core/refs.ts'
import type { Body } from './bodies.ts'
import { bodyOf, pointOf } from './bodies.ts'
import { silhouette } from './picking.ts'
import type { Lens } from './picking.ts'
import { partIn } from './placement.ts'
import type { Rect, Spot } from './placement.ts'
import type { SceneState } from './scene.ts'
import type { SpawnFigure } from './spawns.ts'

/** The colour a name is written in. */
export type NameTone = 'zone' | 'spawn' | 'light' | 'object' | 'picked'

export interface NameItem {
  key: Ref
  text: string
  tone: NameTone
  mark: { number: number, severity: Mark['severity'] } | null
  /** Lower comes first: what is selected, what has a remark, spawns, zones, the rest. */
  rank: number
  /** What it names; the animal's body for a spawn, a point for a light. */
  body: Body
  kind: 'zone' | 'spawn' | 'light' | 'object'
  /** A floor: its name lies on it instead of beyond its far edge. */
  floor: boolean
}

/** Names of shapes with remarks, at most: a scene full of mistakes is told in the list of problems. */
const MOST_MARKED = 12

export interface NameSources {
  scene: SceneState
  figures: readonly SpawnFigure[]
  selection: readonly Ref[]
  hover: Ref | null
  marks: ReadonlyMap<Ref, Mark>
  shown: { zones: boolean, spawns: boolean, lights: boolean }
}

export function namesOf({ scene, figures, selection, hover, marks, shown }: NameSources): NameItem[] {
  const items: NameItem[] = [], chosen = new Set(selection)
  /** `plain`: its rank if there is nothing special about it; null: then it has no name. */
  const add = (kind: NameItem['kind'], body: Body, plain: number | null, text = body.id) => {
    const key: Ref = `${kind}:${body.id}`, mark = marks.get(key), picked = chosen.has(key)
    if (scene.isHidden(key)) return
    const remark = mark && mark.severity !== 'info' ? (mark.severity === 'error' ? 2 : 3) : plain
    const rank = picked ? 0 : hover === key ? 1 : remark
    if (rank === null) return
    items.push({
      key, text, kind, body, rank, tone: picked ? 'picked' : kind,
      floor: kind === 'object' && scene.layout.parts.get(body.id)?.kind === 'floor',
      mark: mark ? { number: mark.number, severity: mark.severity } : null,
    })
  }
  if (shown.zones) for (const zone of scene.zones) add('zone', zone, 5)
  if (shown.spawns) for (const { body } of figures) add('spawn', body, 4)
  for (const { id, light: { type, position } } of shown.lights ? scene.lights : []) {
    const point = bodyOf({ id, shape: { kind: 'sphere', radius: 0 }, position, rotation: [0, 0, 0, 1] })
    add('light', point, null, type === 'point' ? 'Lamp' : 'Sunlight')
  }
  let marked = 0
  for (const body of scene.bodies.list) {
    const key: Ref = `object:${body.id}`, mark = marks.get(key)
    const isMarked = !chosen.has(key) && hover !== key && mark !== undefined && mark.severity !== 'info'
    if (!isMarked || ++marked <= MOST_MARKED) add('object', body, null)
  }
  // With many things selected their names would cover them
  const isCrowded = items.filter(({ rank }) => rank === 0).length > 6
  return items.filter(({ rank, kind }) => !isCrowded || rank !== 0 || kind !== 'object')
}

/** The highest and the lowest place of a convex outline between two x: what a text there has to clear. */
function heightsIn(outline: readonly Vec2[], x0: number, x1: number): [number, number] | null {
  let top = Infinity, bottom = -Infinity
  const add = (y: number) => {
    top = Math.min(top, y)
    bottom = Math.max(bottom, y)
  }
  for (let i = 0; i < outline.length; i++) {
    const [ax, ay] = outline[i]!, [bx, by] = outline[(i + 1) % outline.length]!
    if (ax >= x0 && ax <= x1) add(ay)
    for (const x of x0 < x1 ? [x0, x1] : [x0]) {
      if ((ax - x) * (bx - x) < 0) add(ay + ((x - ax) / (bx - ax)) * (by - ay))
    }
  }
  return top <= bottom ? [top, bottom] : null
}

/** How far apart two lines of names stand, CSS pixels. */
const STEP = 20

/**
 * The place a name points at and the spots for it, or null if its thing is not on the plate. A name
 * stands clear of its thing: over it, else beside or below it, with a leader to the side of the thing it
 * is on. For a long wall that is partly outside the picture the middle of the visible part counts. `foot`:
 * how far down the drawing goes, where it is a band seen from the side; names stand below that.
 */
export function spotsFor(
  { kind, body, floor }: NameItem, width: number, lens: Lens, plate: Rect, foot = -Infinity,
): { x: number, y: number, spots: Spot[] } | null {
  const [hx, hy, hz] = body.half
  if (kind === 'light' || kind === 'spawn') {
    const p = lens.project([body.center[0], body.center[1] - hy, body.center[2]]), side = width / 2
    if (!p || p.x < plate.x0 || p.x > plate.x1 || p.y < plate.y0 || p.y > plate.y1) return null
    const spots = kind === 'light' ? [[15 + side, 0], [-15 - side, 0], [0, -22], [0, 22]] : [
      [56 + side, 42], [-56 - side, 42], [34 + side, 26], [-34 - side, 26], [56 + side, -36],
      [-56 - side, -36], [0, 34], [30 + side, 64], [-30 - side, 64],
    ]
    return { x: p.x, y: p.y, spots: spots.map(([dx, dy]) => ({ dx: dx!, dy: dy! })) }
  }
  const outline = silhouette(body, lens)
  if (!outline) return null
  // Along the ridge of the thing: the middle of its upper side, or of a panel's upper edge
  const top = body.upright || body.kind === 'plane' ? hy : 0
  const ridge = (s: number): Vec3 =>
    hx >= hz ? pointOf(body, s * hx, top, 0) : pointOf(body, 0, top, s * hz)
  const [a, b] = [lens.project(ridge(-1)), lens.project(ridge(1))]
  const part = a && b && partIn([a.x, a.y, b.x, b.y], plate)
  if (!part) return null
  const t = (part[0] + part[1]) / 2, x = a.x + (b.x - a.x) * t, y = a.y + (b.y - a.y) * t
  const side = width / 2 + 8
  if (floor) {
    // On the floor itself, above and below its middle
    const rows = [-26, 26, -26 - STEP, 26 + STEP]
    return { x, y, spots: [...rows.map(dy => ({ dx: 0, dy })), ...rows.flatMap(
      dy => [side, -side].map(dx => ({ dx, dy })),
    )] }
  }
  const [high, low] = heightsIn(outline, x - width / 2, x + width / 2) ?? [y, y]
  const up = high - y - 18, down = Math.max(low, foot) - y + 18
  // Below it the leader comes from its lower edge, not from the upper one across the whole thing
  const edge = heightsIn(outline, x, x)?.[1] ?? low, from = [0, edge - y] as const
  const spots: Spot[] = [
    { dx: 0, dy: up }, { dx: 0, dy: up - STEP }, { dx: side, dy: up }, { dx: -side, dy: up },
    { dx: 0, dy: down, from }, { dx: side, dy: up - STEP }, { dx: -side, dy: up - STEP },
    { dx: 0, dy: down + STEP, from }, { dx: 0, dy: up - 2 * STEP }, { dx: side, dy: down, from },
    { dx: -side, dy: down, from }, { dx: 0, dy: up - 3 * STEP },
  ]
  // Beside it, if it is small: at the height of its middle, where it reaches farthest
  const [right, left] = [1, -1].map(way => outline.reduce((p, q) => (way * (q[0] - p[0]) > 0 ? q : p)))
  if (right![0] - left![0] < 240) {
    for (const [[ox, oy], way] of [[right!, 1], [left!, -1]] as const) {
      const from = [ox - x, oy - y] as const
      spots.push({ dx: from[0] + way * (width / 2 + 14), dy: from[1], from })
    }
  }
  return { x, y, spots }
}

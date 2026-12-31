// The map of a v0.3 session from above, as path data for SVG: the maze (planOf), the way of the animal
// (wayOf), the animal (arrowOf), and how they fit into a picture (viewOf). Plain functions without a
// framework, the DOM or three.js. Lengths are the scene's (cm), x to the right and z downwards, so that
// what lies ahead of the start is up.
//
//   const plan = planOf(maze, rewardsOf(status.settings))   // the maze as the stimulus window gets it (JSON)
//   const view = viewOf(plan.bounds, 900, 260)              // the room that the page has, px
//
//   <svg :width="view.width" :height="view.height" :viewBox="view.viewBox"><g :transform="view.transform">
//     <path v-for="d in plan.floors" class="floor" :d="d"/> <path class="reward" :d="plan.rewards"/>
//     <path class="scenery" :d="plan.scenery"/> <path class="block" :d="plan.blocks"/>
//     <path class="wall" :d="plan.walls"/> <path class="above" :d="plan.above"/>
//   </g></svg>
//   and on top of it, in a second <svg style="will-change: transform"> like it:
//     <path class="way" :d="wayOf(rows, 0.5 / view.scale)"/>
//     <path class="animal" :d="arrowOf(rows.at(-1), 14 / view.scale)"/>
//
// What moves has a layer of its own, so that the maze is not painted anew for every position: the process that
// paints also draws the stimulus. Over a maze of 10,000 objects that is 5 instead of 14 % of a core, at 20
// positions a second. Show the map once before the animal runs: liveView.ts says why.
//
// To look like the plans of the scene designer: a floor a shade darker than the page and rewards as pale fields,
// both with a fine line under the fill (paint-order: stroke), so that what lies on three boxes shows no seams,
// which would look like the end of a trial; walls filled with ink and a line of the same colour,
// max(0.3, 1.5 - view.scale) px wide, which keeps them visible in a small picture; what hangs above only as a
// dashed line. With `vector-effect: non-scaling-stroke` the lines have their width in px.
import type { V0SceneConfig } from '../compat/v0/config.ts'
import { V0_PLAYER, v0Physics } from '../compat/v0/physics.ts'
import type { V0Shape, Vec3 } from '../compat/v0/physics.ts'
import { EYE } from '../scenes/mazeCheck.ts'

/**
 * A position as the backend sends it (session_positions): ms since 1970, cm, rad, number of the trial; and of an experiment
 * with several worlds the one that these coordinates are in
 */
export type PositionRow = readonly [t: number, x: number, z: number, y: number, heading: number, trial: number, world?: string]

export interface Bounds { x0: number, x1: number, z0: number, z1: number }

/** Path data, '' for nothing, in the order to draw it */
export interface Plan {
  /** Round everything that is drawn */
  bounds: Bounds
  /** What the animal can walk on: a path for each height, from the lowest up */
  floors: string[]
  /** The part of the floors that lies in the reward places */
  rewards: string
  /** What the animal sees and walks through: objects without physics, and the pictures of cones */
  scenery: string
  /** What stands in the way, but below the eye */
  blocks: string
  /** What stands in the way and hides what is behind it: walls, pillars, balls */
  walls: string
  /** What the animal passes under */
  above: string
}

/** Over the floor, whose top is at y = 0: what the animal gets up, and the top of its body */
const STEP = 0.5
const BODY = 2 * V0_PLAYER.shape.radius
/** Scenery farther off the maze than this share of its size, such as mountains or a dome, is left out */
const FAR = 0.12

export type Point = readonly [x: number, z: number]
/** What something covers seen from above: a disc, or a convex shape whose corners go round clockwise */
export type Outline = { disc: readonly [x: number, z: number, r: number] } | { corners: Point[] }
interface Thing { outline: Outline, low: number, high: number }

/**
 * The plan of a maze, given as the stimulus window gets it. It shows what a session makes of the file
 * (src/compat/v0/README.md): a cone stands in the way as wide as its top, so its body is among the walls and
 * its picture among the scenery.
 *
 * `rewards`: the places where the animal gets water, if they are known. A side left out is open: { z1: -70 } is
 * all that lies ahead of -70.
 */
export function planOf(maze: V0SceneConfig, rewards: readonly Partial<Bounds>[] = []): Plan {
  const objects = (maze.objects ?? []).filter(object => object.geometry)
  // Each as a solid: then sizes that are missing and shapes that are unknown count as in a session
  const { solids } = v0Physics({ objects: objects.map(object => ({ ...object, physics: { enabled: true } })) })
  const bodies: Thing[] = [], pictures: Thing[] = [], loose: Thing[] = []
  for (const { objectIndex, shape, position, meshRotation } of solids) {
    const { physics, geometry } = objects[objectIndex]!
    const drawn = shape.kind === 'cylinder' ? { ...shape, radius: Math.max(shape.radius, geometry.radiusBottom || 1) } : shape
    const picture = thingOf(drawn, position, meshRotation)
    if (!physics?.enabled) {
      loose.push(picture)
      continue
    }
    const body = thingOf(shape, position, meshRotation)
    bodies.push(body)
    if (pathOf(body.outline) !== pathOf(picture.outline)) pictures.push(picture)
  }

  const { x0, x1, z0, z1 } = boundsOf(bodies.length ? [...bodies, ...pictures] : loose)
  const far = FAR * Math.max(x1 - x0, z1 - z0)
  pictures.push(...loose.filter(({ outline }) => {
    const its = boundsOf([{ outline }])
    return its.x0 >= x0 - far && its.x1 <= x1 + far && its.z0 >= z0 - far && its.z1 <= z1 + far
  }))
  const drawn = [...bodies, ...pictures]
  const floors = bodies.filter(({ high }) => high <= STEP)
  const inTheWay = bodies.filter(({ low, high }) => high > STEP && low < BODY)
  return {
    bounds: drawn.length ? boundsOf(drawn) : { x0: -10, x1: 10, z0: -10, z1: 10 },
    floors: levelsOf(floors.map(({ high, outline }) => ({ top: high, d: pathOf(outline) }))),
    rewards: rewards.map(place => floors.map(({ outline }) => ringOf(within(cornersOf(outline), place))).join('')).join(''),
    scenery: together(pictures.filter(({ low }) => low < BODY)),
    blocks: together(inTheWay.filter(({ high }) => high < EYE)),
    walls: together(inTheWay.filter(({ high }) => high >= EYE)),
    above: together(drawn.filter(({ low }) => low >= BODY))
  }
}

/** Floors as a path for each height, from the lowest up. Less than a step apart is one height to the animal */
export function levelsOf(floors: ReadonlyArray<{ top: number, d: string }>): string[] {
  const levels = new Map<number, string>()
  for (const { top, d } of floors) {
    const height = Math.round(top / STEP)
    levels.set(height, (levels.get(height) ?? '') + d)
  }
  return [...levels].sort(([a], [b]) => a - b).map(([, d]) => d)
}

/**
 * The reward places that an experiment names by a setting (session_status.settings): a trial ends with water
 * TRIAL_END_Y ahead of the start or behind it (backend/src/hallway_base.py), or TRIAL_END_X to its right.
 */
export const rewardsOf = (settings: ReadonlyArray<{ name: string, value: number }>): Partial<Bounds>[] =>
  settings.flatMap(({ name, value }): Partial<Bounds>[] =>
    name === 'TRIAL_END_Y' ? [{ z1: -value }, { z0: value }] : name === 'TRIAL_END_X' ? [{ x0: value }] : [])

export interface View {
  /** Size of the picture, px: as much of the room as the plan needs */
  width: number
  height: number
  /** px per cm */
  scale: number
  viewBox: string
  /** For the group round all paths: turned by a quarter, ahead is to the right */
  transform: string
}

/** A plan in the room that a page has, px. A long maze is laid on its side if that makes it clearly larger. */
export function viewOf({ x0, x1, z0, z1 }: Bounds, width: number, height: number): View {
  const margin = 8 // px
  const fit = (across: number, down: number) => Math.min((width - 2 * margin) / across, (height - 2 * margin) / down)
  const w = Math.max(1, x1 - x0), d = Math.max(1, z1 - z0)
  const isTurned = Math.max(w / d, d / w) >= 2 && fit(d, w) >= 1.25 * fit(w, d)
  const [left, top, across, down] = isTurned ? [-z1, x0, d, w] : [x0, z0, w, d]
  const scale = Math.max(1e-3, fit(across, down)), edge = margin / scale
  return {
    width: scale * across + 2 * margin,
    height: scale * down + 2 * margin,
    scale,
    viewBox: [left - edge, top - edge, across + 2 * edge, down + 2 * edge].map(cm).join(' '),
    transform: isTurned ? 'rotate(90)' : ''
  }
}

/**
 * Whether the animal was put somewhere else between two positions: a new trial has begun, it has come to another world,
 * or it would have run 200 cm/s. The speed alone misses the end of a trial with a long reward: no position comes while
 * the valve is open, so that 40 cm back to the start can take 350 ms
 */
export const isJump = (from: PositionRow, to: PositionRow): boolean =>
  to[5] !== from[5] || to[6] !== from[6] || Math.hypot(to[1] - from[1], to[2] - from[2]) > 0.2 * Math.max(50, to[0] - from[0])

/** The rows after `from` at which the way bends by more than `least` cm, and `to` (Douglas and Peucker) */
export function bends(rows: readonly PositionRow[], from: number, to: number, least: number): PositionRow[] {
  const [, ax, az] = rows[from]!, dx = rows[to]![1] - ax, dz = rows[to]![2] - az, square = dx * dx + dz * dz
  let farthest = -1, most = least * least
  for (let i = from + 1; i < to; i++) {
    const x = rows[i]![1] - ax, z = rows[i]![2] - az
    const along = square ? Math.max(0, Math.min(1, (x * dx + z * dz) / square)) : 0
    const off = (x - along * dx) ** 2 + (z - along * dz) ** 2
    if (off > most) [farthest, most] = [i, off]
  }
  return farthest < 0 ? [rows[to]!] : [...bends(rows, from, farthest, least), ...bends(rows, farthest, to, least)]
}

/**
 * The way through some positions, without those that a straight line between the others passes within
 * `least` cm: half a pixel shows no difference. Where the animal was put somewhere else, a new line begins.
 * With a `world` only what lies in that one, by the rows that say so.
 */
export function wayOf(rows: readonly PositionRow[], least = 0.5, world?: string): string {
  let way = ''
  for (let first = 0, i = 1; i <= rows.length; i++) {
    if (i < rows.length && !isJump(rows[i - 1]!, rows[i]!)) continue
    if (i - 1 > first && (world === undefined || rows[first]![6] === world)) way += `M${[rows[first]!, ...bends(rows, first, i - 1, least)].map(([, x, z]) => spot([x, z])).join('L')}`
    first = i
  }
  return way
}

/** The animal as an arrow, `size` cm long, whose middle is where it is. The start is [0, 0, 0, 0, 0, 0]. */
export function arrowOf([, x, z, , heading]: PositionRow, size: number): string {
  const sin = Math.sin(heading), cos = Math.cos(heading)
  // Its tip, its ends and the notch between them, as parts of its size ahead and to the right
  return ringOf([[0.55, 0], [-0.45, 0.38], [-0.24, 0], [-0.45, -0.38]].map(([ahead, right]): Point =>
    [x + size * (cos * right! - sin * ahead!), z - size * (cos * ahead! + sin * right!)]))
}

// --- Outlines ---

/** What a shape covers when it is turned about x, y and z (rad), as three.js draws it */
function thingOf(shape: V0Shape, [x, y, z]: Vec3, turns: Vec3): Thing {
  const standing = (outline: Outline, half: number): Thing => ({ outline, low: y - half, high: y + half })
  if (shape.kind === 'ball') return standing({ disc: [x, z, shape.radius] }, shape.radius)
  const [u, v, w] = axesOf(turns)
  /** Seen from above, the point that lies a, b and c along the shape's own axes */
  const at = (a: number, b: number, c: number): Point =>
    [x + a * u[0] + b * v[0] + c * w[0], z + a * u[2] + b * v[2] + c * w[2]]
  if (shape.kind === 'cuboid') {
    const [a, b, c] = shape.halfExtents
    const corners = turns.some(Boolean)
      ? hullOf([-a, a].flatMap(p => [-b, b].flatMap(q => [-c, c].map(r => at(p, q, r)))))
      : [at(-a, 0, -c), at(a, 0, -c), at(a, 0, c), at(-a, 0, c)]
    return standing({ corners }, Math.abs(a * u[1]) + Math.abs(b * v[1]) + Math.abs(c * w[1]))
  }
  const { radius, halfHeight } = shape
  if (Math.abs(v[1]) > 1 - 1e-9) return standing({ disc: [x, z, radius] }, halfHeight)
  const rim = circle.flatMap(([p, q]) => [-halfHeight, halfHeight].map(b => at(radius * p, b, radius * q)))
  return standing({ corners: hullOf(rim) }, Math.abs(halfHeight * v[1]) + radius * Math.sqrt(1 - v[1] * v[1]))
}

/** Where the axes of an object point that is turned about z, then y, then x: three.js's Euler angles XYZ */
function axesOf([x, y, z]: Vec3): [Vec3, Vec3, Vec3] {
  const a = Math.cos(x), b = Math.sin(x), c = Math.cos(y), d = Math.sin(y), e = Math.cos(z), f = Math.sin(z)
  return [
    [c * e, a * f + b * d * e, b * f - a * d * e],
    [-c * f, a * e - b * d * f, b * e + a * d * f],
    [d, -b * c, a * c]
  ]
}

const circle = Array.from({ length: 32 }, (_, i): Point => [Math.cos(i * Math.PI / 16), Math.sin(i * Math.PI / 16)])
const cornersOf = (outline: Outline): Point[] => {
  if ('corners' in outline) return outline.corners
  const [x, z, r] = outline.disc
  return circle.map(([p, q]): Point => [x + r * p, z + r * q])
}

/** The corners round some points, from the leftmost on (Andrew's monotone chain) */
function hullOf(points: Point[]): Point[] {
  const half = (list: Point[]) => {
    const chain: Point[] = []
    for (const [x, z] of list) {
      for (;;) {
        const [a, b] = chain.slice(-2)
        if (!b || (b[0] - a![0]) * (z - a![1]) - (b[1] - a![1]) * (x - a![0]) > 1e-9) break
        chain.pop()
      }
      chain.push([x, z])
    }
    return chain.slice(0, -1)
  }
  const sorted = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1])
  return [...half(sorted), ...half(sorted.reverse())]
}

/** The part of a convex shape that lies in a rectangle */
function within(corners: Point[], { x0 = -Infinity, x1 = Infinity, z0 = -Infinity, z1 = Infinity }: Partial<Bounds>): Point[] {
  for (const [axis, side, limit] of [[0, -1, -x0], [0, 1, x1], [1, -1, -z0], [1, 1, z1]] as const) {
    const all = corners
    corners = all.flatMap((to, i) => {
      const from = all.at(i - 1)!, a = side * from[axis] - limit, b = side * to[axis] - limit // below 0: inside
      const t = a / (a - b)
      const cut: Point[] = a < 0 === b < 0 ? [] : [[from[0] + t * (to[0] - from[0]), from[1] + t * (to[1] - from[1])]]
      return b < 0 ? [...cut, to] : cut
    })
  }
  return corners
}

function boundsOf(things: ReadonlyArray<Pick<Thing, 'outline'>>): Bounds {
  const bounds = { x0: Infinity, x1: -Infinity, z0: Infinity, z1: -Infinity }
  const add = (x: number, z: number, r = 0) => {
    bounds.x0 = Math.min(bounds.x0, x - r)
    bounds.x1 = Math.max(bounds.x1, x + r)
    bounds.z0 = Math.min(bounds.z0, z - r)
    bounds.z1 = Math.max(bounds.z1, z + r)
  }
  for (const { outline } of things) {
    if ('disc' in outline) add(...outline.disc)
    else for (const [x, z] of outline.corners) add(x, z)
  }
  return bounds
}

// --- Path data ---

export const cm = (value: number): string => String(Math.round(100 * value) / 100)
const spot = ([x, z]: Point) => `${cm(x)} ${cm(z)}`
export const ringOf = (corners: readonly Point[]): string => corners.length > 2 ? `M${corners.map(spot).join('L')}Z` : ''
const together = (things: Thing[]) => things.map(({ outline }) => pathOf(outline)).join('')

/** All go round the same way, so that shapes that overlap add up */
export function pathOf(outline: Outline): string {
  if ('corners' in outline) return ringOf(outline.corners)
  const [x, z, r] = outline.disc
  return `M${spot([x - r, z])}a${cm(r)} ${cm(r)} 0 1 1 ${cm(2 * r)} 0a${cm(r)} ${cm(r)} 0 1 1 ${cm(-2 * r)} 0Z`
}

// The view all around from the start, unrolled: 360 degrees from behind over the left, ahead (in the
// middle) and the right to behind again. It says which part of a sky can be seen at all: from inside
// a corridor the walls hide most of it, and a landmark that stands low over the horizon may never be
// seen. Worked out from the compiled world (src/compiler/ir.ts), so it is what the animal's eye meets.
//
// Directions are headings (ADR-0005 F3): degrees, positive to the left. A sky's picture is an
// equirectangular panorama with "ahead at heading 0" at a quarter of its width, turning right along it
// (src/designer/skies/cueSky.ts).
import type { CompiledPrimitive, CompiledWorld, Quat, Vec3 } from '../../../compiler/ir.ts'
import { wrapAngle } from '../../skies/index.ts'
import type { SkyCue } from '../../skies/index.ts'

const DEGREE = Math.PI / 180

/**
 * Where the picture of the whole circle, `width` pixels, shows a direction: from 0 up to its width.
 * `ahead`: the heading in its middle.
 */
export const xOf = (direction: number, width: number, ahead: number): number =>
  width * (0.5 + wrapAngle(ahead - direction) / 360)
/** The direction at a place of the picture. */
export const directionAt = (x: number, width: number, ahead: number): number =>
  wrapAngle(ahead + (0.5 - x / width) * 360)

/** The left edge of a sky's picture on such a panorama, in [-width, 0); it repeats after `width`. */
export function skyEdge(width: number, ahead: number, turned: number): number {
  const x = width * (0.5 - (90 + turned - ahead) / 360)
  return x - width * Math.ceil(x / width) || 0
}

export interface Eye {
  position: Vec3
  /** Degrees. */
  heading: number
}

/** The eye of an animal at the start of a world. */
export function eyeAtStart(world: Pick<CompiledWorld, 'spawns'>, eyeHeight: number): Eye {
  const start = world.spawns.start ?? { position: [0, 0, 0] as Vec3, yaw: 0 }
  const [x, y, z] = start.position
  return { position: [x, y + eyeHeight, z], heading: start.yaw / DEGREE }
}

/** What hides the sky in one direction: elevations from-to, degrees, rising and apart from each other. */
export type Cover = ReadonlyArray<readonly [low: number, high: number]>

const RING = 24

function turned([x, y, z, w]: Quat, [px, py, pz]: Vec3, [ox, oy, oz]: Vec3): Vec3 {
  // v + 2w(q x v) + 2 q x (q x v)
  const [tx, ty, tz] = [2 * (y * pz - z * py), 2 * (z * px - x * pz), 2 * (x * py - y * px)]
  return [px + w * tx + y * tz - z * ty + ox, py + w * ty + z * tx - x * tz + oy, pz + w * tz + x * ty - y * tx + oz]
}

/** The edges of a shape as pairs of points around the eye; a round one stands as a many-sided one. */
function edgesOf({ shape, position, rotation }: CompiledPrimitive, eye: Vec3): Array<[Vec3, Vec3]> {
  const from: Vec3 = [position[0] - eye[0], position[1] - eye[1], position[2] - eye[2]]
  const at = (x: number, y: number, z: number): Vec3 => turned(rotation, [x, y, z], from)
  const loop = (points: Vec3[]): Array<[Vec3, Vec3]> => points.map((p, i) => [p, points[(i + 1) % points.length]!])
  switch (shape.kind) {
    case 'plane': {
      const [w, h] = [shape.size[0] / 2, shape.size[1] / 2]
      return loop([at(-w, -h, 0), at(w, -h, 0), at(w, h, 0), at(-w, h, 0)])
    }
    case 'box': case 'cylinder': {
      const half = shape.kind === 'box' ? shape.size[1] / 2 : shape.height / 2
      const outline = shape.kind === 'box'
        ? [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => [x! * shape.size[0] / 2, z! * shape.size[2] / 2] as const)
        : Array.from({ length: RING }, (_, i) => {
          const angle = i * 2 * Math.PI / RING
          return [shape.radius * Math.cos(angle), shape.radius * Math.sin(angle)] as const
        })
      const low = outline.map(([x, z]) => at(x, -half, z)), high = outline.map(([x, z]) => at(x, half, z))
      return [...loop(low), ...loop(high), ...low.map((p, i): [Vec3, Vec3] => [p, high[i]!])]
    }
    case 'sphere': return []
  }
}

/** Whether the straight line up (or down) from the eye goes through a shape. */
function over(primitive: CompiledPrimitive, eye: Vec3): { up: boolean, down: boolean } {
  const { shape, position, rotation: [x, y, z, w] } = primitive
  const back: Quat = [-x, -y, -z, w]
  const from = turned(back, [eye[0] - position[0], eye[1] - position[1], eye[2] - position[2]], [0, 0, 0])
  const along = turned(back, [0, 1, 0], [0, 0, 0])
  // Where the line lies within the shape, as distances along it
  let [t0, t1] = [-Infinity, Infinity]
  const slab = (p: number, d: number, half: number) => {
    if (Math.abs(d) < 1e-12) { if (Math.abs(p) > half) t1 = -Infinity; return }
    const [a, b] = [(-half - p) / d, (half - p) / d]
    t0 = Math.max(t0, Math.min(a, b))
    t1 = Math.min(t1, Math.max(a, b))
  }
  const round = (p: readonly number[], d: readonly number[], r: number) => {
    const dot = (u: readonly number[], v: readonly number[]) => u.reduce((sum, value, i) => sum + value * v[i]!, 0)
    const a = dot(d, d), b = dot(p, d), c = dot(p, p) - r * r
    if (a < 1e-12) { if (c > 0) t1 = -Infinity; return }
    const root = b * b - a * c
    if (root < 0) { t1 = -Infinity; return }
    t0 = Math.max(t0, (-b - Math.sqrt(root)) / a)
    t1 = Math.min(t1, (-b + Math.sqrt(root)) / a)
  }
  if (shape.kind === 'sphere') round(from, along, shape.radius)
  else if (shape.kind === 'cylinder') {
    round([from[0], from[2]], [along[0], along[2]], shape.radius)
    slab(from[1], along[1], shape.height / 2)
  } else {
    slab(from[0], along[0], shape.size[0] / 2)
    slab(from[1], along[1], shape.size[1] / 2)
    slab(from[2], along[2], shape.kind === 'box' ? shape.size[2] / 2 : 0)
  }
  return { up: t1 >= t0 && t1 > 0, down: t1 >= t0 && t0 < 0 }
}

/** Whether a thing hides what is behind it: glass does not, nor a panel from the side on which it is not drawn. */
function hides({ shape, position, rotation, material }: CompiledPrimitive, { materials }: CompiledWorld, eye: Vec3): boolean {
  const { opacity = 1, side = 'front' } = material === null ? {} : materials[material] ?? {}
  if (opacity < 0.5) return false
  if (shape.kind !== 'plane' || side === 'double') return true
  const toward = turned(rotation, [0, 0, 1], [0, 0, 0]).reduce((sum, v, i) => sum + v * (eye[i]! - position[i]!), 0)
  return side === 'back' ? toward < 0 : toward > 0
}

/** Between which elevations something is seen, degrees. Upside down it is nothing. */
type Span = [low: number, high: number]
const nothing = (): Span => [Infinity, -Infinity]
/** Which way one looks on the floor plan. */
type Way = readonly [x: number, z: number]

/** A ball as seen in each way; its middle is given from the eye. */
const ballSpans = ([x, y, z]: Vec3, radius: number, ways: readonly Way[]): Span[] => ways.map(([dx, dz]) => {
  const beside = x * dz - z * dx, forward = x * dx + z * dz
  if (Math.abs(beside) >= radius) return nothing()
  // The half-plane cuts the ball in a circle
  const r = Math.sqrt(radius * radius - beside * beside), away = Math.hypot(forward, y)
  if (away <= r) return [-90, 90]
  const middle = Math.atan2(y, forward) / DEGREE, half = Math.asin(r / away) / DEGREE
  return middle - half > 90 || middle + half < -90 ? nothing() : [Math.max(-90, middle - half), Math.min(90, middle + half)]
})

/** Any other shape as seen in each way: from the lowest to the highest place at which one of its edges crosses it. */
function edgeSpans(edges: ReadonlyArray<readonly [Vec3, Vec3]>, ways: readonly Way[]): Span[] {
  const spans = ways.map(nothing)
  for (const [p, q] of edges) {
    ways.forEach(([dx, dz], i) => {
      const cp = p[0] * dz - p[2] * dx, cq = q[0] * dz - q[2] * dx
      if (cp * cq > 0 || cp === cq) return
      const t = cp / (cp - cq)
      const forward = (p[0] + t * (q[0] - p[0])) * dx + (p[2] + t * (q[2] - p[2])) * dz
      if (forward <= 1e-9) return
      const elevation = Math.atan2(p[1] + t * (q[1] - p[1]), forward) / DEGREE, [low, high] = spans[i]!
      spans[i] = [Math.min(low, elevation), Math.max(high, elevation)]
    })
  }
  return spans
}

/** Spans that touch become one. */
function merged(spans: Span[]): Cover {
  const cover: Span[] = []
  for (const [low, high] of spans.sort((a, b) => a[0] - b[0])) {
    const last = cover.at(-1)
    if (last && low <= last[1] + 0.05) last[1] = Math.max(last[1], high)
    else cover.push([low, high])
  }
  return cover
}

/**
 * What stands between the eye and the sky, for `columns` directions from the left edge of the
 * panorama (behind) to its right edge.
 */
export function coverAround(world: CompiledWorld, eye: Eye, columns: number): Cover[] {
  // Heading 0 is -z, positive turns toward -x
  const ways = Array.from({ length: columns }, (_, i): Way => {
    const heading = directionAt(i + 0.5, columns, eye.heading) * DEGREE
    return [-Math.sin(heading), -Math.cos(heading)]
  })
  const all = ways.map((): Span[] => [])
  for (const primitive of world.primitives) {
    if (!hides(primitive, world, eye.position)) continue
    const { shape, position } = primitive, { up, down } = over(primitive, eye.position)
    const spans = shape.kind === 'sphere' ? ballSpans(position.map((v, i) => v - eye.position[i]!) as Vec3, shape.radius, ways)
      : edgeSpans(edgesOf(primitive, eye.position), ways)
    spans.forEach(([low, high], i) => {
      if (up) [low, high] = [Math.min(low, 90), 90]
      if (down) [low, high] = [-90, Math.max(high, -90)]
      if (high > low) all[i]!.push([low, high])
    })
  }
  return all.map(merged)
}

/** The height up to which the horizon is hidden in each direction: the top of the walls, degrees. */
export const wallLine = (cover: readonly Cover[]): number[] =>
  cover.map(list => list.find(([low, high]) => low <= 0.5 && high > 0)?.[1] ?? 0)

/** Share of the sky, everything over the horizon, that can be seen; every direction of the sphere counts the same. */
export function visibleSky(cover: readonly Cover[]): number {
  const sine = (degrees: number) => Math.sin(Math.max(0, degrees) * DEGREE)
  const hidden = cover.reduce((sum, list) => sum + list.reduce((s, [low, high]) => s + sine(high) - sine(low), 0), 0)
  return cover.length ? Math.max(0, 1 - hidden / cover.length) : 1
}

// ---- cues of a drawn sky ----

/** Where a landmark stands and how large it is, degrees. */
type CuePlace = Pick<SkyCue, 'azimuth' | 'elevation' | 'width' | 'height'>

/** How high a cue reaches over the horizon at its middle, and how low, degrees. */
export function cueReach(cue: Pick<CuePlace, 'elevation' | 'height'>): { low: number, high: number } {
  // It is drawn on an upright plane that faces the middle of the world (cueSky.ts)
  const middle = Math.tan(cue.elevation * DEGREE), half = Math.tan(Math.min(150, cue.height) / 2 * DEGREE)
  return { low: Math.atan(middle - half) / DEGREE, high: Math.atan(middle + half) / DEGREE }
}

/** Seen wholly, in part or not at all. */
export type Seen = 'whole' | 'part' | 'none'

/** Whether a cue, turned with the sky, can be seen over the walls. */
export function cueSeen(cover: readonly Cover[], cue: CuePlace, ahead: number, turn = 0): Seen {
  const { low, high } = cueReach(cue), columns = cover.length
  let [seen, hidden] = [0, 0]
  const count = Math.max(3, Math.round(cue.width / 360 * columns))
  for (let i = 0; i < count; i++) {
    const direction = cue.azimuth + turn + cue.width * ((i + 0.5) / count - 0.5)
    const list = cover[Math.floor(xOf(direction, columns, ahead))]!
    for (let e = 0; e < 8; e++) {
      const elevation = low + (high - low) * (e + 0.5) / 8
      if (list.some(([a, b]) => elevation > a && elevation < b)) hidden++
      else seen++
    }
  }
  return hidden < 0.03 * (seen + hidden) ? 'whole' : seen > 0.03 * (seen + hidden) ? 'part' : 'none'
}

/** Whether what reaches from the horizon up to a height all around, such as mountains, can be seen. */
export function bandSeen(cover: readonly Cover[], height: number): Seen {
  // Mountains are high in few places: half their height stands for them
  const open = wallLine(cover).filter(top => top < height / 2).length / Math.max(1, cover.length)
  return open > 0.97 ? 'whole' : open > 0.03 ? 'part' : 'none'
}

/**
 * The elevation at which a cue stands just over the walls in its direction, whole degrees; null if it
 * would have to stand overhead.
 */
export function liftOver(cover: readonly Cover[], cue: CuePlace, ahead: number, turn = 0): number | null {
  const line = wallLine(cover), columns = cover.length
  let top = 0
  for (let i = 0; i <= 24; i++) {
    const direction = cue.azimuth + turn + cue.width * (i / 24 - 0.5)
    top = Math.max(top, line[Math.floor(xOf(direction, columns, ahead))]!)
  }
  if (top > 85) return null // closed overhead, and near there a degree is no longer one on the upright plane
  const foot = Math.tan((top + 1) * DEGREE), half = Math.tan(Math.min(150, cue.height) / 2 * DEGREE)
  const elevation = Math.ceil(Math.atan(foot + half) / DEGREE)
  return elevation > 80 ? null : elevation
}

/** A box of the panorama's picture, pixels. */
interface Box { x: number, y: number, width: number, height: number }

/**
 * Where words of a width can stand on a line that is given as heights in pixels from the top, evenly
 * over `width`: over its flattest stretch, rather to the left, clear of what is `taken` and between
 * two heights. Gives the middle of the words and their foot; null if there is no such place.
 */
export function placeForWords(
  line: readonly number[], width: number, words: number, taken: readonly Box[], { top, bottom }: { top: number, bottom: number },
): { x: number, y: number } | null {
  const n = line.length, need = Math.max(1, Math.round(words / width * n)), step = Math.max(1, Math.round(n / 180))
  let best: { x: number, y: number, score: number } | null = null
  for (let i = step; i + need < n - step; i += step) {
    const part = line.slice(i, i + need), high = Math.min(...part), low = Math.max(...part), y = high - 7
    if (y - 12 < top || low > bottom) continue
    const [x0, x1] = [i / n * width, (i + need) / n * width]
    if (taken.some(box => box.x < x1 && box.x + box.width > x0 && box.y < y + 6 && box.y + box.height > y - 14)) continue
    const score = low - high + Math.abs((x0 + x1) / 2 - width / 4) / width * 50
    if (!best || score < best.score) best = { x: (x0 + x1) / 2, y, score }
  }
  return best && { x: best.x, y: best.y }
}

/** 'ahead', 'to the left', 'behind, to the right': a direction as seen from the start. */
export function directionWord(relative: number): string {
  const angle = wrapAngle(relative), size = Math.abs(angle)
  const side = angle > 0 ? 'left' : 'right'
  if (size <= 15) return 'ahead'
  if (size >= 165) return 'behind'
  if (size < 60) return `ahead, to the ${side}`
  return size <= 120 ? `to the ${side}` : `behind, to the ${side}`
}

// What the pointer meets, worked out on the shapes themselves instead of on triangles: exact for round
// things, independent of the look, and a few microseconds for hundreds of objects. The rules are those
// of the Stage (./stage.ts): what is hidden or locked is not offered here in the first place; a cut wall
// is only its stump, so what stood behind it can be reached; a zone counts where no object is in front.
//
// Thin things get a margin of a few pixels. A wall 1 cm thick is two pixels wide in a plan of a large
// maze; the pointer then takes it, not the floor beside it, as long as nothing hides it there. Plain
// numbers: runs in Node.
import type { Vec2, Vec3 } from '../../experiment/types.ts'
import { hullOf } from '../analysis/outline.ts'
import type { Ref } from '../core/refs.ts'
import type { Body } from './bodies.ts'
import { FORM, outlinePoints, ownPlace, ownWay, pointOf } from './bodies.ts'
import type { Rect } from './placement.ts'
import type { Hit } from './stage.ts'

/** What picking has to know of the camera. */
export interface Lens {
  project(p: Readonly<Vec3>): { x: number, y: number, depth: number } | null
  pixelSize(p: Readonly<Vec3>): number
}

export interface Line {
  origin: Readonly<Vec3>
  /** Unit length. */
  direction: Readonly<Vec3>
}

export interface ObjectTarget {
  ref: Ref
  /** As it is drawn: of a cut wall its stump. */
  body: Body
}

export interface SpawnTarget {
  ref: Ref
  /** The animal's body. */
  body: Body
  /** The arrow on the floor, corner by corner [x, z], and its height. */
  arrow: readonly Vec2[]
  height: number
}

export interface LightTarget {
  ref: Ref
  at: Readonly<Vec3>
}

export interface Targets {
  objects: readonly ObjectTarget[]
  zones: readonly ObjectTarget[]
  spawns: readonly SpawnTarget[]
  lights: readonly LightTarget[]
}

/** Half the width that anything can be grasped with, CSS pixels. */
const GRASP = 5
/** Radius of a light's sign, CSS pixels. */
const SIGN = 9

/** A place on something, and which way its surface faces there. */
type Meeting = Omit<Hit, 'ref'>

/** Where a line meets a body first, seen from outside; `grow` widens it by that many cm on every side. */
export function meet(body: Body, line: Line, grow = 0): Meeting | null {
  const { half } = body, { round, flat } = FORM[body.kind]
  const o = ownPlace(body, line.origin), d = ownWay(body, line.direction)
  let enters = -Infinity, leaves = Infinity
  let normal: Vec3 = [0, 0, 0]
  if (round.length) {
    const r = half[0] + grow
    let a = 0, b = 0, c = -r * r
    for (const k of round) {
      a += d[k] * d[k]
      b += o[k] * d[k]
      c += o[k] * o[k]
    }
    const root = b * b - a * c
    if (a > 1e-12 ? root < 0 : c > 0) return null
    if (a > 1e-12) {
      [enters, leaves] = [(-b - Math.sqrt(root)) / a, (-b + Math.sqrt(root)) / a]
      for (const k of round) normal[k] = (o[k] + enters * d[k]) / r
    }
  }
  for (const k of flat) {
    const h = half[k] + grow
    if (Math.abs(d[k]) < 1e-12) {
      if (Math.abs(o[k]) > h) return null
      continue
    }
    const side = d[k] > 0 ? -1 : 1, t = (side * h - o[k]) / d[k]
    if (t > enters) {
      enters = t
      normal = [0, 0, 0]
      normal[k] = side
    }
    leaves = Math.min(leaves, (-side * h - o[k]) / d[k])
  }
  if (enters > leaves || !(enters > 0)) return null
  const local: Vec3 = [o[0] + enters * d[0], o[1] + enters * d[1], o[2] + enters * d[2]]
  if (grow > 0) {
    // On the body itself, not on the margin around it
    const shrink = Math.min(1, half[0] / Math.hypot(...round.map(k => local[k])))
    for (const k of round) local[k] *= shrink
    for (const k of flat) local[k] = Math.max(-half[k], Math.min(half[k], local[k]))
  }
  const turned = { center: [0, 0, 0] as const, matrix: body.matrix }
  return { distance: enters, point: pointOf(body, ...local), normal: pointOf(turned, ...normal) }
}

/** How far a place on the plate is from a convex outline, CSS pixels; 0 in it. */
export function awayFrom(outline: readonly Vec2[], x: number, y: number): number {
  let isIn = outline.length > 2, least = Infinity
  outline.forEach(([ax, ay], i) => {
    const [bx, by] = outline[(i + 1) % outline.length]!, [dx, dy] = [bx - ax, by - ay]
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)))
    least = Math.min(least, Math.hypot(ax + dx * t - x, ay + dy * t - y))
    isIn &&= dx * (y - ay) - dy * (x - ax) >= 0
  })
  return isIn ? 0 : least
}

/** A body's outline on the plate; null if part of it is behind the camera. */
export function silhouette(body: Body, lens: Lens): Vec2[] | null {
  const places = outlinePoints(body).map(p => lens.project(p))
  return places.every(p => p !== null) ? hullOf(places.map((p): Vec2 => [p.x, p.y])) : null
}

/** The width of a convex outline where it is narrowest. */
export function narrowest(outline: readonly Vec2[]): number {
  if (outline.length < 3) return 0
  let least = Infinity
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length < 1e-9) continue
    let most = 0
    for (const p of outline) {
      most = Math.max(most, Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / length)
    }
    least = Math.min(least, most)
  }
  return least
}

function insidePolygon(points: readonly Vec2[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [ax, az] = points[i]!, [bx, bz] = points[j]!
    if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside
  }
  return inside
}

function meetSpawn({ body, arrow, height }: SpawnTarget, line: Line, lens: Lens): Meeting | null {
  const grow = Math.max(0, GRASP * lens.pixelSize(body.center) - body.half[0])
  const onBody = meet(body, line, grow)
  const { origin: o, direction: d } = line, t = Math.abs(d[1]) > 1e-9 ? (height - o[1]) / d[1] : -1
  if (t > 0 && (!onBody || t < onBody.distance)) {
    const [x, z] = [o[0] + t * d[0], o[2] + t * d[2]]
    if (insidePolygon(arrow, x, z)) return { distance: t, point: [x, height, z], normal: [0, 1, 0] }
  }
  return onBody
}

/** The first of some things that a line meets, nearer than a limit. */
function firstOf<T extends { ref: Ref }>(
  things: readonly T[], limit: number, meeting: (thing: T) => Meeting | null,
): Hit | null {
  let first: Hit | null = null
  for (const thing of things) {
    const m = meeting(thing)
    if (m && m.distance < (first?.distance ?? limit)) first = { ref: thing.ref, ...m }
  }
  return first
}

/** The sign of a light at a place of the plate. */
function signAt(
  { direction: d }: Line, x: number, y: number, lights: readonly LightTarget[], lens: Lens,
): Hit | null {
  let sign: Hit | null = null, off = SIGN + 1
  for (const { ref, at } of lights) {
    const place = lens.project(at), away = place ? Math.hypot(place.x - x, place.y - y) : Infinity
    if (!place || away > off) continue
    off = away
    sign = { ref, distance: place.depth, point: [...at], normal: [-d[0], -d[1], -d[2]] }
  }
  return sign
}

/** Something thin close to a place of the plate, not hidden there by what the line strikes, if that is wide. */
function thinAt(
  line: Line, x: number, y: number, objects: readonly ObjectTarget[], struck: Hit | null, lens: Lens,
): Hit | null {
  const widthOf = (body: Body) => {
    const outline = silhouette(body, lens)
    return outline && narrowest(outline)
  }
  const wide = struck ? widthOf(objects.find(({ ref }) => ref === struck.ref)!.body) : Infinity
  if (!wide || wide <= 3 * GRASP) return null
  let thin: Hit | null = null, least = Infinity
  for (const { ref, body } of objects) {
    const near = ref === struck?.ref ? null : meet(body, line, GRASP * lens.pixelSize(body.center))
    if (!near || near.distance > (struck?.distance ?? Infinity)) continue
    const width = widthOf(body) ?? Infinity
    if (width >= 2 * GRASP) continue
    const at = lens.project(near.point), away = at ? Math.hypot(at.x - x, at.y - y) : Infinity
    if (away > GRASP - width / 2 + 0.5 || away >= least) continue
    least = away
    thin = { ref, ...near }
  }
  return thin
}

/**
 * The thing a line meets first by the rules above; x and y are the pointer's place on the plate. `through`: a
 * zone gives way to an object behind it.
 */
export function pickAt(
  line: Line, x: number, y: number, targets: Targets, lens: Lens, { through = false } = {},
): Hit | null {
  // A light's sign lies over the drawing
  const sign = signAt(line, x, y, targets.lights, lens)
  if (sign) return sign
  const struck = firstOf(targets.objects, Infinity, ({ body }) => meet(body, line))
  // Something thin is meant rather than what lies beside it
  const object = thinAt(line, x, y, targets.objects, struck, lens) ?? struck, depth = object?.distance ?? Infinity
  const spawn = firstOf(targets.spawns, depth + 0.05, target => meetSpawn(target, line, lens))
  if (spawn || (through && object)) return spawn ?? object
  return firstOf(targets.zones, depth - 1e-6, ({ body }) => meet(body, line)) ?? object
}

/** Whether a convex outline, or a stroke, and an upright rectangle have a point in common. */
export function meetsRectangle(outline: readonly Vec2[], { x0, y0, x1, y1 }: Rect): boolean {
  if (!outline.length) return false
  const xs = outline.map(p => p[0]), ys = outline.map(p => p[1])
  if (Math.max(...xs) < x0 || Math.min(...xs) > x1 || Math.max(...ys) < y0 || Math.min(...ys) > y1) return false
  // Two convex shapes are apart exactly if a side of one of them has the other wholly beyond it
  const corners: Vec2[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  return !outline.some((a, i) => {
    const b = outline[(i + 1) % outline.length]!
    return corners.every(p => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]) < 0)
  })
}

/** Everything whose outline on the plate lies in a rectangle, wholly or in part. */
export function pickRectangle(targets: Targets, lens: Lens, frame: Rect, whole: boolean): Ref[] {
  const inside = ([x, y]: Vec2) => x >= frame.x0 && x <= frame.x1 && y >= frame.y0 && y <= frame.y1
  const bodies = [...targets.objects, ...targets.zones, ...targets.spawns].filter(({ body }) => {
    const outline = silhouette(body, lens)
    return outline && (whole ? outline.every(inside) : meetsRectangle(outline, frame))
  })
  const lights = targets.lights.filter(({ at }) => {
    const place = lens.project(at)
    return place && inside([place.x, place.y])
  })
  return [...bodies, ...lights].map(({ ref }) => ref)
}

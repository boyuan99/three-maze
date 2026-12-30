// A world as a small model on a table, for the photograph of a ready-made design (./picture.ts): which
// shapes belong to it, which of their faces the animal sees and which are only the back of a wall, how
// low the walls are cut that stand between the camera and the floor behind them, and the floors without
// what lies outside the walls. Numbers only, taken from the compiled world and its walkable map
// (src/designer/analysis); the drawing is ./picture.ts's.
//
// The faces the animal sees keep their materials. All others (backs, the tops of walls it cannot look
// over, cuts, the edges of the floor) are plain card, as in an architect's model: what is printed on them
// in the file is seen by nobody, and shown here it would hide what matters.
//
// Walls are cut as an architect would cut them, not each for itself: all that stand inside the maze at
// one height, and all that close it towards the camera at one height. What stands free in a field, such
// as an object, is no wall and stays whole.
import type { CompiledExperiment, CompiledPrimitive, Vec2, Vec3 } from '../../../src/compiler/ir.ts'
import type { Id } from '../../../src/experiment/types.ts'
import { DEFAULT_RIG, planDrawing, walkableMap } from '../../../src/designer/analysis/index.ts'
import { clipLine, distanceTo, gapBetween, unite } from '../../../src/designer/analysis/outline.ts'
import type { Bounds, Outline } from '../../../src/designer/analysis/outline.ts'
import { solidOf } from '../../../src/designer/analysis/solids.ts'
import type { PictureOptions } from '../types.ts'

/** A shape of the model. */
export interface Part {
  /** The shape as it is drawn, a cut wall with its lower height. */
  primitive: CompiledPrimitive
  /**
   * Which of its faces the animal sees. A box: in the order +x, -x, +y, -y, +z, -z. A cylinder: its side
   * in SECTORS parts, from +x toward +z, then its top. Others: the whole.
   */
  seen: boolean[]
  /** What is left of its height, 0 to 1: an image without a period must be cut, not squeezed. */
  share: number
}

/** A floor inside the walls. */
export interface Floor {
  primitive: CompiledPrimitive
  /** Rings of points round it, and the other way round its holes. */
  parts: Vec2[][]
  top: number
  bottom: number
}

export interface Model {
  parts: Part[]
  floors: Floor[]
  /** Upright blocks of card under the walls, down to the underside of the floor. */
  feet: Array<{ outline: Outline, bottom: number, top: number }>
  /** The lowest height of anything: that of the table. */
  table: number
}

/** Into how many parts the side of a cylinder is divided: a post in a corner is seen from one side only. */
export const SECTORS = 24

/** The lowest a cut wall is left, cm: a line on the plan with a little height. */
const STUMP = 0.9
/** How much of the floor behind it a wall may hide, as a share of the way to the next wall. */
const HIDDEN = 0.3
/** A wall that may keep more than this share of its height keeps it all. */
const NEARLY_ALL = 0.8
/** How far off a face one looks for the floor, cm: a little more than the agent keeps off a wall. */
const OFF = 0.75
/** A wall ends the floor behind another if it stands within this, cm. */
const GAP = 1.6
/** Shapes nearer to each other than this touch, cm. */
const TOUCH = 0.3
/** What stands free and is smaller than this, cm, is a thing in the maze and not a part of it. */
const THING = 24
/** Two walls in one line are one if no more than this lies between them, cm: another one that ends there. */
const ACROSS = 2.5
/** The plan's floors end somewhere under the walls; so much less, cm, and none looks out behind them. */
const DRAWN_IN = 0.25
/** Behind a thin round wall one does all the same, in steps of the plan's raster: up to so far off, cm. */
const RASTER = 2

/** The floor the animal has, by its walkable map. */
interface Ground {
  isFloor(x: number, z: number): boolean
  /** Height of the feet there. */
  feetAt(x: number, z: number): number
}

interface Standing {
  part: Part
  outline: Outline
  bounds: Bounds
  bottom: number
  top: number
  /** Which of its sides have floor before them (sidesOf()). */
  near: boolean[]
  /** Height of the floor beside it; -Infinity without one. */
  foot: number
  /**
   * wall: higher than the eye, with floor beside it. thing: stands free, or is no wall. post: goes with
   * the walls it stands at, in a corner or filling the space between two of them.
   */
  role: 'wall' | 'thing' | 'post'
  /** Not one of the walls that close the maze: a wall between two corridors, or a block one can go round. */
  inside: boolean
}

const isBox = ({ part }: Standing) => part.primitive.shape.kind === 'box'

export function modelOf(ir: CompiledExperiment, options: PictureOptions, camera: Vec3): Model {
  const { world } = ir, map = walkableMap(ir, DEFAULT_RIG, { from: Object.keys(world.spawns) })
  const ground: Ground = {
    isFloor: (x, z) => ['reachable', 'edge'].includes(map.stateAt(x, z).state),
    feetAt: (x, z) => map.stateAt(x, z).feet ?? 0,
  }
  const isVisible = ({ material: id }: CompiledPrimitive) => id === null || world.materials[id]!.opacity > 0
  const shapes = world.primitives.filter(p => isVisible(p) && !isNamed(p, options.without))

  const floors = floorsOf(ir, shapes), drawn = new Set(floors.map(floor => floor.primitive.id))
  const others = shapes.filter(shape => !drawn.has(shape.id))
  const standing = others.flatMap(shape => standingOf(shape, ground) ?? [])
  const flat = others.filter(shape => shape.shape.kind === 'plane')
  giveRoles(standing)

  const cuts = cutWalls(standing, options, camera, ground)
  // What bridges a gap between cut walls, over a door, is gone with their upper parts
  const isOverDoor = (s: Standing) => !cuts.has(s) && s.role !== 'post' && isBox(s)
    && [...cuts].some(([wall, top]) => s.bottom > top - 0.1 && linesOf([wall, s]).length === 1)
  const left = standing.filter(s => !isOverDoor(s))
  for (const [s, top] of cuts) {
    s.part = cutPart(s.part, top - s.bottom)
    s.top = top
  }

  // Under things the floor goes on: the plan leaves a hole there, and under a ball one would see it
  const things = left.filter(s => s.role === 'thing' && s.near.includes(true))
  const isUnderThings = (ring: Vec2[]) =>
    turnOf(ring) < 0 && ring.every(([x, z]) => things.some(s => distanceTo(s.outline, x, z) < TOUCH))
  for (const floor of floors) {
    floor.parts = floor.parts.filter(ring => !isUnderThings(ring)).map(ring => underWalls(ring, left))
  }

  const table = Math.min(...floors.map(f => f.bottom), ...left.map(s => s.bottom), Infinity)
  const isOnFloor = ({ bottom }: Standing) =>
    bottom > table + 1e-3 && floors.some(floor => Math.abs(floor.top - bottom) < 0.2)
  // What stands outside, as high as the floor in there, has no floor under it here, but the table
  const outside = left.filter(s => s.role === 'thing' && !s.near.includes(true) && isOnFloor(s))
  for (const s of outside) s.part = rooted(s.part, s.bottom - table)
  return {
    parts: [...left.map(s => s.part), ...flat.flatMap(shape => panelOn(shape, [...cuts.keys()]))],
    floors,
    feet: left.filter(s => !things.includes(s) && !outside.includes(s) && isOnFloor(s))
      .map(({ outline, bottom }) => ({ outline, bottom: table, top: Math.max(0, bottom) })),
    table: table === Infinity ? 0 : table,
  }
}

const isNamed = ({ id, groups }: CompiledPrimitive, names: readonly Id[] = []): boolean =>
  names.includes(id) || groups.some(group => names.includes(group))

// ---- what there is ----

/** The floors as the plan has them: only their part inside the walls. */
function floorsOf(ir: CompiledExperiment, shapes: readonly CompiledPrimitive[]): Floor[] {
  return planDrawing(ir, { dimensions: false }).shapes.flatMap(({ id, role, parts }): Floor[] => {
    const primitive = shapes.find(p => p.id === id), solid = primitive && solidOf(primitive)
    if (role !== 'floor' || !parts?.length || !solid || primitive.shape.kind !== 'box') return []
    const { outline, top, bottom } = solid
    return [{ primitive, parts: parts.map(ring => drawnIn(ring, outline)), top, bottom }]
  })
}

/** A shape with volume, and the floor round it; null for a panel. Its role is not settled yet. */
function standingOf(primitive: CompiledPrimitive, { isFloor, feetAt }: Ground): Standing | null {
  const solid = primitive.shape.kind === 'plane' ? null : solidOf(primitive)
  if (!solid) return null
  const { outline, bounds, bottom, top } = solid
  const sides = sidesOf(primitive, outline)
    .map(points => points.filter(point => isFloor(...point)).map(point => feetAt(...point)))
  const near = sides.map(feet => feet.some(h => h < top - 1e-3 && h + DEFAULT_RIG.bodyTop > bottom))
  const foot = Math.max(...sides.flat(), -Infinity)
  const isWall = near.includes(true) && primitive.solid && top > foot + DEFAULT_RIG.eyeHeight
  const part: Part = { primitive, seen: facesOf(primitive, near, !isWall), share: 1 }
  return { part, outline, bounds, bottom, top, near, foot, role: isWall ? 'wall' : 'thing', inside: false }
}

/** Tells apart walls, posts and things, by what hangs together and what of it stands free. */
function giveRoles(standing: readonly Standing[]): void {
  if (!standing.length) return
  const all = standing.map(s => s.bounds).reduce(unite)
  for (const block of joined(standing)) {
    const { x0, x1, z0, z1 } = block.map(s => s.bounds).reduce(unite)
    const isFree = x0 > all.x0 + 0.5 && x1 < all.x1 - 0.5 && z0 > all.z0 + 0.5 && z1 < all.z1 - 0.5
    const walls = block.filter(s => s.role === 'wall')
    if (Math.max(x1 - x0, z1 - z0) <= THING && (isFree || !walls.length)) {
      for (const s of block) {
        s.role = 'thing'
        s.part.seen = s.part.seen.map(() => true)
      }
      continue
    }
    for (const s of block) {
      s.inside = isFree || isBetween(s)
      // As high as a wall it stands at, or nearly. What hangs on a wall is no post, nor is a tree behind it
      const isPost = s.role !== 'wall' && walls.some(wall => touch(s, wall)
        && s.bottom < wall.bottom + 0.25 * (wall.top - wall.bottom) && s.top > (wall.bottom + wall.top) / 2)
      if (!isPost) continue
      s.role = 'post'
      if (!s.near.includes(true)) s.part.seen = s.part.seen.map(() => false)
    }
  }
}

const touch = (a: Standing, b: Standing) =>
  a !== b && a.bottom < b.top + 1e-3 && b.bottom < a.top + 1e-3 && gapBetween(a.outline, b.outline) <= TOUCH

/** Divides a list into groups of what is linked to one another, directly or through others. */
function grouped<T>(list: readonly T[], isLinked: (a: T, b: T) => boolean): T[][] {
  const left = new Set(list), groups: T[][] = []
  for (const first of list) {
    if (!left.delete(first)) continue
    const group = [first]
    for (let i = 0; i < group.length; i++) {
      for (const other of left) {
        if (!isLinked(group[i]!, other)) continue
        left.delete(other)
        group.push(other)
      }
    }
    groups.push(group)
  }
  return groups
}

/** The shapes in groups that hang together. */
const joined = (standing: readonly Standing[]): Standing[][] => grouped(standing, touch)

/** Walls in one line, also where another one meets them: cut or not, they look like one. */
const linesOf = (walls: readonly Standing[]): Standing[][] => grouped(walls, (a, b) => {
  const p = lineOf(a), q = lineOf(b)
  if (!p || !q || Math.abs(p.ux * q.uz - p.uz * q.ux) > 1e-3) return false
  return Math.abs((q.x - p.x) * p.uz - (q.z - p.z) * p.ux) < 0.05 && gapBetween(a.outline, b.outline) <= ACROSS
})

/** The middle line of a wall: a point, a unit vector, half its length; null for a round one. */
function lineOf({ outline }: Pick<Standing, 'outline'>) {
  if (outline.kind !== 'rect') return null
  const { x, z, ux, uz, hu, hv } = outline
  return hu >= hv ? { x, z, ux, uz, half: hu } : { x, z, ux: -uz, uz: ux, half: hv }
}

const lengthOf = (walls: readonly Standing[]): number =>
  walls.reduce((sum, wall) => sum + 2 * (lineOf(wall)?.half ?? 0), 0)

/** A wall with floor before both of its long sides. */
function isBetween({ outline, near }: Standing): boolean {
  if (outline.kind !== 'rect') return false
  return outline.hu >= outline.hv ? near[2]! && near[3]! : near[0]! && near[1]!
}

/**
 * Points just off the sides of a shape, side by side: for a box in the order +x, -x, +z, -z of its own
 * axes, for a round one one point for each of its sectors.
 */
function sidesOf({ shape }: CompiledPrimitive, outline: Outline): Vec2[][] {
  if (outline.kind === 'disc') {
    return Array.from({ length: SECTORS }, (_, i): Vec2[] => {
      const angle = (2 * Math.PI * i) / SECTORS, r = outline.r + OFF
      return [[outline.x + r * Math.cos(angle), outline.z + r * Math.sin(angle)]]
    })
  }
  if (outline.kind === 'polygon' || shape.kind !== 'box') return [[]]
  const { x, z, ux, uz, hu, hv } = outline
  const side = (nu: number, nv: number): Vec2[] => {
    const half = nu ? hv : hu, count = Math.max(3, Math.min(60, Math.ceil(half * 2)))
    return Array.from({ length: count }, (_, i): Vec2 => {
      const s = half * ((2 * (i + 0.5)) / count - 1)
      const u = nu ? nu * (hu + OFF) : s, v = nv ? nv * (hv + OFF) : s
      return [x + u * ux - v * uz, z + u * uz + v * ux]
    })
  }
  return [side(1, 0), side(-1, 0), side(0, 1), side(0, -1)]
}

/** The faces drawn in their material: those with floor before them; all of a thing that stands far from any. */
function facesOf({ shape, rotation }: CompiledPrimitive, near: boolean[], top: boolean): boolean[] {
  const isApart = !near.includes(true) || Math.abs(rotation[0]) + Math.abs(rotation[2]) > 1e-6
  const all = (count: number) => Array<boolean>(count).fill(true)
  switch (shape.kind) {
    case 'box': return isApart ? all(6) : [near[0]!, near[1]!, top, false, near[2]!, near[3]!]
    case 'cylinder': return isApart || top ? all(SECTORS + 1) : [...near, false]
    default: return all(1)
  }
}

// ---- floors ----

/** Positive for a ring round a floor, negative for one round a hole in it. */
export const turnOf = (ring: readonly Vec2[]): number => ring.reduce((sum, [x, z], i) => {
  const [nx, nz] = ring[(i + 1) % ring.length]!
  return sum + (x * nz - nx * z) / 2
}, 0)

/** A ring round a floor drawn in a little, but for its corners on the edge of the floor's own shape. */
function drawnIn(ring: readonly Vec2[], own: Outline): Vec2[] {
  const n = ring.length
  /** The unit vector off the floor, for the edge from corner i to the next. */
  const off = (i: number): Vec2 => {
    const [ax, az] = ring[(i + n) % n]!, [bx, bz] = ring[(i + 1) % n]!
    const length = Math.hypot(bx - ax, bz - az) || 1
    return [(bz - az) / length, (ax - bx) / length]
  }
  return ring.map(([x, z], i): Vec2 => {
    if (distanceTo(own, x, z) > -0.02) return [x, z]
    const [px, pz] = off(i - 1), [qx, qz] = off(i), by = DRAWN_IN / Math.max(0.3, 1 + px * qx + pz * qz)
    return [x - by * (px + qx), z - by * (pz + qz)]
  })
}

/** A ring round a floor, with the corners that look out behind a wall put back under the middle of it. */
function underWalls(ring: Vec2[], standing: readonly Standing[]): Vec2[] {
  if (turnOf(ring) < 0) return ring
  return ring.map(([x, z]): Vec2 => {
    let away = RASTER, wall: Standing | null = null
    for (const s of standing) {
      const distance = distanceTo(s.outline, x, z)
      if (distance <= 0) return [x, z]
      if (distance < away && lineOf(s)) [away, wall] = [distance, s]
    }
    if (!wall) return [x, z]
    const line = lineOf(wall)!, along = (x - line.x) * line.ux + (z - line.z) * line.uz
    const s = Math.max(-line.half, Math.min(line.half, along))
    return [line.x + s * line.ux, line.z + s * line.uz]
  })
}

/** The same thing reaching so much farther down, cm; a ball lies that much lower. */
function rooted({ primitive, ...part }: Part, by: number): Part {
  const { shape, position: [x, y, z] } = primitive
  const now = (shape: CompiledPrimitive['shape'], down: number): Part =>
    ({ ...part, primitive: { ...primitive, shape, position: [x, y - down, z] } })
  switch (shape.kind) {
    case 'box': return now({ kind: 'box', size: [shape.size[0], shape.size[1] + by, shape.size[2]] }, by / 2)
    case 'cylinder': return now({ ...shape, height: shape.height + by }, by / 2)
    default: return now(shape, by)
  }
}

// ---- cuts ----

/** At which height each wall is cut that is cut, and each post that goes with it. */
function cutWalls(
  standing: readonly Standing[], options: PictureOptions, camera: Vec3, ground: Ground,
): Map<Standing, number> {
  const cuts = new Map<Standing, number>(), isKept = (s: Standing) => isNamed(s.part.primitive, options.keep)
  const walls = standing.filter(s => s.role === 'wall' && isBox(s) && !isKept(s))
  for (const inside of [true, false]) {
    const group = walls.filter(s => s.inside === inside)
    const rooms = new Map(group.map(s => [s, options.cut ?? roomFor(s, camera, ground)]))
    const hiding = group.filter(s => rooms.get(s)! < Infinity)
    const inTheWay = hiding.filter(s => rooms.get(s)! < NEARLY_ALL * (s.top - s.foot))
    // Where most of the walls hide little, as round a wide arena, the few at its corners stay as they are
    // too. Otherwise every wall that hides anything is cut, and the near side of the maze is of one height
    if (!inTheWay.length || lengthOf(inTheWay) < 0.3 * lengthOf(hiding)) continue
    const least = inTheWay.map(s => rooms.get(s)!).sort((a, b) => a - b)
    const height = Math.max(STUMP, least[Math.floor(least.length / 2)]!)
    for (const line of inside ? [group] : linesOf(group)) {
      if (!inside && lengthOf(line.filter(s => hiding.includes(s))) < 0.5 * lengthOf(line)) continue
      for (const s of line) if (s.foot + height < s.top) cuts.set(s, s.foot + height)
    }
  }
  for (const s of standing) {
    if (s.role === 'thing' || cuts.has(s) || (s.role === 'wall' && isBox(s)) || isKept(s)) continue
    const beside = standing.filter(other => other.role === 'wall' && isBox(other) && touch(s, other))
    if (!beside.length || !beside.every(wall => cuts.has(wall))) continue
    cuts.set(s, Math.max(...beside.map(wall => cuts.get(wall)!)))
  }
  return cuts
}

/**
 * The height a wall may keep so that the floor behind it, as the camera sees it, is hidden by a part only;
 * Infinity for a wall that hides next to nothing.
 */
function roomFor(wall: Standing, camera: Vec3, { isFloor }: Ground): number {
  const line = lineOf(wall)
  if (!line) return Infinity
  const { x, z, ux, uz, half } = line, heights: number[] = []
  const count = Math.max(4, Math.min(80, Math.ceil(2 * half)))
  for (let i = 0; i < count; i++) {
    const s = half * ((2 * (i + 0.5)) / count - 1), px = x + s * ux, pz = z + s * uz
    const away = Math.hypot(px - camera[0], pz - camera[2])
    const vx = (px - camera[0]) / away, vz = (pz - camera[2]) / away
    // From the far side of the wall on, as long as there is floor; along a wall the way off it is longer
    const from = clipLine(wall.outline, px, pz, vx, vz)?.[1] ?? 0
    const gap = GAP / Math.max(0.05, Math.abs(vz * ux - vx * uz))
    let end = 0
    for (let t = 0.25; t <= end + gap; t += 0.25) {
      if (isFloor(px + (from + t) * vx, pz + (from + t) * vz)) end = t
    }
    if (end > 1.5) heights.push((HIDDEN * end * (camera[1] - wall.foot)) / away)
  }
  if (heights.length < 0.2 * count) return Infinity
  return heights.sort((a, b) => a - b)[Math.floor(heights.length / 2)]!
}

/** The lower part of an upright shape, `height` cm of it. */
function cutPart({ primitive, seen }: Part, height: number): Part {
  const { shape, position: [x, y, z] } = primitive
  /** The shape that is left of one `whole` high; `top` is the face that is cut away. */
  const lower = (whole: number, cut: CompiledPrimitive['shape'], top = -1): Part => ({
    primitive: { ...primitive, shape: cut, position: [x, y - whole / 2 + height / 2, z] },
    seen: seen.map((isSeen, face) => isSeen && face !== top), share: height / whole,
  })
  switch (shape.kind) {
    case 'box': return lower(shape.size[1], { kind: 'box', size: [shape.size[0], height, shape.size[2]] }, 2)
    case 'cylinder': return lower(shape.height, { ...shape, height }, SECTORS)
    case 'plane': return lower(shape.size[1], { kind: 'plane', size: [shape.size[0], height] })
    case 'sphere': return { primitive, seen, share: 1 }
  }
}

/** A panel, cut or gone with the wall it hangs on. */
function panelOn(primitive: CompiledPrimitive, cut: readonly Standing[]): Part[] {
  const { shape, position: [x, y, z] } = primitive, part: Part = { primitive, seen: [true], share: 1 }
  const wall = cut.find(({ outline }) => distanceTo(outline, x, z) < 0.4)
  if (!wall || shape.kind !== 'plane') return [part]
  const height = shape.size[1], room = wall.top - (y - height / 2)
  return room <= 0.2 ? [] : room >= height ? [part] : [cutPart(part, room)]
}

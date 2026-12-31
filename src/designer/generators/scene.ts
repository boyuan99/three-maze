// The building blocks the mazes share: floors, walls that close their corners, posts, zones, and the
// materials, textures and image files of their looks.
//
// How things stand, so that no two visible faces lie in one plane and nothing can be seen through:
// - Floors are boxes with their top at 0, and walls stand on them. The floor reaches under the walls
//   to their outer faces at least, so there is no seam at the foot of a wall.
// - A wall is named by its inner face, the one the corridor's length and width are measured from; its
//   body lies behind that face. Seen from inside, each wall starts exactly at the corner on its left,
//   where its texture starts too, and gives way at the corner on its right: there it either runs on
//   by one wall thickness, to fill the corner behind the next wall, or stops short by one, where the
//   corner juts into the corridor and belongs to the next wall. So of two walls at a corner exactly
//   one fills it, their tops do not overlap, and all patterns start at a corner.
// - Boxes cannot fill a corner that is not square. A post, a cylinder, stands in it: as high as the
//   walls and sunk a little into the floor, so that it shares no plane with them either. Where the
//   corner juts into the corridor, the post rounds it off, flush with both walls (roundedCorner()).
//   Where it points away and the walls only touch along an edge, it stands behind them
//   (backedCorner()): without it, rendered from inside, single pixels of the background show through.
//
// ADR-0001 R5: everything here is an upright box, a wall or an upright cylinder; the compiler splits
// walls over 40 cm. Coordinates are rounded to a micrometre (1e-4 cm), the digits an editor shows.
import type {
  AssetPath, BoxNode, Color, CylinderNode, GroupNode, Id, SceneNode, Spawn, Vec2, Vec3, WallNode, Zone,
} from '../../experiment/types.ts'
import { uniqueIds } from './ids.ts'
import { checkPattern, patternName, patternPeriod } from './patterns.ts'
import type { PatternSpec } from './patterns.ts'
import type { GeneratedScene, PlanDimension } from './types.ts'

/**
 * A length as it enters the file: to a micrometre, never -0. Halves go away from 0 on either side, also
 * where the last bit of a sine says otherwise, so the two sides of a maze mirror each other exactly.
 */
export const tidy = (value: number): number =>
  (Math.sign(value) * Math.round(Math.abs(value) * 1e4 + 1e-6)) / 1e4 + 0
/** The same for a limit, which a value cut to it must not exceed: the next micrometre below or above. */
export const tidyDown = (value: number): number => Math.floor(value * 1e4 + 1e-6) / 1e4 + 0
export const tidyUp = (value: number): number => Math.ceil(value * 1e4 - 1e-6) / 1e4 + 0
const tidy2 = ([x, z]: Vec2): Vec2 => [tidy(x), tidy(z)]
const tidy3 = ([x, y, z]: Vec3): Vec3 => [tidy(x), tidy(y), tidy(z)]

/** A rectangle on the floor plan along the axes. */
export interface Rect { x0: number, x1: number, z0: number, z1: number }

export const rect = (x0: number, z0: number, x1: number, z1: number): Rect => ({ x0, x1, z0, z1 })
export const grown = (r: Rect, by: number): Rect =>
  ({ x0: r.x0 - by, x1: r.x1 + by, z0: r.z0 - by, z1: r.z1 + by })

export const group = (id: Id, children: SceneNode[]): GroupNode => ({ type: 'group', id, children })
/** A group turned about the origin: a maze's arm, built along -Z. */
export const turnedGroup = (id: Id, yaw: number, children: SceneNode[]): GroupNode =>
  ({ type: 'group', id, ...(yaw === 0 ? {} : { yaw: tidy(yaw) }), children })

/** A spawn on the floor. */
export const spawnAt = (x: number, z: number, heading = 0): Spawn =>
  ({ position: [tidy(x), 0, tidy(z)], heading })

/**
 * A maze from its own parts and what all mazes have in common: no lights, since every material is
 * unlit, and walls all round, so that `fall` never matters; 'none' is the safer of the two.
 */
export const mazeScene = (
  palette: Palette, background: Color, start: Spawn,
  parts: Pick<GeneratedScene, 'objects' | 'zones' | 'task' | 'dimensions' | 'notes'>,
): GeneratedScene =>
  ({ ...parts, ...palette.looks, spawns: { start }, lights: [], environment: { background }, fall: 'none' })

// ---- looks ----

/** Collects the materials of a scene with the textures and images they need. */
export interface Palette {
  /** Defines a material by its look and gives its id. */
  material(id: Id, look: PatternSpec): Id
  /** What was defined so far: these parts of the GeneratedScene. */
  readonly looks: Pick<GeneratedScene, 'materials' | 'textures' | 'patterns'>
}

type Pattern = Exclude<PatternSpec, { kind: 'plain' }>

/** Direction of a pattern's bars, degrees; null for a pattern without bars. */
const barsOf = (look: Pattern): number | null =>
  (look.kind === 'grating' ? look.orientation ?? 90 : look.kind === 'stripes' ? look.orientation ?? 0 : null)

/** What a texture is called: 'verticalGrating4cm', 'dots25mm'. */
export function textureName(look: Pattern): string {
  const size = look.kind === 'dots' ? look.diameter : look.kind === 'noise' ? look.grain : look.period
  const bars = barsOf(look)
  const measure = Number.isInteger(size) ? `${size}cm` : `${String(tidy(10 * size)).replace('.', '_')}mm`
  if (bars === null) return `${look.kind}${measure}`
  const direction = bars === 90 ? 'vertical' : bars === 0 ? 'level' : 'slanted'
  return `${direction}${look.kind === 'grating' ? 'Grating' : 'Stripes'}${measure}`
}

export function createPalette(): Palette {
  const looks: Palette['looks'] = { materials: {}, textures: {}, patterns: {} }
  const { materials, textures, patterns } = looks
  const texturesByImage = new Map<AssetPath, Id>()
  const freeName = uniqueIds()
  return {
    looks,
    material(id, look) {
      if (look.kind === 'plain') {
        materials[id] = { color: look.color }
        return id
      }
      const image = patternName(look)
      let texture = texturesByImage.get(image)
      if (!texture) {
        texture = freeName(textureName(look))
        texturesByImage.set(image, texture)
        patterns[image] = checkPattern(look).spec
        textures[texture] = { image, period: tidy2(patternPeriod(look)!) }
      }
      materials[id] = { texture }
      return id
    },
  }
}

// ---- floors ----

export const FLOOR_THICKNESS = 1

/** A floor slab under a rectangle, its top at 0. */
export function floorBox(id: Id, { x0, x1, z0, z1 }: Rect, material: Id): BoxNode {
  return {
    type: 'box', id, size: tidy3([x1 - x0, FLOOR_THICKNESS, z1 - z0]),
    position: tidy3([(x0 + x1) / 2, -FLOOR_THICKNESS / 2, (z0 + z1) / 2]), material,
  }
}

/** The lines a floor's edges may lie on, along x and along z. */
export interface FloorLines {
  /** The next line at or beyond a coordinate, away from the axis. */
  outX(x: number): number
  outZ(z: number): number
  /** The smallest rectangle on the lines around another. */
  fit(r: Rect): Rect
}

/** A pattern that repeats after more than this, cm, is not worth a wide rim of floor around the walls. */
const LARGEST_FITTED = 20

/**
 * Where a floor's edges may lie so that its pattern runs on from one slab to the next and is the same
 * on both sides of the axes: on lines one period of the pattern apart, through the axes or midway
 * between, whichever comes closer around the given half width (along x) and half depth (along z). A
 * texture starts at each slab's own corner, so slabs on these lines match. A floor whose pattern does
 * not repeat along the axes, or only after a long way, may end anywhere.
 */
export function floorLines(look: PatternSpec, halfWidth: number, halfDepth: number): FloorLines {
  const repeats = look.kind === 'checker' || (look.kind !== 'plain' && (barsOf(look) ?? 1) % 90 === 0)
  if (look.kind === 'plain' || !repeats || look.period > LARGEST_FITTED) {
    return { outX: x => x, outZ: z => z, fit: r => r }
  }
  const { period } = look
  const beyond = (value: number, shift: number) => Math.ceil((value - shift) / period - 1e-9) * period + shift
  const outward = (half: number) => {
    const shift = beyond(half, 0) <= beyond(half, period / 2) ? 0 : period / 2
    return (value: number) => (value < 0 ? -beyond(-value, shift) : beyond(value, shift))
  }
  const outX = outward(halfWidth), outZ = outward(halfDepth)
  return { outX, outZ, fit: r => ({ x0: outX(r.x0), x1: outX(r.x1), z0: outZ(r.z0), z1: outZ(r.z1) }) }
}

/** One floor slab under a rectangle around the origin, a little larger where its pattern needs it. */
export const floorUnder = (id: Id, r: Rect, look: PatternSpec, material: Id): BoxNode =>
  floorBox(id, floorLines(look, Math.max(-r.x0, r.x1), Math.max(-r.z0, r.z1)).fit(r), material)

// ---- walls ----

export interface WallSize { height: number, thickness: number }

/** A wall along its middle line. */
export function wallOn(id: Id, from: Vec2, to: Vec2, size: WallSize, material: Id): WallNode {
  return {
    type: 'wall', id, from: tidy2(from), to: tidy2(to), height: tidy(size.height),
    ...(size.thickness === 1 ? {} : { thickness: tidy(size.thickness) }), material,
  }
}

/** The wall whose face, seen from the corridor, runs from `left` to `right`; its body lies behind. */
export function wallBehind(id: Id, left: Vec2, right: Vec2, size: WallSize, material: Id): WallNode {
  const dx = right[0] - left[0], dz = right[1] - left[1]
  const length = dx === 0 || dz === 0 ? Math.abs(dx + dz) : Math.hypot(dx, dz)
  if (!(length > 0)) throw new RangeError(`the wall '${id}' has no length`)
  // Behind is to the left of the way from left to right, seen from above
  const bx = (dz / length) * (size.thickness / 2), bz = (-dx / length) * (size.thickness / 2)
  return wallOn(id, [left[0] + bx, left[1] + bz], [right[0] + bx, right[1] + bz], size, material)
}

/** A stretch of a side with its own wall; without a length it takes what the others leave. */
export interface Stretch { id: Id, material: Id, length?: number }

export const stretch = (id: Id, material: Id, length?: number): Stretch => ({ id, material, length })

/**
 * The walls around a region with square corners. `corners` are the region's corners in the order they
 * are passed when walking along its walls with the walls on the left hand: clockwise seen from above
 * around a room, counter-clockwise around a block that stands in one. `sides[i]` are the stretches
 * between corner i and the next, in that order, which is from left to right for who looks at them.
 */
export function wallsAlong(corners: readonly Vec2[], sides: ReadonlyArray<readonly Stretch[]>,
  size: WallSize): Record<Id, WallNode> {
  if (sides.length !== corners.length) throw new RangeError('every side between two corners needs its walls')
  const walls: Record<Id, WallNode> = {}
  corners.forEach((from, i) => {
    const to = corners[(i + 1) % corners.length]!, after = corners[(i + 2) % corners.length]!
    const length = Math.abs(to[0] - from[0]) + Math.abs(to[1] - from[1])
    const along: Vec2 = [Math.sign(to[0] - from[0]), Math.sign(to[1] - from[1])]
    if (Math.abs(along[0]) + Math.abs(along[1]) !== 1) throw new RangeError('the corners must be square')
    // Where the way turns right, the corner behind both walls is empty, and this wall runs on into it.
    // Where it turns left, the corner is the next wall's, and this one stops before it
    const turn = Math.sign(along[0] * (after[1] - to[1]) - along[1] * (after[0] - to[0]))
    const point = (distance: number): Vec2 => [from[0] + along[0] * distance, from[1] + along[1] * distance]
    const stretches = sides[i]!
    const free = length - stretches.reduce((sum, s) => sum + (s.length ?? 0), 0)
    let at = 0
    stretches.forEach(({ id, material, length: own }, k) => {
      const start = at
      at += own ?? free
      const end = at + (k === stretches.length - 1 ? turn * size.thickness : 0)
      if (Object.hasOwn(walls, id)) throw new RangeError(`two walls are called '${id}'`)
      walls[id] = wallBehind(id, point(start), point(end), size, material)
    })
    if (Math.abs(at - length) > 1e-6) throw new RangeError(`side ${i} is ${length} long, its walls ${at}`)
  })
  return walls
}

/** Takes walls out of a set by name, in order, so that every one ends up in a group once. */
export function pick(walls: Record<Id, WallNode>, ...ids: Id[]): WallNode[] {
  return ids.map(id => {
    const wall = walls[id]
    if (!wall) throw new RangeError(`no wall '${id}'`)
    delete walls[id]
    return wall
  })
}

/** How far a post is sunk into the floor, so that neither of its ends is level with the walls' ends. */
const POST_SUNK = 0.1

/** An upright post in a corner that is not square, as high as the walls. */
function post(id: Id, at: Vec2, radius: number, { height }: WallSize, material: Id): CylinderNode {
  return {
    type: 'cylinder', id, radius: tidy(radius), height: tidy(height),
    position: tidy3([at[0], height / 2 - POST_SUNK, at[1]]), material,
  }
}

/**
 * The post of a corner that juts into the corridor. `at` is where the outer faces of the two walls
 * cross; each wall begins square to that point. A circle of one wall thickness around it touches both
 * inner faces just where they begin, so the corner is rounded off and no passage is made narrower; the
 * post is a hair smaller, so that its side and the walls' faces do not flicker where they touch.
 */
export const roundedCorner = (id: Id, at: Vec2, size: WallSize, material: Id): CylinderNode =>
  post(id, at, 0.97 * size.thickness, size, material)

/**
 * The post behind a corner that points away from the corridor, where two walls touch only along the
 * edges of their inner faces. `corner` is that edge and `outward` the unit vector away from the
 * corridor, midway between the walls. It reaches both walls' ends for turns of up to 120 degrees.
 */
export function backedCorner(
  id: Id, corner: Vec2, outward: Vec2, size: WallSize, material: Id,
): CylinderNode {
  const behind = 0.5 * size.thickness
  const at: Vec2 = [corner[0] + behind * outward[0], corner[1] + behind * outward[1]]
  return post(id, at, 0.45 * size.thickness, size, material)
}

// ---- zones ----

/** The zone's top: the walls' height, but always well over the point that is looked up (feet + 1.15). */
const zoneHeight = (wallHeight: number) => Math.max(wallHeight, 3)

/** A zone over a rectangle of the floor, as high as the walls. */
export function zoneOver({ x0, x1, z0, z1 }: Rect, wallHeight: number): Zone {
  const h = zoneHeight(wallHeight)
  return { position: tidy3([(x0 + x1) / 2, h / 2, (z0 + z1) / 2]), size: tidy3([x1 - x0, h, z1 - z0]) }
}

/** A zone across an arm: from `from` to `to` cm out from the origin in the direction of `yaw`. */
export function zoneInArm(yaw: number, width: number, from: number, to: number, wallHeight: number): Zone {
  const h = zoneHeight(wallHeight)
  const [x, z] = outward(yaw, (from + to) / 2)
  const turn = yaw === 0 ? {} : { yaw: tidy(yaw) }
  return { position: tidy3([x, h / 2, z]), size: tidy3([width, h, to - from]), ...turn }
}

/** The point `distance` cm from the origin in the direction of a heading, and `aside` cm to its right. */
export function outward(yaw: number, distance: number, aside = 0): Vec2 {
  const [c, s] = cosSin(yaw)
  return [-s * distance + c * aside, -c * distance - s * aside]
}

const QUARTER_TURNS: ReadonlyArray<[number, number]> = [[1, 0], [0, 1], [-1, 0], [0, -1]]

/** Cosine and sine of an angle in degrees, exact at quarter turns. */
export function cosSin(degrees: number): [number, number] {
  const quarters = (((degrees / 90) % 4) + 4) % 4
  if (Number.isInteger(quarters)) return QUARTER_TURNS[quarters]!
  const angle = (degrees * Math.PI) / 180
  return [Math.cos(angle), Math.sin(angle)]
}

// ---- the start, and what to tell the author ----

/** How far from the wall behind it an animal starts at the end of a corridor, cm. */
export const START_GAP = 5

/**
 * Whether a pattern ends on a stretch of wall as it began, that is after a whole number of periods.
 * True for a pattern that nobody would expect it of: one without upright edges, or without order.
 */
export function endsAsItBegins(look: PatternSpec, cm: number): boolean {
  if (look.kind === 'plain') return true
  if (!['checker', 'rings', 'triangles'].includes(look.kind) && barsOf(look) !== 90) return true
  const periods = cm / look.period
  return Math.abs(periods - Math.round(periods)) < 1e-6
}

/**
 * A note where the patterns on the two walls of a corridor do not mirror each other. A texture starts
 * at the left end of a face, so on two facing walls it starts at opposite ends; the two are in step if
 * `apart`, the way from the one start to the other along the corridor, is a whole number of periods.
 */
export const phaseNote = (corridor: string, apart: number, look: PatternSpec): string[] =>
  (look.kind === 'plain' || endsAsItBegins(look, apart) ? []
    : [`The patterns on the two walls of ${corridor} do not mirror each other: ${tidy(apart)} cm is not a `
      + `whole number of periods of ${look.period} cm.`])

// ---- dimensions ----

/** A dimension with its length as text, `offset` cm to the right of the way from `from` to `to`. */
export function dimension(from: Vec2, to: Vec2, offset: number): PlanDimension {
  const length = Math.hypot(to[0] - from[0], to[1] - from[1])
  const text = `${Math.round(length * 100) / 100} cm`
  return { from: tidy2(from), to: tidy2(to), text, offset: tidy(offset) }
}

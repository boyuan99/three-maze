// The view cube in numbers: where it stands on the plate, how one sees it, which part of it lies under a
// point, and from where each part looks at the maze. It turns as the maze does and is seen in the same
// slight perspective: as if it were a maze that fills the view. ./cubeDrawing.ts draws it, ./viewCube.ts
// is what one does with it.
//
// Lengths on the cube are in half edges, from its middle, along the axes of the world. Places on the plate
// are CSS pixels right and down of the middle. Plain numbers: runs in Node
// (test/frontend/designer/viewport/cube.test.ts).
import type { Vec2, Vec3 } from '../../experiment/types.ts'
import { bodyOf } from './bodies.ts'
import { FOV } from './camera.ts'
import type { FlatView, Look } from './camera.ts'
import { axesFrom, SMALL_PLATE } from './framing.ts'
import type { Axes } from './framing.ts'
import { meet } from './picking.ts'
import type { Rect } from './placement.ts'
import { along, dot, scale, unit } from './tools/vectors.ts'

export interface Face {
  /** The flat view one gets to by pressing it. */
  view: FlatView
  /** What stands on it. */
  name: string
  /** The way it looks, and what is right and up on it for who stands before it. */
  out: Region
  right: Vec3
  up: Vec3
}

/** The faces. There is no Bottom: the camera never goes under the floor. */
export const FACES: readonly Face[] = [
  { view: 'top', name: 'Top', out: [0, 1, 0], right: [1, 0, 0], up: [0, 0, -1] },
  { view: 'front', name: 'Front', out: [0, 0, 1], right: [1, 0, 0], up: [0, 1, 0] },
  { view: 'back', name: 'Back', out: [0, 0, -1], right: [-1, 0, 0], up: [0, 1, 0] },
  { view: 'left', name: 'Left', out: [-1, 0, 0], right: [0, 0, 1], up: [0, 1, 0] },
  { view: 'right', name: 'Right', out: [1, 0, 0], right: [0, 0, -1], up: [0, 1, 0] },
]

/**
 * A part of the cube that can be pressed, as the way to it from the middle: a face has one part of the
 * three, an edge two, a corner all. What a lower edge or corner would share with the bottom belongs to the
 * rest of it, to the face or to the upright edge above.
 */
export type Region = readonly [x: -1 | 0 | 1, y: 0 | 1, z: -1 | 0 | 1]

/** All of them: five faces, eight edges, four corners. */
export const REGIONS: readonly Region[] = ([-1, 0, 1] as const)
  .flatMap(x => ([0, 1] as const).flatMap(y => ([-1, 0, 1] as const).map((z): Region => [x, y, z])))
  .filter(part => part.some(Boolean))

/** How far the middle part of a face reaches; what is beyond belongs to edges and corners. */
const INNER = 0.54
/** The eye is so far away that the ball around the cube fills the field of view. */
const AWAY = Math.sqrt(3) / Math.sin(FOV / 2)

// ---- on the plate ----

export interface CubePlace {
  /** The middle, CSS pixels from the upper left corner of the plate. */
  x: number
  y: number
  /** Half the side of a face that is seen face on. */
  half: number
  /** What is kept free for the cube, its letters and signs, however it is turned. */
  room: Rect
}

/** The two sizes: half a face, which gives edges on whole pixels, and half the room. */
const LARGE = { half: 26.5, room: 54 }
const SMALL = { half: 19.5, room: 42 }
/**
 * The least plate for the small one. Beside it there have to be the tools and the words that stand below
 * each other on a narrow plate, below it the signs of the legend in two columns.
 */
const LEAST = { width: 290, height: 230 }
/** From the edges of the plate to the room: clear of the words above, CSS pixels. */
const EDGE = { right: 6, top: 42 }

/** Where the cube stands on a plate of this size; null if there is no room for it. */
export function placeCube(width: number, height: number): CubePlace | null {
  if (width < LEAST.width || height < LEAST.height) return null
  const { half, room } = width < SMALL_PLATE.width || height < SMALL_PLATE.height ? SMALL : LARGE
  const x = Math.round(width) - EDGE.right - room, y = EDGE.top + room
  return { x, y, half, room: { x0: x - room, y0: y - room, x1: x + room, y1: y + room } }
}

/** What stands beside the cube to be pressed: a house, a triangle at each side, two curved arrows. */
export const SIGNS = ['home', 'right', 'down', 'left', 'up', 'clockwise', 'anticlockwise'] as const
export type CubeSign = (typeof SIGNS)[number]
export type Side = 'left' | 'right' | 'up' | 'down'

/** Half of the square in which a sign can be pressed, CSS pixels. */
export const REACH = 9

/** The middle of a sign, from the middle of the cube. */
export function signAt(sign: CubeSign, { half, x, y, room }: CubePlace): Vec2 {
  const beside = half + REACH
  const [left, right, top] = [room.x0 - x + REACH, room.x1 - x - REACH, room.y0 - y + REACH]
  switch (sign) {
    case 'home': return [left, top]
    case 'clockwise': return [right, top]
    case 'anticlockwise': return [right - 17, top]
    case 'right': return [beside, 0]
    case 'left': return [-beside, 0]
    case 'down': return [0, beside]
    case 'up': return [0, -beside]
  }
}

// ---- how it is seen ----

/** a, b, c, d, e, f as SVG's matrix() takes them. */
export type Matrix = readonly [number, number, number, number, number, number]

/** The cube as a camera with these axes sees it. */
export interface CubeEye {
  readonly axes: Axes
  at(p: Readonly<Vec3>): Vec2
  /** How squarely one looks at a face: 1 face on, 0 along it, below that it cannot be seen. */
  facing(face: Pick<Face, 'out'>): number
  /**
   * How something small that is drawn flat, x to the right and y down in CSS pixels, lies on a face around
   * a point. On a face seen face on it has its own size.
   */
  flatOn(p: Readonly<Vec3>, right: Readonly<Vec3>, up: Readonly<Vec3>): Matrix
}

/** CSS pixels to the half edge, one half edge ahead of the eye. The nearest face is that much nearer than the middle. */
const sizeAhead = (half: number) => half * (AWAY - 1)

export function eyeOf(axes: Axes, half: number): CubeEye {
  const { right, up, forward } = axes, size = sizeAhead(half)
  const depthOf = (p: Readonly<Vec3>) => AWAY + dot(p, forward)
  return {
    axes,
    at(p) {
      const k = size / depthOf(p)
      return [dot(p, right) * k, -dot(p, up) * k]
    },
    facing: ({ out }) => (-dot(out, forward) * AWAY - 1) / (AWAY - 1),
    flatOn(p, across, upward) {
      const depth = depthOf(p), x = dot(p, right), y = -dot(p, up)
      /** How far the place moves on the plate for a pixel's way on the face. */
      const step = (way: Readonly<Vec3>): Vec2 => {
        const nearer = dot(way, forward) / depth, k = size / depth / half
        return [(dot(way, right) - x * nearer) * k, (-dot(way, up) - y * nearer) * k]
      }
      const [a, b] = step(across), [c, d] = step(upward)
      return [a, b, -c, -d, (x * size) / depth, (y * size) / depth]
    },
  }
}

/** A place on a face: right and up from its middle. */
export const onFace = ({ out, right, up }: Face, a: number, b: number): Vec3 =>
  along(along(out, right, a), up, b)
export const cornersOf = (face: Face): Vec3[] =>
  [onFace(face, -1, 1), onFace(face, 1, 1), onFace(face, 1, -1), onFace(face, -1, -1)]

/**
 * Which quarter turn of the word on the top face reads best for a camera: with this one its up is within an
 * eighth of a turn of the picture's. The one it had is kept a little beyond that, so that the word does not
 * go to and fro in a view across the corner.
 */
export function topTurn(yaw: number, before: number): number {
  const quarters = yaw / (Math.PI / 2), off = Math.abs(quarters - before) % 4
  return Math.min(off, 4 - off) < 0.6 ? before : ((Math.round(quarters) % 4) + 4) % 4
}

// ---- its axes ----

/**
 * They run along the edges from the corner at the left, below and behind. Of each one sees what is beside
 * the cube: a short line where it comes out from behind it, and its letter as far from there, CSS pixels.
 * One that is seen shorter than this share of its length, almost from its end, says nothing.
 */
const CORNER: Vec3 = [-1, -1, -1]
const AXIS = { line: 4.5, letter: 11, from: 0.3, to: 0.36 }
/** Half of the room of a letter, which the cube must not cut, CSS pixels. */
export const LETTER = { width: 4.5, height: 5 }

export const clamp = (v: number): number => Math.max(0, Math.min(1, v))

/** Of x, y or z what stands beside the cube, from its middle, and how clearly, 0 to 1. */
export function axisBeside(
  { axes, at }: CubeEye, half: number, axis: 0 | 1 | 2,
): { strength: number, line: [Vec2, Vec2], letter: Vec2 } {
  const end: Vec3 = [...CORNER]
  end[axis] = 1
  const [x, y] = at(CORNER), [ex, ey] = at(end), length = Math.hypot(ex - x, ey - y)
  const strength = clamp((length / (2 * half) - AXIS.from) / (AXIS.to - AXIS.from))
  const [dx, dy] = [(ex - x) / length, (ey - y) / length]
  const isCube = (px: number, py: number) => regionAt(axes, half, px, py) !== null
  let out = length
  while (strength && isCube(x + dx * (out + 0.5), y + dy * (out + 0.5))) out += 0.5
  const from: Vec2 = [x + dx * out, y + dy * out]
  // Where the axis comes out along an edge the letter gives way to the side on which there is no cube
  const side = Math.sign(dx * from[1] - dy * from[0])
  const letterAt = (turn: number): Vec2 => {
    const [c, s] = [Math.cos(turn) * AXIS.letter, Math.sin(turn) * AXIS.letter * side]
    return [from[0] + dx * c - dy * s, from[1] + dy * c + dx * s]
  }
  const isCut = ([px, py]: Vec2) => [-1, 1].some(i => [-1, 1].some(j =>
    isCube(px + i * LETTER.width, py + j * LETTER.height)))
  let turn = 0
  while (strength && turn < Math.PI / 2 && isCut(letterAt(turn))) turn += 0.05
  return {
    strength, line: [from, [from[0] + dx * AXIS.line, from[1] + dy * AXIS.line]], letter: letterAt(turn),
  }
}

// ---- its parts ----

const CUBE = bodyOf({
  id: 'cube', shape: { kind: 'box', size: [2, 2, 2] }, position: [0, 0, 0], rotation: [0, 0, 0, 1],
})
/** Where the line of sight through a point of the plate meets the cube, or null. */
const meetCube = ({ right, up, forward }: Axes, half: number, x: number, y: number) => {
  const direction = unit(along(along(forward, right, x / sizeAhead(half)), up, -y / sizeAhead(half)))
  return meet(CUBE, { origin: scale(forward, -AWAY), direction })
}

/** The part of the cube under a point of the plate, or null beside it. */
export function regionAt(axes: Axes, half: number, x: number, y: number): Region | null {
  const met = meetCube(axes, half, x, y)
  if (!met) return null
  const part = met.point.map((v, i) => met.normal[i] || (Math.abs(v) < INNER ? 0 : Math.sign(v)))
  return [part[0], Math.max(0, part[1]!), part[2]] as unknown as Region
}

/**
 * How far the cube turns for a pixel's way of the pointer, rad, if the place that was taken hold of is to
 * go with it: round its upright axis, and over toward the viewer. That depends on how far before the axis
 * the place is; near the axis it would whirl, so no place counts as nearer than the middle of a face.
 */
export function gripAt(axes: Axes, half: number, x: number, y: number): { round: number, over: number } {
  const { up, forward } = axes, at = meetCube(axes, half, x, y)?.point ?? scale(forward, -1)
  // Toward the viewer along the floor, also where one looks straight down
  const [fx, fz] = [-forward[0] - up[0], -forward[2] - up[2]], length = Math.hypot(fx, fz)
  const arm = (v: number) => Math.max(1, Math.min(Math.sqrt(3), v)), near = -dot(at, forward)
  const perPixel = (AWAY - near) / sizeAhead(half)
  return { round: perPixel / arm((at[0] * fx + at[2] * fz) / length), over: perPixel / arm(near) }
}

export const isSame = (a: Region | null, b: Region | null): boolean => a?.join() === b?.join()

/** From where a part of the cube looks at the maze. */
export const lookFrom = ([x, y, z]: Region): Look =>
  ({ yaw: Math.atan2(x, z), pitch: Math.atan2(y, Math.hypot(x, z)) })

/** Whether a camera looks from there already. */
export function looksFrom({ yaw, pitch }: Look, region: Region): boolean {
  const there = lookFrom(region)
  return Math.abs(pitch - there.pitch) < 1e-3 && Math.cos(yaw - there.yaw) > 1 - 1e-6
}

/** The flat view of a face; null for edges and corners, from which one looks in perspective. */
export const viewOf = (region: Region): FlatView | null =>
  FACES.find(({ out }) => isSame(out, region))?.view ?? null

/**
 * What is marked where a part is pointed at, on each of its faces, corner after corner: a strip on both
 * sides of an edge, a square on the three of a corner; a face as a whole, although beyond its middle one
 * points at an edge.
 */
export function patchesOf(region: Region): Array<{ face: Face, corners: Vec3[] }> {
  const reach = (side: number, low = -INNER): Vec2 =>
    side === 0 ? [low, INNER] : side > 0 ? [INNER, 1] : [-1, -INNER]
  return FACES.filter(({ out }) => dot(out, region) > 0).map((face) => {
    if (viewOf(region)) return { face, corners: cornersOf(face) }
    const [a0, a1] = reach(dot(face.right, region))
    // The strip along an upright edge goes down to its end
    const [b0, b1] = reach(dot(face.up, region), face.up[1] === 1 ? -1 : undefined)
    return { face, corners: [[a0, b1], [a1, b1], [a1, b0], [a0, b0]].map(([a, b]) => onFace(face, a!, b!)) }
  })
}

// ---- directions ----

/** The part whose own look is nearest to a direction. */
function nearest({ yaw, pitch }: Look, parts: readonly Region[]): Region {
  const { forward } = axesFrom(yaw, pitch)
  const closeness = (part: Region) => -dot(unit(part), forward)
  return parts.reduce((a, b) => (closeness(b) > closeness(a) + 1e-9 ? b : a))
}
/** The flat view that is nearest to a direction. */
export const nearestView = (look: Look): FlatView =>
  viewOf(nearest(look, REGIONS.filter(part => viewOf(part))))!

/** The faces at the four sides of one that is seen face on and upright; null if none is. */
export function neighbours({ right, up, forward }: Axes): Record<Side, Region | null> | null {
  const lookingAlong = (way: Readonly<Vec3>, sign: 1 | -1) =>
    REGIONS.find(part => viewOf(part) && dot(part, way) * sign > 1 - 1e-6) ?? null
  if (!lookingAlong(forward, -1)) return null
  const sides = {
    left: lookingAlong(right, -1), right: lookingAlong(right, 1), up: lookingAlong(up, 1),
    down: lookingAlong(up, -1),
  }
  return sides.left && sides.right ? sides : null
}

/** From where a part looks, as one says it: 'from the front right and above'. */
export function wordsOf([x, y, z]: Region): string {
  const sides = [z > 0 ? 'front' : z < 0 ? 'back' : '', x > 0 ? 'right' : x < 0 ? 'left' : ''].filter(Boolean)
  return sides.length ? `from the ${sides.join(' ')}${y ? ' and above' : ''}` : 'from above'
}
/** The same for any direction: that of the nearest part. */
export const wordsFor = (look: Look): string => wordsOf(nearest(look, REGIONS))

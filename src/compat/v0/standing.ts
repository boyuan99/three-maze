// Where the agent of a migrated maze can stand (plan item TS-10). v0.3 put a ball 1 cm wide and high at the
// origin, and whatever fell on it was pushed aside. The agent of v1 is an upright cylinder that reaches
// 4.15 cm above its feet (ADR-0001 R3), and nothing gives way to it: with an object in its body it cannot
// move. This file finds out whether that is so at the origin, and then the nearest place where it is not.
//
// Exact for balls, for cylinders and boxes that stand upright or were turned by quarter turns, and for any
// turn about the vertical axis. An object that leans is not looked at; the scene designer checks every
// start with the shapes as they are (TM410). Lengths here are in cm.
import { cosSin, eulerRotation, yawRotation } from '../../compiler/rotation.ts'
import type { Rotation } from '../../compiler/rotation.ts'
import { toCm } from '../../compiler/units.ts'
import type { LengthUnit, ShapeNode, Vec2, Vec3 } from '../../experiment/types.ts'
import { RADIUS, SKIN, STEP_HEIGHT, TOP_ABOVE_EYE } from '../../motion/agent.ts'

/** The eye above the feet, cm, where no rig file says otherwise (ADR-0001 R3); v0.3's was the same. */
export const EYE_HEIGHT = 3.7
/** The agent's height above its feet, cm. */
export const BODY_HEIGHT = EYE_HEIGHT + TOP_ABOVE_EYE

/** More room than the skin that the agent keeps around it (ADR-0001 R3). */
const ROOM = 0.05
/** Rounding, not an overlap. */
const TOUCH = 1e-6

/** What the agent can bump into or stand on. */
interface Solid {
  /** The lowest and the highest point. */
  low: number
  high: number
  /** Whether its top is flat: a floor to start on. */
  flat: boolean
  /**
   * How far a point of the floor plan is from its outline, seen from above, where it is widest between
   * two heights; below 0 inside.
   */
  distance(x: number, z: number, from: number, to: number): number
  /** From where to where it reaches over a point of the floor plan; null where it is not. */
  heights(x: number, z: number): Vec2 | null
}

/** The distance of a point from a rectangle about the origin, given its half sizes; below 0 inside. */
function toRectangle([along, across]: Readonly<Vec2>, [a, b]: Readonly<Vec2>): number {
  const [p, q] = [Math.abs(along) - a, Math.abs(across) - b]
  return p > 0 && q > 0 ? Math.hypot(p, q) : Math.max(p, q)
}

/** An object as a solid, or null for one that the agent passes through or that leans. */
function solidOf(node: ShapeNode, unit: LengthUnit): Solid | null {
  if (node.collider === 'none' || node.type === 'plane' || node.type === 'wall') return null
  const [x, y, z] = (node.position ?? [0, 0, 0]).map(length => toCm(length, unit)) as [number, number, number]
  /** Half the width of a circle of radius r at a distance from its middle. */
  const chord = (r: number, off: number) => (off < r ? Math.sqrt(r * r - off * off) : 0)
  /** How far the middle is from the nearest of these heights. */
  const above = (from: number, to: number) => Math.max(from - y, y - to, 0)
  const between = (half: number): Vec2 | null => (half > 0 ? [y - half, y + half] : null)
  if (node.type === 'sphere') {
    const r = toCm(node.radius, unit), off = (px: number, pz: number) => Math.hypot(px - x, pz - z)
    return {
      low: y - r, high: y + r, flat: false,
      distance: (px, pz, from, to) => off(px, pz) - chord(r, above(from, to)),
      heights: (px, pz) => between(chord(r, off(px, pz)))
    }
  }
  const turn: Rotation = node.rotation ? eulerRotation(node.rotation) : yawRotation(node.yaw ?? 0)
  // Which of its own axes is upright: the second row holds how high each of them points
  const upright = [3, 4, 5].findIndex(i => Math.abs(turn[i]!) > 1 - 1e-9)
  if (upright < 0) return null
  /** The point in the object's own directions on the floor plan, the first along `axis`. */
  const seenAlong = (axis: number, px: number, pz: number): Vec2 => {
    const [ax, az] = [turn[axis]!, turn[axis + 6]!]
    return [(px - x) * ax + (pz - z) * az, (pz - z) * ax - (px - x) * az]
  }
  if (node.type === 'box') {
    const half = node.size.map(length => toCm(length, unit) / 2)
    const [along, across] = [0, 1, 2].filter(axis => axis !== upright) as [number, number]
    const plan: Vec2 = [half[along]!, half[across]!]
    return standing(y, half[upright]!, (px, pz) => toRectangle(seenAlong(along, px, pz), plan))
  }
  const r = toCm(node.radius, unit), long = toCm(node.height, unit) / 2
  if (upright === 1) return standing(y, long, (px, pz) => Math.hypot(px - x, pz - z) - r)
  // Lying on its side
  return {
    low: y - r, high: y + r, flat: false,
    distance: (px, pz, from, to) => toRectangle(seenAlong(1, px, pz), [long, chord(r, above(from, to))]),
    heights(px, pz) {
      const [along, across] = seenAlong(1, px, pz)
      return Math.abs(along) < long ? between(chord(r, Math.abs(across))) : null
    }
  }
}

/** A solid that is the same at every height, `half` up and down from y, with this distance from its outline. */
const standing = (y: number, half: number, distance: (x: number, z: number) => number): Solid => ({
  low: y - half, high: y + half, flat: true, distance,
  heights: (x, z) => (distance(x, z) <= 0 ? [y - half, y + half] : null)
})

export interface Start {
  /** Indices of the objects that are in the agent's body at the origin; none: it can stand there. */
  inTheWay: number[]
  /** The feet at the nearest free place [x, y, z], cm; null if there is none, or if the origin is free. */
  free: Vec3 | null
}

/** As far as a free place is looked for, cm. */
export const FARTHEST = 1000
/** How finely, cm; far away it is 1 % of the way. A place is the nearest but for this. */
const STEP = 0.1
/**
 * In which directions, degrees to the left: straight ahead first, where the agent would have gone, then
 * straight aside and behind, whose places are the easiest to read in a file, then all between.
 */
const DIRECTIONS = [
  0, 90, -90, 180, ...Array.from({ length: 358 }, (_, i) => (i % 2 ? -1 : 1) * Math.ceil((i + 1) / 2))
]

/** Whether the agent can stand at the origin among these objects and, if not, where it can. */
export function findStart(nodes: readonly ShapeNode[], unit: LengthUnit): Start {
  const solids = nodes.flatMap((node, index) => {
    const solid = solidOf(node, unit)
    return solid ? [{ ...solid, index }] : []
  })
  const floors = solids.filter(({ flat, high }) => flat && Math.abs(high) <= STEP_HEIGHT)
  /**
   * Where the feet are put: on the highest thing within a step of the height 0, as the mover finds it
   * (src/motion/mover.ts, place), which looks down from there; null if there is none.
   */
  const floorAt = (x: number, z: number): { height: number, flat: boolean } | null => {
    let floor: { height: number, flat: boolean } | null = null
    for (const solid of solids) {
      if (solid.low > STEP_HEIGHT || solid.high < -STEP_HEIGHT) continue
      const [low, high] = solid.heights(x, z) ?? [Infinity, -Infinity]
      if (low > STEP_HEIGHT || high < -STEP_HEIGHT) continue
      const height = Math.min(high, STEP_HEIGHT)
      if (!floor || height > floor.height) floor = { height, flat: solid.flat && high <= STEP_HEIGHT }
    }
    return floor
  }
  /**
   * How far the agent's axis is from every object at the heights of its body, its feet being at `lowest`, or
   * anywhere from there to `highest`.
   */
  const around = (x: number, z: number, lowest: number, highest = lowest) => {
    const from = highest + STEP_HEIGHT + TOUCH, to = lowest + BODY_HEIGHT - TOUCH
    return solids.filter(({ low, high }) => high > from && low < to)
      .map(({ index, distance }) => ({ index, distance: distance(x, z, from, to) }))
  }

  const here = floorAt(0, 0)
  // Over nothing it falls, as it did in v0.3. What only reaches into its skin does not hold it (ADR-0001 R6)
  const inTheWay = here ? around(0, 0, here.height).filter(({ distance }) => distance < RADIUS - SKIN) : []
  if (!inTheWay.length) return { inTheWay: [], free: null }

  /** How far a free place is from here at least: 0 if this one is free, with some room. */
  const lacking = (x: number, z: number): number => {
    const floor = floorAt(x, z), isFloor = floor?.flat ?? false
    const objects = isFloor ? around(x, z, floor!.height) : around(x, z, -STEP_HEIGHT, STEP_HEIGHT)
    const toFloor = isFloor ? 0 : Math.max(STEP, Math.min(...floors.map(({ distance }) => distance(x, z, 0, 0))))
    return Math.max(toFloor, ...objects.map(({ distance }) => RADIUS + ROOM - distance))
  }
  // On what is in the way, if that is a floor: v0.3 lifted the agent out of one that it stood in
  const isFloorAbove = ({ flat, high, distance }: Solid) => flat && high > STEP_HEIGHT && high < FARTHEST
    && distance(0, 0, 0, 0) <= -2 * RADIUS
    && around(0, 0, high).every(({ distance: gap }) => gap >= RADIUS + ROOM)
  let nearest = Math.min(FARTHEST, ...solids.filter(isFloorAbove).map(({ high }) => high))
  let free: Vec3 | null = nearest < FARTHEST ? [0, nearest, 0] : null
  // Or beside it
  const tidy = (length: number, parts: number) => Math.round(length * parts) / parts + 0
  for (const angle of DIRECTIONS) {
    const [cos, sin] = cosSin(angle)
    for (let d = STEP; d < nearest;) {
      const place: Vec2 = [tidy(-d * sin, 100), tidy(-d * cos, 100)], more = lacking(...place)
      if (more === 0) [free, nearest] = [[place[0], 0, place[1]], d]
      else d = tidy(Math.max(d + Math.max(STEP, d / 100), Math.floor((d + more) * 10) / 10), 10)
    }
  }
  return { inTheWay: inTheWay.map(({ index }) => index), free }
}

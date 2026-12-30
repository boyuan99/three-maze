// What stands in the way in a maze of v0.3 (src/compat/v0/physics.ts), each solid turned as its picture is.
//
//   const solids = createSolids(v0Physics(maze).solids)
//   solids.near(place, 0.5)          // of each solid that is nearer than 0.5 cm: how far, and which way is out
//   solids.stops(from, to, 0.3)      // how much of a straight way a ball of 0.3 cm can go, 0 to 1; null if all of it
//
// The physics engine answers such questions, too. But when it leads a ball along a line, it misses a wall 1.4 m long
// about once in 20 000 times, and a longer one more often. All solids here are convex, which makes an exact answer
// simple: on its way past one the ball first gets nearer, then farther, and never nearer again.
import { Euler, Quaternion, Vector3 } from 'three'
import type { V0Shape, V0Solid } from '../compat/v0/index.ts'

export interface Near {
  /** From the place to the surface, cm; below 0 inside */
  apart: number
  /** Straight away from the solid, of length 1 */
  out: Vector3
}

export interface Solids {
  near(place: Vector3, within: number): Near[]
  stops(from: Vector3, to: Vector3, radius: number): number | null
}

interface Solid { shape: V0Shape, middle: Vector3, turn: Quaternion, back: Quaternion, reach: number }

/** Only what stands still: v0.3 lets a 'dynamic' object fall, and the animal pushes it */
export function createSolids(all: readonly V0Solid[]): Solids {
  const solids = all.filter(({ body }) => body === 'fixed').map(({ shape, position, meshRotation }): Solid => {
    const turn = new Quaternion().setFromEuler(new Euler(...meshRotation))
    const reach = shape.kind === 'cuboid' ? Math.hypot(...shape.halfExtents) : shape.kind === 'ball' ? shape.radius : Math.hypot(shape.radius, shape.halfHeight)
    return { shape, middle: new Vector3(...position), turn, back: turn.clone().invert(), reach }
  })
  const isAround = ({ middle, reach }: Solid, place: Vector3, within: number) => middle.distanceToSquared(place) < (reach + within) ** 2

  return {
    near: (place, within) => solids.filter(solid => isAround(solid, place, within)).map(solid => from(solid, place)).filter(({ apart }) => apart < within),
    stops(start, end, radius) {
      const way = end.clone().sub(start), far = way.length(), at = new Vector3()
      const after = (part: number) => at.copy(start).addScaledVector(way, part)
      let stop: number | null = null
      for (const solid of solids) {
        if (!isAround(solid, start, radius + far)) continue
        const { apart, out } = from(solid, start)
        if (apart + Math.min(0, out.dot(way)) >= radius) continue // it gets nearer ever more slowly, if at all
        const nearest = last(part => from(solid, after(part)).out.dot(way) <= 0)
        // What the ball is in already does not stop it, unless it gets deeper into it
        if (from(solid, after(nearest)).apart >= Math.min(apart, radius) - 1e-9) continue
        const touch = apart > radius ? nearest * last(part => from(solid, after(part * nearest)).apart >= radius) : 0
        stop = Math.min(stop ?? 1, touch)
      }
      return stop
    }
  }
}

/** Up to where something holds, between 0 and 1 */
function last(holds: (part: number) => boolean): number {
  let low = 0, high = 1
  for (let i = 0; i < 24; i++) {
    const middle = (low + high) / 2
    if (holds(middle)) low = middle
    else high = middle
  }
  return low
}

function from({ shape, middle, turn, back }: Solid, place: Vector3): Near {
  const { x, y, z } = place.clone().sub(middle).applyQuaternion(back)
  if (shape.kind === 'ball') return { apart: Math.hypot(x, y, z) - shape.radius, out: place.clone().sub(middle).normalize() }
  // A cylinder has two directions, away from its axis and along it
  const isBox = shape.kind === 'cuboid', round = Math.hypot(x, z) || 1
  const at = isBox ? [x, y, z] : [Math.hypot(x, z), y], half = isBox ? shape.halfExtents : [shape.radius, shape.halfHeight]
  const over = at.map((v, axis) => Math.abs(v) - half[axis]!), most = Math.max(...over)
  // From outside straight away from the nearest point of the surface, from inside through the nearest face
  const [a, b, c] = at.map((v, axis) => (v < 0 ? -1 : 1) * (most > 0 ? Math.max(over[axis]!, 0) : Number(over[axis] === most)))
  const out = isBox ? new Vector3(a, b, c) : new Vector3(a! * x / round, b, a! * z / round)
  return { apart: most > 0 ? out.length() : most, out: out.normalize().applyQuaternion(turn) }
}

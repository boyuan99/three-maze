// Whether the animal has room in a world where it stood in another one: for a switch of worlds that keeps its
// place (./stays.ts checks it, src/designer/task/grounds.ts rehearses it). In a session the mover is asked
// (src/motion/standing.ts). Here its rules are followed on the shapes themselves, as a check asks at a hundred
// thousand places; test/frontend/designer/analysis/room.test.ts holds the two against each other.
import type { CompiledWorld } from '../../compiler/ir.ts'
import { SKIN } from '../../motion/agent.ts'
import { distanceTo } from './outline.ts'
import type { RigFacts } from './rig.ts'
import { heightAt, outlineBetween, solidsOf } from './solids.ts'
import type { Solid } from './solids.ts'
import { zoneShape } from './zoneAccess.ts'

/** What keeps the animal from staying: its body would be in a solid, or there is no floor for it. */
export type Hindrance = Solid | 'no floor'
/** What is in the way at a point if the feet were so high in the other world; null if nothing is. */
export type Room = (x: number, z: number, feet: number) => Hindrance | null

/** Side of the squares by which the solids near a point are found, cm. */
const SQUARE = 8
/** The mover's ground ray begins this much above a step. */
const ABOVE = 1e-3

export function roomIn(world: CompiledWorld, rig: RigFacts): Room {
  // The body of the mover's overlap guard: a little slimmer than the animal, which may touch a wall
  const reach = rig.radius - SKIN, step = rig.stepDown, falls = world.fall === 'gravity'
  const pits = falls ? Object.values(world.zones).map(zoneShape) : []
  const squares = new Map<string, Solid[]>(), square = (v: number) => Math.floor(v / SQUARE)
  for (const solid of solidsOf(world)) {
    const { x0, x1, z0, z1 } = solid.bounds
    for (let i = square(x0 - reach); i <= square(x1 + reach); i++) {
      for (let j = square(z0 - reach); j <= square(z1 + reach); j++) {
        const key = `${i} ${j}`, there = squares.get(key)
        if (there) there.push(solid)
        else squares.set(key, [solid])
      }
    }
  }

  /** The heights between which a solid is, right over a point; null beside it, or if it leans. */
  function span(solid: Solid, x: number, z: number): readonly [bottom: number, top: number] | null {
    const { bounds, bottom, top, upright, outline, surface } = solid
    if (x < bounds.x0 || x > bounds.x1 || z < bounds.z0 || z > bounds.z1 || distanceTo(outline, x, z) > 0) return null
    if (upright) return [bottom, top]
    if (!surface) return null
    const height = heightAt(surface, x, z)
    return [bottom + top - height, height]
  }
  /** Where the ground ray ends that looks for the floor from a step above the feet to one below; null if at none. */
  function ground(near: readonly Solid[], x: number, z: number, feet: number): number | null {
    const from = feet + step + ABOVE
    let height: number | null = null
    for (const solid of near) {
      const over = span(solid, x, z)
      if (!over || over[0] >= from) continue
      if (over[1] > from) return from // it begins in there
      if (over[1] >= feet - step && (height === null || over[1] > height)) height = over[1]
    }
    return height
  }

  return (x, z, feet) => {
    const near = squares.get(`${square(x)} ${square(z)}`) ?? []
    const stands = ground(near, x, z, feet) ?? feet
    const meets = (solid: Solid, low: number, high: number) => {
      const outline = outlineBetween(solid, low, high)
      return outline !== null && distanceTo(outline, x, z) < reach
    }
    for (const solid of near) if (meets(solid, stands + rig.bodyBottom, stands + rig.bodyTop)) return solid
    if (ground(near, x, z, stands) !== null) return null
    if (!falls) return 'no floor'
    const isCaught = near.some(solid => meets(solid, -Infinity, stands + rig.bodyBottom))
      || pits.some(({ outline, top }) => top < stands + rig.zonePoint && distanceTo(outline, x, z) <= 0)
    return isCaught ? null : 'no floor'
  }
}

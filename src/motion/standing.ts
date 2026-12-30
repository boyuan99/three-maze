// Where the agent can stand (ADR-0001 R4, R6). Asked of every spawn before a session begins (./experiment.ts) and,
// in the middle of one, of the place that the agent is to keep in another world (src/task/coreTask.ts). The mover
// itself is asked, so the answer is what its next step would find, and the same in a session, in a replay of it and
// in the scene designer's walk mode (src/designer/walk/body.ts).
import { RADIUS, SKIN, STEP_HEIGHT } from './agent.ts'
import { GROUPS } from './instantiate.ts'
import type { QueryWorld, Rapier } from './instantiate.ts'
import type { HoverMover } from './mover.ts'
import { ZONE_POINT_HEIGHT } from './zones.ts'

/** A place for the feet. */
export interface Place {
  x: number
  feetY: number
  z: number
}

/** Puts the feet there and takes a step on the spot. Says why the agent could not move away again, or null. */
function stepAt({ entries }: QueryWorld, mover: HoverMover, { x, feetY, z }: Place): string | null {
  mover.place(x, z, feetY)
  const solid = mover.blockedBy()
  if (solid) return `overlaps '${entries.get(solid.handle)?.sources.join(', ')}'`
  // The mover counts the steps that it rejects for want of a floor
  const { rayNone } = mover.stats
  mover.subStep(0, 0, 1, () => {})
  mover.endSample(0, () => {})
  return mover.stats.rayNone > rayNone
    ? 'has no floor within a step of its feet, and with "fall": "none" it cannot move without one' : null
}

/** Puts the agent's feet there. Says why it could not move away again, to go on from "it", or null. */
export function putAt(queries: QueryWorld, mover: HoverMover, place: Place): string | null {
  const why = stepAt(queries, mover, place)
  if (why === null) mover.place(place.x, place.z, place.feetY)
  return why
}

/**
 * How high the feet of an agent are that stays at a place while the world around it becomes this one; null if it
 * cannot stay. Its body needs room, as on a spawn, and its feet a floor at most a step above or below: they are on
 * it then. Where the agent can fall, a floor or a zone farther down will do as well: it falls there, as if the
 * floor had been taken away. With neither it would fall for ever.
 */
export function feetAt(R: Rapier, queries: QueryWorld, mover: HoverMover, place: Place): number | null {
  if (stepAt(queries, mover, place) !== null) return null
  return mover.airborne && !isCaught(R, queries, mover, place) ? null : mover.feetY
}

/** Farther down than any world reaches. */
const FAR = 1e6

/** Whether an agent that falls from a place comes down on something, or into a zone. */
function isCaught(R: Rapier, { world }: QueryWorld, { top }: HoverMover, { x, feetY, z }: Place): boolean {
  const down = { x: 0, y: -1, z: 0 }, { EXCLUDE_SENSORS, EXCLUDE_SOLIDS } = R.QueryFilterFlags
  // With the body that the overlap guard has (./mover.ts): the walls beside it are not below it
  const half = (top - STEP_HEIGHT) / 2, body = new R.Cylinder(half, RADIUS - SKIN)
  const from = { x, y: feetY + STEP_HEIGHT + half, z }, upright = { x: 0, y: 0, z: 0, w: 1 }
  if (world.castShape(from, upright, down, body, 0, FAR, true, EXCLUDE_SENSORS, GROUPS.agent)) return true
  // From the point that decides about zones (./zones.ts); one that it is in already does not catch it
  const ray = new R.Ray({ x, y: feetY + ZONE_POINT_HEIGHT, z }, down)
  let isZone = false
  world.intersectionsWithRay(ray, FAR, true, ({ timeOfImpact }) => {
    isZone = timeOfImpact > 0
    return !isZone
  }, EXCLUDE_SOLIDS, GROUPS.zoneProbe)
  return isZone
}

// Differences between Rapier builds that the motion code depends on, kept in one module so that it
// runs on the pinned 0.14.0 and on the build the Rapier upgrade (MOT-16) moves to. instantiate()
// refreshes the scene queries with refreshQueries(); the hover mover (./mover.ts) takes its slope
// angles from slopeAngles() and its overlap guard from overlapQuery().
import type { Collider, Cylinder, Vector, World } from '@dimforge/rapier3d-compat'

/**
 * Makes the scene queries see every change to the colliders. Rapier 0.14.0 has
 * world.updateSceneQueries(); later builds dropped it, and there a step without bodies refreshes
 * the query structures (ADR-0001 R1; Rapier upgrade MOT-16).
 */
export function refreshQueries(world: World): void {
  const w = world as { updateSceneQueries?: () => void, step: () => void }
  if (typeof w.updateSceneQueries === 'function') w.updateSceneQueries()
  else w.step()
}

/**
 * The hover mover's slope angles for the character controller, radians (ADR-0001 R3): its
 * maximum climb angle and minimum slide angle. On 0.14.0, the pinned build (R8), both are 30
 * degrees, the setting the archived evidence was produced with; that build ignores the climb
 * angle for horizontal pushes, so the wall rule of R4 decides every face. Builds from 0.15.0
 * apply the climb angle to upward faces, where exactly 30 degrees blocks 30-degree ramps, so R3
 * asks for both angles above 30 degrees after an upgrade. Which values is the upgrade's decision
 * (MOT-16), so any other build is refused here until it adds them.
 */
export function slopeAngles(version: string): { climb: number, slide: number } {
  if (version === '0.14.0') return { climb: Math.PI / 6, slide: Math.PI / 6 }
  throw new Error(`Rapier ${version}: the hover mover's slope angles are validated on 0.14.0 only `
    + '(ADR-0001 R3); another build needs its own, checked by the motion suite (test/motion)')
}

/**
 * How far beyond the cylinder's box overlapQuery() looks for colliders, units: more than the
 * tolerance of Rapier's intersection test and the rounding of single-precision boxes (0.008 at
 * 100,000 units from the origin). Rapier widens the boxes in its tree by 1 % of their size, so it
 * matters for thin colliders at most.
 */
const NEAR = 0.01

/**
 * The query of the mover's guard (ADR-0001 R6): a function that gives a solid collider which the
 * upright `cylinder`, centred at a point, overlaps, or null. Sensors, `exclude` and colliders
 * whose groups do not interact with `groups` are left out.
 *
 * world.intersectionWithShape() answers the same, but on 0.14.0 it tests every collider of the
 * world whenever nothing overlaps, which is nearly always: 0.45 ms with 1,000 colliders. Here the
 * query tree first names the colliders near the cylinder, and each gets the test that call makes,
 * its own shape first and the cylinder second, so that no answer differs, however close to
 * touching (test/frontend/motion/rapierCompat.test.ts). world.intersectionsWithShape() uses the
 * tree too, but takes the shapes the other way round and decides some of these poses otherwise.
 */
export function overlapQuery(
  world: World, cylinder: Cylinder, groups: number, exclude: Collider,
): (centre: Vector) => Collider | null {
  const { halfHeight, radius } = cylinder
  const box = { x: radius + NEAR, y: halfHeight + NEAR, z: radius + NEAR }
  const upright = { x: 0, y: 0, z: 0, w: 1 }
  // Rapier's rule: two groups interact if each belongs to a layer the other accepts
  const interacts = (other: number) =>
    ((groups >>> 16) & other) !== 0 && ((other >>> 16) & groups) !== 0
  return (centre) => {
    let found: Collider | null = null
    world.collidersWithAabbIntersectingAabb(centre, box, (collider) => {
      if (collider.handle !== exclude.handle && !collider.isSensor()
        && interacts(collider.collisionGroups())
        && collider.intersectsShape(cylinder, centre, upright)) found = collider
      return found === null
    })
    return found
  }
}

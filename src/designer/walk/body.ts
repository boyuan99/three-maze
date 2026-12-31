// The animal's body in one world of the experiment: the colliders of the compiled manifest, the zone
// sensor and the hover mover, put together in the way and the order of the motion worker
// (src/motion/worker.ts), so that what is walked here moves as in a session (rule 3 of
// docs/scene-designer.md). A walk holds one body per world and goes on with another when the task
// switches worlds.
import { worldWith } from '../../compiler/ir.ts'
import type { CompiledWorld, Vec3, WorldResult } from '../../compiler/ir.ts'
import { GROUPS, instantiate } from '../../motion/instantiate.ts'
import type { Rapier } from '../../motion/instantiate.ts'
import { createHoverMover } from '../../motion/mover.ts'
import type { HoverMover } from '../../motion/mover.ts'
import { feetAt } from '../../motion/standing.ts'
import type { Place } from '../../motion/standing.ts'
import { createZones } from '../../motion/zones.ts'
import type { Zones } from '../../motion/zones.ts'

export interface Body {
  /** Its zones stand where the settings have them by now. */
  readonly world: CompiledWorld
  readonly spawns: CompiledWorld['spawns']
  readonly mover: HoverMover
  /** The sensor that knows in which zones the animal is. */
  readonly zones: Zones
  /** How high its feet are if it stays at a place while the world becomes this one; null if it cannot. */
  feetAt(place: Place): number | null
  /** Whether nothing solid stands between two points: what is written in the view is hidden behind walls. */
  sees(from: Readonly<Vec3>, to: Readonly<Vec3>): boolean
  free(): void
}

/** Builds the body at the spawn `start` of a world that has no errors. `R` must be initialised. */
export function createBody(R: Rapier, scene: WorldResult, eyeHeight: number): Body {
  const manifest = scene.manifest!, { world: first } = scene.ir!
  let world = first
  if (manifest.rapierVersion !== undefined && manifest.rapierVersion !== R.version()) {
    throw new Error(`the world ${world.id} was compiled for Rapier ${manifest.rapierVersion}; this is ${R.version()} (ADR-0001 R8)`)
  }
  const queries = instantiate(R, manifest)
  const sensor = createZones(R, queries)
  const zones: Zones = {
    ...sensor,
    get inside() { return sensor.inside },
    follow(values) {
      sensor.follow(values)
      world = worldWith(first, values)
    },
  }
  const [x, feetY, z] = world.spawns.start!.position
  const mover = createHoverMover(R, queries.world, {
    x, z, feetY, eyeHeight, gravity: manifest.motion?.gravity, fall: manifest.motion?.fall,
  })
  return {
    get world() { return world },
    spawns: world.spawns, mover, zones,
    feetAt: place => feetAt(R, queries, mover, place),
    sees([ax, ay, az], [bx, by, bz]) {
      const ray = new R.Ray({ x: ax, y: ay, z: az }, { x: bx - ax, y: by - ay, z: bz - az })
      // The ray's length is the whole way: a time of impact below 1 is something in between
      return queries.world.castRay(ray, 1, true, R.QueryFilterFlags.EXCLUDE_SENSORS, GROUPS.agent, mover.collider) === null
    },
    free() {
      mover.free()
      queries.world.free()
    },
  }
}

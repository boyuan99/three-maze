// Worlds built the way the application builds them (src/motion/instantiate.ts, ADR-0001 R5 and R7),
// for the motion suite's cases: every collider of a world made by the study's builders, read back
// from Rapier in handle order, becomes an entry of a collider manifest in the layer 'world', and
// instantiate() builds that manifest into a new world, with the application's collision groups.
// Cuboids, balls and cylinders: the shapes of v1.0-rc's manifests (owner decisions D12 a and
// DEC-052). The equivalence harness (../equivalence.ts viaManifest) and the round shapes' test
// (../full/validation.round.test.ts) use it.
import type { Collider, World } from '@dimforge/rapier3d-compat'
import { instantiate } from '../../../src/motion/instantiate.ts'
import type { Rapier } from '../../../src/motion/instantiate.ts'
import type {
  ColliderManifest, ManifestCollider, SolidShape,
} from '../../../src/motion/manifest.ts'
import type { Agent, MotionDriver } from './driver.ts'

/** The colliders of `world` as a collider manifest; `source` names them in `sources`. */
export function manifestOf(R: Rapier, world: World, source: string): ColliderManifest {
  const colliders: Array<ManifestCollider & { handle: number }> = []
  world.forEachCollider((c: Collider) => {
    let shape: SolidShape
    const type = c.shapeType()
    if (type === R.ShapeType.Cuboid) {
      const h = c.halfExtents()
      shape = { kind: 'cuboid', halfExtents: [h.x, h.y, h.z] }
    } else if (type === R.ShapeType.Ball) {
      shape = { kind: 'ball', radius: c.radius() }
    } else if (type === R.ShapeType.Cylinder) {
      shape = { kind: 'cylinder', halfHeight: c.halfHeight(), radius: c.radius() }
    } else {
      throw new Error(`${source}: collider ${c.handle} is not a cuboid, ball or cylinder`)
    }
    const t = c.translation(), q = c.rotation()
    colliders.push({
      handle: c.handle, id: `collider${c.handle}`, body: 'fixed', layer: 'world', shape,
      translation: [t.x, t.y, t.z], rotation: [q.x, q.y, q.z, q.w], enabled: c.isEnabled(),
      sources: [source],
    })
  })
  return {
    format: 'three-maze-collider-manifest', version: 1, zones: [],
    colliders: colliders.sort((a, b) => a.handle - b.handle).map(({ handle, ...c }) => c),
  }
}

/**
 * `driver` with its agent in a world that instantiate() builds from the case's world
 * (manifestOf), which the agent's free() frees. Only a mover with the application's collision
 * groups (src/motion/instantiate.ts GROUPS.agent) meets that world's colliders: the TypeScript
 * mover (driver.ts coreDriver), not the vendored reference.
 */
export function instantiated(R: Rapier, driver: MotionDriver): MotionDriver {
  return {
    name: `${driver.name}, in worlds built by instantiate()`,
    create(world, start) {
      const q = instantiate(R, manifestOf(R, world, 'case'))
      const agent = driver.create(q.world, start)
      const wrapped: Agent = {
        apply: (d, dtUs) => agent.apply(d, dtUs),
        place: (x, z, feetY) => agent.place(x, z, feetY),
        get x() { return agent.x },
        get feetY() { return agent.feetY },
        get z() { return agent.z },
        get yaw() { return agent.yaw },
        get airborne() { return agent.airborne },
        top: agent.top,
        get stats() { return agent.stats },
        get deviations() { return agent.deviations },
        free() {
          agent.free()
          q.world.free()
        },
      }
      return wrapped
    },
  }
}

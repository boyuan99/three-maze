// The overlap query behind the mover's guard (src/motion/rapierCompat.ts overlapQuery; ADR-0001 R6)
// against Rapier's own world.intersectionWithShape: the same answer at 10,000 random poses, most of
// them within 0.1 of touching a collider, for every shape a manifest can hold, turned any way, and
// up to 100,000 units from the origin, where single precision is coarse.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { GROUPS, instantiate } from '../../../src/motion/instantiate.ts'
import { MANIFEST_FORMAT, MANIFEST_VERSION } from '../../../src/motion/manifest.ts'
import type {
  ManifestCollider, ManifestZone, Quat, SolidShape, Vec3,
} from '../../../src/motion/manifest.ts'
import { overlapQuery, refreshQueries } from '../../../src/motion/rapierCompat.ts'
import { lcg } from './coreScript.ts'

// The guard's cylinder at eye height 3.7, never turned
const HALF_HEIGHT = 1.925, RADIUS = 0.48, UPRIGHT = { x: 0, y: 0, z: 0, w: 1 }

/**
 * A world of 86 colliders of all kinds within 12 units of (offset, 0, -offset): solids and gates,
 * some off at load or switched since, zones, and colliders no manifest has: sensors in the
 * solids' group, solids in groups the agent does not meet, and a box around everything (`own`)
 * for the query to leave out, as the mover's own collider is left out.
 */
function crowd(next: () => number, offset: number) {
  const within = (lo: number, hi: number) => lo + (hi - lo) * next()
  const direction = (n: number) => {
    const v = Array.from({ length: n }, () => within(-1, 1)), l = Math.hypot(...v)
    return v.map((x) => x / l)
  }
  const points = (n: number) => Array.from({ length: 3 * n }, () => within(-3, 3))
  const box = (): Vec3 => [within(0.05, 4), within(0.05, 4), within(0.05, 4)]
  const spot = (): Vec3 => [offset + within(-12, 12), within(-12, 12), within(-12, 12) - offset]
  const shapes: Array<() => SolidShape> = [
    () => ({ kind: 'cuboid', halfExtents: box() }),
    () => ({ kind: 'ball', radius: within(0.3, 4) }),
    () => ({ kind: 'cylinder', halfHeight: within(0.2, 4), radius: within(0.2, 3) }),
    () => ({ kind: 'convexHull', points: points(8) }),
    () => ({
      kind: 'trimesh', vertices: points(4), indices: [0, 1, 2, 0, 3, 1, 0, 2, 3, 1, 3, 2],
      flags: ['FIX_INTERNAL_EDGES', 'MERGE_DUPLICATE_VERTICES'],
    }),
  ]
  const placed = (id: string) => ({
    id, translation: spot(), rotation: direction(4) as Quat, enabled: next() < 0.8, sources: [id],
  })
  const colliders = Array.from({ length: 60 }, (_, i): ManifestCollider => ({
    ...placed(`solid${i}`), body: 'fixed', layer: next() < 0.8 ? 'world' : 'agentBarrier',
    shape: shapes[i % shapes.length](),
  }))
  const zones = Array.from({ length: 5 }, (_, i): ManifestZone => ({
    ...placed(`zone${i}`), zone: `zone${i}`, tags: [],
    shape: { kind: 'cuboid', halfExtents: box() },
  }))
  const q = instantiate(RAPIER,
    { format: MANIFEST_FORMAT, version: MANIFEST_VERSION, colliders, zones })
  for (const c of colliders.slice(0, 6)) q.setEnabled(c.id, !c.enabled)
  const add = (half: Vec3, at: Vec3, groups: number, sensor = false) => q.world.createCollider(
    RAPIER.ColliderDesc.cuboid(...half).setTranslation(...at).setCollisionGroups(groups)
      .setSensor(sensor))
  for (let i = 0; i < 5; i++) {
    add(box(), spot(), GROUPS.world, true)
    add(box(), spot(), GROUPS.zone)
    add(box(), spot(), GROUPS.agent)
    // in the zones' layer, which the agent does not meet, but itself accepting the agent
    add(box(), spot(), ((GROUPS.zone & 0xffff0000) | (GROUPS.world & 0xffff)) >>> 0)
  }
  const own = add([50, 50, 50], [offset, 0, -offset], GROUPS.world)
  refreshQueries(q.world)
  return { q, own, within, direction }
}

beforeAll(async () => {
  await RAPIER.init()
})

it('answers as world.intersectionWithShape does at poses near touching', () => {
  const guard = new RAPIER.Cylinder(HALF_HEIGHT, RADIUS)
  const different: unknown[] = []
  let hits = 0, misses = 0
  for (const offset of [0, 1000, 10_000, 100_000]) {
    for (let seed = 1; seed <= 5; seed++) {
      const next = lcg(offset + seed)
      const { q, own, within, direction } = crowd(next, offset)
      const overlapping = overlapQuery(q.world, guard, GROUPS.agent, own)
      const all = q.world.colliders.getAll().filter((c) => c.handle !== own.handle)
      for (let i = 0; i < 500; i++) {
        // away from a collider's centre: the distance at which the guard comes free of it, by
        // bisection, then up to 0.1 to either side
        const c = all[Math.floor(next() * all.length)], t = c.translation()
        const [x, y, z] = direction(3)
        const at = (d: number) => ({ x: t.x + d * x, y: t.y + d * y, z: t.z + d * z })
        let lo = 0, hi = 12
        for (let k = 0; k < 40; k++) {
          const mid = (lo + hi) / 2
          if (c.intersectsShape(guard, at(mid), UPRIGHT)) lo = mid
          else hi = mid
        }
        const pose = at(hi + (next() < 0.5 ? -1 : 1) * 10 ** within(-7, -1))
        const expected = q.world.intersectionWithShape(pose, UPRIGHT, guard,
          RAPIER.QueryFilterFlags.EXCLUDE_SENSORS, GROUPS.agent, own)
        const found = overlapping(pose)
        if (expected) hits++
        else misses++
        if (!found !== !expected) different.push({ offset, seed, i, pose, found: !!found })
        // what it names is a solid of the manifest that is switched on
        if (found && !(found.isEnabled() && q.entries.get(found.handle)?.id.startsWith('solid'))) {
          different.push({ offset, seed, i, named: q.entries.get(found.handle)?.id })
        }
      }
      q.world.free()
    }
  }
  expect(different).toEqual([])
  // both answers were compared often
  expect(Math.min(hits, misses)).toBeGreaterThan(2000)
})

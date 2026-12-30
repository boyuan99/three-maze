// The room that the checks and the rehearsals find on the shapes (src/designer/analysis/room.ts) against the mover of a
// session (src/motion/standing.ts), which is asked there: at random places and heights of the ready-made designs, and of
// a world that has every kind of shape, turned, round and leaning ones among them, with falls and without.
import { readdirSync, readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { createSplitMix64 } from '../../../../src/compiler/splitmix64.ts'
import { DEFAULT_RIG } from '../../../../src/designer/analysis/rig.ts'
import { roomIn } from '../../../../src/designer/analysis/room.ts'
import { solidsOf } from '../../../../src/designer/analysis/solids.ts'
import type { ExperimentFile, World } from '../../../../src/experiment/types.ts'
import { instantiate } from '../../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../../src/motion/mover.ts'
import { feetAt } from '../../../../src/motion/standing.ts'

beforeAll(async () => { await RAPIER.init() })

const folder = new URL('../../../../public/experiments/', import.meta.url)
const shipped = (id: string): ExperimentFile =>
  JSON.parse(readFileSync(new URL(`${id}/${id}.experiment.json`, folder), 'utf8'))
const SHIPPED = readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)

/** Every shape there is, over a floor with a hole in it and a pit beside. */
const shapes = (fall: World['fall']): ExperimentFile => ({
  format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, initialWorld: 'w',
  worlds: {
    w: {
      fall, spawns: { start: { position: [-20, 0, -20] } },
      // One that catches a fall beside the cellar, and one over a gap that does not
      zones: { pit: { position: [27, -30, 0], size: [13, 10, 60] }, cloud: { position: [6.5, 50, 0], size: [1.6, 10, 60] } },
      objects: [
        { type: 'box', id: 'floor', size: [30, 1, 60], position: [-10, -0.5, 0] },
        { type: 'box', id: 'platform', size: [12, 2, 12], position: [-15, 0, 15], yaw: 30 },
        { type: 'box', id: 'step', size: [10, 0.45, 10], position: [-5, 0.225, 20] },
        { type: 'box', id: 'cellar', size: [12, 1, 60], position: [14, -20, 0] },
        { type: 'wall', id: 'wall', from: [-22, -5], to: [-2, 5], height: 8, thickness: 0.6 },
        { type: 'box', id: 'shelf', size: [10, 1, 10], position: [-8, 4, -18] },
        { type: 'cylinder', id: 'column', radius: 2, height: 9, position: [-18, 4.5, -12] },
        { type: 'cylinder', id: 'log', radius: 1.5, height: 12, position: [-9, 0.9, -8], rotation: [0, 0, 90] },
        { type: 'sphere', id: 'boulder', radius: 5, position: [-3, -1, -25] },
        { type: 'box', id: 'plank', size: [2, 9, 2], position: [0, 3, 8], rotation: [0, 0, 50] },
      ],
    },
  },
})

/**
 * Whether one of the two may still be right: a border is so near. The body's way down is a cast of the physics
 * library, which also finds a rim that is up to 0.2 cm beside it.
 */
const NEAR = 2e-3, BESIDE = 0.25
const AROUND = [0, 1, 2, 3, 4, 5, 6, 7].map(k => [Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)] as const)

/** Where the two disagree, at so many random places of every world; and how many of the places had no room. */
function compare(file: ExperimentFile, count: number, seed = 1) {
  const { worlds } = compileExperiment(file, { rapierVersion: RAPIER.version() }), random = createSplitMix64(seed)
  const wrong: string[] = [], met = { room: 0, solid: 0, 'no floor': 0 }
  for (const [id, { ir, manifest }] of Object.entries(worlds)) {
    const world = ir!.world, room = roomIn(world, DEFAULT_RIG), solids = solidsOf(world)
    const queries = instantiate(RAPIER, manifest!)
    const mover = createHoverMover(RAPIER, queries.world, { fall: world.fall, gravity: world.gravity })
    const side = (sign: 1 | -1, pick: (solid: typeof solids[number]) => number) =>
      sign * Math.min(150, Math.max(...solids.map(solid => sign * pick(solid))) + 3)
    const x0 = side(-1, s => s.bounds.x0), x1 = side(1, s => s.bounds.x1)
    const z0 = side(-1, s => s.bounds.z0), z1 = side(1, s => s.bounds.z1)
    for (let i = 0; i < count; i++) {
      const x = random.uniform(x0, x1), z = random.uniform(z0, z1)
      const feet = (i % 2 ? 0 : solids[random.below(solids.length)]!.top) + (i % 3 ? 0 : random.uniform(-1, 1))
      const mine = room(x, z, feet), its = feetAt(RAPIER, queries, mover, { x, feetY: feet, z })
      met[mine === null ? 'room' : mine === 'no floor' ? mine : 'solid']++
      if ((mine === null) === (its !== null)) continue
      const isNear = mine === 'no floor' && world.fall === 'gravity'
        ? AROUND.some(([dx, dz]) => room(x + BESIDE * dx, z + BESIDE * dz, feet) !== 'no floor')
        : AROUND.some(([dx, dz]) => (room(x + NEAR * dx, z + NEAR * dz, feet) === null) === (its !== null))
          || [NEAR, -NEAR].some(dy => (room(x, z, feet + dy) === null) === (its !== null))
      if (!isNear) wrong.push(`${id} ${x}, ${z} at ${feet}: ${mine === null ? 'room' : mine === 'no floor' ? mine : mine.id}, and the mover ${its}`)
    }
    queries.world.free()
  }
  return { wrong, met }
}

describe('the room that an animal has where it is', () => {
  it.each(SHIPPED)('is that of the mover in every world of %s', (id) => {
    const { wrong, met } = compare(shipped(id), 2000)
    expect(wrong).toEqual([])
    expect(met.room).toBeGreaterThan(20)
  })

  it.each(['none', 'gravity'] as const)('is so among all shapes, with "fall": "%s"', (fall) => {
    const { wrong, met } = compare(shapes(fall), 20_000)
    expect(wrong).toEqual([])
    for (const what of ['room', 'solid', 'no floor'] as const) expect([what, met[what] > 500]).toEqual([what, true])
  })
})

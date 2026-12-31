// Where the agent can stand (src/motion/standing.ts), asked of the mover itself in worlds of a few boxes: whether an
// agent that stays where it is has room there when the world around it becomes another, and how high its feet are then.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type { SceneNode, World, Zone } from '../../../src/experiment/types.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import { feetAt, putAt } from '../../../src/motion/standing.ts'

beforeAll(async () => { await RAPIER.init() })

let count = 0
/** A box by its middle in the plan, its size there, and the heights of its bottom and its top. */
const box = (x: number, z: number, wide: number, deep: number, bottom: number, top: number): SceneNode =>
  ({ type: 'box', id: `box${++count}`, position: [x, (bottom + top) / 2, z], size: [wide, top - bottom, deep] })
const floor = (top = 0) => box(0, 0, 40, 40, top - 1, top)

/** The feet of an agent that stood at `x`, 0 with its feet at 0, once this world is around it; the reason of a spawn there. */
function standing(objects: SceneNode[], { fall = 'none', zones = {}, x = 0 }: {
  fall?: World['fall'], zones?: Record<string, Zone>, x?: number
} = {}) {
  const world: World = { fall, objects, spawns: { start: { position: [0, 0, 0] } }, zones }
  const { worlds, diagnostics } = compileExperiment({
    format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, worlds: { w: world }, initialWorld: 'w',
  }, { rapierVersion: RAPIER.version() })
  expect(diagnostics.filter(({ severity }) => severity === 'error')).toEqual([])
  const queries = instantiate(RAPIER, worlds.w!.manifest!)
  const mover = createHoverMover(RAPIER, queries.world, { fall })
  const place = { x, feetY: 0, z: 0 }, why = putAt(queries, mover, place), feet = feetAt(RAPIER, queries, mover, place)
  queries.world.free()
  return { why, feet: feet === null ? null : Math.round(feet * 1000) / 1000 }
}
const feetIn = (...args: Parameters<typeof standing>) => standing(...args).feet

describe('an agent that stays where it is', () => {
  it('has room as on a spawn: its body needs 0.48 cm on all sides, and its height', () => {
    expect(feetIn([floor()])).toBe(0)
    const wallAt = (near: number) => [floor(), box(near + 1, 0, 2, 20, 0, 8)]
    expect([0.52, 0.485, 0.475, 0.2, -1].map((near) => feetIn(wallAt(near)))).toEqual([0, 0, null, null, null])
    const roofAt = (bottom: number) => [floor(), box(0, 0, 20, 20, bottom, bottom + 1)]
    expect([4.2, 4.1, 2].map((bottom) => feetIn(roofAt(bottom)))).toEqual([0, null, null])
    // the reason is that of a spawn
    expect(standing(wallAt(0.2)).why).toMatch(/^overlaps 'box\d+'$/)
  })

  it.each(['none', 'gravity'] as const)('stands on the floor within a step, up or down, with "fall": "%s"', (fall) => {
    expect([0.2, -0.2, 0.29, -0.29].map((top) => feetIn([floor(top)], { fall }))).toEqual([0.2, -0.2, 0.29, -0.29])
  })

  it('has its body in a floor that is higher than a step, unless its feet come onto it from there', () => {
    // Put into the floor, the feet are a step above where they were, and the next step brings them onto it
    expect([0.4, 0.55].map((top) => feetIn([floor(top)]))).toEqual([0.4, 0.55])
    expect([0.7, 3].map((top) => feetIn([floor(top)]))).toEqual([null, null])
  })

  it('cannot stay over a floor that is lower than a step, or over none, where it cannot fall', () => {
    expect([[floor(-0.5)], [floor(-20)], [box(30, 0, 10, 10, -1, 0)]].map((objects) => feetIn(objects)))
      .toEqual([null, null, null])
    expect(standing([floor(-0.5)]).why).toMatch(/^has no floor within a step/)
  })

  it('stays in the air where it can fall, if a floor or a zone is below it', () => {
    const fall = 'gravity', beside = box(30, 0, 10, 10, -1, 0)
    expect([-0.5, -20, -900].map((top) => feetIn([floor(top)], { fall }))).toEqual([0, 0, 0])
    const zoneAt = (y: number): Record<string, Zone> => ({ pit: { position: [0, y, 0], size: [20, 10, 20] } })
    expect(feetIn([beside], { fall, zones: zoneAt(-40) })).toBe(0)
    // with nothing below it would fall for ever; and the zone that it is in already does not catch it
    expect(feetIn([beside], { fall })).toBeNull()
    expect(feetIn([beside], { fall, zones: zoneAt(4) })).toBeNull()
    // to a spawn that is no objection: the program lets a session begin with a fall
    expect(standing([beside], { fall }).why).toBeNull()
  })

  it('stays over a gap that its body does not fall through', () => {
    const gap = (wide: number) => [box(-10 - wide / 2, 0, 20, 20, -1, 0), box(10 + wide / 2, 0, 20, 20, -1, 0)]
    expect([0.4, 1.2].map((wide) => feetIn(gap(wide), { fall: 'gravity' }))).toEqual([0, null])
  })
})

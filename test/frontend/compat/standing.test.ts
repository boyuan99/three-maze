// Where the agent of a migrated maze starts (src/compat/v0/standing.ts, plan item TS-10): at the origin, as
// in v0.3, and beside it only if it could not move there. What decides is the mover of v1 in the compiled
// maze, in the shipped mazes and in random ones, so nothing here repeats the geometry of the code.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { BODY_HEIGHT } from '../../../src/compat/v0/standing.ts'
import type { ExperimentFile } from '../../../src/experiment/types.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import type { HoverMover } from '../../../src/motion/mover.ts'
import { readMaze } from '../v0Reference/harness.ts'
import { compiled, mazes, migrated, random, said, withObject, worldOf } from './helpers.ts'

beforeAll(async () => { await RAPIER.init() })

const box = (width: number, height: number, depth: number) => ({ geometry: { type: 'box', width, height, depth } })
const floor = { name: 'floor', ...box(200, 1, 200), position: { y: -0.5 } }
const solid = { physics: { enabled: true, type: 'static' } }
const maze = (...objects: object[]) => ({
  name: 'x', lights: [],
  objects: [floor, ...objects].map((object, i) => ({ name: `object${i}`, ...solid, ...object })),
})
const ball = (radius: number) => ({ geometry: { type: 'sphere', radius } })
const can = (radius: number, height: number) =>
  ({ geometry: { type: 'cylinder', radiusTop: radius, radiusBottom: radius, height } })
const at = (x: number, y: number, z: number, more: object = {}) => ({ position: { x, y, z }, ...more })

const startOf = (config: unknown) => worldOf(migrated(config)).spawns.start!.position

/** What `work` finds out with the mover of v1 in the compiled maze. */
function withMover<T>(file: ExperimentFile, work: (mover: HoverMover) => T): T {
  const { ir: { world: { gravity, fall } }, manifest } = compiled(file)
  const { world } = instantiate(RAPIER, manifest)
  try {
    return work(createHoverMover(RAPIER, world, { x: 0, z: 0, feetY: 0, gravity, fall }))
  } finally {
    world.free()
  }
}

/** Whether something is in the agent's body at a place. */
function isBlocked(mover: HoverMover, [x, y, z]: readonly number[]): boolean {
  mover.place(x!, z!, y!)
  return mover.blockedBy() !== null
}

/** How far the agent comes from a place with a step of 1 cm, in the best of eight directions. */
function wayFrom(mover: HoverMover, [x, y, z]: readonly number[]): number {
  return Math.max(...Array.from({ length: 8 }, (_, i) => {
    mover.place(x!, z!, y!)
    const angle = (i * Math.PI) / 4
    for (let k = 0; k < 4; k++) mover.subStep(0.25 * Math.cos(angle), 0.25 * Math.sin(angle), 1, () => {})
    return Math.hypot(mover.x - x!, mover.z - z!)
  }))
}

describe('the start of a shipped maze', () => {
  it.each(mazes)('$name: the agent can stand there and move', (one) => {
    const file = migrated(readMaze(one)), start = startOf(readMaze(one))
    expect(start).toEqual(one.name === 'Example01' ? [0, 0, -1.1] : [0, 0, 0])
    expect(withMover(file, mover => isBlocked(mover, start))).toBe(false)
    expect(withMover(file, mover => wayFrom(mover, start))).toBeGreaterThan(0.9)
  })

  it('that has something in the way there was one where the agent could not move', () => {
    const file = migrated(readMaze(mazes.find(({ name }) => name === 'Example01')!))
    expect(withMover(file, mover => [isBlocked(mover, [0, 0, 0]), wayFrom(mover, [0, 0, 0])])).toEqual([true, 0])
  })
})

describe('the start', () => {
  it('stays at the origin beside, over and under what the agent does not touch', () => {
    for (const thing of [
      { ...box(1, 10, 1), ...at(1.01, 5, 0) }, { ...ball(1), ...at(0, 5.2, 0) }, // over its head
      { ...box(5, 0.29, 5), ...at(0, 0.145, 0) }, // a step that it stands on
      { ...can(2, 10), ...at(0, 5, -2.51) }, { ...box(1, 10, 1), ...at(0, 5, 0, { physics: { enabled: false } }) },
    ]) expect(startOf(maze(thing)), JSON.stringify(thing)).toEqual([0, 0, 0])
    expect(said(maze(), ''))
      .toContain("info: The animal starts at the origin facing -Z, as in v0.3's experiment scene.")
  })

  it('stays there over nothing: the agent falls, as it did in v0.3', () => {
    const hole = { ...maze({ ...ball(1), ...at(0, 2, 0) }) }
    hole.objects.shift()
    expect(startOf(hole)).toEqual([0, 0, 0])
  })

  it('goes to the nearest free place, ahead of what is in the way if it can', () => {
    expect(startOf(maze({ ...ball(0.5), ...at(0, 2, 0) }))).toEqual([0, 0, -1.1])
    // of a ball that is mostly over its head only the part at the height of its body counts
    expect(startOf(maze({ ...ball(3), ...at(0, 6.5, 0) }))).toEqual([0, 0, -2.5])
    // a wall across is nearer aside, and a long one along the way nearer ahead of it than at its end
    expect(startOf(maze({ ...box(4, 10, 60), ...at(0, 5, 0) }))).toEqual([-2.6, 0, 0])
    expect(startOf(maze({ ...box(60, 10, 4), ...at(0, 5, 0) }))).toEqual([0, 0, -2.6])
    // turned by a quarter turn it stands across, and so does a cylinder that lies
    const turned = { rotation: { x: 0, y: Math.PI / 2, z: 0 } }
    expect(startOf(maze({ ...box(4, 10, 60), ...at(0, 5, 0), ...turned }))).toEqual([0, 0, -2.6])
    const lying = { rotation: { x: 0, y: 0, z: Math.PI / 2 } }
    expect(startOf(maze({ ...can(1, 30), ...at(0, 2, 0), ...lying }))).toEqual([0, 0, -1.6])
    // where another wall stands ahead, aside
    expect(startOf(maze({ ...ball(0.5), ...at(0, 2, 0) }, { ...box(9, 10, 1), ...at(0, 5, -1.6) })))
      .toEqual([-1.1, 0, 0])
  })

  it('goes on top of a floor that it stood in, if that is nearer', () => {
    // a slab whose top is 1 cm high, and one as high as a wall, which is left at its side
    const slab = maze()
    Object.assign(slab.objects[0]!, box(200, 2, 200), { position: { y: 0 } })
    expect(startOf(slab)).toEqual([0, 1, 0])
    expect(withMover(migrated(slab), mover => [isBlocked(mover, [0, 0, 0]), isBlocked(mover, [0, 1, 0])]))
      .toEqual([true, false])
    expect(startOf(maze({ ...box(4, 10, 4), ...at(0, 5, 0) }))).toEqual([0, 0, -2.6])
    // on a block no wider than itself it would stand as on a pole
    expect(startOf(maze({ ...box(1, 1, 1), ...at(0, 0.5, 0) }))).toEqual([0, 0, -1.1])
  })

  it('is moved with a warning at everything that is in the way, in the unit of the maze', () => {
    const [low, high] = [{ ...ball(0.5), ...at(0, 1.5, 0) }, { ...ball(0.6), ...at(0, 3, 0) }]
    const message = (tall: string, where: string) => 'warning: The object is where the animal stood in v0.3, at the '
      + `origin. Its body is taller now (${tall}), and nothing gives way to it, so that it could not move there. It `
      + `starts at the nearest free place, ${where}.`
    for (const place of ['/objects/1', '/objects/2']) {
      expect(said(maze(low, high), place)).toEqual([message('4.15 cm', '(0, 0, -1.2)')])
    }
    const inMetres = withObject(box(2, 0.01, 2), { objects: [
      { ...floor, ...solid, ...box(2, 0.01, 2), position: { y: -0.005 } },
      { ...ball(0.005), ...at(0, 0.02, 0), ...solid },
    ] })
    const file = migrated(inMetres, 'm')
    expect(worldOf(file).spawns.start!.position).toEqual([0, 0, -0.011])
    expect(migrated(inMetres, 'm')).toEqual(file)
  })

  it('stays, with a warning, where there is no free place at all', () => {
    // the floor is no wider than the agent, and the ball fills it
    const pole = maze({ ...ball(0.5), ...at(0, 2, 0) })
    Object.assign(pole.objects[0]!, box(1, 1, 1))
    expect(startOf(pole)).toEqual([0, 0, 0])
    expect(said(pole, '/objects/1').join())
      .toMatch(/There is no free place within 1000 cm: move the object, or the start\.$/)
  })
})

describe('in random mazes', () => {
  const next = random(20261224)
  const between = (low: number, high: number) => low + (high - low) * next()
  const pick = <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!
  /** Boxes, balls and cylinders around the origin, a few of them turned; nothing that leans. */
  function crowded() {
    return maze(...Array.from({ length: 1 + Math.floor(next() * 7) }, () => {
      const place = at(between(-4, 4), between(0, 6), between(-4, 4))
      const yaw = { rotation: { x: 0, y: pick([0, 0, Math.PI / 2, between(-3, 3)]), z: 0 } }
      const lying = { rotation: { x: 0, y: 0, z: pick([0, Math.PI / 2]) } }
      return pick([
        () => ({ ...box(between(0.2, 6), between(0.2, 6), between(0.2, 6)), ...place, ...yaw }),
        () => ({ ...ball(between(0.2, 3)), ...place }),
        () => ({ ...can(between(0.2, 3), between(0.2, 8)), ...place, ...lying }),
      ])()
    }))
  }

  it('the agent starts where it can stand, and at the origin whenever it can stand there', () => {
    let moved = 0, stayed = 0
    for (let n = 0; n < 200; n++) {
      const config = crowded(), file = migrated(config), [x, y, z] = startOf(config)
      const shown = JSON.stringify(config.objects.slice(1))
      withMover(file, (mover) => {
        expect(isBlocked(mover, [x, y, z]), shown).toBe(false)
        const isMoved = x !== 0 || y !== 0 || z !== 0
        expect(isBlocked(mover, [0, 0, 0]), shown).toBe(isMoved)
        if (isMoved) moved++
        else stayed++
        // There is nowhere nearer: no place around that is, with a little room, free on the floor
        const isFree = (px: number, pz: number) => !isBlocked(mover, [px, 0, pz]) && Math.abs(mover.feetY) < 1e-3
        const near = Math.hypot(x, y, z) - 0.3
        for (let i = 0; i < 24 && near > 0; i++) {
          const px = near * Math.sin((i * Math.PI) / 12), pz = near * Math.cos((i * Math.PI) / 12)
          const around = [[0, 0], [0.15, 0], [-0.15, 0], [0, 0.15], [0, -0.15]]
          expect(around.every(([dx, dz]) => isFree(px + dx!, pz + dz!)), `${[px, pz]} in ${shown}`).toBe(false)
        }
      })
    }
    expect([moved > 60, stayed > 20]).toEqual([true, true])
  })

  it('it is as tall as the mover makes it', () => {
    expect(withMover(migrated(maze()), mover => mover.top)).toBeCloseTo(BODY_HEIGHT, 12)
  })
})

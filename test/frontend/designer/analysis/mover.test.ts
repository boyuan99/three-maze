// The walkable map (src/designer/analysis/walkable.ts) against the truth: the mover that carries the
// animal (src/motion/mover.ts, ADR-0001 R3, R4), on Rapier in Node, in worlds from the partitioner.
//   - Run from the start in many directions, turning and bumping along walls, it must never stand
//     where the map says it cannot get to, one cell of tolerance.
//   - Led along the search's own way to places all over the map, it must arrive: what the map calls
//     reachable can be reached.
// The scenes have what the limits are about (docs/movement-and-collision-limits.md): steps of 0.28 and
// 0.31, doorways of 1.0 and 1.1 in straight and turned walls, pillars with gaps on either side of 1.04,
// lintels at 4.16 and 4.18, leaning walls, balls, drops, a gap and a low wall to jump over. No step
// between 0.285 and 0.3: the limit is 0.28, but about one run in a hundred slips onto one of those
// (measured 2026-12-24: the body clears it, and only the skin holds it back).
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompiledExperiment, Vec2 } from '../../../../src/compiler/ir.ts'
import { DEFAULT_RIG } from '../../../../src/designer/analysis/rig.ts'
import { REACHED } from '../../../../src/designer/analysis/space.ts'
import type { Space } from '../../../../src/designer/analysis/space.ts'
import { explore, walkableMap } from '../../../../src/designer/analysis/walkable.ts'
import { instantiate } from '../../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../../src/motion/mover.ts'
import type { HoverMover } from '../../../../src/motion/mover.ts'
import {
  box, cylinder, euler, floor, manifestOf, radialMaze, random, room, scene, spawn, sphere, tMaze, wall,
} from './scenes.ts'
import type { SceneParts } from './scenes.ts'

/** A closed hall on a floor, `half` cm from its middle to each wall. */
const hall = (half: number) =>
  [floor('ground', [-half, -half], [half, half]), ...room('hall', [-half, -half], [half, half])]
/** A wall across the hall at 15 degrees, with a doorway of the given width at (0, z). */
function turnedWall(name: string, width: number, z: number): ReturnType<typeof wall>[] {
  const t = (15 * Math.PI) / 180, at = (s: number): Vec2 => [s * Math.cos(t), z + s * Math.sin(t)]
  return [wall(`${name}Left`, at(-24.5), at(-width / 2)), wall(`${name}Right`, at(width / 2), at(24.5))]
}

const SCENES: Record<string, SceneParts> = {
  'a T-maze': tMaze({ stem: 60, arm: 40 }),
  'a radial maze': radialMaze({ arms: 7, length: 40, width: 7 }),
  doorways: {
    fall: 'none', primitives: [
      ...hall(20),
      wall('a', [-20, -7], [-0.55, -7]), wall('b', [0.55, -7], [20, -7]), // 1.1 wide: open
      wall('c', [-20, -14], [9.5, -14]), wall('d', [10.5, -14], [20, -14]), // 1.0 wide: closed
      ...turnedWall('open', 1.1, 7), ...turnedWall('closed', 1, 14),
    ],
  },
  pillars: {
    fall: 'none', primitives: [
      ...hall(16),
      // Round the start, 3.623 apart: gaps of 0.62, but 1.12 beside the thin one and 0.98 beside another
      ...Array.from({ length: 12 }, (_, i) => cylinder(`p${i}`, i === 3 ? 1 : i === 7 ? 1.14 : 1.5, 8,
        [7 * Math.cos((i * Math.PI) / 6), 4, 7 * Math.sin((i * Math.PI) / 6)])),
      sphere('ball', 3, [12, 1, 12]), cylinder('log', 2, 10, [11, 1, -11], { rotation: euler(0, 30, 90) }),
    ],
  },
  'a dome': { fall: 'none', primitives: [...hall(14), sphere('dome', 20, [-5, -19.5, 4])] },
  steps: {
    fall: 'gravity', primitives: [
      ...hall(20), box('first', [8, 0.28, 8], [0, 0.14, -8]), box('second', [8, 0.56, 4], [0, 0.28, -10]),
      box('third', [8, 0.84, 4], [0, 0.42, -14]), box('deck', [20, 0.84, 4], [8, 0.42, -18]),
      box('high', [4, 1.15, 4], [16, 0.575, -18]), box('kerb', [8, 0.31, 8], [-10, 0.155, 8]),
    ],
  },
  lintels: {
    fall: 'none', primitives: [
      ...hall(16),
      wall('a', [-16, -8], [-2, -8]), wall('b', [2, -8], [16, -8]), box('highEnough', [4, 2, 1], [0, 5.18, -8]),
      wall('c', [-16, 8], [-2, 8]), wall('d', [2, 8], [16, 8]), box('tooLow', [4, 2, 1], [0, 5.16, 8]),
    ],
  },
  'leaning walls': {
    fall: 'none', primitives: [
      ...hall(16), box('leaning', [16, 12, 1], [0, 3, -8], { rotation: euler(40, 0, 0) }),
      box('over', [10, 1, 10], [8, 4, 8], { rotation: euler(0, 0, 45) }),
      cylinder('mast', 1, 14, [-8, 4, 7], { rotation: euler(45, 0, 0) }),
    ],
  },
  drops: {
    fall: 'gravity', spawns: { start: spawn(0, 0, 5) }, primitives: [
      floor('deck', [-8, -8], [8, 8], 5), ...hall(30), floor('island', [11, -4], [19, 4], 5),
      box('lowWall', [60, 3, 1], [0, 1.5, 15]), wall('fence', [-30, -18], [30, -18], { height: 9 }),
    ],
  },
}

/** Goes on with the mover by one sample at a heading, in sub-steps as the motion core does (ADR-0001 R3). */
function step(mover: HoverMover, heading: number, distance: number, seconds: number): void {
  const n = Math.max(1, Math.ceil(distance / 0.25))
  const dx = -Math.sin(heading) * distance, dz = -Math.cos(heading) * distance
  for (let i = 0; i < n; i++) mover.subStep(dx, dz, n, () => {})
  mover.endSample(seconds, () => {})
}

const startOf = ({ world: { spawns: { start }, fall } }: CompiledExperiment) =>
  ({ x: start!.position[0], z: start!.position[2], feetY: start!.position[1], fall })

interface Stand { x: number, z: number, feet: number }

/** Positions of the mover standing on something, from runs in many directions with turns and slides. */
function wander(ir: CompiledExperiment, runs: number, samples: number): Stand[] {
  const next = random(11), world = instantiate(RAPIER, manifestOf(ir)), seen: Stand[] = []
  for (let run = 0; run < runs; run++) {
    const mover = createHoverMover(RAPIER, world.world, startOf(ir)), rate = [20, 60, 120][run % 3]!
    const speed = run % 4 === 0 ? DEFAULT_RIG.maxSpeed : 10 + 100 * next()
    let heading = (2 * Math.PI * run) / runs, turning = 0
    for (let i = 0; i < samples && mover.feetY > -30; i++) {
      if (next() < 0.03) turning = 0.4 * (next() - 0.5)
      if (next() < 0.06) turning = 0
      heading += turning
      step(mover, heading, speed / rate, 1 / rate)
      if (mover.contact && next() < 0.2) heading += 3 * (next() - 0.5)
      if (!mover.airborne) seen.push({ x: mover.x, z: mover.z, feet: mover.feetY })
    }
    mover.free()
  }
  world.world.free()
  return seen
}

/** The way the search took to a place, from where it began. */
function wayTo(space: Space, place: number): number[] {
  const way: number[] = []
  for (let p = place; p >= 0; p = space.cameFrom(p)) way.unshift(p)
  return way
}

describe('the real mover and the walkable map', () => {
  beforeAll(async () => { await RAPIER.init() })

  it.each(Object.entries(SCENES))('it stays on reachable cells in %s', (name, parts) => {
    // On cells of 0.5 cm, as a maze of 2 m has them: pressed into a wedge, the mover gets up to 0.2 cm
    // deeper than the 0.02 cm skin alone would let it
    const ir = scene(parts), map = walkableMap(ir, DEFAULT_RIG, { cell: 0.5 })
    const coarse = explore(ir.world, DEFAULT_RIG, ['start'], { coarse: true }).space
    // Fewer runs where Rapier's casts take milliseconds: between pillars, and at a dome's rim, which
    // leans about 30 degrees
    const [runs, samples] = name === 'a dome' ? [8, 120] : name === 'pillars' ? [12, 120] : [20, 160]
    const seen = wander(ir, runs, samples)
    expect(seen.length).toBeGreaterThan(0.6 * runs * samples)
    const near = [-1, 0, 1].flatMap(i => [-1, 0, 1].map((j): Vec2 => [i, j]))
    const outside = seen.filter(({ x, z }) => !near.some(([i, j]) =>
      ['reachable', 'edge'].includes(map.stateAt(x + i * map.cell, z + j * map.cell).state)))
    expect(outside).toEqual([])
    // The coarser search behind the checks, by its own parts of 0.7 cm, and at the same height
    const part = coarse.cell / coarse.parts
    const missed = seen.filter(({ x, z, feet }) => !near.some(([i, j]) => coarse.surfaces.some((surface) => {
      const place = coarse.placeAt(x + i * part, z + j * part, surface)
      return place >= 0 && coarse.stateOf(place) === REACHED && Math.abs(coarse.heightOf(place) - feet) < 0.12
    })))
    expect(missed).toEqual([])
  })

  it.each(Object.entries(SCENES))('it gets to what is called reachable in %s', (_, parts) => {
    const ir = scene(parts), { space } = explore(ir.world, DEFAULT_RIG, ['start'], { coarse: true })
    const start = startOf(ir), first = space.land(start.x, start.z, start.feetY), places: number[] = []
    // By walking alone, without a fall
    for (const p of space.placesOf(REACHED)) if (wayTo(space, p)[0] === first) places.push(p)
    const next = random(3), world = instantiate(RAPIER, manifestOf(ir))
    for (let i = 0; i < 16; i++) {
      const target = places[Math.floor(next() * places.length)]!, way = wayTo(space, target).map(space.pointOf)
      const mover = createHoverMover(RAPIER, world.world, start), goal = way.at(-1)!
      for (let k = 0, steps = 0; k < way.length && steps < 9000; steps++) {
        const { x, z } = way[k]!, off = Math.hypot(x - mover.x, z - mover.z)
        if (off < 0.05) k++
        else step(mover, Math.atan2(mover.x - x, mover.z - z), Math.min(off, 0.25), 1 / 120)
      }
      const isThere = Math.hypot(mover.x - goal.x, mover.z - goal.z) < 0.1
      const isUpThere = Math.abs(mover.feetY - space.heightOf(target)) < 0.05
      expect({ goal, isThere, isUpThere }).toEqual({ goal, isThere: true, isUpThere: true })
      mover.free()
    }
    world.world.free()
  })

  it('passes the doorways that the map calls open and no other', () => {
    const ir = scene(SCENES.doorways!), map = walkableMap(ir, DEFAULT_RIG)
    const world = instantiate(RAPIER, manifestOf(ir)), turned = Math.PI - (15 * Math.PI) / 180
    // Aimed at the middle of each doorway from 2.5 cm before it, on lines up to 0.3 cm beside it
    const doorways: Array<[x: number, z: number, heading: number, open: boolean]> =
      [[0, -7, 0, true], [10, -14, 0, false], [0, 7, turned, true], [0, 14, turned, false]]
    for (const [x, z, heading, open] of doorways) {
      const ax = -Math.sin(heading), az = -Math.cos(heading)
      expect(map.stateAt(x + 2 * ax, z + 2 * az).state).toBe(open ? 'reachable' : 'unreachable')
      let through = 0
      for (const off of [-0.3, -0.03, 0, 0.02, 0.25]) {
        const from = { x: x - 2.5 * ax + off * az, z: z - 2.5 * az - off * ax }
        const mover = createHoverMover(RAPIER, world.world, { ...from, fall: 'none' })
        for (let i = 0; i < 120; i++) step(mover, heading, 0.1, 1 / 120)
        if ((mover.x - x) * ax + (mover.z - z) * az > 1) through++
        mover.free()
      }
      expect({ x, z, through }).toEqual({ x, z, through: open ? 5 : 0 })
    }
    world.world.free()
  })
})

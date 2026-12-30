// The shortest ways (src/designer/walk/ways.ts, net.ts): how long they are, that they lead round walls and
// keep off them, however thin the walls and however wide the cells of the map, up steps but not over
// ledges, and out of a zone as well as into it.
import { describe, expect, it } from 'vitest'
import type { CompileResult, Vec2 } from '../../../../src/compiler/ir.ts'
import type { Way, Ways } from '../../../../src/designer/walk/ways.ts'
import type { SceneNode, World } from '../../../../src/experiment/types.ts'
import { box, compiled, hall, maze, wall, waysOf } from './fixture.ts'

const waysIn = (result: CompileResult, cell?: number): Ways => waysOf(result, cell)(result.ir!.initialWorld)
const inHall = (world: Partial<World>) => waysIn(compiled(hall(world)))

/** Follows a way as the walker does, in steps of at most 1 cm. */
function follow(way: Way, x: number, z: number): Vec2[] {
  const path: Vec2[] = [[x, z]]
  for (let n = 0; n < 2000; n++) {
    const ahead = way.ahead(x, z, 6)
    if (!ahead) return path
    const d = Math.hypot(ahead[0] - x, ahead[1] - z), share = Math.min(1, 1 / d)
    x += (ahead[0] - x) * share
    z += (ahead[1] - z) * share
    path.push([x, z])
  }
  throw new Error('the way has no end')
}

describe('the shortest way', () => {
  it('is as long as it is, straight and round a corner', () => {
    const zones = { goal: box([0, 5, -25], [4, 10, 4]) }
    const open = inHall({ zones }).to({ zone: 'goal' })
    // To the near border of the zone, in every direction as the crow flies; 0 in it
    for (const [x, z] of [[0, 0], [10, 0], [-25, 5], [25, -20], [-7, -28], [20, 27]] as const) {
      const straight = Math.hypot(Math.max(0, Math.abs(x) - 2), Math.max(0, Math.abs(z + 25) - 2))
      expect(open.distance(x, z)).toBeCloseTo(straight, 6)
      expect(open.roughly(x, z)).toBeLessThan(1.09 * straight + 1.5)
    }
    expect(open.distance(1, -26)).toBe(0)
    // A wall across with a gap at the right: 20 cm to the side, and back
    const round = inHall({ zones, objects: [wall('across', [-30, -10], [20, -10])] }).to({ zone: 'goal' })
    const least = Math.hypot(21.02, 9) + 1 + Math.hypot(19.02, 12)
    expect(round.distance(0, 0)).toBeGreaterThan(least)
    // It goes through the middle of the gap, not past the end of the wall
    expect(round.distance(0, 0)).toBeLessThan(1.12 * least)
  })

  it('goes straight to the goal in the open, and to a point', () => {
    const ways = inHall({ zones: { goal: box([20, 5, -20], [6, 10, 6]) } }), into = ways.to({ zone: 'goal' })
    // Half a centimetre behind the border, whatever the raster says
    expect(into.ahead(0, -5, 6)).toEqual([17.5, expect.closeTo(-17.5, 6)])
    expect(into.ahead(18, -19, 6)).toBeNull()
    const path = follow(into, -20, 13), length = Math.hypot(20 + 17.5, 13 + 17.5)
    expect(path.length).toBeLessThan(length + 3)
    expect(ways.to({ x: 7, z: 3 }).ahead(-20, 21, 6)).toEqual([7, 3])
    expect(ways.to({ x: 7, z: 3 }).distance(-20, 21)).toBeCloseTo(Math.hypot(27, 18), 6)
  })

  it('leads into a zone that is thinner than a cell, and to one smaller than it', () => {
    const line = inHall({ zones: { line: box([0, 5, -20.1], [20, 10, 0.1]) } }).to({ zone: 'line' })
    expect(line.distance(0, 0)).toBeCloseTo(20.05, 6)
    expect(follow(line, 3, 0).at(-1)![1]).toBeCloseTo(-20.1, 3)
    const ground: SceneNode = { type: 'box', id: 'ground', size: [1200, 1, 1200], position: [0, -0.5, 0] }
    const spot = inHall({ objects: [ground], zones: { spot: box([101, 5, -101], [1, 10, 1]) } })
    expect(spot.map.cell).toBeGreaterThan(2)
    expect(spot.to({ zone: 'spot' }).distance(0, 0)).toBeCloseTo(Math.hypot(100.5, 100.5), 6)
  })

  it('leads through every corridor of a maze and keeps to the middle', () => {
    const result = maze('serpentine'), way = waysIn(result).to({ zone: 'goal' })
    const [x, , z] = result.ir!.world.spawns.start!.position, path = follow(way, x, z)
    expect(path.length).toBeGreaterThan(150)
    // Nowhere nearer to a wall than half the corridor's free width allows, but for the corners it cuts
    const { map } = waysIn(result), around = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const
    const near = path.filter(([px, pz]) => around.some(([dx, dz]) => map.stateAt(px + dx, pz + dz).state !== 'reachable'))
    expect(near.length / path.length).toBeLessThan(0.05)
  })

  it('climbs steps of 0.28 and goes round one of 1 cm', () => {
    const zones = { goal: box([0, 5, -20], [6, 12, 6]) }
    const over = (step: ReturnType<typeof box>) =>
      inHall({ zones, objects: [{ type: 'box', id: 'step', ...step }] }).to({ zone: 'goal' })
    const low = over(box([0, 0.14, -10], [60, 0.28, 10])), high = over(box([0, 0.5, -10], [40, 1, 10]))
    expect(low.distance(0, 0)).toBeLessThan(19)
    expect(high.distance(0, 0)).toBeGreaterThan(40)
    expect(follow(high, 0, 0).every(([x, z]) => Math.abs(x) > 20 || Math.abs(z + 10) > 5)).toBe(true)
  })

  it('leads up to a zone that begins above the floor, by the steps, not to its edge over the floor', () => {
    // A platform with steps at the back; the zone is wider than it, and high enough to be entered up there only
    const step = (id: string, z: number, height: number): SceneNode =>
      ({ type: 'box', id, size: [6, height, 3], position: [0, height / 2, z] })
    const objects = [step('platform', -18, 0.84), step('upper', -21, 0.56), step('lower', -24, 0.28)]
    const way = inHall({ objects, zones: { up: box([0, 3.4, -18], [20, 3, 10]) } }).to({ zone: 'up' })
    // Round the platform and up from behind; 13 cm on over the floor one is under the zone, not in it
    expect(way.distance(0, 0)).toBeGreaterThan(30)
    expect(way.distance(0, 0)).toBeLessThan(50)
    expect(way.distance(-6, -18)).toBeGreaterThan(8)
    const [x, z] = follow(way, 0, 0).at(-1)!
    expect([Math.abs(x) < 3, z > -19.6 && z < -16.4]).toEqual([true, true])
  })

  it('leads out of a zone, and nowhere where a wall closes it in', () => {
    const out = inHall({ zones: { here: box([0, 5, 0], [20, 10, 20]) } }).to({ zone: 'here', outside: true })
    const [x, z] = follow(out, 2, 1).at(-1)!
    expect(Math.max(Math.abs(x), Math.abs(z))).toBeGreaterThan(9.9)
    expect(out.distance(2, 1)).toBeLessThan(10)
    const zones = { far: box([0, 5, -25], [6, 10, 6]) }
    const closed = inHall({ zones, objects: [wall('across', [-30, -10], [30, -10])] }).to({ zone: 'far' })
    expect([closed.distance(0, 0), closed.ahead(0, 0, 5)]).toEqual([Infinity, null])
  })

  it('can be looked for in slices', () => {
    const ways = waysIn(maze('openField')), whole = ways.to({ x: 0, z: 0 }), sliced = ways.to({ x: 0, z: 0 })
    let slices = 0
    while (!sliced.advance(0.01)) slices++
    expect(slices).toBeGreaterThan(3)
    expect(sliced.distance(12, 9)).toBe(whole.distance(12, 9))
  })

  it('is found for the free place next to a wall without jumping over it', () => {
    // A paper wall: beside it is more room on the other side, but not for who stands on this one
    const objects: SceneNode[] = [{ type: 'wall', id: 'paper', from: [0, -30], to: [0, 30], height: 10, thickness: 0.1 }, wall('near', [-2.5, -30], [-2.5, 30])]
    const at = inHall({ objects }).nearest(-0.6, 0, { free: true })!
    expect(at.x).toBeLessThan(-0.5)
    expect(at.x).toBeGreaterThan(-1.6)
  })

  it('finds the nearest place to stand', () => {
    const ways = inHall({ objects: [{ type: 'cylinder', id: 'pillar', radius: 4, height: 10, position: [10, 5, 0] }] })
    expect(ways.nearest(-3, 7)).toEqual({ x: -3, z: 7, feetY: expect.closeTo(0, 5) })
    const beside = ways.nearest(10.5, 0)!
    expect(Math.hypot(beside.x - 10, beside.z)).toBeGreaterThan(4.4)
    expect(Math.hypot(beside.x - 10, beside.z)).toBeLessThan(5.2)
    expect(ways.nearest(500, 0)!.x).toBeCloseTo(30, 0)
  })
})

describe('the ways of a world with wide cells', () => {
  /** The hall with its floor in the middle of a larger one, for which the map takes cells of 2 cm. */
  const wide = (objects: SceneNode[], zones: World['zones']) =>
    inHall({ objects: [{ type: 'box', id: 'ground', size: [560, 1, 560], position: [0, -0.5, 0] }, ...objects], zones })

  it('lead round a wall however thin it is, and nowhere where it has no end', () => {
    const zones = { goal: box([0, 5, -20], [10, 10, 10]) }
    for (const thickness of [0.05, 0.4, 1]) {
      // In the middle of a cell, and on the border of two
      for (const z of [-9, -8]) {
        const across: SceneNode = { type: 'wall', id: 'across', from: [-150, z], to: [40, z], height: 10, thickness }
        const ways = wide([across], zones), way = ways.to({ zone: 'goal' }), round = Math.hypot(40, z) + Math.hypot(35, 15 + z)
        expect(ways.map.cell).toBe(2)
        expect(way.distance(0, 0)).toBeGreaterThan(round)
        expect(way.distance(0, 0)).toBeLessThan(1.15 * round)
        // Also for who stands right at the wall, on this side or on that; one gets off it first
        expect(way.distance(0, z + thickness / 2 + 0.53)).toBeGreaterThan(70)
        expect(way.distance(0, z + thickness / 2 + 0.53)).toBeLessThan(1.2 * round)
        expect(way.distance(0, z - thickness / 2 - 0.53)).toBeLessThan(20)
      }
    }
    const room = [[-10, -10], [10, -10], [10, 10], [-10, 10], [-10, -10]] as Array<[number, number]>
    const closed: SceneNode[] = room.slice(1).map((to, i) =>
      ({ type: 'wall', id: `side${i}`, from: room[i]!, to, height: 10, thickness: 0.2 }))
    const shut = wide(closed, zones).to({ zone: 'goal' })
    expect([shut.distance(0, 0), shut.ahead(0, 0, 5)]).toEqual([Infinity, null])
  })

  it.each(['tMaze', 'yMaze', 'radialArm', 'figureEight', 'serpentine', 'gridMaze', 'openField'])(
    'are as long in the %s as those on fine cells', (id) => {
      const result = maze(id), { world } = result.ir!, [x, , z] = world.spawns.start!.position, fine = waysIn(result)
      expect(fine.map.cell).toBeLessThanOrEqual(0.5)
      for (const cell of [1, 2, 5]) {
        const ways = waysIn(result, cell)
        for (const zone of Object.keys(world.zones)) {
          const length = fine.to({ zone }).distance(x, z)
          expect(Math.abs(ways.to({ zone }).distance(x, z) - length)).toBeLessThanOrEqual(0.08 * length)
        }
      }
    })
})

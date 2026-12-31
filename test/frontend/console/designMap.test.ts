// The map of a world of an experiment (src/console/designMap.ts): what is drawn of it, at an angle and on a hill too, the
// places of its task, and the ways of the animal in it. That it lies and is drawn as a maze of v0.3 is the part of map.ts.
import { describe, expect, it } from 'vitest'
import { planOf, planWith } from '../../../src/console/designMap.ts'
import type { DesignPlan } from '../../../src/console/designMap.ts'
import { layOut } from '../../../src/console/map.ts'
import type { PositionRow } from '../../../src/console/plan.ts'
import type { SceneNode, Task } from '../../../src/experiment/types.ts'
import { corridor, designOf, shipped } from './designs.ts'

const PAID: Task = { stateMachine: { initial: 'run', states: { run: { on: { 'enter:goal': [{ do: [{ reward: { durationMs: 50 } }] }] } } } } }
const at = (x: number, z: number, y = 0): PositionRow => [0, x, z, y, 0, 1]

/** The rings of path data as points; a disc by the ends of its diameters */
const ringsOf = (d: string) => (d.match(/M[^M]+/g) ?? []).map(ring => [...ring.matchAll(/[ML](\S+) ([^LZa]+)/g)].map(([, x, z]) => [Number(x), Number(z)] as [x: number, z: number]))
/** Whether some filled path data covers a point: rings that go round the other way are holes */
function covers(d: string, x: number, z: number): boolean {
  const winds = ringsOf(d).reduce((sum, ring) => sum + ring.reduce((turns, [ax, az], i) => {
    const [bx, bz] = ring[(i + 1) % ring.length]!
    if (az <= z === bz <= z || ax + (z - az) / (bz - az) * (bx - ax) <= x) return turns
    return turns + (bz > az ? 1 : -1)
  }, 0), 0)
  return winds !== 0
}
const area = (d: string) => Math.abs(ringsOf(d).reduce((sum, ring) => sum + ring.reduce((twice, [x, z], i) => {
  const [ax, az] = ring.at(i - 1)!
  return twice + ax * z - x * az
}, 0) / 2, 0))
const place = ({ places }: DesignPlan, id: string) => places.find(one => one.id === id)!

describe('the map of a corridor', () => {
  const design = designOf({ day: corridor() }, PAID), plan = planOf(design)

  it('has its floor inside the walls, the walls, and the place where water is given', () => {
    expect(plan.bounds).toEqual({ x0: -7, x1: 7, z0: -96, z1: 6 })
    expect([covers(plan.floors[0]!, 0, -45), covers(plan.floors[0]!, 0, 20), covers(plan.walls, 6.5, -45), covers(plan.walls, 0, -45)]).toEqual([true, false, true, false])
    // The zone, but for the skin of the walls that the map leaves to them
    expect(area(plan.rewards)).toBeCloseTo(12 * 10, -1)
    expect([covers(plan.rewards, 0, -84.9), covers(plan.rewards, 0, -85.1), covers(plan.rewards, 5.9, -80)]).toEqual([true, false, true])
    // Lines at its two ends only, not along the walls, nor where one piece of the floor meets another
    expect(ringsOf(plan.ends).map(line => line.map(([, z]) => z)).sort()).toEqual([[-75, -75], [-85, -85]])
    const piece: SceneNode = { type: 'box', id: 'piece', size: [14, 1, 5], position: [0, -0.5, -80] }
    expect(planOf(designOf({ day: corridor({ objects: [piece] }) }, PAID)).ends).toBe(plan.ends)
    expect([plan.scenery, plan.blocks, plan.above]).toEqual(['', '', ''])
    expect([plan.world, plan.floor, plan.start]).toEqual(['day', [12, 100], [0, 0, 0, 0, 0, 0]])
  })

  it('names its places, which say whether the animal is there', () => {
    expect(plan.places.map(({ id, isRewarded, at }) => [id, isRewarded, at])).toEqual([['goal', true, [0, -80]]])
    const { holds } = place(plan, 'goal')
    expect([at(0, -80), at(0, -74.6), at(0, -74.4), at(0, -90)].map(holds)).toEqual([true, true, false, false])
  })

  it('lies on the floors on which the animal would be in it, and not on others inside its outline', () => {
    // A zone as high as the animal's zone point and no higher, with a platform in it
    const step: SceneNode = { type: 'box', id: 'step', size: [7, 1.5, 16], position: [0, 0.75, -70] }
    const { d } = place(planOf(designOf({ day: corridor({ zones: { goal: { position: [0, 1, -70], size: [12, 2, 30] } }, objects: [step] }) })), 'goal')
    expect([covers(d, 0, -70), covers(d, 5, -70), covers(d, 0, -58)]).toEqual([false, true, true])
  })

  it('shows no water without a task, but the place all the same', () => {
    const { rewards, ends, places } = planOf(designOf({ day: corridor() }))
    expect([rewards, ends, places.map(({ id, isRewarded }) => [id, isRewarded])]).toEqual(['', '', [['goal', false]]])
  })

  it('is the same object for the same design and world, and another one for another world', () => {
    const two = designOf({ day: corridor(), dusk: corridor({ zones: {} }) }, PAID)
    expect(planOf(two)).toBe(planOf(two, 'day'))
    expect([planOf(two).world, planOf(two, 'dusk').world, planOf(two, 'dusk').places]).toEqual(['day', 'dusk', []])
    expect(() => planOf(two, 'night')).toThrow('no world "night"')
  })

  it('lies in the room of a page as a maze of v0.3 does', () => {
    const laid = layOut(plan, 522, 340), [x, y] = laid.at(0, 0), [ahead] = laid.at(0, -50)
    expect(laid.isTurned).toBe(true)
    expect(ahead).toBeGreaterThan(x)
    expect(y).toBeCloseTo(laid.height / 2)
  })
})

describe('a line that a setting moves', () => {
  const edges = { '+z': { var: 'endCm', times: -1 } } as const
  const task: Task = { ...PAID, variables: { endCm: { initial: 75, setting: { label: 'Trial ends at', min: 20, max: 80 } }, other: { initial: 1, setting: { label: 'Other', min: 0, max: 9 } } } }
  const design = designOf({ day: corridor({ zones: { goal: { position: [0, 4, -80], size: [12, 8, 10], edges } } }), dusk: corridor() }, task)
  const linesAt = (value: number) => ringsOf(planWith(design, 'day', [{ name: 'endCm', value }]).ends).map(line => line[0]![1]).sort((a, b) => b - a)

  it('is where the settings have it, and so is the green', () => {
    expect([linesAt(75), linesAt(30), linesAt(52.5)]).toEqual([[-75, -85], [-30, -85], [-52.5, -85]])
    const near = planWith(design, 'day', [{ name: 'endCm', value: 30 }])
    expect([covers(near.rewards, 0, -40), covers(planOf(design, 'day').rewards, 0, -40)]).toEqual([true, false])
    expect(place(near, 'goal').holds(at(0, -40))).toBe(true)
    // All else of the plan is the same
    const { rewards: _, ends: __, places: ___, ...rest } = near
    expect(planOf(design, 'day')).toMatchObject(rest)
  })

  it('leaves the plan the same object as long as nothing moves', () => {
    const plan = planOf(design, 'day')
    for (const settings of [[], [{ name: 'endCm', value: 75 }], [{ name: 'other', value: 3 }], [{ name: 'gone', value: 3 }], [{ name: 'endCm', value: 500 }]]) expect(planWith(design, 'day', settings)).toBe(plan)
    const near = planWith(design, 'day', [{ name: 'endCm', value: 30 }])
    expect(planWith(design, 'day', [{ name: 'other', value: 3 }, { name: 'endCm', value: 30 }])).toBe(near)
    expect(planWith(design, 'dusk', [{ name: 'endCm', value: 30 }])).toBe(planOf(design, 'dusk'))
    // Also without the name of the world, and with what the session began with
    expect(planWith(design, undefined, [{ name: 'endCm', value: 30 }])).toBe(near)
    expect(planWith({ ...design, settings: { endCm: 30 } }, 'day').ends).toBe(near.ends)
  })
})

describe('what stands in a world', () => {
  const withThing = (thing: object) => planOf(designOf({ day: corridor({ objects: [{ id: 'thing', position: [2, 1, -30], ...thing } as never] }) }))
  const PILLAR = { type: 'cylinder', radius: 1, height: 2 }, DISC = 'M1 -30a1 1 0 1 1 2 0a1 1 0 1 1 -2 0Z'

  it('is a low block, a wall, scenery or something above, by its height and its collider', () => {
    expect(withThing(PILLAR).blocks).toBe(DISC)
    expect(withThing({ ...PILLAR, height: 9, position: [2, 4.5, -30] }).walls).toContain(DISC)
    expect(withThing({ ...PILLAR, collider: 'none' }).scenery).toBe(DISC)
    expect(withThing({ ...PILLAR, position: [2, 9, -30] }).above).toBe(DISC)
  })

  it('and a sign on a wall is a line', () => {
    const { scenery } = withThing({ type: 'plane', size: [4, 3], position: [-5.9, 4, -30], yaw: 90 })
    expect(ringsOf(scenery).map(ring => [...ring].sort(([, a], [, b]) => a - b))).toEqual([[[-5.9, -32], [-5.9, -28]]])
  })

  it('keeps its shape at an angle, and its rims are rims there too', () => {
    const arm = (yaw: number) => corridor({ objects: [{
      type: 'group', id: 'turned', position: [200, 0, 0], yaw, children: [
        { type: 'box', id: 'slab', size: [30, 1, 30], position: [0, -0.5, 0] }, { type: 'box', id: 'rim', size: [20, 1.6, 1], position: [0, 0.8, 10] }
      ]
    }] })
    for (const yaw of [0, 45, 90]) {
      const { blocks, floors } = planOf(designOf({ day: arm(yaw) })), turn = yaw * Math.PI / 180
      expect(Math.abs(area(blocks) - 20), `${yaw}`).toBeLessThan(0.2)
      expect(covers(blocks, 200 + 10 * Math.sin(turn), 10 * Math.cos(turn))).toBe(true)
      expect(floors.join('')).not.toBe('')
    }
  })

  it('far away does not make the map small, but the start is on it, wherever it is', () => {
    const { bounds } = withThing({ ...PILLAR, position: [900, 50, -30], collider: 'none' })
    expect(bounds).toEqual(planOf(designOf({ day: corridor() })).bounds)
    expect(planOf(designOf({ day: corridor({ fall: 'gravity', spawns: { start: { position: [0, 0, 30] } } }) })).bounds).toEqual({ ...bounds, z1: 30 })
  })
})

describe('a path that winds up a hill', () => {
  const plan = planOf(shipped('terraces'))

  it('is a floor all the way, over the walls below it', () => {
    // From the start round the hill, over the corner where the path crosses the foot of its next turn, to the top
    const way: Array<[number, number]> = [
      [-40, 41], [-40, -40], [40, -40], [40, 40], [-29.5, 40], [-29.5, 34.5], [-29.5, -29.5], [29.5, -29.5], [29.5, 29.5], [-20, 29.5], [-20, 24.5], [0, 0]
    ]
    for (const [x, z] of way) {
      expect(plan.floors.some(d => covers(d, x, z)), `floor at ${x}, ${z}`).toBe(true)
      expect(covers(plan.walls, x, z) || covers(plan.blocks, x, z), `wall at ${x}, ${z}`).toBe(false)
    }
    expect(plan.floors.length).toBeGreaterThan(10)
  })

  it('and beside each turn of it stands the rim that holds the animal on it', () => {
    for (const x of [-34.5, -24.5, 24.5, 34.5]) expect(covers(plan.walls, x, 0) || covers(plan.blocks, x, 0), `${x}`).toBe(true)
  })

  it('has the place on the top, which is of no other floor', () => {
    expect(plan.rewards).not.toBe('')
    const { holds } = place(plan, 'summit')
    expect([at(0, 0, 23.5), at(0, 0, 0), at(-29.5, 0, 14)].map(holds)).toEqual([true, false, false])
  })
})

it('takes a world with thousands of things in it', () => {
  // 4,000 pillars on a field of 6 x 6 m
  const objects = Array.from({ length: 4000 }, (_, i) =>
    ({ type: 'cylinder' as const, id: `p${i}`, radius: 1, height: 9, position: [9 * (i % 64) - 288, 4.5, 9 * Math.floor(i / 64) + 10] as [number, number, number] }))
  const { walls } = planOf(designOf({ field: corridor({ objects: [{ type: 'box', id: 'field', size: [620, 1, 620], position: [0, -0.5, 316] }, ...objects] }) }))
  expect(walls.match(/a1 1/g)).toHaveLength(8000)
})

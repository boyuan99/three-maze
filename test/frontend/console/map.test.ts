// The map of a page (src/console/map.ts): the lines at which water is given, how a maze lies in the room there is, the
// ways of many trials, the animal and the lengths. The shapes themselves are those of plan.ts, with tests of its own.
import { describe, expect, it } from 'vitest'
import { animalAt, fan, isLong, layOut, LENGTHS, measuredPlan, placeOfProblem, placesOf, planWith, rulerOf, wayIn, waysOf } from '../../../src/console/map.ts'
import type { Laid } from '../../../src/console/map.ts'
import type { PositionRow } from '../../../src/console/plan.ts'
import { allMazes, readMaze } from '../v0Reference/harness.ts'

const maze = (name: string) => readMaze(allMazes().find(found => found.name === name)!)
const HALLWAY = maze('Hallway04'), CORRIDOR = maze('LCorridor')
const END = (value: number) => [{ name: 'WATER_DURATION_MS', value: 70 }, { name: 'TRIAL_END_Y', value }]
const row = (x: number, z: number, heading = 0, s = 0): PositionRow => [1000 * s, x, z, 2, heading, 1]
/** Where a transform puts a place, by the numbers of its matrix */
const by = ({ transform }: Laid, x: number, z: number) => {
  const [a, b, c, d, e, f] = transform.match(/-?[\d.]+/g)!.map(Number) as [number, number, number, number, number, number]
  return [a * x + c * z + e, b * x + d * z + f]
}

describe('the lines at which water is given', () => {
  it('are the bounds of the places, and not the joints of the floor, which is of three pieces there', () => {
    const at = (value: number) => [...planWith(HALLWAY, END(value)).ends.matchAll(/M([-\d.]+) ([-\d.]+)L([-\d.]+) ([-\d.]+)/g)].map(line => line.slice(1).map(Number))
    for (const value of [60, 70, 85]) {
      const lines = at(value)
      expect(new Set(lines.flatMap(([, z0, , z1]) => [z0, z1]))).toEqual(new Set([value, -value]))
      expect(lines.reduce((sum, [x0, , x1]) => sum + Math.abs(x1! - x0!), 0), 'one line across each end').toBe(80)
    }
    expect(planWith(HALLWAY).ends).toBe('')
    expect(planWith(CORRIDOR, [{ name: 'TRIAL_END_X', value: 55 }]).ends).toBe('M55 -57L55 -83')
  })

  it('belong to the maze and its settings: the same object as long as these are the same', () => {
    expect(planWith(HALLWAY, END(60))).toBe(planWith(HALLWAY, END(60)))
    expect(planWith(HALLWAY, END(61))).not.toBe(planWith(HALLWAY, END(60)))
    expect(planWith(maze('Hallway04'), END(60))).not.toBe(planWith(HALLWAY, END(60)))
  })

  it('bound places by themselves, which say whether a trial ended in them', () => {
    const [ahead, behind] = placesOf(HALLWAY, END(60))
    expect([row(0, -60.2), row(0, -59.6), row(0, -59.4), row(0, 60.2)].map(at => [ahead!.holds(at), behind!.holds(at)])).toEqual([[true, false], [true, false], [false, false], [false, true]])
    expect(ahead!.d).not.toBe(behind!.d)
    const [side] = placesOf(CORRIDOR, [{ name: 'TRIAL_END_X', value: 55 }])
    expect([side!.holds(row(54.6, -70)), side!.holds(row(54.4, -70))]).toEqual([true, false])
    expect(placesOf(HALLWAY, [])).toEqual([])
  })
})

describe('a maze in the room that a page has', () => {
  it('lies on its side if it is a track, and all of it is in the picture', () => {
    for (const [plan, width, height] of [[planWith(HALLWAY), 522, 340], [planWith(CORRIDOR), 326, 420], [planWith(HALLWAY), 60, 300]] as const) {
      const laid = layOut(plan, width, height), { x0, x1, z0, z1 } = plan.bounds
      expect(laid.width).toBeLessThanOrEqual(width + 1e-9)
      expect(laid.height).toBeLessThanOrEqual(height + 1e-9)
      for (const [x, z] of [[x0, z0], [x1, z1], [0, 0], [x0, z1]] as const) {
        const [left, top] = laid.at(x, z)
        expect(left).toBeGreaterThanOrEqual(1 - 1e-9)
        expect(left).toBeLessThanOrEqual(laid.width - 1 + 1e-9)
        expect(top).toBeGreaterThanOrEqual(1 - 1e-9)
        expect(top).toBeLessThanOrEqual(laid.height - 1 + 1e-9)
        by(laid, x, z).forEach((value, i) => expect(value).toBeCloseTo([left, top][i]!, 0))
      }
    }
    expect([layOut(planWith(HALLWAY), 522, 340).isTurned, layOut(planWith(HALLWAY), 60, 300).isTurned, layOut(planWith(CORRIDOR), 326, 420).isTurned]).toEqual([true, false, false])
    expect([isLong(planWith(HALLWAY)), isLong(planWith(CORRIDOR))]).toEqual([true, false])
    const track = (x1: number, z1: number) => isLong({ bounds: { x0: 10, x1, z0: -20, z1 } })
    expect([track(50, 80), track(50, 85), track(110, 20), track(115, 20)]).toEqual([false, true, false, true])
  })

  it('fills the room in one direction, but for the margin that was asked for', () => {
    const { width, height, scale, at } = layOut(planWith(CORRIDOR), 300, 200, { margin: 6 }), { x0, z0 } = planWith(CORRIDOR).bounds
    expect([height, width < 300, scale]).toEqual([200, true, 188 / 96])
    expect(at(x0, z0)).toEqual([6, 6])
  })

  it('has ahead to the right when it is turned, and the animal looks there', () => {
    const laid = layOut(planWith(HALLWAY), 522, 340), [x0] = laid.at(0, 0), [x1, y1] = laid.at(0, -50)
    expect(x1).toBeGreaterThan(x0)
    expect(laid.at(5, -50)[1]).toBeGreaterThan(y1) // what is to its right lies below
    expect([laid.angle(0), laid.angle(Math.PI / 2), layOut(planWith(CORRIDOR), 300, 300).angle(-Math.PI / 2)]).toEqual([90, 0, 90])
    expect(animalAt(laid, row(0, -50, Math.PI / 6))).toBe(`translate(${(x1 - 30).toFixed(1)}px, ${(y1 - 30).toFixed(1)}px) rotate(60.0deg)`)
  })

  it('is drawn wider than it is where a way could not be told from the walls', () => {
    const plain = layOut(planWith(HALLWAY), 48, 24), wide = layOut(planWith(HALLWAY), 48, 24, { least: 14 })
    expect(plain.height).toBeLessThan(14)
    expect([wide.width, wide.height, wide.scale]).toEqual([plain.width, 16, plain.scale])
  })

  it('has its lengths above and at the left, and its start with the arrow of the animal', () => {
    const { laid, ...track } = measuredPlan(planWith(HALLWAY), [40, 200], 522, 294), { laid: its, ...corridor } = measuredPlan(planWith(CORRIDOR), [86, 96], 500, 300)
    // The lines go from 3 px inside one end of the plan to 3 px inside the other, 14 px away from it
    expect(track).toEqual({
      width: 514, height: 134, viewBox: '-30 -30 514 134', lines: 'M3 -14H481M-14 3V101', ticks: 'M-0.5 -10.5l7-7M477.5 -10.5l7-7M-17.5 6.5l7-7M-17.5 104.5l7-7',
      figures: [{ x: 242, y: -10, turn: 0, text: '200 cm' }, { x: -10, y: 52, turn: -90, text: '40' }], start: 'translate(242.0 51.9) rotate(90)'
    })
    expect([Math.round(laid.width) + LENGTHS, Math.round(laid.height) + LENGTHS]).toEqual([514, 134])
    expect([corridor.figures.map(({ text }) => text), corridor.start, corridor.height]).toEqual([['86 cm', '96'], 'translate(36.9 225.1) rotate(0)', 292])
    expect(its.at(0, 0).map(value => value.toFixed(1))).toEqual(['36.9', '225.1'])
  })

  it('has the number of a problem at its object', () => {
    const laid = layOut(planWith(HALLWAY), 522, 294), index = HALLWAY.objects!.findIndex(({ position }) => position?.x && position.z), { position } = HALLWAY.objects![index]!
    expect(placeOfProblem(HALLWAY, laid, `/objects/${index}/material/map`)).toEqual(laid.at(position!.x!, position!.z!).map(Math.round))
    const { position: _, ...nowhere } = HALLWAY.objects![0]!
    expect(placeOfProblem({ ...HALLWAY, objects: [nowhere] }, laid, '/objects/0')).toEqual(laid.at(0, 0).map(Math.round))
    expect([placeOfProblem(HALLWAY, laid, ''), placeOfProblem(HALLWAY, laid, '/objects/999'), placeOfProblem(HALLWAY, laid, '/lights/1')]).toEqual([null, null, null])
  })

  it('has a ruler of 50 cm, or of 20 where there is less room', () => {
    expect(rulerOf({ scale: 2.6 }, 522)).toMatchObject({ cm: 50, width: 131 })
    expect(rulerOf({ scale: 4 }, 522)).toMatchObject({ cm: 20, width: 81 })
    expect(rulerOf({ scale: 2.6 }, 200)).toMatchObject({ cm: 20, width: 53 })
    expect([rulerOf({ scale: 3.7 }, 522).cm, rulerOf({ scale: 2.6 }, 215).cm]).toEqual([50, 50])
    expect(rulerOf({ scale: 2 }, 522)).toEqual({ cm: 50, width: 101, d: 'M.5 0V7.5H100.5V0M20.5 3.5V7.5M40.5 3.5V7.5M60.5 3.5V7.5M80.5 3.5V7.5' })
  })
})

describe('the ways', () => {
  const laid = layOut(planWith(HALLWAY), 522, 340)
  const trials = Array.from({ length: 3000 }, (_, i) => ({ number: i + 1, path: [row(0, 0), row(i % 9, -30 - i % 7, 0, 3), row(3, -70, 0, 6)] }))
  it('have the points that can be told apart, and nothing for a single one', () => {
    expect(wayIn(laid, [row(0, 0)])).toBe('')
    expect(wayIn(laid, [row(0, 0), row(0.05, -5, 0, 1), row(0, -10, 0, 2)])).toBe('M0 0L0 -10')
    expect(wayIn(laid, [row(0, 0), row(3, -5, 0, 1), row(0, -10, 0, 2)])).toBe('M0 0L3 -5L0 -10')
    // 0.4 cm to the side are 1 px in the map, and nothing in a small frame
    const bend = [row(0, 0), row(0.4, -5, 0, 1), row(0, -10, 0, 2)]
    expect([wayIn(laid, bend), wayIn({ scale: 0.24 }, bend), wayIn(laid, bend, 2)]).toEqual(['M0 0L0.4 -5L0 -10', 'M0 0L0 -10', 'M0 0L0 -10'])
  })

  it('of earlier trials are the last 50 one by one, and of those before no more than are needed for a tint', () => {
    const few = waysOf(laid, trials.slice(0, 40)), many = waysOf(laid, trials)
    expect([few.older, few.past.length, few.past[0]!.number]).toEqual(['', 40, 1])
    expect([many.past.length, many.past[0]!.number, many.past.at(-1)!.number]).toEqual([50, 2951, 3000])
    const count = (d: string) => d.split('M').length - 1
    expect([300, 301].map(all => count(waysOf(laid, trials.slice(0, all)).older))).toEqual([250, 125])
    expect(count(many.older)).toBeGreaterThan(125)
    expect(count(many.older)).toBeLessThanOrEqual(250)
  })

  it('stay the same ones when a trial ends', () => {
    const before = waysOf(laid, trials.slice(0, 2000)), after = waysOf(laid, trials.slice(0, 2001))
    expect(after.older.startsWith(before.older)).toBe(true)
    expect(after.past.slice(0, -1)).toEqual(before.past.slice(1))
  })

  it('are worked out once for each trial and size of the map', () => {
    let reads = 0
    const path = new Proxy(trials[0]!.path, { get: (rows, key) => { reads++; return Reflect.get(rows, key) } })
    waysOf(laid, [{ number: 1, path }])
    const once = reads
    waysOf(laid, [{ number: 1, path }])
    expect([once > 0, reads]).toEqual([true, once])
    waysOf(layOut(planWith(HALLWAY), 300, 200), [{ number: 1, path }])
    expect(reads).toBe(2 * once)
  })

  it('of an experiment with several worlds are those in the one that the map shows', () => {
    const inWorld = (s: number, z: number, world: string): PositionRow => [1000 * s, 0, z, 2, 0, 1, world]
    /** Trials in two worlds in turn; every third goes on in the other */
    const mixed = Array.from({ length: 1200 }, (_, i) => {
      const [here, there] = i % 2 ? ['dusk', 'day'] as const : ['day', 'dusk'] as const
      return { number: i + 1, path: [inWorld(0, 0, here), inWorld(3, -30, here), ...i % 3 ? [] : [inWorld(4, -40, there), inWorld(6, -50, there)]] }
    })
    expect(wayIn(laid, mixed[0]!.path, 0.5, 'dusk')).toBe('M0 -40L0 -50')
    const day = waysOf(laid, mixed, 'day'), count = (d: string) => d.split('M').length - 1
    // The last 50 that came there, and the numbers say of which trials they are
    expect(day.past).toHaveLength(50)
    expect(day.past.every(({ number }) => number % 2 === 1 || number % 3 === 1)).toBe(true)
    expect(new Set(day.past.map(({ d }) => d))).toEqual(new Set(['M0 0L0 -30', 'M0 -40L0 -50']))
    expect(waysOf(laid, mixed, 'night')).toEqual({ older: '', past: [] })
    // About a quarter of 750 earlier ones: neither none, as every fourth number of odd ones, nor all
    expect(count(day.older)).toBeGreaterThan(125)
    expect(count(day.older)).toBeLessThan(275)
    const next = waysOf(laid, [...mixed, { number: 1201, path: [inWorld(0, 0, 'day'), inWorld(3, -30, 'day')] }], 'day')
    expect(next.older.startsWith(day.older)).toBe(true)
    // One path has a way in each world
    expect(waysOf(laid, mixed.slice(0, 1), 'dusk').past).toEqual([{ number: 1, d: 'M0 -40L0 -50' }])
    expect(waysOf(laid, mixed.slice(0, 1), 'day').past).toEqual([{ number: 1, d: 'M0 0L0 -30' }])
  })
})

it('the part of the maze that the animal sees is as wide as its picture', () => {
  // 107.6 degrees from side to side: 75 from bottom to top, 16 to 9
  const [, x, y] = /^M0 0L-([\d.]+) -([\d.]+)A26 26/.exec(fan(26))!.map(Number) as [number, number, number]
  expect(2 * Math.atan2(x, y) * 180 / Math.PI).toBeCloseTo(107.6, 0)
})

// The small parts of a walk without physics: the hands (hands.ts), the clock (clock.ts), where a walk
// begins and how one comes back (beginnings.ts) and the plan in the strip (planInset.ts).
import { describe, expect, it } from 'vitest'
import { planDrawing } from '../../../../src/designer/analysis/index.ts'
import { headingOf, placeInView, viewOf, worldsToBegin } from '../../../../src/designer/walk/beginnings.ts'
import { createWalkClock } from '../../../../src/designer/walk/clock.ts'
import { createHands } from '../../../../src/designer/walk/hands.ts'
import type { Hands, Move } from '../../../../src/designer/walk/hands.ts'
import { insetOf, trailPath } from '../../../../src/designer/walk/planInset.ts'
import type { Vec3 } from '../../../../src/experiment/types.ts'
import { DEFAULT_RIG, maze, waysOf } from './fixture.ts'

const T = 0.05

describe('the hands', () => {
  /** Speeds in cm/s and degrees/s over some samples with keys held. */
  const hold = (hands: Hands, samples: number, ...moves: Move[]) => {
    for (const move of moves) hands.hold(move, true)
    const speeds = Array.from({ length: samples }, () => hands.sample().map((v, i) => (i === 2 ? (v * 180) / Math.PI : v) / T))
    for (const move of moves) hands.hold(move, false)
    return speeds
  }

  it('walk at 15 cm/s, run at 40, and take a quarter of a second to get there', () => {
    const hands = createHands(DEFAULT_RIG), speeds = hold(hands, 10, 'forward').map(s => s[0]!)
    expect(speeds.at(-1)).toBeCloseTo(15, 9)
    expect(speeds.findIndex(v => v > 14.9)).toBe(5)
    speeds.slice(1).forEach((v, i) => expect(v).toBeGreaterThanOrEqual(speeds[i]!))
    expect(hold(hands, 10, 'forward', 'fast').at(-1)![0]).toBeCloseTo(40, 9)
    // Let go: from a run it stands within 0.3 s, from a walk within 0.2 s, and it does not go back
    const stop = hold(hands, 9).map(s => s[0]!)
    expect([stop[6], Math.min(...stop)]).toEqual([0, 0])
    hold(hands, 10, 'forward')
    expect(hold(hands, 6)[4]![0]).toBe(0)
  })

  it('go no faster aslant, back and to the sides, and turn both ways', () => {
    const [f, l] = hold(createHands(DEFAULT_RIG), 12, 'forward', 'left').at(-1)!
    expect(Math.hypot(f!, l!)).toBeCloseTo(15, 9)
    expect(hold(createHands(DEFAULT_RIG), 12, 'back', 'right').at(-1)!.map(v => Math.sign(v))).toEqual([-1, -1, 0])
    expect(hold(createHands(DEFAULT_RIG), 12, 'turnLeft').at(-1)![2]).toBeCloseTo(110, 6)
    expect(hold(createHands(DEFAULT_RIG), 12, 'turnLeft', 'turnRight').at(-1)![2]).toBe(0)
  })

  it('take what the mouse turned into the next sample, once', () => {
    const hands = createHands(DEFAULT_RIG)
    hands.turnBy(0.2)
    hands.turnBy(-0.05)
    expect(hands.active).toBe(true)
    expect(hands.sample()[2]).toBeCloseTo(0.15, 12)
    expect([hands.sample()[2], hands.active]).toEqual([0, false])
  })

  it('change the pace step by step, up to the top speed of the rig', () => {
    const hands = createHands({ maxSpeed: 90, samplePeriodS: T })
    expect(hands.paces).toEqual([5, 10, 15, 25, 40, 60, 90])
    hands.changePace(1)
    const run = () => hold(hands, 10, 'forward', 'fast').at(-1)![0]
    expect([hands.pace, run()]).toEqual([25, expect.closeTo(62.5, 9)])
    for (let i = 0; i < 9; i++) hands.changePace(1)
    expect([hands.pace, run()]).toEqual([90, expect.closeTo(90, 9)])
    for (let i = 0; i < 9; i++) hands.changePace(-1)
    expect(hands.pace).toBe(5)
    hands.hold('forward', true)
    hands.letGo()
    expect(hands.active).toBe(false)
  })
})

describe('the clock', () => {
  function clock() {
    let samples = 1
    const made = createWalkClock({ periodMs: 50, delayMs: 51, latestMs: () => (samples - 1) * 50 })
    const sample = () => { samples++ }
    const frames = (n: number) => { for (let i = 0; i < n; i++) made.advance(1000 / 60, sample) }
    return { clock: made, count: () => samples, sample, frames }
  }

  it('asks for a sample every period, at any rate, and shows the time between them', () => {
    for (const [rate, expected] of [[1, 20], [0.25, 5], [2, 40], [4, 80]] as const) {
      const c = clock()
      c.clock.rate = rate
      c.frames(60)
      expect(Math.abs(c.count() - 1 - expected)).toBeLessThanOrEqual(1)
      expect(c.clock.shownMs).toBeCloseTo(1000 * rate, 6)
    }
  })

  it('never goes back and never leaps, whatever the frames do', () => {
    const c = clock()
    let last = 0
    for (const ms of [16, 400, 0, 5, 120, 16, 33, 7000, 16]) {
      c.clock.advance(ms, c.sample)
      expect(c.clock.shownMs).toBeGreaterThanOrEqual(last)
      expect(c.clock.shownMs - last).toBeLessThanOrEqual(100.001)
      last = c.clock.shownMs
    }
  })

  it('in a pause shows the last sample, asks for none, and goes on by single ones', () => {
    const c = clock()
    c.frames(20)
    const samples = c.count()
    c.clock.paused = true
    c.frames(30)
    expect(c.count()).toBe(samples)
    expect(c.clock.shownMs).toBe((samples - 1) * 50 + 51)
    c.clock.step(c.sample)
    c.frames(1)
    expect(c.clock.shownMs).toBeLessThan((samples - 1) * 50 + 70) // it glides there
    c.frames(10)
    expect([c.count(), c.clock.shownMs]).toEqual([samples + 1, samples * 50 + 51])
    c.clock.paused = false
    c.frames(60)
    expect(c.count()).toBeGreaterThan(samples + 18)
  })
})

describe('where a walk begins', () => {
  const result = maze('tMaze'), ways = waysOf(result)('maze')

  it('is under the camera of the 3D view, looking the same way', () => {
    const view = (target: Vec3) => ({ kind: 'perspective' as const, position: [30, 60, 90] as Vec3, target, zoom: 1 })
    expect(placeInView('maze', view([0, 0, 60]), ways)).toEqual({
      world: 'maze', x: 0, z: 60, feetY: expect.closeTo(0, 5), yaw: Math.atan2(30, 30),
    })
    // Looking past the maze: the nearest place in it, but not with the nose at the wall
    const beside = placeInView('maze', view([25, 0, 60]), ways)!
    expect(beside.z).toBeCloseTo(60, 0)
    expect(beside.x).toBeGreaterThan(1)
    expect(beside.x).toBeLessThan(3)
    // From straight above, up in the picture is ahead
    expect(headingOf({ position: [0, 100, 0], target: [0, 0, 0] })).toBe(0)
    expect(headingOf({ position: [100, 0, 0], target: [0, 0, 0] })).toBeCloseTo(Math.PI / 2, 9)
  })

  it('offers the world being edited beside the first one', () => {
    expect(worldsToBegin(result, 'maze')).toEqual(['maze'])
    const two = { ...result, worlds: { maze: result.worlds.maze!, other: result.worlds.maze! } }
    expect(worldsToBegin(two, 'other')).toEqual(['maze', 'other'])
    expect(worldsToBegin(two, 'gone')).toEqual(['maze'])
  })

  it('and the way back looks at the animal from behind and above', () => {
    const view = viewOf({ world: 'maze', x: 5, z: -7, feetY: 1, yaw: 0.7 })
    expect(view.target).toEqual([5, 1, -7])
    expect(headingOf(view)).toBeCloseTo(0.7, 9)
    expect(view.position[1]).toBeGreaterThan(40)
  })
})

describe('the plan in the strip', () => {
  it('fits its box, keeps its shape, and leads back to the floor', () => {
    const inset = insetOf(planDrawing(maze('tMaze').ir!, { dimensions: false }), { width: 132, height: 88 })
    expect(inset.height).toBeCloseTo(88, 6)
    expect(inset.width).toBeLessThan(88)
    expect(inset.zones.map(z => z.id).sort()).toEqual(['goalLeft', 'goalRight'])
    for (const path of [inset.floor, inset.walls]) expect(path).toMatch(/^M[\d. ML-]+Z/)
    const [px, py] = inset.at(-12, 33), back = inset.from(px, py)
    expect([back.x, back.z]).toEqual([expect.closeTo(-12, 9), expect.closeTo(33, 9)])
    expect([inset.angle(0), inset.angle(Math.PI / 2)]).toEqual([0, -90])
  })

  it('turns a long track, so that ahead is to the right', () => {
    const inset = insetOf(planDrawing(maze('linearTrack').ir!, { dimensions: false }), { width: 132, height: 88 })
    expect(inset.width).toBeCloseTo(132, 6)
    expect(inset.height).toBeLessThan(30)
    const [near, far] = [inset.at(0, 90), inset.at(0, -90)]
    expect(far[0]).toBeGreaterThan(near[0])
    expect(inset.angle(0)).toBe(90)
    const back = inset.from(...inset.at(3, -40))
    expect([back.x, back.z]).toEqual([expect.closeTo(3, 9), expect.closeTo(-40, 9)])
  })

  it('draws a way with no more points than one can see', () => {
    const inset = insetOf(planDrawing(maze('tMaze').ir!, { dimensions: false }), { width: 132, height: 88 })
    const trail = Array.from({ length: 4000 }, (_, i) => (i % 2 ? 100 - i / 20 : 0))
    const points = trailPath(inset, trail).split('L').length
    expect(points).toBeGreaterThan(50)
    expect(points).toBeLessThan(140)
    expect(trailPath(inset, [1, 2])).toBe('')
  })
})

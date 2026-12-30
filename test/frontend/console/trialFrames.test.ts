// The trials as a sheet of small plans (src/console/trialFrames.ts): how the frames lie, that nothing moves when a trial
// ends, and what each of them shows.
import { beforeEach, describe, expect, it } from 'vitest'
import { layOut, placesOf, planWith } from '../../../src/console/map.ts'
import type { PositionRow } from '../../../src/console/plan.ts'
import { frameOf, LABEL, laidIn, roomFor, runningFrameOf, sheetOf } from '../../../src/console/trialFrames.ts'
import type { Sheet, Stage } from '../../../src/console/trialFrames.ts'
import { allMazes, readMaze } from '../v0Reference/harness.ts'
import { SETTINGS, windowRig } from './windowRig.ts'
import type { WindowRig } from './windowRig.ts'

const maze = (name: string) => readMaze(allMazes().find(found => found.name === name)!)
const HALLWAY = maze('Hallway04'), CORRIDOR = maze('LCorridor'), ROOM = { width: 326, height: 200 }
const row = (x: number, z: number, trial = 1, s = 0): PositionRow => [1000 * s, x, z, 2, 0, trial]
/** From frame to frame, and below a frame, as the page lays them: 17 px for figure and bar, 3 without, 8 between the rows */
const heightOf = ({ rows, laid, isBare }: Sheet) => rows * (laid.height + (isBare ? 3 : 17) + 8) - 8

describe('the sheet', () => {
  it('stands still while the session runs: how the frames lie does not depend on how many trials there are', () => {
    for (const [plan, room] of [[planWith(HALLWAY), ROOM], [planWith(CORRIDOR), ROOM], [planWith(CORRIDOR), { width: 640, height: 90 }]] as const) {
      const { rows, laid, ...few } = sheetOf(plan, 3, room), { rows: more, laid: same, ...many } = sheetOf(plan, 300, room)
      expect(many).toEqual(few)
      expect([same.transform, same.width, same.height]).toEqual([laid.transform, laid.width, laid.height])
      expect([rows, more]).toEqual([1, 300 / few.across])
      expect(few.isBare).toBe(false)
      expect(few.cell - 9).toBeGreaterThanOrEqual(34)
      expect(LABEL + few.across * few.cell).toBeLessThanOrEqual(room.width)
      // Whole rows are in view, and at least one
      expect((room.height + 8) / (laid.height + 25)).toBeGreaterThanOrEqual(1)
    }
    expect([326, 640, 1200].map(width => sheetOf(planWith(CORRIDOR), 40, { width, height: 200 }).across)).toEqual([5, 10, 25])
  })

  it('has all trials in view after the end, as large as there is room, and without figures where they get small', () => {
    const room = { width: 640, height: 420 }, counts = [10, 60, 250]
    const sheets = counts.map(count => sheetOf(planWith(CORRIDOR), count, room, true))
    for (const [i, sheet] of sheets.entries()) {
      expect(heightOf(sheet), `${counts[i]} trials`).toBeLessThanOrEqual(room.height)
      expect(sheet.rows * sheet.across).toBeGreaterThanOrEqual(counts[i]!)
    }
    expect(sheets.map(({ isBare }) => isBare)).toEqual([false, false, true])
    const [few, some, many] = sheets.map(({ laid }) => laid.width * laid.height) as [number, number, number]
    expect([few > some, some > many]).toEqual([true, true])
    // In a very low window not all fit: the sheet scrolls, and the frames can still be told apart
    expect(sheetOf(planWith(CORRIDOR), 1000, { width: 300, height: 100 }, true).laid.height).toBeGreaterThanOrEqual(16)
  })

  it('has these measures, for a track and for a maze about as wide as it is long, while it runs and after the end', () => {
    const told = (name: string, all: boolean, count: number, width: number, height: number) => {
      const { across, cell, rows, isBare, laid } = sheetOf(planWith(maze(name)), count, { width, height }, all)
      return [across, cell, rows, isBare, Number(laid.width.toFixed(1)), laid.height]
    }
    const cases = [[12, 326, 200], [12, 326, 60], [104, 700, 420], [250, 640, 420], [1000, 1700, 900]]
    const inAll = (name: string, all: boolean) => cases.map(([count, width, height]) => told(name, all, count!, width!, height!))
    expect(inAll('Hallway04', false)).toEqual([[5, 60, 3, false, 51, 16], [5, 60, 3, false, 51, 28], [15, 44, 7, false, 35, 17], [10, 61, 25, false, 52, 17], [30, 55, 34, false, 46, 16]])
    expect(inAll('Hallway04', true)).toEqual([[5, 60, 3, false, 51, 28], [5, 60, 3, true, 41.5, 11], [15, 44, 7, false, 35, 21], [15, 40, 17, true, 31, 14], [30, 55, 34, true, 46, 15]])
    expect(inAll('LCorridor', false)).toEqual([[5, 60, 3, false, 50.5, 56], [5, 60, 3, false, 38.8, 43], [15, 44, 7, false, 34.4, 38], [10, 61, 25, false, 51.4, 57], [30, 55, 34, false, 45.1, 50]])
    expect(inAll('LCorridor', true)).toEqual([[5, 60, 3, false, 39.7, 44], [10, 30, 2, true, 20.9, 23], [15, 44, 7, true, 34.4, 38], [20, 30, 13, true, 19.1, 21], [50, 33, 20, true, 23.6, 26]])
    // One trial in a large room is no poster
    expect(told('LCorridor', true, 1, 1200, 900)).toEqual([5, 234, 1, false, 109.6, 122])
  })

  it('draws a track wider than it is, on its side', () => {
    const { laid } = sheetOf(planWith(HALLWAY), 40, ROOM), plain = layOut(planWith(HALLWAY), laid.width, 400, { margin: 1.5, isTurned: true })
    expect(laid.isTurned).toBe(true)
    expect(laid.height).toBeGreaterThanOrEqual(15)
    expect(plain.height).toBeLessThan(15)
  })
})

it('worlds of different shapes share a sheet: each lies in frames of one size', () => {
  const wide = { bounds: { x0: -60, x1: 60, z0: 0, z1: 30 } }, deep = { bounds: { x0: 10, x1: 50, z0: -40, z1: 60 } }, sheet = sheetOf(roomFor([wide, deep]), 40, ROOM, true)
  expect(roomFor([wide])).toBe(wide)
  for (const plan of [wide, deep]) {
    const { width, height, isTurned } = laidIn(sheet, plan)
    expect([width <= sheet.laid.width + 0.01, height <= sheet.laid.height + 0.01, isTurned]).toEqual([true, true, sheet.laid.isTurned])
    expect(Math.max(width / sheet.laid.width, height / sheet.laid.height)).toBeCloseTo(1, 1) // as large as it can be
  }
})

describe('a frame', () => {
  let rig: WindowRig
  const sheet = sheetOf(planWith(HALLWAY), 1, ROOM), bare = { ...sheet, isBare: true }
  /** In v0.3 the places are those of the settings with which a trial ran */
  const stageOf = (number: number): Stage => ({ laid: sheet.laid, places: placesOf(HALLWAY, rig.session.settingsIn(number)) })
  const frame = (number: number, on: Sheet = sheet) => frameOf(rig.session, rig.session.trials.find(trial => trial.number === number)!, stageOf(number), on)
  beforeEach(() => {
    rig = windowRig()
    rig.begin({ settings: SETTINGS.map(one => one.name === 'TRIAL_END_Y' ? { ...one, value: 60 } : one) })
  })

  it('has the way of its trial, its seconds, and a bar that ends at 40 s', () => {
    rig.endTrial(14.1, { path: [row(0, 0), row(2, -30, 1, 7), row(0, -61, 1, 14)] })
    expect(frame(1)).toMatchObject({ number: 1, isRunning: false, isDry: false, way: 'M0 0L2 -30L0 -61', words: expect.stringMatching(/^Trial 1, \d+\.\d s, rewarded$/) })
    const [trial] = rig.session.trials, taking = (durationS: number) => { const { seconds, bar } = frameOf(rig.session, { ...trial!, durationS }, stageOf(1), sheet); return [seconds, bar] }
    expect([14.14, 99.9, 99.96, 140.3, 40, 20, 0.2].map(taking)).toEqual([['14.1', 8.5], ['99.9', 24], ['100', 24], ['140', 24], ['40.0', 24], ['20.0', 12], ['0.2', 1]])
  })

  it('has the end filled in which water was given, by the place that counted in that trial', () => {
    rig.endTrial(10, { path: [row(0, 0), row(0, -61)] })
    rig.does('set', { name: 'TRIAL_END_Y', value: 80 }, { name: 'TRIAL_END_Y', value: 80, fromTrial: 2 })
    rig.say({ settings: SETTINGS.map(one => one.name === 'TRIAL_END_Y' ? { ...one, value: 80 } : one) })
    rig.endTrial(10, { path: [row(0, 0, 2), row(0, 81, 2)] })
    rig.endTrial(10, { path: [row(0, 0, 3), row(0, 81, 3)], rewarded: false })
    expect([1, 2, 3].map(number => frame(number).places.map(({ isReached }) => isReached))).toEqual([[true, false], [false, true], [false, false]])
    expect([frame(1).isDry, frame(3).isDry]).toEqual([false, true])
    expect(frame(1).places.map(({ d }) => d)).not.toEqual(frame(2).places.map(({ d }) => d))
  })

  it('has the signs of what somebody did in it, no more than have room, each once', () => {
    rig.does('reward')
    rig.does('reward')
    rig.does('note', { text: 'Licks a lot' })
    rig.does('teleport')
    rig.endTrial(10)
    const { signs } = frame(1)
    expect([signs.length, new Set(signs).size, frame(1, bare).signs]).toEqual([2, 2, signs.slice(0, 1)])
    rig.endTrial(10)
    expect(frame(2).signs).toEqual([])
  })

  it('of a trial of v1 has what of its way lies in its world, and the place where it got water, also on the way', () => {
    const at = (x: number, z: number, world: string): PositionRow => [0, x, z, 0, 0, 1, world], near = (z: number) => ({ d: `place at ${z}`, holds: ([, , it]: PositionRow) => Math.abs(it - z) < 1 })
    const path = [...[0, -10, -20, -30, -40, -50, -60].map(z => at(0, z, 'day')), at(0, 50, 'night'), at(0, 60, 'night')], stage = { laid: sheet.laid, world: 'day', places: [near(-20), near(-40), near(60)] }
    rig.endTrial(10, { path })
    const { way, places } = frameOf(rig.session, rig.session.trials[0]!, stage, sheet)
    expect([way, places.map(({ isReached }) => isReached)]).toEqual(['M0 0L0 -60', [false, true, false]])
  })

  it('of the trial that runs has its way up to the animal, and whole seconds', () => {
    const running = () => runningFrameOf(rig.session, stageOf(rig.session.trial?.number ?? 0), sheet, rig.now)
    rig.store = { ...rig.store, trial: { ...rig.store.trial!, path: [row(0, 0), row(3, -20, 1, 2)] }, track: { ...rig.store.track, position: row(0, -40, 1, 3) } }
    rig.now += 5900
    expect(running()).toMatchObject({ number: 1, isRunning: true, isDry: false, way: 'M0 0L3 -20L0 -40', seconds: '5', bar: 3.5, places: [{ isReached: false }, { isReached: false }] })
    // The last position of the trial before is no part of this one's way
    rig.store = { ...rig.store, trial: { ...rig.store.trial!, number: 2, path: [row(0, 0, 2), row(0, -5, 2)] } }
    expect(running()!.way).toBe('M0 0L0 -5')
    rig.store = { ...rig.store, trial: { ...rig.store.trial!, endedAt: rig.now } }
    expect(running()).toBeNull()
  })

  it('of the trial that runs stands still while nothing is heard of the session', () => {
    rig.pass(5)
    const running = () => { const { seconds, bar } = runningFrameOf(rig.session, stageOf(1), sheet, rig.now)!; return [seconds, bar] }, last = running()
    expect(last).toEqual(['5', 3])
    rig.silence(60)
    expect(running()).toEqual(last)
  })
})

// The charts of a session (src/console/charts.ts): where the lines, points and words stand, for 3 trials and for 3,000,
// that nothing jumps from one drawing to the next, and what is under the pointer.
import { beforeEach, describe, expect, it } from 'vitest'
import { growingOf, median, minuteOf, recentMedian, SIDE, speedAt, speedOf, timesOf, trialAt, trialNext, trialWords } from '../../../src/console/charts.ts'
import type { Trial } from '../../../src/console/watch.ts'
import { windowRig } from './windowRig.ts'
import type { WindowRig } from './windowRig.ts'

const SIZE = { width: 355, height: 128 }, BASE = 111, TOP = 7
let rig: WindowRig
beforeEach(() => {
  rig = windowRig()
  rig.begin()
})
/** The points of path data */
const points = (d: string) => [...d.matchAll(/[ML]([-\d.]+) ([-\d.]+)/g)].map(([, x, y]) => [Number(x), Number(y)] as const)

describe('the speed of the last minute', () => {
  /** Speeds four a second up to now, the last one first: speedOf() gets them as the store keeps them */
  const runs = (speeds: Array<number | null>, ago = 0) => {
    rig.store = { ...rig.store, track: { ...rig.store.track, speed: speeds.map((speed, i) => ({ t: rig.now - ago - 250 * i, speed })).reverse() } }
  }
  const chart = () => speedOf(rig.session, rig.now, SIZE)
  const minute = (at: (i: number) => number | null) => Array.from({ length: 240 }, (_, i) => at(i))

  it('stands with all its parts at these places: 5 px are a second here, and 3.2 px are 1 cm/s', () => {
    rig.now = Math.ceil(rig.now / 250) * 250
    const at = (s: number) => rig.now - 1000 * s
    rig.store = {
      ...rig.store,
      track: {
        ...rig.store.track, speed: [{ t: at(4), speed: 10 }, { t: at(3.75), speed: 20 }, { t: at(2), speed: null }, { t: at(1.75), speed: 30 }, { t: at(0), speed: 15 }],
        rewards: [{ t: at(20), ms: 40, manual: true }, { t: at(10), ms: 70, manual: false }]
      }
    }
    const { points: _, now, ...parts } = speedOf(rig.session, rig.now + 100, { width: 324, height: 120 })
    expect(now).toBe(rig.now)
    expect(parts).toEqual({
      width: 324, height: 120, base: 103, line: 'M300.0 71.0L301.3 39.0M311.3 7.0L320.0 55.0', end: { x: 320, y: 55 },
      grid: 'M20 71.5H324M20 39.5H324M20 7.5H324', axis: 'M20 103.5H324M20.5 103v4M172.5 103v4M323.5 103v4',
      sides: [{ text: '10', y: 75 }, { text: '20', y: 43 }, { text: '30', y: 11 }, { text: '0', y: 107 }].map(one => ({ ...one, x: 15, isTight: false })),
      feet: [{ text: '60 s ago', x: 20, anchor: 'start' }, { text: '30', x: 172.5, anchor: 'middle' }, { text: 'now', x: 324, anchor: 'end' }],
      gifts: 'M270 103V7', byHand: 'M220 103V7', licks: '', handKey: { x: 225, y: 16, anchor: 'start' },
      spans: [{ x: 301.3, y: 7, width: 8.8, height: 96, isBad: true, word: 'no positions', fits: false, wordX: 307.3, wordY: 21 }]
    })
  })

  it('has a short tick for each moment with a lick, where the rig tells of them', () => {
    rig.now = Math.ceil(rig.now / 250) * 250
    const licks = [{ t: 70, count: 1 }, { t: 20, count: 2 }, { t: 19.99, count: 1 }, { t: 10, count: 1 }].map(({ t, count }) => ({ t: rig.now - 1000 * t, count }))
    rig.store = { ...rig.store, track: { ...rig.store.track, licks } }
    expect(speedOf(rig.session, rig.now, { width: 324, height: 120 }).licks).toBe('M220.5 102v-5M270.5 102v-5') // two in one place are one tick
  })

  it('has a scale that grows in steps with the fastest moment of the minute', () => {
    const top = (most: number) => { runs([5, most, 3]); return chart().sides.map(({ text }) => text).join() }
    expect([12, 30, 30.5, 40, 41, 60, 61, 80, 81, 120, 121, 400].map(top))
      .toEqual(['10,20,30,0', '10,20,30,0', '20,40,0', '20,40,0', '30,60,0', '30,60,0', '40,80,0', '40,80,0', '60,120,0', '60,120,0', '90,180,0', '90,180,0'])
    runs([100])
    expect(chart().sides.map(({ x, isTight }) => [x, isTight])).toEqual([[15, false], [18, true], [15, false]]) // three figures have no more room than two
    runs([15])
    expect(points(chart().line)).toEqual([[351, 59]]) // half of 30 cm/s is half of the height
    runs([-3, 500])
    expect(points(chart().line).map(([, y]) => y)).toEqual([TOP, BASE])
  })

  it('goes on evenly: between two quarters of a second nothing moves, and from one to the next all by the same way', () => {
    rig.now = Math.ceil(rig.now / 250) * 250
    runs(minute(i => i % 20))
    const at = (ms: number) => speedOf(rig.session, rig.now + ms, SIZE)
    expect(at(240)).toEqual(at(0))
    const [first] = points(at(0).line).slice(-1), [next] = points(at(250).line).slice(-1), [later] = points(at(520).line).slice(-1)
    expect(first![0] - next![0]).toBeCloseTo(331 / 240, 0)
    expect(next![0] - later![0]).toBeCloseTo(first![0] - next![0], 1)
    expect(points(at(0).line)).toHaveLength(240)
  })

  it('is not known in a gap, and a silent ball does not look like an animal at rest', () => {
    rig.now = Math.ceil(rig.now / 250) * 250
    runs([...Array(20).fill(8), null, ...Array(10).fill(9)])
    const gap = chart()
    expect(gap.line.match(/M/g)).toHaveLength(2)
    expect([gap.spans, gap.end]).toMatchObject([[{ word: 'no positions', isBad: true, fits: false }], { x: 351 }])
    runs(minute(() => 8), 12_000)
    const silent = chart()
    expect(silent.end).toBeNull()
    expect(silent.spans).toMatchObject([{ isBad: true, fits: true, width: 70.2 }]) // from 12 s ago to the end of the chart
    runs(minute(() => 8), 1000)
    expect(chart().spans).toEqual([])
  })

  it('says of a gap what was wrong, and shows the pauses', () => {
    rig.pass(5)
    rig.does('freeze', { on: true })
    rig.pass(30, { frozen: true })
    rig.does('freeze', { on: false })
    rig.pass(5)
    rig.gap(4)
    runs([5, 5, null, ...Array(20).fill(5).map((v, i) => v + i % 2)])
    rig.store.track.speed.forEach((one, i) => { if (i < 20) (one as { t: number }).t -= 4000 })
    const { spans } = chart()
    expect(spans.map(({ word, isBad }) => [word, isBad])).toEqual([['paused', false], ['no samples', true]])
    expect(spans[0]!.width).toBeCloseTo(30 * 331 / 60, 0)
    expect(spans.every(({ x, y, width, height }) => x >= SIDE && x + width <= 355 && y === TOP && height === BASE - TOP)).toBe(true)

    // A gap has the word of what was wrong then, and not of what was before; and an old pause is no longer there
    rig.pass(65)
    rig.watch.cover(true, rig.now)
    rig.pass(5)
    runs([5, 5, null, 5, 5])
    rig.store.track.speed.forEach((one, i) => { if (i < 2) (one as { t: number }).t -= 1500 })
    expect(chart().spans.map(({ word }) => word)).toEqual(['no positions'])
  })

  it('has a line for each reward, and the key of water by hand at the newest, where there is room', () => {
    const given = (...ago: number[]) => { rig.store = { ...rig.store, track: { ...rig.store.track, rewards: ago.map(s => ({ t: rig.now - 1000 * s, ms: 70, manual: s % 2 === 1 })) } }; return chart() }
    const { gifts, byHand, handKey } = given(70, 40, 21, 20, 5)
    expect([gifts.match(/M/g)!.length, byHand.match(/M/g)!.length]).toEqual([2, 2])
    expect(points(gifts).map(([x]) => x).every(Number.isInteger)).toBe(true)
    // 5 s ago is 27.6 px from the right end: its key stands to the left
    expect([handKey, given(21).handKey!.anchor, given(20).handKey]).toEqual([{ x: 318, y: 16, anchor: 'end' }, 'start', null])
    // Those that the backend has only counted have none: somebody had shut off the water by hand
    rig.watch.water('shut', rig.now - 45_000)
    expect(given(50, 40, 20).gifts.match(/M/g)).toHaveLength(1)
  })

  it('does not leave the chart when the clock of the PC is set back', () => {
    runs(minute(() => 8))
    const { line } = chart()
    rig.now -= 20_000
    const xs = [...chart().line.matchAll(/[ML]([\d.]+) /g)].map(([, x]) => Number(x))
    expect([line.length > chart().line.length, Math.max(...xs) < 358]).toEqual([true, true])
  })

  it('stands still when nothing is heard of the session', () => {
    runs(minute(() => 8))
    const { line } = chart()
    rig.silence(30)
    expect(chart().line).toBe(line)
    expect(chart().end).not.toBeNull()
  })

  it('is told at the pointer', () => {
    rig.now = Math.ceil(rig.now / 250) * 250
    runs([...Array(40).fill(12.34), null, ...Array(4).fill(5)])
    const at = (s: number) => speedAt(chart(), 351 - s * 331 / 60)?.text
    expect([at(0), at(5), at(10), at(30), at(70)]).toEqual(['12.3 cm/s, 0 s ago', '12.3 cm/s, 5 s ago', 'No positions, 10 s ago', undefined, undefined])
    expect(speedAt(chart(), 351)!.hair).toBe('M351.5 3V111')
  })
})

describe('how long the trials took', () => {
  const trialsOf = (count: number, seconds: (n: number) => number, isDry = (_: number) => false, first = 1): Trial[] =>
    Array.from({ length: count }, (_, i) => rig.trial(first + i, { endedAt: rig.now, durationS: seconds(first + i), rewarded: !isDry(first + i) }))
  const has = (trials: Trial[]) => { rig.store = { ...rig.store, trials, trial: rig.trial((trials.at(-1)?.number ?? 0) + 1) } }

  it('tells the outcomes of v1 by their shapes, full with water, and where its blocks begin', () => {
    const outcomes = ['hit', 'miss', 'miss', 'hit', 'hit'], shape = { hit: 'circle', miss: 'square' } as const
    has(trialsOf(5, () => 15, n => n === 2 || n === 4).map((trial, i) => ({ ...trial, outcome: outcomes[i], block: i < 2 ? 'first' : 'b' })))
    const chart = timesOf(rig.session, { width: 344, height: 120 }, null, null, ({ outcome }) => shape[outcome as 'hit']), corners = (path: string) => points(path).map(([x, y]) => [Math.round(x), Math.round(y)])
    expect([chart.dots.match(/M/g)!.length, chart.dry.match(/M/g)!.length, corners(chart.hollow), corners(chart.full)]).toEqual([
      2, 1, [[42, 39], [46, 39], [46, 43], [42, 43]], [[58, 39], [62, 39], [62, 43], [58, 43]] // the second, without water, and the third
    ])
    expect(chart.key).toBeNull() // that is told beside the chart
    // Between the second and the third trial, and with its names over the plot
    expect([chart.blocks, chart.head]).toEqual([[{ name: 'first', x: 23, line: '', fits: false }, { name: 'b', x: 55, line: 'M52.5 1V103', fits: true }], 20])
    expect(growingOf(chart, { ...rig.session, trial: rig.trial(6, { startedAt: rig.now - 99_000 }) }, rig.now)!.y).toBe(20) // and nothing grows into them
    has(trialsOf(5, () => 15).map(trial => ({ ...trial, block: 'only' })))
    expect(timesOf(rig.session, { width: 344, height: 120 })).toMatchObject({ blocks: [], head: 7 })
  })

  it('stands with all its parts at these places: 16 px are a trial here, and 3.2 px are 1 s', () => {
    const seconds = [5, 10, 20, 15]
    has(trialsOf(4, n => seconds[n - 1]!, n => n === 2))
    const { known, ...parts } = timesOf(rig.session, { width: 344, height: 120 }), ring = (x: number, y: number) => `M${x} ${y}.0a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0`
    expect(known.get(3)).toBe(rig.session.trials[2])
    expect(parts).toEqual({
      width: 344, height: 120, base: 103, step: 16, r: 2.2, top: 30, last: 4, over: '', median: '', full: '', hollow: '', blocks: [], head: 7, picked: null, dots: 'M28.0 87.0h0M60.0 39.0h0M76.0 55.0h0', dotWidth: 4.4, dry: ring(41.6, 71),
      grid: 'M20 55.5H344M20 7.5H344', axis: 'M20 103.5H344M28.5 103v4M172.5 103v4M252.5 103v4M332.5 103v4M76.5 103v4',
      sides: [{ text: '15', y: 59 }, { text: '30', y: 11 }, { text: '0', y: 107 }].map(one => ({ ...one, x: 15, isTight: false })), unit: { x: 18, y: 11 },
      feet: [[1, 28], [10, 172], [15, 252], [20, 332], [4, 76]].map(([number, x]) => ({ text: String(number), x, anchor: 'middle' })),
      key: { ring: ring(31.6, 13), x: 40, y: 17, isLeft: true }
    })
    has(trialsOf(4, () => 0, n => n === 2))
    expect(timesOf(rig.session, { width: 344, height: 120 }))
      .toMatchObject({ dots: 'M28.0 100.8h0M60.0 100.8h0M76.0 100.8h0', dry: ring(41.6, 101).replace('101.0', '100.8') }) // not cut in half by the axis
    // The last number stands inside of the chart, and a scale of three figures leaves its s less room
    has(trialsOf(19, () => 100))
    const { feet, unit, sides } = timesOf(rig.session, { width: 344, height: 120 })
    expect([feet.at(-1), unit, sides[1]]).toEqual([{ text: '19', x: 316, anchor: 'middle' }, { x: 21, y: 11 }, { text: '120', x: 18, y: 11, isTight: true }])
    rig.say({ state: 'ended', endedAt: rig.now })
    has(trialsOf(20, () => 100))
    expect(timesOf(rig.session, { width: 340, height: 120 }).feet.at(-1)).toMatchObject({ text: '20', anchor: 'end' })
  })

  it('has scales that grow in steps: up to so many seconds, and so many trials', () => {
    const top = (seconds: number) => { has(trialsOf(1, () => seconds)); return timesOf(rig.session, SIZE).top }
    expect([19, 20, 28, 29, 38, 39, 57, 58, 86, 87, 115, 116, 173, 174, 288, 289, 700].map(top)).toEqual([20, 30, 30, 40, 40, 60, 60, 90, 90, 120, 120, 180, 180, 300, 300, 600, 600])
    const holds = (count: number) => { has(trialsOf(count - 1, () => 10)); return Math.round(331 / timesOf(rig.session, SIZE).step) } // one runs besides
    expect([2, 20, 21, 31, 41, 61, 81, 121, 161, 241, 321, 481, 641, 961, 1281, 1921, 2561, 3201].map(holds))
      .toEqual([20, 20, 30, 40, 60, 80, 120, 160, 240, 320, 480, 640, 960, 1280, 1920, 2560, 3200, 3840])
    // Of many trials a few may lie above it: 5 of a hundred, 3 of 400, 1.5 of a thousand
    const share = (count: number, long: number) => { has(trialsOf(count, n => n <= long ? 100 : 10)); return timesOf(rig.session, SIZE).top }
    expect([share(99, 4), share(99, 6), share(200, 5), share(200, 7), share(1000, 14), share(1000, 16)]).toEqual([20, 120, 20, 120, 20, 120])
  })

  it('has as many figures below as have room, and points that get smaller', () => {
    const below = (count: number) => { has(trialsOf(count, () => 10)); const { feet, dotWidth } = timesOf(rig.session, SIZE); return `${feet.map(({ text }) => text).join()} ${dotWidth}` }
    expect([25, 100, 300, 900, 3000].map(below))
      .toEqual(['1,5,10,15,20,30,25 4.4', '1,20,40,60,80,100 3.4', '1,50,100,150,200,250,300 2.2', '1,100,200,300,400,500,600,700,800,900 2.2', '1,500,1000,1500,2000,2500,3000 2.2'])
  })

  it('has one form for 3 trials and for 3,000: a point for each, by its number and its seconds', () => {
    has(trialsOf(3, n => 5 * n))
    const few = timesOf(rig.session, SIZE), step = 331 / 20
    expect(points(few.dots)).toEqual([5, 10, 15].map((s, i) => [Number((SIDE + (i + 0.5) * step).toFixed(1)), Number((BASE - s / 20 * 104).toFixed(1))]))
    expect([few.sides.map(({ text }) => text), few.feet.map(({ text }) => text), few.median]).toEqual([['10', '20', '0'], ['1', '5', '10', '15', '20', '3'], ''])

    has(trialsOf(3000, n => 10 + n % 7, n => n % 10 === 0))
    const many = timesOf(rig.session, SIZE)
    expect(points(many.dots)).toHaveLength(2700)
    expect(many.dry.match(/M/g)).toHaveLength(300)
    expect(Math.max(...points(many.dots).map(([x]) => x))).toBeLessThanOrEqual(SIZE.width)
    expect(points(many.median).length).toBeLessThanOrEqual(SIZE.width)
    expect(many.median).toMatch(/^M[^M]+$/)
    expect(many.feet.at(-1)!.text).toBe('3000')
    // The figures do not touch each other
    const xs = many.feet.map(({ x }) => x).sort((a, b) => a - b)
    expect(Math.min(...xs.slice(1).map((x, i) => x - xs[i]!))).toBeGreaterThan(24)
  })

  it('has the median of 15 trials for a line, which ends where the trials are now', () => {
    has(trialsOf(4, () => 10))
    expect([timesOf(rig.session, SIZE).median, recentMedian(rig.session.trials)]).toEqual(['', null])
    has(trialsOf(40, n => n <= 25 ? 10 : 16))
    const chart = timesOf(rig.session, SIZE), line = points(chart.median)
    expect(line).toHaveLength(36)
    expect([recentMedian(rig.session.trials), line.at(-1)![1]]).toEqual([16, Number((BASE - 16 / chart.top * 104).toFixed(1))])
    expect([median([]), median([3, 1]), median([5, 1, 9])]).toEqual([null, 2, 5])
    // Of exactly 15: one more or one less would lie between the two kinds
    const newest = (short: number, long: number) => recentMedian(trialsOf(short + long, n => n <= short ? 10 : 20))
    expect([newest(9, 8), newest(8, 7)]).toEqual([20, 10])
  })

  it('has rings for trials without water, with a key, and arrows for those that took longer than the scale goes', () => {
    has(trialsOf(40, n => n === 7 ? 200 : 10, n => n === 3))
    const chart = timesOf(rig.session, { width: 624, height: 128 }) // 10 px are a trial
    expect([chart.top, chart.over, chart.dry.match(/M/g)!.length, points(chart.dots).length]).toEqual([20, 'M82.5 8l2.5-4 2.5 4', 1, 38])
    expect(chart.key).toMatchObject({ y: 17 })
    has(trialsOf(10, () => 10))
    expect(timesOf(rig.session, SIZE).key).toBeNull()
  })

  it('keeps its scale and its key where they are, as long as there is no good reason', () => {
    // The 95th of a hundred: just above and just below 30 s
    has(trialsOf(60, n => n % 10 === 0 ? 29.5 : 12))
    const before = timesOf(rig.session, SIZE)
    expect(before.top).toBe(40)
    has(trialsOf(61, n => n % 10 === 0 ? 28 : 12))
    expect(timesOf(rig.session, SIZE).top).toBe(30)
    expect(timesOf(rig.session, SIZE, null, before).top).toBe(40)
    has(trialsOf(61, n => n % 10 === 0 ? 22 : 12))
    expect(timesOf(rig.session, SIZE, null, before).top).toBe(30)
    has(trialsOf(61, n => n % 10 === 0 ? 45 : 12))
    expect(timesOf(rig.session, SIZE, null, before).top).toBe(60)

    // The trial that runs is the 30th, at the right end of the axis, and counts as two there
    const crowd = (left: number, right: number, last: typeof before | null = null) => {
      has(trialsOf(29, n => n <= left || n > 29 - right ? 19 : 5, n => n === 15))
      return timesOf(rig.session, SIZE, null, last)
    }
    const first = crowd(1, 1)
    expect(first.key!.isLeft).toBe(true)
    expect([crowd(4, 1).key!.isLeft, crowd(4, 1, first).key!.isLeft, crowd(6, 1, first).key!.isLeft]).toEqual([false, true, false])
    expect(crowd(4, 1).key).toMatchObject({ x: 303, y: 17 }) // of 355 px
    const other = crowd(6, 1)
    expect([crowd(2, 1, other).key!.isLeft, crowd(0, 1, other).key!.isLeft]).toEqual([false, true])
  })

  it('goes on by one place for each trial, and by steps of its axis only now and then', () => {
    has(trialsOf(100, () => 10))
    const before = timesOf(rig.session, SIZE)
    has(trialsOf(101, () => 10))
    const after = timesOf(rig.session, SIZE)
    expect(after.dots.startsWith(before.dots)).toBe(true)
    expect([before.step, after.step]).toEqual([331 / 120, 331 / 120])
    has(trialsOf(2600, () => 10))
    const { step } = timesOf(rig.session, SIZE)
    has(trialsOf(3100, () => 10))
    expect(timesOf(rig.session, SIZE).step).toBe(step)
  })

  it('leaves the places of trials empty that this window does not know', () => {
    has(trialsOf(20, () => 10, undefined, 51))
    const chart = timesOf(rig.session, SIZE), step = 331 / 80
    expect(points(chart.dots)[0]![0]).toBeCloseTo(SIDE + 50.5 * step, 0)
    expect([trialAt(chart, SIDE + 59.5 * step)?.number, trialAt(chart, SIDE + 20 * step), trialAt(chart, 354)]).toEqual([60, null, null])
  })

  it('marks the trial that is picked, and finds the one under the pointer', () => {
    has(trialsOf(20, n => n, n => n === 4))
    const chart = timesOf(rig.session, SIZE, 4), step = 331 / 30
    expect(chart.picked).toMatchObject({ x: Number((SIDE + 3.5 * step).toFixed(1)), y: Number((BASE - 4 / 30 * 104).toFixed(1)) })
    expect([chart.dry, chart.key === null]).toEqual(['', false])
    expect([SIDE - 5, SIDE, SIDE + 3.4 * step, SIDE + 19.5 * step + 8, SIDE + 19.5 * step + 11].map(x => trialAt(chart, x)?.number)).toEqual([undefined, 1, 4, 20, undefined])
  })

  it('has a line that grows with the trial that runs', () => {
    has(trialsOf(5, () => 10))
    rig.now += 5000
    const chart = timesOf(rig.session, SIZE), step = 331 / 20
    expect(growingOf(chart, rig.session, rig.now)).toEqual({ x: Number((SIDE + 5.5 * step).toFixed(1)), y: BASE - 26, stem: `M${(SIDE + 5.5 * step).toFixed(1)} 111V85.0` })
    expect(growingOf(chart, rig.session, rig.now - 3_600_000)!.y).toBe(BASE - 2)
    // Between two trials there is none, and an experiment that counts none has no place for it
    expect([growingOf(chart, { ...rig.session, trial: null }, rig.now), growingOf(chart, { ...rig.session, trial: { ...rig.session.trial!, endedAt: rig.now } }, rig.now)]).toEqual([null, null])
    rig.say()
    const { y } = growingOf(chart, rig.session, rig.now)!
    rig.silence(30)
    expect(growingOf(chart, rig.session, rig.now)!.y).toBe(y) // nobody knows how it goes on
    rig.say({ trials: null })
    expect(growingOf(chart, rig.session, rig.now)).toBeNull()
    rig.say({ state: 'ended', endedAt: rig.now })
    expect(growingOf(chart, rig.session, rig.now)).toBeNull()
  })

  it('is told in words, and gone along with the keys', () => {
    const [one] = trialsOf(1, () => 16.24)
    expect([trialWords(one!), trialWords({ ...one!, rewarded: false, returns: 1, falls: 2 })]).toEqual(['Trial 1, 16.2 s, rewarded', 'Trial 1, 16.2 s, no water, 1 time back to start, 2 falls'])
    const trials = trialsOf(40, () => 1, undefined, 11), to = (key: string, picked: number | null) => trialNext(key, picked, trials, 10)
    expect([
      to('ArrowLeft', null), to('ArrowRight', null), to('ArrowUp', null), to('ArrowLeft', 11), to('ArrowRight', 20), to('ArrowUp', 40), to('ArrowDown', 45),
      to('Home', 30), to('End', 30), to('PageUp', 30), to('PageDown', 30)
    ]).toEqual([50, 50, 41, 11, 21, 30, 50, 11, 50, 20, 40])
    expect([to('Enter', 20), trialNext('ArrowLeft', null, [], 10)]).toEqual([null, null])
  })
})

describe('whether the last minute was whole', () => {
  const parts = (part: 'ball' | 'stimulus') => minuteOf(rig.session, part, rig.now).map(({ kind, left, width }) => `${kind || 'well'} ${Math.round(0.6 * left)}+${Math.round(0.6 * width)}`)
  it('is one line where all was well, broken where the ball was silent', () => {
    rig.now = Math.ceil(rig.now / 1000) * 1000
    rig.pass(20)
    expect(parts('ball')).toEqual([expect.stringMatching(/^is-before 0\+(39|40)$/), expect.stringMatching(/^well (39|40)\+(20|21)$/)])
    rig.endTrial(60)
    expect(parts('ball')).toEqual(['well 0+60'])
    for (let s = 1; s < 6; s++) rig.pass(1, { samples: { ageMs: 1000 * s } })
    expect(parts('ball')).toEqual(['well 0+55', 'is-none 55+5'])
    expect(parts('stimulus')).toEqual(['well 0+60'])
  })

  it('has a colour where the stimulus had late frames or a wrong rate, and breaks where it stood still or was black', () => {
    rig.now = Math.ceil(rig.now / 1000) * 1000
    rig.pass(100)
    rig.pass(10, { window: { fps: 60, lateFrames: 2 } }) // told in the first of these seconds, of the five before
    expect(parts('stimulus')).toEqual(['well 0+46', 'is-slow 46+5', 'well 51+9'])
    rig.pass(5, { window: { fps: 50, lateFrames: 2, warnings: ['VR gain is 0.833x'] } })
    for (let s = 1; s < 5; s++) rig.pass(1, { window: { fps: 60, lateFrames: 2, warnings: [], ageMs: 1000 * s } })
    expect(parts('stimulus').slice(-2)).toEqual([expect.stringMatching(/^is-slow/), expect.stringMatching(/^is-none 5\d\+[45]$/)])
    expect(parts('ball')).toEqual(['well 0+60'])
    // A wrong rate that is over ends where it was over
    rig.begin()
    rig.now = Math.ceil(rig.now / 1000) * 1000
    rig.pass(60)
    rig.pass(10, { window: { fps: 50, warnings: ['VR gain is 0.833x'] } })
    rig.pass(20, { window: { fps: 60, warnings: [] } })
    expect(parts('stimulus')).toEqual(['well 0+31', 'is-slow 31+10', 'well 41+19'])
    // What was well between two such times stays so, also while the second goes on
    rig.pass(5, { window: { fps: 50, warnings: ['VR gain is 0.833x'] } })
    expect(parts('stimulus')).toEqual(['well 0+26', 'is-slow 26+10', 'well 36+20', 'is-slow 56+4'])
    // And where it was black
    rig.pass(6, { window: { fps: 60, warnings: [], picture: 'lost' } })
    rig.pass(4, { window: { picture: 'shown' } })
    expect(parts('stimulus').slice(-3)).toEqual(['is-slow 46+5', 'is-none 51+6', 'well 57+3'])
  })

  it('is not known before this window was there, and stands still while nothing is heard', () => {
    rig.pass(100)
    const { store, now } = rig
    rig = windowRig()
    Object.assign(rig, { store, now })
    rig.pass(10)
    expect(parts('ball')).toEqual([expect.stringMatching(/^is-before 0\+(50|51)$/), expect.stringMatching(/^well (50|51)\+(9|10)$/)])
    const before = parts('ball')
    rig.silence(30)
    expect(parts('ball')).toEqual(before)
  })
})

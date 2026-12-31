// The store of the running session (src/stores/session.js): what the pages of the control window read, made
// of the messages of a stand-in for the backend in virtual time.
import { createPinia, setActivePinia } from 'pinia'
import { computed, isReactive, watchEffect } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PositionRow } from '../../../src/console/sessionLink.js'
import { useSessionStore } from '../../../src/stores/session.js'
import { sessionBackend, START } from './sessionBackend.ts'

const AGAIN_MS = 1010 // after a break: the wait before the link connects again, and the way there

let rig: ReturnType<typeof sessionBackend>
let backend: typeof rig.backend
beforeEach(() => {
  rig = sessionBackend()
  backend = rig.backend
  setActivePinia(createPinia())
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function open() {
  const session = useSessionStore()
  session.connect()
  await vi.advanceTimersByTimeAsync(0)
  return session
}

/** Sends positions 50 ms apart: `at(i)` gives x and z of each */
function run(count: number, at: (i: number) => [number, number], { from = START, trial = 1, batch = 2 } = {}) {
  const rows = Array.from({ length: count }, (_, i): PositionRow => [from + 50 * i, ...at(i), 2, 0.1 * i, trial])
  for (let i = 0; i < count; i += batch) backend.positions(...rows.slice(i, i + batch))
  return rows
}
const ahead = (i: number): [number, number] => [0, 0 - i]

describe('the state of the session', () => {
  it('is none until a session begins, and then the status says it', async () => {
    expect([useSessionStore().link, useSessionStore().whyNot.reward]).toEqual([{ state: 'off', words: '' }, 'There is no link to the backend'])
    const session = await open()
    expect([session.link, session.state, session.status, session.trial, session.trials, session.events])
      .toEqual([{ state: 'observing', words: '' }, 'none', null, null, [], []])
    backend.begin({ maze: 'Hallway04' })
    expect([session.state, session.status!.maze, session.heardAt]).toEqual(['running', 'Hallway04', START])
    await vi.advanceTimersByTimeAsync(3000)
    expect([session.state, session.heardAt]).toEqual(['lost', START])
    backend.say({ trials: 4 })
    expect([session.state, session.status!.trials, session.heardAt]).toEqual(['running', 4, START + 3000])
    backend.say({ state: 'ended', endedAt: Date.now() })
    expect(session.state).toBe('ended')
  })

  it('is connected to once, and says what is wrong with the link', async () => {
    const session = await open()
    session.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(backend.sockets).toHaveLength(1)
    backend.breakOff({ stop: true })
    expect(session.link).toEqual({ state: 'down', words: 'The backend does not answer' })
  })

  it('of an earlier session goes when the next one begins', async () => {
    const session = await open()
    backend.begin()
    run(3, ahead)
    backend.happens('trial_end', 1, { durationS: 2, rewarded: true })
    backend.happens('reward', 1, { n: 1, ms: 70, manual: false })
    await session.step('mark')
    backend.say({ state: 'ended' })
    expect([session.events.length, session.trials.length, session.steps.length, session.track.rewards.length]).toEqual([3, 1, 1, 1])
    vi.setSystemTime(START + 60_000)
    const { trackChanges } = session
    backend.begin()
    expect([session.events.map(({ kind }) => kind), session.trials, session.steps]).toEqual([['start'], [], []])
    expect(session.trial).toMatchObject({ number: 1, startedAt: START + 60_000, path: [] })
    expect(session.track).toEqual({ position: null, speed: [], rewards: [], licks: [] })
    expect(session.trackChanges).toBeGreaterThan(trackChanges) // so that the old way is wiped off the map
    run(6, ahead, { from: START + 60_000 })
    expect(session.track.speed).toEqual([{ t: START + 60_250, speed: 20 }])
  })
})

describe('the trials', () => {
  it('have their times and rewards, in whatever order the events of an end come', async () => {
    const session = await open()
    backend.begin()
    expect(session.trial).toMatchObject({ number: 1, startedAt: START, endedAt: null })
    const at = (s: number) => vi.setSystemTime(START + 1000 * s)

    at(10)
    backend.happens('reward', 1, { n: 1, ms: 70, manual: false })
    backend.happens('trial_end', 1, { durationS: 10, rewarded: true })
    backend.happens('reset', 1, { cause: 'trial' })
    expect(session.trials).toMatchObject([{ number: 1, startedAt: START, endedAt: START + 10_000, durationS: 10, rewarded: true, waterMs: 70, returns: 0 }])
    expect(session.trial).toMatchObject({ number: 2, startedAt: START + 10_000, endedAt: null, waterMs: 0 })

    at(12)
    backend.happens('reward', 2, { n: 1, ms: 30, manual: true })
    backend.happens('fall', 2)
    for (const cause of ['fall', 'operator', 'abort']) backend.happens('reset', 2, { cause })
    expect(session.trial).toMatchObject({ number: 2, manualMs: 30, falls: 1, returns: 3 })
    at(15)
    backend.happens('trial_end', 2, { durationS: 4.93, rewarded: true }) // without the 70 ms of the reward
    backend.happens('reward', 2, { n: 2, ms: 70, manual: false })
    expect(session.trials[1]).toMatchObject({ number: 2, startedAt: START + 10_000, endedAt: START + 15_000, durationS: 4.93, waterMs: 70, manualMs: 30, falls: 1, returns: 3 })
    expect(session.trial!.number).toBe(3)
    expect(session.events.map(({ kind }) => kind)).toEqual(
      ['reward', 'trial_end', 'reset', 'reset', 'reset', 'fall', 'reward', 'reset', 'trial_end', 'reward', 'start'])
  })

  it('are there when the window is opened in the middle, as far as the backend still has them', async () => {
    backend.begin()
    for (let n = 1; n <= 300; n++) {
      vi.setSystemTime(START + 10_000 * n)
      backend.happens('trial_end', n, { durationS: 9, rewarded: true })
      backend.happens('reward', n, { n, ms: 70, manual: false })
    }
    backend.say({ trials: 300, rewards: 300, lastTrialAt: Date.now() })
    vi.setSystemTime(START + 3_005_000)
    const session = await open()
    expect([session.status!.trials, session.events.length, session.trials.length]).toEqual([300, 500, 250])
    expect(session.events.slice(0, 3).map(({ kind, trial }) => [kind, trial])).toEqual([['reward', 300], ['trial_end', 300], ['reward', 299]])
    expect(session.trials[0]).toMatchObject({ number: 51, startedAt: START + 501_000, endedAt: START + 510_000, waterMs: 70, path: [] })
    expect(session.trial).toMatchObject({ number: 301, startedAt: START + 3_000_000 })
    expect(session.track.rewards.map(({ t }) => t)).toEqual([294, 295, 296, 297, 298, 299, 300].map(n => START + 10_000 * n))
    backend.happens('trial_end', 301, { durationS: 5, rewarded: false })
    expect(session.trials.at(-1)).toMatchObject({ number: 301, rewarded: false, waterMs: 0 })
  })

  it('know the start of the one that runs, even if it is long ago', async () => {
    backend.begin()
    vi.setSystemTime(START + 100_000)
    backend.say({ trials: 7, lastTrialAt: START + 60_000 })
    backend.events = [{ t: Date.now(), kind: 'note', trial: 8, text: 'Asleep' }]
    const session = await open()
    run(1, ahead, { from: START + 100_000, trial: 8 })
    expect(session.trial).toMatchObject({ number: 8, startedAt: START + 60_000 })
  })

  it('begin when the session runs, not while it loads, and never if it cannot start', async () => {
    const session = await open()
    backend.begin()
    expect(session.trial!.startedAt).toBe(START)
    vi.setSystemTime(START + 60_000)
    backend.begin({ startedAt: START + 57_000 })
    expect(session.trial!.startedAt).toBe(START + 60_000)
    backend.status = { ...backend.status!, sessionId: 'the next', state: 'starting' }
    backend.say()
    backend.happens('failed', 1, { error: 'No COM3' })
    backend.say({ state: 'failed', error: 'No COM3' })
    expect([session.state, session.trial, session.events.length]).toEqual(['failed', null, 1])
  })
})

describe('the way of the animal', () => {
  it('is the path of the trial that runs, without the rows in which it stands', async () => {
    const session = await open()
    backend.begin()
    const rows = run(200, i => [0, 0 - Math.min(i, 20) - 0.004 * i])
    expect(session.track.position).toEqual(rows.at(-1))
    expect(session.trial!.path.slice(0, 21)).toEqual(rows.slice(0, 21))
    expect(session.trial!.path).toHaveLength(22) // and one row for the 0.7 cm of the last 9 s
  })

  it('gets fewer points when the trial has ended, with every bend to half a centimetre', async () => {
    const session = await open()
    backend.begin()
    // Ahead, round a corner, and all the way back
    const rows = run(180, i => i < 60 ? [0, -i] : i < 90 ? [i - 60, -60] : i < 120 ? [120 - i, -60] : [0.3 * Math.sin(i), i - 180])
    backend.happens('trial_end', 1, { durationS: 9, rewarded: true })
    expect(session.trials[0]!.path).toHaveLength(180) // the last rows may still be on their way
    run(1, () => [0, 0], { from: START + 9000, trial: 2 })
    expect(session.trials[0]!.path.map(([, x, z]) => [Math.round(x), z])).toEqual([[0, 0], [0, -60], [30, -60], [0, -60], [0, -1]])
    expect(session.trials[0]!.path[2]).toEqual(rows[90])
    expect(session.trial!.path).toHaveLength(1)
    backend.happens('trial_end', 2, { durationS: 1, rewarded: false })
    run(1, () => [0, 0], { from: START + 10_000, trial: 3 })
    expect(session.trials[1]!.path).toHaveLength(1)
  })

  it('keeps the farthest point of a way that comes back on itself, and pages hear of the new path', async () => {
    const session = await open()
    backend.begin()
    run(111, i => [0, i <= 60 ? 0 - i : i - 120])
    backend.happens('trial_end', 1, { durationS: 5, rewarded: true })
    const lengths: number[] = []
    const stop = watchEffect(() => { lengths.push(session.trials[0]!.path.length) }, { flush: 'sync' })
    run(1, () => [0, 0], { from: START + 5550, trial: 2 })
    expect(session.trials[0]!.path.map(([, , z]) => z)).toEqual([0, -60, -10])
    expect(lengths).toEqual([111, 3])
    stop()
  })

  it('keeps the gap where the player was put ahead on its line', async () => {
    const session = await open()
    backend.begin()
    run(11, i => [0, 30 - i])
    run(41, ahead, { from: START + 550 }) // from 20 cm behind the start to the start, and on
    expect(session.trial!.path).toHaveLength(52)
    backend.happens('trial_end', 1, { durationS: 3, rewarded: true })
    run(1, () => [0, 0], { from: START + 5000, trial: 2 })
    expect(session.trials[0]!.path.map(([, , z]) => z)).toEqual([30, 20, 0, -40])
  })

  it('has at most 100 rows, the last ones, however often the player was put back in a trial', async () => {
    const session = await open()
    backend.begin()
    let last: PositionRow[] = []
    for (let n = 0; n < 80; n++) last = run(20, ahead, { from: START + 1000 * n })
    backend.happens('trial_end', 1, { durationS: 80, rewarded: true })
    run(1, () => [0, 0], { from: START + 80_000, trial: 2 })
    const { path } = session.trials[0]!
    expect([path.length, path.at(-2), path.at(-1)]).toEqual([100, last[0], last[19]])
  })

  it('goes all over the place where the animal has wandered about for ten minutes, and not from its first place to its last', async () => {
    const session = await open()
    backend.begin()
    // 100 m between walls that are 60 cm apart, from one to the other and round
    const rows = run(8000, i => [30 * Math.sin(i / 23), 30 * Math.sin(i / 17 + 1)], { batch: 50 })
    backend.happens('trial_end', 1, { durationS: 400, rewarded: true })
    run(1, () => [0, 0], { from: START + 400_000, trial: 2 })
    const { path } = session.trials[0]!
    expect([path.length, path[0], path.at(-1)]).toEqual([100, rows[0], rows.at(-1)])
    for (const side of [1, 2] as const) {
      const places = path.map(row => row[side])
      for (const from of [-30, -15, 0, 15]) expect(places.filter(place => place >= from && place <= from + 15).length, `${from} cm`).toBeGreaterThan(10)
    }
  })

  it('keeps both ends where the player was put back to the start, however long it had stood there', async () => {
    const session = await open()
    backend.begin()
    run(41, ahead)
    const [last] = run(1, () => [0.1, -40.2], { from: START + 30_000 })
    const [first] = run(1, () => [0, 0], { from: START + 30_050 })
    run(40, ahead, { from: START + 30_100 })
    expect(session.trial!.path).toContainEqual(last)
    run(1, () => [0, 0], { from: START + 40_000, trial: 2 })
    backend.happens('trial_end', 1, { durationS: 40, rewarded: true })
    expect(session.trials[0]!.path.map(([, , z]) => z)).toEqual([0, -40.2, 0, -39])
    expect(session.trials[0]!.path.slice(1, 3)).toEqual([last, first])
  })
})

it('gives every position to whoever asks for them, until it says that it is enough', async () => {
  const session = await open()
  backend.begin()
  const taken: PositionRow[][] = []
  const stop = session.onPositions(rows => { taken.push(rows) })
  const rows = run(10, ahead)
  backend.happens('reward', 1, { n: 1, ms: 70, manual: false })
  backend.positions() // none
  expect([taken.length, taken.flat()]).toEqual([5, rows])
  stop()
  run(10, ahead, { from: START + 500 })
  expect(taken).toHaveLength(5)
})

describe('the last minute', () => {
  it('has the speed four times a second, and the rewards', async () => {
    const session = await open()
    backend.begin()
    run(41, ahead) // 1 cm in 50 ms
    expect(session.track.speed).toHaveLength(8)
    expect(session.track.speed[0]).toEqual({ t: START + 250, speed: 20 })
    vi.setSystemTime(START + 1000)
    backend.happens('reward', 1, { n: 1, ms: 70, manual: false })
    vi.setSystemTime(START + 2000)
    backend.happens('reward', 1, { n: 1, ms: 30, manual: true })
    expect(session.track.rewards).toEqual([{ t: START + 1000, ms: 70, manual: false }, { t: START + 2000, ms: 30, manual: true }])

    run(1200, () => [0, -40], { from: START + 2050 })
    expect(session.track.speed.at(-1)).toEqual({ t: START + 62_000, speed: 0 })
    expect(session.track.speed[0]!.t).toBe(START + 2000)
    expect(session.track.rewards).toEqual([{ t: START + 2000, ms: 30, manual: true }])
  })

  it('goes on in a session without positions, so that a silent ball does not look like an animal that stands', async () => {
    const session = await open()
    backend.begin()
    run(41, ahead)
    vi.setSystemTime(START + 2000)
    const { trackChanges } = session
    await backend.goOn(30)
    expect([session.track.speed.length, session.trackChanges - trackChanges]).toEqual([8, 30])
    await backend.goOn(31)
    expect(session.track.speed).toEqual([])

    run(41, ahead, { from: Date.now() }) // after the end the last minute stays
    backend.say({ state: 'ended' })
    await backend.goOn(100)
    expect(session.track.speed).toHaveLength(9)
  })

  it('counts the way in positions that were held up and come closer together', async () => {
    const session = await open()
    backend.begin()
    run(1, ahead)
    run(6, i => [0, -6 - i], { from: START + 25 })
    expect(session.track.speed).toEqual([{ t: START + 275, speed: 40 }]) // 11 cm
  })

  it('has no speed for the way back to the start, nor for a time without positions', async () => {
    const session = await open()
    backend.begin()
    run(11, ahead)
    run(11, ahead, { from: START + 550, trial: 2 })
    expect(session.track.speed.map(({ speed }) => speed)).toEqual([20, 20, 20, 20])
    run(6, i => [0, -10 - i], { from: START + 5000, trial: 2 })
    expect(session.track.speed.slice(-2)).toEqual([{ t: START + 5000, speed: null }, { t: START + 5250, speed: 20 }])
  })

  it('goes on when the clock of the PC is set back, without what lies ahead then', async () => {
    const session = await open()
    backend.begin()
    backend.happens('reward', 1, { n: 1, ms: 70, manual: false })
    run(11, ahead)
    const back = START - 3_600_000
    run(6, i => [0, -10 - i], { from: back })
    backend.happens('trial_end', 1, { durationS: -3599.5, rewarded: true })
    expect(session.trials).toMatchObject([{ durationS: 0 }])
    expect(session.track.speed).toEqual([{ t: back, speed: null }, { t: back + 250, speed: 20 }])
    expect(session.track.rewards).toEqual([])
  })
})

describe('a long session', () => {
  /** What the store holds of positions */
  const held = (session: Awaited<ReturnType<typeof open>>) =>
    [session.trial!, ...session.trials].reduce((sum, { path }) => sum + path.length, 0) + session.track.speed.length + session.track.rewards.length

  it('of three hours with 1,000 trials does not fill the memory', async () => {
    const session = await open()
    backend.begin()
    const sizes: number[] = []
    backend.happens('note', 1, { text: 'Sluggish start' })
    for (let n = 1, t = START; n <= 1000; n++) {
      // 216 positions: 10.8 s to the end of the hallway, from side to side and with a turn back
      const side = Math.sin(n)
      run(216, i => [6 * side * Math.sin(i / 20), i < 150 ? -0.4 * i : i < 180 ? -60 + 0.3 * (i - 150) : -51 - 0.5 * (i - 180)], { from: t, trial: n, batch: 20 })
      t += 10_800
      vi.setSystemTime(t)
      backend.happens('trial_end', n, { durationS: 10.8, rewarded: true })
      backend.happens('reward', n, { n, ms: 70, manual: false })
      backend.happens('reset', n, { cause: 'trial' })
      backend.say({ trials: n, rewards: n, lastTrialAt: t })
      sizes.push(held(session))
    }
    expect([session.trials.length, session.status!.trials]).toEqual([1000, 1000])
    // What somebody wrote at its beginning is still to be read
    expect(session.events.at(-2)).toMatchObject({ kind: 'note', text: 'Sluggish start' })
    expect(session.trials[499]!.path.length).toBeGreaterThan(5)
    expect(sizes[999]).toBeLessThan(25_000) // of 216,000 positions
    expect(sizes[999]! - sizes[899]!).toBeLessThan(2500)
  })

  it('in a single trial keeps the shape of the way in 2,000 rows', async () => {
    const session = await open()
    backend.begin()
    let most = 0
    const watched = watchEffect(() => { most = Math.max(most, session.trackChanges && session.trial!.path.length) }, { flush: 'sync' })
    // Round and round in a square of 40 cm for three hours
    const side = (i: number) => { const s = i % 160; return s < 40 ? [s, 0] : s < 80 ? [40, s - 40] : s < 120 ? [120 - s, 40] : [0, 160 - s] }
    run(216_000, i => side(i).map(v => v + 0.7 * Math.sin(i)) as [number, number], { batch: 100 })
    watched()
    expect(most).toBeLessThanOrEqual(2000)
    const { path } = session.trial!
    expect(path[0]![0]).toBe(START)
    expect(Math.max(...path.map(([, x]) => x))).toBeCloseTo(40.7, 0)
  })

  it('with trials without end keeps the last 2,000', async () => {
    const session = await open()
    backend.begin()
    run(1, ahead)
    for (let n = 1; n <= 2100; n++) backend.happens('trial_end', n, { durationS: 1, rewarded: false })
    expect([session.trials.length, session.trials[0]!.number, session.trials.at(-1)!.number]).toEqual([1999, 102, 2100])
    for (let i = 0; i < 4000; i++) backend.happens('mark', 2101)
    expect([session.events.length, session.events[0]!.trial]).toEqual([6000, 2101])
    run(2, ahead, { from: START + 50, trial: 2101 }) // the last position before was in a trial that is forgotten
    expect(session.trial).toMatchObject({ number: 2101, path: [[START + 50, 0, 0, 2, 0, 2101], [START + 100, 0, -1, 2, 0.1, 2101]] })
  })
})

describe('Vue', () => {
  it('hears of each event in a trial, also from a computed value and in a component that is given the trial', async () => {
    const session = await open()
    backend.begin()
    run(3, ahead)
    const trial = computed(() => session.trial!), told = computed(() => [trial.value.manualMs, trial.value.falls, trial.value.returns])
    expect(told.value).toEqual([0, 0, 0])
    const given = [session.trial]
    for (const [kind, more] of [['reward', { n: 1, ms: 40, manual: true }], ['fall', {}], ['reset', { cause: 'fall' }]] as const) {
      backend.happens(kind, 1, more)
      given.push(session.trial)
    }
    expect([told.value, new Set(given).size]).toEqual([[40, 1, 1], 4])
    run(3, ahead, { from: START + 150 }) // the way goes on in all of them
    expect(given.map(one => one!.path)).toEqual(Array(4).fill(session.trial!.path))

    // The water of a trial can come after its end
    backend.happens('trial_end', 1, { durationS: 1, rewarded: true })
    const [ended] = session.trials
    backend.happens('reward', 1, { n: 1, ms: 70, manual: false })
    expect([ended!.waterMs, session.trials[0]!.waterMs]).toEqual([0, 70])
  })

  it('is not told of positions but by the counter, and wraps nothing that comes', async () => {
    const session = await open()
    backend.begin()
    backend.happens('trial_end', 1, { durationS: 1, rewarded: true })
    run(2, ahead, { trial: 2 })
    let pages = 0, drawings = 0
    const { link, state, status, heardAt, trial, trials, events, steps, whyNot } = session
    expect([link, status, trial, trials, trials[0], events, events[0], steps, whyNot, session.track, session.track.position].filter(isReactive)).toEqual([])
    expect([state, heardAt]).toEqual(['running', START])
    const stop = [
      watchEffect(() => { pages++; void [session.link, session.state, session.status, session.heardAt, session.trial, session.trials, session.events, session.steps, session.whyNot] }, { flush: 'sync' }),
      watchEffect(() => { drawings++; void session.trackChanges }, { flush: 'sync' })
    ]
    run(200, ahead, { from: START + 100, trial: 2 })
    expect([pages, drawings]).toEqual([1, 101])
    backend.say()
    expect(pages).toBeGreaterThan(1)
    for (const end of stop) end()
  })
})

describe('the steps', () => {
  it('say what can be done now, and why the others cannot', async () => {
    const session = await open()
    const all = (words: string) => Object.fromEntries(['reward', 'teleport', 'freeze', 'display', 'set', 'run', 'note', 'mark', 'endSession'].map(step => [step, words]))
    expect(session.whyNot).toEqual(all('No session is running'))
    backend.begin()
    expect(session.whyNot).toEqual(all(''))
    const always = { display: '', note: '', mark: '', endSession: '' }
    backend.say({ steps: Object.keys(always), valve: { available: false, reason: 'no Dev1' } })
    expect(session.whyNot).toEqual({ ...all('This experiment does not offer it'), reward: 'There is no water valve: no Dev1', ...always })
    backend.say({ valve: { available: false } })
    expect(session.whyNot.reward).toBe('There is no water valve')
    backend.say({ state: 'starting', valve: { available: true } })
    expect(session.whyNot).toEqual({ ...all('The session is still starting'), ...always })
    backend.say({ state: 'running', steps: [] })
    expect(session.whyNot).toEqual(all('The session is ending'))
    await vi.advanceTimersByTimeAsync(2500)
    expect(session.whyNot).toEqual(all('There is no news of the session'))
    backend.say({ state: 'ended' })
    expect(session.whyNot).toEqual(all('The session is over'))
    backend.breakOff({ stop: true })
    expect(session.whyNot).toEqual(all('The backend does not answer'))
  })

  it('are done one at a time, and refused without being sent when they cannot be done', async () => {
    const session = await open()
    expect(await session.step('reward')).toEqual({ outcome: 'refused', words: 'No session is running', result: null })
    expect(await session.step('explode')).toMatchObject({ outcome: 'refused', words: 'There is no such step' })
    backend.begin()
    const answers: Array<() => void> = []
    backend.onStep = ({ answer }) => { answers.push(() => answer('operator_done', { action: 'reward', result: { ms: 70, n: 1 } })) }
    const first = session.step('reward', { ms: 70 })
    expect(session.whyNot.reward).toBe('The answer to the last one has not come yet')
    expect(await session.step('reward', { ms: 70 })).toMatchObject({ outcome: 'refused', words: 'The answer to the last one has not come yet' })
    expect(session.whyNot.mark).toBe('')
    answers[0]!()
    expect(await first).toMatchObject({ outcome: 'done', result: { ms: 70, n: 1 } })
    expect([session.whyNot.reward, backend.steps()]).toEqual(['', [{ action: 'reward', ms: 70 }]])
  })

  it('put the animal back only in the trial that the page shows', async () => {
    const session = await open()
    backend.begin()
    await session.step('teleport', { to: 'start' })
    backend.happens('trial_end', 1, { durationS: 3, rewarded: true })
    await session.step('teleport', { to: 'start' })
    await session.step('mark')
    expect(backend.steps()).toEqual([
      { action: 'teleport', to: 'start', trial: 1 }, { action: 'teleport', to: 'start', trial: 2 }, { action: 'mark' }])
  })

  it('are listed with their outcome, which an answer that comes late corrects', async () => {
    const session = await open()
    backend.begin()
    await session.step('note', { text: 'Licks' })
    let answer = () => {}
    backend.onStep = (asked) => { answer = () => asked.answer('operator_done', { action: 'reward', result: { ms: 70, n: 1 } }) }
    const reward = session.step('reward')
    expect(session.steps.map(({ action, outcome }) => [action, outcome])).toEqual([['reward', 'sent'], ['note', 'done']])
    await backend.goOn(5)
    expect((await reward).outcome).toBe('unknown')
    expect(session.steps[0]).toMatchObject({ action: 'reward', outcome: 'unknown', words: expect.stringContaining('It may have been done') })
    answer()
    expect(session.steps.map(({ action, outcome, words }) => [action, outcome, words])).toEqual([['reward', 'done', ''], ['note', 'done', '']])
    backend.onStep = ({ answer }) => answer('operator_done', { action: 'mark', result: {} })
    for (let i = 0; i < 60; i++) await session.step('mark')
    expect(session.steps).toHaveLength(50)
  })

  it('of which nobody knows whether they were done stay on the list until the event comes', async () => {
    const session = await open()
    backend.begin()
    let sentAt = 0
    backend.onStep = (asked) => { sentAt = asked.sentAt }
    const reward = session.step('reward', { ms: 40 })
    backend.breakOff()
    await reward
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    backend.onStep = ({ answer }) => answer('operator_done', { action: 'mark', result: {} })
    for (let i = 0; i < 60; i++) await session.step('mark')
    const unknown = () => session.steps.filter(({ outcome }) => outcome === 'unknown').map(({ action, args }) => [action, args])
    expect([session.steps.length, unknown()]).toEqual([51, [['reward', { ms: 40 }]]])
    backend.happens('operator', 1, { action: 'reward', ms: 40, result: { ms: 40, n: 1 }, sentAt })
    expect([session.steps.length, unknown()]).toEqual([50, []])
  })

  it('end the session and then close its stimulus window, but not if the end is refused or unknown', async () => {
    const session = await open()
    backend.begin()
    backend.onStep = ({ answer }) => answer('operator_error', { action: 'endSession', error: 'The session is ending' })
    expect(await session.step('endSession')).toMatchObject({ outcome: 'refused' })
    backend.onStep = () => {}
    const unknown = session.step('endSession')
    await backend.goOn(20)
    expect(await unknown).toMatchObject({ outcome: 'unknown' })
    expect(rig.closeStimulusWindow).not.toHaveBeenCalled()
    backend.onStep = ({ answer }) => answer('operator_done', { action: 'endSession', result: { summary: {} } })
    await session.step('endSession')
    expect(rig.closeStimulusWindow.mock.calls).toEqual([['hallway04_experiment.py']])
  })

  it('end one session and not the next, which began while the port of the first was closing', async () => {
    const session = await open()
    backend.begin()
    let answer = () => {}
    backend.onStep = (asked) => { answer = () => asked.answer('operator_done', { action: 'endSession', result: { summary: {} } }) }
    const end = session.step('endSession')
    await backend.goOn(10)
    backend.begin()
    answer()
    expect([(await end).outcome, session.state]).toEqual(['done', 'running'])
    expect(rig.closeStimulusWindow).not.toHaveBeenCalled()
  })
})

describe('what the main process does', () => {
  it('closes the window of a lost session, and shows a file that the session has', async () => {
    const session = await open()
    const files = { dataFile: 'D:\\three-maze-data\\hallway04_experiment-20261225-090000.txt', operatorFile: 'D:\\three-maze-data\\hallway04_experiment-20261225-090000.operator.jsonl' }
    backend.begin(files)
    backend.breakOff({ stop: true })
    await vi.advanceTimersByTimeAsync(AGAIN_MS)
    expect(await session.closeStimulusWindow()).toBe(true)
    expect(await session.showFile('dataFile')).toBe(true)
    rig.showSessionFile.mockResolvedValue(false)
    expect(await session.showFile('operatorFile')).toBe(false)
    expect(rig.showSessionFile.mock.calls).toEqual([[files.dataFile], [files.operatorFile]])
  })

  it('is nothing in a browser', async () => {
    vi.stubGlobal('window', {})
    const session = await open()
    expect([await session.closeStimulusWindow(), await session.showFile('dataFile')]).toEqual([false, false])
    expect(session.link.state).toBe('refused')
  })
})

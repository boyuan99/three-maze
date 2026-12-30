// What the control window notices of a session over time (src/console/watch.ts): since when something is wrong and for
// how long, also when no message comes any more, what outlasts the store and the session, and what is no alarm.
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PositionRow } from '../../../src/console/plan.ts'
import { createWatch } from '../../../src/console/watch.ts'
import type { SessionStore } from '../../../src/console/watch.ts'
import { useSessionStore } from '../../../src/stores/session.js'
import { sessionBackend } from './sessionBackend.ts'
import { START, windowRig } from './windowRig.ts'
import type { WindowRig } from './windowRig.ts'

let rig: WindowRig
beforeEach(() => { rig = windowRig() })

/** 'samples 0-4' for a fault from the first to the fourth second after a moment, 'samples 0-' for one that goes on */
const faults = (from: number) => rig.session.alarms(rig.now).map(({ id, t, lastsMs, over }) =>
  `${id} ${Math.round((t - from) / 100) / 10}-${over ? Math.round((t + lastsMs - from) / 100) / 10 : ''}`)
const EXPERIMENT = { file: 'hallway04_experiment.py', maze: 'Hallway04' }

describe('a start', () => {
  it('is there from the press on, until the backend tells of it', () => {
    expect(rig.look()).toEqual({ session: null, covers: false, coversSince: 0, waterShutAt: null, valveOpen: false, valveClosedAt: null })
    rig.watch.ask({ ...EXPERIMENT, settings: [] }, START)
    expect(rig.session).toMatchObject({ state: 'starting', askedAt: START, trials: [], events: [], steps: [], alarms: expect.any(Function) })
    // Nothing is made up: all that has not happened yet is nothing, and what is not known is null
    expect(rig.session.status).toEqual({
      state: 'starting', sessionId: '', experiment: EXPERIMENT.file, maze: 'Hallway04', start: null, startedAt: START, trials: 0, rewards: 0, manualRewards: 0, waterMs: 0,
      samples: { count: 0, perSecond: 0, ageMs: null }, port: null, valve: { available: false }, window: { connected: false, ageMs: null, lateFrames: 0, warnings: [], picture: 'shown' },
      position: { x: 0, z: 0, y: 0, heading: 0, speed: 0 }, frozen: false, blank: false, steps: [], settings: [], actions: []
    })
    rig.now += 1200
    rig.begin({}, false)
    expect(rig.session).toMatchObject({ state: 'starting', askedAt: START, status: { sessionId: 'session 1', startedAt: START + 1200, window: { connected: true } } })
    rig.now += 3000
    rig.begin()
    expect(rig.session).toMatchObject({ state: 'running', askedAt: null })
    rig.watch.ask({ ...EXPERIMENT, isRehearsal: true }, rig.now)
    rig.store = { ...rig.store, status: null }
    expect(rig.session.status).toMatchObject({ rehearsal: true, driver: null })
    // The backend has the name of the file first, and learns from the file that it is one
    rig.now += 100
    rig.begin({ maze: null, port: null }, false)
    expect(rig.session.status).toMatchObject({ sessionId: 'session 3', rehearsal: true, driver: null })
    rig.say({ maze: 'Hallway04', port: 'COM3' })
    expect(rig.session.status.rehearsal).toBeUndefined()
    // Cancelled, and pressed once more: it is the second press that one waits for
    rig.watch.cancel(rig.now)
    rig.now += 700
    rig.watch.ask(EXPERIMENT, rig.now)
    expect(rig.session.askedAt).toBe(rig.now)
  })

  it('is not taken for the last session of the same experiment, but never hides one that runs', () => {
    rig.begin()
    rig.pass(5)
    rig.say({ state: 'ended', endedAt: rig.now })
    rig.now += 5000
    rig.watch.ask(EXPERIMENT, rig.now)
    expect(rig.session).toMatchObject({ state: 'starting', status: { sessionId: '' } })
    // The start of another experiment, in another window, is not the one that was asked for
    rig.now += 500
    rig.begin({ experiment: 'hallway01_experiment.py' }, false)
    expect(rig.session.status).toMatchObject({ sessionId: '', experiment: EXPERIMENT.file })
    // The clock was set back after the press; and another window has started another experiment
    for (const change of [{ startedAt: rig.now - 60_000 }, { experiment: 'hallway01_experiment.py' }]) {
      rig.watch.ask(EXPERIMENT, rig.now)
      rig.begin(change)
      expect(rig.session.state).toBe('running')
    }
  })

  it('that was cancelled is gone, whatever still comes of it, but not if it runs', () => {
    rig.watch.ask(EXPERIMENT, rig.now)
    rig.look()
    rig.watch.cancel(rig.now)
    expect(rig.look().session).toBeNull()
    // Pressed again, it is this press that one waits for, also in a program that has never had a session
    rig.now += 5000
    rig.watch.ask(EXPERIMENT, rig.now)
    expect(rig.session).toMatchObject({ askedAt: rig.now, seenSince: rig.now })
    rig.watch.cancel(rig.now)
    rig.now += 800 // its window was still opening
    rig.begin({}, false)
    expect(rig.look().session).toBeNull()
    rig.say({ state: 'ended', endedAt: rig.now })
    expect(rig.look().session).toBeNull()
    rig.begin()
    expect(rig.session.state).toBe('running')
    rig.watch.cancel(rig.now)
    expect(rig.session.state).toBe('running')
    // Its window opens within 2 s. What begins later is another one
    const isShown = (ms: number) => { rig.now += ms; rig.begin({}, false); return rig.look().session !== null }
    expect([isShown(1900), isShown(200)]).toEqual([false, true])
  })

  it('looks like a rehearsal from the first moment if it was asked for as one, and else never', () => {
    rig.watch.ask(EXPERIMENT, rig.now)
    rig.begin({ maze: null, port: null }, false) // the file is not loaded yet
    expect(rig.session.status.rehearsal).toBeUndefined()
  })

  it('that comes to nothing has failed, also if its window was closed meanwhile', () => {
    rig.begin({}, false)
    rig.say({ state: 'failed', error: 'no port', endedAt: rig.now })
    expect(rig.session).toMatchObject({ state: 'failed', error: 'no port', endedBy: null })
    rig.begin({}, false)
    rig.say({ state: 'ended', endedAt: rig.now, summary: {} })
    expect(rig.session).toMatchObject({ state: 'failed', error: 'The stimulus window was closed during the start' })
    // Whatever it has warned of before
    rig.begin({}, false)
    rig.happens('warning', { text: 'DAQ not available: no card' })
    rig.watch.cover(true, rig.now)
    rig.say()
    rig.say({ state: 'failed', error: 'no disk', endedAt: rig.now })
    expect(rig.session).toMatchObject({ state: 'failed', error: 'no disk' })
    expect(faults(0)).toEqual([]) // no animal has missed the stimulus yet
  })

  it('goes on starting while the backend is silent, as it is while it opens the card', () => {
    rig.begin({}, false)
    rig.silence(8)
    expect(rig.session.state).toBe('starting')
    expect(faults(0)).toEqual([])
  })
})

describe('the end', () => {
  it('was asked for by an operator, or came by itself', () => {
    const end = (change: object = {}) => {
      rig.say({ state: 'ended', endedAt: rig.now, ...change })
      return [rig.session.state, rig.session.endedBy, rig.session.endedAt! - rig.now]
    }
    rig.begin()
    expect(end({ endedBy: 'window' })).toEqual(['ended', 'window', 0])
    rig.begin()
    rig.does('endSession')
    expect(end()).toEqual(['ended', 'operator', 0])
    // Where nobody is named the backend was shut down
    rig.begin()
    expect(end()).toEqual(['ended', 'unknown', 0])
  })

  it('is not known if the backend was gone, also when another one has taken its place', () => {
    rig.begin()
    const heardAt = rig.now
    rig.silence(4)
    rig.watch.leave(rig.now)
    expect(rig.session).toMatchObject({ state: 'ended', endedBy: 'unknown', endedAt: rig.now })
    expect(faults(heardAt)).toEqual(['news 0-'])
    rig.now += 5000
    expect(rig.session.alarms(rig.now)[0]!.lastsMs).toBe(4000)
    // It was there all the same, and has closed the session with its window
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'window' })
    expect(rig.session).toMatchObject({ endedBy: 'operator', endedAt: rig.now })
    expect(faults(heardAt)).toEqual(['news 0-9'])

    rig.begin()
    rig.silence(3)
    rig.store = { ...rig.store, state: 'failed', status: { ...rig.store.status!, state: 'failed', endedAt: rig.store.heardAt, error: 'The backend stopped during this session' }, heardAt: rig.now }
    expect(rig.session).toMatchObject({ state: 'ended', endedBy: 'unknown', error: null })
    expect(faults(rig.session.endedAt!)).toEqual(['news 0-'])
  })

  it('of a long session is one for a window, too, that is opened after it: the backend no longer has the event of the start', () => {
    rig.begin()
    rig.endTrial(10)
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator' })
    const { store, now } = rig
    rig = windowRig()
    Object.assign(rig, { now, store: { ...store, events: store.events.slice(0, 1) } })
    expect(rig.session).toMatchObject({ state: 'ended', endedBy: 'operator', error: null, knowsAll: false })
  })

  it('has not come as long as the session runs on', () => {
    rig.begin()
    rig.silence(4)
    rig.watch.leave(rig.now)
    rig.pass(1)
    expect(rig.session).toMatchObject({ state: 'running', endedAt: null, endedBy: null })
    // The backend only hung. Then it learns that the window has gone, which somebody has closed
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'window' })
    expect(rig.session.endedBy).toBe('operator')
  })
})

describe('faults', () => {
  it('begin with the last sample and end with the first position after them', () => {
    rig.begin()
    rig.pass(10)
    const from = rig.now
    rig.gap(4)
    expect(faults(from)).toEqual(['samples 0-4.2'])
    rig.pass(5)
    rig.pass(3, { samples: { ageMs: 2000 } })
    expect(faults(from)).toHaveLength(2)
    expect(rig.session.alarms(rig.now).map(({ over, text }) => [over, text])).toEqual([[true, 'No samples'], [false, 'No samples']])
    // 20 samples a second: a second without one is a gap, and less is a busy computer
    const missed = (ageMs: number) => { rig.begin(); rig.pass(1, { samples: { ageMs } }); return faults(rig.now - ageMs) }
    expect([missed(950), missed(1050)]).toEqual([[], ['samples 0-']])
  })

  /** A status so many ms after the last one, with so many samples more, and the last gap in the positions, which ended so long ago */
  function after(ms: number, count: number, { gap, age = 30, place = 40, perSecond = 20 }: { gap?: [from: number, to: number], age?: number, place?: number, perSecond?: number } = {}) {
    const { track, status } = rig.store
    rig.now += ms
    if (gap) rig.store = { ...rig.store, track: { ...track, speed: [{ t: rig.now - gap[0], speed: 12 }, { t: rig.now - gap[1], speed: null }] } }
    rig.say({ samples: { count: status!.samples.count + count, perSecond, ageMs: age }, window: { ageMs: place }, dataBytes: status!.dataBytes! + 980 })
  }
  const running = () => {
    rig.begin()
    rig.pass(10)
    return rig.now
  }

  it('are noticed also if they came and went between two statuses', () => {
    let from = running()
    after(1000, 2, { age: 900, place: 900 })
    expect(faults(from)).toEqual([])
    after(1000, 17, { gap: [1900, 600] })
    expect(faults(from)).toEqual(['samples 0.1-1.4'])
    after(1000, 20, { gap: [2900, 1600] }) // the same one is judged once
    expect(faults(from)).toHaveLength(1)
    // The next one is over, and its first position is not here yet: the last gap in them is the old one
    for (let i = 1; i < 4; i++) after(1000, 0, { age: 1000 * i, place: 1000 * i })
    after(1000, 10)
    expect(faults(from)).toEqual(['samples 0.1-1.4', 'samples 3-7'])
    // With all samples there, the stimulus has not answered them for a moment
    from = running()
    after(1000, 19, { place: 900 })
    after(1000, 18, { gap: [1900, 700] })
    expect(faults(from)).toEqual([])
    // A clock that was set back leaves one that ends before it begins
    after(1000, 1, { gap: [100, 3000] })
    expect(faults(from)).toEqual([])
    // A gap that began longer ago than the speed is kept for has been told by its statuses
    rig.store = { ...rig.store, track: { ...rig.store.track, speed: [{ t: rig.now + 100, speed: null }] } }
    after(1000, 8)
    expect(faults(from)).toEqual([])
  })

  it('of the ball are not those of a stimulus that has nothing to answer: its first samples after a gap have just come', () => {
    let from = running()
    after(1000, 0, { age: 960, place: 1000 })
    after(1000, 1, { age: 10, place: 2000 })
    expect(faults(from)).toEqual([])
    after(1000, 20, { gap: [3000, 960] })
    expect(faults(from)).toEqual(['samples 0-2'])
    // But a stimulus that does not wake up with the ball is found soon
    from = running()
    for (let i = 1; i < 6; i++) after(1000, 0, { age: 1000 * i, place: 1000 * i })
    after(1000, 10, { place: 6000 })
    after(1000, 20, { place: 7000, gap: [7000, 1000] })
    expect(faults(from)).toEqual(['samples 0-6'])
    after(1000, 20, { place: 8000 })
    expect(faults(from)).toEqual(['samples 0-6', 'window 6-'])
  })

  it('are not made of a backend that stood still: it reads all samples afterwards', () => {
    // As long as this it is not known yet
    let from = running()
    after(1200, 0, { age: 1230, place: 1240 })
    expect(faults(from)).toEqual(['samples 0-'])
    after(1000, 44, { gap: [2230, 990], perSecond: 44 })
    expect(faults(from)).toEqual([])
    // Longer, its status comes late. Not all samples have room in the computer until they are read
    for (const ms of [1500, 2400, 10_000]) {
      from = running()
      after(ms, 0, { age: ms + 30, place: ms + 40 })
      after(0, 1, { age: 0, place: ms + 40 }) // at once, for a step that has waited meanwhile
      expect(faults(from), `${ms} ms`).toEqual([])
      after(1000, 20 + Math.min(ms / 50, 68), { gap: [ms + 1030, 990], perSecond: 60 })
      // What stands still next is told apart all the same
      after(1000, 20, { perSecond: 40, place: 900 })
      after(1000, 20, { gap: [1900, 700] })
      expect(faults(from), `${ms} ms`).toEqual([])
    }
    // The ball falls silent while the backend stands still
    after(1500, 0, { age: 1530, place: 1540 })
    after(1000, 0, { age: 2530, place: 2540 })
    expect(faults(rig.now)).toEqual(['samples -2.5-'])
  })

  it('are found on a computer that is so slow that every status is late', () => {
    const from = running()
    for (let i = 1; i < 4; i++) after(1400, 0, { age: 1400 * i, place: 1400 * i })
    expect(faults(from)).toEqual(['samples 0-'])
    rig.begin()
    for (let i = 1; i < 6; i++) after(1400, 28, { place: 1400 * i })
    expect(rig.session.alarms(rig.now).map(({ id }) => id)).toEqual(['window'])
  })

  it('are missed first samples, and none before they are due', () => {
    rig.begin({ samples: { count: 0, perSecond: 0, ageMs: null }, window: { ageMs: null } })
    const never = { samples: { count: 0, perSecond: 0, ageMs: null }, window: { ageMs: null }, dataBytes: 0 }
    rig.pass(2, never)
    expect(faults(START)).toEqual([])
    rig.pass(2, never)
    expect(faults(START)).toEqual(['samples 0-'])
  })

  it('of the stimulus: it answers no sample. Without samples it has nothing to answer', () => {
    rig.begin()
    rig.pass(10)
    const from = rig.now
    for (let s = 1; s < 4; s++) rig.pass(1, { window: { ageMs: 1000 * s } })
    expect(faults(from)).toEqual(['window 0-'])
    rig.pass(1)
    expect(faults(from)).toEqual(['window 0-4'])
    // It is over with the first position after it
    const again = running()
    for (let i = 1; i < 4; i++) after(1000, 20, { place: 1000 * i })
    after(1000, 20, { gap: [4000, 700] })
    for (let i = 1; i < 4; i++) after(1000, 20, { place: 1000 * i })
    after(1000, 20) // which is not here yet
    expect(faults(again)).toEqual(['window 0-3.3', 'window 4-8'])
  })

  it('of the stimulus are none of the ball, nor of a window that somebody has closed', () => {
    rig.begin()
    rig.pass(10)
    const from = rig.now
    rig.pass(3, { window: { ageMs: 3000 } })
    rig.pass(1)
    expect(faults(from)).toEqual(['window -2-4'])
    rig.gap(3)
    // The first samples after a gap are here, and their answers are on the way
    rig.pass(1, { window: { ageMs: 4400 } })
    expect(faults(from)).toEqual(['window -2-4', 'samples 4-7.2'])
    // Whoever has closed the window has not frozen it
    rig.pass(5, { window: { connected: false, ageMs: 5000 } })
    expect(faults(from)).toHaveLength(2)
    // A reward can hold its answers up for a second, and no longer
    const missed = (ageMs: number) => { rig.begin(); rig.pass(2); rig.pass(1, { window: { ageMs } }); return faults(rig.now - ageMs) }
    expect([missed(1400), missed(1600)]).toEqual([[], ['window 0-']])
  })

  it('of the stimulus are not known for an experiment that does not ask where the animal is', () => {
    rig.begin({ trials: null, window: { ageMs: null } })
    rig.pass(10, { window: { ageMs: null } })
    expect(faults(START)).toEqual([])
    rig.begin({ window: { ageMs: null } })
    const from = rig.now - 2500
    rig.pass(2, { window: { ageMs: null } })
    expect(faults(from)).toEqual([]) // it loads its maze
    rig.pass(2, { window: { ageMs: null } })
    expect(faults(from)).toEqual(['window 0-'])
  })

  it('are found soon by a window that is opened in the middle of them', () => {
    for (const [id, change] of [['samples', { samples: { ageMs: 60_000 }, window: { ageMs: 60_000 } }], ['window', { window: { ageMs: 60_000 } }]] as const) {
      rig = windowRig()
      rig.begin()
      rig.pass(60, change)
      const { store, now } = rig, from = now - 60_000
      rig = windowRig()
      Object.assign(rig, { now, store })
      rig.look()
      rig.pass(1, { samples: { ageMs: id === 'samples' ? 61_000 : 30 }, window: { ageMs: 61_000 } })
      expect(faults(from), id).toEqual([`${id} 0-`])
    }
    // The ball has just come back. Whether it was silent this window does not know, so it does not blame the stimulus
    const { store, now } = rig, { status } = store
    rig = windowRig()
    Object.assign(rig, { now, store: { ...store, status: { ...status!, samples: { ...status!.samples, ageMs: 10 }, window: { ...status!.window, ageMs: 4000 } } } })
    expect(faults(0)).toEqual([])
  })

  it('of the stimulus: it is black without its picture. When it has gone an event tells, and that it is back a status', () => {
    rig.begin()
    const from = rig.now, lose = () => rig.happens('warning', { text: 'It is black', code: 'PICTURE_LOST' }), black = { window: { picture: 'lost' as const } }, well = { window: { picture: 'shown' as const } }
    rig.now += 300
    lose()
    rig.pass(2, black)
    expect(faults(from)).toEqual(['picture 0.3-'])
    rig.pass(1, well)
    rig.pass(5)
    expect(faults(from)).toEqual(['picture 0.3-3.3'])
    // One of which no event has come has begun with its status, and not with the event of the one before
    rig.pass(2, black)
    rig.pass(1, well)
    expect(faults(from)).toEqual(['picture 0.3-3.3', 'picture 9.3-11.3'])
    // A window that is opened later gets the events after its first status
    lose()
    const { events } = rig.store
    rig.now += 60_000
    const late = windowRig()
    Object.assign(late, { now: rig.now, store: { ...rig.store, events: [], status: { ...rig.store.status!, window: { ...rig.store.status!.window, picture: 'lost' } }, heardAt: rig.now } })
    late.look()
    late.store = { ...late.store, events }
    late.pass(1)
    expect(late.session.alarms(late.now).filter(({ id }) => id === 'picture').map(({ t, lastsMs }) => [t - from, lastsMs])).toEqual([[11_300, 61_000]])
  })

  it('of the data file: 20 s without growing, not counting what the ball or the stimulus were silent', () => {
    rig.begin()
    // It grows in pieces, one in 9 s
    for (let piece = 0; piece < 12; piece++) {
      rig.pass(8, { dataBytes: rig.store.status!.dataBytes })
      rig.pass(1)
    }
    expect(faults(0)).toEqual([])
    const from = rig.now, stuck = { dataBytes: rig.store.status!.dataBytes }
    rig.pass(20, stuck)
    expect(faults(from)).toEqual([])
    expect(rig.session.grewAt).toBe(from)
    rig.pass(1, stuck)
    expect(faults(from)).toEqual(['data 0-'])
    rig.pass(1, { dataBytes: 1e6 })
    expect(faults(from)).toEqual(['data 0-22'])

    rig.begin()
    rig.pass(1)
    rig.pass(30, { samples: { ageMs: 30_000 }, dataBytes: rig.store.status!.dataBytes })
    rig.pass(5, { dataBytes: rig.store.status!.dataBytes })
    expect(rig.session.alarms(rig.now).map(({ id }) => id)).toEqual(['samples'])
    rig.begin()
    rig.pass(1)
    const still = { dataBytes: rig.store.status!.dataBytes }
    rig.pass(30, { window: { ageMs: 30_000 }, ...still })
    expect(rig.session.alarms(rig.now).map(({ id }) => id)).toEqual(['window'])
    // Nor does that time say how long the file may take afterwards
    rig.pass(22, still)
    expect(rig.session.alarms(rig.now).map(({ id }) => id)).toEqual(['window', 'data'])
  })

  it('of the data file: a disk that has gone does not tell its size, and an experiment without a file has none', () => {
    rig.begin()
    rig.pass(22, { dataBytes: undefined })
    expect(rig.session.alarms(rig.now).map(({ id }) => id)).toEqual(['data'])
    rig.begin({ dataFile: undefined, dataBytes: undefined })
    rig.pass(30, { dataBytes: undefined })
    expect([rig.session.alarms(rig.now), rig.session.grewAt]).toEqual([[], null])
    // One that asks for no positions writes when it likes
    rig.begin({ trials: null, window: { ageMs: null } })
    rig.pass(60, { dataBytes: 0, window: { ageMs: null } })
    expect(rig.session.alarms(rig.now)).toEqual([])
  })

  it('of the data file are none of a stimulus with few frames: it answers fewer samples, and the pieces of the file take longer', () => {
    // Five frames a second: some position is just there, and some is 200 ms old
    const slowly = (seconds: number, change: object = {}) => { for (let s = 0; s < seconds; s++) rig.pass(1, { window: { ageMs: 20 + 50 * (s % 5) }, ...change }) }
    rig.begin()
    const from = rig.now, stuck = { dataBytes: rig.store.status!.dataBytes }
    slowly(50, stuck)
    expect(faults(from)).toEqual([])
    slowly(15, stuck)
    expect(faults(from)).toEqual(['data 0-'])
    // With all its frames again, 20 s are enough
    rig.pass(1)
    const again = rig.now
    rig.pass(21, { dataBytes: rig.store.status!.dataBytes })
    expect(faults(again).at(-1)).toBe('data 0-')
  })

  it('of a dead backend come though no message does, and end when it is back', () => {
    rig.begin()
    rig.pass(3)
    const from = rig.now
    rig.silence(2)
    expect(rig.session.state).toBe('running')
    rig.silence(1)
    expect([rig.session.state, ...faults(from)]).toEqual(['lost', 'news 0-'])
    rig.silence(600)
    expect(rig.session.alarms(rig.now)[0]!.lastsMs).toBe(603_000)
    rig.pass(1)
    expect([rig.session.state, ...faults(from)]).toEqual(['running', 'news 0-604'])
  })

  /** What the store makes of a position: how fast the animal was, or that nobody knows it after a gap */
  const measure = (speed: number | null, t = rig.now) => { rig.store = { ...rig.store, track: { ...rig.store.track, speed: [...rig.store.track.speed, { t, speed }] } } }

  it('of a PC that slept, or stood still, say afterwards how long nothing was heard', () => {
    for (const ms of [8000, 3_600_000]) {
      rig.begin()
      rig.pass(3)
      const from = rig.now
      rig.now += ms
      rig.store = { ...rig.store, state: 'lost' }
      expect(rig.session.state).toBe('running')
      rig.now += 5
      rig.say({ samples: { ageMs: ms }, window: { ageMs: ms } }) // before anything has been read
      expect(faults(from)).toEqual([])
      rig.now += 100
      measure(null) // what was before the gap is of no minute any more
      rig.pass(5)
      expect([rig.session.state, ...faults(from)], `${ms} ms`).toEqual(['running', `news 0-${ms / 1000}`])
    }
    // Of a backend that stood still by itself this is known already
    rig.begin()
    rig.pass(3)
    const from = rig.now
    rig.silence(10)
    rig.pass(1)
    measure(null)
    rig.pass(5)
    expect(faults(from)).toEqual(['news 0-11'])
  })

  it('are none of a page that hung, or of a clock that was set', () => {
    rig.begin()
    rig.pass(3)
    // The store's timer comes first, and then the messages that lay there
    const hang = (jump: number) => {
      rig.now += jump
      rig.store = { ...rig.store, state: 'lost' }
      rig.look()
      rig.now += 400
      rig.look()
      measure(12)
      rig.pass(3)
    }
    for (const jump of [-3_600_000, 3_600_000, 4000]) {
      hang(jump)
      expect([rig.session.state, ...faults(0)], `${jump} ms`).toEqual(['running'])
    }
    // The store tells of the status first, and then that the session is no longer lost
    rig.store = { ...rig.store, state: 'lost' }
    rig.look()
    rig.now += 900
    rig.store = { ...rig.store, status: { ...rig.store.status! }, heardAt: rig.now }
    rig.look()
    rig.pass(1)
    expect(faults(0)).toEqual([])
    // Nor does a gap of the ball make one of it, a while later or before
    rig.gap(3)
    rig.pass(3)
    hang(4000)
    expect(faults(0).map(told => told.split(' ')[0])).toEqual(['samples'])
    // But a backend that is gone after a clock was set back is found all the same
    rig.now -= 3_600_000
    rig.store = { ...rig.store, state: 'lost' }
    rig.look()
    rig.now += 1000
    expect(rig.session.state).toBe('lost')
  })

  it('are none while the session is being closed, and after it', () => {
    rig.begin()
    rig.pass(5)
    rig.pass(5, { steps: [], samples: { ageMs: 4000 }, window: { ageMs: 4000 } })
    rig.say({ state: 'ended', endedAt: rig.now })
    rig.pass(5, { samples: { ageMs: 9000 }, window: { connected: false, ageMs: 9000 } })
    expect(faults(0)).toEqual([])
  })

  it('that go on at the end last until the end', () => {
    rig.begin()
    rig.pass(5)
    const from = rig.now
    for (let s = 1; s < 4; s++) rig.pass(1, { samples: { ageMs: 1000 * s } })
    rig.say({ state: 'ended', endedAt: rig.now })
    rig.now += 60_000
    expect(rig.session.alarms(rig.now)).toEqual([{ id: 'samples', t: from, text: 'No samples', lastsMs: 3000, over: false }])
  })

  it('of a covered stimulus go on as long as it is covered, also into the next session', () => {
    rig.begin()
    rig.watch.cover(true, rig.now)
    const from = rig.now
    rig.pass(12)
    expect([rig.look().covers, rig.look().coversSince, ...faults(from)]).toEqual([true, from, 'covered 0-'])
    rig.watch.cover(true, rig.now) // told once more
    expect([rig.look().coversSince, ...faults(from)]).toEqual([from, 'covered 0-'])
    rig.watch.cover(false, rig.now)
    expect([rig.look().covers, ...faults(from)]).toEqual([false, 'covered 0-12'])
    rig.watch.cover(true, rig.now)
    rig.now += 5000
    rig.begin()
    expect(rig.session.alarms(rig.now)[0]!.t).toBe(rig.session.status.startedAt)
  })

  it('of a covered stimulus are others than those of a minimised one, however quickly one follows the other', () => {
    rig.begin()
    const from = rig.now
    for (const how of ['covered', 'minimised', 'covered', 'minimised'] as const) {
      rig.watch.cover(true, rig.now, how)
      rig.pass(2)
    }
    expect(rig.look().covers).toBe(true)
    rig.watch.cover(false, rig.now, null)
    rig.pass(2)
    expect(faults(from)).toEqual(['covered 0-2', 'minimised 2-4', 'covered 4-6', 'minimised 6-8'])
    expect(rig.session.alarms(rig.now).map(({ text }) => text).slice(0, 2)).toEqual(['Stimulus covered', 'Stimulus minimised'])
  })
})

it('faults stand in the order in which they began, also one that is found out later', () => {
  rig.begin()
  rig.pass(3)
  const from = rig.now, stuck = { dataBytes: rig.store.status!.dataBytes }
  rig.pass(5, stuck)
  rig.watch.cover(true, rig.now)
  rig.pass(20, stuck)
  expect(faults(from)).toEqual(['data 0-', 'covered 5-'])
})

describe('the rate of the stimulus', () => {
  const GAIN = 'Frames run at 56.5 Hz, not 60 Hz: VR gain is 0.942x'
  it('is wrong when its clock warns, or when a second count says so as well', () => {
    rig.begin()
    rig.pass(6, { window: { fps: 58 } })
    rig.pass(6, { window: { fps: 60 } })
    expect(rig.session.slow).toBeNull()
    const from = rig.now + 1000
    rig.pass(13, { window: { fps: 58 } })
    expect(rig.session.slow).toBeNull()
    rig.pass(1, { window: { fps: 58 } })
    expect(rig.session.slow).toEqual({ at: from, lastsMs: 13_000, fps: 58, isOn: true, spans: [{ from, to: null, fps: 58 }] })
    rig.pass(1, { window: { fps: 59.4 } }) // 1 % off is right
    expect(rig.session.slow).toMatchObject({ isOn: false, lastsMs: 14_000 })
    rig.pass(1, { window: { fps: 56.5, warnings: [GAIN] } })
    expect(rig.session.slow).toMatchObject({ at: from, isOn: true, fps: 58 })
    // The rate is what it was on average, and what has spoilt the data is a time by itself
    for (const fps of [28, 32]) rig.pass(2, { window: { fps, warnings: [GAIN] } })
    rig.pass(5, { window: { fps: 57, warnings: [GAIN] } })
    const { spans, ...slow } = rig.session.slow!, seconds = (at: number | null) => at === null ? null : (at - from) / 1000
    expect(slow).toEqual({ at: from, lastsMs: 23_000, fps: 52.9, isOn: true })
    expect(spans.map(one => [seconds(one.from), seconds(one.to), one.fps])).toEqual([[0, 14, 58], [15, 15, 56.5], [15, 19, 30], [19, null, 57]])
    // It lasts to the end, and no longer
    rig.say({ state: 'ended', endedAt: rig.now })
    rig.now += 60_000
    expect(rig.session.slow!.lastsMs).toBe(23_000)
  })

  it('has late frames, of which this window tells only those that it has seen', () => {
    rig.begin({ window: { lateFrames: 12 } })
    rig.pass(5, { window: { fps: 60, lateFrames: 12 } })
    expect(rig.session.lateAt).toBeNull()
    rig.pass(1, { window: { fps: 59.8, lateFrames: 13 } })
    const { now } = rig
    rig.pass(9, { window: { fps: 60, lateFrames: 13 } })
    expect(rig.session.lateAt).toBe(now)
  })
})

describe('what the operator did', () => {
  it('has one entry for each step, numbered marks, and pauses with what happened in them', () => {
    rig.begin()
    rig.pass(10)
    rig.does('reward')
    rig.does('teleport', { to: 'start' })
    rig.does('note', { text: 'Grooms' })
    rig.does('freeze', { on: true })
    const from = rig.now
    rig.pass(5)
    rig.does('display', { blank: true })
    rig.pass(5)
    expect(rig.session.pauses).toEqual([{ from, to: null, blacked: true }])
    rig.does('freeze', { on: false })
    const marks = [rig.does('mark'), rig.does('mark')]
    rig.does('freeze', { on: true })
    expect(rig.session.handed.map(({ kind, action }) => action ?? kind)).toEqual(['reward', 'teleport', 'note', 'freeze', 'display', 'freeze', 'mark', 'mark', 'freeze'])
    expect(marks.map(rig.session.markOf)).toEqual([1, 2])
    expect(rig.session.signsOf(1)).toEqual(['drop', 'arrow-counter-clockwise', 'note', 'bookmark-simple', 'bookmark-simple'])
    // What is done in a pause is no black, nor is the picture that is shown again
    rig.does('reward')
    rig.does('display', { blank: false })
    rig.pass(3)
    rig.say({ state: 'ended', endedAt: rig.now })
    expect(rig.session.pauses).toEqual([{ from, to: from + 10_000, blacked: true }, { from: from + 10_000, to: rig.now, blacked: false }])
  })

  it('is one pause, however often it is asked for; and what comes without one makes none', () => {
    rig.begin()
    rig.does('display', { blank: true }) // by another program
    rig.does('freeze', { on: false })
    expect(rig.session.pauses).toEqual([])
    rig.now += 1000
    const from = rig.now
    rig.does('freeze', { on: true })
    rig.now += 1000
    rig.does('freeze', { on: true })
    rig.now += 1000
    rig.does('freeze', { on: false })
    expect(rig.session.pauses).toEqual([{ from, to: from + 2000, blacked: false }])
  })

  it('has signs for the trial in which it was, and a trial in which nobody did anything has none', () => {
    rig.begin()
    rig.endTrial(10)
    rig.does('mark')
    rig.endTrial(10)
    expect([1, 2, 3].map(number => rig.session.signsOf(number))).toEqual([[], ['bookmark-simple'], []])
  })

  it('stays when the store has forgotten its first events', () => {
    rig.begin()
    const mark = rig.does('mark')
    rig.store = { ...rig.store, events: rig.store.events.slice(0, 1) }
    rig.does('mark')
    rig.store = { ...rig.store, events: rig.store.events.slice(0, 1) }
    rig.does('note', { text: 'Runs' })
    expect([rig.session.knowsAll, rig.session.handed.length, rig.session.markOf(mark)]).toEqual([true, 3, 1])
  })

  it('is not known in full if the window was opened too late for the first events', () => {
    rig.begin()
    const mark = rig.does('mark')
    const { store } = rig
    rig = windowRig()
    rig.now += 60_000
    rig.store = { ...store, events: store.events.slice(0, 1) }
    expect([rig.session.knowsAll, rig.session.markOf(mark), rig.session.handed.length]).toEqual([false, null, 1])
    rig = windowRig()
    rig.store = store
    expect([rig.session.knowsAll, rig.session.markOf(mark)]).toEqual([true, 1])
  })

  it('changes the settings from a trial on, and a change can be taken back before', () => {
    const inTrial = (number: number) => rig.session.settingsIn(number).map(({ value }) => value)
    rig.begin()
    rig.does('set', { name: 'TRIAL_END_Y', value: 50 }, { fromTrial: 2 })
    rig.does('set', { name: 'WATER_DURATION_MS', value: 30 }, { fromTrial: 2 })
    rig.does('set', { name: 'WATER_DURATION_MS', value: 70 }, { fromTrial: 2 })
    rig.does('set', { name: 'TRIAL_END_Y', value: 60 }, { fromTrial: 5 })
    expect([1, 2, 4, 5].map(inTrial)).toEqual([[70, 70], [70, 50], [70, 50], [70, 60]])
    // While it loads the experiment the backend does not know them, and the experiment can change them as it begins
    const { settings } = rig.session.status, at = (value: number) => settings.map(one => ({ ...one, value }))
    rig.begin({ settings: [] }, false)
    rig.say({ settings })
    expect(inTrial(1)).toEqual([70, 70])
    rig.say({ state: 'running', settings: at(40) })
    rig.say({ settings: at(30) })
    expect(inTrial(1)).toEqual([40, 40])
  })
})

describe('the way of the animal', () => {
  const row = (s: number, z: number, trial: number): PositionRow => [rig.now + 1000 * s, 0, z, 2, 0, trial]
  it('is added up from the start on, without what puts it back', () => {
    rig.begin()
    expect(rig.session.distance).toBe(0)
    for (let i = 1; i <= 4; i++) rig.endTrial(10, { path: [row(0, 0, i), row(4, -40, i), row(4.05, 0, i), row(6, -7, i)] }) // put back by hand from 40 cm
    expect(rig.session.distance).toBe(4 * 47)
    rig.store = { ...rig.store, trial: { ...rig.store.trial!, path: [row(0, 0, 5), row(1, -5, 5)] } }
    expect(rig.session.distance).toBe(4 * 47 + 5)
    // The store drops the first trials of a long session, and thins the paths of those that are over
    rig.store = { ...rig.store, trials: rig.store.trials.slice(2) }
    expect(rig.session.distance).toBe(4 * 47 + 5)
  })

  it('does not shrink when the store thins the path of a trial', () => {
    rig.begin()
    const path = [row(0, 0, 1), row(1, -10, 1), row(2, -4, 1), row(3, -30, 1)], runs = (path: PositionRow[]) => { rig.store = { ...rig.store, trial: { ...rig.store.trial!, path } }; return rig.session.distance }
    expect([runs(path.slice(0, 3)), runs(path)]).toEqual([16, 42])
    expect(runs([path[0]!, path[3]!])).toBe(42) // it got very long
    expect(runs([path[0]!, path[3]!, row(4, -35, 1)])).toBe(47)
    rig.endTrial(10, { path: [row(5, -40, 1)] })
    expect(rig.session.distance).toBe(52)
    const thin = (trials: number[]) => { rig.store = { ...rig.store, trials: rig.store.trials.map(one => trials.includes(one.number) ? { ...one, path: [row(0, 0, one.number), row(5, -20, one.number)] } : one) }; return rig.session.distance }
    expect(thin([1])).toBe(52)
    for (let i = 2; i <= 4; i++) {
      rig.endTrial(10, { path: [row(0, 0, i), row(4, -30, i)] })
      thin([i])
    }
    expect(rig.session.distance).toBe(52 + 90)
  })

  it('goes to all sides, and has the last positions of a trial, which come after its end', () => {
    rig.begin()
    const at = (s: number, x: number, z: number): PositionRow => [rig.now + 1000 * s, x, z, 2, 0, 1]
    rig.endTrial(10, { path: [at(0, 3, 0), at(1, 3, -4), at(2, 6, -8)] })
    expect(rig.session.distance).toBe(9)
    const [trial] = rig.store.trials
    rig.store = { ...rig.store, trials: [{ ...trial!, path: [...trial!.path, at(3, 6, -14)] }] }
    expect(rig.session.distance).toBe(15)
  })

  it('is not known to a window that was opened in the middle', () => {
    /** A window that is opened now */
    const opened = () => { const { store, now } = rig; rig = windowRig(); return Object.assign(rig, { store, now }).session.distance }
    rig.begin()
    expect(opened()).toBe(0)
    rig.endTrial(5)
    expect(opened()).toBeNull()
    rig.begin()
    rig.pass(20) // still in the first trial, whose way has begun without it
    expect(opened()).toBeNull()
  })
})

it('a window that knows of no session can be told all the same what happens to its stimulus and the water', () => {
  rig.watch.cover(false, START)
  rig.watch.leave(START)
  rig.watch.water('shut', START)
  expect(rig.look()).toMatchObject({ session: null, covers: false, waterShutAt: START, valveOpen: false })
})

describe('a valve that may be open', () => {
  const open = () => rig.look().valveOpen, says = () => rig.session.status.valve.mayBeOpen === true
  const WORDS = 'The valve could not be closed: it may still be open!'
  it('is told by the status as long as it holds', () => {
    rig.begin()
    rig.pass(1, { valve: { available: true, mayBeOpen: true } })
    expect([says(), open()]).toEqual([true, true])
    rig.pass(1, { valve: { available: true } })
    expect([says(), open()]).toEqual([false, false])
  })

  it('is told by a warning, until a pulse has ended', () => {
    rig.begin()
    rig.happens('warning', { text: WORDS })
    rig.pass(600)
    expect([says(), open()]).toEqual([true, true])
    rig.happens('reward', { n: 2, ms: 70, manual: false })
    expect([says(), open()]).toEqual([false, false])
    // Where warnings have a code the status tells when it is over
    rig.happens('warning', { text: WORDS, code: 'VALVE_MAY_BE_OPEN' })
    expect([says(), open()]).toEqual([false, false])
  })

  it('outlasts its session and a rehearsal, until somebody has shut off the water or a pulse has ended', () => {
    const end = () => rig.say({ state: 'ended', endedAt: rig.now })
    rig.begin()
    rig.happens('warning', { text: WORDS })
    end()
    expect(open()).toBe(true)
    rig.begin({ rehearsal: true })
    rig.happens('reward', { n: 1, ms: 70, manual: false })
    end()
    expect(open()).toBe(true)
    rig.begin()
    expect(open()).toBe(true)
    rig.happens('reward', { n: 1, ms: 70, manual: false })
    expect(open()).toBe(false)
  })

  it('is answered by a person: shut, and on again', () => {
    rig.begin()
    rig.happens('warning', { text: WORDS })
    rig.watch.water('shut', rig.now)
    expect([open(), rig.look().waterShutAt]).toEqual([false, rig.now])
    rig.pass(5)
    expect(open()).toBe(false)
    // That the water is on again does not say that the valve is closed
    rig.watch.water('on', rig.now)
    expect([open(), rig.look().waterShutAt]).toEqual([true, null])
    rig.say({ state: 'ended', endedAt: rig.now })
    rig.watch.water('shut', rig.now)
    rig.begin()
    expect(open()).toBe(false)
    rig.watch.water('on', rig.now)
    expect(open()).toBe(true)
    expect(rig.look().valveClosedAt).toBeNull()
    rig.happens('reward', { n: 1, ms: 70, manual: false })
    expect([open(), rig.look().valveClosedAt]).toEqual([false, rig.now])
  })

  it('has been closed after all when a pulse has ended or the status takes it back, also while the water is shut off', () => {
    rig.begin()
    rig.endTrial(5)
    expect(rig.look().valveClosedAt).toBeNull() // it closes after each pulse
    rig.pass(1, { valve: { available: true, mayBeOpen: true } })
    rig.watch.water('shut', rig.now)
    rig.pass(5)
    expect(rig.look().valveClosedAt).toBeNull()
    rig.pass(1, { valve: { available: true } })
    const { now } = rig
    rig.pass(5, { valve: { available: true } })
    expect(rig.look()).toMatchObject({ valveClosedAt: now, valveOpen: false, waterShutAt: now - 6000 })
    rig.pass(1, { valve: { available: true, mayBeOpen: true } })
    expect(rig.look().valveClosedAt).toBeNull()
  })
})

describe('the water that somebody has shut off by hand', () => {
  const water = (what: 'shut' | 'on') => { rig.now += 100; rig.watch.water(what, rig.now) }

  it('comes in no trial that ends until it is on again, whatever the backend has counted', () => {
    rig.begin()
    const from = rig.now
    rig.endTrial(5)
    water('shut')
    rig.endTrial(5)
    rig.endTrial(5)
    water('on')
    rig.endTrial(5)
    water('shut')
    rig.endTrial(5)
    expect(rig.session.trials.map(({ rewarded }) => rewarded)).toEqual([true, false, false, true, false])
    expect(rig.session.dry.map(({ from: at, to }) => [at - from, to && to - from])).toEqual([[5100, 15_200], [20_300, null]])
  })

  it('leaves each trial the same object, and the list as long as no other one comes: whatever is drawn of them hangs on that', () => {
    rig.begin()
    rig.endTrial(5)
    expect(rig.session.trials).toBe(rig.store.trials)
    water('shut')
    rig.endTrial(5)
    const { trials } = rig.session
    rig.pass(3)
    expect(rig.session.trials).toBe(trials)
    rig.endTrial(5)
    expect(rig.session.trials.map((trial, i) => trial === trials[i])).toEqual([true, true, false])
  })

  it('is so in the next session, too, but not in one that is over, nor in a rehearsal, where none comes anyway', () => {
    rig.begin()
    rig.endTrial(5)
    rig.say({ state: 'ended', endedAt: rig.now })
    water('shut')
    expect([rig.session.dry, rig.session.trials[0]!.rewarded]).toEqual([[], true])
    rig.begin({ rehearsal: true })
    rig.endTrial(5)
    expect([rig.session.dry, rig.session.trials[0]!.rewarded]).toEqual([[], true])
    rig.begin()
    rig.endTrial(5)
    expect(rig.session.trials[0]!.rewarded).toBe(false)
    water('on')
    rig.begin()
    expect(rig.session.dry).toEqual([])
  })
})

describe('with the store of the program', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('a session is watched from its start to a backend that dies in the middle of it', async () => {
    const { backend } = sessionBackend(), store = useSessionStore(), watch = createWatch()
    const typed: SessionStore = store // the store has all that see() reads
    const see = () => watch.see(typed, Date.now()).session!
    store.connect()
    await vi.advanceTimersByTimeAsync(0)
    expect(watch.see(typed, Date.now()).session).toBeNull()
    const healthy = { samples: { count: 40, perSecond: 20, ageMs: 20 }, window: { connected: true, ageMs: 30, picture: 'shown' as const, lateFrames: 0, warnings: [] } }
    backend.begin(healthy)
    expect(see()).toMatchObject({ state: 'running', knowsAll: true, trial: { number: 1 } })
    for (let s = 0; s < 3; s++) {
      await backend.goOn(1)
      see()
    }
    backend.say({ samples: { count: 100, perSecond: 0, ageMs: 2400 } })
    expect(see().alarms(Date.now())).toMatchObject([{ id: 'samples', over: false }])
    backend.say(healthy)
    see()
    const heardAt = Date.now()
    backend.breakOff({ stop: true })
    for (let s = 0; s < 4; s++) {
      await vi.advanceTimersByTimeAsync(1000)
      see()
    }
    expect(see()).toMatchObject({ state: 'lost', heardAt })
    expect(see().alarms(Date.now())).toMatchObject([{ id: 'samples', over: true }, { id: 'news', t: heardAt, lastsMs: 4000, over: false }])
    backend.startAgain()
    await vi.advanceTimersByTimeAsync(1100)
    expect(see()).toMatchObject({ state: 'ended', endedBy: 'unknown', endedAt: heardAt })
  })
})

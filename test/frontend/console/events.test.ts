// What happened in a session, as the lines of a list (src/console/events.ts): each step once, the alarms of this window
// among the events of the backend, and the trials in short.
import { beforeEach, describe, expect, it } from 'vitest'
import { inShort, linesOf } from '../../../src/console/events.ts'
import type { EventLine } from '../../../src/console/events.ts'
import { windowRig } from './windowRig.ts'
import type { WindowRig } from './windowRig.ts'

let rig: WindowRig
beforeEach(() => {
  rig = windowRig()
  rig.begin()
})
/** 'Water by hand | 70 ms', with '*' for what a person did and its tone */
const words = (lines: EventLine[]) => lines.map(({ text, more, byHand, tone }) => `${byHand ? '*' : ''}${text}${more && ` | ${more}`}${tone && ` (${tone})`}`)
const all = () => words(linesOf(rig.session, rig.now)), short = () => words(inShort(linesOf(rig.session, rig.now)))

describe('the lines', () => {
  it('tell each step once, though water and the way back have two events', () => {
    rig.pass(5)
    rig.does('reward')
    rig.does('teleport', { to: 'start' })
    rig.does('note', { text: 'Grooms' })
    rig.does('mark')
    rig.does('run', { name: 'start_probes' })
    rig.does('run', { name: 'gone' })
    rig.does('freeze', { on: true })
    rig.does('display', { blank: true })
    rig.pass(48)
    rig.does('freeze', { on: false })
    expect(all()).toEqual(['*Paused | 48 s, black', '*gone', '*Five dry trials', '*Mark 1', '*Grooms', '*Back to start, trial 1 goes on', '*Water by hand | 70 ms', 'Session began'])
  })

  it('tell a pause once, though it was asked for twice, and that it was black only if it was', () => {
    rig.does('freeze', { on: true })
    rig.pass(3)
    rig.does('freeze', { on: true })
    rig.pass(4)
    expect(all()).toEqual(['*Paused | 7 s', 'Session began'])
  })

  it('name the step of which nobody knows whether it was done, and the start that failed', () => {
    const steps = { reward: 'Water by hand', teleport: 'Back to start', freeze: 'Pause', display: 'Black', note: 'A note', mark: 'A mark', run: 'An action', set: 'A setting', endSession: 'The end' }
    for (const [action, text] of Object.entries(steps)) {
      rig.now += 1000
      rig.sends(action, 'unknown')
      expect(all()[0]).toBe(`${text} | no answer (warned)`)
    }
    rig.begin({}, false)
    rig.happens('failed', { error: 'no port' })
    expect(all()[0]).toBe('It did not start (bad)')
  })

  it('are there at once also where the animal falls again and again: the page asks for them with each event', () => {
    const events = Array.from({ length: 20_000 }, (_, n) => ({ t: rig.now - n * 1000, kind: n % 2 ? 'fall' : 'reset', trial: 1 }))
    rig.store = { ...rig.store, events }
    const { session } = rig, from = performance.now(), lines = linesOf(session, rig.now)
    expect(performance.now() - from).toBeLessThan(250) // ms
    expect([lines.length, new Set(words(lines))]).toEqual([10_000, new Set(['Fell off in trial 1 | 1 s'])])
  })

  it('say of a setting that it was set, and from when on, or that it is as it was', () => {
    rig.does('set', { name: 'WATER_DURATION_MS', value: 50 }, { fromTrial: 2 })
    rig.does('set', { name: 'WATER_DURATION_MS', value: 70 }, { fromTrial: 2 })
    rig.does('set', { name: 'TRIAL_END_Y', value: 50 }, { fromTrial: 2 })
    rig.endTrial(5)
    rig.does('set', { name: 'TRIAL_END_Y', value: 70 }, { fromTrial: 3 })
    rig.does('set', { name: 'TRIAL_END_Y', value: 50 }, { fromTrial: 3 })
    rig.does('set', { name: 'OTHER', value: 1 }, {})
    expect(all().filter(line => line.includes('Set:'))).toEqual([
      '*Set: OTHER 1', '*Set: Trial ends at 50 cm | as it was', '*Set: Trial ends at 70 cm | from trial 3', '*Set: Trial ends at 50 cm | from trial 2',
      '*Set: Reward 70 ms | as it was', '*Set: Reward 50 ms | from trial 2'
    ])
  })

  it('tell the trials, falls, warnings, and the end', () => {
    rig.endTrial(12.8)
    rig.endTrial(9, { rewarded: false })
    rig.happens('fall')
    rig.pass(6)
    rig.happens('reset', { cause: 'fall' })
    expect(all()[0]).toBe('Fell off in trial 3 | 6 s')
    rig.happens('fall')
    rig.happens('warning', { text: 'Bottle low' })
    rig.happens('warning', { text: 'Frames run at 56.5 Hz, not 60 Hz: VR gain is 0.942x' })
    rig.happens('warning', { text: 'The valve could not be closed: it may still be open!' })
    expect(all()).toEqual([
      'The valve may be open (bad)', 'Stimulus at 56.5 frames/s: the maze moves 6 % too slowly (warned)', 'Bottle low (warned)', 'Fell off in trial 3', 'Fell off in trial 3 | 6 s',
      'Trial 2 | 9.0 s', 'Trial 1 | 13.0 s (good)', 'Session began'
    ])
    rig.happens('end', { summary: {} })
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'window' })
    expect(all()[0]).toBe('Ended: the stimulus window was closed (bad)')
    rig.say({ endedBy: undefined }) // the stimulus is still there
    expect(all()[0]).toBe('Ended: the backend stopped (bad)')
    rig.say({ endedBy: 'operator' })
    expect(all()[0]).toBe('Session ended')
  })

  it('tell of no water in a trial that ended while somebody had shut it off by hand', () => {
    rig.endTrial(9)
    rig.now += 100
    rig.watch.water('shut', rig.now)
    rig.endTrial(10)
    rig.endTrial(12)
    expect(all()).toEqual(['Trial 3 | 12.0 s', 'Trial 2 | 10.1 s', 'Trial 1 | 9.0 s (good)', 'Session began'])
    expect(short()[0]).toBe('Trials 1 to 3 | 1 rewarded (good)')
  })

  it('do not repeat at each trial that there is no valve', () => {
    rig.happens('warning', { text: 'DAQ not available: No module named \'nidaqmx\'' })
    for (let i = 0; i < 3; i++) {
      rig.happens('warning', { text: 'DAQ not available for water delivery' })
      rig.happens('warning', { text: 'Water delivery failed' })
      rig.endTrial(12, { rewarded: false })
    }
    expect(short()).toEqual(['Trials 1 to 3 | no water', 'No valve. The Python package nidaqmx is not installed on this PC. (warned)', 'Session began'])
  })

  it('of a rehearsal say so, and that water was counted', () => {
    rig.begin({ rehearsal: true })
    rig.does('reward')
    expect(all()).toEqual(['*Water by hand, counted | 70 ms', 'Rehearsal began'])
    rig.happens('end')
    rig.say({ state: 'ended', endedBy: 'operator', endedAt: rig.now })
    expect(all()[0]).toBe('Rehearsal ended')
  })

  it('have the alarms of this window in between, with a length that grows, and steps that nobody answered', () => {
    rig.pass(20)
    rig.gap(3)
    rig.pass(5)
    rig.does('note', { text: 'Runs' })
    rig.sends('reward', 'unknown')
    rig.sends('note', 'done')
    rig.pass(2)
    rig.watch.cover(true, rig.now)
    rig.pass(4)
    expect(all()).toEqual(['Stimulus covered | 4 s (warned)', 'Water by hand | no answer (warned)', '*Runs', 'No samples | 3 s (bad)', 'Session began'])
    rig.pass(3)
    expect(all()[0]).toBe('Stimulus covered | 7 s (warned)')
  })

  it('have a stimulus that was black once, with its length; one that is over when the window comes has none', () => {
    const lose = () => rig.happens('warning', { text: 'The stimulus has lost its picture: it is black', code: 'PICTURE_LOST' })
    lose()
    rig.pass(4, { window: { picture: 'lost' } })
    expect(all()[0]).toBe('Stimulus black | 4 s (bad)')
    rig.pass(9, { window: { picture: 'shown' } })
    expect(all()).toEqual(['Stimulus black | 5 s (bad)', 'Session began'])
    lose()
    rig.pass(1)
    expect(all()[0]).toBe('Stimulus black (bad)')
  })

  it('stand in the order in which they came, also after the clock was set back', () => {
    rig.pass(30)
    rig.does('note', { text: 'first' })
    rig.now -= 3_600_000
    rig.does('note', { text: 'second' })
    expect(all()).toEqual(['*second', '*first', 'Session began'])
    rig.happens('trial_end', { durationS: -3569, rewarded: true })
    expect(all()[0]).toBe('Trial 1 | 0.0 s (good)')
  })

  it('leave the numbers of marks out if nobody knows them, and stand it if a session tells little', () => {
    const { store } = rig
    rig = windowRig()
    rig.store = { ...store, events: [] }
    rig.does('mark')
    rig.does('set', { name: 'TRIAL_END_Y', value: 70 }, { fromTrial: 9 })
    expect(all()).toEqual(['*Set: Trial ends at 70 cm | from trial 9', '*Mark'])
  })
})

describe('the lines of a session of v1', () => {
  const OFFERS = { worlds: ['dusk', 'night'], hasTrials: true, outcomes: ['hit', 'miss'], blocks: [], values: [], buttons: [] }
  const end = (trial: number, more = {}) => rig.happens('trial_end', { durationS: 6.1, rewarded: true, outcome: 'hit', world: 'dusk', ...more }, trial)
  beforeEach(() => rig.begin({ isV1: true, trials: 0, offers: OFFERS }))

  it('say how much water came by hand as far as somebody knows it', () => {
    for (const more of [{ ms: 40, ul: 5.6 }, { ms: 40, isAsked: true }, { ms: 22.4, isCut: true }]) rig.happens('reward', { manual: true, ...more })
    expect(all()).toEqual(['*Water by hand | 22.4 ms, cut short', '*Water by hand | 40 ms asked for', '*Water by hand | 5.6\u202f\u00b5l', 'Session began'])
  })

  it('name the world of each trial, and a change within one only among all trials: a task does it again and again', () => {
    rig.happens('trial_start', { world: 'dusk', block: null }, 1)
    rig.happens('world_switch', { from: 'dusk', to: 'night' }, 1)
    end(1, { world: 'night' })
    rig.happens('world_switch', { from: 'night', to: 'dusk', isAtStart: true }, 2)
    rig.happens('world_switch', { from: 'dusk', to: 'night', byHand: true }, 2)
    end(2)
    expect(all()).toEqual(['Trial 2: hit | dusk, 6.1 s (good)', 'Trial 1: hit | night, 6.1 s (good)', 'World night', 'Session began'])
    expect(short()).toEqual(['Trials 1 to 2 | 6 s each (good)', 'Session began'])
    // Without trials nothing else tells of it
    rig.begin({ isV1: true, trials: null, offers: { ...OFFERS, hasTrials: false } })
    rig.happens('world_switch', { from: 'dusk', to: 'night' }, 0)
    expect(short()).toEqual(['World night', 'Session began'])
  })

  it('tell where a block begins also if only the ends of its trials are known', () => {
    end(20, { block: 'delay2' })
    end(21, { block: 'delay5', outcome: 'by_hand' })
    end(22, { block: 'delay5' })
    rig.happens('trial_start', { block: 'delay5' }, 23)
    rig.happens('trial_start', { block: 'delay10' }, 24)
    expect(short()).toEqual(['Block delay10 | from trial 24', 'Trials 21 to 22 | 6 s each (good)', 'Block delay5 | from trial 21', 'Trial 20: hit | dusk, 6.1 s (good)', 'Session began'])
    expect(all()[2]).toBe('Trial 21: by hand | dusk, 6.1 s (good)')
  })

  it('have the value of a switch in words', () => {
    rig.does('set', { name: 'correction', value: true })
    expect(all()[0]).toBe('*Set: correction yes')
  })
})

describe('what a page needs to draw them', () => {
  it('is a key that stays when others come', () => {
    rig.endTrial(5)
    rig.happens('warning', { text: 'A' })
    rig.happens('warning', { text: 'B' })
    rig.does('freeze', { on: true })
    const before = linesOf(rig.session, rig.now)
    rig.happens('warning', { text: 'C' }) // three in the same moment
    rig.pass(5)
    rig.gap(2)
    rig.does('note', { text: 'x' })
    const after = linesOf(rig.session, rig.now), keys = after.map(({ key }) => key)
    expect(new Set(keys).size).toBe(keys.length)
    expect(before.map(({ key, text }) => [key, text])).toEqual(after.slice(-before.length).map(({ key, text }) => [key, text]))
  })

  it('is a sign that says what it was, also of several trials in one line', () => {
    const signs = (as = linesOf(rig.session, rig.now)) => as.map(({ sign }) => sign)
    rig.does('reward')
    rig.endTrial(5)
    rig.endTrial(5, { rewarded: false })
    expect(signs()).toEqual(['circle', 'drop', 'hand', 'play-fill'])
    expect(signs(inShort(linesOf(rig.session, rig.now)))).toEqual(['drop', 'hand', 'play-fill'])
    rig.does('mark')
    rig.endTrial(5, { rewarded: false })
    rig.endTrial(5, { rewarded: false })
    expect(signs(inShort(linesOf(rig.session, rig.now))).slice(0, 2)).toEqual(['circle', 'bookmark-simple'])
    rig.watch.cover(true, rig.now)
    rig.pass(1)
    rig.watch.cover(false, rig.now)
    rig.gap(2)
    expect(signs().slice(0, 2)).toEqual(['warning-octagon', 'warning'])
  })
})

describe('in short', () => {
  it('the trials between two other things are one line', () => {
    rig.endTrial(10)
    rig.does('note', { text: 'Runs well' })
    for (const seconds of [12, 13, 15]) rig.endTrial(seconds)
    rig.does('mark')
    rig.endTrial(10)
    rig.endTrial(10, { rewarded: false })
    expect(short()).toEqual(['Trials 5 to 6 | 1 rewarded (good)', '*Mark 1', 'Trials 2 to 4 | 13 s each (good)', '*Runs well', 'Trial 1 | 10.0 s (good)', 'Session began'])
    const lines = inShort(linesOf(rig.session, rig.now))
    expect(lines.map(({ trial }) => trial)).toEqual([null, null, null, null, 1, null])
    // The line of trials that grows is the same one
    rig.endTrial(9)
    expect(inShort(linesOf(rig.session, rig.now))[0]!.key).toBe(lines[0]!.key)
  })
})

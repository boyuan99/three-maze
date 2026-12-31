// A control window without pages: a watch (src/console/watch.ts) on a store as src/stores/session.js is, but without Vue
// and without a backend. A test says what the backend tells, and lets time pass; as in the program, a status comes every
// second and the window looks after each message and once a second.
import { alarmsOf, partsOf, titleOf, voiceOf } from '../../../src/console/voice.ts'
import type { Alarm, Voice, WindowState } from '../../../src/console/voice.ts'
import { createWatch } from '../../../src/console/watch.ts'
import type { Seen, SeenSession, SessionStore, Trial, Watch } from '../../../src/console/watch.ts'
import type { PositionRow } from '../../../src/console/plan.ts'
import type { SessionEvent, SessionStatus, Step } from '../../../src/console/sessionLink.js'

export const START = new Date(2026, 11, 24, 21, 30, 12).getTime()
const STEPS = ['reward', 'teleport', 'freeze', 'display', 'set', 'run', 'note', 'mark', 'endSession']
export const SETTINGS = [
  { name: 'WATER_DURATION_MS', label: 'Reward', unit: 'ms', min: 30, max: 300, value: 70 },
  { name: 'TRIAL_END_Y', label: 'Trial ends at', unit: 'cm', min: 20, max: 90, value: 70 }
]
/** Changes of a status; its parts are changed and not replaced */
export type Change = Partial<Omit<SessionStatus, 'samples' | 'window' | 'valve'>> & { samples?: Partial<SessionStatus['samples']>, window?: Partial<SessionStatus['window']>, valve?: SessionStatus['valve'] }

export interface WindowRig {
  now: number
  watch: Watch
  store: SessionStore
  /** What the page knows of itself */
  page: Partial<WindowState>
  readonly session: SeenSession
  readonly state: WindowState
  readonly alarms: Alarm[]
  readonly voice: Voice
  readonly title: string
  /** 'Ball 20 samples/s', with the tone behind it if it has one */
  readonly facts: string[]
  /** The window looks at the store, as after each message */
  look(): Seen
  /** A status comes */
  say(change?: Change): void
  /** Another session: it starts, and unless a test wants it otherwise it runs */
  begin(change?: Change, isRunning?: boolean): void
  trial(number: number, more?: Partial<Trial>): Trial
  happens(kind: string, more?: Record<string, unknown>, trial?: number): SessionEvent
  /** A step of the operator as the backend tells it: water and the way back have told of themselves before */
  does(action: string, args?: Record<string, unknown>, result?: object): SessionEvent
  /** One that was sent from this window */
  sends(action: string, outcome: Step['outcome'], id?: number): void
  /** The trial that runs ends after so many seconds, and the next one begins */
  endTrial(seconds: number, how?: { rewarded?: boolean, path?: PositionRow[] }): void
  /** So many seconds in which all is well but for `change`, which every status has. The file grows by its rows */
  pass(seconds: number, change?: Change): void
  /** So many seconds in which nothing comes: the window looks once a second, and the store finds the session lost after 2.5 s */
  silence(seconds: number): void
  /** No sample for so many seconds, told by a status a second. Then positions come again, and the speed is known but for the gap */
  gap(seconds: number): void
}

export function windowRig(): WindowRig {
  const watch = createWatch(), nothing = { trial: null, trials: [], events: [], steps: [], track: { position: null, speed: [], rewards: [] } }
  let sessions = 0
  const rig: WindowRig = {
    watch,
    now: START,
    store: { state: 'none', status: null, heardAt: 0, whyNot: {}, ...nothing },
    page: { known: {} },
    look: () => watch.see(rig.store, rig.now),
    get session() { return rig.look().session! },
    get state() { return { ...rig.look(), ...rig.page } },
    get alarms() { return alarmsOf(rig.state, rig.now) },
    get voice() { return voiceOf(rig.state, rig.alarms, rig.now) },
    get title() { return titleOf(rig.state, rig.voice, rig.now) },
    get facts() { return partsOf(rig.state, rig.alarms, rig.now).map(({ name, text, tone }) => `${name} ${text}${tone && ` (${tone})`}`) },

    say(change = {}) {
      const last = rig.store.status!, { samples, window, ...rest } = change
      const status: SessionStatus = { ...last, ...rest, samples: { ...last.samples, ...samples }, window: { ...last.window, ...window } }
      rig.store = { ...rig.store, status, state: status.state, heardAt: rig.now }
      rig.look()
    },
    begin(change = {}, isRunning = true) {
      const id = `session ${++sessions}`
      rig.store = {
        ...rig.store, ...nothing, state: 'starting', heardAt: rig.now,
        status: {
          state: 'starting', sessionId: id, experiment: 'hallway04_experiment.py', maze: 'Hallway04', start: { x: 0, z: 0, heading: 0 }, startedAt: rig.now, trials: 0, rewards: 0, manualRewards: 0, waterMs: 0,
          samples: { count: 0, perSecond: 0, ageMs: null }, port: 'COM3', valve: { available: false }, window: { connected: true, ageMs: null, picture: 'shown', lateFrames: 0, warnings: [] },
          position: { x: 0, z: 0, y: 2, heading: 0, speed: 0 }, frozen: false, blank: false, steps: ['display', 'note', 'mark', 'endSession'],
          settings: SETTINGS, actions: [{ name: 'start_probes', label: 'Five dry trials' }]
        }
      }
      rig.say(change)
      if (!isRunning) return
      rig.now += 2500
      rig.say({
        state: 'running', steps: STEPS, valve: { available: true }, dataFile: 'D:\\three-maze-data\\hallway04_experiment-20261224-213014.txt', dataBytes: 0,
        ...change, samples: { count: 10, perSecond: 20, ageMs: 30, ...change.samples }, window: { ageMs: 40, ...change.window }
      })
      rig.happens('start', {}, 1)
      rig.store = { ...rig.store, trial: rig.trial(1) }
    },
    trial: (number, more = {}) =>
      ({ number, startedAt: rig.now, endedAt: null, durationS: null, rewarded: false, waterMs: 0, manualMs: 0, falls: 0, returns: 0, path: [], ...more }),
    happens(kind, more = {}, trial = rig.store.trial?.number ?? 1) {
      const event = { t: rig.now, kind, trial, ...more }
      rig.store = { ...rig.store, events: [event, ...rig.store.events] }
      rig.look()
      return event
    },
    does(action, args = {}, result = {}) {
      if (action === 'reward') rig.happens('reward', { n: 1, ms: 70, manual: true })
      if (action === 'teleport') rig.happens('reset', { cause: 'operator' })
      return rig.happens(action === 'note' || action === 'mark' ? action : 'operator', action === 'note' || action === 'mark' ? args : { action, ...args, result })
    },
    sends(action, outcome, id = rig.store.steps.length + 1) {
      rig.store = { ...rig.store, steps: [{ id, action, args: {}, sentAt: rig.now, outcome, words: '', result: null }, ...rig.store.steps] }
    },
    endTrial(seconds, { rewarded = true, path = [] } = {}) {
      rig.pass(seconds)
      const { trial, trials } = rig.store, { number, startedAt } = trial!
      const ended = { ...trial!, endedAt: rig.now, durationS: (rig.now - startedAt) / 1000, rewarded, path: [...trial!.path, ...path] }
      if (rewarded) rig.happens('reward', { n: number, ms: 70, manual: false })
      rig.happens('trial_end', { durationS: ended.durationS, rewarded })
      rig.happens('reset', { cause: 'trial' })
      rig.store = { ...rig.store, trials: [...trials, ended], trial: rig.trial(number + 1) }
      rig.say({ trials: number, lastTrialAt: rig.now, ...(rewarded && { rewards: (rig.store.status!.rewards ?? 0) + 1, lastRewardAt: rig.now }) })
    },
    pass(seconds, change = {}) {
      for (let s = 0; s < seconds; s++) {
        rig.now += 1000
        const { samples, dataBytes = 0 } = rig.store.status!
        rig.say({ dataBytes: dataBytes + 980, ...change, samples: { count: samples.count + 20, perSecond: 20, ageMs: 30, ...change.samples }, window: { ageMs: 40, ...change.window } })
      }
    },
    silence(seconds) {
      for (let s = 0; s < 2 * seconds; s++) {
        rig.now += 500
        if (rig.now - rig.store.heardAt >= 2500) rig.store = { ...rig.store, state: 'lost' }
        rig.look()
      }
    },
    gap(seconds) {
      const from = rig.now
      for (let s = 1; s <= seconds; s++) {
        const { samples: { count }, dataBytes } = rig.store.status!
        rig.pass(1, { samples: { count, ageMs: 1000 * s, perSecond: s < 2 ? 10 : 0 }, window: { ageMs: 1000 * s }, dataBytes })
      }
      rig.now += 200
      const { track } = rig.store
      rig.store = { ...rig.store, track: { ...track, speed: [...track.speed, { t: from, speed: 12 }, { t: rig.now, speed: null }] } }
      rig.now += 100
      rig.say({ samples: { count: rig.store.status!.samples.count + 2, ageMs: 20, perSecond: 1 }, window: { ageMs: 30 } })
    }
  }
  return rig
}

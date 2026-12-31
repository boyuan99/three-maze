// What the control window notices of a session by itself, over time. The backend tells once a second how things are.
// This keeps since when something is wrong and how long it was, also when it is over again, and it notices when the
// backend tells nothing any more. Plain functions without a framework; the words for all of it are in voice.ts and
// events.ts.
//
//   const watch = createWatch(), session = useSessionStore()     // one watch for the window; src/stores/session.js
//   const seen = watch.see(session, Date.now())                  // { session, covers, coversSince, waterShutAt, valveOpen, valveClosedAt }
//
// see() has to be called once a second, also while no message comes, and whenever the store's state, status, events or
// steps have changed. It answers with a new object each time, which a page can keep in a shallowRef. What the person
// does and what the main process tells goes in by:
//
//   watch.ask({ file, maze, isRehearsal, settings }, now)   Run or Rehearse was pressed. It takes a second or more until
//                              the backend tells of the session; until then `session` is made of this
//   watch.cancel(now)          the person has cancelled the start, or its window did not open: `session` is null until
//                              another one begins. One that runs all the same is never hidden
//   watch.leave(now)           the stimulus window of a lost session was closed: it is over, and nobody knows how
//   watch.cover(is, now, how)  the animal does not see the stimulus, or sees it again, as the main process tells: how
//                              is 'covered', by this window or that of the scene designer, or 'minimised'
//   watch.water('shut' | 'on', now)   the person has shut off the water by hand, or has turned it on again. That does
//                              not say that the valve is closed: of this the backend tells, or the next pulse that ends.
//                              A page that was loaded anew says 'shut' once more, with the time that it has kept
//
// `session` is null before the first one. Else it has the fields of the store by their names. Two are clearer here:
//
//   state          'starting' until it runs, however long the backend is silent meanwhile. 'lost' only if it has been
//                  running. 'failed' for a start that came to nothing, also because its window was closed, and never
//                  for a session that has been running: that is 'ended', whatever has become of the backend
//   status         as the store has it; valve.mayBeOpen also if the backend tells that only in the words of a warning
//
// and it has besides:
//
//   askedAt        when Run was pressed here; null for a session that began without this window
//   seenSince      since when this window knows of it: what was before nobody has watched
//   error          why the start failed
//   endedAt, endedBy   'operator', 'window' (the stimulus window was closed), or 'unknown', if the backend was gone at
//                  the end or was shut down. In v1 also 'task', which has come to its end, and 'program', which ended it
//                  for a reason of its own; null if its runtime names nobody
//   grewAt         when the data file last grew; null as long as there is none
//   lateAt         when a frame of the stimulus last came late, as far as this window has seen it
//   slow           how long the stimulus had a wrong rate, { at, lastsMs, fps, isOn, spans }, or null. `fps` is what it had
//                  on average meanwhile; `spans` is each such time by itself, and so is one that has spoilt the data
//   distance       the way that the animal has run, cm, without what puts it back; null if this window has not seen
//                  all of it, and the backend does not tell
//   pauses         { from, to, blacked }, the oldest first; `to` is null while one goes on (sums.ts)
//   dry            { from, to }, when somebody had shut off the water by hand, in the same way. The backend cannot know,
//                  and tells of its rewards all the same. A trial that ended then has none in `trials`; for all else
//                  there is isDryAt() of sums.ts
//   handed         the events of the operator's steps, the oldest first
//   knowsAll       whether these two go back to the start. If not, a page gives no sum of them
//   markOf(event)  the number of a mark, or null if nobody knows
//   signsOf(trial) what the operator did in a trial: names of icons
//   settingsIn(trial)   the settings with which a trial ran, for placesOf() of map.ts
//   alarms(now)    what has gone wrong, the oldest first: { id, t, text, lastsMs, over }. The ids are samples (none
//                  came from the ball), window (the stimulus stood still), picture (it was black, because its window had
//                  lost its graphics context), data (the file did not grow), news (nothing was heard of the backend),
//                  covered and minimised (the stimulus)
//
// A clock that is set and a page that hung must not make an alarm. So nothing is judged by how long ago a message came:
// ages and rates are those that the backend tells, and silence is what the store's own timer has found, half a second
// later once more, when all messages that lay there have been read. A status that comes late is of a backend that stood
// still meanwhile, and nothing of ball or stimulus is judged by it. If the whole PC slept or stood still there is nothing
// left to do, but the session has a hole: that is told as a silence that is over.
import type { IconName } from '../ui/icons.ts'
import { median } from './charts.ts'
import { IS_DESIGN } from './designStart.ts'
import type { Tally } from './outcomes.ts'
import { isJump } from './plan.ts'
import type { PositionRow } from './plan.ts'
import type { SessionEvent, SessionStatus, Step } from './sessionLink.js'
import { gainOf, isDryAt, slowOf } from './sums.ts'

/** That of the store */
export type Status = SessionStatus

export interface Trial {
  number: number
  startedAt: number
  endedAt: number | null
  durationS: number | null
  rewarded: boolean
  waterMs: number
  manualMs: number
  falls: number
  returns: number
  path: readonly PositionRow[]
  /** Of v1 (src/stores/session.js) */
  rewards?: number
  waterUl?: number | undefined
  refused?: number
  unsure?: number
  outcome?: string | null | undefined
  block?: string | null | undefined
  world?: string | undefined
  void?: string | undefined
}
export interface Track {
  position: PositionRow | null
  speed: ReadonlyArray<{ t: number, speed: number | null }>
  rewards: ReadonlyArray<{ t: number, ms: number, manual: boolean }>
  /** Of v1 */
  licks?: ReadonlyArray<{ t: number, count: number }>
}
/** What see() reads of the store */
export interface SessionStore {
  state: 'none' | 'starting' | 'running' | 'failed' | 'ended' | 'lost'
  status: SessionStatus | null
  heardAt: number
  trial: Trial | null
  trials: readonly Trial[]
  tally?: readonly Tally[]
  events: readonly SessionEvent[]
  steps: readonly Step[]
  whyNot: Readonly<Record<string, string>>
  track: Track
}

/** Why the animal does not see the stimulus */
type Hidden = 'covered' | 'minimised'
export type FaultId = 'samples' | 'window' | 'picture' | 'data' | 'news' | Hidden
export interface Fault { id: FaultId, t: number, text: string, lastsMs: number, over: boolean }
export interface Dry { from: number, to: number | null }
export interface Pause { from: number, to: number | null, blacked: boolean }
export interface SlowSpan { from: number, to: number | null, fps: number }
export interface Slow { at: number, lastsMs: number, fps: number, isOn: boolean, spans: readonly SlowSpan[] }

export interface SeenSession {
  state: 'starting' | 'running' | 'lost' | 'failed' | 'ended'
  status: SessionStatus
  heardAt: number
  trial: Trial | null
  trials: readonly Trial[]
  /** Of v1: with what its trials have ended; none in v0.3 (outcomes.ts) */
  tally?: readonly Tally[]
  events: readonly SessionEvent[]
  steps: readonly Step[]
  whyNot: Readonly<Record<string, string>>
  track: Track
  askedAt: number | null
  seenSince: number
  error: string | null
  endedAt: number | null
  endedBy: 'operator' | 'window' | 'task' | 'program' | 'unknown' | null
  grewAt: number | null
  lateAt: number | null
  slow: Slow | null
  distance: number | null
  pauses: readonly Pause[]
  dry: readonly Dry[]
  handed: readonly SessionEvent[]
  knowsAll: boolean
  markOf(event: SessionEvent): number | null
  signsOf(trial: number): readonly IconName[]
  settingsIn(trial: number): Array<{ name: string, value: number }>
  alarms(now: number): Fault[]
  /** Of a session of which only the record is left (past.ts), and what that says went wrong */
  isRecord?: true
  mark?: Mark | null
}
export interface Mark { tone: 'warned' | 'bad', text: string, why?: string }
export interface Seen {
  session: SeenSession | null
  /** The animal does not see the stimulus, because this window lies over it or because it is minimised */
  covers: boolean
  coversSince: number
  waterShutAt: number | null
  /** The valve of a session could not be closed, no pulse has ended since then, and the water is not shut off */
  valveOpen: boolean
  /** When it was closed after all, as far as this window has seen it; null while it may be open, and if it never was */
  valveClosedAt: number | null
}

/** What was asked of the main process with openScene() */
export interface Asked {
  file: string
  maze: string | null
  isRehearsal?: boolean
  /** Those with which it will begin */
  settings?: SessionStatus['settings']
  /** Of v1, if somebody has said which one it is */
  animal?: string
}

const TEXTS: Record<FaultId, string> = {
  samples: 'No samples', window: 'Stimulus frozen', picture: 'Stimulus black', data: 'No data written', news: 'No news of the session',
  covered: 'Stimulus covered', minimised: 'Stimulus minimised'
}
/** The words with which the backend warns of it (backend/src/hallway_base.py) */
export const VALVE_MAY_BE_OPEN = /may still be open/

/** The first sample is due 2 s after the backend was asked for the session, and is missed this long after it, ms */
const FIRST_SAMPLE_MS = 5500
/** There are 20 samples a second. Longer than this without one is a gap */
const SAMPLE_MS = 1000
/** The stimulus answers each sample with a position. A reward can hold the answers up for a second */
const PLACE_MS = 1500
/** Python writes the data file in pieces of 8 kB, which take some 9 s to come together, and at the end of a trial */
const GROWS_MS = 20_000
/** The last position is on average half as old as the time between two of them, and a little more: no older than this, ms */
const PLACE_AGE_MS = 40
/**
 * A status comes every second, and at most a tenth later. If one does not, the backend has stood still, or this window:
 * then ages and rates do not say what was wrong with the ball or the stimulus
 */
const STATUS_MS = 1300
/** The window of a start that was cancelled can still open for so long */
const OPENS_MS = 2000
/** The stimulus counts 300 frames for its rate, 5 s at 60 frames a second and 10 at 30. One that is still wrong after
 *  this long has been wrong twice */
const COUNTS_MS = 12_000
/** In this time the window has read all messages that lay there after it hung */
const READS_MS = 500

const lengthOf = (path: readonly PositionRow[]): number => path.reduce((sum, row, i) => {
  const last = path[i - 1]
  return last && !isJump(last, row) ? sum + Math.hypot(row[1] - last[1], row[2] - last[2]) : sum
}, 0)

/** The last gap in the positions, of which the speed is not known, by the backend's own clock; none if that was set back in it */
function lastGap(speed: Track['speed']): { from: number, to: number } | null {
  const end = speed.map(entry => entry.speed).lastIndexOf(null), from = speed[end - 1]?.t ?? Infinity, to = speed[end]?.t ?? 0
  return from < to ? { from, to } : null
}

/** What is kept of one session */
const begin = (first: SessionStatus, heardAt: number, asked: AskedStart | null) => ({
  id: first.sessionId,
  askedAt: asked && asked.at,
  isRehearsal: asked?.store.status.rehearsal === true, // as it was asked for
  isV1: first.isV1 === true,
  seenSince: heardAt,
  status: null as SessionStatus | null, // the newest that was looked at, and when it came
  statusAt: heardAt,
  hasRun: false,
  isWhole: (first.trials ?? 0) === 0 && heardAt - first.startedAt < 10_000, // all paths are here
  leftAt: null as number | null,
  wasLeft: false, // also if a backend that hung has told since that it runs
  faults: [] as Array<{ id: FaultId, from: number, to: number | null }>,

  isLate: false, // the last status that ran
  rates: [] as number[], // of the samples, as the last statuses tell them
  counts: [] as Array<{ at: number, count: number }>, // and how many there were
  judgedTo: -Infinity, // the gaps between two positions
  bytes: -1,
  stillMs: 0, // that the file has not grown
  agesMs: 0, // of the last position meanwhile, for each of these ms
  grewAt: null as number | null,
  lateFrames: first.window.lateFrames,
  lateAt: null as number | null,
  offSince: null as number | null, // the rate of the stimulus
  slows: [] as Array<{ from: number, to: number | null, isSpoilt: boolean, ms: number, frames: number }>,
  lostAt: null as number | null,
  hush: null as { from: number, to: number } | null, // a silence that was over at once: of the backend, or of this window alone

  newest: undefined as SessionEvent | undefined, // of the events that were noted
  knowsAll: first.state === 'starting',
  saysOpen: false, // the valve, in the words of a warning
  hasPulsed: false,
  pauses: [] as Pause[],
  handed: [] as SessionEvent[],
  marks: new Map<SessionEvent, number>(),
  signs: new Map<number, IconName[]>(),
  values: [] as Array<{ name: string, value: number }>, // the settings with which it began
  hasValues: false,
  changes: [] as Array<{ name: string, value: number, fromTrial: number }>,
  trials: [] as readonly Trial[], // those of the store, and what is told of them
  told: [] as readonly Trial[],
  without: new WeakMap<Trial, Trial>(),

  run: 0, // cm, up to the end of this trial
  runTo: 0,
  ways: new Map<number, { length: number, lost: number }>() // of the trials after that
})
type Own = ReturnType<typeof begin>
interface AskedStart { at: number, store: ReturnType<typeof askedStore> }

const askedStore = ({ file, maze, isRehearsal = false, settings = [], animal }: Asked, at: number) => ({
  state: 'starting' as const, heardAt: at, trial: null, trials: [], events: [], steps: [], track: { position: null, speed: [], rewards: [] },
  status: {
    state: 'starting', sessionId: '', experiment: file, maze, start: null, startedAt: at, trials: 0, rewards: 0, manualRewards: 0, waterMs: 0,
    samples: { count: 0, perSecond: 0, ageMs: null }, port: null, valve: { available: false },
    window: { connected: false, ageMs: null, lateFrames: 0, warnings: [], picture: 'shown' }, position: { x: 0, z: 0, y: 0, heading: 0, speed: 0 },
    frozen: false, blank: false, steps: [], settings, actions: [], ...(isRehearsal && { rehearsal: true, driver: null }),
    ...(IS_DESIGN.test(file) && { isV1: true }), ...(animal !== undefined && { animal })
  } satisfies SessionStatus
})

export function createWatch() {
  let own: Own | null = null
  let asked: AskedStart | null = null
  let cancelledAt = -Infinity
  let hidden: Hidden | null = null
  let coversSince = 0
  let waterShutAt: number | null = null
  const dry: Dry[] = [] // the last one goes on while it is shut
  let openIn = '' // the session whose valve could not be closed
  let closedAt: number | null = null

  const going = (one: Own, id: FaultId) => one.faults.find(fault => fault.id === id && fault.to === null)
  function open(one: Own, id: FaultId, from: number): void {
    if (!going(one, id)) one.faults.push({ id, from, to: null })
  }
  function close(one: Own, id: FaultId, to: number): void {
    const fault = going(one, id)
    if (fault) fault.to = Math.max(fault.from, to)
  }

  // ---- what the events tell, each once ----

  function noteEvents(one: Own, events: readonly SessionEvent[]): void {
    const at = one.newest ? events.indexOf(one.newest) : -1
    for (const event of events.slice(0, at < 0 ? events.length : at).reverse()) noteEvent(one, event)
    one.newest = events[0] ?? one.newest
  }

  function noteEvent(one: Own, event: SessionEvent): void {
    const { t, kind, trial, action } = event
    const sign = (name: IconName) => one.signs.set(trial, [...one.signs.get(trial) ?? [], name])
    // The backend keeps the last 500 events. Of a long session that is over they do not go back to its start
    if (['start', 'trial_end', 'reward', 'reset', 'fall'].includes(kind)) one.hasRun = true
    if (kind === 'start') one.knowsAll = true
    else if (kind === 'reward') {
      // It is told when the pulse has ended, so the valve has been closed since any warning before
      one.hasPulsed = true
      one.saysOpen = false
      if (event.manual) sign('drop')
    } else if (kind === 'warning') {
      // A backend that gives its warnings a code has it in the status as long as it holds
      if (VALVE_MAY_BE_OPEN.test(event.text)) one.saysOpen = !event.code
    } else if (kind === 'reset' && event.cause === 'operator') sign('arrow-counter-clockwise')
    else if (kind === 'note') sign('note')
    else if (kind === 'mark') {
      sign('bookmark-simple')
      one.marks.set(event, one.marks.size + 1)
    }
    // Every step that was done has exactly one of these. Water and the way back have told of themselves besides
    if (!['operator', 'note', 'mark'].includes(kind)) return
    one.handed.push(event)
    const last = one.pauses.at(-1), pause = last?.to === null ? last : null
    if (action === 'freeze' && event.on && !pause) one.pauses.push({ from: t, to: null, blacked: false })
    else if (action === 'freeze' && !event.on && pause) pause.to = t
    else if (action === 'display' && event.blank && pause) pause.blacked = true
    // In v1 one that counts at once is already that of the trial in which it was made
    else if (action === 'set' && (event.result?.fromTrial || one.isV1) && typeof event.value === 'number') one.changes.push({ name: event.name, value: event.value, fromTrial: event.result?.fromTrial ?? trial })
  }

  // ---- what a status tells of a session that runs ----

  /**
   * Whether the ball was silent meanwhile. Then as many samples are missing as usually come in that time: none are if it
   * was the stimulus that stood still, nor if it was the backend, which reads all of them afterwards
   */
  function wasSilent(one: Own, { samples: { count } }: SessionStatus, heardAt: number, from: number, to: number): boolean {
    const last = one.counts.filter(({ at }) => at <= from).at(-1) ?? one.counts[0], usual = median(one.rates)
    if (!last || !usual) return true
    const missing = heardAt - last.at - 1000 * (count - last.count) / usual, known = to - Math.max(from, last.at)
    return known < SAMPLE_MS / 2 || missing > known / 2
  }

  function noteBall(one: Own, status: SessionStatus, heardAt: number, gap: ReturnType<typeof lastGap>): void {
    const { samples: { ageMs }, startedAt } = status, fault = going(one, 'samples')
    if (ageMs === null) {
      if (heardAt - startedAt > FIRST_SAMPLE_MS) open(one, 'samples', startedAt)
    } else if (ageMs > SAMPLE_MS) open(one, 'samples', heardAt - ageMs)
    else if (fault) {
      const to = gap && gap.to > fault.from ? gap.to : heardAt, wasOne = heardAt - fault.from > 2 * STATUS_MS || wasSilent(one, status, heardAt, fault.from, to)
      if (wasOne) close(one, 'samples', to)
      else one.faults.splice(one.faults.indexOf(fault), 1)
      one.judgedTo = to
    } else if (gap && gap.from >= one.judgedTo && wasSilent(one, status, heardAt, gap.from, gap.to)) {
      one.faults.push({ id: 'samples', ...gap }) // it came and went between two statuses
    }
    if (gap) one.judgedTo = Math.max(one.judgedTo, gap.to)
  }

  /** Whether the stimulus answers the samples. As long as none comes it has nothing to answer */
  function noteStimulus(one: Own, status: SessionStatus, heardAt: number, gap: ReturnType<typeof lastGap>): void {
    const { window: { ageMs, connected }, samples, startedAt, trials } = status, fault = going(one, 'window')
    // An experiment that counts no trials may not want to know where the animal is
    const isMissed = ageMs === null ? trials !== null && heardAt - startedAt > FIRST_SAMPLE_MS : ageMs > PLACE_MS
    if (!isMissed) {
      if (fault) close(one, 'window', gap && gap.to > fault.from ? gap.to : heardAt)
      return
    }
    const flowsSince = one.faults.filter(({ id }) => id === 'samples').at(-1)?.to ?? 0, from = Math.max(ageMs === null ? startedAt : heardAt - ageMs, flowsSince)
    if (connected && samples.ageMs !== null && !going(one, 'samples') && heardAt - from > PLACE_MS && !wasSilent(one, status, heardAt, from, heardAt)) open(one, 'window', from)
  }

  /** Whether the stimulus has its picture. An event tells when it has gone, and only a status that it is there again */
  function notePicture(one: Own, { window: { picture } }: SessionStatus, heardAt: number, events: readonly SessionEvent[]): void {
    if (picture !== 'lost') return close(one, 'picture', heardAt)
    const isOver = (at: number) => one.faults.some(({ id, to }) => id === 'picture' && to !== null && to > at)
    const since = events.find(({ code, t }) => code === 'PICTURE_LOST' && !isOver(t))?.t ?? heardAt, black = going(one, 'picture')
    if (black) black.from = Math.min(black.from, since) // a window that was opened later gets the events after its first status
    else open(one, 'picture', since)
  }

  /**
   * Whether the data file grows. It gets a row for each position, so that of a stimulus with five frames a second it
   * takes four times as long. Of an experiment that asks for no positions nobody knows when it writes
   */
  function noteFile(one: Own, { dataFile, dataBytes = -1, window: { ageMs } }: SessionStatus, heardAt: number): void {
    if ((!dataFile && dataBytes < 0) || ageMs === null) return
    if (dataBytes > one.bytes || one.grewAt === null) {
      close(one, 'data', heardAt)
      one.bytes = dataBytes
      one.stillMs = one.agesMs = 0
      one.grewAt = heardAt
    } else if (!going(one, 'samples') && !going(one, 'window')) {
      const ms = Math.max(0, Math.min(heardAt - one.statusAt, STATUS_MS))
      one.stillMs += ms
      one.agesMs += ms * ageMs
      if (one.stillMs > GROWS_MS * Math.max(1, one.agesMs / one.stillMs / PLACE_AGE_MS)) open(one, 'data', one.grewAt)
    }
  }

  /**
   * The rate of the stimulus. One hitch makes the rate of a single count wrong, and that is a late frame and no wrong
   * rate. The clock of the stimulus itself (src/utils/frameClock.js) warns at once of a screen that has another rate,
   * and of frames that are left out when a second count is wrong as well. In v1 the ball moves the animal and no frame
   * does, so that any rate is right
   */
  function noteRate(one: Own, { isV1, window: { fps, lateFrames, warnings } }: SessionStatus, heardAt: number): void {
    if (lateFrames > one.lateFrames) one.lateAt = heardAt
    one.lateFrames = lateFrames
    if (isV1) return
    let slow = one.slows.at(-1)
    if (slow?.to !== null) slow = undefined
    const gain = gainOf(fps)
    if (fps === undefined || !gain) {
      one.offSince = null
      if (slow) slow.to = heardAt
      return
    }
    one.offSince ??= heardAt
    if (!slow && !warnings.some(text => text.includes('VR gain')) && heardAt - one.offSince <= COUNTS_MS) return
    const since = slow ? one.statusAt : one.offSince
    if (slow?.isSpoilt !== gain.spoilt) {
      if (slow) slow.to = since
      slow = { from: since, to: null, isSpoilt: gain.spoilt, ms: 0, frames: 0 }
      one.slows.push(slow)
    }
    // At least one, so that a rate that has just been told counts as well
    const ms = Math.max(1, heardAt - since)
    slow.ms += ms
    slow.frames += ms * fps
  }

  function noteSilence(one: Own, { state, heardAt, track }: SessionStore, isNews: boolean, now: number): void {
    // Of a status that has just come the store tells first, and then that the session is no longer lost
    if (state === 'lost' && !isNews) {
      one.lostAt ??= now
      if (Math.abs(now - one.lostAt) >= READS_MS) open(one, 'news', heardAt)
      return
    }
    if (one.lostAt !== null && !going(one, 'news')) one.hush = { from: one.statusAt, to: heardAt }
    one.lostAt = null
    close(one, 'news', heardAt)
    // If the PC slept, or stood still, the positions have a gap that ends then. They have none if only this window hung
    const { hush } = one
    if (hush && track.speed.some(({ t, speed }) => speed === null && t > hush.from && t < hush.to + STATUS_MS)) {
      one.faults.push({ id: 'news', ...hush })
      one.hush = null
    }
  }

  /**
   * The way of the animal. A trial is over and done with when the next but one has begun: its path no longer changes. The
   * store thins a path when its trial has ended, and one that gets very long: what it loses with that is added again
   */
  function wayOf(one: Own, { trials, trial }: SessionStore): number | null {
    if (!one.isWhole) return null
    const rest: Trial[] = trial && trial.endedAt === null ? [trial] : []
    for (let i = trials.length - 1; i >= 0 && trials[i]!.number > one.runTo; i--) rest.unshift(trials[i]!)
    let way = one.run
    for (const { number, path } of rest) {
      const length = lengthOf(path), before = one.ways.get(number) ?? { length, lost: 0 }, lost = before.lost + Math.max(0, before.length - length)
      one.ways.set(number, { length, lost })
      way += length + lost
      if (number >= (trial?.number ?? 0) - 1) continue
      one.ways.delete(number)
      one.run = way
      one.runTo = number
    }
    return way
  }

  // ---- the water that somebody has shut off by hand, and turned on again ----

  const dryIn = ({ startedAt, rehearsal }: Status, end: number): Dry[] =>
    rehearsal ? [] : dry.filter(({ from, to }) => from < end && (to ?? Infinity) > startedAt).map(one => ({ ...one }))

  /**
   * The trials, of which those that ended then have no reward. Each stays the same object, and so does the list as long
   * as no other one comes: whatever is drawn of them hangs on that
   */
  function trialsOf(one: Own, trials: readonly Trial[], times: readonly Dry[]): readonly Trial[] {
    if (!times.length) return trials
    if (one.trials !== trials) {
      one.trials = trials
      one.told = trials.map((trial) => {
        if (!trial.rewarded || !isDryAt({ dry: times }, trial.endedAt!)) return trial
        const its = one.without.get(trial) ?? { ...trial, rewarded: false, waterMs: 0 }
        one.without.set(trial, its)
        return its
      })
    }
    return one.told
  }

  // ---- the valve, whose trouble can outlast a session ----

  function noteValve(one: Own, { sessionId, rehearsal, valve }: SessionStatus, now: number): void {
    if (valve.mayBeOpen) [openIn, closedAt] = [sessionId, null]
    // Taken back, or a pulse has ended since. In a rehearsal nothing reaches the valve: it tells nothing of it
    else if (openIn && (openIn === sessionId || (one.hasPulsed && !rehearsal))) [openIn, closedAt] = ['', now]
  }

  // ---- all of it ----

  function see(given: SessionStore, now: number): Seen {
    const told = given.status
    // Whatever was asked for: a session that runs is the one to show
    const isAnswered = !!asked && !!told && (told.state === 'running' || (told.experiment === asked.store.status.experiment && told.startedAt >= asked.at))
    const store: SessionStore = asked && !isAnswered ? { whyNot: given.whyNot, ...asked.store } : given, { status, heardAt } = store
    let session: SeenSession | null = null
    if (status) {
      if (status.sessionId !== own?.id || (asked && own.askedAt !== asked.at)) own = begin(status, heardAt, asked)
      if (isAnswered) asked = null
      // While it loads the experiment the backend does not know them yet, and the experiment can change them as it begins
      if (!own.hasValues) {
        own.values = status.settings.map(({ name, value }) => ({ name, value }))
        own.hasValues = status.state !== 'starting' && own.values.length > 0
      }
      const isNews = status !== own.status, isRunning = status.state === 'running'
      noteEvents(own, store.events)
      if (isNews && isRunning) {
        own.hasRun = true
        own.leftAt = null
        notePicture(own, status, heardAt, store.events)
        // While the backend ends a session it takes no steps, and that no more samples come is right
        if (status.steps.length) {
          // Two in a row are judged: a computer that is always so slow must not keep an alarm from coming
          own.isLate = !own.isLate && Math.abs(heardAt - own.statusAt) > STATUS_MS
          if (own.isLate) [own.counts, own.judgedTo] = [[{ at: heardAt, count: status.samples.count }], heardAt]
          else {
            const gap = lastGap(store.track.speed)
            noteBall(own, status, heardAt, gap)
            noteStimulus(own, status, heardAt, gap)
            const { count, perSecond } = status.samples
            own.counts = [...own.counts, { at: heardAt, count }].slice(-10)
            // The one in the middle is the usual one, though many are read at once after the backend stood still
            if (perSecond > 0) own.rates = [...own.rates, perSecond].slice(-15)
          }
          noteFile(own, status, heardAt)
          noteRate(own, status, heardAt)
        }
      }
      // If another backend has taken the place of the one that ran it, the end of that one was never heard
      if (own.hasRun && status.state !== 'failed') noteSilence(own, store, isNews, now)
      if (isRunning && hidden) open(own, hidden, Math.max(coversSince, status.startedAt))
      if (isNews) [own.status, own.statusAt] = [status, heardAt]
      let seen: SessionStatus = own.saysOpen ? { ...status, valve: { ...status.valve, mayBeOpen: true } } : status
      // Until it has loaded the file the backend tells only its name. A rehearsal is not to look like a session for that second
      if (own.isRehearsal && status.state === 'starting' && status.port === null && status.maze === null) seen = { ...seen, rehearsal: true, driver: null }
      noteValve(own, seen, now)
      const isHidden = status.startedAt <= cancelledAt + OPENS_MS && !isRunning
      if (!isHidden) session = sessionOf(own, store, seen, now)
    }
    return { session, covers: hidden !== null, coversSince, waterShutAt, valveOpen: openIn !== '' && waterShutAt === null, valveClosedAt: closedAt }
  }

  function sessionOf(one: Own, store: SessionStore, status: SessionStatus, now: number): SeenSession {
    const { trial, trials, events, steps, whyNot, track, heardAt } = store, { hasRun, leftAt } = one
    const isOver = status.state === 'ended' || status.state === 'failed'
    const state = isOver ? hasRun ? 'ended' : 'failed' : leftAt !== null ? 'ended' : going(one, 'news') ? 'lost' : status.state
    const endedAt = isOver ? status.endedAt ?? heardAt : leftAt
    const faults = one.faults.map(fault => ({ ...fault })), times = dryIn(status, endedAt ?? Infinity)
    return {
      state, status, heardAt, trial, events, steps, whyNot, track, endedAt,
      trials: trialsOf(one, trials, times),
      ...(store.tally && { tally: store.tally }),
      dry: times,
      askedAt: one.askedAt,
      seenSince: one.seenSince,
      error: state === 'failed' ? status.error ?? 'The stimulus window was closed during the start' : null,
      endedBy: state === 'ended' ? endOf(status, events, one.wasLeft) : null,
      grewAt: one.grewAt,
      lateAt: one.lateAt,
      slow: slowOf(one.slows.map(({ from, to, ms, frames }) => ({ from, to, fps: frames / ms })), endedAt ?? now),
      distance: status.distance ?? wayOf(one, store),
      pauses: one.pauses.map(pause => ({ ...pause, to: pause.to ?? endedAt })),
      handed: [...one.handed],
      knowsAll: one.knowsAll,
      markOf: event => one.knowsAll ? one.marks.get(event) ?? null : null,
      signsOf: number => one.signs.get(number) ?? [],
      settingsIn(number) {
        const values = new Map(one.values.map(({ name, value }) => [name, value]))
        for (const { name, value, fromTrial } of one.changes) if (fromTrial <= number) values.set(name, value)
        return [...values].map(([name, value]) => ({ name, value }))
      },
      alarms: at => faults.map(({ id, from, to }) => ({
        id, t: from, text: TEXTS[id], lastsMs: Math.max(0, Math.min(to ?? at, endedAt ?? Infinity) - from), over: to !== null
      })).sort((a, b) => a.t - b.t)
    }
  }

  function endOf({ state, endedBy, isV1 }: SessionStatus, events: readonly SessionEvent[], wasLeft: boolean): SeenSession['endedBy'] {
    if (state !== 'ended') return 'unknown'
    if (isV1 && !wasLeft) return endedBy ?? null
    // Whoever closes the stimulus of a lost session ends it, though the backend knows only that it was closed
    const isMeant = wasLeft || events.some(({ kind, action }) => kind === 'operator' && action === 'endSession')
    // A backend that is shut down ends its session, and names nobody who did
    return isMeant ? 'operator' : endedBy ?? 'unknown'
  }

  return {
    see,
    ask(what: Asked, now: number): void {
      asked = { at: now, store: askedStore(what, now) }
      cancelledAt = -Infinity
    },
    cancel(now: number): void {
      asked = null
      cancelledAt = now
    },
    leave(now: number): void {
      if (!own) return
      own.leftAt ??= now
      own.wasLeft = true
    },
    cover(is: boolean, now: number, how?: Hidden | null): void {
      const next = is ? how ?? 'covered' : null
      if (next === hidden) return
      if (own && hidden) close(own, hidden, now)
      if (next) coversSince = now
      hidden = next
    },
    water(what: 'shut' | 'on', now: number): void {
      waterShutAt = what === 'shut' ? now : null
      const last = dry.at(-1)
      if (last?.to === null) last.to = now
      if (what === 'shut') dry.push({ from: now, to: null })
    }
  }
}
export type Watch = ReturnType<typeof createWatch>

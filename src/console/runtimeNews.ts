// What the rig runtime of v1 tells a monitor of a session (protocol/v1/SPEC.md, section 7), as the pages of the control window know a
// session from v0.3: a status, events and positions, with the fields, the units and the clock of sessionLink.js. Plain functions
// without a connection, which is in runtimeLink.ts; its header has what v1 tells besides.
//
//   const reader = createReader({ folder, experiment, animal, sentAt, offers })
//   reader.hears(message.t)                          // of every message as it comes, for the clocks
//   const { status, events, positions, requests, licks } = reader.read(message.data)            // of every session.state
//
// `folder`, `experiment`, `animal`: what only the main process says of a session: the folder of its data, since no path is on the link
// (E3), the name of the experiment's file, of which the link has what is left of it as an id, and which animal it is. `sentAt(client,
// id)`: when this window has sent a command, if it was this window. `offers()`: what the experiment's file says of its task (offers.ts),
// once somebody has read it.
//
// What a runtime does not say is left out of a status, or null, and never made up: `valve` and `water` as long as nobody drives a
// valve, the frame rate before it has been measured.
//
// The clocks. The runtime counts microseconds from no particular moment, and says with each message when it sent it. This window has a
// clock of the same kind, performance.now(), which goes on evenly also when somebody sets the clock of the computer. No message is here
// before it was sent, so the one that took least time on its way tells how far apart these two are. A moment is told by the clock of the
// computer as it is then, and stays where it is. Positions are not laid on it one by one: a better guess, of this window or of the runtime
// for the clock of the ball, comes in slowly, or the animal would now and then go back in time, or run at another speed.
import type { EventData, SessionStateData, TaskValues, Telemetry, ToldEvent, ToldRequest } from '../protocol/linkTypes.ts'
import { endWords, inWords, warningOf, waterTrouble, WHY_VOID } from './alarmWords.ts'
import type { Offers } from './offers.ts'
import { BY_HAND } from './outcomes.ts'
import { isJump } from './plan.ts'
import type { PositionRow } from './plan.ts'
import type { SessionEvent, SessionStatus } from './sessionLink.js'
import { folderOf, lower } from './words.ts'

/** Over so long the speed of the animal is taken, as in v0.3, ms */
const SPEED_MS = 1000
/** Two positions are told so much closer together or further apart at most, until they are where the clock has them */
const STRETCH = 0.1
/** A clock that is this far off was set, ms */
const SET_MS = 2000

/** Why there is no water by hand yet, though there is a valve */
export const NO_SIZE = 'The task has given no water yet, so nobody knows how much one reward is'

export interface News {
  /** null as long as the runtime has no session */
  status: SessionStatus | null
  /** The first that is heard of this session */
  isNew: boolean
  /** Those that were not told before, the oldest first */
  events: SessionEvent[]
  /** Positions, those in one world together */
  positions: Array<{ world: string, rows: PositionRow[] }>
  /** What operators asked for, and what became of it */
  requests: ToldRequest[]
  /** So many contacts with the spout have begun since the last message */
  licks: number
}

function createClock() {
  let least = Infinity, newest = 0, zero = 0
  return {
    hears(sent: number): void {
      const now = performance.now()
      newest = sent / 1000
      least = Math.min(least, now - newest)
      zero = Date.now() - now
    },
    /** ms since 1970, to a tenth, for a moment of the runtime's */
    at: (us: number): number => Math.round(10 * (us / 1000 + least + zero)) / 10,
    /** When the runtime has sent its last message, by its own clock, ms */
    newest: (): number => newest
  }
}

/** What is kept of one session */
const begin = (id: string) => ({
  id,
  /** The number of the last event that was told */
  told: 0,
  hasStarted: false,
  isOver: false,
  /** The moments of the states, which stand in every message */
  moments: new Map<number, number>(),
  openTrial: 0,
  /** The sample at which it started */
  startSeq: -1,
  lastTrialAt: undefined as number | undefined,
  lastRewardAt: undefined as number | undefined,
  /** The trials that have got water from the task, and those that do not count and get none */
  given: new Set<number>(),
  void: new Set<number>(),
  /** So many rewards of the task were refused, so many pulses cut short, and of so many nobody knows how much came */
  refused: 0,
  cut: 0,
  unsure: 0,
  /** The epoch that began with the last switch between two worlds */
  switched: -1,
  /** The last position: when it was, by the runtime's clock and by this one's */
  place: null as { us: number, t: number } | null,
  clockWords: '',
  /** Files that are no longer written */
  unwritten: [] as string[],
  /** All that the last message had, 0 also if a window comes later: nobody knows when they were */
  licks: undefined as number | undefined,
  /** The positions of the last second, with their moments by the runtime's own clock */
  track: [] as PositionRow[]
})
type Own = ReturnType<typeof begin>

/** Alarms about rewards, of which each outcome tells already, with the trial */
const TOLD_BY_OUTPUT: ReadonlySet<string | undefined> = new Set(['reward_not_given', 'reward_cut_short', 'water_unknown'])

const byHand = (event: EventData) => event.source === 'operator' ? { byHand: true } : {}
const ms = (us: number): number => Math.round(us / 100) / 10

/** The reason with which the launcher has ended a session whose picture has gone */
const IS_STIMULUS = /\b(?:stimulus|scene|picture|screen)\b/

/** Why the task ends a session: the reason of its last event, as the runtime repeats it */
const ENDS: Record<string, string> = {
  maxTrials: 'all its trials are done', whenBlocksDone: 'all its blocks are done', maxDuration: 'its time is over', endSession: 'the task has ended it'
}

/** What keeps the walker of a rehearsal from getting on (src/designer/walk/walker.ts) */
const walkerWords = ({ trouble, zone }: Extract<EventData, { kind: 'walker' }>): string => {
  const [on, to] = zone === undefined ? ['', ' there'] : [` on its way to ${zone}`, ` to ${zone}`]
  return { stuck: `The walker is stuck${on}`, no_way: `The walker finds no way${to}`, nothing_to_do: 'The walker has nothing to do: the task waits for nothing that an animal could do', fell: `The walker fell off the floor${on}`, silent: 'The walker does not answer any more' }[trouble]
}

/** An action of an operator as the steps of v0.3 have it, without its result: one for each variable that it sets */
function stepOf(action: ToldRequest['action']): Array<{ action: string, [more: string]: unknown }> {
  const { press, reward, teleport, freeze, display, set, trial, timer, switchWorld, endSession } = action
  const run = (name: string) => [{ action: 'run', name }]
  // Its name in the file: what stands on it says the page (status.actions)
  if (press !== undefined) return run(press)
  if (reward) return [{ action: 'reward', ...('durationMs' in reward ? { ms: reward.durationMs } : { ul: reward.volumeUl }) }]
  if (teleport !== undefined) return [{ action: 'teleport', to: teleport }]
  if (freeze !== undefined) return [{ action: 'freeze', on: freeze }]
  if (display !== undefined) return [{ action: 'display', blank: display === 'blank' }]
  if (set) return Object.entries(set).map(([name, value]) => ({ action: 'set', name, value: typeof value === 'object' ? JSON.stringify(value) : value }))
  if (endSession) return [{ action: 'endSession' }]
  if (trial) return run(trial === 'start' ? 'Next trial started' : trial.end === BY_HAND ? 'Trial ended by hand' : `Trial ended: ${trial.end}`)
  if (timer) return run('cancel' in timer ? `Timer ${timer.cancel} stopped` : `Timer ${timer.start} started`)
  if (switchWorld) {
    const world = typeof switchWorld === 'string' ? switchWorld : switchWorld.world
    return run(`Sent to the world ${typeof world === 'string' ? world : Object.values(world)[0]}`)
  }
  if ('prime' in action) return run('Water line flushed')
  return run(Object.keys(action)[0] ?? 'An action')
}

export interface ReaderOptions {
  folder?: string
  experiment?: string
  animal?: string | null
  sentAt?(client: string, id: string): number | undefined
  offers?(): Offers | undefined
}

export function createReader({ folder, experiment: itsName, animal, sentAt = () => undefined, offers: offersNow = () => undefined }: ReaderOptions = {}) {
  const clock = createClock()
  let own: Own | null = null

  // ---- events ----

  function toldBy(one: Own, { t_us, trial = 0, lasted_us = 0, event, request, alarm, warning }: ToldEvent): SessionEvent[] {
    const t = clock.at(t_us)
    if (alarm) {
      if (TOLD_BY_OUTPUT.has(alarm.code)) return []
      const words = warningOf(alarm)
      // Both last, and an event can be far back
      if (words.code === 'FRAME_CLOCK') one.clockWords = words.text
      if (words.code === 'DATA_LOST') one.unwritten.unshift(words.text)
      return [{ t, kind: 'warning', trial, ...words }]
    }
    if (warning?.code === 'data_elsewhere') return [{ t, kind: 'warning', trial, title: 'The data go elsewhere', text: `This computer has no place for the data of the rig, so no session could start on it. Those of this rehearsal go to ${folder ? folderOf(folder) : 'the folder of the program'}` }]
    if (warning) return [{ t, kind: 'warning', trial, text: warning.device ? `The ${warning.device} says: ${warning.message}` : inWords(warning.message) }]
    if (request) return request.outcome === 'done' ? doneBy(t, trial, request) : []
    return event ? happened(one, t, trial, event, lasted_us) : []
  }

  /** A setting that applies from the next trial on: that is the one after the trial that is open, or ended last */
  const isForNext = (name: string): boolean => offersNow()?.values.some(one => one.name === name && one.setting?.applies === 'nextTrial') ?? false

  function doneBy(t: number, trial: number, { client, id, action, waited_us = 0 }: ToldRequest): SessionEvent[] {
    const sent = sentAt(client, id) ?? t - ms(waited_us)
    // A mark is made when it is sent, and so was the note
    if (action.note) return [{ t: sent, kind: 'note', trial, text: action.note.text, sentAt: sent }]
    if (action.mark) return [{ t: sent, kind: 'mark', trial, ...action.mark, sentAt: sent }]
    if (action.walker) return [] // who moves the animal of a rehearsal the status has
    return stepOf(action).map(step => ({
      t, kind: 'operator', trial, ...step, result: step.action === 'set' && isForNext(String(step.name)) ? { fromTrial: trial + 1 } : {}, sentAt: sent
    }))
  }

  function happened(one: Own, t: number, trial: number, event: EventData, lasted: number): SessionEvent[] {
    switch (event.kind) {
      case 'trial_start': {
        const { world, block, params, factors } = event
        one.openTrial = event.trial
        one.startSeq = event.seq
        return [{ t, kind: 'trial_start', trial: event.trial, world, block, params, factors, ...byHand(event) }]
      }
      case 'trial_end': {
        const { world, block, outcome, values } = event
        one.openTrial = 0
        one.lastTrialAt = t
        return [{ t, kind: 'trial_end', trial: event.trial, durationS: lasted / 1e6, rewarded: one.given.has(event.trial), outcome, world, block, values, ...byHand(event) }]
      }
      case 'trial_void':
        one.void.add(event.trial)
        return [{ t, kind: 'trial_void', trial: event.trial, why: WHY_VOID[event.reason] ?? event.reason }]
      // Water by hand is that of the trial in which it came. One of the task says itself to which it belongs, and before the first to none
      case 'output': return pulse(one, t, event.source === 'operator' ? trial : event.trial ?? 0, event)
      case 'world_switch': {
        const { from, to, spawn, transition } = event
        one.switched = event.epoch + 1
        // The task, or a button, draws the world of a trial as it begins one: then it takes place in that one, as trials.tsv has it
        const isAtStart = one.openTrial === trial && event.seq === one.startSeq
        return [{ t, kind: 'world_switch', trial, from, to, spawn, transition, ...byHand(event), ...(isAtStart && { isAtStart }) }]
      }
      // One comes with every switch, too
      case 'teleport_applied': return event.source === 'operator' && event.epoch !== one.switched ? [{ t, kind: 'reset', trial, cause: 'operator' }] : []
      case 'fall': return [{ t, kind: 'fall', trial }]
      // As long as it tries something else nobody has to do anything
      case 'walker': {
        const text = walkerWords(event), what = 'Move the animal with the arrow keys, or'
        if (!event.gave_up) return [{ t, kind: 'walker', trial, text }]
        return [{ t, kind: 'warning', trial, text, rank: 1, ...event.trouble === 'silent' ? { title: 'The walker has stopped', todo: `${what} rehearse again` } : { title: 'The walker has given up', todo: `${what} put it back to the start` } }]
      }
      default: return []
    }
  }

  /**
   * What has become of a reward. An operator hears by the answer to it that one was refused, but not if it was one of a button that they have
   * pressed: that is told as the task's are, with `byHand`, as it is none that the animal has earned
   */
  function pulse(one: Own, t: number, trial: number, event: Extract<EventData, { kind: 'output' }>): SessionEvent[] {
    const { outcome, cmd_id: n, action, source, button, width_us: width, commanded_us: commanded, volume_ul: ul, reason = '' } = event, manual = source === 'operator'
    const isAsked = manual && button === undefined, hand = manual ? { byHand: true, rank: 0 } : {}
    if (outcome === 'refused') {
      if (isAsked || (!manual && one.void.has(trial))) return []
      // The end of a session cuts off the last reward: that is no trouble of the water
      const isAtEnd = /^The session (?:is ending|has ended)/.test(reason), why = isAtEnd ? 'the session was ending' : lower(inWords(reason))
      if (!manual && !isAtEnd) one.refused++
      return [{ t, kind: 'warning', trial, text: `No water${trial ? ` in trial ${trial}` : ''}${why && `: ${why}`}`, code: 'NO_WATER', ...(isAtEnd ? { isAtEnd } : waterTrouble(reason)), ...hand }]
    }
    if (outcome === 'failed' || outcome === 'unresolved') {
      // Of water that an operator has asked for the step says it (openSteps() of sums.ts)
      if (!isAsked && action === 'reward') one.unsure++
      return [{ t, kind: 'warning', trial, ...warningOf({ source: 'valve', code: 'water_unknown', reason: reason || 'Nobody knows how much water came' }), ...hand }]
    }
    if (action !== 'reward') return []
    if (!manual) {
      one.given.add(trial)
      one.lastRewardAt = t
    }
    const isCut = outcome === 'truncated', given = {
      t, kind: 'reward', trial, n, ms: ms(width ?? commanded ?? 0), manual, ...(width === null && { isAsked: true }), ...(ul !== undefined && { ul }), ...(isCut && { isCut, why: inWords(reason) })
    }
    if (isCut) one.cut++
    // The last pulse is cut short by the end: that is no trouble of the water, either
    return isCut && !isAsked && !/^The session (?:has )?ended/.test(reason) ? [given, { t, kind: 'warning', trial, ...warningOf({ source: 'reward', code: 'reward_cut_short', reason }), ...hand }] : [given]
  }

  function eventsOf(one: Own, data: SessionStateData): SessionEvent[] {
    const { states = [], events = [], telemetry: { task } = {} } = data, list: SessionEvent[] = []
    const told = events.filter(({ n }) => n > one.told)
    const ran = states.find(({ state }) => state === 'running'), end = states.find(({ state }) => state === 'complete' || state === 'aborted')
    // Of a long session the runtime no longer has everything: starts of trials and switches between worlds can be missing here. What became of
    // each trial and its water, what operators did and what went wrong it always has (T2)
    const start = (): void => {
      if (one.hasStarted || !ran) return
      one.hasStarted = true
      list.push({ t: momentOf(one, ran.t_us), kind: 'start', trial: 0 })
    }
    const finish = (): void => {
      if (one.isOver || !end) return
      start()
      one.isOver = true
      const t = momentOf(one, end.t_us), how = endOf(data)
      list.push(ran ? { t, kind: 'end', trial: task?.trial ?? 0, ...how } : { t, kind: 'failed', trial: 0, error: how.error })
    }
    for (const next of told) {
      if (ran && next.t_us >= ran.t_us) start()
      if (end && next.t_us >= end.t_us) finish()
      list.push(...toldBy(one, next))
      one.told = next.n
    }
    start()
    // A window that comes in the middle of a trial may come too late for its start
    if (task?.trial !== undefined && task.trial_since_us !== undefined && one.openTrial !== task.trial) {
      one.openTrial = task.trial
      list.push({ t: clock.at(task.trial_since_us), kind: 'trial_start', trial: task.trial, world: task.world, block: task.block ?? null })
    }
    finish()
    return list
  }

  // ---- the status ----

  function momentOf(one: Own, us: number): number {
    if (!one.moments.has(us)) one.moments.set(us, clock.at(us))
    return one.moments.get(us)!
  }

  function endOf({ state, states = [], ended_by: by, reason = '' }: SessionStateData): Partial<SessionStatus> {
    const stopped = states.find(one => one.state === 'stopping')?.reason ?? reason, isAborted = state === 'aborted'
    // The launcher closes the program, but also a session of which the window has lost sight, and aborts one without a picture
    const byLauncher = /^the operator /.test(stopped) ? 'operator' : isAborted && IS_STIMULUS.test(reason) ? 'window' : 'program'
    const endedBy = by === 'scene' ? 'window' : by === 'launcher' ? byLauncher : by
    // Why a start came to nothing the page says in words of its own, by those of the runtime (failures.ts)
    if (isAborted && !states.some(one => one.state === 'running')) return { ...(endedBy && { endedBy }), error: inWords(reason) }
    const { text, mark, todo } = endWords(isAborted ? reason : stopped), ending = { ending: { mark, todo } }
    if (isAborted) return { ...(endedBy && { endedBy }), error: text, ...ending }
    if (by === 'task') return { endedBy, endReason: ENDS[/\((\w+)\)$/.exec(stopped)?.[1] ?? ''] ?? text }
    return endedBy === 'operator' || !stopped ? { ...(endedBy && { endedBy }) } : { ...(endedBy && { endedBy }), endReason: text, ...ending }
  }

  /** What an operator can do now. The runtime takes nothing before the session runs, and nothing once it is ending */
  function stepsOf(data: SessionStateData, { valve }: Telemetry, hasSettings: boolean): string[] {
    if (data.state !== 'running') return []
    return [...(valve?.available ? ['reward'] : []), 'teleport', 'freeze', 'display', ...(hasSettings ? ['set'] : []), 'run', 'note', 'mark', 'endSession']
  }

  function placeOf(one: Own, { pose }: Telemetry): SessionStatus['position'] {
    const track = one.track.filter(([t]) => clock.newest() - t < SPEED_MS), first = track[0], last = track.at(-1)
    const way = track.reduce((sum, row, i) => {
      const before = track[i - 1]
      return before && !isJump(before, row) ? sum + Math.hypot(row[1] - before[1], row[2] - before[2]) : sum
    }, 0)
    const { x = 0, z = 0, feet_y: y = 0, yaw: heading = 0 } = pose ?? {}
    return { x, z, y, heading, speed: first && last && last[0] > first[0] ? Math.round(10_000 * way / (last[0] - first[0])) / 10 : 0 }
  }

  /** What the experiment offers the operator, in the order of its file. Until somebody has read that nobody knows of any */
  function settingsOf({ variables = {}, waits = {} }: Partial<NonNullable<Telemetry['task']>> = {}, offers?: Offers): SessionStatus['settings'] {
    return (offers?.values ?? []).flatMap(({ name, setting }) => {
      const value = variables[name], waiting = waits[name]
      if (!setting || typeof value !== 'number') return []
      const { initial: _, ...how } = setting
      return [{ name, ...how, value, ...(typeof waiting === 'number' && { waiting }) }]
    })
  }

  /** What one reward is now: by the setting that says it, as it holds now, or as much as the task has given last */
  function rewardNow({ variables = {}, reward: given }: NonNullable<Telemetry['task']> | Record<string, never>, { reward, rewardSetting = '' }: Partial<Offers> = {}): SessionStatus['reward'] {
    const set = variables[rewardSetting]
    if (reward && typeof set === 'number') return reward.ul === undefined ? { ms: set } : { ul: set }
    return !given ? reward : 'duration_ms' in given ? { ms: given.duration_ms } : { ul: given.volume_ul }
  }

  function statusOf(one: Own, data: SessionStateData & { session: string }): SessionStatus {
    const { state, session: sessionId, experiment, states = [], telemetry = {}, scene, port, simulated, device: ball, rehearsal, driver = null } = data, { task, valve, water, water_limits: limits } = telemetry
    const unread = (telemetry.crc_errors ?? 0) + (telemetry.parse_errors ?? 0)
    const ran = states.find(entry => entry.state === 'running'), end = states.find(entry => entry.state === 'complete' || entry.state === 'aborted')
    const offers = offersNow(), settings = settingsOf(task, offers)
    const held = task?.held_by ?? [], black = task?.black_by ?? [], isOver = state === 'complete' || state === 'aborted'
    const reward = rewardNow(task ?? {}, offers)
    return {
      isV1: true,
      state: isOver ? state === 'complete' || ran ? 'ended' : 'failed' : ran ? 'running' : 'starting',
      sessionId,
      experiment: itsName || experiment ? `${itsName || experiment}.experiment.json` : '',
      ...(rehearsal && { rehearsal, driver }),
      ...(animal && { animal }),
      maze: null,
      start: null,
      startedAt: momentOf(one, (ran ?? states[0])?.t_us ?? 0),
      ...(end && { endedAt: momentOf(one, end.t_us) }),
      ...(isOver && endOf(data)),
      // An experiment without a task counts none, which is not to look like an animal that does nothing
      trials: offers?.hasTrials === false && !telemetry.trials ? null : telemetry.trials ?? 0,
      rewards: water?.rewards ?? telemetry.rewards_acknowledged ?? 0,
      manualRewards: water?.manual ?? 0,
      waterMs: water ? Math.round(water.open_us / 1000) : null,
      ...(water?.volume_ul !== undefined && { waterUl: water.volume_ul }),
      ...(water?.unmeasured && { waterUnmeasured: water.unmeasured }),
      ...(one.refused && { waterRefused: one.refused }),
      ...(one.cut && { waterCut: one.cut }),
      ...(one.unsure && { waterUnsure: one.unsure }),
      ...(limits && {
        waterLimits: { longestMs: ms(limits.longest_us), gapMs: ms(limits.gap_us), mostMs: ms(limits.most_us), leftMs: ms(limits.left_us), ...(limits.volumes_ul && { ul: limits.volumes_ul as [number, number] }) }
      }),
      ...(reward && { reward }),
      ...(one.lastTrialAt !== undefined && { lastTrialAt: one.lastTrialAt }),
      ...(one.lastRewardAt !== undefined && { lastRewardAt: one.lastRewardAt }),
      ...(telemetry.falls ? { falls: telemetry.falls } : {}),
      ...(telemetry.distance_cm !== undefined && { distance: telemetry.distance_cm }),
      samples: {
        count: telemetry.samples ?? 0, perSecond: telemetry.sample_rate_hz ?? 0, ageMs: telemetry.sample_age_us === undefined ? null : ms(telemetry.sample_age_us),
        ...(telemetry.samples_lost !== undefined && { lost: telemetry.samples_lost }), ...(unread > 0 && { unread })
      },
      ...(ball && { ball }),
      ...(simulated && !rehearsal && { simulated }), // in a rehearsal everything is
      isArmed: states.some(entry => entry.state === 'armed'),
      port: port ?? null,
      valve: valve ? { available: valve.available, ...(valve.reason && { reason: valve.reason }), ...(valve.may_be_open && { mayBeOpen: true }) } : { available: false },
      ...(folder && { dataFile: folder }),
      ...(telemetry.bytes_on_disk !== undefined && { dataBytes: telemetry.bytes_on_disk }),
      ...(one.unwritten.length && { unwritten: [...one.unwritten] }),
      ...(scene && { scene }),
      window: {
        connected: scene === 'loading' || scene === 'ready',
        ageMs: telemetry.pose_age_us === undefined ? null : ms(telemetry.pose_age_us),
        ...(telemetry.frame_rate_hz !== undefined && { fps: Math.round(10 * telemetry.frame_rate_hz) / 10 }),
        lateFrames: telemetry.late_frames ?? 0,
        warnings: telemetry.clock_check === 'fail' ? [one.clockWords || 'The frames do not keep time'] : [],
        picture: 'shown' // one that is lost ends the session
      },
      position: placeOf(one, telemetry),
      frozen: held.includes('operator'),
      blank: black.includes('operator'),
      steps: stepsOf(data, telemetry, settings.length > 0),
      ...(valve?.available && !reward && { whyNot: { reward: NO_SIZE } }),
      settings,
      actions: offers?.buttons.map(({ name, label }) => ({ name, label })) ?? [],
      ...(offers && { offers }),
      ...(task && { world: task.world, variables: task.variables ?? {}, heldBy: held, blackBy: black }),
      ...(task?.block !== undefined && { block: task.block }),
      ...(task?.state !== undefined && { taskState: task.state }),
      ...(task?.spawn !== undefined && { spawn: task.spawn }),
      ...(telemetry.licks && { licks: telemetry.licks })
    }
  }

  // ---- positions ----

  function timeOfPlace(one: Own, us: number): number {
    const at = clock.at(us), { us: before, t } = one.place ?? { us, t: at }, long = Math.max(0, us - before) / 1000, off = at - t - long
    const next = Math.abs(off) > SET_MS ? at : t + long + Math.max(-STRETCH * long, Math.min(off, STRETCH * long))
    one.place = { us, t: next }
    return Math.round(10 * next) / 10
  }

  function takePositions(one: Own, { positions = [] }: SessionStateData): News['positions'] {
    const runs: News['positions'] = []
    for (const { t_us, x, z, feet_y: y, yaw, trial = 0, world } of positions) {
      const row: PositionRow = [timeOfPlace(one, t_us), x, z, y, yaw, trial, world], last = runs.at(-1)
      if (last?.world === world) last.rows.push(row)
      else runs.push({ world, rows: [row] })
      one.track.push([t_us / 1000, x, z, y, yaw, trial, world])
    }
    while (one.track[0] && clock.newest() - one.track[0][0] >= SPEED_MS) one.track.shift()
    return runs
  }

  return {
    hears: clock.hears,
    read(data: SessionStateData): News {
      if (data.state === 'idle') return { status: null, isNew: false, events: [], positions: [], requests: [], licks: 0 }
      const isNew = own?.id !== data.session
      const one = own = isNew || !own ? begin(data.session) : own
      const positions = takePositions(one, data), requests = (data.events ?? []).flatMap(({ n, request }) => request && n > one.told ? [request] : [])
      const events = eventsOf(one, data) // before the status, which has when the last trial and the last reward were
      const { count = 0 } = data.telemetry?.licks ?? {}, licks = Math.max(0, count - (one.licks ?? count))
      one.licks = Math.max(count, one.licks ?? 0)
      return { status: statusOf(one, data), isNew, events, positions, requests, licks }
    }
  }
}
export type Reader = ReturnType<typeof createReader>

// The four cells beside the picture of a session, in words: what a start opens, the figures that one reads from across the room while it
// runs, and their sum at the end. Plain functions; a figure that nobody has told is null, and the page shows a dash.
import { median } from '../../console/charts.ts'
import { failureOf } from '../../console/failures.ts'
import { kindsOf, isTelling, percent, shareWords, tableOf, voidIn } from '../../console/outcomes.ts'
import { byHandAt, dryFrom, isDryAt, openSteps, pausedFor, valueOf } from '../../console/sums.ts'
import type { Alarm, Look } from '../../console/voice.ts'
import type { SeenSession, Status } from '../../console/watch.ts'
import { amissIn, waterLeft } from '../../console/waterLeft.ts'
import { amount, fileOf, folderOf, lasting, minutes, plural, since, timeOf, volume, water } from '../../console/words.ts'

export interface CellWords {
  key: string
  label: string
  value: string | number | null
  /** What else there is to say of it, across from its name */
  aside?: string
  isAsideWarned?: boolean
  more?: string
  /** What of `more` nobody shall miss: it stands before it */
  first?: string
  isFirstWarned?: boolean
  /** As parts/Cell.vue has them */
  tone?: '' | 'good' | 'warned' | 'bad' | 'now' | 'waits'
  sign?: string
  clock?: boolean
  share?: number
}
type Tone = CellWords['tone']

const UNCOUNTED = 'this experiment does not count them'
/** Water given by hand is news for so long, ms */
const NEWS_MS = 10_000
/** So long the Teensy usually takes to wake up, ms. The line along its cell tells the time, not that anything is done */
const WAKES_MS = 2000

/** Each pulse, in \u00b5l where the valve is calibrated; '' if nobody has added them up. One of which nobody has measured how long it was counts as long as it was to be */
function waterOf({ waterMs, waterUl, waterUnmeasured = 0 }: Status): string {
  if (waterUl !== undefined) return `${waterUnmeasured ? 'about ' : ''}${volume(waterUl)}`
  return waterMs === null ? '' : water(waterMs)
}
/** The backend goes on to count them while the water is shut off by hand: then it is no sum of what was given */
const sumOf = ({ status, dry }: SeenSession): string => `${waterOf(status)} ${dry.length ? 'counted' : 'of water'}`

/** Of the trials that have ended: they are in no share */
function voidOf({ tally = [] }: SeenSession): Partial<CellWords> {
  const count = voidIn(tally)
  return count ? { first: `${count} ${count === 1 ? 'does' : 'do'} not count`, isFirstWarned: true } : {}
}

function reward({ status }: SeenSession): string | null {
  const ms = valueOf(status, 'WATER_DURATION_MS')
  return status.isV1 ? status.reward ? amount(status.reward) : null : ms === undefined ? null : `${ms} ms`
}

/** Of a start: the screen ('Screen 2'), what somebody has seen when he looked, where the data will go, what one reward of an experiment of v1 is by its file, and since when the
 *  window is known to be there: in v1 with its pictures */
interface StartSeen { screen: string | null, look: Look | null, folder?: string | null, reward?: string | null, connectedAt: number | null, now: number }

/** What a start opens. A tick stands only at what the backend has told: the window, the first sample, the valve, the file */
export function startCells(session: SeenSession, seen: StartSeen): CellWords[] {
  const { status } = session, { screen, look, folder = null, connectedAt, now } = seen
  if (status.isV1) return startCellsOfV1(session, seen)
  const { rehearsal, driver, samples, valve, dataFile } = status, waits = connectedAt === null ? null : now - connectedAt
  const ball = (): Partial<CellWords> => {
    if (samples.count) return { tone: 'good', more: 'it sends its samples' }
    if (waits === null) return { tone: 'waits', more: 'then the Teensy wakes up' }
    return { tone: 'now', share: Math.min(1, Math.max(0, waits) / WAKES_MS), more: waits > 2 * WAKES_MS ? `asked ${lasting(waits)} ago, 2 s are usual` : 'the Teensy wakes up, about 2 s' }
  }
  const card = (): Partial<CellWords> => valve.available ? { tone: 'good', more: 'a reward; the valve answers' } : valve.reason ? { tone: 'warned', more: 'no valve answers' } : { tone: 'waits', more: 'a reward' }
  return [
    { key: 'Stimulus', label: 'Stimulus', value: screen, ...waits === null ? { tone: 'now', more: 'its window opens' } : { tone: 'good', more: 'its window is connected' } },
    { key: 'Ball', label: 'Ball', ...rehearsal ? { value: driver === 'walker' ? 'Walker' : 'Keys', more: 'no port is opened' } : { value: status.port ?? look?.port ?? null, ...ball() } },
    { key: 'Water', label: 'Water', value: reward(session), ...rehearsal ? { more: 'counted, not given' } : card() },
    { key: 'Data', label: 'Data', value: folderOf(dataFile) || folder, ...dataFile ? { tone: 'good', more: fileOf(dataFile) } : { tone: 'waits', more: 'a new file' } },
  ]
}

/** So long the frame clock tests itself before a session of v1 begins, ms (src/render/RenderHost.ts) */
const CHECKS_MS = 5000

/**
 * v1 starts a runtime for each session, which takes some seconds, and tells of itself then. That opens the ball, the valve and the files, all together.
 * The stimulus comes after them, and its frames are checked before anything moves
 */
function startCellsOfV1(session: SeenSession, { screen, look, folder = null, reward: asked = null, connectedAt, now }: StartSeen): CellWords[] {
  const { sessionId, isArmed = false, scene = 'absent', valve, dataFile, port, simulated = [], rehearsal, driver } = session.status, isUnreal = (role: string) => simulated.includes(role)
  const picture = (): Partial<CellWords> => {
    if (scene === 'gone') return { tone: 'bad', more: 'its window has gone' }
    if (!isArmed) return { tone: 'waits', more: 'once the rig is ready' }
    if (scene !== 'ready') return { tone: 'now', more: scene === 'absent' ? 'its window opens' : 'it loads its pictures' }
    return { tone: 'now', share: Math.min(1, Math.max(0, now - (connectedAt ?? now)) / CHECKS_MS), more: 'its frames are checked for 5 s' }
  }
  const opened = (isThere: boolean, more: string, none: string): Partial<CellWords> => {
    if (!sessionId) return { tone: 'waits', more: 'once its runtime is there' }
    return !isArmed ? { tone: 'now', more: 'it is being opened' } : isThere ? { tone: 'good', more } : { tone: 'warned', more: none }
  }
  return [
    { key: 'Stimulus', label: 'Stimulus', value: screen, ...picture() },
    { key: 'Ball', label: 'Ball', ...rehearsal ? { value: driver === 'walker' ? 'Walker' : 'Keys', more: 'no port is opened' } : isUnreal('motion') ? { value: 'Simulated', tone: 'warned', more: 'no ball is read' } : { value: port ?? look?.port ?? null, ...opened(true, 'it has answered', '') } },
    { key: 'Water', label: 'Water', value: reward(session) ?? asked, ...rehearsal ? { more: 'counted, not given' } : isUnreal('reward') ? { tone: 'warned', more: 'simulated: counted, not given' } : opened(valve.available, 'the valve has answered', 'no valve answers') },
    { key: 'Data', label: 'Data', value: folderOf(dataFile) || folder, ...dataFile ? { tone: 'good', more: fileOf(dataFile) } : { tone: 'waits', more: 'a new folder' } },
  ]
}

/** Which part is guilty of a start that came to nothing. The others were not opened; in a session of v1 they can have been, and are closed again */
export function failedCells(session: SeenSession, { screen, look, reward: asked = null }: Pick<StartSeen, 'screen' | 'look' | 'reward'>): CellWords[] {
  const { status, error } = session, { isV1 = false, rehearsal, dataFile } = status, port = status.port ?? look?.port ?? null
  // With the one that is missing among them somebody has looked before its cable came out
  const ports = look?.ports?.every(({ name }) => name !== port) ? look.ports : null, { part, value: how, more: why } = failureOf(error ?? '', port, ports)
  const cell = (key: string, own: typeof part, value: string | null, more: string): CellWords =>
    ({ key, label: key, ...part === own ? { value: value === null ? how : `${value} ${how}`, more: why, tone: 'bad' } : { value, more, tone: 'waits' } })
  // Without a session of its own the window has not come so far
  const window = isV1 ? 'closed' : status.sessionId ? 'its window shows the error; Close and Try again close it' : 'its window did not open', other = isV1 && !rehearsal ? 'closed' : 'not opened'
  const data = isV1 && dataFile ? cell('Data', 'data', folderOf(dataFile), fileOf(dataFile)) : cell('Data', 'data', null, isV1 ? 'no folder was made' : 'no file was made')
  return [cell('Stimulus', 'stimulus', screen, window), cell('Ball', 'port', port, other), cell('Water', 'water', reward(session) ?? asked, other), data]
}

/** '60 min', '1:30 min': how long an experiment of v1 lets a session last */
const planned = (s: number): string => s % 60 ? lasting(s * 1000) : `${s / 60} min`

/** What one reads from across the room. `at`: now, or when a session was heard of last of which nothing is heard */
export function runCells(session: SeenSession, alarms: readonly Alarm[], at: number): CellWords[] {
  const { status, trial, tally = [] } = session, { isV1, rehearsal, startedAt, trials, rewards, manualRewards, waterMs, lastRewardAt, falls = 0, offers, simulated } = status
  const paused = pausedFor(session, at) ?? 0, unknown = openSteps(session, 'reward').length
  const isShut = alarms.some(({ id }) => id === 'shut'), isDry = isShut || alarms.some(({ id }) => id === 'valve')
  const byHand = at - (byHandAt(session) ?? -Infinity), isNews = byHand >= 0 && byHand < NEWS_MS
  const given = (): Partial<CellWords> => {
    if (rewards === null) return { more: UNCOUNTED }
    if (isDry) return { more: 'nothing is given' }
    if (rehearsal) return { more: `counted, not given${manualRewards ? `; ${manualRewards} more by hand` : ''}` }
    // Of water that nobody has answered for it is not known whether it was given
    const hand = unknown ? `${manualRewards} by hand, ${unknown} unknown` : manualRewards ? `${manualRewards} more by hand` : ''
    if (simulated?.includes('reward')) return { first: 'simulated', isFirstWarned: true, more: `counted, not given${hand && `; ${hand}`}` }
    const sum = waterMs === null ? '' : unknown ? waterOf(status) : sumOf(session), amiss = amissIn(status)
    return amiss ? { first: amiss, isFirstWarned: true, more: [hand, waterOf(status)].filter(Boolean).join(', ') } : { first: hand, isFirstWarned: unknown > 0, more: sum }
  }
  /** That of the rig, for a session: it is seen before the water is gone */
  const left = isDry ? null : waterLeft(session)
  const ended = (): string => {
    if (trials === null) return UNCOUNTED
    const most = offers?.mostTrials ? `of ${offers.mostTrials}` : '', now = trial ? `trial ${trial.number} for ${lasting(at - trial.startedAt)}` : isV1 && trials ? 'between two trials' : ''
    return [most, now, falls ? plural(falls, 'fall') : ''].filter(Boolean).join(', ')
  }
  const last = (): Partial<CellWords> => {
    if (isShut) return { value: null, more: 'the water is shut off' }
    if (lastRewardAt && isDryAt(session, lastRewardAt)) return { value: null, more: 'none since the water is on again' }
    const value = lastRewardAt ? since(lastRewardAt, at) : null
    if (isNews) return { value, first: `water by hand ${lasting(byHand)} ago` }
    return { value, more: rewards === null ? 'this experiment does not tell' : lastRewardAt ? `it was at ${timeOf(lastRewardAt)}` : 'none yet' }
  }
  return [
    {
      key: 'time', label: rehearsal ? 'Rehearsal' : 'Time', value: since(startedAt, at), clock: true, sign: '', tone: rehearsal ? 'warned' : '',
      more: `${offers?.mostS ? `of ${planned(offers.mostS)}, ` : ''}since ${timeOf(startedAt, false)}${paused >= 1000 ? `, paused for ${lasting(paused)}` : ''}`,
    },
    { key: 'trials', label: 'Trials', value: trials, aside: shareWords(tally, kindsOf(tally, offers), status.block), ...voidOf(session), more: ended() },
    {
      key: 'rewards', label: 'Rewards', value: rewards, sign: '', tone: isDry ? 'warned' : '', ...given(),
      ...(left && { aside: left.rewards === null ? `${water(left.ms)} left` : left.rewards ? `water for ${left.rewards} more` : 'no water left', isAsideWarned: left.level > 0 }),
    },
    { key: 'since', label: 'Since the last reward', clock: true, value: null, ...last() },
  ]
}

/** Of a session that is over. One whose end lies before its start, because the clock was set back, has no figures that rest on its time */
export function sumCells(session: SeenSession): CellWords[] {
  const { status, trials: known, tally = [], endedAt, heardAt } = session, { rehearsal, startedAt, trials, rewards, manualRewards, waterMs, valve, offers, simulated } = status
  const end = endedAt ?? heardAt, lasted = end - startedAt, usual = median(known.map(({ durationS }) => durationS ?? 0)), tone: Tone = rehearsal ? 'warned' : '', shutAt = dryFrom(session)
  const given = (): Partial<CellWords> => {
    if (rewards === null) return { more: UNCOUNTED }
    if (rehearsal) return { more: 'counted, not given' }
    if (!valve.available && valve.reason) return { tone: 'warned', more: 'no valve: nothing was given' }
    if (shutAt !== null && shutAt <= startedAt) return { tone: 'warned', more: 'shut off by hand: nothing was given' }
    const hand = shutAt !== null ? `none since ${timeOf(shutAt, false)}` : manualRewards ? `${manualRewards} more by hand` : 'none by hand'
    const amiss = amissIn(status)
    if (simulated?.includes('reward')) return { tone: 'warned', more: 'simulated: counted, not given' }
    return { tone: shutAt === null ? '' : 'warned', ...(amiss && { first: amiss, isFirstWarned: true }), more: waterMs === null ? hand : `${hand}, ${sumOf(session)}` }
  }
  /** With what they have ended says more of a session than how long they were */
  const ends = (): string => {
    const kinds = kindsOf(tally, offers), { all } = tableOf(tally, kinds, 'block')
    if (isTelling(kinds) && all.trials) return kinds.flatMap(({ label }, i) => all.counts[i] ? [`${percent(all.counts[i], all.trials)} ${label}`] : []).join(', ')
    return usual === null ? '' : trials === 1 ? `it took ${usual.toFixed(1)} s` : `half of them under ${usual.toFixed(1)} s`
  }
  /** Whole seconds would make 0 s of the pulses of a valve calibration */
  const gap = lasted / (rewards ?? 0)
  return [
    { key: 'time', label: rehearsal ? 'Rehearsal' : 'Time', value: lasted < 0 ? null : minutes(lasted), sign: '', tone, more: trials === null || lasted < 0 ? '' : trials ? `a trial every ${(lasted / 1000 / trials).toFixed(1)} s` : 'no trial ended' },
    { key: 'trials', label: 'Trials', value: trials, ...voidOf(session), more: trials === null ? UNCOUNTED : ends() },
    { key: 'rewards', label: 'Rewards', value: rewards, sign: '', ...given() },
    { key: 'rate', label: 'Rewards a minute', value: rewards === null || lasted < 1000 ? null : (rewards / lasted * 60_000).toFixed(1), more: rewards && lasted > 0 ? `one every ${gap < 10_000 ? `${(gap / 1000).toFixed(1)} s` : lasting(gap)}` : '' },
  ]
}

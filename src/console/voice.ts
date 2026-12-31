// How things stand, in words: the state of the session or the worst that is wrong with it, what to do about it, and the
// facts it rests on. The same words on the page of the experiments, in the band of the serial monitor and in the title
// of the window. Plain functions of what src/console/watch.ts has seen, what a person has done to the page, and the
// time of the day.
//
//   const state = { ...watch.see(store, now), known, asking, closing, note, tries, backend, cancelledAt, chosen, look }
//   const alarms = alarmsOf(state, now), voice = voiceOf(state, alarms, now)
//   document.title = titleOf(state, voice, now)
//
//   alarmsOf    what is wrong with the session, the worst first: { id, level, part, tone, text, why, behind, short, act }.
//               The valve that may be open stands before everything else, and nothing makes it small but its `act`
//   worstOf     the one that has the voice line: the first red one, or else the first that nobody has seen yet
//   voiceOf     the voice line: { tone, sign, text, why, id, act }. With a `why` it has no room for the name beside it
//   canBeSmall  whether the page offers "Seen, show it small". That sets known[voice.id] = alarm.level: the alarm is then
//               told by the facts alone, until it gets worse or comes once more. No red one can be made small. `known` is
//               of one session: it is empty again when another one begins
//   titleOf     the title of the window, which the task bar shows, too
//   partsOf     the facts of a session that runs, { part, name, text, tone }: what is wrong comes first
//   startFacts, sumFacts, restFacts   the line of facts while it starts, of a session that is over, and of a choice at
//               rest: { text, tone, tip, gives }, where `gives` is one that may be cut short. countFact is what came of
//               one that is over
//   verdictOf   (session, waterShutAt) the worst that happened in a session that is over, or null: { tone, text, why,
//               mark }. The kept record and the list of sessions have it as { tone, text: mark }
//   signOf      the icon of a voice line, '' for none; hasPort whether the port of a look is there; nextOf what was
//               prepared for the next animal while a session runs; clockWords a warning of the clock of the stimulus
//
// An `act` is a button: { label, run, tip, kind, keys }, where `run` is 'water-shut', 'water-on' or 'show-stimulus'.
// Where the backend tells nothing, the words say so or leave it out; no figure is made up.
import type { IconName } from '../ui/icons.ts'
import { inWords } from './alarmWords.ts'
import { simulatedWords } from './designStart.ts'
import { failureOf, isDiskFull, isPortLost, oneLine, valveTrouble, warningOf } from './failures.ts'
import { KEYS } from './keys.ts'
import type { SessionEvent } from './sessionLink.js'
import { dryFrom, gainOf, isEnding, pausedFor, pausesOf, slowOf } from './sums.ts'
import type { Gain } from './sums.ts'
import { VALVE_MAY_BE_OPEN } from './watch.ts'
import type { Fault, FaultId, Seen, SeenSession, Slow, SlowSpan, Status } from './watch.ts'
import { refusedIn, waterLeft } from './waterLeft.ts'
import { capital, dayWords, lasting, listed, lower, megabytes, metres, plural, since, timeOf, times, when } from './words.ts'
import type { Port } from './words.ts'

export type Tone = 'plain' | 'good' | 'paused' | 'warned' | 'bad'
export type PartId = 'stimulus' | 'ball' | 'water' | 'data' | 'backend'
export interface Act { label: string, run: 'water-shut' | 'water-on' | 'show-stimulus', tip?: string, kind?: 'primary', keys?: string }
export interface Alarm {
  id: string
  /** How bad it is: seen at one level, it is told again at a higher one */
  level: number
  part: PartId | null
  tone: 'warned' | 'bad'
  text: string
  why: string
  /** How it stands behind the word Paused or Rehearsal, if not as its text */
  behind?: string
  /** For the fact of its part. Without one the fact says nothing of it */
  short?: string
  act?: Act
  /** It is over, and stays only until somebody has seen it */
  isOver?: boolean
  /** In v1 the alarms of one tone stand by this, the least first: a valve before the ball, the ball before lost samples, late frames, the disk */
  rank?: number
}
export interface Voice {
  tone: Tone
  /** The icon, if it is not that of the tone; '' for none */
  sign?: IconName | ''
  text: string
  why?: string
  id?: string
  behind?: string
  short?: string
  act?: Act
  /** It is a question */
  asks?: boolean
  /** It says what always holds here, and is no warning */
  isPlain?: boolean
}
export interface Fact {
  text: string
  tone?: 'bad' | 'warned'
  tip?: string
  /** It may be cut short, to a few words or wholly */
  gives?: 'way' | 'wholly'
}
export interface Verdict extends Voice { tone: 'warned' | 'bad', mark: string }

/** What is chosen in the list: an entry of the library, a maze that none of them uses, or an example in code */
export interface Chosen {
  kind: 'experiment' | 'tool' | 'maze' | 'example'
  id: string
  name: string
  about: string
  /** Of an experiment: null if there is none of that name. `floor`: '40 × 200 cm' */
  maze?: { name: string, floor: string } | null
  /** Of an experiment of v1, which has worlds of its own and no maze */
  design?: { worlds: readonly string[] } | null
  isImported?: boolean
  /** Why it cannot run; '' if it can. And how many errors its maze has all the same */
  problem?: string
  errors?: number
  /** What has changed since its last rehearsal, as in 'The maze has changed'; '' if nothing has */
  changedSince?: string
  /** What somebody has to say before it can run, as in 'Which animal?'; '' if nothing is missing */
  asks?: string
}
/** What a look at the rig says before a start, which opens nothing. null: nobody can tell */
export interface Look {
  port: string | null
  ports: readonly Port[] | null
  /** Whether a file can be written into the folder of the data. Not without its disk, into a full one, or where Windows forbids it */
  canWrite: boolean | null
  // Of v1, by its rig file:
  /** There is none, or it cannot be used: then nothing else is known of the rig. `isOfPort`: another port for the ball mends it, and no other file */
  trouble?: { tone: 'warned' | 'bad', text: string, why: string, isOfPort?: boolean } | null
  /** The ball is only simulated, and needs no port */
  isPretended?: boolean
  /** The disk has less room than a session needs to begin */
  isFull?: boolean
  /** The rig would refuse every reward that the experiment asks for */
  isDry?: boolean
}

/** What a page knows of itself. What it leaves out is not said */
export interface WindowState extends Partial<Omit<Seen, 'session' | 'valveOpen'>> {
  session: SeenSession | null
  /** The valve may be open. 'flush', 'test': since its line was flushed, or it was tested, and not since a session */
  valveOpen?: Seen['valveOpen'] | 'flush' | 'test'
  /** The warnings that somebody has seen, by their ids: how bad each was then */
  known?: Readonly<Record<string, number>>
  /** It is asked whether to end the session, from a button or by the X of the window */
  asking?: '' | 'button' | 'window'
  /** The end was asked for, and is on its way */
  closing?: object | null
  /** What stands in the field of the note */
  note?: string | null
  /** How often a start has failed for the same reason, and when last */
  tries?: { count: number, at: number } | null
  /** false once the backend has not answered for a while */
  backend?: boolean
  /** When a start was cancelled */
  cancelledAt?: number | null
  chosen?: Chosen | null
  look?: Look | null
}

export const isRunning = ({ session }: Pick<WindowState, 'session'>): boolean => session?.state === 'running' || session?.state === 'lost'
/** Which program runs the session and tells of it */
const tellerOf = ({ status }: Pick<SeenSession, 'status'>): string => status.isV1 ? 'rig runtime' : 'backend'

// ---- the rate of the stimulus ----

const gainWords = ({ percent, slow }: Gain, verb = 'moves') => `the maze ${verb} ${percent} % too ${slow ? 'slowly' : 'fast'}`

/** The clock of the stimulus (src/utils/frameClock.js) speaks of the VR gain; here it is what the maze does */
export function clockWords(text: string): string {
  const rate = Number(/^Frames run at ([\d.]+) Hz, not/.exec(text)?.[1]) || 60 * Number(/VR gain is ([\d.]+)x/.exec(text)?.[1])
  const gain = Number.isFinite(rate) ? gainOf(rate) : null
  return gain ? `Stimulus at ${Math.round(rate * 10) / 10} frames/s: ${gainWords(gain)}` : text
}
const IS_CLOCK = /VR gain is|display refreshes at|paced by the primary display/

/** What helps: a screen with another rate has to be set, and a stimulus that cannot keep up needs the computer for itself */
function gainAdvice({ spoilt }: Gain, warnings: readonly string[]): string {
  const isScreen = warnings.some(text => /^Frames run at [\d.]+ Hz, not/.test(text)) && !warnings.some(text => text.includes('but the display refreshes at'))
  if (isScreen) return `Its screen does not run at 60 Hz: set that in Windows${spoilt ? ', or end the session' : ''}.`
  return spoilt ? 'Close other programs, or end the session.' : 'Close other programs, wake every screen.'
}

// ---- what is wrong ----

const sentence = (text: string): string => /[.!?]$/.test(text) ? text : `${text}.`

/** A frame that came late an hour ago is no news, ms */
const MINUTE_MS = 60_000
/** Usually a session runs 2.5 s after the backend was asked for it. The stimulus window waits for 30 s */
const LATE_START_MS = 6000, GIVEN_UP_MS = 30_000
/** One of v1 takes some ten seconds: it starts a runtime of its own, and checks the frame clock for five */
const LATE_START_V1_MS = 20_000
const CANCELLED_MS = 4000
/** Between the last sample and the warning that the port has gone there is no more than this */
const LOST_MS = 3000

/** The letter of the disk of a file, for a question */
const diskOf = (file = ''): string | undefined => /^[A-Za-z]:/.exec(file)?.[0]

/** For a stimulus that the animal does not see */
const SHOW: Act = { label: 'Show the stimulus', run: 'show-stimulus', kind: 'primary', keys: KEYS.run, tip: 'Alt Tab does the same, and brings this window back' }

/** What a red alarm leaves behind when it is over, until somebody has seen it: a loose cable comes and goes */
const BACK: ReadonlyArray<{ id: FaultId, part: PartId, text: string, what(last: Fault, count: number, isRehearsal: boolean): string }> = [
  {
    id: 'samples', part: 'ball', text: 'Samples are back',
    what: ({ t, lastsMs }, count, isRehearsal) =>
      `${count > 1 ? `${count} gaps so far, the last of` : 'None came for'} ${lasting(lastsMs)} at ${timeOf(t)}.${isRehearsal ? '' : ' Look at the cable of the ball.'}`
  },
  { id: 'window', part: 'stimulus', text: 'The stimulus is back', what: ({ t, lastsMs }) => `It stood still for ${lasting(lastsMs)} at ${timeOf(t)}, and no trial could end.` },
  {
    id: 'picture', part: 'stimulus', text: 'The stimulus is back',
    what: ({ t, lastsMs }, count) => `It was black ${count > 1 ? `${times(count)}, last ` : ''}for ${lasting(lastsMs)} at ${timeOf(t)}, and trials went on meanwhile.`
  },
  { id: 'data', part: 'data', text: 'Data is written again', what: ({ t, lastsMs }) => `The file did not grow for ${lasting(lastsMs)} from ${timeOf(t)} on.` },
  { id: 'news', part: 'backend', text: 'The backend is back', what: ({ t, lastsMs }) => `Nothing was heard of it for ${lasting(lastsMs)} at ${timeOf(t)}.` }
]

/** Those of v1 of which that holds always, by their codes (alarmWords.ts) */
const TOLD_ANYWAY: ReadonlySet<unknown> = new Set(['BALL_SILENT', 'BALL_LOST', 'DATA_LOST', 'FRAME_CLOCK'])

/** The times in which the rate of the stimulus has spoilt the data */
const spoiltIn = ({ slow }: SeenSession) => slow?.spans.filter(({ fps }) => gainOf(fps)?.spoilt) ?? []

/**
 * Rewards of the task that did not work, as the last time that began: in which trial, how many trials have ended without
 * one since, and in which one they worked again. `count`: how often it has begun. Water by hand says nothing of them, as
 * the task may be to blame
 */
interface Failed { trial: number, reason: string, trials: number, until: number | null, count: number }
function failedRewards({ events }: SeenSession): Failed | null {
  let failed: Failed | null = null, count = 0
  for (const { kind, trial, text, manual, rewarded } of [...events].reverse()) {
    if (!failed || failed.until !== null) {
      const reason = kind === 'warning' && /^Water delivery error: ([^]+)/.exec(text)?.[1]
      if (reason) failed = { trial, reason, trials: 0, until: null, count: ++count }
    } else if (kind === 'reward' && !manual) failed.until = trial
    else if (kind === 'trial_end' && !rewarded) failed.trials++
  }
  return failed
}
const troubleOf = ({ reason }: Failed): string => valveTrouble(reason) || sentence(capital(oneLine(reason)))
const failedWords = ({ trial, until }: Failed): string =>
  until === null ? `no reward worked from trial ${trial} on` : until - 1 > trial ? `no reward worked from trial ${trial} to ${until - 1}` : `the reward of trial ${trial} failed`

/** Warnings that an alarm or a fact tells already */
function isToldElsewhere({ text, t, code }: SessionEvent, faults: readonly Fault[], now: number): boolean {
  if (code === 'PICTURE_LOST') return true
  if (VALVE_MAY_BE_OPEN.test(text) || IS_CLOCK.test(text)) return true
  // Without a valve the backend says so at the end of each trial as well
  if (/^DAQ not available|^Water delivery (?:failed$|error: )/.test(text)) return true
  // The port has gone: that no samples come is known a second or two later
  return isPortLost(text) && (now - t < LOST_MS || faults.some(fault => fault.id === 'samples' && t > fault.t - LOST_MS && t <= fault.t + fault.lastsMs))
}

/**
 * A warning of the experiment or the backend: its first words are the title. One that comes again and again is one
 * alarm, and the newest of `those` is the first
 */
function toldBy(those: readonly SessionEvent[]): Alarm {
  const { t, trial, text: told, title, todo, rank } = those[0]!, text = warningOf(told), count = those.length
  const [, head, rest] = /^(.{6,38}?)[:;.,] +(.+)$/.exec(text) ?? [], isShort = text.length <= 38
  const at = `Told ${count > 1 ? `${times(count)}, last ` : ''}at ${timeOf(t)}${trial ? `, in trial ${trial}` : ''}.`
  // The rig runtime of v1 has a name for each of its alarms, and what to do about it (alarmWords.ts), which some sentences say themselves
  if (title) return { id: `told ${keyOf(title)}`, level: count, part: null, tone: 'warned', text: title, why: `${sentence(text)} ${text.endsWith(todo ?? '') ? '' : `${sentence(todo)} `}${at}`, rank: 10 * (rank ?? 5) }
  return {
    id: `told ${keyOf(told)}`, level: count, part: null, tone: 'warned', behind: 'a warning',
    text: isShort ? text.replace(/\.$/, '') : head ?? `A warning at ${timeOf(t, false)}`,
    why: isShort ? at : `${sentence(head ? capital(rest!) : text)} ${at}`
  }
}
/** The same warning with other figures in it is the same warning */
const keyOf = (text: string) => text.replace(/0x\w+|[\d.]+/g, '')

/** Rewards that the rig of v1 has refused, and the water that it still gives in this session */
function waterAlarms(session: SeenSession): Alarm[] {
  const refused = refusedIn(session), left = waterLeft(session), list: Alarm[] = [], { reward, waterLimits: limits } = session.status
  if (refused && refused.until === null) {
    const { count, all, trial, title, todo } = refused, isMany = count > 1
    list.push({
      id: 'refused', level: count, part: 'water', tone: isMany ? 'bad' : 'warned', rank: isMany ? 15 : 0, text: title, short: `${all} refused`,
      why: `${isMany ? `${count} rewards were refused one after the other${trial ? `, from trial ${trial} on` : ''}, and the animal runs for nothing` : `A reward was refused${trial ? ` in trial ${trial}` : ''}`}. ${sentence(todo)}`
    })
  } else if (refused) {
    list.push({ id: 'refused', level: refused.all, part: 'water', tone: 'warned', rank: 0, text: 'Rewards work again', why: `${plural(refused.all, 'reward')} ${refused.all === 1 ? 'was' : 'were'} refused: ${lower(refused.title)}.`, isOver: true })
  }
  // As after a change of its setting: nobody is to learn it from the next trial that the animal does well
  if (refused?.until !== null && limits && reward?.ms !== undefined && reward.ms > limits.longestMs) {
    list.push({
      id: 'too long', level: 0, part: 'water', tone: 'warned', rank: 0, text: 'The reward is too long', short: 'none for the next trial',
      why: `The rig gives ${limits.longestMs} ms at most at a time, and would refuse the next reward of ${reward.ms} ms. Make it shorter, or the animal runs for nothing.`
    })
  }
  // That it is used up the refusals say as soon as there is one
  if (left && !(left.level === 3 && refused?.until === null)) {
    const { ms, rewards, level } = left, isOut = level === 3
    list.push({
      id: 'water left', level, part: 'water', tone: isOut ? 'bad' : 'warned', rank: isOut ? 15 : 1, text: isOut ? 'The water is used up' : 'Little water left', short: rewards === null ? `${(ms / 1000).toFixed(1)} s left` : `${plural(rewards, 'reward')} left`,
      why: isOut ? 'The rig refuses the next reward. End the session: the rig file says how much water there may be in one (safety.reward.maxTotalMsPerSession).'
        : `The valve may open for ${(ms / 1000).toFixed(1)} s more in this session${rewards === null ? '' : `, which is ${plural(rewards, 'reward')}`}. Then the rig refuses them: end the session in time.`
    })
  }
  return list
}

export function alarmsOf(state: WindowState, now: number): Alarm[] {
  const { session, waterShutAt = null, valveOpen = false, valveClosedAt = null } = state, list: Alarm[] = []
  const bad = (one: Omit<Alarm, 'tone' | 'level'>) => { list.push({ tone: 'bad', level: 0, ...one }) }
  const warn = (one: Omit<Alarm, 'tone' | 'level'> & { level?: number }) => { list.push({ tone: 'warned', level: 0, ...one }) }
  if (!session) return list
  const { status, heardAt } = session, { window: stimulus, valve, port, isV1 = false, rehearsal: isRehearsal = false } = status, its = tellerOf(session)

  // Before everything else, also after the end: somebody has to run
  if ((valve.mayBeOpen || valveOpen) && !waterShutAt) {
    bad({
      id: 'valve-open', part: 'water', text: 'The valve may be open', short: 'may be open',
      why: `Shut off the water by hand now. The ${valve.mayBeOpen ? its : 'last session'} could not close the valve.`,
      act: { label: 'I have shut off the water', run: 'water-shut', tip: `${session.whyNot.note ? '' : 'It is written into the record. '}The alarm stays small until you turn it on again` }
    })
  }
  if (!isRunning(state)) return list
  if (session.state === 'lost') {
    const water = valve.available && !isRehearsal && !waterShutAt ? 'shut off the water by hand, then ' : ''
    bad({
      id: 'news', part: 'backend', text: `No news for ${lasting(now - heardAt)}`, short: `last heard at ${timeOf(heardAt)}`,
      why: `What stands here is old. If the ${its} does not come back, ${water}end the ${isRehearsal ? 'rehearsal' : 'session'}.`
    })
    return list
  }

  const faults = session.alarms(now), going = (id: FaultId) => faults.find(fault => fault.id === id && !fault.over)
  const again = `End the ${isRehearsal ? 'rehearsal' : 'session'} and start again.`
  // As bad as the valve: the animal goes on running for water, and sees nothing
  const black = going('picture')
  if (black && stimulus.connected) {
    bad({
      id: 'picture', part: 'stimulus', text: 'The stimulus is black', short: `black since ${timeOf(black.t)}`,
      why: `Its window has lost its picture, while trials${isRehearsal ? '' : ' and water'} go on. If it stays black, ${lower(again)}`
    })
  }
  if (!stimulus.connected && !isEnding(session)) {
    bad({ id: 'closed', part: 'stimulus', text: 'The stimulus window is closed', why: `The animal sees no maze, and no trial can end. ${again}`, short: 'window closed' })
  }
  if (going('minimised')) {
    bad({
      id: 'minimised', part: 'stimulus', text: 'Stimulus minimised', short: 'minimised', act: SHOW,
      why: 'The animal does not see it, and the ball hardly moves the animal: a minimised window draws one frame a second or none.'
    })
  }
  const silent = going('samples'), frozen = going('window'), stuck = going('data')
  if (silent) {
    const isLost = session.events.some(({ kind, text, t, code }) => kind === 'warning' && t > silent.t - LOST_MS && (code === 'BALL_LOST' || isPortLost(text)))
    const cable = isLost ? `${port ?? 'Its port'} is gone. Put its cable in, then end the session and start again.` : isV1 ? `Check the cable of the ball${port ? ` on ${port}` : ''}.`
      : `Check the USB cable and the Teensy${port ? ` on ${port}` : ''}.`
    bad({
      id: 'samples', part: 'ball', rank: 10, text: `No samples for ${lasting(silent.lastsMs)}`, short: `no samples since ${timeOf(silent.t)}`,
      why: isRehearsal ? `Nothing moves the animal any more. ${again}` : `The ball no longer moves the animal${isV1 ? ', and the task waits' : ''}. ${cable}`
    })
  }
  if (frozen && stimulus.connected) {
    bad({
      id: 'window', part: 'stimulus', text: `Stimulus frozen for ${lasting(frozen.lastsMs)}`, short: `frozen since ${timeOf(frozen.t)}`,
      why: `The animal sees the last picture, and no trial can end. ${isV1 ? 'If it does not go on, the session ends by itself.' : again}`
    })
  }
  // The backend says at once that there is no room. That the file does not grow shows later
  const full = session.events.find(({ kind, text, t }) => kind === 'warning' && isDiskFull(text) && t > (session.grewAt ?? Infinity))
  if (full) {
    bad({
      id: 'data', part: 'data', text: 'The disk is full', short: `disk full since ${timeOf(full.t)}`,
      why: `What is not written is lost, and no trial can end. Make room on ${diskOf(status.dataFile) ?? 'its disk'}.`
    })
  } else if (stuck) {
    bad({
      id: 'data', part: 'data', text: `No data written for ${lasting(stuck.lastsMs)}`, short: `not growing since ${timeOf(stuck.t)}`,
      why: `Is the disk full, or ${diskOf(status.dataFile) ?? 'the folder'} gone? What is not written is lost.`
    })
  }
  const { unwritten = [] } = status
  if (unwritten[0]) {
    // By the name of the file its reason follows
    const isFull = /: the disk is full$/.test(unwritten[0]), more = unwritten.length > 1 ? `, and so it is with ${unwritten.length - 1} more` : '', disk = diskOf(status.dataFile) ?? 'its disk'
    bad({
      id: 'unwritten', part: 'data', rank: 40, text: isFull ? 'The disk is full' : 'Data is being lost', short: 'not all is written',
      why: `${unwritten[0]}${more}. What is not written is lost. ${isFull ? `Make room on ${disk}, then ${lower(again)}` : again}`
    })
  }
  if (going('covered')) {
    warn({ id: 'covered', part: 'stimulus', text: 'Stimulus covered', short: 'covered', why: 'A window of three-maze lies over it, and the animal sees that.', act: SHOW })
  }
  const gain = session.slow?.isOn ? gainOf(stimulus.fps) : null
  if (gain) {
    const one = {
      id: 'gain', level: Math.floor(gain.percent / 2), part: 'stimulus' as const, text: gain.slow ? 'Stimulus too slow' : 'Stimulus too fast',
      why: `${capital(gainWords(gain))}. ${gainAdvice(gain, stimulus.warnings)}`, short: `${stimulus.fps} frames/s`
    }
    if (gain.spoilt) bad(one)
    else warn(one)
  }
  if (isV1 && !waterShutAt && valve.available) list.push(...waterAlarms(session))
  // Whoever has shut off the water knows that none comes
  const failed = waterShutAt ? null : failedRewards(session)
  if (failed?.until === null) {
    const { trial, trials, count } = failed, one = {
      id: 'reward', level: count, part: 'water' as const, text: 'Rewards fail', short: `failed in trial ${trial}`,
      why: `That of trial ${trial} did not work${trials > 1 ? ', and none has since' : ''}. ${troubleOf(failed)}${trials > 1 ? ` ${again}` : ''}`
    }
    // One can fail. If the next one does as well, the animal runs for nothing until somebody comes
    if (trials > 1) bad(one)
    else warn(one)
  } else if (failed) {
    warn({ id: 'reward', level: failed.count, part: 'water', text: 'Rewards work again', why: `${capital(failedWords(failed))}.`, isOver: true })
  }
  // Not to be taken for a session with an animal: nothing else would tell
  const unreal = simulatedWords(status.simulated)
  if (unreal) warn({ id: 'simulated', part: null, text: unreal.text, behind: 'simulated', why: `${unreal.why}.` })
  if (!valve.available && valve.reason) {
    const trouble = valveTrouble(valve.reason)
    warn({
      id: 'valve', part: 'water', text: 'Running without water', behind: 'no water', short: 'no valve',
      why: ['Trials are counted and recorded, but nothing is given.', trouble || (isV1 && sentence(inWords(valve.reason))), !isV1 && 'The card is looked for only at a start.'].filter(Boolean).join(' ')
    })
  }
  if (waterShutAt) {
    const at = timeOf(waterShutAt, false)
    warn({
      id: 'shut', part: 'water', text: 'Running without water', behind: 'no water', short: `shut off at ${at}`,
      why: valveClosedAt === null ? `Somebody has shut it off by hand at ${at}, because the valve may be open.`
        : `Somebody has shut it off by hand at ${at}. The ${its} could close the valve at ${timeOf(valveClosedAt, false)}: turn the water on again.`,
      act: { label: 'I have turned it on again', run: 'water-on' }
    })
  }
  const spoilt = spoiltIn(session), last = spoilt.at(-1)
  if (last?.to) {
    warn({
      id: 'gain back', level: spoilt.length, part: 'stimulus', isOver: true, text: 'Stimulus right again',
      why: `${capital(gainWords(gainOf(last.fps)!, 'moved'))} for ${lasting(last.to - last.from)} from ${timeOf(last.from)} on. The data of that time are spoilt.`
    })
  }
  for (const { id, part, text, what } of BACK) {
    const those = faults.filter(fault => fault.id === id && fault.over)
    if (!those.length || going(id)) continue
    warn({
      id: `${id} back`, level: those.length, part, text: id === 'news' ? `The ${its} is back` : text, why: what(those.at(-1)!, those.length, isRehearsal), isOver: true,
      ...(id === 'samples' && { short: `${Math.round(status.samples.perSecond)} samples/s, ${plural(those.length, 'gap')}` })
    })
  }
  const { lost, unread = 0, perSecond } = status.samples, missing = lost ?? unread // of which one knows at least these
  if (missing) {
    warn({
      id: 'lost', level: String(missing).length, part: 'ball', rank: 20, text: 'Samples were lost', short: `${Math.round(perSecond)} samples/s, ${missing} lost`,
      why: `${plural(missing, 'sample')} of the ball ${lost === undefined ? 'could not be read' : 'never came'}: what it turned meanwhile is missing. Look at its cable.`
    })
  }
  for (const text of gain ? [] : new Set(stimulus.warnings)) {
    warn({
      id: `clock ${keyOf(text)}`, part: 'stimulus', text: isV1 ? 'Frames out of time' : 'Stimulus clock', behind: 'the clock warns',
      // In v1 no frame moves the animal
      why: isV1 ? `${sentence(text)} Close other programs, and wake every screen. The ball moves the animal all the same.` : clockWords(text),
      short: stimulus.fps === undefined ? 'its clock warns' : `${stimulus.fps} frames/s, clock warns`
    })
  }
  // What the experiment or the backend warns of stays until somebody has seen it
  const told = new Map<string, SessionEvent[]>()
  for (const event of session.events) {
    if (event.kind !== 'warning' || TOLD_ANYWAY.has(event.code) || (isV1 && event.code === 'NO_WATER' && !event.byHand) || isToldElsewhere(event, faults, now) || (full && isDiskFull(event.text))) continue
    const key = keyOf(event.text), those = told.get(key)
    if (those) those.push(event)
    else told.set(key, [event])
  }
  list.push(...[...told.values()].map(toldBy))
  // In v0.3 they stand in the order in which they are looked for
  if (isV1) list.sort((a, b) => (a.rank ?? RANKS[a.part ?? '']!) - (b.rank ?? RANKS[b.part ?? '']!))
  return [...list.filter(({ tone }) => tone === 'bad'), ...list.filter(({ tone }) => tone === 'warned')]
}
/** Of an alarm that has none of its own, by the part of the session that it is about */
const RANKS: Record<PartId | '', number> = { water: 0, backend: 5, ball: 10, stimulus: 30, data: 40, '': 50 }

const isSeen = ({ id, level }: Alarm, known: WindowState['known'] = {}): boolean => known[id] !== undefined && known[id] >= level
export const worstOf = (alarms: readonly Alarm[], known?: WindowState['known']): Alarm | null =>
  alarms.find(({ tone }) => tone === 'bad') ?? alarms.find(one => !isSeen(one, known)) ?? null

// ---- what is to be said of a session that is over ----

/** So long that it counts: longer than 10 s, and than a hundredth of the session */
const isMuch = (ms: number, { status, endedAt, heardAt }: SeenSession, least = 10_000, share = 0.01): boolean =>
  ms > Math.max(least, share * ((endedAt ?? heardAt) - status.startedAt))
/**
 * How the rate of the stimulus was wrong: in the time that it has spoilt, or if that was short in all the time in which
 * it was off. One hitch in each of its counts, two or three in a row, looks like a wrong rate of 10 or 15 s and is none:
 * times no longer than that have to make a tenth of the session
 */
function slowIn(session: SeenSession, end: number): Slow | null {
  const told = (spans: readonly SlowSpan[], hitchesMs: number) => {
    const slow = slowOf(spans, end), isLong = spans.some(({ from, to }) => (to ?? end) - from > hitchesMs)
    return slow && isMuch(slow.lastsMs, session, hitchesMs, isLong ? 0.01 : 0.1) ? slow : null
  }
  // A hitch that spoils a count is half a second long, and three such in a row are more than that
  return told(spoiltIn(session), 12_000) ?? told(session.slow?.spans ?? [], 17_000)
}

export function verdictOf(session: SeenSession, waterShutAt: number | null = null): Verdict | null {
  const { status, endedAt, endedBy, heardAt, isRecord, mark } = session, { valve, rehearsal } = status, end = endedAt ?? heardAt
  if (isRecord && mark) return { tone: mark.tone, text: `Ended, ${mark.text}`.replace('Ended, ended', 'Ended'), why: mark.why || 'So it stands in the record of this session.', mark: mark.text }
  if (isRecord && endedBy !== 'window') return endedBy ? null : { tone: 'warned', text: 'Its end was not seen', why: `The figures are those of ${timeOf(end, false)}, when it was heard of last.`, mark: 'end not seen' }
  const faults = session.alarms(end), last = (id: FaultId) => faults.find(fault => fault.id === id && !fault.over), none = faults.filter(({ id }) => id === 'samples')
  if (valve.mayBeOpen && !waterShutAt) {
    return {
      tone: 'bad', id: 'valve-open', text: 'The valve may be open', why: 'Shut off the water by hand now. The session is over, but the valve could not be closed.',
      mark: 'valve may be open', act: { label: 'I have shut off the water', run: 'water-shut' }
    }
  }
  const { isV1 = false, ending } = status
  if (isV1 && status.error && endedBy !== 'operator' && endedBy !== 'unknown') {
    return {
      tone: 'bad', text: `Ended by itself at ${timeOf(end, false)}`, mark: ending?.mark ?? 'ended by itself',
      why: [sentence(oneLine(status.error)), ending?.todo && sentence(ending.todo), 'What was recorded until then is there.'].filter(Boolean).join(' ')
    }
  }
  const stuck = last('data'), frozen = last('window'), isCut = session.events.some(({ kind, text }) => kind === 'warning' && /^Error closing data file/.test(text))
  const missing = stuck ? `Nothing was written after ${timeOf(stuck.t)}.` : isCut ? 'The file could not be closed, and its last rows are missing.' : ''
  // With a backend that was shut down the program ends. That it has told the end says that it has closed the valve and the file
  if (endedBy === 'window' || (endedBy === 'unknown' && status.state === 'ended')) {
    return {
      tone: 'bad', text: `Ended by itself at ${timeOf(end, false)}`, mark: 'ended by itself',
      why: `The ${endedBy === 'window' ? 'stimulus window was closed' : 'backend was shut down'}. ${missing || (status.dataFile ? 'The data file is complete until then.' : '')}`.trim()
    }
  }
  if (endedBy === 'unknown') {
    return {
      tone: 'bad', text: `Ended, ${tellerOf(session)} lost at ${timeOf(last('news')?.t ?? end, false)}`, mark: isV1 ? 'runtime lost' : 'backend lost',
      why: `What happened after that is not known here.${valve.available && !rehearsal ? ' See that the water is shut off.' : ''}`
    }
  }
  if (missing) return { tone: 'bad', text: 'Ended, data missing', why: missing, mark: 'data missing' }
  if (frozen) return { tone: 'bad', text: 'Ended, stimulus frozen', why: `It stood still from ${timeOf(frozen.t)} on.`, mark: 'stimulus frozen' }
  if (status.unwritten) return { tone: 'bad', text: 'Ended, data missing', why: `${status.unwritten.join('. ')}. The events say since when.`, mark: 'data missing' }
  const failed = waterShutAt ? null : failedRewards(session)
  if (failed && failed.until === null && failed.trials > 1) {
    return { tone: 'bad', text: 'Ended, rewards failed', why: `None worked from trial ${failed.trial} on. ${troubleOf(failed)}`, mark: 'rewards failed' }
  }
  const slow = slowIn(session, end), gain = slow && gainOf(slow.fps)
  if (gain) {
    const how = `stimulus ${gain.percent} % too ${gain.slow ? 'slow' : 'fast'}`, isToTheEnd = slow.isOn && end - slow.at - slow.lastsMs < 1000
    return {
      tone: gain.spoilt ? 'bad' : 'warned', text: `Ended, stimulus too ${gain.slow ? 'slow' : 'fast'}`, mark: how,
      why: `${isToTheEnd ? `From ${timeOf(slow.at, false)} on` : `For ${lasting(slow.lastsMs)} in all, from ${timeOf(slow.at, false)} on,`} ${gainWords(gain, 'moved')} for the animal.`
    }
  }
  // Trials and water went on in the dark. Of a moment it is a warning
  const black = faults.filter(({ id }) => id === 'picture'), dark = black.reduce((sum, { lastsMs }) => sum + lastsMs, 0), stays = last('picture')
  if (black.length) {
    const how = black.length > 1 ? `for ${lasting(dark)} in all, ${times(black.length)}, first at ${timeOf(black[0]!.t)}` : `for ${lasting(dark)} at ${timeOf(black[0]!.t)}`
    return { tone: stays || isMuch(dark, session) ? 'bad' : 'warned', text: 'Ended, stimulus was black', why: `Its window had no picture ${how}${stays ? ', and none at the end' : ''}.`, mark: 'stimulus was black' }
  }
  const unreal = simulatedWords(status.simulated)
  if (unreal) return { tone: 'warned', text: `Ended, ${lower(unreal.text)}`, why: 'The figures are not those of a real rig.', mark: lower(unreal.text) }
  const lost = none.reduce((sum, { lastsMs }) => sum + lastsMs, 0)
  if (isMuch(lost, session)) return { tone: 'warned', text: 'Ended, samples missing', why: `None came for ${lasting(lost)} in all, from ${timeOf(none[0]!.t)} on.`, mark: 'samples missing' }
  const { lost: gone = 0, count } = status.samples
  if (gone > 0.01 * (count + gone)) return { tone: 'warned', text: 'Ended, samples missing', why: `${gone} of ${count + gone} never came from the ball.`, mark: 'samples missing' }
  const refused = isV1 ? refusedIn(session) : null
  if (refused) {
    return {
      tone: refused.until === null && refused.count > 1 ? 'bad' : 'warned', text: 'Ended, rewards missing', mark: `${plural(refused.all, 'reward')} refused`,
      why: `The task asked for water ${times(refused.all)} that the rig did not give. ${sentence(refused.title)} ${sentence(refused.todo.replace(/^End the session\. /, ''))}`
    }
  }
  if (status.waterUnsure) return { tone: 'warned', text: 'Ended, water not confirmed', why: `Of ${plural(status.waterUnsure, 'reward')} nobody knows how much water came. Look at the spout, and at the device of the valve.`, mark: 'water not confirmed' }
  if (isV1 && status.window.warnings[0]) return { tone: 'warned', text: 'Ended, frames out of time', why: `${status.window.warnings[0]}.`, mark: 'frames out of time' }
  if (status.error) return { tone: 'warned', text: 'Ended with an error', why: `${oneLine(status.error)}${ending?.todo ? `. ${sentence(ending.todo)}` : ''}`, mark: ending?.mark ?? 'an error at the end' }
  // Nobody has pressed End: three-maze was closed, or Windows
  if (isV1 && ending && status.endReason) return { tone: 'warned', text: `Ended by itself at ${timeOf(end, false)}`, why: `${sentence(status.endReason)} ${ending.todo && `${sentence(ending.todo)} `}The session is whole until then.`, mark: ending.mark }
  // The valve has opened, and the rewards are counted all the same
  const shutAt = dryFrom(session), dry = session.dry.reduce((sum, { from, to }) => sum + Math.min(to ?? end, end) - Math.max(from, status.startedAt), 0)
  if (shutAt !== null) return { tone: 'warned', text: 'Ended, water shut off', why: `Somebody shut it off by hand at ${timeOf(shutAt, false)}, and none came after that.`, mark: 'water shut off' }
  if (isMuch(dry, session)) return { tone: 'warned', text: 'Ended, water was shut off', why: `None came for ${lasting(dry)} in all: somebody had shut it off by hand. Those rewards are only counted.`, mark: 'water was shut off' }
  if (!valve.available && valve.reason && !rehearsal) return { tone: 'warned', text: 'Ended, no water given', why: 'No valve answered. The trials were counted and recorded.', mark: 'no water given' }
  return null
}

/** What went wrong while it ran, each kind once: with its length and time, or how often and how long in all */
export function troublesOf(session: SeenSession, endedAt: number): string[] {
  const kinds = new Map<FaultId, Fault[]>(), { slow } = session, gain = slow && gainOf(slow.fps)
  // That the backend was gone at the end stands in the headline
  for (const one of session.alarms(endedAt)) if (one.over || one.id !== 'news') kinds.set(one.id, [...kinds.get(one.id) ?? [], one])
  const words = [...kinds.values()].map((those) => {
    const { text, t } = those[0]!, long = lasting(those.reduce((sum, { lastsMs }) => sum + lastsMs, 0))
    return `${lower(text)} ${those.length > 1 ? `${times(those.length)}, ${long} in all` : `for ${long} at ${timeOf(t, false)}`}`
  })
  const failed = failedRewards(session)
  return [...words, ...(failed ? [failedWords(failed)] : []), ...(gain ? [`stimulus ${gain.percent} % too ${gain.slow ? 'slow' : 'fast'} for ${lasting(slow.lastsMs)}`] : [])]
}

// ---- the voice line ----

export function voiceOf(state: WindowState, alarms: readonly Alarm[], now: number): Voice {
  const { session, closing, tries, waterShutAt = null } = state
  if (session && isRunning(state) && (closing || isEnding(session))) {
    // Only this one stands before it: somebody has to run
    const open = alarms.find(({ id }) => id === 'valve-open')
    if (open) return open
    const what = session.status.rehearsal ? 'The file is being closed.' : 'The valve, the port and the file are being closed.'
    return { tone: 'plain', sign: 'hourglass', text: 'Ending', why: session.state === 'lost' ? `The stimulus is being closed. The ${tellerOf(session)} does not answer.` : what }
  }
  // The water may still run: that stands before a start, of whatever session, and at rest
  if (state.valveOpen && !isRunning(state)) {
    return {
      tone: 'bad', id: 'valve-open', text: 'The valve may be open', act: { label: 'I have shut off the water', run: 'water-shut' },
      why: `Shut off the water by hand now. ${state.valveOpen === 'flush' ? 'The flush of its line could not close it.' : state.valveOpen === 'test' ? 'The test of it could not close it.' : session?.status.valve.mayBeOpen ? 'The session is over, but the valve could not be closed.' : 'The last session could not close the valve.'}`
    }
  }
  if (session?.state === 'starting') return startVoice(state, session, now)
  if (session?.state === 'failed') {
    const { title, advice } = failureOf(session.error ?? '', session.status.port), { count = 1, at = 0 } = tries ?? {}
    return { tone: 'bad', text: title, why: `${advice}${count > 1 ? ` Tried ${times(count)}, last at ${timeOf(at)}.` : ''}` }
  }
  if (session?.state === 'ended') {
    const verdict = verdictOf(session, waterShutAt)
    if (!session.status.rehearsal) return verdict ?? { tone: 'plain', text: 'Ended' }
    return verdict ? { ...verdict, text: `Rehearsal ${lower(verdict.text)}` }
      : { tone: 'warned', sign: 'person-simple-walk', text: 'Rehearsal ended', why: 'Nothing was given, and nothing counts as data.' }
  }
  return session ? runVoice(state, session, alarms, now) : restVoice(state, now)
}

function startVoice({ backend }: WindowState, { askedAt, status }: SeenSession, now: number): Voice {
  const waits = now - (askedAt ?? status.startedAt)
  // One of v1 has a runtime of its own
  if (backend === false && !status.isV1) return { tone: 'bad', text: 'The backend does not answer', why: 'Nothing can run until it does. Close three-maze and open it again.' }
  if (waits <= (status.isV1 ? LATE_START_V1_MS : LATE_START_MS)) return { tone: 'plain', text: status.rehearsal ? 'Starting the rehearsal' : 'Starting' }
  if (status.isV1) return { tone: 'warned', text: 'The start takes long', why: `${lasting(waits)} so far, 10 s are usual. Cancel ends it; then try again.` }
  if (!status.window.connected) return { tone: 'warned', text: 'The stimulus window says nothing', why: `It was opened ${lasting(waits)} ago. Cancel closes it; then try again.` }
  // If the backend gets there after all, the window ends the session at once
  if (now - status.startedAt > GIVEN_UP_MS) return { tone: 'bad', text: 'It did not start in time', why: 'The stimulus window has waited for 30 s and has given up. Cancel closes it; then try again.' }
  return { tone: 'warned', text: 'The start takes long', why: `${lasting(waits)} so far, 2.5 s are usual. Cancel closes the window; then try again.` }
}

function runVoice({ asking, note, known }: WindowState, session: SeenSession, alarms: readonly Alarm[], now: number): Voice {
  const { status } = session, worst = worstOf(alarms, known), behind = worst ? `, ${worst.behind ?? lower(worst.text)}` : ''
  if (asking) {
    const kept = alarms.some(({ id }) => id === 'data') ? `What was written until ${timeOf(session.grewAt ?? status.startedAt)} is`
      : status.trials === null ? 'What was recorded is' : `${plural(status.trials, 'trial')} ${status.trials === 1 ? 'is' : 'are'}`
    const port = status.rehearsal ? null : status.port, then = asking === 'window' ? ', then this window closes' : ''
    const unknown = [!status.rehearsal && status.valve.available && 'the valve shuts', port && `${port} is released`].filter(one => typeof one === 'string')
    const closes = session.state !== 'lost' ? `The stimulus closes${port ? `${then ? ',' : ' and'} ${port} is released` : ''}${then}.`
      : `The stimulus closes${then}.${unknown.length ? ` Whether ${listed(unknown)} nobody can say without the ${tellerOf(session)}.` : ''}`
    // A question may stand there for long, and the end does not close this valve
    const water = worst?.id === 'valve-open' ? 'The valve may be open: shut off the water by hand now. ' : ''
    return {
      tone: worst?.tone === 'bad' ? 'bad' : 'plain', asks: true, sign: '', text: status.rehearsal ? 'End this rehearsal?' : 'End this session?',
      why: `${water}${status.dataFile ? `${kept} in ${status.isV1 ? 'its folder' : 'the data file'}. ` : ''}${note?.trim() ? 'The note is kept, too. ' : ''}${closes}`
    }
  }
  if (worst?.tone === 'bad') return worst
  if (status.frozen) {
    const pause = pausesOf(session, now).at(-1), since = pause?.isOpen ? ` for ${lasting(now - pause.from)}` : ''
    return worst ? { ...worst, sign: 'pause-fill', text: `Paused${behind}`, why: `${since && `For${since.slice(4)}. `}${worst.why}` }
      : { tone: 'paused', sign: 'pause-fill', text: `Paused${since}`, why: 'The ball does not move the animal. Recording goes on.' }
  }
  // Never to be taken for a session: yellow on every page, and it says what it does not do
  if (status.rehearsal) {
    return worst ? { ...worst, sign: 'person-simple-walk', text: `Rehearsal${behind}` } : {
      tone: 'warned', sign: 'person-simple-walk', isPlain: true, text: 'Rehearsal',
      why: `${status.driver === 'walker' ? 'The walker moves the animal.' : 'The arrow keys move the animal.'} The valve stays shut, no port is open, and nothing counts as data.`
    }
  }
  return worst ?? { tone: 'good', text: 'Running' }
}

function restVoice({ backend, cancelledAt = null, chosen, look }: WindowState, now: number): Voice {
  if (backend === false && !chosen?.design) return { tone: 'bad', text: 'The backend does not answer', why: 'Nothing can run until it does. Close three-maze and open it again.' }
  if (cancelledAt !== null && now - cancelledAt < CANCELLED_MS) return { tone: 'plain', text: 'Start cancelled' }
  if (!chosen) return { tone: 'plain', text: '' }
  if (chosen.kind !== 'experiment') return { tone: 'plain', text: chosen.kind === 'maze' ? 'No experiment' : chosen.kind === 'tool' ? chosen.name : 'Example' }
  if (chosen.problem || !(chosen.maze || chosen.design)) return { tone: 'bad', text: 'Cannot run' }
  // Ready is what somebody has looked at: the port is there, and the folder takes a file
  if (!look) return { tone: 'plain', text: 'Looking at the rig' }
  if (look.trouble) return { tone: look.trouble.tone, text: look.trouble.text }
  if (hasPort(look) === false) return { tone: 'warned', text: `${look.port} is not there` }
  if (look.canWrite === false) return { tone: 'warned', text: 'No data can be written' }
  if (look.isFull) return { tone: 'warned', text: 'The disk is nearly full' }
  if (chosen.asks) return { tone: 'plain', asks: true, text: chosen.asks }
  if (look.isDry) return { tone: 'warned', text: 'No water for the animal' }
  const isKnown = hasPort(look) && look.canWrite
  return { tone: chosen.errors ? 'warned' : 'plain', text: isKnown ? 'Ready' : 'Can run' }
}
/** Whether Windows has the port that the experiment or the rig file names; null if nobody can tell */
export const hasPort = ({ port, ports, isPretended = false }: Look): boolean | null =>
  isPretended ? true : port === null || ports === null ? null : ports.some(({ name }) => name === port)

/** Whether a person can say of what the voice line says that it was seen, and have it small. Not of a red alarm, nor of what has a button that ends it */
export const canBeSmall = (state: WindowState, { tone, isPlain, act, asks }: Voice): boolean => tone === 'warned' && isRunning(state) && !isPlain && !act && !asks

const SIGNS: Partial<Record<Tone, IconName>> = { bad: 'warning-octagon', warned: 'warning', good: 'check-circle' }
export const signOf = ({ tone, sign }: Pick<Voice, 'tone' | 'sign'>): IconName | '' => sign ?? SIGNS[tone] ?? ''

export function titleOf(state: WindowState, voice: Voice, now: number): string {
  const { session, asking, closing } = state
  if (!session && voice.id !== 'valve-open') return 'three-maze'
  if (!session || !isRunning(state) || asking || closing || isEnding(session) || voice.tone === 'bad' || session.status.frozen) return `${voice.text.replace(/\?$/, '')} - three-maze`
  const time = since(session.status.startedAt, now)
  const behind = voice.id ? `, ${voice.behind ?? lower(voice.text).replace(/^rehearsal, /, '')}` : ''
  return `${session.status.rehearsal ? 'Rehearsal' : 'Running'}${time ? ` ${time}` : ''}${behind} - three-maze`
}

// ---- the facts ----

export function partsOf({ session, known }: WindowState, alarms: readonly Alarm[], now: number): Array<{ part: PartId, name: string, text: string, tone: '' | 'old' | 'warned' | 'bad' }> {
  if (!session) return []
  const { status, lateAt } = session, { samples, window: stimulus, valve, rehearsal } = status, isOld = alarms.some(({ id }) => id === 'news')
  const fact = (part: PartId, name: string, text: string, quiet: '' | 'warned' = '') => {
    const alarm = alarms.find(one => one.part === part && one.short !== undefined)
    const tone = !alarm ? isOld ? 'old' as const : quiet : alarm.isOver && isSeen(alarm, known) ? '' : alarm.tone
    return { part, name, text: alarm?.short ?? text, tone, rank: alarm?.id === 'valve-open' ? 0 : tone === 'bad' ? 1 : tone === 'warned' ? 2 : 3 }
  }
  const isLate = lateAt !== null && now - lateAt < MINUTE_MS, isReal = (role: string) => !status.simulated?.includes(role)
  const list = [
    fact('stimulus', 'Stimulus', stimulus.fps === undefined ? 'not measured yet' : `${stimulus.fps} frames/s${isLate ? `, ${stimulus.lateFrames} late` : ''}`, isLate ? 'warned' : ''),
    fact('ball', 'Ball', rehearsal ? status.driver === 'walker' ? 'walker' : 'keys' : samples.ageMs === null ? 'no sample yet'
      : `${Math.round(samples.perSecond)} samples/s${isReal('motion') ? samples.lost === undefined ? '' : `, ${samples.lost} lost` : ', simulated'}`, isReal('motion') ? '' : 'warned'),
    // Without a reason the experiment does not say whether there is one
    fact('water', 'Water', rehearsal ? 'shut' : !isReal('reward') ? 'simulated' : valve.available ? 'ready' : valve.reason ? 'none' : 'not known', isReal('reward') ? '' : 'warned'),
    fact('data', 'Data', status.dataBytes === undefined ? 'no file yet' : megabytes(status.dataBytes)),
    fact('backend', status.isV1 ? 'Runtime' : 'Backend', 'connected')
  ]
  return list.sort((a, b) => a.rank - b.rank).map(({ rank: _, ...one }) => one)
}

/** How far a start of v1 is, by its stimulus window */
const STEPS_OF_START: Record<NonNullable<Status['scene']>, string> = {
  absent: 'the stimulus window opens', loading: 'the stimulus loads its pictures',
  ready: 'it is checked for 5 s whether the frames keep time', gone: 'the stimulus window has gone'
}

/** While it starts. `place`: 'on screen 2', where the stimulus opens */
export function startFacts({ askedAt, status }: SeenSession, now: number, place: string): Fact[] {
  const waits = now - (askedAt ?? status.startedAt)
  // Its runtime tells of itself as soon as it is there
  if (status.isV1) return [{ text: place }, { text: status.isArmed ? STEPS_OF_START[status.scene ?? 'absent'] : !status.sessionId ? 'its rig runtime starts' : status.rehearsal ? 'its files are being opened' : 'the ball, the valve and the files are being opened' }]
  const what = waits <= LATE_START_MS ? 'the first sample comes about 2.5 s after the press'
    : !status.window.connected ? `waiting for the stimulus window for ${lasting(waits)}`
      : status.rehearsal ? `the backend was asked for it ${lasting(waits)} ago` : `the ball and the valve were asked for ${lasting(waits)} ago`
  return [...(status.maze ? [{ text: `in ${status.maze}` }] : []), { text: place }, { text: what }]
}

/** '112 trials, 112 rewards': what came of a session; '' if its experiment does not count them */
export const countFact = ({ status: { trials, rewards } }: Pick<SeenSession, 'status'>): string =>
  [trials !== null && plural(trials, 'trial'), rewards !== null && plural(rewards, 'reward')].filter(Boolean).join(', ')

/** Of a session that is over. What went wrong has the tone of the voice line, and is told once: not again what the voice line says */
export function sumFacts(session: SeenSession, voice: Voice, now: number): Fact[] {
  const { status, distance, endedAt, heardAt } = session, { startedAt, falls = 0, maze, window: stimulus } = status, end = endedAt ?? heardAt
  const paused = pausedFor(session, end) ?? 0, day = dayWords(startedAt, now), tone = voice.tone === 'bad' ? 'bad' : 'warned'
  const isGainTold = voice.text.includes('stimulus too')
  return [
    { text: `${day === dayWords(now) ? '' : `${day}, `}${timeOf(startedAt, false)} to ${timeOf(end, false)}` },
    ...(maze ? [{ text: `in ${maze}`, gives: 'wholly' as const }] : []),
    ...(status.endReason ? [{ text: lower(status.endReason) }] : []),
    ...(distance === null ? [] : [{ text: `${metres(distance)} run` }]),
    ...(paused >= 1000 ? [{ text: `paused for ${lasting(paused)}` }] : []),
    ...(falls > 0 ? [{ text: plural(falls, 'fall') }] : []),
    ...(stimulus.lateFrames > 0 ? [{ text: plural(stimulus.lateFrames, 'late frame') }] : []),
    ...[...troublesOf(session, end).filter(text => !(isGainTold && text.includes(' % too '))), ...(status.samples.lost ? [`${plural(status.samples.lost, 'sample')} lost`] : [])]
      .map((text): Fact => ({ text, tone }))
  ]
}

/** What one has to know of a choice before it runs. `last` and `rehearsed`: its last session and rehearsal, of the kept records */
export function restFacts(chosen: Chosen, last: Ran | null, rehearsed: Ran | null, now: number): Fact[] {
  const { kind, about, maze, design, problem, changedSince = '', isImported } = chosen, story: Fact = { text: about, gives: 'way' }
  if (kind === 'tool') return [story]
  if (kind === 'example') return [story, { text: 'a scene in code, from the beginnings of the program' }]
  if (kind === 'maze') return [story, { text: isImported ? 'imported by hand' : 'no experiment names it' }]
  const trials = ({ trials: count }: Ran, before: string) => count === null ? '' : `${before}${plural(count, 'trial')}`
  const checked = (): Fact => {
    if (!rehearsed) return { text: 'not rehearsed yet' }
    const day = dayWords(rehearsed.startedAt, now)
    if (!changedSince) return { text: `rehearsed ${day}${trials(rehearsed, ', ')}` }
    return { text: `${lower(changedSince)} since the rehearsal of ${day}`, tone: 'warned', tip: 'A rehearsal shows whether it still does what it should.' }
  }
  const ran = last && `last run ${when(last.startedAt, now)}${last.animal ? ` with ${last.animal}` : ''}: ${trials(last, '')}${last.trials === null ? '' : ' in '}${Math.round((last.endedAt - last.startedAt) / 60_000)} min`
  return [
    problem || !(maze || design) ? { text: problem || 'It names no maze.', tone: 'bad' } : story,
    ...(maze ? [{ text: `in ${maze.name}${maze.floor && `, ${maze.floor}`}` }] : []),
    ...(design && design.worlds.length > 1 ? [{ text: `${design.worlds.length} worlds` }] : []),
    { text: ran ?? 'never run here' },
    ...(maze || design ? [checked()] : [])
  ]
}
/** What is read of a kept record */
export interface Ran { startedAt: number, endedAt: number, trials: number | null, animal?: string | null }

/** What was prepared for the next animal while a session runs, or is still on the page. `entry`: the id in the list of the one that runs or ran */
export const nextOf = ({ session, chosen }: WindowState, entry: string | null): Chosen | null =>
  session && chosen?.kind === 'experiment' && (chosen.maze || chosen.design) && !chosen.problem && chosen.id !== entry ? chosen : null

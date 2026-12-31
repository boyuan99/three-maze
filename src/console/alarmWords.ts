// What the rig runtime of v1 raises an alarm for, why it refuses something and why a session has ended, in words for whoever stands at the
// rig: what it means, and what to do. The runtime writes for the record of the session: its sentences speak of a motion client, of batches and
// of the tables. Plain functions.
//
//   warningOf(alarm)   { text, title, todo, rank, code }: the sentence that the list of events shows; two to four words for the voice line; what to
//                      do now; and how much it matters among the others, 0 most. `code` is there if somebody has to lend a hand, or if the
//                      window tells of it in another way as well (voice.ts, events.ts): see WarningCode
//   waterTrouble(reason)   { title, todo }: what to do about a reward that was refused
//   endWords(reason)   { text, mark, todo }: why a session has ended by itself, a few words of that for the list of sessions, and what to do before
//                      the next one
//   inWords(reason)    any other reason of the runtime as a sentence for a person
//
// An alarm is known by its code (docs/data-format-v1.md, section 5). One that is not known here has the words of the runtime, so
// nothing is lost.
import type { ToldAlarm } from '../protocol/linkTypes.ts'
import { capital, lower } from './words.ts'

/**
 * VALVE_MAY_BE_OPEN and PICTURE_LOST are those of v0.3. BALL_SILENT: no sample comes any more; BALL_LOST: and none will come in this
 * session. DATA_LOST: a file can no longer be written. FRAME_CLOCK: the frames of the stimulus do not keep time. NO_WATER: a reward of
 * the task was not given. WATER_UNKNOWN: nobody knows how much water came
 */
export type WarningCode =
  'VALVE_MAY_BE_OPEN' | 'PICTURE_LOST' | 'BALL_SILENT' | 'BALL_LOST' | 'DATA_LOST' | 'FRAME_CLOCK' | 'WATER_UNKNOWN' | 'NO_WATER'
export interface Warning { text: string, code?: WarningCode, title?: string, todo?: string, rank?: number }

/** In this order things matter: the water, whether the animal is moved, what is missing in the data, late pictures, the disk, and what only the end of a session has cut off */
const WATER = 0, BALL = 1, MISSING = 2, LATE = 3, DISK = 4, AT_THE_END = 5

/** What follows the first colon of a reason, or all of it */
const behind = (reason: string): string => /: (.+)$/.exec(reason)?.[1] ?? reason
/** Without the name of a class of Python in front, and without its number */
const plain = (error: string): string => error.replace(/^[A-Za-z]*(?:Error|Exception|Fault)(?:\([^)]*\))?: /, '').replace(/^\[(?:Errno|WinError) \d+\] /, '')

const FULL = /\[Errno 28\]|\[WinError (?:39|112)\]|No space left/
const GONE = /\[(?:Errno|WinError) (?:2|3|15|19|21|53|55|64|67)\]/

const WARNINGS: Record<string, (alarm: ToldAlarm) => Warning> = {
  samples_silent: () => ({ text: 'No samples come from the ball. The animal is not moved, and the task waits', code: 'BALL_SILENT', title: 'No samples', todo: 'Look at the cable of the ball', rank: BALL }),
  stream_failed: ({ reason }) => ({
    text: `The ball can no longer be read: ${plain(behind(behind(reason)))}`, code: 'BALL_LOST', title: 'The ball is gone', todo: 'End the session, put its cable in again, and start again', rank: BALL
  }),
  last_samples_lost: ({ reason }) => ({ text: `The last samples are missing: ${lower(inWords(reason))}`, title: 'The last samples are missing', todo: 'What came before them is whole', rank: AT_THE_END }),
  samples_wait: () => ({
    text: 'The stimulus falls behind the ball. No sample is lost, but the animal is moved late', title: 'The stimulus is behind the ball', todo: 'Close other programs. If it comes again, end the session', rank: LATE
  }),
  samples_undelivered: () => ({
    text: 'Samples did not reach the stimulus. They are recorded, but did not move the animal', title: 'Samples did not arrive', todo: 'If the session goes on, end it and start again', rank: MISSING
  }),
  scene_gone: () => ({ text: 'The stimulus has gone, and the session ends', code: 'PICTURE_LOST', title: 'The stimulus has gone', todo: 'The session ends by itself', rank: BALL }),
  scene_cut_off: () => ({
    text: 'The stimulus did not answer: it was cut off at the end of the session', title: 'The stimulus was cut off', todo: 'The last moments can be missing in the tables', rank: AT_THE_END
  }),
  picture_still: () => ({ text: 'The stimulus stands still, and the session ends', code: 'PICTURE_LOST', title: 'The stimulus stands still', todo: 'The session ends by itself', rank: BALL }),
  last_poses_missing: () => ({
    text: 'The last moment is missing: the stimulus has not said where the animal was then', title: 'The last moment is missing', todo: 'What came before it is whole', rank: AT_THE_END
  }),
  last_frames_missing: () => ({ text: 'The last frames are missing: the stimulus did not send them', title: 'The last frames are missing', todo: 'What came before them is whole', rank: AT_THE_END }),
  frame_clock: ({ reason }) => ({
    text: `The frames do not keep time: ${behind(reason).replace(/ \([^)]*\)|; (?:the launcher|a rehearsal) .*/g, '')}`, code: 'FRAME_CLOCK', title: 'The frames do not keep time',
    todo: 'Close other programs, and wake every screen. The ball still moves the animal as it should', rank: LATE
  }),
  task_fault: ({ reason }) => ({ text: `The task has stopped: ${behind(reason)}`, title: 'The task has stopped', todo: 'Mend the experiment in the scene designer', rank: BALL }),
  worker_late: () => ({
    text: 'The stimulus fell behind for a moment: this computer has too much to do. Close other programs', title: 'The stimulus fell behind', todo: 'Close other programs', rank: LATE
  }),
  falls_on: () => ({
    text: 'The animal falls on and on: it has run off an open edge of the maze. Put it back to the start', title: 'The animal falls', todo: 'Put it back to the start', rank: BALL
  }),
  reward_not_given: ({ reason }) => ({ text: `No water was given: ${lower(plain(behind(reason)))}`, code: 'NO_WATER', rank: WATER, ...waterTrouble(behind(reason)) }),
  reward_cut_short: ({ reason }) => ({ text: `A reward was cut short: ${lower(inWords(behind(reason)))}`, title: 'A reward was cut short', todo: 'Look at the valve, and at what drives it', rank: WATER }),
  water_unknown: ({ reason }) => ({ text: inWords(reason), code: 'WATER_UNKNOWN', title: 'Water not confirmed', todo: 'Look at the spout, and at the device of the valve', rank: WATER }),
  valve_may_be_open: ({ reason }) => ({ text: inWords(reason), code: 'VALVE_MAY_BE_OPEN', title: 'The valve may be open', todo: 'Shut off the water by hand now', rank: WATER }),
  valve_open_too_long: ({ reason }) => ({ text: inWords(reason), title: 'The valve was open too long', todo: 'See that the spout does not drip', rank: WATER }),
  disk_nearly_full: ({ reason }) => ({ text: `${inWords(reason)}. Make room on it`, title: 'The disk is nearly full', todo: 'Make room on it', rank: DISK }),
  file_lost({ reason, about }) {
    const why = FULL.test(reason) ? 'the disk is full' : GONE.test(reason) ? 'its disk or folder has gone' : plain(behind(reason))
    return { text: `${about ?? 'A file'} is no longer written: ${why}`, code: 'DATA_LOST', title: 'Data is being lost', todo: 'End the session, make room, and start again', rank: DISK }
  },
  not_recorded: ({ reason }) => ({ text: `The tables lack something: ${lower(inWords(reason))}`, title: 'The tables lack something', todo: 'Its folder has the rest of it in link.jsonl', rank: DISK }),
  unknown_world: ({ about }) => ({
    text: `An unknown world: the stimulus is in ${about ?? 'one without a name'}, to which nobody has switched`, title: 'An unknown world', todo: 'End the session and start it again', rank: MISSING
  })
}
/** The codes that have words here, for the test that holds them to the page on the data */
export const KNOWN_ALARMS: readonly string[] = Object.keys(WARNINGS)

export function warningOf(alarm: ToldAlarm): Warning {
  const known = alarm.code === undefined ? undefined : WARNINGS[alarm.code]
  if (known) return known(alarm)
  const text = inWords(alarm.reason)
  return /valve.*may (?:still )?be open/i.test(alarm.reason) ? { text, code: 'VALVE_MAY_BE_OPEN' } : { text }
}

// ---- water that was refused ----

/** By the words of the runtime (threemaze/runtime/water.py) */
const REFUSALS: ReadonlyArray<[test: RegExp, title: string, todo: string]> = [
  [/may be open for .* in a session/, 'The water is used up', 'End the session. The rig file says how much there may be in one (safety.reward.maxTotalMsPerSession)'],
  [/is too long for this rig/, 'The reward is too long', 'Make it shorter, under Task if the experiment has a setting for it, or allow it in the rig file (safety.reward.maxPulseMs)'],
  [/has no calibration of the valve/, 'The valve is not calibrated', 'The experiment asks for microlitres: measure the valve and write it into the rig file, or give the reward in ms'],
  [/^Nobody has measured how long/, 'The valve was not measured so far', 'Measure it for so much water as well, or change the reward in the experiment'],
  [/is not free for another|has waited .* for the valve/, 'Rewards come too fast', 'The valve opens again only after a while: leave more time between two rewards in the experiment'],
  [/may (?:still )?be open/, 'The valve may be open', 'Shut off the water by hand, and look at the valve'],
  [/no valve/, 'No valve', 'The rig file names none']
]
export function waterTrouble(reason: string): { title: string, todo: string } {
  const [, title = 'Rewards are refused', todo = 'The events say why'] = REFUSALS.find(([test]) => test.test(reason)) ?? []
  return { title, todo }
}

// ---- the end of a session that nobody has asked for ----

export interface EndWords { text: string, mark: string, todo: string }
/** After what has to be done first, and where there is nothing else to do */
const THEN = 'Then run it again', AGAIN = 'Run it again'
type EndRule = [test: RegExp, text: string | ((found: RegExpExecArray) => string), mark: string, todo: string]
/** In the words of the launcher (electron/v1Session.cjs, runtime.cjs) and of the runtime (threemaze/runtime/process.py, threemaze/link/server.py) */
const ENDS: readonly EndRule[] = [
  [/^the stimulus window was minimised/i, 'Somebody minimised the window of the stimulus, and the animal saw nothing any more', 'stimulus minimised', 'That window has to stay in sight as long as a session runs'],
  [/^the stimulus window was hidden/i, 'The window of the stimulus was hidden, and the animal saw nothing any more', 'stimulus hidden', 'That window has to stay in sight as long as a session runs'],
  [/^the stimulus window was closed/i, 'The window of the stimulus was closed', 'stimulus closed', 'End a session with the button or with Ctrl E'],
  [/^the screen of the stimulus has gone/i, 'The screen of the stimulus has gone: it was switched off, or its cable came out', 'screen gone', `Look at its cable and its power. ${THEN}`],
  [/^the page of the stimulus window has died \((.*)\)/i, ([, how]) => `The window of the stimulus has crashed${how === 'crashed' ? '' : ` (${how})`}`, 'stimulus crashed', `${AGAIN}. If it crashes once more, start three-maze anew`],
  [/^the page of the stimulus window could not be loaded/i, 'The window of the stimulus could not load its page', 'stimulus not loaded', `Start three-maze anew. ${THEN}`],
  [/^the stimulus window cannot show the experiment: (.*)/i, ([, why]) => `The window of the stimulus cannot show the experiment: ${why}`, 'experiment not shown', 'Open it in the scene designer, which says what is wrong and where'],
  [/^the computer was locked/i, 'The computer was locked, and the animal saw nothing any more', 'computer locked', 'Switch off in Windows that it locks itself, or do not lock it as long as a session runs'],
  [/^the computer went to sleep/i, 'The computer went to sleep', 'computer asleep', `Switch off in Windows that it goes to sleep. ${THEN}`],
  [/^the motion device has sent no sample for/i, 'No samples came from the ball any more, and the animal saw a picture that stood still', 'no samples', `Look at the cable of the ball. ${THEN}`],
  [/^the control window was closed/i, 'This window was closed, and the program with it', 'window closed', ''],
  [/^the program was closed/i, 'three-maze was closed', 'program closed', ''],
  [/^windows was shut down/i, 'Windows was shut down, or its user has logged off', 'Windows shut down', ''],
  [/^the rig runtime did not answer for (\d+) s/i, ([, long]) => `The rig runtime did not answer for ${long} s, and three-maze has ended it`, 'runtime silent', `Close other programs. ${THEN}`],
  [/^the rig runtime has stopped/i, 'The rig runtime has stopped in the middle of the session', 'runtime crashed', `Its folder has what was written until then. ${AGAIN}`],
  [/^the launcher asked the runtime to shut down/i, 'three-maze has ended it', 'program closed', ''],
  [/^the launcher is gone/i, 'three-maze has stopped, or it has crashed', 'program crashed', 'Start three-maze anew'],
  [/^the task stopped: (.*)/i, ([, why]) => `A mistake in the experiment has stopped its task: ${why}`, 'mistake in the experiment', 'Mend it in the scene designer'],
  [/^the scene has reported fewer than/i, 'The stimulus stood still: its window drew hardly any pictures', 'stimulus stood still', `Is something lying over it, or is this computer too busy? ${THEN}`],
  [/^the scene has gone \(\d+: (?!no heartbeat)(.+)\)$/i, ([, why]) => `The window of the stimulus has gone: ${why}`, 'stimulus gone', AGAIN],
  [/^(?:the scene has gone|the motion client closed)/i, 'The window of the stimulus has gone', 'stimulus gone', AGAIN],
  [/stream (?:of the motion device )?failed: (.*)/i, ([, why]) => `The ball can no longer be read: ${plain(behind(why!))}`, 'ball gone', `Put its cable in again. ${THEN}`],
  [/^the frame clock did not pass|^the self-test of the frame clock/i, 'The frames of the stimulus do not keep time', 'frames out of time', `Close other programs, and wake every screen. ${THEN}`]
]
/** `reason`: that of the runtime, as it is. One that is not known here keeps its words */
export function endWords(reason: string): EndWords {
  for (const [test, text, mark, todo] of ENDS) {
    const found = test.exec(reason.trim())
    if (found) return { text: (typeof text === 'string' ? text : text(found)).replace(/\.$/, ''), mark, todo }
  }
  return { text: inWords(reason), mark: 'ended by itself', todo: '' }
}

/** What the runtime calls things, and what they are called here */
const NAMES: ReadonlyArray<[RegExp, string]> = [
  [/\bthe motion worker's answer\b/gi, 'an answer of the stimulus'], [/\bthe motion (?:worker|client)\b/gi, 'the stimulus'], [/\bthe scene\b/gi, 'the stimulus'], [/\bthe motion device\b/gi, 'the ball'],
  [/\bhas gone \(\d+: (.+)\)$/, 'has gone: $1'], [/ \(close code \d+\)/g, ''], [/\ban operator ended the session \([^)]*\)/gi, 'an operator has ended it'],
  [/\bthe launcher asked the runtime to shut down\b/gi, 'three-maze has ended it'], [/\bthe launcher is gone: its pipe to the runtime broke\b/gi, 'three-maze has stopped, or it has crashed']
]
/** Why a trial does not count, as an operator is told it (EventData of kind trial_void) */
export const WHY_VOID: Readonly<Record<string, string>> = {
  worker_silent: 'the stimulus stood still', samples_silent: 'no samples came from the ball', picture_lost: 'the stimulus was lost'
}

/** As a sentence, without a full stop at its end */
export function inWords(reason: string): string {
  const named = NAMES.reduce((text, [name, word]) => text.replace(name, word), reason.trim())
  return capital(named).replace(/\.$/, '')
}

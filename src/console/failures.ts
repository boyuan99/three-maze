// What the backend says when something does not work, in words for whoever stands at the rig: a title, what to do, and
// which part is guilty. Plain functions. The texts come from pyserial, from Python, from the DAQ library of National
// Instruments and from the backend itself (backend/src/). Windows writes its share of them in its own language, so they
// are told apart by the names and numbers of the errors and not by its words. A session of v1 has other reasons for not
// starting: its rig runtime (threemaze/) and the main process say them in sentences, and what is to be mended stands in the
// rig file and not in one of experiments/. The port of the ball, the output of the valve and the folder of the data are chosen
// on the page of the experiment, whatever its files say (src/control/rest/PcChoice.vue).
//
//   failureOf(error, port, ports)   of a start that failed, or of a port that the serial monitor cannot open
//   valveTrouble(reason)            of status.valve.reason: one sentence that says why there is no valve, or ''
//   warningOf(text)                 the text of a warning in one line, also of one without any
//   warningWords(text, port)        of a warning: the same as long as a line of the list of events is
//   shortly(why)                    why a step cannot be done, in the few letters that have room below its button
//
// A page shows the text of a failure itself as well, below the title and the advice. So one that is not known here
// loses nothing, and the title says no more than is certain: that it did not start.
import { portsInWords } from './words.ts'
import type { Port } from './words.ts'

/** The cells of a start: the stimulus, the ball, the water and the data */
export type Part = 'stimulus' | 'port' | 'water' | 'data'
export interface Failure {
  /** For the voice line, with the advice behind it */
  title: string
  advice: string
  /** The cell that is guilty, what stands in it behind the name of the part ('in use'), and below that */
  part: Part | null
  value: string
  more: string
  /** It is mended in the experiment's file: then the page offers to show it */
  inFile: boolean
  /** What else helps than to try again: another port, output or folder, chosen on the page of the experiment; and of v1 another rig file, the
   *  experiment in the scene designer, or to run although the frames keep no time */
  help?: 'port' | 'output' | 'folder' | 'rig' | 'design' | 'clock'
}
type Rule = [test: RegExp | ((error: string) => boolean), say: (port: string, error: string, ports: readonly Port[] | null) => Partial<Failure> & { title: string, advice: string }]

/** Where another port or another folder is chosen. What a line of the experiment's file opens by itself only this file can mend */
function another(error: string, help: 'port' | 'folder'): { help: 'port' | 'folder' } | { inFile: true } {
  return /^\w+ in [^:]+\.py, line \d+/.test(error) ? { inFile: true } : { help }
}
const where = (error: string, cell: 'Ball' | 'Data'): string => 'inFile' in another(error, 'port') ? 'change it in the experiment\u2019s file' : `choose it on the page of the experiment, beside ${cell}`
const NO_START = 'It did not start', NO_REHEARSAL = 'It cannot be rehearsed'
/** The calls of Windows on an open port. When one of them fails, its device has gone */
const LOST_PORT = /\b(?:ClearCommError|ReadFile|WriteFile|GetOverlappedResult) failed/
const MISTAKE = new RegExp(['is not defined', 'invalid syntax', 'indent', 'was never closed', 'unterminated', 'has no attribute', 'object is not ', 'unsupported operand', 'No module named',
  'cannot import name', 'unexpected keyword argument', 'missing \\d+ required', 'division by zero', 'index out of range', '\\.py, line \\d+\\)$'].join('|'))

/** By the numbers of Python and of Windows */
export function isDiskFull(text: string): boolean {
  return /\[Errno 28\]|\[WinError (?:39|112)\]|No space left on device/.test(text)
}

/** The file or folder that a text of Python ends with, in quotes and with its backslashes doubled */
const placeIn = (error: string): string => /'([^']+)'$/.exec(error)?.[1]?.replaceAll('\\\\', '\\') ?? ''
/** Whether an error of a file is one of the data: its folder, or a file as they are named. An experiment can have others */
const isOfData = (error: string, codes: RegExp): boolean => codes.test(error) && /^(?:[^.]+|.*-\d{8}-\d{6}\.txt)$/.test(placeIn(error))

/** The first one that fits says what it is */
const RULES: Rule[] = [
  // ---- a session of v1 ----
  [/^(?:Arm|Start)ing failed: .*(?:has no serial port|could not open port .*FileNotFoundError)/, (port, error, ports) => ({
    title: `${port} is not there`, part: 'port', value: 'not there', more: ports?.length ? `Windows has ${portsInWords(ports)}` : '',
    advice: `Is the cable of the ball in? If it has another port now, ${where(error, 'Ball')}.`, help: 'port'
  })],
  // The link has no strokes in its words
  [/^(?:Arm|Start)ing failed: .*the output \S+[ /]ao\d+ cannot be used/, (_, error) => ({
    title: `${/the output (\S+[ /]ao\d+)/.exec(error)![1]!.replace(' ', '/')} cannot be used`, part: 'water', value: 'cannot be given', more: 'its card does not open the valve',
    advice: 'Is the card connected? If it has another name here, choose the output beside Water on the page of the experiment.', help: 'output'
  })],
  [/^(?:Arm|Start)ing failed: .*(?:did not answer|has sent nothing)/, () => ({
    title: 'The ball does not answer', part: 'port', value: 'does not answer', more: 'its port is open', advice: 'Pull out its cable and put it in again, then try again.'
  })],
  [/^Arming failed: .*does not match the rig file/, () => ({
    title: 'It is another ball', part: 'port', value: 'is another one', more: 'than the rig file says', advice: 'The line below says how it differs. Mend the rig file, or connect the right one.', help: 'rig'
  })],
  [/^Arming failed: the data root .* GB free, but/, () => ({
    title: 'The disk is nearly full', part: 'data', value: 'nearly full', advice: 'A session begins only with room for an hour of its data. Make room, then try again.', help: 'folder'
  })],
  [/^The (?:frame clock|self-test of the frame clock)/, () => ({
    title: 'The frames keep no time', part: 'stimulus', value: 'keeps no time', more: 'its frame clock has failed',
    advice: 'Wake up its screen, make it the main one and close other programs. Then try again.', help: 'clock'
  })],
  [/^No rig file is chosen/, () => ({ title: 'No rig file is chosen', advice: 'It says where the ball, the valve and the data are. Choose one, then try again.', help: 'rig' })],
  [/^The rig file .* cannot be used/, () => ({ title: 'The rig file cannot be used', advice: 'The line below says what is wrong in it. Mend it, then try again.', help: 'rig' })],
  [/^The experiment file was changed/, () => ({ title: NO_START, advice: 'Somebody has saved the experiment meanwhile. Look at its water and its settings, then try again.' })],
  [/^The experiment .* cannot run|cannot show the experiment/, () => ({
    title: 'The experiment cannot run', advice: 'The line below says what is wrong with it. Mend it in the scene designer, then try again.', help: 'design'
  })],
  [/^The stimulus window was not ready within/, () => ({ title: 'It did not start in time', part: 'stimulus', value: 'not ready', advice: 'It has not loaded its pictures in time. Try again.' })],
  [/^The (?:(?:page of the )?stimulus window (?!was closed during)|screen of the stimulus|stimulus has (?:gone|reported))/, () => ({
    title: NO_START, part: 'stimulus', value: 'gone', more: 'during the start', advice: 'The stimulus has gone during the start. Try again.'
  })],
  [/^The rig runtime could not be told/, () => ({ title: NO_START, advice: 'Is the disk full on which three-maze keeps its own files? Make room there, then try again.' })],
  [/what is said of the animal cannot be used/, () => ({ title: NO_START, advice: 'The line below says what is wrong with what was said of the animal. Correct it, then try again.' })],
  [/^The rig runtime /, () => ({ title: NO_START, advice: 'The program that runs the rig has failed. Try again; the line below says how it went.' })],
  // ---- what Python cannot read, and what a rehearsal has not: whatever else the text says ----
  [/\(unicode error\) 'unicodeescape'/, () => ({
    title: NO_START, inFile: true, advice: 'A folder in the experiment\u2019s file needs an r before its quotes, as in r"D:\\Data". Put it there, then try again.'
  })],
  [/\(unicode error\)|cannot contain null bytes/, () => ({
    title: NO_START, inFile: true, advice: 'The experiment\u2019s file is not saved as UTF-8. Save it so in the editor, then try again.'
  })],
  [/The stand-in for the /, () => ({
    title: NO_REHEARSAL, inFile: true, advice: 'It needs more of the ball or the valve than a rehearsal has. The line below says what.'
  })],
  // ---- the port of the ball ----
  [/Serial Monitor window has this port open/, port => ({
    title: `${port} is in use`, part: 'port', value: 'in use', more: 'by a window of the serial monitor', advice: 'A window of the serial monitor has the port open. Close it there, then try again.'
  })],
  [/running experiment has this port open/, port => ({
    title: `${port} is in use`, part: 'port', value: 'in use', more: 'by the session that runs', advice: 'The session that runs has the port open.'
  })],
  [LOST_PORT, port => ({
    title: `${port} is gone`, part: 'port', value: 'gone', more: 'its device no longer answers', advice: 'Its cable was pulled out, or the Teensy has started anew. Put the cable in, then try again.'
  })],
  [/could not open port .*PermissionError.* 5\)|another program holds the port/, port => ({
    title: `${port} is in use`, part: 'port', value: 'in use', more: 'by another program', advice: 'Another program has the port open. Close it there, then try again.'
  })],
  [/could not open port .*FileNotFoundError/, (port, error, ports) => ({
    title: `${port} is not there`, part: 'port', value: 'not there', more: ports ? `Windows has ${portsInWords(ports)}` : '',
    advice: `Is the Teensy\u2019s cable in? If it has another port now, ${where(error, 'Ball')}.`, ...another(error, 'port')
  })],
  [/could not open port|Cannot configure port|(?:^|: )Write timeout$/, port => ({
    title: `${port} does not answer`, part: 'port', value: 'does not answer', more: 'Windows has it, but it cannot be used',
    advice: 'Pull out the cable of the Teensy and put it in again, then try again.'
  })],
  // ---- the data file ----
  [isDiskFull, (_, error) => ({
    title: 'The disk is full', part: 'data', value: 'the disk is full', more: placeIn(error), advice: 'Make room on the disk of the data, then try again.', help: 'folder'
  })],
  [/^(?:Arming failed: \[(?:Errno|WinError)|The data folder .* cannot be written)/, (_, error) => ({
    title: 'No data can be written', part: 'data', value: 'cannot be written to', advice: `Is the disk of the data there? For another folder, ${where(error, 'Data')}.`, help: 'folder'
  })],
  [error => isOfData(error, /\[(?:WinError (?:3|15|21|53|55|64|67)|Errno 2)\]/), (_, error) => ({
    title: 'The data folder is not there', part: 'data', value: 'not there', more: placeIn(error), ...another(error, 'folder'),
    advice: `Is its disk there? For another folder, ${where(error, 'Data')}.`
  })],
  [error => isOfData(error, /\[(?:WinError|Errno) (?!(?:5|13|19|30|32|183)\])-?\d+\]/), (_, error) => ({
    title: 'No data can be written', part: 'data', value: 'cannot be used', more: placeIn(error), ...another(error, 'folder'),
    advice: 'Something is wrong with the folder of the data or its disk. The line below is what Windows says of it.'
  })],
  [error => isOfData(error, /\[(?:WinError (?:5|19|32|183)|Errno (?:13|30))\]/), (_, error) => ({
    title: 'No data can be written', part: 'data', value: 'cannot be written to', more: placeIn(error), ...another(error, 'folder'),
    advice: `Windows lets nobody write there. For another folder, ${where(error, 'Data')}.`
  })],
  // ---- a line of the experiment's file, which the backend names: whatever it says, it is none of the texts below ----
  [/^\w+ in [^:]+\.py, line \d+(?::|$)/, () => ({
    title: NO_START, inFile: true, advice: 'The line below says what is wrong in the experiment\u2019s file, and where. Mend it, then try again.'
  })],
  [/^(?:Arm|Start)ing failed/, () => ({ title: 'The rig is not ready', advice: 'The line below says what is missing. Mend it, then try again.' })],
  // ---- the start itself ----
  [/^Request timeout/, () => ({
    title: 'It did not start in time', advice: 'The stimulus window has waited for 30 s and has given up. Try again.'
  })],
  [/backend did not answer|does not answer$|is shutting down|^Connection closed/i, () => ({
    title: NO_START, advice: 'Try again. If the backend stays silent, close three-maze and open it again.'
  })],
  [/^The backend is still busy/, () => ({
    title: NO_START, advice: 'The backend has not ended the start before this one yet. Wait a moment, then try again.'
  })],
  [/^The backend stopped/, () => ({
    title: NO_START, advice: 'The backend stopped during the start and was started again. Try again.'
  })],
  [/already active|still running|is open already/, (_, error) => ({
    title: 'Another one still runs', advice: `${/^(?:A|The window of a) rehearsal/.test(error) ? 'A rehearsal' : 'Another session'} is still open. Close its window, then try again.`
  })],
  [/window was closed (?:during the start|before)|stopped while it was loading/, () => ({
    title: NO_START, part: 'stimulus', value: 'closed', more: 'during the start', advice: 'The stimulus window was closed during the start. Try again.'
  })],
  [/^The (?:page of the )?window .*(?:could not be|did not open)/, () => ({
    title: NO_START, part: 'stimulus', value: 'did not open', more: '', advice: 'The stimulus window did not open. Try again, and if it goes on so, close three-maze and open it again.'
  })],
  [/no longer on the list|Start it again if that is right|not in a browser/, () => ({ title: NO_START, advice: 'The line below says why.' })],
  // ---- the experiment's file ----
  [/^It cannot begin with these settings/, () => ({
    title: NO_START, advice: 'The experiment\u2019s file does not allow the settings that were chosen. Start with those of the file.'
  })],
  [/cannot be rehearsed|^In a rehearsal|is still not over after/, () => ({
    title: NO_REHEARSAL, inFile: true, advice: 'The line below says what in the experiment\u2019s file speaks against it.'
  })],
  [/^Experiment file not found: /, (_, error) => ({
    title: 'Its file is not there', advice: `${error.slice(27)} is no longer in the folder of the experiments.`
  })],
  [/builds on ExperimentBase/, () => ({
    title: 'It is of an older kind', inFile: true, advice: 'three-maze can no longer run it as it is. The line below says what to change in its file.'
  })],
  [/^No experiment found in/, () => ({
    title: 'It is no experiment', inFile: true, advice: 'The line below says what is missing in the experiment\u2019s file.'
  })],
  [MISTAKE, () => ({
    title: NO_START, inFile: true, advice: 'The line below says what is wrong in the experiment\u2019s file. Mend it, then try again.'
  })]
]

/** `port`: that of the experiment, if it is known; a text that names one goes by that. `ports`: those that Windows has; null if nobody knows */
export function failureOf(error: string, port: string | null = null, ports: readonly Port[] | null = []): Failure {
  const named = /port '([^']+)'/.exec(error)?.[1] ?? port ?? 'The port'
  const [, say] = RULES.find(([test]) => typeof test === 'function' ? test(error) : test.test(error)) ?? []
  const said = say?.(named, error, ports) ?? {
    title: NO_START, inFile: true, advice: `${error ? 'The line below is what the backend says of it' : 'The backend does not say why'}. Often that is a mistake in the experiment\u2019s file.`
  }
  return { part: null, value: '', more: '', inFile: false, ...said }
}

/** Whether a warning says that the port of the ball has gone. Then no sample comes any more, also with the cable in again */
export const isPortLost = (text: string): boolean => /^Serial read error: /.test(text) && LOST_PORT.test(text)

/** The texts of the DAQ library go over several lines and end with a number. A card can also go while it is used */
export function valveTrouble(reason: string): string {
  if (/-(?:200220|201003|88705|200324|200045|88709|88710|50400|50405|201190|201177|200194)\b/.test(reason)) {
    return `The card ${/Device Specified: (\w+)/.exec(reason)?.[1] ?? ''} does not answer: is it plugged in and switched on?`.replace('  ', ' ')
  }
  if (/-(?:50103|200022|201105)\b/.test(reason)) return 'Another program has the card. Close it there, then start again.'
  if (/-200170\b/.test(reason)) return 'The card has no such output: choose another one on the page of the experiment, beside Water.'
  if (/-200561\b/.test(reason)) return 'The card does not give so many volts: change WATER_VOLTAGE in the experiment\u2019s file.'
  if (/No module named/.test(reason)) return 'The Python package nidaqmx is not installed on this PC.'
  if (/find an installation of NI-DAQmx/.test(reason)) return 'NI-DAQmx is not installed on this PC.'
  return ''
}

export const oneLine = (text: string): string => text.replace(/\s*[\r\n]+\s*/g, ' ').trim()
/** Some errors of Python have no words, such as a failed assert, and an experiment can log those too */
export const warningOf = (text: string): string => oneLine(text) || 'A warning without words'

export function warningWords(text: string, port: string | null): string {
  if (isPortLost(text)) return `${port ?? 'The port'} is gone: its cable was pulled out, or the Teensy has started anew`
  const [, reason] = /^DAQ not available: ([^]*)/.exec(text) ?? []
  return reason ? `No valve. ${valveTrouble(reason) || oneLine(reason)}` : warningOf(text)
}

/** The reasons of the store (whyNot in src/stores/session.js), those of the backend and those of the rig runtime of v1 */
const SHORT: ReadonlyArray<[test: RegExp, words: string]> = [
  [/at most at a time/, 'too much'], [/water of this session is used up/, 'used up'], [/may be open for .* in a session/, 'limit reached'], [/is too long for this rig/, 'too long'], [/valve is busy|pulse has just ended/, 'too soon'],
  [/how much one reward is/, 'size unknown'], [/may only look on|Nobody may operate/, 'looks on only'], [/has been silent/, 'no answer'],
  [/may (?:still )?be open/, 'may be open'], [/shut off/, 'shut off'], [/no (?:water )?valve/, 'no valve'], [/open already/, 'still open'], [/two rewards a second/, 'too soon'],
  [/no news/, 'no news'], [/no link|does not answer/, 'no link'], [/still starting/, 'starting'], [/is over|is ending|ended before/, 'over'], [/has not come yet/, 'waiting'],
  [/^No position came/, 'no position'], [/not offer|offers no|cannot do this/, 'not offered'], [/^This was sent/, 'too late'], [/^This was meant for|has started since|^No trial is open/, 'trial over']
]
export const shortly = (why: string): string => SHORT.find(([test]) => test.test(why))?.[1] ?? 'not now'

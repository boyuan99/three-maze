// What the Valve test says of a test, in words and figures: plain functions of what test.ts knows, and of the time of the day. What the program that
// opens the valve says of a card or a port comes from their makers: here stand what it means, and what helps.
import type { Tone } from '../../console/voice.ts'
import { capital, minutes, plural } from '../../console/words.ts'
import type { GivenByValve, ValveTested } from '../../electron.d.ts'
import type { IconName } from '../../ui/icons.ts'
import { long } from '../rest/onRig.ts'
import type { Tested, Valve } from './test.ts'

/** How a test stands */
export interface TestNow {
  /** The one that is chosen for the next, and why there is none */
  valve: Valve | null
  isOn: boolean
  isClear: boolean
  /** The last one, or the one that is on, with what it has said until now, and what came of it at its end */
  last: Tested | null
  given: GivenByValve | null
  came: ValveTested | null
  pulse: number
  /** Since when the valve is open; null while it is closed */
  openedAt: number | null
  isFast: boolean
  isClosing: boolean
  beganAt: number | null
  /** A session has the valve, or something else that comes first; '' if nothing does */
  isInTheWay: string
}
export interface TestVoice { tone: Tone, sign?: IconName | '', text: string, why: string, asks?: boolean }
/** One of the four figures. `unit`: small, behind it; `aside`: across from its label */
export interface Figure { key: string, label: string, value: string | null, unit?: string, more: string, aside?: string, isAsideWarned?: boolean, tone: '' | 'warned' | 'bad' }

/** So long after its time a pulse may still be open before somebody has to hear it: by then a device hangs (ANSWER_S of threemaze/runtime/water.py), ms */
const LATE_MS = 3000

const sentence = (words: string): string => words && `${capital(words)}${/[.!?]$/.test(words) ? '' : '.'}`

// ---- why it was not opened ----

/** By the words of NI-DAQmx, of the drivers of the rig runtime, and of Python */
const TROUBLE: ReadonlyArray<[test: RegExp, title: string, advice: (why: string, name: string) => string]> = [
  [/the Python package nidaqmx cannot be loaded/, 'The library of the card is missing', () => 'three-maze needs the Python package nidaqmx. "node setup/setup-python.js" installs it.'],
  [/there is no Python environment|(?:ModuleNotFound|Import)Error/, 'A part of three-maze is missing', sentence],
  [/find an installation of NI-DAQmx/, 'NI-DAQmx is missing', () => 'The driver of National Instruments is not on this PC. Install NI-DAQmx, then try again.'],
  [/Physical channel specified does not exist/, 'The card has no such output', (_, name) => `It has no ${name.split('/').at(-1)}. NI MAX shows the outputs of each card.`],
  [/Device identifier is invalid|not present|no longer present|cannot be accessed|has been removed|Device is unavailable/, 'The card is not there', (why, name) => {
    const [, others] = /\(this computer has ([^)]+)\)/.exec(why) ?? []
    return `Is ${name.split('/')[0]} plugged in and switched on? ${others ? `This PC has ${others}.` : 'NI MAX shows its name.'}`
  }],
  [/resource is reserved/, 'Another program has the output', (_, name) => `Close ${name} there, such as a test panel of NI MAX or another three-maze. Then try again.`],
  [/not a supported value|too large or too small/, 'The card does not give that voltage', () => 'Type fewer volts: many cards give 5 V at most.'],
  [/another program holds the port/, 'Another program has the port', (_, name) => `Close ${name} there, such as a serial monitor. Then try again.`],
  [/has no serial port/, 'The port is not there', (_, name) => `Is the cable of ${name} in?`],
  [/did not answer hello|has sent nothing/, 'The valve does not answer', (_, name) => `The device on ${name} says nothing. Pull out its cable and put it in again.`],
]
/** Why a test was refused: what is wrong, and what to do. What nobody has foreseen is told as it came */
export function troubleOf(why: string, name: string): { title: string, advice: string } {
  const [, title, advice] = TROUBLE.find(([test]) => test.test(why)) ?? []
  return title && advice ? { title, advice: advice(why, name) } : { title: 'The valve was not opened', advice: sentence(why.replace(/^The valve does not answer: (?:device '\w+': )?/, '')) }
}

// ---- how it stands ----

/** ms that are left of a test, from its first pulse on; null before that. What takes longer than it should is not less than nothing */
export function timeLeft({ last, beganAt }: Pick<TestNow, 'last' | 'beganAt'>, now: number): number | null {
  if (!last || beganAt === null) return null
  const { ms, pulses, everyMs } = last.asked
  return Math.max(0, beganAt + (pulses - 1) * everyMs + ms - now)
}
/** Seconds that are not over count as whole ones: at 0:00 it ends */
const leftWords = (ms: number): string => `${minutes(Math.ceil(ms / 1000) * 1000)} left`

export function testVoice(test: TestNow, now: number): TestVoice {
  const { isOn, isClear, last, came, isClosing, isInTheWay } = test, isPretended = (last?.valve ?? test.valve)?.isSimulated === true
  if (isOn) {
    if (isClosing) return { tone: 'bad', sign: 'hourglass', text: 'Closing the valve', why: 'The program that had opened it is gone, and another one closes it now. If water runs, shut it off by hand.' }
    const left = timeLeft(test, now), what = last!.isSeries ? 'Pulses' : 'One pulse'
    if (left === null) return { tone: 'plain', sign: 'hourglass', text: 'Opening the valve', why: 'Its device may take some seconds to answer.' }
    const lateMs = test.openedAt === null ? 0 : now - test.openedAt - last!.asked.ms
    if (lateMs >= LATE_MS && !isPretended) return { tone: 'bad', text: 'The valve has not closed', why: `It should have closed ${Math.floor(lateMs / 1000)} s ago. If water runs, shut it off by hand.` }
    return { tone: isPretended ? 'warned' : 'plain', sign: isPretended ? undefined : '', text: `${isPretended ? 'Simulated: ' : ''}${isPretended ? what.toLowerCase() : what}, ${leftWords(left)}`, why: '' }
  }
  // What came of the last one goes on standing there, below the alarm
  if (isInTheWay && !(isClear && came?.mayBeOpen)) return { tone: 'plain', sign: '', text: 'The valve cannot be tested now', why: isInTheWay }
  if (!isClear) return { tone: 'plain', sign: '', text: 'Is the spout free?', why: 'In a test water runs out of it. No animal may be at it.', asks: true }
  if (!came) return { tone: isPretended ? 'warned' : 'plain', text: isPretended ? 'Simulated' : 'Ready', why: isPretended ? 'No valve opens, and no water comes.' : 'Hold a cup under the spout. Stop closes the valve at once, and so does whoever leaves this page.' }
  const { outcome, why, given, isCut, mayBeOpen } = came, pulses = plural(given, 'pulse')
  if (outcome === 'done' && !mayBeOpen) {
    return isPretended ? { tone: 'warned', text: `Simulated: ${pulses}`, why: 'No valve has opened, and no water has come.' }
      : { tone: 'good', text: `${pulses} given`, why: 'The valve is closed.' }
  }
  if (outcome === 'stopped' && !mayBeOpen) return { tone: 'plain', sign: 'stop', text: 'Stopped', why: `${given ? `After ${pulses}${isCut ? ', and one that was cut short' : ''}` : isCut ? 'In the middle of the first pulse' : 'Before the valve was open'}. It is closed.` }
  if (outcome === 'refused') {
    const { title, advice } = troubleOf(why, last?.valve.name ?? '')
    return { tone: 'bad', text: title, why: `${advice}${given ? ` It had given ${pulses}.` : ''}` }
  }
  if (outcome === 'truncated') return { tone: 'bad', text: 'Closed too early', why: `${sentence(why)} Before that it has given ${pulses}.` }
  // The program did not even begin
  if (outcome === 'failed' && !given && !mayBeOpen && !test.pulse) {
    const { title, advice } = troubleOf(why, last?.valve.name ?? '')
    return { tone: 'bad', text: title, why: advice }
  }
  return { tone: 'bad', text: 'The test has failed', why: `${sentence(why)}${given ? ` Before that it has given ${pulses}.` : ''}` }
}

// ---- the figures ----

const TIMED: Record<NonNullable<GivenByValve['timing']>, string> = { hardware: 'by the clock of its device', software: 'by the clock of this PC', unreported: '' }
/** '70', '70.1' */
const figure = (ms: number): string => String(Math.round(ms * 10) / 10)
/** Longer or shorter than asked for by more than a tenth and a millisecond: that a valve that is timed here comes near to it says docs/rig-file-v1.md */
const isOff = (ms: number, asked: number): boolean => Math.abs(ms - asked) > asked / 10 + 1

export function testFigures({ valve, last, given, came, isOn, openedAt, isFast, isClosing, pulse }: TestNow, now: number): Figure[] {
  const its = last?.valve ?? valve, isPretended = its?.isSimulated === true, asked = last?.asked, name = isPretended ? 'only simulated: no water' : its ? `${its.name}${asked?.valve === 'output' ? `, ${asked.volts} V` : ''}` : ''
  const has = given ?? { given: 0, isCut: false, openMs: 0, leastMs: null, meanMs: null, mostMs: null, timing: null }, { leastMs, meanMs, mostMs, timing } = has, isMeasured = leastMs !== null && mostMs !== null
  const isWrong = isMeasured && asked !== undefined && (isOff(leastMs, asked.ms) || isOff(mostMs, asked.ms))
  /** Nobody knows how long the last one was: it did not end as a pulse should */
  const lacksOne = (came?.outcome === 'unresolved' || came?.outcome === 'failed') && pulse > has.given
  // Nobody is to take a figure of a simulated valve for that of a real one
  const quiet = isPretended ? 'warned' as const : '', hasBegun = isOn ? pulse > 0 : came !== null && pulse > 0
  const isInDoubt = isClosing || came?.mayBeOpen === true, state = !hasBegun ? null : isInDoubt ? 'open?' : isOn && isFast ? 'pulsing' : openedAt !== null ? 'open' : 'closed'
  return [
    { key: 'valve', label: 'Valve', value: state, more: hasBegun && isFast && isOn ? `opens and closes; ${name}` : name, tone: isInDoubt ? 'bad' : quiet },
    {
      key: 'pulses', label: 'Pulses', value: hasBegun ? String(isOn ? pulse : has.given) : null, tone: quiet,
      more: !asked ? 'none yet' : came && !hasBegun ? 'none was given' : `of ${asked.pulses}${came && has.isCut ? '; one more was cut short' : asked.pulses > 1 ? `, one every ${asked.everyMs} ms` : ''}`
    },
    { key: 'open', label: 'Open in all', value: hasBegun ? ((has.openMs + (openedAt === null ? 0 : Math.max(0, now - openedAt))) / 1000).toFixed(2) : null, unit: 's', more: !hasBegun ? '' : timing === 'unreported' ? 'as asked for: not measured' : lacksOne ? 'the last pulse is not in it' : 'all pulses together', tone: quiet },
    {
      key: 'pulse', label: 'One pulse', value: meanMs === null ? null : figure(meanMs), unit: 'ms', tone: isWrong ? 'warned' : quiet, aside: asked ? `${long(asked.ms)} asked for` : '', isAsideWarned: isWrong,
      more: isMeasured ? [leastMs === mostMs || figure(leastMs) === figure(mostMs) ? '' : `${figure(leastMs)} to ${figure(mostMs)}`, TIMED[timing!]].filter(Boolean).join(', ')
        : has.given ? 'nobody has measured it' : 'as its device says'
    },
  ]
}

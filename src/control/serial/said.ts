// What the page of the serial monitor says of its port, in words and figures: plain functions of what port.ts knows, and of the time of the
// day. Why a port does not open is told as at a start that fails (src/console/failures.ts).
import { failureOf, oneLine } from '../../console/failures.ts'
import type { Tone } from '../../console/voice.ts'
import { lasting, minutes, thousands, timeOf } from '../../console/words.ts'
import type { Port } from '../../console/words.ts'
import type { IconName } from '../../ui/icons.ts'
import { isNoise } from './lines.ts'
import { NO_ANSWER, USUAL } from './port.ts'
import type { Heard, Trouble } from './port.ts'

export interface PortNow {
  name: string
  baud: number
  ports: readonly Port[] | null
  state: 'closed' | 'opening' | 'open' | 'closing'
  openedAt: number | null
  trouble: Trouble | null
}
export interface Figure { label: string, value: string | null, more: string, tone?: '' | 'bad' }

/** So many lines the Teensy sends in a second */
const RATE = 20
/** After so long without a line something is wrong, ms */
const SILENT_MS = 2000
/** So long after the port was opened the Teensy takes no line, ms (_open_serial in backend/src/hallway_base.py) */
const WAKES_MS = 2000
/** Of so many of the newest lines it is judged whether they are text */
const JUDGED = 20

/** 'stopped': what sent a stream sends none any more. What came at once, such as a greeting, or comes now and then, rests. A line that lies
 *  ahead came before the clock was set back */
const flowOf = ({ rate, lastAt }: Heard, now: number): 'none' | 'flows' | 'rests' | 'stopped' =>
  lastAt === null ? 'none' : Math.abs(now - lastAt) < SILENT_MS ? 'flows' : (rate ?? 0) < 1 ? 'rests' : 'stopped'

function troubleWords({ name, ports, state }: PortNow, { error, at, wasOpen }: Trouble): { text: string, why: string } {
  if (state === 'closed' && wasOpen && error === NO_ANSWER) return { text: `${name} is closed`, why: `The backend has stopped at ${timeOf(at)}, and the port with it. Open it again.` }
  const { part, title, advice, value, more } = failureOf(error, name, ports ?? [])
  if (part !== 'port') {
    const words = oneLine(error).replace(/\.?$/, '.')
    if (state === 'closed' && wasOpen) return { text: `${name} is closed`, why: `It has failed at ${timeOf(at)}: ${words} Open it again.` }
    return { text: state === 'closed' ? `${name} did not open` : 'The line may not have been sent', why: `${words} Tried at ${timeOf(at)}.` }
  }
  if (value === 'not there') {
    // Windows is asked for its ports again, and can have it by now
    if (ports?.some(one => one.name === name)) return { text: `${name} was not there`, why: `Tried at ${timeOf(at)}. Is the Teensy\u2019s cable in now? Then try again.` }
    return { text: title, why: `${ports ? `${more}. ` : ''}Is the Teensy\u2019s cable in?` }
  }
  return { text: title, why: wasOpen ? advice : `${advice} Tried at ${timeOf(at)}.` }
}

/** How the port stands: the first line of the page, and the words below it */
export function portVoice(port: PortNow, heard: Heard, now: number): { tone: Tone, sign?: IconName, text: string, why: string } {
  const { name, baud, state, openedAt, trouble } = port, { lastAt, sentAt, lines } = heard, flow = flowOf(heard, now)
  if (state === 'opening') return { tone: 'plain', sign: 'hourglass', text: `Opening ${name}`, why: 'Windows can take a while for it.' }
  if (state === 'closed') {
    return trouble ? { tone: 'bad', ...troubleWords(port, trouble) }
      : { tone: 'plain', text: `${name} is closed`, why: 'Open it to see whether the ball answers. Run closes it again, because the session needs the port.' }
  }
  if (flow === 'flows') {
    const isText = !isNoise(lines.filter(({ own }) => !own).slice(0, JUDGED).map(({ text }) => text))
    if (isText) return { tone: 'good', text: 'The device answers', why: `${name} is open. It stays open when you leave this page; Run closes it.` }
    return { tone: 'warned', text: 'This is no text', why: baud === USUAL.baud ? 'Is this the port of the Teensy? Its lines are figures with commas between them.' : `Is the baud rate right? The Teensy sends at ${USUAL.baud}.` }
  }
  // What somebody has done since the last line comes first: nobody is told to send again what was sent in vain
  if (trouble && trouble.at > (lastAt ?? 0)) return { tone: 'bad', ...troubleWords(port, trouble) }
  if (sentAt !== null && (lastAt ?? 0) < sentAt && now - sentAt >= SILENT_MS) {
    const what = sentAt - openedAt! < WAKES_MS ? 'The Teensy takes none in the first 2 s: send it again.'
      : lastAt === null ? 'Is this the port of the Teensy, and its cable in?' : 'Pull out the cable of the Teensy and put it in again.'
    return { tone: 'bad', text: `${name} does not answer`, why: `Nothing has come since the line was sent at ${timeOf(sentAt)}. ${what}` }
  }
  if (flow === 'stopped') return { tone: 'bad', text: `No line for ${lasting(now - lastAt!)}`, why: `The last one came at ${timeOf(lastAt!)}. Look at the cable, then send the start line again.` }
  const since = lastAt === null ? 'Nothing has come yet.' : `Nothing has come since ${timeOf(lastAt)}.`
  return { tone: 'plain', text: `${name} is open`, why: `${since}${sentAt === null ? ' The Teensy waits for the start line.' : ''}` }
}

/** The four figures below it */
export function portFigures({ openedAt, state, trouble }: PortNow, heard: Heard, now: number): Figure[] {
  const { count, from, lastAt } = heard, isOpen = openedAt !== null, flow = isOpen ? flowOf(heard, now) : 'none', flows = flow === 'flows'
  const rate = flows ? heard.rate && Math.round(heard.rate) : isOpen ? 0 : null, tone = flow === 'stopped' ? 'bad' as const : ''
  const ago = lastAt === null ? 0 : now - lastAt
  return [
    { label: 'Lines a second', value: rate === null ? null : thousands(rate), more: rate === RATE ? `one every ${1000 / RATE} ms` : `usually ${RATE}`, tone },
    { label: 'Lines', value: isOpen ? thousands(count) : null, more: isOpen && from !== null ? `since ${timeOf(from)}` : 'since the port was opened' },
    {
      label: 'Last line', tone, value: !isOpen || lastAt === null ? null : flows ? 'now' : lasting(ago),
      more: lastAt === null ? 'none yet' : !isOpen ? `at ${timeOf(lastAt)}` : flows ? `less than ${ago < 100 ? '0.1' : Math.ceil(ago / 1000)} s ago` : `ago, at ${timeOf(lastAt)}`,
    },
    { label: 'Open for', value: isOpen ? minutes(now - openedAt) : null, more: isOpen ? `since ${timeOf(openedAt)}` : state === 'opening' ? 'not yet' : trouble && !trouble.wasOpen ? 'it did not open' : 'closed' },
  ]
}

/** What records the stream of the port into a file: the monitor keeps only its last lines */
export const recordCommand = ({ name, baud }: Pick<PortNow, 'name' | 'baud'>): string =>
  `.venv\\Scripts\\python tools\\capture_raw.py --port ${name}${baud === USUAL.baud ? '' : ` --baud ${baud}`} --minutes 30`

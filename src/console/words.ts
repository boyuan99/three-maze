// Numbers, times, lengths and names as the control window writes them, each in one way. Plain functions.
//
// A moment is ms since 1970, as in all messages of the backend, and is told in the time zone of this PC. A length of
// time is ms, a way cm. Where a clock was set back a length of time can be below 0: it is told as 0, and a moment that
// lies ahead is told with its date and never as today or yesterday.

const two = (n: number): string => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const DAY_MS = 86_400_000
/** A narrow space at which no line is broken */
const NARROW = '\u202f'

// ---- how many ----

/** '1 trial', '3 trials', '2 entries' */
export const plural = (count: number, one: string, many = `${one}s`): string => `${count} ${count === 1 ? one : many}`
export const times = (count: number): string => ({ 1: 'once', 2: 'twice' })[count] ?? `${count} times`
/** With a real minus sign, and never as '-0.0' */
export const signed = (value: number, digits = 1): string => {
  const text = value.toFixed(digits)
  return Number(text) === 0 ? text.replace('-', '') : text.replace('-', '\u2212')
}
export const thousands = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, NARROW)
/** 'a, b and c' */
export const listed = (names: readonly string[]): string =>
  names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`

/** As it stands inside a sentence. A name such as COM3, ValueError or Windows stays as it is */
export const lower = (text: string): string => /^(?!Windows\b)[A-Z](?!\w*[A-Z])/.test(text) ? `${text[0]!.toLowerCase()}${text.slice(1)}` : text
/** As it stands at the beginning of one */
export const capital = (text: string): string => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

// ---- times ----

/** Whole seconds that are over. The millionth is for sums of fractions, which can lie just below one */
const secondsOf = (ms: number): number => Math.max(0, Math.floor(ms / 1000 + 1e-6))
/** '0:12' or '24:18', also past an hour ('181:11'): what one compares is the minutes */
export const minutes = (ms: number): string => `${Math.floor(secondsOf(ms) / 60)}:${two(secondsOf(ms) % 60)}`
/** While a session is being closed its time stands, and something can still be told that lies so far ahead, ms */
const AHEAD_MS = 5000
/** How long ago something was, as above. What lies further ahead was before the clock was set back, and nobody can say: null */
export const since = (from: number, at: number): string | null => from - at > AHEAD_MS ? null : minutes(at - from)
/** The same in a sentence: '8 s', '1:05 min' */
export const lasting = (ms: number): string => secondsOf(ms) < 60 ? `${secondsOf(ms)} s` : `${minutes(ms)} min`

/** '21:30:15', or '21:30' without the seconds */
export function timeOf(at: number, seconds = true): string {
  const date = new Date(at)
  return `${two(date.getHours())}:${two(date.getMinutes())}${seconds ? `:${two(date.getSeconds())}` : ''}`
}
/** With the milliseconds, for the lines of a device */
export const timeOfLine = (at: number): string => `${timeOf(at)}.${String(new Date(at).getMilliseconds()).padStart(3, '0')}`

/** '18 Dec'; with the year if that is nearly a year from `now` or more */
export function dayWords(at: number, now = at): string {
  const date = new Date(at), isFar = Math.abs(now - at) > 300 * DAY_MS
  return `${date.getDate()} ${MONTHS[date.getMonth()]}${isFar ? ` ${date.getFullYear()}` : ''}`
}
function dayOf(at: number): number {
  const date = new Date(at)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}
/** 'today 16:40', 'yesterday 16:40', '18 Dec' */
export function when(at: number, now: number): string {
  // Rounded, because the day on which the clocks change has 23 or 25 hours
  const days = Math.round((dayOf(now) - dayOf(at)) / DAY_MS)
  return days === 0 ? `today ${timeOf(at, false)}` : days === 1 ? `yesterday ${timeOf(at, false)}` : dayWords(at, now)
}
/** With the time on every day, for a list of sessions */
export const whenExactly = (at: number, now: number): string => {
  const day = when(at, now)
  return day.includes(':') ? day : `${day} ${timeOf(at, false)}`
}
/** '20261224-213015', as the backend names the data files */
export function stamp(at: number): string {
  const date = new Date(at)
  return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${timeOf(at).replaceAll(':', '')}`
}

// ---- lengths, water, files ----

/** '40 × 200' */
export const size = ([width, depth]: readonly [number, number]): string => `${width}${NARROW}\u00d7${NARROW}${depth}`
/** A way of so many cm, in m */
export const metres = (cm: number): string => `${cm < 995 ? (cm / 100).toFixed(1) : thousands(cm / 100)} m`
/** '1.42 MB': to 10 kB, so that one sees a file grow */
export const megabytes = (bytes: number): string => `${(bytes / 1e6).toFixed(2)} MB`
/** Water by how long the valve was open; with a calibration (µl for each second) as a volume */
export const water = (ms: number, calibration?: number): string =>
  calibration ? `${thousands(ms / 1000 * calibration)}${NARROW}\u00b5l` : `${thousands(ms)} ms`

/** '5.6 µl', '507 µl', '1.24 ml': three figures, more no valve is good for */
export function volume(ul: number): string {
  if (ul >= 1000) return `${(ul / 1000).toFixed(2)}${NARROW}ml`
  return `${Number(ul.toFixed(ul >= 100 ? 0 : ul >= 10 ? 1 : 2))}${NARROW}\u00b5l`
}
/** The size of a reward, or what came of it: as a volume where somebody has measured how much the valve gives, else how long it was open */
export const amount = ({ ms, ul }: { ms?: number | undefined, ul?: number | undefined }): string =>
  ul !== undefined ? volume(ul) : `${Number((ms ?? 0).toFixed(1))} ms`

/** A status can have no file yet: then its name and its folder are '' */
export const fileOf = (path?: string | null): string => path?.split(/[\\/]/).at(-1) ?? ''
export const folderOf = (path?: string | null): string => path?.slice(0, -fileOf(path).length - 1) ?? ''
/** 'hallway04' of 'hallway04_experiment.py', 'y-maze' of 'y-maze.experiment.json': the ending that all of them share says nothing */
export const shortName = (file: string): string => file.replace(/\.py$|\.experiment\.json$/, '').replace(/_experiment$/, '')
/**
 * A session's file without the name of its experiment, which stands in the headline: '20261224-213015.txt'. Of the
 * record of the steps, whose name goes on, only the time: '…213015.operator.jsonl'
 */
export const shortFile = (path?: string | null): string =>
  fileOf(path).replace(/^.*?(?=\d{8}-\d{6})/, '').replace(/^\d{8}-(?=\d{6}\.operator)/, '\u2026')

/** A serial port of this PC, and what Windows says of it: 'USB Serial Device (COM4)' */
export interface Port { name: string, description?: string }
/** What is on a port, without the name of the port itself; '' if Windows does not know */
export const deviceOf = ({ name, description = '' }: Port): string => description === 'n/a' ? '' : description.replace(`(${name})`, '').trim()
/** 'COM4 (USB Serial Device) and COM1 (Communications Port)': where the Teensy could be instead */
export const portsInWords = (ports: readonly Port[]): string =>
  listed(ports.map(port => deviceOf(port) ? `${port.name} (${deviceOf(port)})` : port.name)) || 'no serial port'

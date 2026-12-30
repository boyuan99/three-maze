// When and where in few characters, for the lists of the start screen: '14:20' today, 'yesterday',
// '18 Dec', '18 Dec 2025'; and the folder of a file, its last parts first.
const DAY_MS = 24 * 60 * 60 * 1000

const two = (n: number) => String(n).padStart(2, '0')
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayOf = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
const clock = (date: Date): string => `${two(date.getHours())}:${two(date.getMinutes())}`

/** Short; '' for a date that cannot be read. */
export function whenText(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const days = Math.round((dayOf(now) - dayOf(date)) / DAY_MS)
  if (days <= 0) return clock(date)
  if (days === 1) return 'yesterday'
  const day = `${date.getDate()} ${MONTHS[date.getMonth()]}`
  return date.getFullYear() === now.getFullYear() ? day : `${day} ${date.getFullYear()}`
}

/** In full, for a sentence: 'today at 14:20', 'on 18 Dec at 09:05'. */
export function whenSentence(iso: string, now: Date = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'at an unknown time'
  const short = whenText(iso, now), at = `at ${clock(date)}`
  return short === clock(date) ? `today ${at}` : short === 'yesterday' ? `yesterday ${at}` : `on ${short} ${at}`
}

const parts = (path: string) => path.split(/[\\/]/).filter(Boolean)

/** A path that a narrow place may break after every folder. */
export const breakable = (path: string): string => path.replace(/[\\/]/g, '$&\u200b')

/** 'maze' for 'D:\\lab\\maze.experiment.json'. */
export const nameOfPath = (path: string): string => (parts(path).at(-1) ?? path).replace(/(\.experiment)?\.json$/i, '')

/** A path without its first folders if it is longer than `most` characters: '…\\2026\\alternation'. */
function cutAtFront(path: string, most: number): string {
  if (path.length <= most) return path
  const slash = path.includes('\\') ? '\\' : '/', names = parts(path)
  let text = names.at(-1)!
  for (let i = names.length - 2; i >= 0 && names[i]!.length + text.length + 3 <= most; i--) text = `${names[i]}${slash}${text}`
  return `\u2026${slash}${text}`
}

/** The folder a file is in, cut at the front if it is longer than `most` characters. */
export function folderOfPath(path: string, most: number): string {
  const slash = path.includes('\\') ? '\\' : '/'
  return cutAtFront(path.slice(0, Math.max(0, path.lastIndexOf(slash))), most) || slash
}

/** A sentence with the path in it cut at the front: 'Exported to …\\mazes\\T-maze\\T-maze.json'. */
export const withShortPath = (text: string, most = 56): string =>
  text.replace(/(?<=^|[\s'"])(?:[A-Za-z]:[\\/]|\\\\|\/)[^'"]+/, path => cutAtFront(path, most))

// What an import or an export changed, ordered for a reader who has ten seconds: what does not work any
// more first, then what differs, then what is only good to know. Remarks that say the same about
// several things become one, with the things listed.
import { pointerKeys } from '../../../experiment/diagnostics.ts'

export interface Note {
  severity: string
  /** A place in the maze of the older format. */
  pointer: string
  message: string
  /** The other places the same is true of. */
  related?: readonly string[]
}

interface NoteGroup {
  severity: 'error' | 'warning' | 'info'
  title: string
  notes: Array<{ message: string, places: string[] }>
}

/** What the lists of the maze hold, 'objects' and 'lights', under the names they have on the page, in their order. */
type Names = Readonly<Record<string, readonly string[]>>

const TITLES = { error: 'Left out or not working', warning: 'Different now, please check', info: 'For information' }
const COUNT = { error: ['does not work', 'do not work'], warning: ['to check', 'to check'], info: ['note', 'notes'] } as const

/**
 * The thing a pointer into a maze or an experiment is about, in one or two words: 'fog', 'stemLeft',
 * 'Sunlight', and 'light 2' where its name is not known.
 */
export function placeName(pointer: string, names: Names = {}): string {
  let keys: string[]
  try {
    keys = pointerKeys(pointer)
  } catch {
    return pointer
  }
  if (keys[0] === 'worlds') keys = keys.slice(2)
  const named = keys.filter(key => !/^(children|properties)$/.test(key))
  const [first, second] = named
  if (first === undefined) return ''
  const name = names[first]?.[Number(second)]
  if (name) return name
  // Entries of a list count from 1 for people: '/objects/2' is 'object 3'
  return second === undefined ? first : /^\d+$/.test(second) ? `${first.replace(/s$/, '')} ${Number(second) + 1}` : second
}

/** What a remark says; the sentences after the first one go into numbers. */
const firstSentence = (message: string) => /^.+?[.!?](?=\s|$)/s.exec(message)?.[0] ?? message
/** The first sentence with names, numbers and faces left open, to find remarks that say the same. */
const pattern = (message: string) => firstSentence(message)
  .replace(/(["'\u201c\u2018]).*?(["'\u201d\u2019])/g, '\u2026').replace(/[+-][XYZ]\b/g, '\u2026').replace(/-?\d+(\.\d+)?/g, '#')
/** A severity this list does not know is only good to know. */
const severityOf = ({ severity }: Note): NoteGroup['severity'] => severity === 'error' || severity === 'warning' ? severity : 'info'

export function groupNotes(notes: readonly Note[], names: Names = {}): NoteGroup[] {
  return (['error', 'warning', 'info'] as const).flatMap((severity) => {
    const byText = new Map<string, Note[]>()
    for (const note of notes) {
      if (severityOf(note) !== severity) continue
      const text = pattern(note.message)
      byText.set(text, [...byText.get(text) ?? [], note])
    }
    // Two may stand side by side; more of a kind are one remark
    const merged = [...byText.values()].flatMap(same => same.length > 2 ? [same] : same.map(note => [note]))
      .map(same => ({ message: messageOf(same), places: places(same, names) }))
    return merged.length ? [{ severity, title: TITLES[severity], notes: merged }] : []
  })
}

/** Of several remarks only what all of them say. */
const messageOf = ([first, ...more]: readonly Note[]) =>
  more.every(({ message }) => message === first!.message) ? first!.message : firstSentence(first!.message)
const places = (notes: readonly Note[], names: Names) => [...new Set(notes
  .flatMap(({ pointer, related = [] }) => [pointer, ...related]).map(at => placeName(at, names)).filter(Boolean))]

/** The one sentence at the top. */
export function summary(notes: readonly Note[]): string {
  const parts = groupNotes(notes).map((group) => {
    const n = group.notes.length
    return `${n} ${COUNT[group.severity][n === 1 ? 0 : 1]}`
  })
  return parts.length ? `${parts.join(', ')}.` : 'Nothing had to be changed.'
}

// What the two lists at rest show, and in which order. The list of the experiments has the entries of the library (src/stores/library.ts), each with its
// maze or its worlds, and at its end, in groups that open and close, the mazes that no experiment uses and the scenes in code. The other one has the
// records of what has run. Plain functions; ExperimentList.vue and SessionList.vue draw them.
import { IS_DESIGN } from '../../console/designStart.ts'
import { OWN } from '../../console/entries.ts'
import type { Entry, Maze } from '../../console/entries.ts'
import type { SessionRecord } from '../../console/records.ts'
import { dayWords, plural, volume, water, when } from '../../console/words.ts'
import type { View } from '../view.ts'

/** An imported maze goes on as it was when somebody edits its file, until the new version is taken. A library that does not tell says nothing */
export const isOutdated = (maze: Maze | null): boolean => (maze as Maze & { isOutdated?: boolean } | null)?.isOutdated === true

/** A scene in code (src/scenes/kinds.js), as far as the list needs it */
export interface Example { id: string, name: string, description: string }
/** What stands among the experiments and is none: it needs no animal, and there is no record of it. Its page is valve/ValveTest.vue */
export const VALVE_TEST: Example = { id: 'valve', name: 'Valve test', description: 'Opens the water valve by hand: whether it works, and how much water a pulse gives' }

export interface Line {
  kind: 'experiment' | 'tool' | 'maze' | 'example'
  id: string
  name: string
  /** What stands in the column of the mazes: the maze of an experiment or, in v1, its world, or how many it has; or how large a maze is */
  place: string
  /** What it does, or why it cannot run, or that something is wrong with its maze */
  words: string
  tone: '' | 'warned' | 'bad'
  /** Of a maze, or of that of an experiment: null if there is none */
  maze: Maze | null
  /** Only an experiment has one, with what has run of it */
  entry: Entry | null
}

/** It stands before the others: so it comes first of those that have never run, where the list goes by that */
export const VALVE_LINE: Line = { kind: 'tool', id: VALVE_TEST.id, name: VALVE_TEST.name, place: '', words: VALVE_TEST.description, tone: '', maze: null, entry: null }

/** `whyNot`: why an entry cannot run, in words, or '' */
export function linesOf(entries: readonly Entry[], mazes: readonly Maze[], examples: readonly Example[], whyNot: (entry: Entry) => string): Line[] {
  return [
    ...entries.map((entry): Line => {
      const { id, name, maze, errors, about, design } = entry, why = whyNot(entry), [world = 'none', ...others] = design?.worlds ?? []
      const [words, tone]: [string, Line['tone']] = why ? [firstSentence(why), 'bad'] : isOutdated(maze) ? ['the file of its maze has changed', 'warned']
        : errors ? [`${plural(errors, 'problem')} in ${maze!.name}`, 'warned'] : [about, '']
      return { kind: 'experiment', id, name, place: maze?.name ?? (others.length ? `${others.length + 1} worlds` : world), words, tone, maze, entry }
    }),
    ...mazes.map((maze): Line => {
      const { id, name, problem, about } = maze, [words, tone]: [string, Line['tone']] = problem ? [problem, 'bad'] : isOutdated(maze) ? ['its file has changed since the import', 'warned'] : [about, '']
      return { kind: 'maze', id, name, place: floorInWords(maze), words, tone, maze, entry: null }
    }),
    ...examples.map(({ id, name, description }): Line => ({ kind: 'example', id, name, place: 'in code', words: description, tone: '', maze: null, entry: null }))
  ]
}
/** The advice that follows it stands in the head of the page, once it is chosen */
const firstSentence = (text: string): string => text.split(/\. (?=[A-Z])/)[0]!.replace(/\.$/, '')
/** How large the floor of a maze is, '40\u202f\u00d7\u202f200 cm', as the pages of this window write it: in one piece */
export const floorInWords = ({ floor }: Pick<Maze, 'floor'>): string => floor.replace(' \u00d7 ', '\u202f\u00d7\u202f')

// ---- the new versions ----

/** The experiments of v0.3 that come with the program, and those of v1 that do the same, by the names of their files */
export const NEW_VERSIONS: Readonly<Record<string, string>> = {
  'hallway01_experiment.py': 'hallway01.experiment.json', 'hallway02_experiment.py': 'hallway02.experiment.json', 'hallway04_experiment.py': 'hallway04.experiment.json',
  'l_corridor_experiment.py': 'l-corridor.experiment.json'
}
/** Of one of them the new version, if it is on the list; null for all others, and for one that somebody runs in another maze */
export function newVersionOf(entry: Entry | null, entries: readonly Entry[]): Entry | null {
  const its = entry && !entry.design && !entry.isPair ? NEW_VERSIONS[entry.file] : undefined
  return its === undefined ? null : entries.find(({ design, file }) => design?.isShipped && file === its) ?? null
}
/** In the list by names, and among those that have never run, each new version follows the old one, whatever else has nearly the same name */
function sideBySide(lines: readonly Line[], by: By): Line[] {
  const entries = lines.flatMap(({ entry }) => entry ?? []), after = new Map<string, Line>()
  for (const { id, entry } of lines) {
    const next = by === 'name' || (by === 'last' && !entry?.lastRun) ? newVersionOf(entry, entries) : null
    if (next && (by === 'name' || !next.lastRun)) after.set(id, lines.find(line => line.entry === next)!)
  }
  const moved = new Set(after.values())
  return lines.flatMap(line => moved.has(line) ? [] : [line, ...after.has(line.id) ? [after.get(line.id)!] : []])
}

// ---- in which order ----

export type By = View['sort']['by']
const inOrder = new Intl.Collator('en', { numeric: true }).compare
/** What is wrong comes first where the list goes by what the experiments do, and what has no maze last where it goes by the mazes */
const RANK = { bad: 0, warned: 1, '': 2 }
const COMPARE: Record<By, (a: Line, b: Line) => number> = {
  name: (a, b) => inOrder(a.name, b.name),
  maze: (a, b) => Number(isNowhere(a)) - Number(isNowhere(b)) || inOrder(a.place, b.place),
  about: (a, b) => RANK[a.tone] - RANK[b.tone] || inOrder(a.words, b.words),
  rehearsed: (a, b) => (a.entry?.lastRehearsal?.startedAt ?? 0) - (b.entry?.lastRehearsal?.startedAt ?? 0),
  last: (a, b) => (a.entry?.lastRun?.startedAt ?? 0) - (b.entry?.lastRun?.startedAt ?? 0),
  animal: (a, b) => Number(!animalOf(a)) - Number(!animalOf(b)) || inOrder(animalOf(a), animalOf(b)),
  trials: (a, b) => (a.entry?.lastRun?.trials ?? 0) - (b.entry?.lastRun?.trials ?? 0)
}
const isNowhere = ({ maze, entry }: Line): boolean => !maze && !entry?.design
/** Which one it was in the last session; '' if nobody has said it */
export const animalOf = ({ entry }: Line): string => entry?.lastRun?.animal ?? ''
/** What has run goes from the newest down at first, all other columns from A on */
export const beginsDown = (by: By): boolean => by === 'rehearsed' || by === 'last' || by === 'trials'

export interface Group { kind: 'maze' | 'example', label: string, lines: Line[], isOpen: boolean }
interface Arranged {
  experiments: Line[]
  /** Those of which something was found */
  groups: Group[]
  /** All lines that can be seen, from top to bottom: what the arrow keys go through */
  visible: Line[]
}

export function arrange(lines: readonly Line[], { query, sort: { by, down }, open }: Pick<View, 'query' | 'sort' | 'open'>): Arranged {
  const textOf = (line: Line) => [line.name, line.place, line.words, ...line.entry?.design?.worlds ?? [], animalOf(line)].join(' ').toLowerCase()
  const words = wordsOf(query), found = lines.filter(line => words.every(word => textOf(line).includes(word)))
  const order = (a: Line, b: Line) => COMPARE[by](a, b) * (down ? -1 : 1)
  const group = (kind: Group['kind'], label: string): Group => ({
    kind, label, isOpen: words.length > 0 || open.includes(kind),
    // Nothing has run in them, so that they go by their names then
    lines: found.filter(line => line.kind === kind).sort(beginsDown(by) ? COMPARE.name : order)
  })
  const experiments = sideBySide(found.filter(({ kind }) => kind === 'experiment' || kind === 'tool').sort(order), by)
  const groups = [group('maze', 'Mazes without an experiment'), group('example', 'Examples')].filter(one => one.lines.length)
  return { experiments, groups, visible: [...experiments, ...groups.flatMap(one => one.isOpen ? one.lines : [])] }
}
const wordsOf = (query: string): string[] => query.toLowerCase().split(/\s+/).filter(Boolean)

// ---- the figures of a line ----

/** `isWord`: that there is none is a word and no figure */
interface Figure { text: string, isWord?: boolean, isWarned?: boolean }

export function rehearsedOf({ entry }: Line, now: number): Figure {
  if (!entry?.maze && !entry?.design) return { text: '' }
  const { lastRehearsal: last, changedSince } = entry
  if (!last) return { text: 'not yet', isWord: true }
  if (!changedSince) return { text: dayWords(last.startedAt, now) }
  return { text: /^Nobody knows/.test(changedSince) ? 'perhaps changed' : 'changed since', isWord: true, isWarned: true }
}
export const lastRunOf = ({ entry }: Line, now: number): Figure =>
  !entry ? { text: '' } : entry.lastRun ? { text: when(entry.lastRun.startedAt, now) } : { text: 'never', isWord: true }

// ---- the sessions ----

/** What went wrong in a session, in the words with which a page has noticed it then. If none has seen the end, that alone, or that nobody has ended it:
 *  such a one must not look like the others */
export function markOf({ mark, sawEnd, endedBy, experiment }: Pick<SessionRecord, 'mark' | 'sawEnd' | 'endedBy' | 'experiment'>): SessionRecord['mark'] {
  if (mark) return mark
  if (!sawEnd) return { tone: 'warned', text: 'end not seen' }
  if (endedBy !== 'window' && endedBy !== null) return null
  // The backend has no part in a session of v1: its runtime has said that it is over, but not who has ended it
  return { tone: 'bad', text: endedBy === 'window' || IS_DESIGN.test(experiment) ? 'ended by itself' : 'backend lost' }
}
/** How much water a session gave, by its task and by hand: what an animal that is kept short of water still has to get in the evening goes by it. ''
 *  where nothing was given, or nobody knows it */
export function waterIn({ isRehearsal, hadValve, waterMs, v1 }: SessionRecord): string {
  if (isRehearsal || hadValve === false || v1?.simulated.includes('reward') || waterMs === null) return ''
  return typeof v1?.waterUl === 'number' ? volume(v1.waterUl) : water(waterMs)
}
/** For its results, which are to say the same (src/console/past.ts). It has words of its own, but for one of which nobody knows who has ended it */
export const withMark = (record: SessionRecord): SessionRecord => record.sawEnd && record.endedBy === null ? { ...record, mark: markOf(record) } : record
/** One of v0.3, whose experiment is a Python file: those of v1 can have nearly the same names */
export const isPython = ({ experiment }: SessionRecord): boolean => /\.py$/i.test(experiment)
/** The maze of a pair, which is another one than the experiment names; '' for the others */
export const otherMazeOf = ({ entry, maze }: SessionRecord): string => entry && !entry.startsWith(OWN) && maze ? maze : ''

/** `nameOf`: how the list of the experiments calls that of a session */
export function sessionsFound(records: readonly SessionRecord[], query: string, nameOf: (record: SessionRecord) => string): SessionRecord[] {
  const words = wordsOf(query)
  return records.filter((record) => {
    const { animal, animalAtStart, note, isRehearsal } = record
    const text = [nameOf(record), otherMazeOf(record), animal, animalAtStart, isRehearsal && 'rehearsal', markOf(record)?.text, note].filter(Boolean).join(' ').toLowerCase()
    return words.every(word => text.includes(word))
  })
}

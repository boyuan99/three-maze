// The words in the four cells beside the picture while no session is on the page: what a start will open and give, what speaks against it, and what
// one can do about that; and of a maze without an experiment what its file holds. Plain functions; RestPlate.vue draws them.
//
// The file of the experiment is read by the backend (descriptions.ts), the rest is known from the last sessions. What nobody knows stays a dash:
// no figure is made up.
import type { Maze } from '../../console/entries.ts'
import { failureOf } from '../../console/failures.ts'
import type { SessionRecord } from '../../console/records.ts'
import type { SessionStatus } from '../../console/sessionLink.js'
import { capital, deviceOf, fileOf, folderOf, lower, plural, portsInWords, when } from '../../console/words.ts'
import type { Port } from '../../console/words.ts'
import type { OwnOfPc, RigChoice, Screen } from '../../electron.d.ts'
import type { View } from '../view.ts'
import { canWrite } from './descriptions.ts'
import type { Described, Description } from './descriptions.ts'
import { floorInWords } from './list.ts'

export type CellAct = 'monitor' | 'start-last' | 'start-file' | 'water-on' | 'problems' | 'free-screen' | 'choose-folder'
export interface CellWords {
  value: string | null
  tone?: 'warned' | 'bad' | 'waits'
  /** Quiet, at the right end of the label */
  aside?: string
  more: string
  /** The name of a file behind it, which can break after its folders and underscores */
  file?: string
  /** Behind it, in yellow */
  other?: string
  /** What one can press at its end */
  act?: { run: CellAct, label: string }
}

export type Setting = SessionStatus['settings'][number]
/** What is known before a start */
export interface Before extends Pick<View, 'tries' | 'waterShutAt' | 'valveOpen'> {
  /** null as long as the answer is on its way */
  described: Described | null
  ports: readonly Port[] | null
  /** The backend does not answer */
  isAway: boolean
  /** The port that the serial monitor has open; '' if it has none */
  monitor: string
  /** The newest first */
  records: readonly SessionRecord[]
  /** The last session of what is chosen, with the settings with which it ended */
  lastRun: SessionRecord | null
  /** Settings with which it is to begin, because somebody has said so */
  startWith: Readonly<Record<string, number>>
  /** What is chosen for this PC in the place of what the files say; null or missing if nothing can be */
  choice?: RigChoice | null
  now: number
}

export const NOT_YET: CellWords = { value: null, tone: 'waits', more: '' }
const OPEN_MONITOR = { run: 'monitor', label: 'Open the serial monitor' } as const
/** What mends a folder that cannot be written to, or a disk that is full */
export const CHOOSE_FOLDER = { run: 'choose-folder', label: 'Choose another folder' } as const
/** 'at 21:29', 'yesterday 21:29', '18 Dec' */
const since = (at: number, now: number): string => when(at, now).replace(/^today /, 'at ')

// ---- the settings ----

/** Those of the file whose values are known: a status has only such */
export const settingsOf = (description: Description | null | undefined): Setting[] =>
  (description?.settings ?? []).flatMap(({ value, ...one }) => value === null ? [] : [{ ...one, value }])
/** Of some values those that the file has otherwise, and that can be set now: for others the backend would refuse the start */
export function otherThan(settings: readonly Setting[], values: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(settings.flatMap(({ name, value, min, max, values: those }) => {
    const wanted = values[name]
    return wanted === undefined || wanted === value || wanted < min || wanted > max || those?.includes(wanted) === false ? [] : [[name, wanted]]
  }))
}
export const endedWith = (record: SessionRecord | null): Record<string, number> => Object.fromEntries(record?.settings.map(({ name, value }) => [name, value]) ?? [])

const REWARD = 'WATER_DURATION_MS'
/** '30 ms, trial ends at 60 cm' */
const inWords = (settings: readonly Setting[], values: Readonly<Record<string, number>>): string => settings.filter(({ name }) => values[name] !== undefined)
  .map(({ name, label, unit }) => name === REWARD ? `${values[name]} ms` : `${lower(label)} ${values[name]}${unit && ` ${unit}`}`).join(', ')
const valuesOf = (settings: readonly Setting[]): Record<string, number> => Object.fromEntries(settings.map(({ name, value }) => [name, value]))

// ---- of an experiment ----

/**
 * What is chosen for this PC and does not count for this experiment, which opens something with code of its own. The cell shows what its file says then,
 * and nobody shall believe that it is what was chosen
 */
function passedBy(what: OwnOfPc, { choice, described }: Pick<Before, 'choice' | 'described'>): string | undefined {
  const chosen = choice?.[what], counts = described?.description?.canChoose?.[what]
  if (!chosen || counts === undefined || counts === true) return undefined
  return counts === null ? `Whether ${chosen}, chosen for this PC, counts shows at the start.` : `${chosen}, chosen for this PC, does not count here.`
}
const withPassedBy = (cell: CellWords, what: OwnOfPc, before: Before): CellWords => {
  const words = passedBy(what, before)
  return words ? { ...cell, tone: 'warned', more: `${words} ${capital(cell.more)}` } : cell
}
export const ballCell = (before: Before): CellWords => withPassedBy(ballWords(before), 'ballPort', before)
export const waterCell = (before: Before): CellWords => withPassedBy(waterWords(before), 'waterOutput', before)
export const dataCell = (before: Before): CellWords => withPassedBy(dataWords(before), 'dataFolder', before)

function ballWords({ described, isAway, lastRun, ...before }: Before): CellWords {
  const port = described?.description?.port ?? null
  if (isAway) return { value: port ?? lastRun?.port ?? null, tone: 'waits', more: 'nobody can look for it without the backend' }
  if (!described) return NOT_YET
  if (port === null) return { ...NOT_YET, more: described.description ? 'the experiment\u2019s file does not say which port: it shows at the start' : '' }
  return portCell(port, before)
}
/** Whether the port is there Windows says without opening it; what became of the last start stays here until one succeeds */
export function portCell(port: string, { ports, monitor, tries, now }: Pick<Before, 'ports' | 'monitor' | 'tries' | 'now'>): CellWords {
  if (monitor === port) return { value: port, tone: 'warned', more: 'The serial monitor has it; Run closes it there' }
  if (ports === null) return { value: port, more: 'Windows has not said which ports it has.', act: OPEN_MONITOR }
  const its = ports.find(({ name }) => name === port)
  if (!its) return { value: `${port} is not there`, tone: 'warned', more: `Windows has ${portsInWords(ports)}. Is the cable in?` }
  const failure = tries && failureOf(tries.error, port)
  if (failure?.part === 'port' && failure.title.startsWith(`${port} `)) return { value: port, tone: 'warned', more: `was ${failure.value} ${since(tries!.at, now)}.`, act: OPEN_MONITOR }
  return { value: port, more: `Windows has it: ${deviceOf(its) || 'a serial port'}.`, act: OPEN_MONITOR }
}

/** What a start gives: the values of the experiment's file, unless somebody wants to go on as the last session ended */
function waterWords({ described, isAway, valveOpen, waterShutAt, records, lastRun, startWith, now }: Before): CellWords {
  const description = described?.description, settings = settingsOf(description), taken = otherThan(settings, startWith), ms = taken[REWARD] ?? description?.reward.ms ?? null
  const cell = { value: ms === null ? null : `${ms} ms`, aside: description?.output ?? '' }
  const first = tapWords({ valveOpen, waterShutAt, now })
  if (first) return { ...cell, ...first }
  if (!description) return { ...NOT_YET, more: isAway && !described ? 'nobody can read the experiment\u2019s file without the backend' : '' }
  const staysShut = whyShut(description)
  if (staysShut) return { ...cell, tone: 'warned', more: staysShut }
  if (ms === null) return { ...cell, more: 'the experiment\u2019s file does not say how much' }
  if (Object.keys(taken).length) {
    return { ...cell, more: `a reward, as the last session ended; the file has ${inWords(settings.filter(({ name }) => name in taken), valuesOf(settings))}.`, act: { run: 'start-file', label: 'Start as in the file' } }
  }
  const other = otherThan(settings, endedWith(lastRun)), rule = description.reward.variable ? 'a reward, or what its own rule gives' : 'a reward'
  if (Object.keys(other).length) {
    return { ...cell, more: `${rule}, from the experiment\u2019s file.`, other: `The last session ended with ${inWords(settings, other)}.`, act: { run: 'start-last', label: 'Start with that' } }
  }
  const others = capital(inWords(settings.filter(({ name }) => name !== REWARD), valuesOf(settings)))
  return { ...cell, more: `${rule}, from the experiment\u2019s file. ${valveWords(records, lastRun, now)}${others && `. ${others}`}` }
}
/** How the water stands is known without any file, and comes before everything that one says of it. null if there is nothing to say */
export function tapWords({ valveOpen, waterShutAt, now }: Pick<Before, 'valveOpen' | 'waterShutAt' | 'now'>): Pick<CellWords, 'tone' | 'more' | 'act'> | null {
  if (valveOpen) return { tone: 'bad', more: `The valve may be open: ${valveOpen === 'flush' ? 'the flush of its line' : valveOpen === 'test' ? 'a test of it' : 'the last session'} could not close it` }
  if (waterShutAt === null) return null
  return { tone: 'warned', more: `Somebody has shut it off by hand ${since(waterShutAt, now)}, because the valve may be open.`, act: { run: 'water-on', label: 'I have turned it on again' } }
}
/** With the reward of some files the valve would open in no trial, in the words of the backend */
const whyShut = ({ warnings }: Description): string | undefined => warnings.find(text => text.includes('the valve stays closed'))
/** What the valve did in the last session on this rig that has told it, whatever ran */
function valveWords(records: readonly SessionRecord[], lastRun: SessionRecord | null, now: number): string {
  const last = records.find(({ hadValve }) => hadValve !== null)
  if (!last) return 'Whether the valve answers shows at the first start'
  return `${last.hadValve ? 'The' : 'No'} valve answered ${last.sessionId === lastRun?.sessionId ? 'in the last session' : when(last.startedAt, now)}`
}

/** Less than this on the disk is hardly enough for the sessions of a day, bytes */
const LITTLE = 50e6
const hasLittleRoom = ({ freeBytes }: Description['folder']): boolean => freeBytes !== null && freeBytes < LITTLE
export const room = (bytes: number): string => bytes < 1e9 ? `${Math.round(bytes / 1e6)} MB` : bytes < 1e12 ? `${Math.round(bytes / 1e9)} GB` : `${(bytes / 1e12).toFixed(1)} TB`
/** The newest file of a session, by which its folder can be opened, too; of one folder if one is given */
export const lastFileIn = (records: readonly SessionRecord[], folder?: string | null): string =>
  records.find(({ isRehearsal, dataFile }) => !isRehearsal && dataFile && (!folder || folderOf(dataFile).toLowerCase() === folder.replace(/[\\/]+$/, '').toLowerCase()))?.dataFile ?? ''

function dataWords({ described, isAway, records, choice }: Before): CellWords {
  const folder = described?.description?.folder, act = choice && described?.description?.canChoose?.dataFolder ? { act: CHOOSE_FOLDER } : {}
  if (!folder && isAway) {
    const last = lastFileIn(records)
    return last ? { value: folderOf(last), more: 'the last file is ', file: fileOf(last) } : { ...NOT_YET, more: 'nobody can look for it without the backend' }
  }
  if (!folder) return NOT_YET
  const { path, isThere, freeBytes } = folder
  if (path === null) return { ...NOT_YET, more: 'the experiment\u2019s file does not say which folder: it shows at the start' }
  if (canWrite(folder) === false) return { value: path, tone: 'warned', more: 'It cannot be written to. Is the disk there, and not full?', ...act }
  const aside = freeBytes === null ? '' : `${room(freeBytes)} free`, last = lastFileIn(records, path)
  if (hasLittleRoom(folder)) return { value: path, tone: 'warned', more: `Only ${room(freeBytes!)} are free on its disk.`, ...act }
  if (last) return { value: path, aside, more: 'the last file is ', file: fileOf(last) }
  return { value: path, aside, more: isThere === false ? 'it is not there yet: the start makes it' : 'there is no file of a session in it yet' }
}

/** A session would begin, but give no water, soon have no room for its data, or not open what is chosen for this PC: the cells say which */
export const isShort = (description: Description | null | undefined, choice: RigChoice | null = null): boolean => !!description
  && (whyShut(description) !== undefined || hasLittleRoom(description.folder) || (['ballPort', 'waterOutput', 'dataFolder'] as const).some(what => choice?.[what] && description.canChoose?.[what] === false))

/** The maze moves by a fixed step for each frame, which is right at 60 of them a second. Of some screens Windows does not know the rate, and says 0 */
export const isRightRate = ({ displayFrequency: hz }: Screen): boolean => hz === 0 || Math.abs(hz - 60) < 1.5
/** '60 Hz' */
export const rateOf = ({ displayFrequency: hz }: Screen): string => hz === 0 ? '' : `${Math.round(hz)} Hz`

/**
 * `number` and `where`: how the pages call the screen, and how it stands to this one (../screens.ts). `count`: how many there are. `anyRate`: the
 * ball moves the animal, and no frame does, as in v1. `black`: the number of the screen that is black since a session has ended there, or null
 */
export function stimulusCell(screen: Screen | null, { number, where, count, anyRate = false, black = null }: { number: number, where: string, count: number, anyRate?: boolean, black?: number | null }): CellWords {
  if (!screen) return NOT_YET
  const value = `Screen ${number}`, name = screen.name || 'It', rate = rateOf(screen)
  if (black !== null) return { value, more: `${black === number ? 'It' : `Screen ${black}`} is black since the last session, so that the animal does not see Windows.`, act: { run: 'free-screen', label: 'Show Windows there' } }
  if (count === 1) return { value, tone: 'warned', more: 'The only one: the stimulus will cover this window with End session. Alt Tab brings it back, over the stimulus.' }
  if (screen.isOwn) return { value, tone: 'warned', more: 'This window is on it: the stimulus will cover it with End session. Alt Tab brings it back, over the stimulus.' }
  if (!anyRate && !isRightRate(screen)) return { value, tone: 'warned', more: `${name}, ${where}, runs at ${rate}, and the maze is right at 60 Hz only: set that in Windows` }
  return { value, more: [name, where, rate].filter(Boolean).join(', ') }
}

// ---- of a maze that nothing runs in ----

/** What stands higher than this hides something from the animal, and what ends lower than that is a floor, cm */
const WALL = 3, FLOOR = 0.5
/** Floor, Objects, Problems, File */
export function mazeCells(maze: Maze): CellWords[] {
  const { name, path, isImported, config, problems, problem } = maze
  const objects = config?.objects ?? [], tops = objects.map(({ geometry: { type, height, radius } = { type: '' }, position }) =>
    (position?.y ?? 0) + (type === 'sphere' ? radius ?? 1 : (height ?? 1) / 2))
  const walls = tops.filter(top => top > WALL), floors = tops.filter(top => top <= FLOOR).length, others = tops.length - walls.length - floors
  const parts = [floors && plural(floors, 'floor'), walls.length && plural(walls.length, 'wall'), others && plural(others, 'other')].filter(Boolean)
  return [
    { value: floorInWords(maze).replace(/ cm$/, '') || null, more: !config ? '' : walls.length ? `walls up to ${Math.round(10 * Math.max(...walls)) / 10} cm` : 'open edges, no wall' },
    { value: config ? String(objects.length) : null, more: parts.join(', ') },
    problem ? { value: 'cannot be shown', tone: 'bad', more: problem }
      : !problems ? NOT_YET
        : problems.length ? { value: String(problems.length), tone: 'warned', more: '', act: { run: 'problems', label: 'Read them' } } : { value: 'none', more: 'the file was read without one' },
    !isImported ? { value: `${name}.json`, more: 'in public/mazes' } : { value: fileOf(path) || null, more: path ? `imported from ${folderOf(path)}` : 'imported by hand; from where is not known' }
  ]
}

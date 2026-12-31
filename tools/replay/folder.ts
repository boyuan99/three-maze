// What a session folder (docs/data-format-v1.md) has for running its session again. A folder that lacks something, or
// in which something is damaged, is refused here, in words that say what and where. The tables are read row by row: an
// hour of samples is a file of a hundred megabytes and more.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import Ajv2020 from 'ajv/dist/2020.js'
import type { CompiledProvenance, MotionProvenance } from '../../src/protocol/linkTypes.ts'
import { listed } from './words.ts'

/** The folder lacks what a replay needs. The message says what, for the person who asked for one. */
export class Refusal extends Error {}

/** The parts of session.json that a replay reads (schema/session-v1.schema.json). */
export interface SessionRecord {
  format_version: string
  session: string
  status: 'running' | 'complete' | 'aborted' | 'crashed'
  abort_reason: string | null
  runtime: { three_maze: { version: string | null, git_commit: string | null, git_dirty: boolean | null } }
  rig: { sha256: string, bindings: { motion: string } }
  task: { ref: string } | null
  experiment: { sha256: string } | null
  devices: Record<string, { seq_source?: 'device' | 'host' }>
  client: { versions: Record<string, string> } | null
  motion: MotionProvenance | null
  compiled: (Omit<CompiledProvenance, 'trials'> & {
    trials: { planned: number, seed: number | null, sha256: string } | null
  }) | null
  /** Older drafts of the format do not have it: nothing could be chosen then */
  settings?: Record<string, number> | null
  recording: {
    files?: Record<string, { rows: number, dropped: number, sha256: string | null }>
    seq_mismatches?: number
  } | null
  statistics: Record<string, number | null> | null
  alarms?: Array<{ data: { code?: string } }>
  unknown: Record<string, string>
}

/**
 * Whether session.json vouches for a file to its end. It has no hash of one that could no longer be written, or
 * whose runtime was killed: its last lines may be missing.
 */
export const isWhole = ({ recording }: SessionRecord, file: string): boolean => typeof recording?.files?.[file]?.sha256 === 'string'

/** What a replay cannot do without. A folder of an older draft of the format lacks some of it. */
const NEEDED = ['status', 'runtime', 'rig', 'devices', 'client', 'experiment', 'motion', 'compiled', 'recording',
  'statistics', 'unknown'] as const

const validate = new Ajv2020({ allErrors: true, strict: false })
  .compile(JSON.parse(fs.readFileSync(new URL('../../schema/session-v1.schema.json', import.meta.url), 'utf8')))

/** What is not as the schema has it in the parts that a replay reads, or null. Another draft may have more in them. */
function damageIn(record: unknown): string | null {
  if (validate(record)) return null
  const error = validate.errors!.find(({ instancePath, keyword, params }) =>
    [...NEEDED, 'settings'].some(name => instancePath.split('/')[1] === name)
    && !['oneOf', 'additionalProperties'].includes(keyword) && params.type !== 'null')
  return error ? `${error.instancePath} ${error.message}` : null
}

/** A line of a log, with its number in the file. */
export interface LogLine {
  line: number
  said: Record<string, any>
}

export interface SessionFolder {
  dir: string
  record: SessionRecord
  /** experiment.json as it lies there, and whether it is the file that the session ran, byte by byte. */
  experiment: { text: string, isAsRun: boolean }
  /** The calibration of the ball: a row for forward, left and the turn, with a column for each sensor axis. */
  matrix: number[][]
  events: LogLine[]
}

const FILES = ['experiment.json', 'rig.json', 'samples.tsv', 'pose.tsv', 'events.jsonl', 'trials.tsv']

const BLOCK = 1 << 20

function* blocksOf(file: string): Generator<Buffer> {
  const handle = fs.openSync(file, 'r'), block = Buffer.allocUnsafe(BLOCK)
  try {
    for (let read; (read = fs.readSync(handle, block, 0, BLOCK, null)) > 0;) yield block.subarray(0, read)
  } finally {
    fs.closeSync(handle)
  }
}

export function sha256Of(file: string): string {
  const hash = createHash('sha256')
  for (const block of blocksOf(file)) hash.update(block)
  return hash.digest('hex')
}

/** The lines of a file. A last one without its line end was cut off by a crash, and is left out. */
function* linesOf(file: string): Generator<string> {
  const decoder = new TextDecoder()
  let rest = ''
  for (const block of blocksOf(file)) {
    const lines = (rest + decoder.decode(block, { stream: true })).split('\n')
    rest = lines.pop()!
    yield* lines
  }
}

/** A table of the folder: `next()` goes on to the next row, and is false after the last one. */
export interface Table {
  readonly name: string
  readonly columns: readonly string[]
  /** The line of the row in the file; that of the header is 1. */
  readonly line: number
  next(): boolean
  text(column: string): string
  /** A number as it is written, which is JSON too. Read back and written anew, a -0.0 would lose its sign. */
  written(column: string): string
  number(column: string): number
  json(column: string): unknown
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/

/** Opens a table that must have these columns. */
export function openTable(dir: string, name: string, needed: readonly string[]): Table {
  const lines = linesOf(path.join(dir, name))
  const columns = (lines.next().value as string | undefined)?.split('\t') ?? []
  const lacks = needed.filter(column => !columns.includes(column))
  if (lacks.length) throw new Refusal(`${name} has no column ${listed(lacks)}.`)
  const at = new Map(columns.map((column, i) => [column, i]))
  let line = 1, cells: string[] = []
  const text = (column: string) => cells[at.get(column)!]!
  const damage = (column: string, what: string) =>
    new Refusal(`${name} is damaged: ${JSON.stringify(text(column))} in line ${line} is no ${what} for ${column}.`)
  const written = (column: string) => {
    const cell = text(column)
    if (!NUMBER.test(cell) || !Number.isFinite(Number(cell))) throw damage(column, 'number')
    return cell
  }
  return {
    name, columns, text, written,
    get line() { return line },
    next() {
      const next = lines.next()
      if (next.done) return false
      line++
      cells = next.value.split('\t')
      if (cells.length !== columns.length) {
        throw new Refusal(`${name} is damaged: line ${line} has ${cells.length} cells for ${columns.length} columns.`)
      }
      return true
    },
    number: column => Number(written(column)),
    json(column) {
      try {
        return JSON.parse(text(column))
      } catch {
        throw damage(column, 'JSON')
      }
    },
  }
}

export function readLog(dir: string, name: string): LogLine[] {
  let line = 0
  return Array.from(linesOf(path.join(dir, name)), text => {
    line++
    try {
      return { line, said: JSON.parse(text) }
    } catch {
      throw new Refusal(`${name} is damaged: line ${line} is not JSON.`)
    }
  })
}

function readRecord(dir: string): SessionRecord {
  const file = path.join(dir, 'session.json')
  if (!fs.existsSync(file)) {
    throw new Refusal(fs.existsSync(dir) ? 'There is no session.json: this is not the folder of a session of v1.'
      : 'There is no such folder.')
  }
  let record: Record<string, unknown>
  try {
    record = JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Refusal(`session.json is damaged: ${(error as Error).message}`)
  }
  if (record?.format !== 'three-maze-session') throw new Refusal('session.json is not the record of a session of v1.')
  const lacks = NEEDED.filter(name => !Object.hasOwn(record, name))
  if (lacks.length) {
    throw new Refusal(`session.json does not say what a replay has to know: it has no ${listed(lacks)}. `
      + `It was written in version ${String(record.format_version)} of the format.`)
  }
  const damage = damageIn(record)
  if (damage) throw new Refusal(`session.json is damaged: ${damage}.`)
  return record as unknown as SessionRecord
}

/** Reads what a replay needs, but for the tables; throws a Refusal if the folder does not have it. */
export function readFolder(dir: string): SessionFolder {
  const record = readRecord(dir), { experiment, unknown, status, abort_reason: aborted } = record
  if (!experiment) {
    throw new Refusal(`The session has no experiment to run again: ${unknown.experiment ?? 'session.json names none'}.`)
  }
  const lacks = FILES.filter(name => !fs.existsSync(path.join(dir, name)))
  if (lacks.length) {
    const never = status === 'aborted' && lacks.includes('samples.tsv') ? ` The session was aborted: ${aborted}` : ''
    throw new Refusal(`The folder has no ${listed(lacks)}.${never}`)
  }
  if (!record.motion) {
    throw new Refusal(`session.json does not say what moved the agent: ${unknown.motion ?? 'motion is null'}.`)
  }
  const file = path.join(dir, 'experiment.json')
  return {
    dir, record, matrix: readMatrix(dir, record), events: readLog(dir, 'events.jsonl'),
    // read as in the app, which leaves out a byte order mark
    experiment: { text: new TextDecoder().decode(fs.readFileSync(file)), isAsRun: sha256Of(file) === experiment.sha256 },
  }
}

function readMatrix(dir: string, { rig }: SessionRecord): number[][] {
  try {
    const file = JSON.parse(fs.readFileSync(path.join(dir, 'rig.json'), 'utf8'))
    const matrix: unknown = file.calibration[rig.bindings.motion].matrix
    if (Array.isArray(matrix) && matrix.length === 3 && matrix.every(row => Array.isArray(row))) return matrix
  } catch { /* the same for whoever has to look at the file */ }
  throw new Refusal(`rig.json is damaged: it has no calibration of the motion device ${rig.bindings.motion}.`)
}

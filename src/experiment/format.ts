// The one text form of an experiment file (ADR-0005 F1; plan item TS-03): what the scene designer saves,
// shows in its File workspace and copies to the clipboard. The same content always gives the same
// text, so a change of one value is a change of one line, and a file written by hand and saved by the
// designer once does not move again.
//
// It reads like the example of ADR-0005: two spaces per level, vectors and small objects on one line,
// one object, zone, material, event or state per line or block. An object that is too long for a line
// keeps its plain values side by side, so that a wall takes three lines and not nine. The order of the
// keys is that of the schema's `properties` (schema/experiment-v1.schema.json), so it is written down
// in one place; names that authors choose stay in the author's order, and keys the format does not
// know come last.
import { pointerToken } from './diagnostics.ts'
import { kindOf, memberSchema, schemaAt } from './schema.ts'
import type { ExperimentFile } from './types.ts'
import { isKnownVersion, neededVersion } from './version.ts'

/** Columns a line may take, indentation and comma included. */
const WIDTH = 100
/**
 * An object that holds only plain values and vectors may take a little more: a file is easiest to
 * read when each box, zone and material is one row, and a box with a material takes about 110.
 */
const ROW_WIDTH = 120

/** The skeleton of a file, always one entry per line. */
const SKELETON = new Set([
  '', '/properties/worlds', '/$defs/world', '/$defs/world/properties/objects',
  '/$defs/group/properties/children', '/$defs/task', '/$defs/stateMachine',
  '/$defs/stateMachine/properties/states',
])
/** Lists whose entries stand side by side only if there is one. Other lists do if they fit. */
const ROWS = new Set([
  '/$defs/world/properties/lights', '/$defs/trials/properties/blocks',
  '/$defs/state/properties/always', '/$defs/state/properties/on/additionalProperties',
])

type Container = unknown[] | Record<string, unknown>
const isContainer = (value: unknown): value is Container => typeof value === 'object' && value !== null

interface Member {
  /** The key as the text writes it, with its colon; empty in a list. */
  label: string
  value: unknown
  schema: string | null
}

const orders = new Map<string, ReadonlyMap<string, number>>()

/** The keys of an object kind and their places; an entry of a collection has none. */
function orderOf(kind: string): ReadonlyMap<string, number> {
  let order = orders.get(kind)
  if (!order) {
    order = new Map(Object.keys(schemaAt(kind).properties ?? {}).map((key, i) => [key, i]))
    orders.set(kind, order)
  }
  return order
}

function membersOf(value: Container, schema: string | null): Member[] {
  if (Array.isArray(value)) {
    const items = schema === null ? null : memberSchema(schema, value, '0')
    return value.map(item => ({ label: '', value: item, schema: items }))
  }
  const keys = Object.keys(value).filter(key => value[key] !== undefined)
  if (schema !== null) {
    const order = orderOf(kindOf(schema, value))
    if (order.size) keys.sort((a, b) => (order.get(a) ?? order.size) - (order.get(b) ?? order.size))
  }
  return keys.map(key => ({
    label: `${JSON.stringify(key)}: `,
    value: value[key],
    schema: schema === null ? null : memberSchema(schema, value, key),
  }))
}

/** Whether every entry of a container needs a line of its own, however short it is. */
function isTall(schema: string | null, members: readonly Member[]): boolean {
  if (schema === null || !members.length) return false
  if (SKELETON.has(schema)) return true
  if (members.length < 2) return false
  if (ROWS.has(schema)) return true
  // Collections of objects under the names authors choose: materials, zones, events, guards
  const [{ value, schema: entry }] = members as [Member]
  if (schemaAt(schema).propertyNames === undefined || entry === null) return false
  return isContainer(value) && schemaAt(entry).type !== undefined
}

function plain(value: unknown): string {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new TypeError(`${value} is no number that a file can hold`)
  }
  const text = JSON.stringify(value) as string | undefined
  if (text === undefined) throw new TypeError(`${typeof value} is nothing that a file can hold`)
  return text
}

/** A value on one line of at most `room` columns, as the file would write it; null if it is longer. */
export const oneLine = (value: unknown, room: number): string | null => inline(value, null, room)

/** The value on one line, or null if it takes more than `room` or has a part that needs lines of its own. */
function inline(value: unknown, schema: string | null, room: number): string | null {
  if (!isContainer(value)) return plain(value)
  const members = membersOf(value, schema)
  const list = Array.isArray(value)
  if (!members.length) return list ? '[]' : '{}'
  if (isTall(schema, members)) return null
  let text = list ? '[' : '{ '
  for (const [i, member] of members.entries()) {
    const part = inline(member.value, member.schema, room - text.length)
    if (part === null) return null
    text += `${i ? ', ' : ''}${member.label}${part}`
    if (text.length > room) return null
  }
  text += list ? ']' : ' }'
  return text.length > room ? null : text
}

/** A number, a text, a vector, a list of names. */
const isPlain = (value: unknown): boolean =>
  !isContainer(value) || (Array.isArray(value) && !value.some(isContainer))

/** The value as text; `indent` is that of its line, `column` where it starts in it. */
function write(value: unknown, schema: string | null, indent: number, column: number): string {
  if (!isContainer(value)) return plain(value)
  const list = Array.isArray(value)
  const width = !list && Object.values(value).every(isPlain) ? ROW_WIDTH : WIDTH
  const line = inline(value, schema, width - column - 1)
  if (line !== null) return line
  const members = membersOf(value, schema)
  const pad = ' '.repeat(indent + 2)
  const pieces = members.map(({ label, value: member, schema: part }) => ({
    text: label + write(member, part, indent + 2, indent + 2 + label.length),
    plain: isPlain(member),
  }))
  // Plain values share lines, except in the skeleton of the file
  const lines: string[] = []
  let shared = false
  for (const { text, plain: isShort } of pieces) {
    const joins = isShort && !text.includes('\n')
    const last = lines.length - 1
    // A line ends with a comma, and ", " goes between two
    if (joins && shared && lines[last]!.length + 2 + text.length + 1 <= WIDTH) lines[last] += `, ${text}`
    else lines.push(pad + text)
    shared = joins && !SKELETON.has(schema ?? '')
  }
  const [open, close] = list ? ['[', ']'] : ['{', '}']
  return `${open}\n${lines.join(',\n')}\n${' '.repeat(indent)}${close}`
}

/** Where a value cannot be written, for the error message. */
function unwritable(value: unknown, at = ''): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? null : at
  if (!isContainer(value)) return JSON.stringify(value) === undefined ? at : null
  for (const [key, member] of Object.entries(value)) {
    if (member === undefined && !Array.isArray(value)) continue
    const found = unwritable(member, `${at}/${pointerToken(key)}`)
    if (found !== null) return found
  }
  return null
}

/**
 * An experiment as text, with a line end at its end. Parsing the text gives the same content, and
 * formatting that gives the same text.
 *
 * One value is not taken over but worked out: `version` is written as the version that the content needs
 * (./version.ts), no lower and no higher. Whoever changes a file need not think of it: with a second
 * world it is saved as "1.1", and as "1.0" again once that world is gone and nothing else of 1.1 is
 * left. Only a file of a version that this program does not know keeps what it says.
 *
 * Keys whose value is undefined are left out, as in JSON.stringify,
 * and -0 is written 0. A value that JSON cannot hold (NaN, Infinity) throws a TypeError that names its
 * place: JSON.stringify would write null and lose it.
 */
export function formatExperiment(file: ExperimentFile): string {
  const written = isKnownVersion(file.version) ? { ...file, version: neededVersion(file) } : file
  try {
    return `${write(written, '', 0, 0)}\n`
  } catch (error) {
    if (!(error instanceof TypeError)) throw error
    throw new TypeError(`The experiment cannot be written: at ${unwritable(file) ?? '?'}, ${error.message}`)
  }
}

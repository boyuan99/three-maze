// What a value of the wrong form in an experiment file was probably meant to be (plan item TS-03): the
// forms that v0.3's files, three.js and language models use for the same thing, such as {x, y, z} for a
// vector, an integer or "#f00" for a colour, one transition where a list of them is expected.
//
// This module only proposes; the schema decides. A proposal becomes a fix only if it satisfies the
// part of the schema the value broke, so nothing here needs to know which part that is.
import { pointerToken } from './diagnostics.ts'
import { definitionOf, hasForm, schemaAt, schemaErrors } from './schema.ts'
import type { SchemaNode } from './schema.ts'

export interface Mended {
  value: unknown
  /** What changes, where the new value is too long to say it: "a list". */
  form?: string
  /**
   * Where members of the new value come from, for diagnostics about what is inside it: the pointer
   * of a member, counted from the value, and the keys that lead to it in the old one (none: the old
   * value itself).
   */
  origins?: Record<string, string[]>
}

type Dictionary = Record<string, unknown>
export const isRecord = (value: unknown): value is Dictionary =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const NUMBER_TEXT = /^\s*-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s*$/i
const numberIn = (value: unknown): unknown =>
  (typeof value === 'string' && NUMBER_TEXT.test(value) ? Number(value) : value)

/** Vectors written with names, as v0.3 and three.js do: the names in the order of the list. */
const NAMED_VECTORS = [
  ['x', 'y', 'z'], ['x', 'z'], ['x', 'y'], ['width', 'height', 'depth'], ['width', 'height'], ['u', 'v'],
  ['min', 'max'], ['low', 'high'],
]

/** The CSS colour names people use (CSS Color 4). */
const COLOR_NAMES: Record<string, string> = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff', yellow: '#ffff00',
  cyan: '#00ffff', magenta: '#ff00ff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', orange: '#ffa500',
  brown: '#a52a2a', pink: '#ffc0cb', purple: '#800080', lime: '#00ff00', navy: '#000080', teal: '#008080',
  maroon: '#800000', olive: '#808000',
}

const hex = (value: number): string => value.toString(16).padStart(2, '0')
const isByte = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255

/** "#rrggbb" for a colour written in another way, or null. */
export function colorText(value: unknown): string | null {
  if (typeof value === 'number') {
    const isColor = Number.isInteger(value) && value >= 0 && value <= 0xffffff
    return isColor ? `#${value.toString(16).padStart(6, '0')}` : null
  }
  if (Array.isArray(value)) {
    // [1, 0, 0] could be parts of 1 or of 255, so only what is clearly bytes counts
    const isColor = value.length === 3 && value.every(isByte) && value.some(v => v > 1)
    return isColor ? `#${value.map(hex).join('')}` : null
  }
  if (typeof value !== 'string') return null
  const text = value.trim().toLowerCase()
  if (Object.hasOwn(COLOR_NAMES, text)) return COLOR_NAMES[text]!
  const six = /^(?:#|0x)?([0-9a-f]{6})$/.exec(text) ?? /^#([0-9a-f]{6})ff$/.exec(text)
  if (six) return `#${six[1]}`
  if (/^#[0-9a-f]{3}$/.test(text)) return `#${[...text.slice(1)].map(c => c + c).join('')}`
  const rgb = /^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)\s*\)$/.exec(text)?.slice(1).map(Number)
  return rgb?.every(isByte) ? `#${rgb.map(hex).join('')}` : null
}

/** A collection keyed by id from a list of objects that carry their ids (or names), or null. */
function keyed(list: unknown[]): Mended | null {
  const value: Dictionary = {}
  const origins: Record<string, string[]> = {}
  for (const [i, entry] of list.entries()) {
    if (!isRecord(entry)) return null
    const { [typeof entry.id === 'string' ? 'id' : 'name']: id, ...rest } = entry
    if (typeof id !== 'string' || id === '__proto__' || Object.hasOwn(value, id)) return null
    value[id] = rest
    origins[`/${pointerToken(id)}`] = [String(i)]
  }
  return list.length ? { value, origins, form: 'an object with the ids as its keys' } : null
}

/** A list of objects that carry their ids from a collection keyed by id, or null. */
function listed(collection: Dictionary): Mended | null {
  const entries = Object.entries(collection)
  if (!entries.length || !entries.every(([, entry]) => isRecord(entry))) return null
  const origins: Record<string, string[]> = {}
  entries.forEach(([key, entry], i) => {
    origins[`/${i}`] = [key]
    if (!Object.hasOwn(entry as Dictionary, 'id')) origins[`/${i}/id`] = []
  })
  return { value: entries.map(([id, entry]) => ({ id, ...(entry as Dictionary) })), origins, form: 'a list' }
}

const resolved = (node: SchemaNode): SchemaNode => (node.$ref ? schemaAt(node.$ref.slice(1)) : node)

/** The schema of a list's entries, and whether they carry ids. */
function entriesOf(target: SchemaNode): { schema: SchemaNode, haveIds: boolean } | null {
  if (!target.items) return null
  const schema = resolved(target.items)
  const kinds = schema.allOf?.map(kind => resolved(kind.then!)) ?? [schema]
  return { schema, haveIds: kinds.some(kind => kind.properties?.id) }
}

/** Values that hold others: right in form as soon as their entries are of the right type. */
function* containers(value: unknown, target: SchemaNode): Generator<Mended> {
  if (Array.isArray(value)) {
    const collection = keyed(value)
    if (collection) yield collection
    return
  }
  const entries = entriesOf(target)
  if (!entries) return
  if (isRecord(value)) {
    if (entries.haveIds) {
      const list = listed(value)
      if (list) yield list
    }
    // Several actions in one object, where each is an object of its own
    const keys = Object.keys(value)
    if (entries.schema.maxProperties === 1 && keys.length > 1) {
      const origins = Object.fromEntries(keys.map((_, i) => [`/${i}`, []]))
      yield { value: keys.map(key => ({ [key]: value[key] })), origins, form: 'a list' }
    }
  }
  yield { value: [value], origins: { '/0': [] }, form: 'a list' }
}

/** The three numbers of a turn about the vertical axis alone. */
const isYawVector = (value: unknown[]) => value.length === 3 && value[0] === 0 && value[2] === 0

function* leaves(value: unknown, target: SchemaNode, schema: string): Generator<Mended> {
  const choices = target.enum ?? (target.const === undefined ? [] : [target.const])
  if (schema === '/$defs/color') {
    const color = colorText(value)
    if (color) yield { value: color }
    return
  }
  if (typeof value === 'string') {
    yield { value: numberIn(value) }
    if (/^(?:true|false)$/i.test(value)) yield { value: value.toLowerCase() === 'true' }
    if (value.includes('\\')) yield { value: value.replace(/\\+/g, '/') }
  }
  // Yes or no, where "none" is one of two choices
  if (typeof value === 'boolean' && choices.length === 2 && choices.includes('none')) {
    yield { value: choices.find(choice => (choice === 'none') !== value) }
  }
  if (typeof value === 'number') {
    if (target.type === 'string' && !target.pattern) yield { value: String(value) }
    // Gravity points down: 981 is -981
    if (target.exclusiveMaximum === 0) yield { value: -value }
  }
  let list = Array.isArray(value) ? value.map(numberIn) : null
  if (isRecord(value)) {
    const keys = Object.keys(value)
    const names = NAMED_VECTORS.find(vector =>
      vector.length === keys.length && vector.every(name => Object.hasOwn(value, name)))
    if (names) list = names.map(name => numberIn(value[name]))
    // {"start": {}} for "start", {"blank": true} for "blank"
    if (keys.length === 1 && choices.includes(keys[0])) yield { value: keys[0] }
  } else {
    // "cm" for {"length": "cm"}
    const [key, ...more] = target.required ?? []
    if (key !== undefined && !more.length) yield { value: { [key]: value }, origins: { [`/${key}`]: [] } }
    // endSession takes no arguments, and true, null, "" and [] say no more than {}
    const isEmpty = value === true || value === null || value === ''
      || (Array.isArray(value) && !value.length)
    const takesNothing = target.type === 'object' && !target.properties && !target.additionalProperties
    if (isEmpty && takesNothing) yield { value: {} }
  }
  if (list) {
    yield { value: list }
    if (list.length === 1) yield { value: list[0] }
    if (/\/(?:yaw|heading)$/.test(schema) && isYawVector(list)) yield { value: list[1] }
  }
}

/**
 * The form in which a value satisfies the part of the schema at the pointer `schema`, or null if none
 * of the usual confusions explains it. A value that holds others needs only the right form itself;
 * what is wrong inside it is reported by errors of its own.
 */
export function mend(value: unknown, schema: string): Mended | null {
  const definition = definitionOf(schema)
  const target = schemaAt(definition)
  // The parts of a union: a text or number stands in its `else`, an object in its `then`
  for (const part of target.else ? [target.else, target] : [target]) {
    for (const candidate of leaves(value, resolved(part), definition)) {
      if (Object.is(candidate.value, value)) continue
      if (!schemaErrors(definition, candidate.value).length) return candidate
    }
  }
  for (const candidate of containers(value, target)) {
    if (hasForm(definition, candidate.value)) return candidate
  }
  return null
}

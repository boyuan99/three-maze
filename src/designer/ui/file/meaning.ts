// What a place in the file means, for who reads or writes the text: the words of the schema
// (schema/experiment-v1.schema.json) about a key, its default, what it may hold, and which other keys
// could stand beside it. The schema is the one place where this is written; nothing is said twice, but for
// what holds in the whole file, which the schema says to programmers.
import { pointer, pointerKeys, valueAt } from '../../../experiment/diagnostics.ts'
import { isRecord } from '../../../experiment/mend.ts'
import { kindOf, memberSchema, schemaAt, schemaFor } from '../../../experiment/schema.ts'
import type { SchemaNode } from '../../../experiment/schema.ts'
import type { ExperimentFile, LengthUnit } from '../../../experiment/types.ts'
import { isKnownVersion, neededVersion } from '../../../experiment/version.ts'
import { capital, expected, placeOf } from '../../../experiment/words.ts'

export interface Meaning {
  /** What it is called: 'height', or the thing's own name for a named entry. */
  title: string
  /** 'Wall "stemLeft"': the thing it belongs to, or it is. */
  place: string
  description: string
  /** What the value must be, in words. */
  allowed: string
  /** What holds when the key is left out, as text; '' if it is required or has no default. */
  usual: string
  required: boolean
  /** The place is one of the values of a key that lists its choices. */
  choices: string[]
  /** It is one of a list or a collection, not a key of the format: nothing holds in its place. */
  isEntry: boolean
}

export interface Addable {
  key: string
  description: string
  /** What it holds when it is added: its default, or a first value of the right form. */
  value: unknown
  usual: string
}

const text = (value: unknown): string => typeof value === 'string' ? value : JSON.stringify(value).replaceAll(',', ', ')
/** Without the notes for programmers where a rule was decided: 'fixed for a session (ADR-0005 F7)'. */
const plain = (description = '') => description.replace(/ \(ADR-[^)]*\)/g, '')

/** The schema of a member with what stands beside a reference: the description and the default of the key itself. */
function property(file: unknown, at: string): { node: SchemaNode, target: SchemaNode, owner: SchemaNode, key: string } | null {
  const keys = pointerKeys(at), key = keys.at(-1)
  if (key === undefined) return null
  const parentAt = pointer(...keys.slice(0, -1)), parent = valueAt(file, parentAt)
  const schema = schemaFor(file, parentAt)
  if (schema === null) return null
  const owner = schemaAt(kindOf(schema, parent))
  const member = memberSchema(schema, parent, key)
  if (member === null) return null
  const own = owner.properties?.[key]
  return { node: own ?? schemaAt(member), target: schemaAt(member), owner, key }
}

/** What the value at a place means; null outside of what the format knows. */
export function meaningOf(file: unknown, at: string): Meaning | null {
  if (at === '') {
    const unit = valueAt(file, '/units/length')
    const description = `The worlds the animal moves in, and the task that runs in them. Lengths are in ${unit}, angles in degrees, `
      + 'and times in seconds unless a key names another unit. x runs to the right, y upwards and z towards you; '
      + 'heading 0 looks along \u2212z, and a positive angle turns to the left.'
    const none = { allowed: '', usual: '', required: true, choices: [], isEntry: false }
    return { title: 'Experiment', place: 'the whole file', description, ...none }
  }
  const found = property(file, at)
  if (!found) return null
  const { node, target, owner, key } = found
  const schema = schemaFor(file, at)!
  const entry = /^\d+$/.test(key) || !owner.properties?.[key]
  const value = valueAt(file, at), id = (value as { id?: unknown } | undefined)?.id
  const kind = schemaAt(kindOf(schema, value))
  // An entry of a list or a collection is described by what it is, a key by its own words
  const description = plain((entry ? undefined : node.description) ?? kind.description ?? target.description)
  const usual = node.default ?? target.default
  return {
    title: entry && typeof id === 'string' ? id : key, place: capital(placeOf(file, at)), description,
    allowed: capital(expected(schema, key)), usual: usual === undefined ? '' : text(usual),
    required: !entry && (owner.required?.includes(key) ?? false), choices: (target.enum ?? []).map(text), isEntry: entry,
  }
}

/** A first value for a key that has no default. */
function firstValue(node: SchemaNode, target: SchemaNode, key: string, unit: LengthUnit): unknown {
  if (node.default !== undefined) return node.default
  if (target.default !== undefined) return target.default
  if (key === 'gravity') return { cm: -981, mm: -9810, m: -9.81 }[unit]
  if (key === 'thickness') return { cm: 1, mm: 10, m: 0.01 }[unit]
  if (key === 'maxRun') return 3 // as many labs have it
  if (target.enum) return target.enum[0]
  switch (target.type) {
    case 'number': case 'integer': return target.minimum ?? 1
    case 'boolean': return true
    case 'string': return target.pattern ? undefined : ''
    case 'array': return target.minItems ? undefined : []
    case 'object': return target.required?.length || target.minProperties ? undefined : {}
  }
  return undefined
}

/**
 * The optional keys that are not there yet in the object at a place, or in the one that holds it. Keys
 * for which no first value can be given (the name of a material, say) are left out.
 */
export function addableAt(file: ExperimentFile, at: string): { owner: string, keys: Addable[] } {
  let owner = at
  while (owner !== '' && !isRecord(valueAt(file, owner))) owner = owner.slice(0, owner.lastIndexOf('/'))
  const value = valueAt(file, owner), schema = schemaFor(file, owner)
  if (schema === null || !isRecord(value)) return { owner, keys: [] }
  const node = schemaAt(kindOf(schema, value))
  // Of keys that exclude each other (yaw and rotation) the second is not offered beside the first
  const excluded = new Set((node.not?.required ?? []).some(key => Object.hasOwn(value, key)) ? node.not!.required : [])
  // And one that goes with another (maxRun with balancedShuffle) only where that is
  for (const [key, others] of Object.entries(node.dependentRequired ?? {})) if (others.some(other => !Object.hasOwn(value, other))) excluded.add(key)
  // An object with exactly one of several keys has its one already
  if (node.maxProperties !== undefined && Object.keys(value).length >= node.maxProperties) return { owner, keys: [] }
  const keys = Object.entries(node.properties ?? {}).flatMap(([key, property]): Addable[] => {
    if (Object.hasOwn(value, key) || node.required?.includes(key) || excluded.has(key) || key === '$schema') return []
    const target = property.$ref ? schemaAt(property.$ref.slice(1)) : property
    const first = firstValue(property, target, key, file.units.length)
    if (first === undefined) return []
    const usual = property.default ?? target.default
    return [{ key, description: plain(property.description), value: first, usual: usual === undefined ? '' : text(usual) }]
  })
  return { owner, keys }
}

/** Puts a value at a place of a draft; a key that came with a newer format makes the file one of that format. */
export function putValue(file: ExperimentFile, at: string, value: unknown): void {
  const keys = pointerKeys(at), last = keys.pop()!
  let holder = file as unknown as Record<string, unknown>
  for (const key of keys) holder = holder[key] as Record<string, unknown>
  holder[last] = structuredClone(value)
  if (at !== '/version' && isKnownVersion(file.version)) file.version = neededVersion(file)
}

/** A value that names something defined elsewhere in the file, and where. */
export interface Reference {
  /** 'material', 'zone', 'state', ... */
  kind: string
  name: string
  pointer: string
}

/**
 * What the value or the key at a place refers to: the material of a wall, the state a transition goes
 * to, the zone of an event, a parameter where the first block or world gives it a value, the world a
 * parameter names. Spawns and zones are those of the world being edited, if it has one of that name,
 * else of the first that does. Null if it refers to nothing that is there.
 */
export function referenceAt(file: unknown, at: string, world: string): Reference | null {
  const keys = pointerKeys(at), key = keys.at(-1) ?? '', value = valueAt(file, at)
  const found = (kind: string, name: unknown, ...way: string[]): Reference | null => {
    if (typeof name !== 'string') return null
    const target = pointer(...way, name)
    return valueAt(file, target) === undefined ? null : { kind, name, pointer: target }
  }
  const worlds = [world, ...Object.keys((valueAt(file, '/worlds') ?? {}) as object).filter(id => id !== world)]
  const inWorlds = (kind: string, name: unknown, list = `${kind}s`): Reference | null =>
    worlds.map(id => found(kind, name, 'worlds', id, list)).find(Boolean) ?? null
  if (keys[0] === 'worlds' && keys[1] !== undefined) {
    if (key === 'material') return found('material', value, 'worlds', keys[1], 'materials')
    if (key === 'texture' && keys[2] === 'materials') return found('texture', value, 'worlds', keys[1], 'textures')
    if (keys[2] === 'taskParams') return found('world', value, 'worlds')
    if (keys[2] === 'zones' && key === 'var') return found('variable', value, 'task', 'variables')
    return null
  }
  if (at === '/initialWorld') return found('world', value, 'worlds')
  if (keys[0] !== 'task') return null
  const variable = (name: unknown) => found('variable', name, 'task', 'variables')
  const factor = (name: unknown) => found('factor', name, 'task', 'trials', 'factors')
  const parameter = (name: unknown) => {
    const blocks = Object.keys((valueAt(file, '/task/trials/blocks') ?? []) as object)
    return blocks.map(i => found('parameter', name, 'task', 'trials', 'blocks', i, 'params')).find(Boolean)
      ?? inWorlds('parameter', name, 'taskParams')
  }
  const holder = keys.at(-2)
  const event = holder === 'on' ? /^(enter|exit):(.+)$/.exec(key) : null
  if (event) return inWorlds('zone', event[2])
  if (holder === 'params') return found('world', value, 'worlds')
  if (holder === 'set') return variable(key)
  if (holder === 'perTrial') return variable(value) ?? factor(value) ?? parameter(value)
  switch (key) {
    case 'initial': return keys[1] === 'stateMachine' ? found('state', value, 'task', 'stateMachine', 'states') : null
    case 'goto': return found('state', value, 'task', 'stateMachine', 'states')
    case 'teleport': return inWorlds('spawn', value)
    case 'spawn': {
      const to = valueAt(file, pointer(...keys.slice(0, -1), 'world'))
      return typeof to === 'string' ? found('spawn', value, 'worlds', to, 'spawns') : inWorlds('spawn', value)
    }
    case 'switchWorld': case 'world': return found('world', value, 'worlds')
    case 'var': return variable(value)
    case 'factor': return factor(value)
    case 'param': return parameter(value)
    case 'if': case 'not': return found('guard', value, 'task', 'guards')
    // An entry of a list of guards
    default: return /\/(all|any)\/\d+$/.test(at) ? found('guard', value, 'task', 'guards') : null
  }
}

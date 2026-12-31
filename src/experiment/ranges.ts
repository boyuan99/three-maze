// What the values of an experiment's task can be, as far as its file says it (plan item TS-03): the
// values of a factor, the parameters of the blocks and of the worlds, the `enum` of a variable. The checks
// of the task (./task.ts) and of the worlds it can be in (./places.ts) compare them with what is needed.
import { pointerToken, valueAt } from './diagnostics.ts'
import type { Operand, SourceKind } from './content.ts'
import { isRecord } from './mend.ts'
import type { Scalar } from './types.ts'
import { listed, quoted, shown } from './words.ts'

/** What the checks may rely on. */
export interface Certainty {
  /** False if part of the state machine could not be understood. */
  flow: boolean
  /** Whether the schema check has found something wrong at a pointer or inside it. */
  doubtful(pointer: string): boolean
}

export const isScalar = (value: unknown): value is Scalar =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

/** What a variable, parameter or factor can be. */
export interface Range {
  /** Every value it can have; null if there is no list of them, only their types. */
  values: readonly Scalar[] | null
  types: ReadonlySet<string>
  /** The least it can be, for a number out of a range: a uniform factor, or what the operator can set. */
  least?: number
  /** Of a variable that counts over the last trials: over how many. `values` are the numbers from 0 to that. */
  inLast?: number
}

export const rangeOfValues = (values: readonly unknown[]): Range | null => {
  const scalars = values.filter(isScalar)
  return scalars.length ? { values: scalars, types: new Set(scalars.map(v => typeof v)) } : null
}

/** What the file says about the values of a source; null if it does not say, or if that is in doubt. */
export function rangeOf(file: unknown, operand: Operand, { doubtful }: Certainty): Range | null {
  if (operand.kind === 'value') return rangeOfValues([operand.value])
  const { kind, name } = operand
  if (kind === 'param') {
    // From the trial's block or, where that has none of the name, from the world the agent is in
    const blocks = valueAt(file, '/task/trials/blocks') ?? []
    const worlds = valueAt(file, '/worlds')
    if (!Array.isArray(blocks) || !isRecord(worlds) || doubtful('/task/trials/blocks')) return null
    const given = Object.keys(worlds).map(id => `/worlds/${pointerToken(id)}/taskParams`)
    if (given.some(doubtful)) return null
    const ofBlocks = blocks.map((block: unknown) => valueAt(block, `/params/${pointerToken(name)}`))
    const ofWorlds = given.map(at => valueAt(file, `${at}/${pointerToken(name)}`)).filter(isScalar)
    // A block without it, where no world has it either, is a mistake of its own (./places.ts): what the
    // parameter would be there is not known
    if (!ofWorlds.length && !ofBlocks.every(isScalar)) return null
    return rangeOfValues([...ofBlocks, ...ofWorlds])
  }
  const at = `${kind === 'var' ? '/task/variables' : '/task/trials/factors'}/${pointerToken(name)}`
  const entry = valueAt(file, at)
  if (!isRecord(entry) || doubtful(at)) return null
  if (kind === 'factor') {
    const { uniform, choice, balancedShuffle } = entry
    if (Array.isArray(uniform)) return { values: null, types: new Set(['number']), least: uniform[0] }
    const values = choice ?? balancedShuffle
    return Array.isArray(values) ? rangeOfValues(values) : null
  }
  if (entry.countOf !== undefined) {
    const { inLast } = entry
    if (typeof inLast !== 'number') return null
    return { values: Array.from({ length: inLast + 1 }, (_, i) => i), types: new Set(['number']), inLast }
  }
  const { enum: allowed, initial, setting } = entry
  // A setting that is no number is a mistake of its own (./offers.ts)
  if (isRecord(setting) && typeof initial !== 'number') return null
  if (Array.isArray(allowed)) return rangeOfValues(allowed)
  if (!isScalar(initial)) return null
  const least = isRecord(setting) && typeof setting.min === 'number' ? { least: setting.min } : {}
  return { values: null, types: new Set([typeof initial]), ...least }
}

/**
 * The least `maxRun` that a balancedShuffle of these values can have, whatever its blocks: a value that is in the
 * list more than so many times as often as all the others together has to come more often in a row. Infinity if
 * there are no others.
 */
export function leastRun(values: readonly unknown[]): number {
  const counts = new Map<unknown, number>()
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)
  const most = Math.max(...counts.values())
  return Math.ceil(most / (values.length - most))
}

export const allows = (range: Range, value: Scalar): boolean =>
  (range.values ? range.values.includes(value) : range.types.has(typeof value))

export const shareType = (a: Range, b: Range): boolean => [...a.types].some(type => b.types.has(type))

/** Whether two sources can ever have the same value. */
export function overlap(a: Range, b: Range): boolean {
  if (a.values) return a.values.some(value => allows(b, value))
  if (b.values) return b.values.some(value => allows(a, value))
  return shareType(a, b)
}

const KIND_WORDS: Record<SourceKind, string> = {
  var: 'variable', param: 'parameter', factor: 'factor',
}
export const nameOf = (operand: Operand): string => (operand.kind === 'value' ? shown(operand.value)
  : `the ${KIND_WORDS[operand.kind]} ${quoted(operand.name)}`)

const TYPE_WORDS: Record<string, string> = { string: 'a text', number: 'a number', boolean: 'true or false' }

/** "is always a number", "can only be "left" or "right"" */
export function describe(range: Range): string {
  if (range.inLast !== undefined) return `can only be a whole number from 0 to ${range.inLast}`
  if (!range.values) return `is always ${[...range.types].map(type => TYPE_WORDS[type]).join(' or ')}`
  const values = [...new Set(range.values)]
  return values.length > 8 ? 'has other values' : `can only be ${listed(values, 'or')}`
}

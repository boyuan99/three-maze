// The generators' parameters: how a generator declares them, and the check that makes any set of
// values usable. Values come from a form, from a sidecar an older version wrote, or from a script, so
// nothing about them is taken for granted: what is missing gets its default, what is out of range the
// nearest limit, and every correction is one message for the field it concerns.
import { idFrom, uniqueIds } from './ids.ts'
import { checkPattern } from './patterns.ts'
import type { PatternSpec } from './patterns.ts'
import { cleanGrid } from './grid.ts'
import type {
  Condition, GeneratedScene, Generator, GridCells, ParameterMessage, ParameterSpec, ParameterValue,
  ParameterValues, Segment, SegmentsParameter,
} from './types.ts'

type Unkeyed<T> = T extends unknown ? Omit<T, 'key'> : never

/** A parameter without its key, which is its name in the declaration; T is the type of its value. */
export interface Field<T> {
  spec: Unkeyed<ParameterSpec>
  /** Never set: it carries the type. */
  value?: T
}

/** The section a parameter stands in, and when it is shown. */
interface Where { section?: string, when?: readonly Condition[] }

const where = ({ section = 'Size', when }: Where) =>
  ({ section, ...(when?.length ? { visibleWhen: when } : {}) })

/** Shorthand for a condition: is('task', true). */
export const is = (key: string, ...values: Array<string | number | boolean>): Condition =>
  ({ key, is: values })

// One function per type of parameter. Patterns among the defaults are written out in full, as
// checkParameters() leaves every value, so that comparing with the default tells whether a value was
// changed

export function length(label: string, help: string, value: number, min: number, max: number,
  at: Where & { step?: number } = {}): Field<number> {
  return { spec: { type: 'length', label, help, default: value, min, max, step: at.step ?? 1, ...where(at) } }
}

export function angle(label: string, help: string, value: number, min: number, max: number,
  at: Where & { step?: number } = {}): Field<number> {
  return { spec: { type: 'angle', label, help, default: value, min, max, step: at.step ?? 5, ...where(at) } }
}

export function integer(label: string, help: string, value: number, min: number, max: number,
  at: Where & { step?: number, unit?: string } = {}): Field<number> {
  const { step = 1, unit } = at
  const range = { default: value, min, max, step, ...(unit ? { unit } : {}) }
  return { spec: { type: 'integer', label, help, ...range, ...where(at) } }
}

export function toggle(label: string, help: string, value: boolean, at: Where = {}): Field<boolean> {
  return { spec: { type: 'toggle', label, help, default: value, ...where(at) } }
}

/** `options`: the label of every value, in the order they are offered. */
export function choice<const V extends string>(label: string, help: string, options: Record<V, string>,
  value: NoInfer<V>, at: Where = {}): Field<V> {
  const list = Object.entries<string>(options).map(([key, text]) => ({ value: key, label: text }))
  return { spec: { type: 'choice', label, help, default: value, options: list, ...where(at) } }
}

export function segments(label: string, help: string, value: Segment[],
  limits: { item: string, minLength: number, maxLength: number, maxCount?: number },
  at: Where = {}): Field<Segment[]> {
  const list = value.map(segment => ({ ...segment, look: checkPattern(segment.look).spec }))
  const range = { default: list, minCount: 1, maxCount: 24, ...limits }
  return { spec: { type: 'segments', label, help, ...range, ...where(at) } }
}

export function cells(label: string, help: string, value: GridCells, at: Where = {}): Field<GridCells> {
  return { spec: { type: 'cells', label, help, default: value, maxColumns: 41, maxRows: 41, ...where(at) } }
}

export function look(label: string, help: string, value: PatternSpec, at: Where = {}): Field<PatternSpec> {
  const { spec } = checkPattern(value)
  return { spec: { type: 'pattern', label, help, default: spec, ...where({ section: 'Look', ...at }) } }
}

type Fields = Record<string, Field<unknown>>
export type ValuesOf<P extends Fields> = { [K in keyof P]: P[K] extends Field<infer T> ? T : never }

/** A generator whose build() gets its values checked and with their types. */
export function defineGenerator<P extends Fields>(definition: {
  id: string
  title: string
  summary: string
  kind: Generator['kind']
  parameters: P
  /** Corrects values that do not fit each other, in place, and says so for the field concerned. */
  constrain?(values: ValuesOf<P>, say: (key: keyof P & string, message: string) => void): void
  build(values: ValuesOf<P>): GeneratedScene
}): Generator {
  const { id, title, summary, kind, parameters, constrain, build } = definition
  const generator: Generator = {
    id, title, summary, kind,
    parameters: Object.entries(parameters).map(([key, field]) => ({ key, ...field.spec }) as ParameterSpec),
    ...(constrain ? { constrain: (values, say) => constrain(values as unknown as ValuesOf<P>, say) } : {}),
    build: (values = {}) => build(checkParameters(generator, values).values as unknown as ValuesOf<P>),
  }
  return generator
}

/** The generator's own values. */
export function defaultValues(generator: Generator): ParameterValues {
  return Object.fromEntries(generator.parameters.map(p => [p.key, structuredClone(p.default)]))
}

/** Whether a parameter is shown and counts, given the values of the others. */
export function isVisible(spec: ParameterSpec, values: ParameterValues): boolean {
  return (spec.visibleWhen ?? []).every(({ key, is: allowed }) =>
    allowed.includes(values[key] as string | number | boolean))
}

/**
 * Usable values made of the given ones: complete, of the right type, within the limits, those between
 * parameters included. `messages` says what was changed, and what the author still has to put right
 * (a grid maze without a way to its goal); without any, the values were fine as given.
 */
export function checkParameters(
  generator: Generator, given: Readonly<Record<string, unknown>>,
): { values: ParameterValues, messages: ParameterMessage[] } {
  const messages: ParameterMessage[] = [], values: ParameterValues = {}
  const say = (key: string, message: string) => { messages.push({ key, message }) }
  for (const spec of generator.parameters) {
    const { key } = spec, value = given[key]
    values[key] = value === undefined ? structuredClone(spec.default)
      : checkValue(spec, value, message => say(key, message))
  }
  for (const key of Object.keys(given)) {
    if (!Object.hasOwn(values, key)) say(key, `${generator.title} has no parameter '${key}'; it is left out.`)
  }
  generator.constrain?.(values, say)
  return { values, messages }
}

type Say = (message: string) => void

/** A length to a micrometre, as it enters the file. */
const tidy = (value: number) => Math.round(value * 1e4) / 1e4 + 0

interface Range { default: number, min: number, max: number }

function checkNumber(value: unknown, range: Range, what: string, unit: string, say: Say): number {
  const { min, max } = range
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    say(`${what} must be a number; ${range.default}${unit} is used.`)
    return range.default
  }
  if (value >= min && value <= max) return tidy(value)
  const nearest = Math.min(max, Math.max(min, value))
  say(`${what} must be ${min} to ${max}${unit}; ${nearest}${unit} is used.`)
  return nearest
}

function checkValue(spec: ParameterSpec, value: unknown, say: Say): ParameterValue {
  switch (spec.type) {
    case 'length': return checkNumber(value, spec, spec.label, ' cm', say)
    case 'angle': return checkNumber(value, spec, spec.label, '°', say)
    case 'integer': {
      const number = checkNumber(value, spec, spec.label, spec.unit ? ` ${spec.unit}` : '', say)
      const whole = Math.round(number)
      if (whole !== number) say(`${spec.label} must be a whole number; ${whole} is used.`)
      return whole
    }
    case 'toggle':
      if (typeof value === 'boolean') return value
      say(`${spec.label} must be true or false; ${spec.default} is used.`)
      return spec.default
    case 'choice':
      if (spec.options.some(o => o.value === value)) return value as string
      say(`${spec.label} has no choice ${JSON.stringify(value)}; '${spec.default}' is used.`)
      return spec.default
    case 'pattern': {
      const { spec: pattern, messages } = checkPattern(value)
      messages.forEach(say)
      return pattern
    }
    case 'segments': return checkSegments(spec, value, say)
    case 'cells': {
      const { cells: grid, messages } = cleanGrid(value, spec.default, spec.maxColumns, spec.maxRows)
      messages.forEach(say)
      return grid
    }
  }
}

function checkSegments(spec: SegmentsParameter, value: unknown, say: Say): Segment[] {
  if (!Array.isArray(value) || value.length < spec.minCount) {
    say(`${spec.label} must be a list of at least ${spec.minCount} ${spec.item}; the default is used.`)
    return structuredClone(spec.default)
  }
  if (value.length > spec.maxCount) {
    say(`${spec.label} can be at most ${spec.maxCount}; the rest is left out.`)
  }
  const taken = uniqueIds()
  const range = { default: spec.default[0]!.length, min: spec.minLength, max: spec.maxLength }
  return value.slice(0, spec.maxCount).map((raw: unknown, i) => {
    const source = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    const wanted = typeof source.name === 'string' ? source.name : ''
    const name = taken(idFrom(wanted) || `${spec.item}${i + 1}`)
    if (name !== wanted) say(`${JSON.stringify(wanted)} cannot name a ${spec.item} here; '${name}' is used.`)
    const { spec: pattern, messages } = checkPattern(source.look)
    messages.forEach(message => say(`${name}: ${message}`))
    return {
      name,
      length: checkNumber(source.length, range, `The length of ${name}`, ' cm', say),
      look: pattern,
      ...(source.floor === true ? { floor: true } : {}),
    }
  })
}

// The fields of the form that asks for the animal, made of the one list that there is (schema/subject-v1.schema.json): a field that somebody adds
// there stands in the form by itself. What the form takes is what the rig runtime takes (threemaze/config/subject.py), which looks at the same
// list; what is wrong is said here at once, in words. Plain functions.
//
// Of a JSON Schema it knows what a list of such fields needs: text, numbers, yes or no, one of a few, a date, and their limits. A date is real, and
// not one that is still to come, which a schema cannot say.
import { lower } from '../../console/words.ts'

/** How long an answer holds: for the animal, for all its sessions of one day, or for one session */
export type Holds = 'once' | 'daily' | 'session'
export interface Field {
  name: string
  /** 'Weight', and the unit behind it if its title has one: 'Weight in g' */
  label: string
  unit: string
  /** What it is to be, as in 'a name in one line, for example m12' */
  hint: string
  kind: 'text' | 'number' | 'date' | 'choice'
  /** What can be chosen, as it stands in the form */
  options: readonly string[]
  holds: Holds
  isRequired: boolean
  rule: Rule
}
interface Rule {
  title?: string, description?: string, type?: string, format?: string, enum?: readonly unknown[], pattern?: string, asked?: string
  minimum?: number, maximum?: number, exclusiveMinimum?: number, exclusiveMaximum?: number
}
export interface Schema { required?: readonly string[], properties: Readonly<Record<string, Rule>> }

const YES_NO = [true, false]
const optionsOf = ({ enum: those, type }: Rule): readonly unknown[] | undefined => those ?? (type === 'boolean' ? YES_NO : undefined)
/** A value as it stands in its field */
export const textOf = (value: unknown): string => value === true ? 'yes' : value === false ? 'no' : value === undefined || value === null ? '' : String(value)

/** In the order of the list */
export const fieldsOf = ({ required = [], properties }: Schema): Field[] => Object.entries(properties).map(([name, rule]) => {
  const { title = name, description = '', type, format, asked } = rule, [, label = title, unit = ''] = /^(.+) in (\S+)$/.exec(title) ?? [], options = optionsOf(rule)
  return {
    name, label, unit, hint: description, options: options?.map(textOf) ?? [], isRequired: required.includes(name), rule,
    kind: options ? 'choice' : type === 'number' || type === 'integer' ? 'number' : format === 'date' ? 'date' : 'text',
    holds: asked === 'once' || asked === 'daily' ? asked : 'session'
  }
})

/** What is typed, as it goes into the record; undefined if nothing is. Or why it cannot be taken: a sentence that begins with 'It' */
export type Read = { value: unknown, why?: undefined } | { value?: undefined, why: string }
const no = (why: string): Read => ({ why: `${why}.` })

/** `today`: ms since 1970 */
export function readField({ kind, unit, hint, options, isRequired, rule }: Field, typed: string, today: number): Read {
  const text = typed.normalize('NFC').trim()
  if (!text) return isRequired ? no('It is missing') : { value: undefined }
  if (kind === 'choice') {
    const at = options.indexOf(text)
    return at < 0 ? no(`It is none of ${options.join(', ')}`) : { value: optionsOf(rule)![at] }
  }
  if (kind === 'number') return readNumber(rule, unit && text.endsWith(unit) ? text.slice(0, -unit.length).trim() : text)
  if (kind === 'date') return readDate(text, today)
  return rule.pattern && !new RegExp(rule.pattern, 'u').test(text) ? no(hint ? `It has to be ${hint}` : 'It is not written as it has to be') : { value: text }
}

/** With a point or a comma, as people type it */
function readNumber({ type, minimum, maximum, exclusiveMinimum, exclusiveMaximum }: Rule, text: string): Read {
  if (!/^[+\-\u2212]?(\d+([.,]\d*)?|[.,]\d+)$/.test(text)) return no('It is no number')
  const value = Number(text.replace(',', '.').replace('\u2212', '-'))
  if (type === 'integer' && !Number.isInteger(value)) return no('It has to be a whole number')
  if (exclusiveMinimum !== undefined && value <= exclusiveMinimum) return no(`It has to be more than ${exclusiveMinimum}`)
  if (minimum !== undefined && value < minimum) return no(`It has to be ${minimum} or more`)
  if (exclusiveMaximum !== undefined && value >= exclusiveMaximum) return no(`It has to be less than ${exclusiveMaximum}`)
  if (maximum !== undefined && value > maximum) return no(`It has to be ${maximum} or less`)
  return { value }
}

/** Year, month and day, with whatever between them. Of 8/9/2026 nobody knows which is the month */
function readDate(text: string, today: number): Read {
  const [, year, month, day] = /^(\d{4})[-/. ]?(\d{1,2})[-/. ]?(\d{1,2})$/.exec(text)?.map(Number) ?? []
  if (year === undefined || month === undefined || day === undefined) return no('Write it as year, month and day: 2026-08-31')
  const date = new Date(year, month - 1, day)
  if (date.getMonth() !== month - 1 || date.getDate() !== day) return no('There is no such day')
  if (date.getTime() > today) return no('It is still to come')
  return { value: [String(year), ...[month, day].map(part => String(part).padStart(2, '0'))].join('-') }
}

/** A number that is far from the last one of this animal is often a slip of the hand, as 243 for 24.3. It is taken all the same */
export const isFarFrom = (value: unknown, last: unknown): boolean =>
  typeof value === 'number' && typeof last === 'number' && last > 0 && (value > 1.25 * last || value < 0.8 * last)

/** 'Weight: it is no number.', for whoever has pressed Run */
export const inWords = ({ label }: Field, why: string): string => `${label}: ${lower(why)}`

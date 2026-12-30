// Numbers as people type and read them. A field takes arithmetic ('100/2+5'), other units if it is given some
// ('1.2 m' in a field in cm), and changes relative to the value that is there ('+=5', '*=2'); it shows at most
// four decimals without trailing zeros. A value is rounded to 1e-6, so that 0.1 + 0.2 is 0.3.

/** Rounds away binary residue: 30.000000000000004 -> 30. Never -0. */
export function tidy(value: number, digits = 6): number {
  const rounded = Number(value.toFixed(digits))
  return rounded === 0 ? 0 : rounded
}

/** A number as one types it: '-5.5', without zeros at its end. */
export function formatNumber(value: number, digits = 4): string {
  if (!Number.isFinite(value)) return ''
  const text = value.toFixed(digits)
  const short = text.includes('.') ? text.replace(/\.?0+$/, '') : text
  return short === '-0' ? '0' : short
}

/** The same as one reads it, with a real minus sign. */
export const numberText = (value: number, digits = 4): string => formatNumber(value, digits).replace('-', '\u2212')

/** The units one can type, and what a number in each is in the field's own: { mm: value => value / 10 } in cm. */
export type Units = Readonly<Record<string, (value: number) => number>>

export interface NumberField {
  /** The value now, for relative input; null when several different values are selected. */
  current?: number | null
  /** What can stand behind a number. */
  units?: Units
}

export type Parsed = { ok: true, value: number } | { ok: false, reason: string }

const no = (reason: string): Parsed => ({ ok: false, reason })

/** The value a person typed, or why it is none. */
export function parseNumber(text: string, field: NumberField = {}): Parsed {
  let source = text.trim().replace(/\u2212/g, '-').replace(/[\u00d7]/g, '*').replace(/[\u00f7]/g, '/')
  if (source === '') return no('Enter a number')
  const relative = /^([+\-*/])=/.exec(source)
  if (relative) {
    if (field.current === null || field.current === undefined) return no('The selected objects have different values')
    source = `(${field.current})${relative[1]}(${source.slice(2)})`
  }
  let at = 0
  const skip = () => { while (source[at] === ' ') at++ }
  const eat = (ch: string) => { skip(); if (source[at] === ch) { at++; return true } return false }
  // Recursive descent: sum > product > sign > number or bracket
  function sum(): number {
    let value = product()
    for (;;) {
      if (eat('+')) value += product()
      else if (eat('-')) value -= product()
      else return value
    }
  }
  function product(): number {
    let value = sign()
    for (;;) {
      if (eat('*')) value *= sign()
      else if (eat('/')) value /= sign()
      else return value
    }
  }
  function sign(): number {
    if (eat('-')) return -sign()
    if (eat('+')) return sign()
    return atom()
  }
  function atom(): number {
    if (eat('(')) {
      const value = sum()
      if (!eat(')')) throw new SyntaxError('A bracket is not closed')
      return value
    }
    skip()
    // A comma may be a decimal comma: '2,5' is 2.5
    const match = /^(\d+(?:[.,]\d*)?|[.,]\d+)(?:e([+-]?\d+))?/i.exec(source.slice(at))
    if (!match) throw new SyntaxError(at < source.length ? `Cannot read "${source.slice(at)}"` : 'The number is missing')
    at += match[0].length
    const value = Number(match[1]!.replace(',', '.') + (match[2] ? `e${match[2]}` : ''))
    skip()
    const unit = /^[A-Za-z\u00b5%]+/.exec(source.slice(at))?.[0] ?? ''
    if (!field.units && /^(mm|cm|m)$/.test(unit)) throw new SyntaxError(`This is not a length: remove "${unit}"`)
    if (!field.units || !Object.hasOwn(field.units, unit)) return value
    at += unit.length
    return field.units[unit]!(value)
  }
  try {
    const value = sum()
    skip()
    if (at < source.length) return no(`Cannot read "${source.slice(at)}"`)
    if (!Number.isFinite(value)) return no('The result is not a number')
    return { ok: true, value: tidy(value) }
  } catch (error) {
    return no(error instanceof SyntaxError ? error.message : 'Cannot read this')
  }
}

// The strict JSON parser for experiment files (ADR-0005 F4; plan item TS-03): RFC 8259 and nothing
// looser, so that a file means the same to every program that reads it. It exists because of three
// things JSON.parse does not do:
//
// - a key written twice in one object is an error: JSON.parse and Python's json.loads both keep the
//   last one without a word, and a repeated id is a repeated key (F4);
// - every value keeps its place in the text, so that a diagnostic's pointer leads to a line and a
//   click in the text leads to the object it is in;
// - a syntax error says what to change in words that need no knowledge of JSON: the comma too many,
//   the comma missing, single quotes and comments are what people and language models write.
//
// The first syntax error ends the parse (what follows it cannot be trusted). A repeated key does not:
// the value is complete then, with the last one, as JSON.parse would give it.
import { pointerKeys, pointerToken } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'

/** Containers inside each other; an experiment needs about ten, plus one or two per nested group. */
export const MAX_DEPTH = 200

export interface TextRange {
  /** Offsets in the text (UTF-16 units, as strings and editors count); `end` is just after the value. */
  start: number
  end: number
  /** Where it starts, both from 1. */
  line: number
  column: number
}

export interface TextPositions {
  /**
   * Where the value a JSON Pointer names stands in the text; null if there is none. Of a key written
   * twice it is the second one's value. After a syntax error there are no values, and '' (the
   * pointer of the TM101 diagnostic) gives the place of the error.
   */
  rangeOf(pointer: string): TextRange | null
  /**
   * The JSON Pointer of the innermost value at an offset. A member reaches from its key to the end
   * of its value, and a caret just behind a value still counts as in it. '' outside of everything.
   */
  pointerAt(offset: number): string
}

export interface ParsedText {
  /** Undefined after a syntax error. */
  value: unknown
  /** One TM101 for a syntax error, or a TM102 for every key that repeats an earlier one. */
  diagnostics: Diagnostic[]
  positions: TextPositions
}

/** Every value of the text, in the order of the text; a child comes after its parent. */
interface ValueTable {
  start: number[]
  end: number[]
  /** Where it begins with its key: the key's opening quote, for an item of a list its start. */
  from: number[]
  parent: number[]
  /** Its key or index in the parent. */
  name: Array<string | number>
  /** The first value after its last descendant. */
  next: number[]
}

/** Carries a syntax error out of the recursion; it never leaves this module. */
class SyntaxProblem extends Error {
  readonly offset: number

  constructor(offset: number, message: string) {
    super(message)
    this.offset = offset
  }
}

const QUOTE = 0x22, BACKSLASH = 0x5c, COMMA = 0x2c, COLON = 0x3a, MINUS = 0x2d, PLUS = 0x2b, DOT = 0x2e
const ZERO = 0x30, NINE = 0x39, OPEN_LIST = 0x5b, CLOSE_LIST = 0x5d, OPEN_OBJECT = 0x7b, CLOSE_OBJECT = 0x7d
const LOWER_E = 0x65, UPPER_E = 0x45, LOWER_U = 0x75

const ESCAPES: Record<string, string> = {
  '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t',
}

/** Words other languages write where JSON has true, false or null, and numbers JSON cannot hold. */
const FOREIGN_WORDS: Record<string, string> = {
  true: 'write true in small letters',
  false: 'write false in small letters',
  yes: 'write true',
  no: 'write false',
  none: 'the file has no word for "nothing"; leave the key out',
  null: 'the file has no word for "nothing"; leave the key out',
  nil: 'the file has no word for "nothing"; leave the key out',
  undefined: 'the file has no word for "nothing"; leave the key out',
  nan: 'a number was expected',
  infinity: 'a number was expected; there is none without a limit',
}

export function parseExperimentText(text: string): ParsedText {
  const lines = createLines(text)
  const table: ValueTable = { start: [], end: [], from: [], parent: [], name: [], next: [] }
  const repeated: Array<{ node: number, key: string, first: number, second: number }> = []
  let at = 0

  const fail = (offset: number, message: string): never => {
    throw new SyntaxProblem(offset, message)
  }
  const lineOf = (offset: number) => lines.place(offset).line

  function skipSpace(): void {
    for (;;) {
      const c = text.charCodeAt(at)
      if (c === 0x20 || c === 0x0a || c === 0x0d || c === 0x09) at++
      else return
    }
  }

  /** The value at `at`; `from`, `parent` and `name` say where it belongs. */
  function value(from: number, parent: number, name: string | number, depth: number): unknown {
    const node = table.start.length
    table.start.push(at)
    table.end.push(at)
    table.from.push(from)
    table.parent.push(parent)
    table.name.push(name)
    table.next.push(node + 1)
    const c = text.charCodeAt(at)
    let result: unknown
    if (c === QUOTE) result = string()
    else if (c === OPEN_OBJECT) result = object(node, depth + 1)
    else if (c === OPEN_LIST) result = list(node, depth + 1)
    else if ((c >= ZERO && c <= NINE) || c === MINUS) result = number()
    else if (text.startsWith('true', at)) result = word('true', true)
    else if (text.startsWith('false', at)) result = word('false', false)
    else if (text.startsWith('null', at)) result = word('null', null)
    else noValue()
    table.end[node] = at
    table.next[node] = table.start.length
    return result
  }

  function word(name: string, meaning: boolean | null): boolean | null {
    if (/[\w$]/.test(text.charAt(at + name.length))) noValue()
    at += name.length
    return meaning
  }

  function object(node: number, depth: number): Record<string, unknown> {
    const open = at++
    if (depth > MAX_DEPTH) tooDeep(open)
    const result: Record<string, unknown> = {}
    skipSpace()
    if (text.charCodeAt(at) === CLOSE_OBJECT) {
      at++
      return result
    }
    for (;;) {
      const keyAt = at
      if (text.charCodeAt(at) !== QUOTE) noKey(open)
      const key = string()
      skipSpace()
      if (text.charCodeAt(at) !== COLON) noColon(open, key)
      const colon = at++
      skipSpace()
      const c = text.charCodeAt(at)
      if (c === COMMA || c === CLOSE_OBJECT || c === CLOSE_LIST) {
        fail(colon, `the key ${quoted(key)} has no value`)
      }
      if (Object.hasOwn(result, key)) {
        repeated.push({ node, key, first: firstMember(node, key), second: keyAt })
      }
      const member = value(keyAt, node, key, depth)
      // Assigning to __proto__ would set the prototype; JSON.parse makes it a key like any other
      if (key === '__proto__') {
        Object.defineProperty(result, key, {
          value: member, writable: true, enumerable: true, configurable: true,
        })
      } else result[key] = member
      const ended = at
      skipSpace()
      const after = text.charCodeAt(at)
      if (after === CLOSE_OBJECT) {
        at++
        return result
      }
      if (after !== COMMA) noSeparator(open, ended)
      const comma = at++
      skipSpace()
      if (text.charCodeAt(at) === CLOSE_OBJECT) trailingComma(comma, '}')
    }
  }

  function list(node: number, depth: number): unknown[] {
    const open = at++
    if (depth > MAX_DEPTH) tooDeep(open)
    const result: unknown[] = []
    skipSpace()
    if (text.charCodeAt(at) === CLOSE_LIST) {
      at++
      return result
    }
    for (;;) {
      if (text.charCodeAt(at) === COMMA) fail(at, 'an entry is missing before this comma')
      if (Number.isNaN(text.charCodeAt(at))) unclosed(open)
      result.push(value(at, node, result.length, depth))
      const ended = at
      skipSpace()
      const after = text.charCodeAt(at)
      if (after === CLOSE_LIST) {
        at++
        return result
      }
      if (after !== COMMA) noSeparator(open, ended)
      const comma = at++
      skipSpace()
      if (text.charCodeAt(at) === CLOSE_LIST) trailingComma(comma, ']')
    }
  }

  function string(): string {
    const open = at
    let from = ++at
    let out = ''
    for (;;) {
      const c = text.charCodeAt(at)
      if (c === QUOTE) return out + text.slice(from, at++)
      if (c === BACKSLASH) {
        out += text.slice(from, at) + escape()
        from = at
      } else if (c >= 0x20) at++
      else if (c === 0x09) fail(at, 'a tab inside text is written \\t')
      else if (Number.isNaN(c) || c === 0x0a || c === 0x0d) {
        fail(open, 'the text that starts here has no closing " in this line')
      } else fail(at, `text cannot hold the control character ${codePoint(c)}`)
    }
  }

  function escape(): string {
    const backslash = at++
    if (text.charCodeAt(at) === LOWER_U) {
      const hex = text.slice(at + 1, at + 5)
      if (!/^[0-9a-fA-F]{4}$/.test(hex)) fail(backslash, 'after \\u come four hexadecimal digits')
      at += 5
      return String.fromCharCode(parseInt(hex, 16))
    }
    const meaning = ESCAPES[text.charAt(at)]
    if (meaning === undefined) {
      fail(backslash, 'a backslash inside text is written \\\\; '
        + 'paths use forward slashes, as in "assets/wall.png"')
    }
    at++
    return meaning!
  }

  function digits(): void {
    for (;;) {
      const c = text.charCodeAt(at)
      if (c >= ZERO && c <= NINE) at++
      else return
    }
  }
  const digitAhead = () => {
    const c = text.charCodeAt(at)
    return c >= ZERO && c <= NINE
  }

  function number(): number {
    const from = at
    if (text.charCodeAt(at) === MINUS) at++
    if (!digitAhead()) {
      fail(from, text.charCodeAt(at) === DOT ? 'a number starts with a digit: write -0.5, not -.5'
        : 'a digit is missing after the minus sign')
    }
    if (text.charCodeAt(at) === ZERO) {
      at++
      if (/[xX]/.test(text.charAt(at))) {
        fail(from, 'a number is written in decimal digits; a colour is text, "#rrggbb"')
      }
      if (digitAhead()) fail(from, 'a number does not start with a 0 before other digits')
    } else digits()
    if (text.charCodeAt(at) === DOT) {
      at++
      if (!digitAhead()) fail(from, 'a digit is missing after the decimal point')
      digits()
    }
    const e = text.charCodeAt(at)
    if (e === LOWER_E || e === UPPER_E) {
      at++
      const sign = text.charCodeAt(at)
      if (sign === PLUS || sign === MINUS) at++
      if (!digitAhead()) fail(from, 'the exponent of this number has no digits')
      digits()
    }
    if (/[\w$.%\u00b0]/.test(text.charAt(at))) {
      const rest = /^[^\s,\]}]*/.exec(text.slice(at, at + 20))![0]
      const hint = /^[a-z%\u00b0]/i.test(rest) ? '; a number stands without a unit' : ''
      fail(from, `${text.slice(from, at)}${rest} is not a number${hint}`)
    }
    return Number(text.slice(from, at))
  }

  // ---- what went wrong, in words ----

  function firstMember(node: number, key: string): number {
    for (let child = node + 1; child < table.start.length; child = table.next[child]!) {
      if (table.name[child] === key) return table.from[child]!
    }
    return table.start[node]!
  }

  function tooDeep(offset: number): never {
    return fail(offset, `the brackets are nested more than ${MAX_DEPTH} deep`)
  }

  function trailingComma(comma: number, close: string): never {
    return fail(comma, `there is a comma too many (a trailing comma) before the closing ${close}; remove it`)
  }

  function unclosed(open: number): never {
    const bracket = text.charAt(open)
    return fail(text.length, `the file ends before the ${bracket} of line ${lineOf(open)} is closed: `
      + `a ${bracket === '{' ? '}' : ']'} is missing`)
  }

  /** Comments and foreign quotation marks, wherever something else was expected. */
  function commonSlips(): void {
    const c = text.charAt(at)
    const pair = text.slice(at, at + 2)
    if (pair === '//' || pair === '/*' || c === '#') {
      fail(at, 'the file cannot hold comments; notes go into "description" of "meta" or into a "label"')
    }
    if (c === "'" || c === '`') {
      const wrong = c === "'" ? 'single quotes' : 'backquotes'
      fail(at, `text and keys stand in double quotes ("), not in ${wrong}`)
    }
    if (c !== '' && '\u201c\u201d\u201e\u2018\u2019\u00ab\u00bb'.includes(c)) {
      fail(at, `text and keys stand in straight double quotes ("), not in typographic ones (${c})`)
    }
    // Ordinary white space has been skipped; what is left comes from web pages and word processors
    if (/[\s\u200b\ufeff]/.test(c)) {
      const which = codePoint(c.charCodeAt(0))
      fail(at, `there is an invisible character (${which}) here; write an ordinary space`)
    }
  }

  function noValue(): never {
    commonSlips()
    const c = text.charAt(at)
    if (c === '') return fail(at, 'the file ends where a value was expected')
    const name = /^[A-Za-z_$][\w$]*/.exec(text.slice(at, at + 40))?.[0]
    if (name) {
      const word = name.toLowerCase()
      return fail(at, Object.hasOwn(FOREIGN_WORDS, word)
        ? `${name} is not a value here: ${FOREIGN_WORDS[word]}`
        : `text stands in double quotes: "${name}"`)
    }
    if (c === '+') return fail(at, 'a number has no plus sign')
    if (c === '.') return fail(at, 'a number starts with a digit: write 0.5, not .5')
    if (c === '(') return fail(at, 'a list of values stands in square brackets, [ ], not in ( )')
    if (c === ']' || c === '}') return fail(at, `there is a ${c} where a value was expected`)
    return fail(at, `${c} cannot stand here; a value was expected: `
      + 'text in double quotes, a number, true, false, [ ] or { }')
  }

  function noKey(open: number): never {
    commonSlips()
    const c = text.charAt(at)
    if (c === '') return unclosed(open)
    if (c === ',') return fail(at, 'an entry is missing before this comma')
    if (c === ']') return wrongClose(open)
    const name = /^[A-Za-z_$][\w$-]*/.exec(text.slice(at, at + 60))?.[0]
    if (name) return fail(at, `a key stands in double quotes: "${name}"`)
    return fail(at, `${c} cannot stand here; a key in double quotes was expected, such as "size"`)
  }

  function noColon(open: number, key: string): never {
    commonSlips()
    const c = text.charAt(at)
    if (c === '') return unclosed(open)
    if (c === '=') return fail(at, `between the key ${quoted(key)} and its value stands a colon (:), not =`)
    if (c === ',' || c === '}') return fail(at, `the key ${quoted(key)} has no value`)
    return fail(at, `a colon (:) is missing between the key ${quoted(key)} and its value`)
  }

  function wrongClose(open: number): never {
    const right = text.charAt(open) === '{' ? '}' : ']'
    return fail(at, `the ${text.charAt(open)} of line ${lineOf(open)} is closed with ${text.charAt(at)}; `
      + `it needs a ${right}`)
  }

  /** Neither a comma nor the closing bracket follows an entry that ended at `ended`. */
  function noSeparator(open: number, ended: number): never {
    commonSlips()
    const c = text.charAt(at)
    const inList = text.charAt(open) === '['
    if (c === '') return unclosed(open)
    if (c === ']' || c === '}') return wrongClose(open)
    if (c === ';') return fail(at, 'entries are separated by commas, not by semicolons')
    if (c === ':') {
      return fail(at, inList ? 'a list in [ ] holds values only; a key and its value stand in { }'
        : 'there is a second colon after one key')
    }
    if (at === ended && text.charAt(ended - 1) === '"' && /\w/.test(c)) {
      return fail(at, 'this text ends too early: a quotation mark inside text is written \\"')
    }
    return fail(ended, `a comma is missing here, before ${upcoming()}`)
  }

  /** The next piece of the text, short enough for a message. */
  function upcoming(): string {
    const piece = /^(?:"[^"\n\r]{0,30}"?|[\w$.+-]{1,30}|.)/u.exec(text.slice(at, at + 40))?.[0] ?? ''
    return piece.startsWith('"') && !piece.endsWith('"') ? `${piece}…"` : piece
  }

  try {
    if (text.charCodeAt(0) === 0xfeff) {
      fail(0, 'the file starts with an invisible mark (BOM); save it as "UTF-8" instead of "UTF-8 with BOM"')
    }
    skipSpace()
    if (at === text.length) fail(at, 'the file is empty')
    const result = value(at, -1, '', 0)
    skipSpace()
    if (at < text.length) {
      commonSlips()
      const c = text.charAt(at)
      fail(at, c === '}' || c === ']' ? `there is one ${c} too many`
        : `the file goes on after its end: ${upcoming()} belongs to nothing`)
    }
    return {
      value: result,
      diagnostics: repeated.map(({ node, key, first, second }) => ({
        severity: 'error',
        code: 'TM102',
        pointer: `${pointerTo(table, node)}/${pointerToken(key)}`,
        message: `Line ${lineOf(second)}: the key ${quoted(key)} was already written in line `
          + `${lineOf(first)}. Remove or rename one of the two; only this one would count.`,
      })),
      positions: createPositions(table, lines),
    }
  } catch (error) {
    if (!(error instanceof SyntaxProblem)) throw error
    const { offset, message } = error
    const { line, column } = lines.place(offset)
    const range = { start: offset, end: Math.min(offset + 1, text.length), line, column }
    const place = `Line ${line}, column ${column}`
    return {
      value: undefined,
      diagnostics: [{ severity: 'error', code: 'TM101', pointer: '', message: `${place}: ${message}.` }],
      positions: { rangeOf: pointer => (pointer === '' ? { ...range } : null), pointerAt: () => '' },
    }
  }
}

const codePoint = (c: number): string => `U+${c.toString(16).padStart(4, '0').toUpperCase()}`

/** Text as JSON writes it, cut to a length that suits a message. */
function quoted(text: string): string {
  return JSON.stringify(text.length > 40 ? `${text.slice(0, 40)}…` : text)
}

interface Lines { place(offset: number): { line: number, column: number } }

/** Lines and columns from 1; a line ends with LF, CR LF or CR. The index is made when first needed. */
function createLines(text: string): Lines {
  let starts: number[] | null = null
  return {
    place(offset) {
      if (!starts) {
        starts = [0]
        for (let i = 0; i < text.length; i++) {
          const c = text.charCodeAt(i)
          if (c === 0x0a || (c === 0x0d && text.charCodeAt(i + 1) !== 0x0a)) starts.push(i + 1)
        }
      }
      const line = lastAtMost(starts, offset)
      return { line: line + 1, column: offset - starts[line]! + 1 }
    },
  }
}

/** Index of the last entry of an ascending list that is <= x; the first entry must be. */
function lastAtMost(list: readonly number[], x: number): number {
  let low = 0, high = list.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (list[middle]! <= x) low = middle
    else high = middle - 1
  }
  return low
}

function pointerTo(table: ValueTable, node: number): string {
  let text = ''
  for (let n = node; n > 0; n = table.parent[n]!) text = `/${pointerToken(table.name[n]!)}${text}`
  return text
}

function createPositions(table: ValueTable, lines: Lines): TextPositions {
  /** The child of a value by key or index; of a repeated key the last one. */
  function child(node: number, key: string): number {
    const index = /^(?:0|[1-9][0-9]*)$/.test(key) ? Number(key) : -1
    let found = -1
    for (let n = node + 1; n < table.next[node]!; n = table.next[n]!) {
      const name = table.name[n]
      if (name === key || name === index) found = n
    }
    return found
  }
  return {
    rangeOf(pointer) {
      if (pointer !== '' && !pointer.startsWith('/')) return null
      let node = 0
      for (const key of pointerKeys(pointer)) {
        node = child(node, key)
        if (node < 0) return null
      }
      return { start: table.start[node]!, end: table.end[node]!, ...lines.place(table.start[node]!) }
    },
    pointerAt(offset) {
      if (!(offset >= table.start[0]!)) return ''
      let node = lastAtMost(table.from, offset)
      while (node > 0 && offset > table.end[node]!) node = table.parent[node]!
      return pointerTo(table, node)
    },
  }
}

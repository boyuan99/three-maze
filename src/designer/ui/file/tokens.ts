// A line of the text in the few tones it is printed in: names of things strong, keys and punctuation
// quiet, texts and numbers in ink. What is a name follows from where the line stands (./scan.ts): the
// keys of worlds, materials, zones, states and the like, and the value of every "id".
import type { Scan } from './scan.ts'
import { lineText } from './scan.ts'

export type TokenKind = 'space' | 'key' | 'name' | 'text' | 'number' | 'word' | 'mark' | 'other'
export interface Token {
  kind: TokenKind
  text: string
  /** Where it begins in its line. */
  at: number
}

/** Keys whose members carry names an author chose. */
const NAMED = new Set([
  'worlds', 'textures', 'materials', 'spawns', 'zones', 'variables', 'buttons', 'guards', 'factors', 'states', 'on', 'params',
  'taskParams',
])

const PIECE = /(\s+)|("(?:[^"\\]|\\.)*"?)(\s*:)?|(-?\d[\w.+-]*)|(true|false|null)(?![\w])|([{}[\],:])|([^\s"{}[\],:]+)/g

export function tokensOf(scan: Scan, line: number): Token[] {
  const text = lineText(scan, line)
  const tokens: Token[] = []
  // The container the next piece stands in: its key, and whether it is a list
  const open: string[] = []
  const around = scan.inside[line]!
  let key = ''
  const holder = () => open.length ? open.at(-1)! : around >= 0 ? scan.containers[around]!.key : ''
  for (const match of text.matchAll(PIECE)) {
    const at = match.index, [piece, space, string, colon, number, word, mark] = match
    if (space !== undefined) tokens.push({ kind: 'space', text: piece, at })
    else if (string !== undefined) {
      if (colon !== undefined) {
        key = string.slice(1, -1)
        tokens.push({ kind: NAMED.has(holder()) ? 'name' : 'key', text: string, at })
        tokens.push({ kind: 'mark', text: colon, at: at + string.length })
      } else tokens.push({ kind: key === 'id' ? 'name' : 'text', text: string, at })
    } else if (number !== undefined) tokens.push({ kind: 'number', text: piece, at })
    else if (word !== undefined) tokens.push({ kind: 'word', text: piece, at })
    else if (mark !== undefined) {
      if (mark === '{' || mark === '[') open.push(key)
      else if (mark === '}' || mark === ']') open.pop()
      if (mark !== ':') key = ''
      tokens.push({ kind: 'mark', text: piece, at })
    } else tokens.push({ kind: 'other', text: piece, at })
  }
  return tokens
}

export interface Piece extends Token {
  /** Something is wrong with it. */
  wrong: boolean
  /** It matches what is searched for; 'found': the match one is at. */
  match: '' | 'match' | 'found'
}

/** Ranges within a line, from and to in characters. */
export interface Stretch { from: number, to: number }

/** Cuts tokens where an error or a match begins or ends. */
export function decorate(
  tokens: readonly Token[], wrong: readonly Stretch[], matches: ReadonlyArray<Stretch & { here: boolean }>,
): Piece[] {
  if (!wrong.length && !matches.length) return tokens.map(token => ({ ...token, wrong: false, match: '' }))
  const cuts = [...wrong, ...matches].flatMap(({ from, to }) => [from, to])
  return tokens.flatMap((token) => {
    const end = token.at + token.text.length
    const at = [...new Set([token.at, ...cuts.filter(cut => cut > token.at && cut < end), end])].sort((a, b) => a - b)
    return at.slice(0, -1).map((from, i): Piece => {
      const to = at[i + 1]!, covers = (s: Stretch) => s.from <= from && s.to >= to
      const text = token.text.slice(from - token.at, to - token.at), match = matches.find(covers)
      return { kind: token.kind, text, at: from, wrong: wrong.some(covers), match: match ? (match.here ? 'found' : 'match') : '' }
    })
  })
}

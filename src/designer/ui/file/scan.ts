// What one reading of the text's characters tells, whether it is valid or not: where its lines begin,
// which brackets belong together and under which key each stands. The File workspace takes from it what
// it needs with every key press: line numbers, what can be folded, how far to indent and which names
// are names of things. Whether the text is an experiment says src/experiment; that takes longer and
// follows after a pause.
export interface Container {
  kind: '{' | '['
  /** Offsets of its two brackets; `close` is -1 while there is none. */
  open: number
  close: number
  /** The key it stands under; '' in a list. */
  key: string
  /** Index of the container it is in; -1 for the outermost. */
  parent: number
}

export interface Scan {
  text: string
  /** Offset of the first character of every line. */
  starts: number[]
  containers: Container[]
  /** For every line the innermost container that is open where it begins, or -1. */
  inside: number[]
}

const QUOTE = 34, BACKSLASH = 92, NEWLINE = 10, COLON = 58, COMMA = 44
const OPEN_OBJECT = 123, CLOSE_OBJECT = 125, OPEN_LIST = 91, CLOSE_LIST = 93

export function scan(text: string): Scan {
  const starts = [0], inside = [-1]
  const containers: Container[] = []
  let current = -1, key = '', from = -1, to = -1
  for (let i = 0; i < text.length; i++) {
    switch (text.charCodeAt(i)) {
      case QUOTE: {
        const begin = ++i
        // A text ends with its line: a quotation mark that is missing spoils one line, not the rest
        for (;; i++) {
          const c = text.charCodeAt(i)
          if (c === BACKSLASH) i++
          else if (c === QUOTE || c === NEWLINE || i >= text.length) break
        }
        from = begin
        to = Math.min(i, text.length)
        if (text.charCodeAt(i) === NEWLINE) i--
        break
      }
      case NEWLINE:
        starts.push(i + 1)
        inside.push(current)
        break
      case COLON:
        key = from >= 0 ? text.slice(from, to) : ''
        break
      case COMMA:
        key = ''
        from = -1
        break
      case OPEN_OBJECT: case OPEN_LIST:
        containers.push({ kind: text[i] as '{' | '[', open: i, close: -1, key, parent: current })
        current = containers.length - 1
        key = ''
        from = -1
        break
      case CLOSE_OBJECT: case CLOSE_LIST: {
        // A bracket of the wrong kind, or one too many, closes nothing
        const kind = text[i] === '}' ? '{' : '['
        let match = current
        while (match >= 0 && containers[match]!.kind !== kind) match = containers[match]!.parent
        if (match >= 0) {
          containers[match]!.close = i
          current = containers[match]!.parent
        }
        key = ''
        from = -1
        break
      }
    }
  }
  return { text, starts, containers, inside }
}

/** The index of the last of some rising numbers that is not above a value; 0 if they all are. */
export function lastUpTo(numbers: readonly number[], value: number): number {
  let low = 0, high = numbers.length - 1
  while (low < high) {
    const middle = (low + high + 1) >> 1
    if (numbers[middle]! <= value) low = middle
    else high = middle - 1
  }
  return low
}

/** The line an offset is in, from 0. */
export const lineAt = ({ starts }: Pick<Scan, 'starts'>, offset: number): number => lastUpTo(starts, offset)

/** A line without its line end. */
export function lineText({ text, starts }: Scan, line: number): string {
  const end = line + 1 < starts.length ? starts[line + 1]! - 1 : text.length
  return text.slice(starts[line], text.charCodeAt(end - 1) === 13 ? end - 1 : end)
}

/** Lines that can be folded: from a line that ends with an open bracket to the one that closes it. */
export function foldsOf(s: Scan): Map<number, number> {
  const folds = new Map<number, number>()
  for (const { open, close } of s.containers) {
    if (close < 0) continue
    const first = lineAt(s, open), last = lineAt(s, close)
    // Of several that open on a line the outermost comes first
    if (last - first >= 2 && !folds.has(first)) folds.set(first, last)
  }
  return folds
}

/**
 * The bracket somebody forgot to close, and where its closing one belongs. Read by the brackets alone,
 * every bracket after it closes the wrong one and the outermost is left open at the end of the file; the
 * indentation tells which one it was: the first that is closed by a bracket farther to the left.
 */
export function unclosed(s: Scan): { line: number, at: number, by: string } | null {
  const indent = (line: number) => /^ */.exec(lineText(s, line))![0].length
  let first: Container | null = null
  for (const container of s.containers) {
    if (container.close < 0) continue
    const line = lineAt(s, container.close)
    const beginsLine = s.text.slice(s.starts[line], container.close).trim() === ''
    if (beginsLine && indent(line) < indent(lineAt(s, container.open)) && (!first || container.close < first.close)) first = container
  }
  // Nothing closes the innermost one that is left open at the end
  first ??= s.containers.filter(container => container.close < 0).at(-1) ?? null
  if (!first) return null
  // It ends before the next line that is not farther in than the one it begins in
  const line = lineAt(s, first.open), depth = indent(line)
  let last = line, comma = ''
  for (let next = line + 1; next < s.starts.length; next++) {
    const text = lineText(s, next)
    if (text.trim() === '') continue
    if (indent(next) <= depth) {
      if (!/^\s*[}\]]/.test(text)) comma = ','
      break
    }
    last = next
  }
  const at = s.starts[last]! + lineText(s, last).length, bracket = first.kind === '{' ? '}' : ']'
  return { line, at, by: `\n${' '.repeat(depth)}${bracket}${comma}` }
}

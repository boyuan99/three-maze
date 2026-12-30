// The text with some objects folded: the lines that show, and how a place or a change in what shows
// leads to the whole text and back. Folding takes whole lines away between an opening bracket and its
// closing one, so that what shows is still made of lines of the text and can be edited like it.
import { lastUpTo, lineAt } from './scan.ts'
import type { Scan } from './scan.ts'

export interface Shown {
  /** The lines that show, as numbers of lines of the whole text; null: all of them. */
  lines: number[] | null
  /** What shows, as one text. */
  text: string
  /** Offset of each line that shows, in that text. */
  starts: number[]
  scan: Scan
}

/** Folds the lines after each of `folded` up to the one before its closing bracket. */
export function fold(scan: Scan, folds: ReadonlyMap<number, number>, folded: ReadonlySet<number>): Shown {
  if (![...folded].some(line => folds.has(line))) return { lines: null, text: scan.text, starts: scan.starts, scan }
  const lines: number[] = [], starts: number[] = []
  let text = ''
  for (let line = 0; line < scan.starts.length;) {
    lines.push(line)
    starts.push(text.length)
    text += scan.text.slice(scan.starts[line], scan.starts[line + 1])
    const last = folded.has(line) ? folds.get(line) : undefined
    line = last ?? line + 1
  }
  return { lines, text, starts, scan }
}

/** An offset of what shows, in the whole text. */
export function toWhole(shown: Shown, offset: number): number {
  if (!shown.lines) return offset
  const line = lineAt(shown, offset)
  return shown.scan.starts[shown.lines[line]!]! + offset - shown.starts[line]!
}

/** An offset of the whole text, in what shows; a place in a fold is the end of the line it is folded behind. */
export function toShown(shown: Shown, offset: number): number {
  const { lines, starts, scan, text } = shown
  if (!lines) return offset
  const line = lineAt(scan, offset), index = lastUpTo(lines, line)
  return lines[index] === line ? starts[index]! + offset - scan.starts[line]! : (starts[index + 1] ?? text.length + 1) - 1
}

export interface Change {
  /** What is replaced in the whole text. */
  from: number
  to: number
  by: string
}

/** What was changed between two texts: the shortest piece in the middle, next to `caret` where that is not certain. */
export function changeBetween(before: string, after: string, caret: number): Change {
  const most = Math.min(before.length, after.length)
  // What stands behind the caret is as it was; what stands before the change too
  const tail = Math.min(most, Math.max(0, after.length - caret))
  let end = 0
  while (end < tail && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++
  let start = 0
  while (start < most - end && before.charCodeAt(start) === after.charCodeAt(start)) start++
  while (end < most - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end++
  return { from: start, to: before.length - end, by: after.slice(start, after.length - end) }
}

/** Where places of the earlier text are in the later one, and the other way round. */
export interface Moved { forward(offset: number): number, back(offset: number): number }

export function movedBy(before: string, after: string): Moved {
  if (before === after) return { forward: offset => offset, back: offset => offset }
  const { from, to, by } = changeBetween(before, after, after.length), end = from + by.length
  return {
    forward: offset => offset <= from ? offset : offset >= to ? offset + end - to : Math.min(offset, end),
    back: offset => offset <= from ? offset : offset >= end ? offset + to - end : Math.min(offset, to),
  }
}

/**
 * The whole text after what shows was edited. Lines folded away inside the change go with it, as what
 * was selected across them. Null if the change only took the line end off a fold: that would delete
 * what is hidden behind one key press.
 */
export function editShown(shown: Shown, edited: string, caret: number): Change | null {
  const { from, to, by } = changeBetween(shown.text, edited, caret)
  const change = { from: toWhole(shown, from), to: toWhole(shown, to), by }
  if (shown.lines && to - from === 1 && by === '' && change.to - change.from > 1) return null
  return change
}

/** Where folded lines are after a change of the whole text. */
export function moveFolds(folded: ReadonlySet<number>, before: Scan, { from, to, by }: Change): Set<number> {
  const first = lineAt(before, from), last = lineAt(before, to), added = by.split('\n').length - 1 - (last - first)
  return new Set([...folded].flatMap(line => line <= first ? [line] : line <= last ? [] : [line + added]))
}

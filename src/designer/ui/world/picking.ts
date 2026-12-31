// Selecting in the contents list: a press, Ctrl for one more or one less, Shift for everything from
// where one began, the arrow keys, and Left and Right to fold and open. Things that stand in the world
// are selected together; a material is another matter and is never mixed with them.
import { isPlaced } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import type { Line } from './lines.ts'

const alike = (a: Ref, b: Ref) => isPlaced(a) === isPlaced(b)

/** What one means who does something to a thing: with one of several selected things, all of them. */
export const meantBy = (ref: Ref, selection: readonly Ref[]): readonly Ref[] => selection.includes(ref) ? selection.filter(isPlaced) : [ref]

/** The things from one line to another, both included, of the kind of the first. */
export function rangeOf(lines: readonly Line[], from: string, to: string): Ref[] {
  const a = lines.findIndex(line => line.key === from), b = lines.findIndex(line => line.key === to)
  const first = lines[a]?.ref
  if (!first || b < 0) return lines[b]?.ref ? [lines[b]!.ref!] : []
  return lines.slice(Math.min(a, b), Math.max(a, b) + 1).flatMap(line => line.ref && alike(first, line.ref) ? [line.ref] : [])
}

export interface Press {
  key: string
  ctrl: boolean
  shift: boolean
}

/** What a press on a line makes of the selection, and where a later Shift counts from. */
export function pressLine(
  lines: readonly Line[], selection: readonly Ref[], anchor: string | null, { key, ctrl, shift }: Press,
): { select: readonly Ref[], anchor: string | null } {
  const ref = lines.find(line => line.key === key)?.ref
  if (!ref) return { select: selection, anchor }
  if (shift && anchor !== null) {
    const range = rangeOf(lines, anchor, key)
    if (!range.length) return { select: [ref], anchor: key }
    const kept = ctrl ? selection.filter(r => alike(r, ref) && !range.includes(r)) : []
    return { select: [...kept, ...range], anchor }
  }
  if (!ctrl) return { select: [ref], anchor: key }
  const same = selection.filter(r => alike(r, ref))
  return { select: same.includes(ref) ? same.filter(r => r !== ref) : [...same, ref], anchor: key }
}

/** What a key does in the list; null if the list has no use for it. */
export type KeyAction =
  | { do: 'go', to: string, extend: boolean }
  | { do: 'fold', key: string, open: boolean }
  | { do: 'all' }
  | { do: 'show' }
  /** The key is the list's, but there is nowhere to go: it must not nudge the selection instead. */
  | { do: 'stay' }

export interface ListKey {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
  altKey: boolean
}

export function keyAction(lines: readonly Line[], cursor: string | null, event: ListKey, page: number): KeyAction | null {
  if (!lines.length || event.altKey) return null
  const ctrl = event.ctrlKey || event.metaKey
  if (ctrl) return event.key.toLowerCase() === 'a' && !event.shiftKey ? { do: 'all' } : null
  const at = lines.findIndex(line => line.key === cursor), here = lines[at]
  const go = (index: number): KeyAction => ({ do: 'go', to: lines[Math.max(0, Math.min(lines.length - 1, index))]!.key, extend: event.shiftKey })
  switch (event.key) {
    case 'ArrowDown': return go(at + 1)
    case 'ArrowUp': return go(at < 0 ? lines.length - 1 : at - 1)
    case 'PageDown': return go(at + page)
    case 'PageUp': return go(at - page)
    case 'Home': return go(0)
    case 'End': return go(lines.length - 1)
    case 'ArrowRight':
      if (!here) return go(0)
      if (here.open === false) return { do: 'fold', key: here.key, open: true }
      return here.open && lines[at + 1] && lines[at + 1]!.depth > here.depth ? { do: 'go', to: lines[at + 1]!.key, extend: false } : { do: 'stay' }
    case 'ArrowLeft': {
      if (!here) return go(0)
      if (here.open) return { do: 'fold', key: here.key, open: false }
      // Up to the group, or the section, it is in
      for (let i = at - 1; i >= 0; i--) if (lines[i]!.depth < here.depth) return { do: 'go', to: lines[i]!.key, extend: false }
      return { do: 'stay' }
    }
    case 'Enter': return event.shiftKey ? null : { do: 'show' }
    default: return null
  }
}

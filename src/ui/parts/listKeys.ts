// The keys of a list in which one line is marked, the same in every menu and picker: the arrows go from
// line to line and on round the ends, Home and End to the ends, PageUp and PageDown ten lines on, and
// letters to the next line that begins with them. Lines that cannot be chosen are passed over.
export interface Lines {
  count: number
  /** The marked line; -1 for none. */
  active: number
  isUsable(index: number): boolean
  labelOf(index: number): string
}

/** Letters that follow each other this closely make one word. */
const WORD_MS = 700
const PAGE = 10

/** The line a key goes to; null for a key that is none of these. `typing`: letters, Home and End belong to a field. */
export type ListKeys = (event: KeyboardEvent, lines: Lines, typing?: boolean) => number | null

export function createListKeys(): ListKeys {
  let word = ''
  let at = -Infinity
  return (event, { count, active, isUsable, labelOf }, typing = false) => {
    /** The first line that will do from a place on, forward or backward, round the ends; else the marked one stays. */
    const from = (start: number, by: 1 | -1, fits: (index: number) => boolean = isUsable): number => {
      for (let i = 0; i < count; i++) {
        const index = (((start + by * i) % count) + count) % count
        if (fits(index)) return index
      }
      return active
    }
    switch (event.key) {
      case 'ArrowDown': return from(active + 1, 1)
      case 'ArrowUp': return from(active < 0 ? count - 1 : active - 1, -1)
      case 'PageDown': return from(Math.min(count - 1, Math.max(0, active) + PAGE), -1)
      case 'PageUp': return from(Math.max(0, active - PAGE), 1)
    }
    if (typing) return null
    if (event.key === 'Home') return from(0, 1)
    if (event.key === 'End') return from(count - 1, -1)
    if (event.key.length !== 1 || event.ctrlKey || event.metaKey || event.altKey) return null
    const letter = event.key.toLowerCase()
    const begins = (text: string) => (index: number) => isUsable(index) && labelOf(index).toLowerCase().startsWith(text)
    const isOne = Array.from({ length: count }, (_, index) => index).some(begins(word + letter))
    // The same letter again goes on to the next line that begins with it, and so does one that goes with no word
    word = event.timeStamp - at > WORD_MS || word === letter || !isOne ? letter : word + letter
    at = event.timeStamp
    return from(word.length === 1 ? active + 1 : active, 1, begins(word))
  }
}

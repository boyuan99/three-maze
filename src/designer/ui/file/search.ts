// Finding words in the text: every place, without regard to capitals, and which of them is next.
export interface Found { from: number, to: number }

/** More places than this are not worth counting. */
export const MOST_FOUND = 5000

export function findAll(text: string, words: string): Found[] {
  if (!words) return []
  const found: Found[] = []
  const lower = text.toLowerCase()
  // A few letters are longer in small than in capitals; then only the same letters are found
  const [where, what] = lower.length === text.length ? [lower, words.toLowerCase()] : [text, words]
  for (let at = where.indexOf(what); at >= 0 && found.length < MOST_FOUND;) {
    const to = at + what.length
    found.push({ from: at, to })
    at = where.indexOf(what, to)
  }
  return found
}

/** The index of the place at or after an offset, going round at the end; -1 if there is none. */
export function nextFound(found: readonly Found[], offset: number, by: 1 | -1): number {
  if (!found.length) return -1
  if (by > 0) {
    const next = found.findIndex(({ from }) => from >= offset)
    return next < 0 ? 0 : next
  }
  for (let i = found.length - 1; i >= 0; i--) if (found[i]!.to <= offset) return i
  return found.length - 1
}

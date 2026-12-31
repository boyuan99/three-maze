// Which lines of a text are new or changed against an earlier one. Most edits touch a few lines of a
// long text, so the common beginning and end are cut off first; what is left is compared by the
// greedy algorithm of Myers (1986, doi:10.1007/BF01840446). A text that has little in common with the other
// counts as changed.
export interface LineDiff {
  /** Lines of the new text that are not in the old one, from 0. */
  changed: Set<number>
  /** Lines of the new text before which something was taken out. */
  removed: Set<number>
  /** For lines that are the same: the old line's number by the new one's; -1 for the others. */
  from: Int32Array
}

/** More differences than this are not looked for one by one. */
const MOST = 1500

export function diffLines(before: readonly string[], after: readonly string[]): LineDiff {
  const from = new Int32Array(after.length).fill(-1)
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) from[start] = start++
  let tail = 0
  const most = Math.min(before.length, after.length) - start
  while (tail < most && before[before.length - 1 - tail] === after[after.length - 1 - tail]) {
    tail++
    from[after.length - tail] = before.length - tail
  }
  const pairs = common(before.slice(start, before.length - tail), after.slice(start, after.length - tail))
  for (const [a, b] of pairs) from[start + b] = start + a
  const changed = new Set<number>(), removed = new Set<number>()
  let expected = 0
  for (let line = 0; line < after.length; line++) {
    if (from[line]! < 0) {
      changed.add(line)
      continue
    }
    if (from[line]! > expected && !changed.has(line - 1)) removed.add(line)
    expected = from[line]! + 1
  }
  return { changed, removed, from }
}

/** Pairs of equal lines, as many as there can be in order. */
function common(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const n = a.length, m = b.length
  if (!n || !m) return []
  const most = Math.min(MOST, n + m), offset = most + 1
  const reach = new Int32Array(2 * most + 3)
  const trace: Int32Array[] = []
  for (let d = 0; d <= most; d++) {
    trace.push(reach.slice(offset - d - 1, offset + d + 2))
    for (let k = -d; k <= d; k += 2) {
      const left = reach[offset + k - 1]!, right = reach[offset + k + 1]!
      let x = k === -d || (k !== d && left < right) ? right : left + 1
      while (x < n && x - k < m && a[x] === b[x - k]) x++
      reach[offset + k] = x
      if (x >= n && x - k >= m) return walkBack(trace, a, b)
    }
  }
  return []
}

function walkBack(trace: readonly Int32Array[], a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const pairs: Array<[number, number]> = []
  let x = a.length, y = b.length
  for (let d = trace.length - 1; d >= 0; d--) {
    const row = trace[d]!, at = (k: number) => row[k + d + 1]!
    const k = x - y, down = k === -d || (k !== d && at(k - 1) < at(k + 1)), before = down ? k + 1 : k - 1
    const px = d === 0 ? 0 : at(before), py = d === 0 ? 0 : px - before
    while (x > px && y > py && a[x - 1] === b[y - 1]) pairs.push([--x, --y])
    if (d > 0) [x, y] = [px, py]
  }
  return pairs.reverse()
}

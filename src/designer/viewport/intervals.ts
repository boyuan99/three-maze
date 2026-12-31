// Parts of a line, each from one place on it to another, as two numbers along its way.
export type Interval = [number, number]

/**
 * Where within a part a line is between two bounds, not on one of them; null if nowhere. It is at `at` when the
 * number is 0, and goes on by `way` for every 1.
 */
export function clip(
  [t0, t1]: Readonly<Interval>, at: number, way: number, low: number, high: number,
): Interval | null {
  if (Math.abs(way) < 1e-9) return at > low && at < high ? [t0, t1] : null
  const p = (low - at) / way, q = (high - at) / way
  const from = Math.max(t0, Math.min(p, q)), to = Math.min(t1, Math.max(p, q))
  return from < to ? [from, to] : null
}

/** What is left of a part outside of others. */
export function without(whole: Interval, others: readonly Interval[]): Interval[] {
  let left = [whole]
  for (const [p, q] of others) {
    left = left.flatMap(([a, b]): Interval[] => q <= a || p >= b ? [[a, b]] : [[a, p], [q, b]])
      .filter(([a, b]) => b - a > 1e-6)
  }
  return left
}

// The lines of a task's drawing as SVG paths: with slightly rounded corners, so that two lines that
// cross are not taken for two that turn, and a solid arrowhead whose tip is the line's end.
import type { Point } from './rects.ts'

const CORNER = 7
const HEAD = { length: 9, half: 4 }

const n = (value: number) => Number(value.toFixed(2))
/** The direction from one point to another, of length 1. */
function direction(from: Point, to: Point): Point {
  const far = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1
  return [(to[0] - from[0]) / far, (to[1] - from[1]) / far]
}
const towards = (from: Point, to: Point, by: number): Point => {
  const [dx, dy] = direction(from, to)
  return [from[0] + dx * by, from[1] + dy * by]
}

/** The line itself; it stops inside the arrowhead, so that its end does not show beside the tip. */
export function linePath(points: readonly Point[]): string {
  if (points.length < 2) return ''
  const last = points.at(-1)!
  const all: Point[] = [...points.slice(0, -1), towards(last, points.at(-2)!, HEAD.length - 2)]
  const parts = [`M${n(all[0]![0])} ${n(all[0]![1])}`]
  for (let i = 1; i < all.length - 1; i++) {
    const [a, b, c] = [all[i - 1]!, all[i]!, all[i + 1]!]
    const radius = Math.min(CORNER, Math.hypot(b[0] - a[0], b[1] - a[1]) / 2, Math.hypot(c[0] - b[0], c[1] - b[1]) / 2)
    const [p, q] = [towards(b, a, radius), towards(b, c, radius)]
    parts.push(`L${n(p[0])} ${n(p[1])}Q${n(b[0])} ${n(b[1])} ${n(q[0])} ${n(q[1])}`)
  }
  const end = all.at(-1)!
  return `${parts.join('')}L${n(end[0])} ${n(end[1])}`
}

/** The arrowhead at the end of a line; `size`: larger in a drawing that is shown small. */
export function headPath(points: readonly Point[], size = 1): string {
  if (points.length < 2) return ''
  const [from, tip] = points.slice(-2) as [Point, Point], [dx, dy] = direction(from, tip)
  const [x, y] = towards(tip, from, HEAD.length * size)
  const side = (by: number) => `${n(x - dy * by * size)} ${n(y + dx * by * size)}`
  return `M${n(tip[0])} ${n(tip[1])}L${side(HEAD.half)}L${side(-HEAD.half)}Z`
}

/** Two bars across a line, as a border is drawn on a map: beyond them is another world. Near the end, clear of the words. */
export function crossingPath(points: readonly Point[]): string {
  if (points.length < 2) return ''
  const [from, tip] = points.slice(-2) as [Point, Point], [dx, dy] = direction(from, tip)
  const bar = (back: number) => {
    const [x, y] = towards(tip, from, back)
    return `M${n(x - dy * 7)} ${n(y + dx * 7)}L${n(x + dy * 7)} ${n(y - dx * 7)}`
  }
  return bar(HEAD.length + 7) + bar(HEAD.length + 11)
}

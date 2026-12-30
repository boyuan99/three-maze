// What the drawing of a task is worked out with: rectangles, for the states and the words, and lines of level
// and upright parts; and how far they keep from each other. Everything is in px of the drawing at its natural
// size.

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}
export type Point = [number, number]

/** Between a line and the state it begins or ends at. */
export const GAP = 6
/** Lines keep this far from states they do not belong to, and from each other. */
export const CLEAR = 16
/** What a bend and a crossing are worth in px of a longer way. */
export const BEND = 110
export const CROSSING = 150

export const right = (r: Rect): number => r.x + r.width
export const bottom = (r: Rect): number => r.y + r.height
/** Whether two rectangles cover each other, or come closer than `within`. */
export const meet = (a: Rect, b: Rect, within = 0): boolean =>
  a.x < right(b) + within && b.x < right(a) + within && a.y < bottom(b) + within && b.y < bottom(a) + within

/** The smallest rectangle around all of these. */
export function around(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map(r => r.x)), y = Math.min(...rects.map(r => r.y))
  return { x, y, width: Math.max(...rects.map(right)) - x, height: Math.max(...rects.map(bottom)) - y }
}

/** The straight parts of a line: rectangles without height, or without width. */
export function segmentsOf(points: readonly Point[]): Rect[] {
  const segments: Rect[] = []
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1]!, [bx, by] = points[i]!
    segments.push({ x: Math.min(ax, bx), y: Math.min(ay, by), width: Math.abs(ax - bx), height: Math.abs(ay - by) })
  }
  return segments
}
export const isFlat = (segment: Rect): boolean => segment.height === 0
/** Whether a level and an upright part of two lines touch. */
export const crosses = (a: Rect, b: Rect): boolean => isFlat(a) !== isFlat(b) && meet(a, b, 1)

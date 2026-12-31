// Where names go on the plate. Each has a place it names (the anchor) and a list of spots around it in
// the order they look best; the most important name chooses first, and none may lie on another, on a
// figure or on a line. A name that finds no room is left out.
//
// While the view turns, a name keeps its spot as long as the spot is free, even if a better one has
// become free too: names that hop about are worse than names that are not quite where they could be.
// Plain numbers: runs in Node.
import { clip } from './intervals.ts'
import type { Interval } from './intervals.ts'

/** A rectangle on the plate, CSS pixels. */
export interface Rect {
  x0: number
  y0: number
  x1: number
  y1: number
}

export type Stroke = readonly [x0: number, y0: number, x1: number, y1: number]

/** The middle of a text, and where on the thing its leader begins if not at the anchor; both from there. */
export interface Spot {
  dx: number
  dy: number
  from?: readonly [dx: number, dy: number]
}

export interface NameRequest {
  key: string
  /** Lower comes first. */
  rank: number
  x: number
  y: number
  width: number
  height: number
  spots: readonly Spot[]
  /** Which way an arrow runs that begins at the anchor, unit length: no leader lies on it. */
  arrow?: readonly [number, number] | null
}

export interface PlacedName<T extends NameRequest> {
  request: T
  spot: number
  /** The middle of the text. */
  x: number
  y: number
}

export const meets = (a: Rect, b: Rect, gap = 0): boolean =>
  a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap

/** The part of a stroke that is in a rectangle, as shares of its way; null if none is. */
export function partIn([x0, y0, x1, y1]: Stroke, r: Rect): Interval | null {
  const across = clip([0, 1], x0, x1 - x0, r.x0, r.x1)
  return across && clip(across, y0, y1 - y0, r.y0, r.y1)
}

/** Whether a stroke runs through a rectangle. Asked some ten thousand times for a crowded frame. */
export function crosses(stroke: Stroke, r: Rect): boolean {
  const [x0, y0, x1, y1] = stroke
  // Most are nowhere near each other
  if ((x0 <= r.x0 && x1 <= r.x0) || (x0 >= r.x1 && x1 >= r.x1)) return false
  if ((y0 <= r.y0 && y1 <= r.y0) || (y0 >= r.y1 && y1 >= r.y1)) return false
  const part = partIn(stroke, r)
  return part !== null && part[1] - part[0] > 1e-6
}

/** Whether two strokes cross each other. */
export function cross([ax, ay, bx, by]: Stroke, [cx, cy, dx, dy]: Stroke): boolean {
  const side = (px: number, py: number, qx: number, qy: number, x: number, y: number) =>
    (qx - px) * (y - py) - (qy - py) * (x - px)
  return side(ax, ay, bx, by, cx, cy) * side(ax, ay, bx, by, dx, dy) < 0
    && side(cx, cy, dx, dy, ax, ay) * side(cx, cy, dx, dy, bx, by) < 0
}

export const around = (x: number, y: number, width: number, height: number): Rect =>
  ({ x0: x - width / 2, y0: y - height / 2, x1: x + width / 2, y1: y + height / 2 })

/** What is left of a stroke beyond the last rectangle on its way: a leader does not run over a handle. */
export function clearOf(stroke: Stroke, covers: readonly Rect[]): Stroke {
  const [x0, y0, x1, y1] = stroke
  const t = Math.max(0, ...covers.map(r => crosses(stroke, r) ? partIn(stroke, r)![1] : 0))
  return [x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, x1, y1]
}

/** Where a leader from an anchor meets the rectangle of a text: on the side that looks at the anchor. */
export function leaderTo(x: number, y: number, text: Rect): Stroke {
  // From above or below it meets the middle of the text, or what is nearest of it; from the side its end
  const inside = (v: number, a: number, b: number, margin: number) =>
    Math.max(a + margin, Math.min(b - margin, v))
  if (y > text.y1 || y < text.y0) {
    const to = y > text.y1 ? text.y1 + 1 : text.y0 - 1
    const reach = Math.min(12, (text.x1 - text.x0) / 2)
    return [
      x, y, x < text.x0 ? text.x0 + 2 : x > text.x1 ? text.x1 - 2 : inside(x, text.x0, text.x1, reach), to,
    ]
  }
  return [x, y, x < text.x0 ? text.x0 - 3 : text.x1 + 3, (text.y0 + text.y1) / 2]
}

/** A name may be moved this far to stay on the plate; past that, another spot is better. */
const PUSH = 60
/** Between two words of one line more air is needed than between lines, or they read as one name, pixels. */
const WORDS = 6
/** The cosine of the angle a leader keeps from an arrow: a new one, and one that has its spot already. */
const APART = { fresh: 0.87, held: 0.95 }

/**
 * Finds the places. `taken` and `strokes` are what is already there; `memory` holds the spot of every
 * name from the frame before and is brought up to date. A leader may pass what is in `under` (handles,
 * which often lie on the very place a name points at), a text may not.
 */
export function placeNames<T extends NameRequest>(
  requests: readonly T[], taken: readonly Rect[], strokes: readonly Stroke[], plate: Rect,
  memory: Map<string, number>, under: readonly Rect[] = [],
): Array<PlacedName<T>> {
  const texts = [...taken], lines = [...strokes]
  const placed: Array<PlacedName<T>> = []
  for (const request of [...requests].sort((a, b) => a.rank - b.rank || (a.key < b.key ? -1 : 1))) {
    const { key, x, y, width, height, spots, arrow } = request
    const before = memory.get(key)
    /** The text at a spot, moved onto the plate; null if that is too far or if it is in the way there. */
    const at = (spot: Spot, gap: number): { x: number, y: number, rect: Rect, leader: Stroke } | null => {
      const [cx, cy] = [x + spot.dx, y + spot.dy]
      const px = Math.max(plate.x0 + width / 2, Math.min(plate.x1 - width / 2, cx))
      const py = Math.max(plate.y0 + height / 2, Math.min(plate.y1 - height / 2, cy))
      if (Math.hypot(px - cx, py - cy) > PUSH) return null
      const [ax, ay] = [x + (spot.from?.[0] ?? 0), y + (spot.from?.[1] ?? 0)]
      const rect = around(px, py, width, height), leader = leaderTo(ax, ay, rect)
      const wide: Rect = { ...rect, x0: rect.x0 - WORDS, x1: rect.x1 + WORDS }
      if (arrow) {
        const [dx, dy] = [leader[2] - ax, leader[3] - ay]
        if (dx * arrow[0] + dy * arrow[1] > (gap ? APART.fresh : APART.held) * Math.hypot(dx, dy)) return null
      }
      const isTaken = (other: Rect) =>
        meets(gap ? wide : rect, other, gap) || (!under.includes(other) && crosses(leader, other))
      if (texts.some(isTaken) || lines.some(line => crosses(line, rect))) return null
      return { x: px, y: py, rect, leader }
    }
    let index = before !== undefined && before < spots.length ? before : -1
    let found = index >= 0 ? at(spots[index]!, 0) : null
    for (let i = 0; !found && i < spots.length; i++) {
      found = at(spots[i]!, before === undefined ? 5 : 3)
      index = i
    }
    if (!found) continue
    texts.push(found.rect)
    lines.push(found.leader)
    placed.push({ request, spot: index, x: found.x, y: found.y })
  }
  memory.clear()
  for (const { request, spot } of placed) memory.set(request.key, spot)
  return placed
}

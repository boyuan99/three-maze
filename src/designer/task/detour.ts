// A way around: the shortest line of level and upright parts from one state to another that passes no
// state, for the cases where none of the simple shapes of ./route.ts gets through. It searches the
// grid made of the lines along the states' edges, where the corners of every shortest way lie (A*,
// with a price for each bend and each line it crosses).
import { BEND, bottom, CLEAR, CROSSING, GAP, isFlat, meet, right } from './rects.ts'
import type { Point, Rect } from './rects.ts'
import type { Box, Side } from './route.ts'

interface Found {
  points: Point[]
  sides: [Side, Side]
}

const HEADINGS: ReadonlyArray<{ dx: number, dy: number, leaves: Side, enters: Side }> = [
  { dx: 1, dy: 0, leaves: 'right', enters: 'left' }, { dx: 0, dy: 1, leaves: 'bottom', enters: 'top' },
  { dx: -1, dy: 0, leaves: 'left', enters: 'right' }, { dx: 0, dy: -1, leaves: 'top', enters: 'bottom' },
]

/** The middle of each side, a little outside: there a line is attached. */
const doors = (box: Rect): Array<{ side: Side, point: Point }> => [
  { side: 'right', point: [box.x + box.width + GAP, box.y + box.height / 2] },
  { side: 'left', point: [box.x - GAP, box.y + box.height / 2] },
  { side: 'bottom', point: [box.x + box.width / 2, box.y + box.height + GAP] },
  { side: 'top', point: [box.x + box.width / 2, box.y - GAP] },
]

/** A queue that gives the cheapest entry first. */
function createQueue() {
  const heap: Array<{ rank: number, node: number }> = []
  return {
    push(node: number, rank: number) {
      heap.push({ rank, node })
      for (let i = heap.length - 1; i > 0;) {
        const up = (i - 1) >> 1
        if (heap[up]!.rank <= heap[i]!.rank) break
        ;[heap[up], heap[i]] = [heap[i]!, heap[up]!]
        i = up
      }
    },
    pop(): number | undefined {
      const top = heap[0]
      const last = heap.pop()
      if (!top || !last) return undefined
      if (heap.length) {
        heap[0] = last
        for (let i = 0; ;) {
          const [l, r] = [2 * i + 1, 2 * i + 2]
          let least = i
          if (l < heap.length && heap[l]!.rank < heap[least]!.rank) least = l
          if (r < heap.length && heap[r]!.rank < heap[least]!.rank) least = r
          if (least === i) break
          ;[heap[least], heap[i]] = [heap[i]!, heap[least]!]
          i = least
        }
      }
      return top.node
    },
  }
}

/** `lines`: the straight parts of the lines that are there already. */
export function detour(from: Box, to: Box, boxes: readonly Box[], lines: readonly Rect[]): Found {
  const starts = doors(from), ends = doors(to)
  const xs = new Set<number>(), ys = new Set<number>()
  for (const box of boxes) {
    for (const by of [CLEAR, 2 * CLEAR]) {
      xs.add(box.x - by).add(box.x + box.width + by)
      ys.add(box.y - by).add(box.y + box.height + by)
    }
  }
  for (const { point: [x, y] } of [...starts, ...ends]) {
    xs.add(x)
    ys.add(y)
  }
  const [columns, rows] = [[...xs].sort((a, b) => a - b), [...ys].sort((a, b) => a - b)]
  const isBlocked = (step: Rect) =>
    boxes.some(box => meet(step, box, box.id === from.id || box.id === to.id ? GAP - 1 : CLEAR - 1))
  /**
   * How many lines a step crosses: one at its beginning belongs to the step before. A line that it runs along too closely
   * counts three times.
   */
  const crossed = (step: Rect): number => {
    let count = 0
    for (const line of lines) {
      if (isFlat(line) === isFlat(step)) {
        const isNear = isFlat(line) ? Math.abs(line.y - step.y) < CLEAR && right(line) > step.x && line.x < right(step)
          : Math.abs(line.x - step.x) < CLEAR && bottom(line) > step.y && line.y < bottom(step)
        if (isNear) count += 3
      } else if (isFlat(line) ? line.y > step.y && line.y <= bottom(step) && step.x > line.x && step.x < right(line)
        : line.x > step.x && line.x <= right(step) && step.y > line.y && step.y < bottom(line)) count++
    }
    return count
  }

  // A node of the search: a crossing of the grid, and the heading with which the line comes to it
  const width = columns.length
  const node = (c: number, r: number, h: number) => (r * width + c) * 4 + h
  const nodeAt = ([x, y]: Point, h: number) => node(columns.indexOf(x), rows.indexOf(y), h)
  const cost = new Map<number, number>(), came = new Map<number, number>(), queue = createQueue()
  const goals = new Set(ends.map(({ side, point }) => nodeAt(point, HEADINGS.findIndex(h => h.enters === side))))
  const [tx, ty] = [to.x + to.width / 2, to.y + to.height / 2]
  const guess = (x: number, y: number) =>
    Math.max(0, Math.abs(x - tx) - to.width / 2 - GAP) + Math.max(0, Math.abs(y - ty) - to.height / 2 - GAP)
  for (const { side, point } of starts) {
    const at = nodeAt(point, HEADINGS.findIndex(h => h.leaves === side))
    cost.set(at, 0)
    queue.push(at, guess(...point))
  }
  const done = new Set<number>()
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    if (done.has(at)) continue
    done.add(at)
    const h = at % 4, cell = (at - h) / 4, c = cell % width, r = (cell - c) / width
    const x = columns[c]!, y = rows[r]!
    if (goals.has(at) && came.has(at)) {
      const way = [at]
      while (came.has(way[0]!)) way.unshift(came.get(way[0]!)!)
      const points = way.map((step): Point => [columns[Math.floor(step / 4) % width]!, rows[Math.floor(step / 4 / width)]!])
      return { points: corners(points), sides: [HEADINGS[way[0]! % 4]!.leaves, HEADINGS[h]!.enters] }
    }
    for (const [turned, { dx, dy }] of HEADINGS.entries()) {
      const nc = c + dx, nr = r + dy
      const isBack = turned === (h + 2) % 4, isOff = nc < 0 || nr < 0 || nc >= width || nr >= rows.length
      if (isBack || isOff) continue
      const nx = columns[nc]!, ny = rows[nr]!
      const step = { x: Math.min(x, nx), y: Math.min(y, ny), width: Math.abs(nx - x), height: Math.abs(ny - y) }
      if (isBlocked(step)) continue
      const next = node(nc, nr, turned)
      const now = cost.get(at)! + step.width + step.height + (turned === h ? 0 : BEND) + CROSSING * crossed(step)
      if (now >= (cost.get(next) ?? Infinity)) continue
      cost.set(next, now)
      came.set(next, at)
      queue.push(next, now + guess(nx, ny))
    }
  }
  // Two states on top of each other: there is no way around, so the line is drawn as it comes
  const [p, q] = [starts[0]!.point, ends[1]!.point]
  return { points: corners([p, [q[0], p[1]], q]), sides: ['right', 'left'] }
}

/** Only the corners of a way. */
function corners(points: readonly Point[]): Point[] {
  return points.filter(([x, y], i) => {
    const [a, b] = [points[i - 1], points[i + 1]]
    return !a || !b || !((a[0] === x && x === b[0]) || (a[1] === y && y === b[1]))
  })
}

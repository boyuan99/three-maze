// The lines between the states of a task and the words beside them. Lines run across and down only, go
// round the states and never through one, and every transition has its own: two that run side by side
// keep apart far enough to be told apart and to be hit with the mouse. The words of a transition stand
// on their line, or beside it where it runs upright.
//
// States that face each other are joined by straight lines, shared out evenly over the side they face
// (joinFacing). Every other line is the best of the simple shapes a person would draw, with one bend,
// two or a way around (shapes), judged with everything that is on the page already: states, lines and
// words. Where none of them gets through, a search finds a way around (./detour.ts). Then each line is
// taken up once more, now that all the others are there.
//
// All of it works on plain rectangles, so states can stand in a grid (./place.ts) or wherever a person has
// put them.
import { detour } from './detour.ts'
import { BEND, bottom, CLEAR, crosses, CROSSING, GAP, isFlat, meet, right, segmentsOf } from './rects.ts'
import type { Point, Rect } from './rects.ts'

export interface Box extends Rect {
  id: string
}

/** A transition to draw: from where to where, and the room its words need. */
export interface Wanted {
  key: string
  from: string
  to: string
  width: number
  height: number
}

export interface Route {
  key: string
  /** The corners of the line, from the state it leaves to the one it enters. */
  points: Point[]
  /** Its straight parts (segmentsOf). */
  segments: readonly Rect[]
  /** Where the words stand, and to which side they are set. */
  label: Rect & { align: 'left' | 'right' }
  /** The sides of the states where it begins and ends. */
  sides: [Side, Side]
}

export type Side = 'left' | 'right' | 'top' | 'bottom'
/** The sides of a state in the order they are tried, each with the way out of it. */
const NORMAL: Readonly<Record<Side, Point>> = { right: [1, 0], bottom: [0, 1], left: [-1, 0], top: [0, -1] }
const SIDES = Object.keys(NORMAL) as Side[]

/** The least a line runs straight on from where it is attached to a state. */
const STUB = 20
/** Between a line and its words. */
const BESIDE = 12
const ABOVE = 5
/** Between the words of one line and the next line. */
const BETWEEN = 12

// ---- what a line costs where it is ----

/** What is on the page: the states, and the lines drawn so far with their words. */
interface Page {
  boxes: readonly Box[]
  lines: Map<string, Route>
}

const BLOCKED = 100_000

/** What it costs that parts of two lines cross, or run side by side so close that they are hard to tell apart. */
function nearCost(a: Rect, b: Rect): number {
  if (isFlat(a) !== isFlat(b)) return crosses(a, b) ? CROSSING : 0
  const [apart, together] = isFlat(a) ? [Math.abs(a.y - b.y), Math.min(right(a), right(b)) - Math.max(a.x, b.x)]
    : [Math.abs(a.x - b.x), Math.min(bottom(a), bottom(b)) - Math.max(a.y, b.y)]
  return apart < CLEAR && together > -CLEAR ? 900 + 2 * Math.max(0, together) : 0
}

/**
 * What a line meets on the page: states, words, other lines. A state in its way rules it out; else it stops
 * counting at `limit`.
 */
function meetings(line: readonly Rect[], { key, from, to }: Wanted, page: Page, limit = Infinity): number {
  for (const box of page.boxes) {
    for (let i = 0; i < line.length; i++) {
      const isOwn = (i === 0 && box.id === from) || (i === line.length - 1 && box.id === to)
      if (meet(line[i]!, box, isOwn ? 0 : CLEAR - 2)) return BLOCKED
    }
  }
  let cost = 0
  for (const other of page.lines.values()) {
    if (cost >= limit) return cost
    if (other.key === key) continue
    for (const part of line) {
      if (meet(part, other.label, 4)) cost += 700
      for (const near of other.segments) cost += nearCost(part, near)
    }
  }
  return cost
}

interface Placed {
  cost: number
  label: Route['label']
}

/** What words cost at least that lie on something. */
const HIT = 800
/** What words meet in a place: states, their own line, other words and lines; stops counting at `limit`. */
function wordsMeet(place: Rect, key: string, own: readonly Rect[], page: Page, limit = Infinity): number {
  let cost = 0
  for (const box of page.boxes) if (meet(place, box, 4)) cost += 6000
  for (const part of own) if (meet(part, place)) cost += HIT
  for (const other of page.lines.values()) {
    if (cost >= limit) return cost
    if (other.key === key) continue
    if (meet(place, other.label, 5)) cost += 5000
    for (const part of other.segments) if (meet(part, place, 3)) cost += 900
  }
  return cost
}

const NOWHERE: Route['label'] = { x: -1e9, y: -1e9, width: 0, height: 0, align: 'left' }

/** The best place for the words beside a line: on a part that is long enough, clear of everything else. */
function placeLabel(line: readonly Rect[], { key, width, height }: Wanted, page: Page, limit = Infinity): Placed {
  let best: Placed = { cost: Infinity, label: NOWHERE }
  const attempt = (x: number, y: number, align: 'left' | 'right', dislike: number) => {
    if (dislike >= best.cost || dislike >= limit) return
    const label = { x: Math.round(x), y: Math.round(y), width, height, align }
    const cost = dislike + wordsMeet(label, key, line, page, best.cost - dislike)
    if (cost < best.cost) best = { cost, label }
  }
  for (const part of line) {
    if (isFlat(part)) {
      const room = part.width - 2 * BESIDE - width
      // Words may stick out over the end of a short line, at a price
      const short = room < 0 ? 60 - room : 0
      const [first, middle, last] = [part.x + BESIDE, part.x + (part.width - width) / 2, right(part) - BESIDE - width]
      const starts = room > 0 ? [first, middle, last] : [middle, first, last]
      for (const [i, x] of starts.entries()) {
        attempt(x, part.y - ABOVE - height, 'left', short + 6 * i)
        attempt(x, part.y + ABOVE + 2, 'left', short + 6 * i + 30)
      }
    } else {
      const room = part.height - 2 * BESIDE - height
      const short = room < 0 ? 60 - 2 * room : 0
      const tops = [part.y + (part.height - height) / 2, part.y + BESIDE, bottom(part) - BESIDE - height]
      for (const [i, y] of tops.entries()) {
        attempt(part.x + BESIDE, y, 'left', short + 14 + 6 * i)
        attempt(part.x - BESIDE - width, y, 'right', short + 22 + 6 * i)
      }
    }
  }
  return best
}

// ---- shapes ----

/** The place on a side where a line is attached: `at` runs along the side, in page coordinates. */
function port(box: Rect, side: Side, at: number): Point {
  switch (side) {
    case 'right': return [right(box) + GAP, at]
    case 'left': return [box.x - GAP, at]
    case 'bottom': return [at, bottom(box) + GAP]
    case 'top': return [at, box.y - GAP]
  }
}
const isAcross = (side: Side) => side === 'left' || side === 'right'
/** Where on a side a line may be attached: not at its corners. */
const reach = (box: Rect, side: Side): [number, number] =>
  isAcross(side) ? [box.y + 14, bottom(box) - 14] : [box.x + 16, right(box) - 16]

/** A line of one of the simple shapes: where it is attached at both ends, and where its middle part runs. */
interface Shape {
  sides: [Side, Side]
  ports: [number, number]
  /** The x of an upright middle part or the y of a level one; null for a line with one bend, which has none. */
  middle: number | null
}

/** A line comes to the middle of a state's upper or lower side, though the way to its corner is shorter. */
const offCentre = (box: Rect, side: Side, at: number): number => isAcross(side) ? 0 : 1.15 * Math.abs(at - box.x - box.width / 2)

/** What a shape costs by itself, before anything else on the page counts; Infinity if it cannot be drawn. */
function aloneCost({ sides: [a, b], ports: [s, e], middle }: Shape, from: Rect, to: Rect): number {
  const [i, j] = isAcross(a) ? [0, 1] : [1, 0]
  const p = port(from, a, s), q = port(to, b, e), ends = offCentre(from, a, s) + offCentre(to, b, e)
  if (middle === null) {
    const first = (q[i]! - p[i]!) * NORMAL[a][i]!, last = (p[j]! - q[j]!) * NORMAL[b][j]!
    return first < STUB || last < STUB ? Infinity : BEND + first + last + ends
  }
  const first = (middle - p[i]!) * NORMAL[a][i]!, last = (middle - q[i]!) * NORMAL[b][i]!
  if (first < STUB || last < STUB) return Infinity
  // Without a step to the side it is a straight line, or runs back into itself
  if (s === e) return a === b ? Infinity : first + last + ends
  return 2 * BEND + first + Math.abs(e - s) + last + ends
}

/** The corners of a shape. */
function pointsOf({ sides: [a, b], ports: [s, e], middle }: Shape, from: Rect, to: Rect): Point[] {
  const p = port(from, a, s), q = port(to, b, e), across = isAcross(a)
  if (middle === null) return [p, across ? [q[0], p[1]] : [p[0], q[1]], q]
  if (s === e) return [p, q]
  return across ? [p, [middle, s], [middle, e], q] : [p, [s, middle], [e, middle], q]
}

/** Values from `low` to `high`, about `step` apart. */
const spread = (low: number, high: number, step: number): number[] => {
  const count = Math.max(1, Math.round((high - low) / step))
  return Array.from({ length: count + 1 }, (_, i) => Math.round(low + (high - low) * i / count))
}

/** The shapes worth trying between two states. `coarse`: the ends and the middle part in every third place only. */
function shapes(from: Rect, to: Rect, coarse: boolean): Shape[] {
  const found: Shape[] = []
  const far = coarse ? 3 : 1
  for (const a of SIDES) {
    for (const b of SIDES) {
      const along = isAcross(a) ? 0 : 1, out = NORMAL[a][along]!
      const p = port(from, a, 0)[along]!, q = port(to, b, 0)[along]!
      let middles: Array<number | null> = [null]
      if (a === b) {
        // Around both of them
        const outermost = out > 0 ? Math.max(p, q) : Math.min(p, q)
        middles = [0, 1, 2, 3, 4, 5].map(i => outermost + out * (STUB + 4 + 24 * i))
      } else if (isAcross(a) === isAcross(b)) {
        // Between them, where there is room
        middles = (q - p) * out >= 2 * STUB ? spread(Math.min(p, q) + STUB, Math.max(p, q) - STUB, 28 * far) : []
      }
      const sides: [Side, Side] = [a, b], ends = spread(...reach(to, b), 30 * far)
      for (const s of spread(...reach(from, a), 30 * far)) {
        for (const e of ends) for (const middle of middles) found.push({ sides, ports: [s, e], middle })
      }
    }
  }
  return found
}

/** A shape with its ends and its middle part moved a little. */
function movedBy(shape: Shape, step: number): Shape[] {
  const { ports: [s, e], middle } = shape
  const ends: Array<[number, number]> = [
    [s + step, e], [s - step, e], [s, e + step], [s, e - step],
    // Both together: a line that is nearly straight becomes straight and stays so
    [s + step, e + step], [s - step, e - step],
  ]
  return [
    ...ends.map(ports => ({ ...shape, ports })),
    ...middle === null ? [] : [{ ...shape, middle: middle + step }, { ...shape, middle: middle - step }],
  ]
}

/** The best of the simple shapes, or null if none gets through. `before`: the line as it was. */
function bestShape(wanted: Wanted, from: Box, to: Box, page: Page, before?: Route): Pick<Route, 'points' | 'sides'> | null {
  // A line that was there keeps its sides unless another way is clearly better
  const isOther = ({ sides: [a, b] }: Shape) => before !== undefined && (before.sides[0] !== a || before.sides[1] !== b)
  const ownCost = (shape: Shape) => aloneCost(shape, from, to) + (isOther(shape) ? 60 : 0)
  /** What a shape costs on the page: the cost itself if it is less than `limit`, else anything above that. */
  const costOf = (shape: Shape, limit: number): number => {
    const own = ownCost(shape)
    if (own >= limit) return own
    const line = segmentsOf(pointsOf(shape, from, to))
    const cost = own + meetings(line, wanted, page, limit - own)
    return cost >= limit ? cost : cost + placeLabel(line, wanted, page, limit - cost).cost
  }
  let best: Shape | null = null, least = BLOCKED
  // A rough look gives a price that most of the shapes exceed by themselves: only the others are looked
  // at closely. As soon as one costs less than whatever comes after it does by itself, it is the one
  for (const coarse of [true, false]) {
    const open = shapes(from, to, coarse).map(shape => ({ shape, own: ownCost(shape) })).filter(({ own }) => own < least)
    for (const { shape, own } of open.sort((one, other) => one.own - other.own)) {
      if (own >= least) break
      const cost = costOf(shape, least)
      if (cost < least) [best, least] = [shape, cost]
    }
  }
  if (!best) return null
  // Its ends and its middle part move a little as long as that makes it better
  const [r1, r2] = [reach(from, best.sides[0]), reach(to, best.sides[1])]
  const isInside = (value: number, [low, high]: readonly [number, number]) => value >= low && value <= high
  for (const step of [10, 4, 2]) {
    for (let round = 0, better = true; better && round < 12; round++) {
      better = false
      for (const next of movedBy(best, step)) {
        if (!isInside(next.ports[0], r1) || !isInside(next.ports[1], r2)) continue
        const cost = costOf(next, least)
        if (cost < least - 1e-6) {
          [best, least] = [next, cost]
          better = true
        }
      }
    }
  }
  return { points: pointsOf(best, from, to), sides: best.sides }
}

// ---- states that face each other ----

interface Facing {
  /** The one on the left or on top, and the other. */
  first: Box
  second: Box
  across: boolean
  /** The stretch both face each other along. */
  low: number
  high: number
}

/** How two states face each other across free space, or null. Beside the mark of the first state there is less of it. */
function facing(a: Box, b: Box, boxes: readonly Box[], taken: readonly Rect[]): Facing | null {
  for (const across of [true, false]) {
    const [first, second] = across ? (a.x <= b.x ? [a, b] : [b, a]) : (a.y <= b.y ? [a, b] : [b, a])
    const gap = across ? second.x - right(first) : second.y - bottom(first)
    if (gap < 2 * (GAP + STUB)) continue
    const [l1, h1] = reach(first, across ? 'right' : 'bottom'), [l2, h2] = reach(second, across ? 'left' : 'top')
    let low = Math.max(l1, l2)
    const high = Math.min(h1, h2)
    if (!across) {
      for (const rect of taken) {
        if (rect.y < second.y && bottom(rect) > bottom(first) && rect.x < high && right(rect) > low) low = right(rect) + CLEAR - 4
      }
    }
    if (high - low < 20) continue
    const between: Rect = across ? { x: right(first), y: low, width: gap, height: high - low }
      : { x: low, y: bottom(first), width: high - low, height: gap }
    if (boxes.some(box => box.id !== a.id && box.id !== b.id && meet(box, between, CLEAR))) continue
    return { first, second, across, low, high }
  }
  return null
}

/**
 * Straight lines between two states that face each other: those from the first to the second above
 * (or left of) those that come back. What does not fit is left for the other shapes. `onLeft`: on which side of an
 * upright line its words stand, if it is alone.
 */
function joinFacing(
  { first, second, across, low, high }: Facing, wanted: readonly Wanted[], onLeft: (one: Wanted) => boolean
): Route[] {
  const sorted = [...wanted.filter(one => one.from === first.id), ...wanted.filter(one => one.from !== first.id)]
  const routes: Route[] = []
  const put = (one: Wanted, at: number, label: Route['label']) => {
    const sides: [Side, Side] = across ? ['right', 'left'] : ['bottom', 'top']
    const points = [port(first, sides[0], at), port(second, sides[1], at)]
    if (one.from === second.id) {
      sides.reverse()
      points.reverse()
    }
    routes.push({ key: one.key, points, segments: segmentsOf(points), label, sides })
  }
  if (across) {
    const width = second.x - right(first)
    const room = high - low + 8
    // The words stand on their line, so a line needs the height of its words above it
    const fitting: Wanted[] = []
    let used = -BETWEEN
    for (const one of sorted) {
      if (one.width > width - 2 * GAP) continue
      if (used + BETWEEN + one.height > room) break
      used += BETWEEN + one.height
      fitting.push(one)
    }
    const spare = (room - used) / (fitting.length + 1)
    // Two belong together; more of them are told apart more easily with more between them
    const between = fitting.length > 2 ? 1 : 0.625
    let y = low - 8 + spare * 0.75
    for (const one of fitting) {
      y += one.height + ABOVE
      const at = Math.round(y)
      const x = right(first) + Math.min(GAP + BESIDE, Math.max(GAP, (width - one.width) / 2))
      put(one, at, { x, y: at - ABOVE - one.height, width: one.width, height: one.height, align: 'left' })
      y += BETWEEN - ABOVE + spare * between
    }
    return routes
  }
  // Upright lines have their words at their outer sides, so there is room for two of them
  const height = second.y - bottom(first)
  const fitting = sorted.filter(one => one.height <= height - 2 * GAP).slice(0, 2)
  fitting.forEach((one, i) => {
    const at = Math.round(fitting.length === 1 ? (low + high) / 2 : low + (high - low) * (i ? 0.68 : 0.32))
    const y = Math.round(bottom(first) + (height - one.height) / 2)
    const leftwards = fitting.length === 2 ? i === 0 : onLeft(one)
    put(one, at, {
      x: leftwards ? at - BESIDE - one.width : at + BESIDE, y, width: one.width, height: one.height,
      align: leftwards ? 'right' : 'left',
    })
  })
  return routes
}

// ---- all of them ----

/** A drawing that is there already: only the lines that have changed are drawn anew, and those keep their shape if they can. */
export interface Before {
  lines: readonly Route[]
  /** Their keys, and those of new ones. */
  changed: ReadonlySet<string>
}

/** With more states than this a second try takes too long. */
const MANY = 9

/**
 * The lines and the places of their words, by the keys of the transitions. `taken`: room that is not free, for the
 * mark of the first state.
 */
export function routeLines(
  boxes: readonly Box[], wanted: readonly Wanted[], taken: readonly Rect[], before: Before | null
): ReadonlyMap<string, Route> {
  const plain = routeAll(boxes, wanted, taken, before, false)
  if (before || plain.cost < BEND || !plain.isAlone || boxes.length > MANY) return plain.routes
  // On which side of a lone upright line its words stand decides where others get past it
  const other = routeAll(boxes, wanted, taken, null, true)
  return other.cost < plain.cost ? other.routes : plain.routes
}

/** The key of the two states that a line joins, whichever way it runs. */
export const pairOf = ({ from, to }: Wanted): string => [from, to].sort().join(' ')

interface Routed {
  routes: Map<string, Route>
  /** What the lines and their words meet. */
  cost: number
  /** There is an upright line between two states that is the only one there. */
  isAlone: boolean
}

/** All lines; `left`: the words of a new upright line that is alone stand to the left of it. */
function routeAll(
  boxes: readonly Box[], wanted: readonly Wanted[], taken: readonly Rect[], before: Before | null, left: boolean
): Routed {
  const lines = new Map<string, Route>()
  const page: Page = { boxes: [...boxes, ...taken.map((rect, i) => ({ ...rect, id: `/taken/${i}` }))], lines }
  const put = (route: Route) => lines.set(route.key, route)
  const boxOf = (id: string) => boxes.find(box => box.id === id)!
  const was = new Map(before?.lines.map(line => [line.key, line]))
  const open = wanted.filter(one => !before || before.changed.has(one.key))
  for (const one of wanted) if (!open.includes(one)) put(was.get(one.key)!)
  const onLeft = (one: Wanted) => left || was.get(one.key)?.label.align === 'right'

  // States that face each other
  const pairs = new Map<string, Wanted[]>()
  for (const one of open) pairs.set(pairOf(one), [...pairs.get(pairOf(one)) ?? [], one])
  let isAlone = false
  for (const list of pairs.values()) {
    const face = facing(boxOf(list[0]!.from), boxOf(list[0]!.to), boxes, taken)
    if (!face) continue
    isAlone ||= !face.across && list.length === 1
    for (const route of joinFacing(face, list, onLeft)) {
      // Between two lines of others there may be no room for a straight one
      if (meetings(route.segments, list.find(w => w.key === route.key)!, page) < 700) put(route)
    }
  }

  // The others, the short ones first
  const distance = (one: Wanted) => {
    const [a, b] = [boxOf(one.from), boxOf(one.to)]
    return Math.abs(a.x - b.x) + Math.abs(a.y - b.y)
  }
  const others = open.filter(one => !lines.has(one.key)).sort((a, b) => distance(a) - distance(b))
  const draw = (one: Wanted) => {
    const [from, to] = [boxOf(one.from), boxOf(one.to)]
    lines.delete(one.key)
    const { points, sides } = bestShape(one, from, to, page, was.get(one.key))
      ?? detour(from, to, page.boxes, [...lines.values()].flatMap(line => line.segments))
    const segments = segmentsOf(points)
    put({ key: one.key, points, segments, label: placeLabel(segments, one, page).label, sides })
  }
  others.forEach(draw)

  /** Whether the words of a line lie on those of another. */
  const isCovered = ({ key, label }: Route) =>
    [...lines.values()].some(line => line.key !== key && meet(line.label, label, 2))
  // Now that all the others are there, those that meet something are drawn once more
  for (let round = 0; round < 2; round++) {
    const met = others.filter((one) => {
      const route = lines.get(one.key)!
      return meetings(route.segments, one, page) > 0 || isCovered(route)
    })
    met.forEach(draw)
  }
  // Words on which something has come to lie look for another place along their line
  for (const one of open) {
    const route = lines.get(one.key)!
    const isCrossed = [...lines.values()].some(line =>
      line.key !== one.key && line.segments.some(segment => meet(segment, route.label, 2)))
    if (isCrossed || isCovered(route)) put({ ...route, label: placeLabel(route.segments, one, page).label })
  }
  const cost = open.reduce((sum, one) => {
    const { segments, label } = lines.get(one.key)!
    const length = segments.reduce((all, part) => all + part.width + part.height, 0), bends = segments.length - 1
    return sum + (length + BEND * bends) / 4 + meetings(segments, one, page) + wordsMeet(label, one.key, segments, page)
  }, 0)
  return { routes: lines, cost, isAlone }
}

/**
 * Places for words of another size beside lines that are there already: in a drawing that is shown small they are larger
 * than the lines were laid out for. Words for which there is no free place are left out. `there`: words that have theirs.
 */
export function placeWords(
  boxes: readonly Box[], routes: readonly Route[], wanted: readonly Wanted[], there: ReadonlyMap<string, Pick<Route, 'label'>>
): Map<string, Route['label']> {
  const lines = new Map(routes.map(route => [route.key, { ...route, label: there.get(route.key)?.label ?? NOWHERE }]))
  const placed = new Map<string, Route['label']>()
  for (const one of wanted) {
    const route = lines.get(one.key)!
    const { cost, label } = placeLabel(route.segments, one, { boxes, lines })
    if (cost >= HIT) continue
    placed.set(one.key, label)
    lines.set(one.key, { ...route, label })
  }
  return placed
}

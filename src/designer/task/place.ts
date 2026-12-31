// Where the states of a task stand in its drawing when nobody has put them anywhere: a cell of a grid
// for each. A task is a story that comes back to its beginning, so the best drawing of a small one is a
// ring that is read clockwise from the top left; with more states the ring gets branches and rows. No
// rule makes such a picture for every graph, so a cost says how good a placement is (neighbours that a
// line joins stand side by side, nothing stands between them, lines do not cross, the whole fits the
// page) and a search improves a few starting arrangements until no move helps.
//
// The cost knows nothing of the words beside the lines and of how the lines run in the end. So the search gives
// its best few placements, and whoever draws them (./drawing.ts) takes the one that reads best.
//
// The search draws nothing at random: the same task always gets the same picture. And a picture that
// is on the page is not rearranged when a state is added: the others keep their cells (Kept), and only
// what is new looks for a place.
import type { Id } from '../../experiment/types.ts'

export interface Cell {
  column: number
  row: number
}
const keyOf = ({ column, row }: Cell) => `${column},${row}`

/** One line of the drawing, for a transition from one state to another. */
export interface Link {
  from: Id
  to: Id
}

/** The pitch of the grid and the page to fill, px: only their proportions count. */
export interface PageShape {
  pitch: { x: number, y: number }
  page: { x: number, y: number }
}
/** In so many columns at most a new state looks for a place. */
const MOST_COLUMNS = 8

/** The states in the order a person would tell them: from the first along the transitions. */
function storyOrder(ids: readonly Id[], links: readonly Link[], initial: Id): Id[] {
  const order: Id[] = []
  const visit = (id: Id) => {
    if (order.includes(id) || !ids.includes(id)) return
    order.push(id)
    for (const { from, to } of links) if (from === id) visit(to)
  }
  for (const id of [initial, ...ids]) visit(id)
  return order
}

/** Two states that lines join, by their numbers in the story: `a` is told before `b`. */
interface Pair {
  a: number
  b: number
  /** Lines between the two, either way. */
  lines: number
  /** The story comes to b from a. */
  isStory: boolean
}

function pairsOf(order: readonly Id[], links: readonly Link[]): Pair[] {
  const pairs: Pair[] = []
  for (const { from, to } of links) {
    const [i, j] = [order.indexOf(from), order.indexOf(to)], [a, b] = [Math.min(i, j), Math.max(i, j)]
    let pair = pairs.find(one => one.a === a && one.b === b)
    if (!pair) pairs.push(pair = { a, b, lines: 0, isStory: false })
    pair.lines++
    // The first line that leads on to a state is the one by which the story comes to it
    if (i < j && !pairs.some(one => one.b === j && one.isStory)) pair.isStory = true
  }
  return pairs
}

/** How good a placement is: the lower the better. `cells[i]` is the cell of state i of the story. */
class Board {
  readonly cells: Cell[]
  private readonly pairs: Pair[]
  private readonly shape: PageShape
  private readonly at = new Map<string, number>()

  constructor(cells: readonly Cell[], pairs: Pair[], shape: PageShape) {
    this.pairs = pairs
    this.shape = shape
    this.cells = [...cells]
    this.cells.forEach((cell, i) => this.at.set(keyOf(cell), i))
  }

  /** Puts state i into a cell; whoever is there takes its place. */
  swap(i: number, to: Cell): void {
    const from = this.cells[i]!
    const other = this.at.get(keyOf(to))
    this.at.delete(keyOf(from))
    if (other !== undefined) {
      this.cells[other] = from
      this.at.set(keyOf(from), other)
    }
    this.cells[i] = to
    this.at.set(keyOf(to), i)
  }

  private isFree(column: number, row: number): boolean {
    return !this.at.has(keyOf({ column, row }))
  }

  private join({ a, b, lines, isStory }: Pair): number {
    const p = this.cells[a]!, q = this.cells[b]!
    const across = Math.abs(p.column - q.column), down = Math.abs(p.row - q.row)
    let base: number
    if (down === 0 || across === 0) {
      const steps = across + down
      let clear = true
      for (let i = 1; i < steps; i++) {
        clear &&= this.isFree(p.column + Math.sign(q.column - p.column) * i, p.row + Math.sign(q.row - p.row) * i)
      }
      base = clear ? (down ? 1.1 : 1) + 0.8 * (steps - 1) : 2.6 + 0.5 * (steps - 1)
      // Words stand beside an upright line: with more than two of them there is no room for all
      if (down && lines > 2) base += 0.8 * (lines - 2)
    } else {
      const corner = this.isFree(p.column, q.row) || this.isFree(q.column, p.row)
      base = (corner ? 1.8 : 2.4) + 0.5 * (across + down - 2) + 0.7 * (lines - 1)
    }
    base *= 0.75 + 0.25 * Math.min(lines, 4)
    if (isStory) {
      // Read like a page: to the right, then down; back to the left and up only to close the ring
      const right = q.column - p.column, below = q.row - p.row
      base += right > 0 ? 0 : below > 0 ? 0.12 : right < 0 ? 0.3 : 0.45
    }
    return base
  }

  private crossings(): number {
    let count = 0
    for (let i = 0; i < this.pairs.length; i++) {
      for (let j = i + 1; j < this.pairs.length; j++) if (this.crosses(this.pairs[i]!, this.pairs[j]!)) count++
    }
    return count
  }

  private crosses(one: Pair, other: Pair): boolean {
    if (one.a === other.a || one.a === other.b || one.b === other.a || one.b === other.b) return false
    const [p, q, r, s] = [one.a, one.b, other.a, other.b].map(i => this.cells[i]!) as [Cell, Cell, Cell, Cell]
    const side = (u: Cell, v: Cell, w: Cell) =>
      Math.sign((v.column - u.column) * (w.row - u.row) - (v.row - u.row) * (w.column - u.column))
    return side(p, q, r) !== side(p, q, s) && side(r, s, p) !== side(r, s, q)
  }

  cost(): number {
    let sum = 1.3 * this.crossings()
    for (const pair of this.pairs) sum += this.join(pair)
    const columns = this.cells.map(c => c.column), rows = this.cells.map(c => c.row)
    const [left, right, top, bottom] = [Math.min(...columns), Math.max(...columns), Math.min(...rows), Math.max(...rows)]
    const { pitch, page } = this.shape
    const scale = Math.min(1, page.x / ((right - left + 1) * pitch.x - 240), page.y / ((bottom - top + 1) * pitch.y - 80))
    // How small the whole gets, and where one begins to read, matters the more the more there is to read: for all lines, not one
    const many = Math.max(1, this.cells.length / 8)
    sum += 2.2 * many * (1 / scale - 1)
    // The first state on top, and rather on the left
    const first = this.cells[0]!
    return sum + many * (0.6 * (first.column - left) + 1.5 * (first.row - top)) + 0.02 * (right - left + bottom - top)
  }
}

/** The cells around a rectangle, clockwise from the top left; then those inside it. */
function ring(columns: number, rows: number): Cell[] {
  const cells: Cell[] = []
  for (let c = 0; c < columns; c++) cells.push({ column: c, row: 0 })
  for (let r = 1; r < rows; r++) cells.push({ column: columns - 1, row: r })
  if (rows > 1) for (let c = columns - 2; c >= 0; c--) cells.push({ column: c, row: rows - 1 })
  if (columns > 1) for (let r = rows - 2; r > 0; r--) cells.push({ column: 0, row: r })
  for (let r = 1; r < rows - 1; r++) for (let c = 1; c < columns - 1; c++) cells.push({ column: c, row: r })
  return cells
}

/** Row by row, every other row backwards, as an ox ploughs. */
function furrows(columns: number, rows: number): Cell[] {
  return Array.from({ length: rows }, (_, row) => Array.from(
    { length: columns }, (_, c) => ({ column: row % 2 ? columns - 1 - c : c, row })
  )).flat()
}

/** Orders of the cells to begin with, besides the plain ones. */
const SHUFFLES = 6
/** The cells in another order, the same one for the same number. */
function dealt(cells: readonly Cell[], number: number): Cell[] {
  const left = [...cells], order: Cell[] = []
  for (let i = number; left.length; i = Math.imul(i, 48271) % 2147483647) order.push(...left.splice(Math.abs(i) % left.length, 1))
  return order
}

/** Moves and swaps states as long as it makes the drawing better. */
function improve(board: Board, columns: number, rows: number): void {
  let cost = board.cost()
  for (let round = 0; round < 40; round++) {
    let better = false
    for (const [i, from] of board.cells.entries()) {
      let best = cost - 1e-6, target: Cell | null = null
      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          board.swap(i, { column, row })
          const now = board.cost()
          board.swap(i, from)
          if (now < best) {
            best = now
            target = { column, row }
          }
        }
      }
      if (target) {
        board.swap(i, target)
        cost = best
        better = true
      }
    }
    if (!better) break
  }
}

/** A drawing that is there already: only new states look for a place. */
export interface Kept {
  /** The cells the states have on the page now: they stay. */
  cells: ReadonlyMap<Id, Cell>
  /** Cells that are not free, because a state put there by hand covers them. */
  covered: readonly Cell[]
}

/** The same picture from its upper left corner on. */
function fromCorner(cells: readonly Cell[]): Cell[] {
  const left = Math.min(...cells.map(c => c.column)), top = Math.min(...cells.map(c => c.row))
  return cells.map(({ column, row }) => ({ column: column - left, row: row - top }))
}
/** A placement seen in a mirror: the lines between the states are the same, but it is read in another order. */
function mirrored(cells: readonly Cell[], across: boolean, down: boolean): Cell[] {
  const right = Math.max(...cells.map(c => c.column)), bottom = Math.max(...cells.map(c => c.row))
  return cells.map(({ column, row }) => ({ column: across ? right - column : column, row: down ? bottom - row : row }))
}

export interface Placement {
  cells: Map<Id, Cell>
  /** The lower the better; about 1 for each line between neighbours. */
  cost: number
}

/** A cell for every state, in the best few ways, the best first; only one if states have cells already. */
export function placeStates(
  ids: readonly Id[], links: readonly Link[], initial: Id, shape: PageShape, kept: Kept | null
): Placement[] {
  const order = storyOrder(ids, links, initial)
  const pairs = pairsOf(order, links)
  if (kept && order.some(id => kept.cells.has(id))) return [{ cells: placeNew(order, pairs, shape, kept), cost: 0 }]

  const n = order.length
  const found = new Map<string, { cost: number, cells: Cell[] }>()
  /** Keeps a placement, or the best of it and its mirror images: no exchange of two states turns a whole picture over. */
  const remember = (board: Board) => {
    const cells = fromCorner(board.cells)
    const turned = [[false, false], [true, false], [false, true], [true, true]].map(([across, down]) => mirrored(cells, across!, down!))
    const key = turned.map(one => one.map(keyOf).join(' ')).sort()[0]!
    if (found.has(key)) return
    found.set(key, turned.map(one => ({ cost: new Board(one, pairs, shape).cost(), cells: one })).reduce(
      (best, one) => one.cost < best.cost - 1e-6 ? one : best
    ))
  }
  // A search over all cells for every state takes too long beyond a dozen: then fewer starts
  const isSmall = n <= 12
  const widths = [...new Set(isSmall ? [2, 3, 4, Math.min(n, 5)] : [Math.ceil(Math.sqrt(n * 1.1)), Math.ceil(Math.sqrt(n * 1.7))])]
  for (const columns of widths) {
    if (columns > n && n > 1 && columns > 2) continue
    const rows = Math.max(1, Math.ceil(n / columns))
    const starts = isSmall ? [ring(columns, rows), furrows(columns, rows)] : [furrows(columns, rows)]
    // With few states there is time for more: the same cells dealt out in other orders
    for (let i = 1; i <= SHUFFLES && n <= 6; i++) starts.push(dealt(furrows(columns, rows), i))
    for (const start of starts) {
      const board = new Board(start.slice(0, n), pairs, shape)
      improve(board, columns + (isSmall ? 1 : 0), rows + 1)
      remember(board)
    }
  }
  // The more states, the longer it takes to draw one of them
  return [...found.values()].sort((a, b) => a.cost - b.cost).slice(0, n <= 9 ? 6 : n <= 12 ? 3 : 1)
    .map(({ cells, cost }) => ({ cells: new Map(order.map((id, i) => [id, cells[i]!])), cost }))
}

/** Finds places for the new states only, each the one that makes the best picture with what is there. */
function placeNew(order: readonly Id[], pairs: readonly Pair[], shape: PageShape, kept: Kept): Map<Id, Cell> {
  const cells = new Map(order.flatMap((id): Array<[Id, Cell]> => kept.cells.has(id) ? [[id, kept.cells.get(id)!]] : []))
  for (const id of order) {
    if (cells.has(id)) continue
    const there = [...cells.values()]
    const used = new Set([...kept.covered, ...there].map(keyOf))
    // The states that have a place by now, and this one: what joins them, by their numbers among these
    const known = order.filter(other => cells.has(other) || other === id)
    const some = pairs.flatMap((pair) => {
      const a = known.indexOf(order[pair.a]!), b = known.indexOf(order[pair.b]!)
      return a < 0 || b < 0 ? [] : [{ ...pair, a, b }]
    })
    let best: { cost: number, cell: Cell } | null = null
    const columns = Math.min(MOST_COLUMNS, Math.max(1, ...there.map(c => c.column + 2))),
      rows = Math.max(1, ...there.map(c => c.row + 2))
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const cell = { column, row }
        if (used.has(keyOf(cell))) continue
        const cost = new Board(known.map(name => name === id ? cell : cells.get(name)!), some, shape).cost()
        if (!best || cost < best.cost - 1e-6) best = { cost, cell }
      }
    }
    cells.set(id, best!.cell)
  }
  return cells
}

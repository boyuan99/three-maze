// The cells of a grid maze: a small drawing of open and closed squares that a person edits by
// clicking, and random mazes made from a seed. A grid is plain JSON, one text per row, so it can be
// read in a sidecar. Every function returns a new grid and leaves the given one alone.
import { createRandom } from './random.ts'
import type { GridCells } from './types.ts'

type Cell = [column: number, row: number]

const OPEN = '.'
const CLOSED = '#'
/** Up (north), right, down, left. */
const STEPS: readonly Cell[] = [[0, -1], [1, 0], [0, 1], [-1, 0]]

export const gridSize = ({ rows }: GridCells) => ({ columns: rows[0]?.length ?? 0, rows: rows.length })

/** Whether a cell is open; outside the grid everything is closed. */
export const isOpen = (cells: GridCells, column: number, row: number): boolean =>
  cells.rows[row]?.[column] === OPEN

const samePlace = (a: Cell, b: Cell) => a[0] === b[0] && a[1] === b[1]
/** Whether there is a cell at this place. */
const exists = (cells: GridCells, column: number, row: number) => cells.rows[row]?.[column] !== undefined

/** The grid with one cell set. */
function withCell(cells: GridCells, column: number, row: number, to: string): GridCells {
  const changed = (text: string) => text.slice(0, column) + to + text.slice(column + 1)
  return { ...cells, rows: cells.rows.map((text, r) => (r === row ? changed(text) : text)) }
}

/** Opens a closed cell or closes an open one. The start and the goal cannot be closed. */
export function toggleCell(cells: GridCells, column: number, row: number): GridCells {
  if (!exists(cells, column, row)) return cells
  if (!isOpen(cells, column, row)) return withCell(cells, column, row, OPEN)
  const kept = samePlace(cells.start, [column, row]) || samePlace(cells.goal, [column, row])
  return kept ? cells : withCell(cells, column, row, CLOSED)
}

/** Puts the start into a cell, which is opened if it was closed. */
export const setStart = (cells: GridCells, column: number, row: number): GridCells =>
  (exists(cells, column, row) ? { ...withCell(cells, column, row, OPEN), start: [column, row] } : cells)

/** Puts the goal into a cell, which is opened if it was closed. */
export const setGoal = (cells: GridCells, column: number, row: number): GridCells =>
  (exists(cells, column, row) ? { ...withCell(cells, column, row, OPEN), goal: [column, row] } : cells)

/**
 * The grid with more or fewer columns and rows, at the right and at the bottom. New cells are closed;
 * a start or a goal that is cut off moves to the nearest open cell.
 */
export function resizeGrid(cells: GridCells, columns: number, rows: number): GridCells {
  const cut = (text = '') => text.slice(0, columns).padEnd(columns, CLOSED)
  return settle({ ...cells, rows: Array.from({ length: rows }, (_, r) => cut(cells.rows[r])) })
}

/** The grid with its start and goal in open cells, wherever they were. */
function settle(cells: GridCells): GridCells {
  const { columns, rows } = gridSize(cells)
  const inside = ([column, row]: Cell): Cell =>
    [Math.min(columns - 1, Math.max(0, column)), Math.min(rows - 1, Math.max(0, row))]
  const nearestOpen = (from: Cell): Cell => {
    let best = from, distance = Infinity
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const d = Math.abs(column - from[0]) + Math.abs(row - from[1])
        if (isOpen(cells, column, row) && d < distance) [best, distance] = [[column, row], d]
      }
    }
    return best
  }
  const start = nearestOpen(inside(cells.start))
  const opened = withCell({ ...cells, start }, start[0], start[1], OPEN)
  return { ...opened, goal: nearestOpen(inside(cells.goal)) }
}

/** Steps from a cell to every other one through open cells, by row and column; -1: no way there. */
export function gridDistances(cells: GridCells, from: Cell): number[][] {
  const distances = cells.rows.map(row => Array.from(row, () => -1))
  if (!isOpen(cells, ...from)) return distances
  distances[from[1]]![from[0]] = 0
  const queue: Cell[] = [from]
  for (let at = 0; at < queue.length; at++) {
    const [column, row] = queue[at]!
    for (const [dx, dy] of STEPS) {
      const next: Cell = [column + dx, row + dy]
      if (!isOpen(cells, ...next) || distances[next[1]]![next[0]] !== -1) continue
      distances[next[1]]![next[0]] = distances[row]![column]! + 1
      queue.push(next)
    }
  }
  return distances
}

/** The cells of a shortest way from the start to the goal, both included; empty if there is none. */
export function shortestWay(cells: GridCells): Cell[] {
  const toGoal = gridDistances(cells, cells.goal)
  let here = cells.start
  if (toGoal[here[1]]?.[here[0]] === -1) return []
  const way: Cell[] = [here]
  while (!samePlace(here, cells.goal)) {
    const left = toGoal[here[1]]![here[0]]!
    const [dx, dy] = STEPS.find(([sx, sy]) => toGoal[here[1] + sy]?.[here[0] + sx] === left - 1)!
    here = [here[0] + dx, here[1] + dy]
    way.push(here)
  }
  return way
}

/** 11 columns and 11 rows without loops unless given otherwise. */
export interface MazeSize { columns?: number, rows?: number, loops?: number }

/**
 * A maze from a seed, by a random walk that turns back only at dead ends. Corridors run along every
 * second row and column, so sizes are odd (an even one is taken one smaller). The start is the near
 * left corner; the goal is the dead end that is farthest from it. Without `loops` there is exactly
 * one way between any two places; each loop opens one more wall.
 */
export function randomMaze(seed: number, size: MazeSize = {}): GridCells {
  const odd = (n: number) => Math.max(3, n - ((n + 1) % 2))
  const columns = odd(size.columns ?? 11), rows = odd(size.rows ?? 11)
  const random = createRandom(seed)
  const open = Array.from({ length: rows }, () => new Array<boolean>(columns).fill(false))
  const start: Cell = [0, rows - 1]
  open[start[1]]![start[0]] = true
  const way: Cell[] = [start]
  while (way.length > 0) {
    const [column, row] = way[way.length - 1]!
    const free = STEPS.filter(([dx, dy]) => open[row + 2 * dy]?.[column + 2 * dx] === false)
    if (free.length === 0) {
      way.pop()
      continue
    }
    const [dx, dy] = free[random.below(free.length)]!
    open[row + dy]![column + dx] = true
    open[row + 2 * dy]![column + 2 * dx] = true
    way.push([column + 2 * dx, row + 2 * dy])
  }
  // The closed cells between two corridors, in a line with them
  const walls: Cell[] = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (!open[row]![column] && (row % 2) + (column % 2) === 1) walls.push([column, row])
    }
  }
  for (const [column, row] of random.shuffle(walls).slice(0, size.loops ?? 0)) open[row]![column] = true

  const text = open.map(row => row.map(o => (o ? OPEN : CLOSED)).join(''))
  let goal = start, farthest = 0
  gridDistances({ rows: text, start, goal }, start).forEach((row, r) => row.forEach((distance, c) => {
    if (distance > farthest) [farthest, goal] = [distance, [c, r]]
  }))
  return { rows: text, start, goal }
}

/** The cell a value names, or null. */
const cellOf = (value: unknown): Cell | null =>
  (Array.isArray(value) && value.length === 2 && value.every(Number.isInteger) ? [value[0], value[1]] : null)

/** A grid made of whatever a form or a sidecar holds, and what had to be changed. */
export function cleanGrid(
  value: unknown, fallback: GridCells, maxColumns: number, maxRows: number,
): { cells: GridCells, messages: string[] } {
  const messages: string[] = []
  const source = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const given: unknown[] = Array.isArray(source.rows) ? source.rows : []
  const texts = given.filter(row => typeof row === 'string')
  const columns = Math.min(maxColumns, Math.max(0, ...texts.map(r => r.length)))
  if (columns === 0 || !texts.some(r => r.includes(OPEN))) {
    messages.push(`The maze needs rows of '${OPEN}' and '${CLOSED}' with an open cell; the default is used.`)
    return { cells: structuredClone(fallback), messages }
  }
  if (texts.length > maxRows || texts.some(r => r.length > maxColumns)) {
    messages.push(`The maze can have ${maxColumns} columns and ${maxRows} rows; the rest is left out.`)
  }
  const rows = texts.slice(0, maxRows)
    .map(r => Array.from({ length: columns }, (_, i) => (r[i] === OPEN ? OPEN : CLOSED)).join(''))
  const start = cellOf(source.start) ?? [0, rows.length - 1], goal = cellOf(source.goal) ?? [columns - 1, 0]
  const cells = settle({ rows, start, goal })
  const moved = (what: string) => messages.push(`The ${what} must be an open cell; the nearest one is used.`)
  if (!samePlace(cells.start, start)) moved('start')
  if (!samePlace(cells.goal, goal)) moved('goal')
  if (samePlace(cells.start, cells.goal)) messages.push('The start and the goal are the same cell.')
  else if (shortestWay(cells).length === 0) messages.push('There is no way from the start to the goal.')
  return { cells, messages }
}

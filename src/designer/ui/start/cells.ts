// Painting the cells of a grid maze with the mouse: a press on a closed cell opens it and everything
// the pointer passes until it is let go, a press on an open one closes them, and the start and the goal
// are picked up and put down elsewhere. The grid itself is src/designer/generators/grid.ts.
import { isOpen, setGoal, setStart, toggleCell } from '../../generators/index.ts'
import type { GridCells } from '../../generators/index.ts'

export type Cell = [column: number, row: number]
export type Stroke = 'open' | 'close' | 'start' | 'goal'

const at = (place: Cell, [column, row]: Cell) => place[0] === column && place[1] === row

/** What a press on a cell begins. */
export const strokeAt = (cells: GridCells, cell: Cell): Stroke =>
  at(cells.start, cell) ? 'start' : at(cells.goal, cell) ? 'goal' : isOpen(cells, ...cell) ? 'close' : 'open'

/** The cells on the straight way between two, both included: a fast stroke leaves no gaps. */
export function cellsBetween([x0, y0]: Cell, [x1, y1]: Cell): Cell[] {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))
  return Array.from({ length: steps + 1 }, (_, i): Cell =>
    steps === 0 ? [x0, y0] : [Math.round(x0 + (x1 - x0) * i / steps), Math.round(y0 + (y1 - y0) * i / steps)])
}

/** The grid after a stroke has gone from one cell to another. */
export function paint(cells: GridCells, stroke: Stroke, from: Cell, to: Cell): GridCells {
  // The start and the goal do not share a cell: a maze between them would have no way
  if (stroke === 'start') return at(cells.goal, to) ? cells : setStart(cells, ...to)
  if (stroke === 'goal') return at(cells.start, to) ? cells : setGoal(cells, ...to)
  const wanted = stroke === 'open'
  return cellsBetween(from, to).reduce((grid, cell) => isOpen(grid, ...cell) === wanted ? grid : toggleCell(grid, ...cell), cells)
}

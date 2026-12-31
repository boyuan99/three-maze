// The floor inside the walls, as polygons for the plan drawing (./plan.ts). Many mazes stand on one
// slab larger than they are; drawn whole, it would hide the shape of the maze. What the drawing tones
// is the part of the floor that belongs to the places the agent gets to (./space.ts), from wall to
// wall: those places, grown until they meet the walls. The border then lies under the ink of the
// walls, so that it need not be exact there; at an open edge the drawing cuts it off at the floor's own
// outline, which is.
import type { Vec2 } from '../../compiler/ir.ts'
import { boundsOf, cornersOf, rowSpan } from './outline.ts'
import type { Outline } from './outline.ts'
import { REACHED } from './space.ts'
import type { Space } from './space.ts'

/** How far the places are grown, in parts: over the 0.52 cm the agent stays off a wall, and into it. */
const GROW = 3

/**
 * The floor round the places the agent gets to, bounded by the given walls: rings of points in cm,
 * round the shape one way and round the holes in it the other. Empty if it gets nowhere.
 */
export function reachedRegion(space: Space, walls: readonly Outline[]): Vec2[][] {
  const fine = space.cell / space.parts, squares = space.placesOf(REACHED).map(space.squareOf), { x0, z0 } = space
  if (!squares.length) return []
  // The grid reaches as far as the places do and a little farther: were it to reach round everything, one
  // thing that stands kilometres off by a slip would take all the memory there is
  let left = Infinity, right = -Infinity, above = Infinity, below = -Infinity
  for (const { i, j, n } of squares) {
    if (i < left) left = i
    if (j < above) above = j
    if (i + n > right) right = i + n
    if (j + n > below) below = j + n
  }
  left = Math.max(0, left - GROW - 1)
  above = Math.max(0, above - GROW - 1)
  const columns = Math.min(space.columns * space.parts, right + GROW + 1) - left
  const rows = Math.min(space.rows * space.parts, below + GROW + 1) - above
  /** The squares of the grid, 1 where the region is. */
  const cells = new Uint8Array(columns * rows)
  for (const { i, j, n } of squares) {
    const from = (j - above) * columns + i - left
    for (let row = 0; row < n; row++) cells.fill(1, from + row * columns, from + row * columns + n)
  }

  // Squares in a wall end the growth. A wall thinner than a square is taken as thick as one, or it
  // would slip between the middles of two
  const wall = new Uint8Array(columns * rows)
  /** The first and the last of `count` squares in a line, from the one `before` on, whose middles lie from a to b. */
  const middlesIn = (a: number, b: number, from: number, before: number, count: number): [number, number] =>
    [Math.max(0, Math.ceil((a - from) / fine - 0.5) - before), Math.min(count - 1, Math.floor((b - from) / fine - 0.5) - before)]
  for (const outline of walls) {
    const thick = widened(outline, fine), corners = cornersOf(thick), box = boundsOf(thick)
    const [j0, j1] = middlesIn(box.z0, box.z1, z0, above, rows)
    for (let j = j0; j <= j1; j++) {
      const z = z0 + (above + j + 0.5) * fine, span = rowSpan(thick, corners, z, z)
      if (!span) continue
      const [i0, i1] = middlesIn(...span, x0, left, columns)
      if (i0 <= i1) wall.fill(1, j * columns + i0, j * columns + i1 + 1)
    }
  }
  // Only the squares at the border of the places can grow; the raster is a little larger than the scene,
  // so none of them lies at its edge
  let front: number[] = []
  for (let c = columns; c < cells.length - columns; c++) {
    if (cells[c] && !(cells[c - 1] && cells[c + 1] && cells[c - columns] && cells[c + columns])) front.push(c)
  }
  for (let round = 0; round < GROW; round++) {
    const next: number[] = []
    for (const c of front) {
      const i = c % columns
      for (const to of [i > 0 ? c - 1 : -1, i < columns - 1 ? c + 1 : -1, c - columns, c + columns]) {
        if (to < 0 || to >= cells.length || cells[to]) continue
        cells[to] = 1
        if (!wall[to]) next.push(to)
      }
    }
    front = next
  }
  return ringsOf(cells, columns, rows).map(simplify).filter(ring => ring.length > 2)
    .map(ring => ring.map(([i, j]): Vec2 => [x0 + (left + i) * fine, z0 + (above + j) * fine]))
}

function widened(outline: Outline, least: number): Outline {
  const half = (value: number) => Math.max(value, least / 2)
  return outline.kind === 'rect' ? { ...outline, hu: half(outline.hu), hv: half(outline.hv) }
    : outline.kind === 'disc' ? { ...outline, r: half(outline.r) } : outline
}

/** The borders of what is 1 in a grid, as closed rings of grid points; the shape lies on the same side of all. */
function ringsOf(cells: Uint8Array, columns: number, rows: number): Vec2[][] {
  const width = columns + 1
  // Border steps by the grid point they start at; two at a point where two squares touch at a corner
  const steps = new Map<number, Array<{ to: number, cell: number }>>()
  const add = (from: number, to: number, cell: number) => {
    const list = steps.get(from)
    if (list) list.push({ to, cell })
    else steps.set(from, [{ to, cell }])
  }
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const c = j * columns + i
      if (!cells[c]) continue
      const a = j * width + i, b = a + 1, d = a + width, e = d + 1 // its corners: a b above, d e below
      if (j === 0 || !cells[c - columns]) add(a, b, c)
      if (i === columns - 1 || !cells[c + 1]) add(b, e, c)
      if (j === rows - 1 || !cells[c + columns]) add(e, d, c)
      if (i === 0 || !cells[c - 1]) add(d, a, c)
    }
  }
  const rings: Vec2[][] = []
  for (const start of steps.keys()) {
    while (steps.get(start)!.length) {
      const ring: Vec2[] = []
      let at = start, cell = -1
      do {
        const list = steps.get(at)!
        // Round one square rather than across to another that only touches it at this corner
        const [step] = list.splice(Math.max(0, list.findIndex(s => s.cell === cell)), 1)
        ring.push([at % width, Math.floor(at / width)])
        at = step!.to
        cell = step!.cell
      } while (at !== start)
      rings.push(ring)
    }
  }
  return rings
}

/**
 * A ring of grid steps with fewer points: along a slanting wall the steps become a straight line,
 * long straight borders and their corners stay.
 */
function simplify(ring: Vec2[]): Vec2[] {
  // Runs of steps in one direction; a short one is a step of a stair and counts with its middle only
  const turns = ring.filter(([x, z], k) => {
    const [ax, az] = ring[(k + ring.length - 1) % ring.length]!, [bx, bz] = ring[(k + 1) % ring.length]!
    return (x - ax) * (bz - z) !== (z - az) * (bx - x)
  })
  const points = turns.flatMap((from, k): Vec2[] => {
    const to = turns[(k + 1) % turns.length]!, long = Math.abs(to[0] - from[0]) + Math.abs(to[1] - from[1]) >= 2
    return long ? [from, to] : [[(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]]
  })
  // Douglas and Peucker's rule (1973, doi:10.3138/FM57-6770-U75U-7727) on the two halves of the ring: a
  // point nearer than about half a square to the line that would replace it is left out
  const keep = new Uint8Array(points.length), far = points.length >> 1
  keep[0] = keep[far] = 1
  const split = (from: number, to: number) => {
    const [ax, az] = points[from]!, [bx, bz] = points[to % points.length]!, dx = bx - ax, dz = bz - az
    const length = Math.hypot(dx, dz)
    let most = 0.55, index = -1
    for (let k = from + 1; k < to; k++) {
      const x = points[k]![0] - ax, z = points[k]![1] - az
      const off = length > 0 ? Math.abs(x * dz - z * dx) / length : Math.hypot(x, z)
      if (off > most) {
        most = off
        index = k
      }
    }
    if (index < 0) return
    keep[index] = 1
    split(from, index)
    split(index, to)
  }
  if (far > 0) {
    split(0, far)
    split(far, points.length)
  }
  return points.filter((_, k) => keep[k])
}

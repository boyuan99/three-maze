// Which floor the animal can get to, on a coarse raster: a flood from the spawns over the floors, held up
// by what stands on them. Only the cut-away asks (./layout.ts): the floor on one side of a wall is worth
// seeing if the animal can be there, while the ground between two arms of a maze is not. How wide the
// animal is, what it can climb and where it falls does not matter for that; the walkable map
// (src/designer/analysis/walkable.ts) answers these questions, and takes a hundred times as long.
//
// A flood that gets to the edge of the floor tells nothing: the corridors have a gap, or there are none.
// It would count the ground between them as well as them.
import type { Vec3 } from '../../experiment/types.ts'
import { distanceTo } from '../analysis/outline.ts'
import type { Piece } from './plans.ts'

export interface Reach {
  /** Whether the floor at a place, at about that height, can be reached; nowhere if nothing can be told. */
  at(x: number, z: number, height: number): boolean
}

/** Cells along the longer side, at most; and the smallest cell, cm. */
const CELLS = 200
const SMALLEST = 1
/** Floors above one another that a cell can hold. */
const LAYERS = 3
/** The highest step from one cell to the next, and how far a floor may lie below a spawn, cm. */
const STEP = 3
const DROP = 6
/** What lies in the way: something higher than this above the floor that begins below the animal's head. */
const [OVER, HEAD] = [1, 3]

const NOWHERE: Reach = { at: () => false }

export function floodFrom(
  starts: readonly Readonly<Vec3>[], floors: readonly Piece[], standing: readonly Piece[],
): Reach {
  if (!starts.length || !floors.length) return NOWHERE
  const x0 = Math.min(...floors.map(f => f.x0)), x1 = Math.max(...floors.map(f => f.x1))
  const z0 = Math.min(...floors.map(f => f.z0)), z1 = Math.max(...floors.map(f => f.z1))
  const cell = Math.max(SMALLEST, Math.max(x1 - x0, z1 - z0) / CELLS)
  const columns = Math.max(1, Math.ceil((x1 - x0) / cell))
  const rows = Math.max(1, Math.ceil((z1 - z0) / cell))
  const count = columns * rows
  const levels = new Float32Array(count * LAYERS).fill(NaN)
  const blocked = new Uint8Array(count * LAYERS)
  const reached = new Uint8Array(count * LAYERS)
  const cellsNear = (piece: Piece, reach: number, visit: (c: number) => void) => {
    const i0 = Math.max(0, Math.floor((piece.x0 - reach - x0) / cell))
    const i1 = Math.min(columns - 1, Math.floor((piece.x1 + reach - x0) / cell))
    const j0 = Math.max(0, Math.floor((piece.z0 - reach - z0) / cell))
    const j1 = Math.min(rows - 1, Math.floor((piece.z1 + reach - z0) / cell))
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        if (distanceTo(piece.plan, x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell) <= reach) {
          visit(j * columns + i)
        }
      }
    }
  }
  for (const floor of floors) {
    cellsNear(floor, 0, (c) => {
      for (let k = 0; k < LAYERS; k++) {
        const known = levels[LAYERS * c + k]!
        if (Math.abs(known - floor.high) < 0.01) return
        if (Number.isNaN(known)) {
          levels[LAYERS * c + k] = floor.high
          return
        }
      }
    })
  }
  for (const piece of standing) {
    // Half a cell around it, so that a wall thinner than a cell still closes the way
    cellsNear(piece, cell / 2, (c) => {
      for (let k = LAYERS * c; k < LAYERS * (c + 1); k++) {
        if (piece.high > levels[k]! + OVER && piece.low < levels[k]! + HEAD) blocked[k] = 1
      }
    })
  }
  const cellAt = (x: number, z: number) => {
    const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell)
    return i >= 0 && i < columns && j >= 0 && j < rows ? j * columns + i : -1
  }
  /** The floor of a cell nearest to a height, or -1. */
  const layerAt = (c: number, height: number, within: number) => {
    let best = -1, off = within
    for (let k = LAYERS * c; k < LAYERS * (c + 1); k++) {
      const away = Math.abs(levels[k]! - height)
      if (away <= off) {
        off = away
        best = k
      }
    }
    return best
  }
  const queue: number[] = []
  const enter = (k: number) => {
    if (k < 0 || blocked[k] || reached[k]) return
    reached[k] = 1
    queue.push(k)
  }
  for (const [x, y, z] of starts) {
    const c = cellAt(x, z)
    if (c >= 0) enter(layerAt(c, y, DROP))
  }
  for (let head = 0; head < queue.length; head++) {
    const k = queue[head]!, c = Math.floor(k / LAYERS), i = c % columns, height = levels[k]!
    const [west, east] = [i > 0 ? c - 1 : -1, i < columns - 1 ? c + 1 : -1]
    for (const next of [west, east, c - columns, c + columns]) {
      const floor = next < 0 || next >= count ? -1 : layerAt(next, height, STEP)
      if (floor < 0) return NOWHERE
      enter(floor)
    }
  }
  if (!queue.length) return NOWHERE
  return {
    at(x, z, height) {
      const c = cellAt(x, z)
      if (c < 0) return false
      const k = layerAt(c, height, STEP)
      return k >= 0 && reached[k] === 1
    },
  }
}

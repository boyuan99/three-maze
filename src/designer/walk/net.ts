// The floor of a world as a net of places to stand on, each linked to the ones beside it that one can walk
// to. The ways through the world (./ways.ts) are searched on it.
//
// In most worlds the places are the cells of the walkable map (src/designer/analysis/walkable.ts). Those
// cells are no wider than the agent's axis keeps from a wall, so a wall between two of them would leave no
// room on one side: neighbours that can both be stood on are never separated, however thin the walls are.
// A world of more than about 2 x 2 m has wider cells. There a wall can stand between two of them, or run
// through one, and the map cannot say so. So the space under the map is searched again: it has its cells
// near solids divided into parts (src/designer/analysis/space.ts), each with a point where the agent can
// stand, and the line between two points that are far enough apart for a wall is looked at.
import type { CompiledWorld } from '../../compiler/ir.ts'
import type { RigFacts } from '../analysis/rig.ts'
import { APART, REACHED } from '../analysis/space.ts'
import type { Space } from '../analysis/space.ts'
import { CELL_STATES, explore, markApart } from '../analysis/walkable.ts'
import type { WalkableMap } from '../analysis/walkable.ts'

export interface Net {
  /** Places are counted from 0. */
  readonly count: number
  /** Where one stands at a place, cm: the middle of its square or, near a wall, the free point next to it. */
  readonly x: Float64Array
  readonly z: Float64Array
  /** Height of the feet. */
  readonly feet: Float32Array
  /** How far a place is from the nearest one at a wall or an edge, cm, over the links; from ROOMY on it is ROOMY. */
  readonly room: Float32Array
  /** The places beside place n: links[first[n]] up to the one before links[first[n + 1]]. */
  readonly first: Int32Array
  readonly links: Int32Array
  /** The side of the smallest squares, cm. */
  readonly side: number
  /** Half the side of the square that a place stands for, cm. */
  half(place: number): number
  /** Whether the floor ends beside a place, so that the agent can fall off there. */
  isEdge(place: number): boolean
  /** Whether the agent gets up from a place to one beside it: a link may be a step too high in one direction. */
  climbs(from: number, to: number): boolean
  /** Whether the agent can go from a place to another one, and the two are linked. */
  leads(from: number, to: number): boolean
  /** The place to whose square a point belongs, or -1 where nobody can stand. */
  at(x: number, z: number): number
  /** The place nearest to a point, or -1 if there is none at all. */
  nearest(x: number, z: number): number
  /** Every place in the cells that a rectangle of the floor plan touches. */
  within(x0: number, z0: number, x1: number, z1: number, visit: (place: number) => void): void
}

/** Up to here `room` is counted, cm. */
const ROOMY = 12
/** Leeway on the height of a step, cm. */
const TOLERANCE = 0.005

const [UNREACHABLE, EDGE, OPEN] = (['unreachable', 'edge', 'reachable'] as const).map(state => CELL_STATES.indexOf(state)) as
  [number, number, number]

export function createNet(world: CompiledWorld, map: WalkableMap, rig: RigFacts): Net {
  const { x0, z0, cell, columns, rows } = map
  let space: Space | null = null
  if (cell > rig.reach) {
    space = explore(world, rig, Object.keys(world.spawns), { cell }).space
    markApart(space)
  }
  /** Squares along the side of a cell: a place has a whole cell or one of these. */
  const parts = space?.parts ?? 1, side = cell / parts

  // ---- the places ----

  /** The place of every cell that is one square, or -1; and of a cell in parts those of its squares, row by row. */
  const whole = new Int32Array(columns * rows).fill(-1)
  const parted: Array<Int32Array | undefined> = Array(columns * rows)
  let count = 0
  const most = space?.count() ?? map.states.reduce((sum, state) => sum + Number(state >= UNREACHABLE), 0)
  const x = new Float64Array(most), z = new Float64Array(most), feet = new Float32Array(most)
  /** An index in CELL_STATES: unreachable, edge or reachable. */
  const kind = new Uint8Array(most)
  /** The least corner of a place's square, counted in the smallest squares, and how many of them it is wide. */
  const lefts = new Int32Array(most), backs = new Int32Array(most), widths = new Int32Array(most)

  const cellOf = (i: number, j: number) => Math.floor(j / parts) * columns + Math.floor(i / parts)
  const partOf = (i: number, j: number) => (j % parts) * parts + (i % parts)
  /** The place at one of the smallest squares, or -1. */
  function placeAt(i: number, j: number): number {
    if (i < 0 || j < 0 || i >= columns * parts || j >= rows * parts) return -1
    const c = cellOf(i, j)
    return parted[c]?.[partOf(i, j)] ?? whole[c]!
  }

  /** Of two floors over one another the one the agent gets to counts, and of those the higher, as in the map. */
  function put(px: number, pz: number, height: number, state: number, i: number, j: number, n: number): void {
    let place = placeAt(i, j)
    if (place >= 0) {
      if ((kind[place] === UNREACHABLE) === (state === UNREACHABLE) ? height <= feet[place]! : state === UNREACHABLE) return
    } else {
      place = count++
      const c = cellOf(i, j)
      if (n === parts) whole[c] = place
      else (parted[c] ??= new Int32Array(parts * parts).fill(-1))[partOf(i, j)] = place
    }
    x[place] = px
    z[place] = pz
    feet[place] = height
    kind[place] = state
    lefts[place] = i
    backs[place] = j
    widths[place] = n
  }

  if (space) {
    for (let p = 0; p < space.count(); p++) {
      const state = space.stateOf(p)
      if (state !== REACHED && state !== APART) continue
      const point = space.pointOf(p), { i, j, n } = space.squareOf(p)
      const at = state === APART ? UNREACHABLE : map.states[space.cellOf(p)] === EDGE ? EDGE : OPEN
      put(point.x, point.z, space.heightOf(p), at, i, j, n)
    }
  } else {
    for (let j = 0, c = 0; j < rows; j++) {
      for (let i = 0; i < columns; i++, c++) {
        if (map.states[c]! < UNREACHABLE) continue
        put(x0 + (i + 0.5) * cell, z0 + (j + 0.5) * cell, map.feet[c]!, map.states[c]!, i, j, 1)
      }
    }
  }

  // ---- from place to place ----

  const climb = rig.step + TOLERANCE, sink = rig.stepDown + TOLERANCE
  const climbs = (from: number, to: number) => feet[to]! - feet[from]! <= climb

  /** Whether no wall stands between two places beside each other. */
  function free(a: number, b: number): boolean {
    if (!space) return true
    let ax = x[a]!, az = z[a]!, bx = x[b]!, bz = z[b]!
    // A whole cell is free all over: one goes from its nearest point
    if (widths[a]! > 1) [ax, az] = nearestIn(a, bx, bz)
    if (widths[b]! > 1) [bx, bz] = nearestIn(b, ax, az)
    // So near to each other they leave no wall the room that both keep from it
    if ((bx - ax) ** 2 + (bz - az) ** 2 < (2 * rig.reach) ** 2) return true
    return space.clearLine(ax, az, bx, bz, Math.max(feet[a]!, feet[b]!))
  }
  function nearestIn(place: number, px: number, pz: number): [number, number] {
    const far = half(place), cx = x[place]!, cz = z[place]!
    return [Math.max(cx - far, Math.min(cx + far, px)), Math.max(cz - far, Math.min(cz + far, pz))]
  }
  const half = (place: number) => (widths[place]! * side) / 2
  const walkable = (a: number, b: number) => (kind[a] === UNREACHABLE) === (kind[b] === UNREACHABLE)
    && Math.abs(feet[b]! - feet[a]!) <= sink && free(a, b)

  const first = new Int32Array(count + 1)
  /** With room for all the squares round every place. */
  const found = new Int32Array(widths.reduce((sum, n) => sum + 4 * n + 4, 0))
  let used = 0
  /** Links a place to the one at a square beside it; false if one cannot go there. */
  function link(here: number, i: number, j: number): boolean {
    const b = placeAt(i, j)
    if (b < 0) return false
    for (let l = first[here]!; l < used; l++) if (found[l] === b) return true
    if (!walkable(here, b)) return false
    found[used++] = b
    return climbs(here, b)
  }

  const room = new Float32Array(count).fill(ROOMY)
  /** Places at a wall, at the edge of the floor or at a step that is too high. */
  const borders: number[] = []
  for (let here = 0; here < count; here++) {
    const i = lefts[here]!, j = backs[here]!, n = widths[here]!
    first[here] = used
    /** Whether one can leave it on every side. */
    let open = true
    /** Links it to the squares along one of its sides: whether one can go to the first and to the last of them. */
    const along = (i: number, j: number, di: number, dj: number) => {
      let start = false, end = false
      for (let q = 0; q < n; q++) {
        end = link(here, i + q * di, j + q * dj)
        if (q === 0) start = end
        open &&= end
      }
      return { start, end }
    }
    const left = along(i - 1, j, 0, 1), right = along(i + n, j, 0, 1)
    const back = along(i, j - 1, 1, 0), front = along(i, j + n, 1, 0)
    // Over a corner only where both sides beside it are open, so that no way cuts it
    if (left.start && back.start) link(here, i - 1, j - 1)
    if (right.start && back.end) link(here, i + n, j - 1)
    if (left.end && front.start) link(here, i - 1, j + n)
    if (right.end && front.end) link(here, i + n, j + n)
    if (open) continue
    room[here] = half(here)
    borders.push(here)
  }
  first[count] = used
  const links = found.slice(0, used)

  // From the borders inwards
  for (let q = 0; q < borders.length; q++) {
    const a = borders[q]!
    for (let l = first[a]!; l < first[a + 1]!; l++) {
      const b = links[l]!, far = Math.fround(room[a]! + Math.sqrt((x[b]! - x[a]!) ** 2 + (z[b]! - z[a]!) ** 2))
      if (far >= room[b]!) continue
      room[b] = far
      borders.push(b)
    }
  }

  // ---- questions about points ----

  /** Calls `visit` with the places of a cell. */
  function inCell(c: number, visit: (place: number) => void): void {
    for (const place of parted[c] ?? [whole[c]!]) if (place >= 0) visit(place)
  }
  const columnOf = (px: number) => Math.max(0, Math.min(columns - 1, Math.floor((px - x0) / cell)))
  const rowOf = (pz: number) => Math.max(0, Math.min(rows - 1, Math.floor((pz - z0) / cell)))
  const at = (px: number, pz: number) => placeAt(Math.floor((px - x0) / side), Math.floor((pz - z0) / side))

  return {
    count, x, z, feet, room, first, links, side, half, climbs, at,
    isEdge: place => kind[place] === EDGE,
    leads(from, to) {
      if (!climbs(from, to)) return false
      for (let l = first[from]!; l < first[from + 1]!; l++) if (links[l] === to) return true
      return false
    },
    nearest(px, pz) {
      const here = at(px, pz)
      if (here >= 0) return here
      let best = -1, least = Infinity
      const see = (place: number) => {
        const d = (x[place]! - px) ** 2 + (z[place]! - pz) ** 2
        if (d < least) {
          least = d
          best = place
        }
      }
      // Ring by ring round the point's cell, until no farther ring can have a nearer one
      const ci = columnOf(px), cj = rowOf(pz)
      for (let ring = 0; ring < Math.max(columns, rows) && least > ((ring - 1) * cell) ** 2; ring++) {
        for (let j = Math.max(0, cj - ring); j <= Math.min(rows - 1, cj + ring); j++) {
          const isWhole = Math.abs(j - cj) === ring
          for (let i = ci - ring; i <= ci + ring; i += isWhole || !ring ? 1 : 2 * ring) {
            if (i >= 0 && i < columns) inCell(j * columns + i, see)
          }
        }
      }
      return best
    },
    within(ax, az, bx, bz, visit) {
      for (let j = rowOf(az); j <= rowOf(bz); j++) for (let i = columnOf(ax); i <= columnOf(bx); i++) inCell(j * columns + i, visit)
    },
  }
}

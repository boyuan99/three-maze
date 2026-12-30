// The floor as the agent can use it: every spot its axis can stand on, and which spots it can walk to
// from which (ADR-0001 R3 and R4, docs/movement-and-collision-limits.md). The walkable map
// (./walkable.ts) shows it and the checks (./lints.ts) ask it.
//
// The agent is a point, the axis of an upright cylinder. A solid that rises into the heights the
// cylinder takes up keeps the axis 0.52 cm off; the feet are on the highest surface under the axis.
// Those two rules are exact here, on the shapes themselves, and only the search is on a raster: the
// floor plan is divided into cells, and a cell near a solid or on the edge of a floor into parts of at
// most 0.7 cm. In every part one point is looked for that keeps clear of all solids, however narrow
// the strip that is left: this finds the 0.06 cm by which a 1.1 cm doorway is wider than the agent
// needs, on cells of any size. One point per part is enough, because the corners of a 0.7 cm square
// are less than twice 0.52 cm apart: no two points of it can both keep clear of a solid between them.
// Large open floors stay in whole cells, so the work grows with the length of the walls and not with
// the area.
//
// What is simplified:
// - A place is reachable if some run gets there. The agent may need the right speed or direction, as
//   for a jump across a gap (`jump`): "cannot be reached" is certain, "can be reached" may be rare.
// - The limits are taken as they are written: a gap of 1.04 is wide enough and a step of 0.29 too high,
//   though one run in a hundred or so gets stuck in the one and slips onto the other.
// - A fall is a straight flight from the edge, checked at the heights the feet have on the way; an agent
//   that turns in the air is not considered.
import type { CompiledWorld, Vec2 } from '../../compiler/ir.ts'
import { SUB_STEP } from '../../motion/agent.ts'
import type { OpenEdge } from './edges.ts'
import { boundsOf, clipLine, comesNear, cornersOf, lengthRound, nearest, rowSpan, unite } from './outline.ts'
import type { Nearest, Outline } from './outline.ts'
import type { RigFacts } from './rig.ts'
import { heightAt, outlineBetween, rimOf, solidsOf } from './solids.ts'
import type { Solid, Surface } from './solids.ts'

/** The side of a part, cm, at most: see above. */
const FINE = 0.7
/** Leeway in cm on the limits: far below anything an author sets, far above rounding. */
const TOLERANCE = 1e-3
/** Heights closer than this are the same floor. */
const SAME = 1e-6
/** How far inside a floor's edge a point must be to stand on it. */
const INSET = 1e-3
/** Cell sizes the raster chooses from, times a power of ten: walls at whole centimetres fall on borders. */
const CELLS = [1, 1.25, 2, 2.5, 5]
/** The smallest cell it chooses, cm, and how many it makes at most: about 400 by 400. */
const SMALLEST_CELL = 0.2
const MOST_CELLS = 170_000
/** The same with `coarse`, and parts at most: a world the size of a street is searched in larger ones. */
const MOST_COARSE = 120_000
const MOST_PARTS = 300_000

/** The ways from a square to those round it, over its sides and over its corners. */
const SIDES = [[-1, 0], [1, 0], [0, -1], [0, 1]] as const
const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const

/** What a place is; 0 for none, whose number is -1. */
export const BLOCKED = 1
export const FREE = 2
/** The agent can get there from where the search began. */
export const REACHED = 3
/** Floor the agent could stand on but cannot get to. */
export const APART = 4

/** The heights above the feet at which solids are in the way, and how far they keep the axis off. */
export interface Body {
  reach: number
  low: number
  high: number
}

export interface Space {
  readonly world: CompiledWorld
  readonly rig: RigFacts
  readonly body: Body
  readonly solids: readonly Solid[]
  /** Those that are in the way of the body over some floor; the others are floors and no more. */
  readonly hindering: readonly Solid[]
  readonly surfaces: readonly Surface[]
  /** The raster: its corner with the least x and z, the side of a cell, their number, parts per side. */
  readonly x0: number
  readonly z0: number
  readonly cell: number
  readonly columns: number
  readonly rows: number
  readonly parts: number
  /** Whether the parts are small enough that nothing the agent fits through is missed (above). */
  readonly exact: boolean
  /** Places looked at so far: they are numbered from 0. */
  count(): number
  /** Those in a state, in the order in which they were looked at. */
  placesOf(state: number): number[]
  stateOf(place: number): number
  heightOf(place: number): number
  surfaceOf(place: number): Surface
  cellOf(place: number): number
  pointOf(place: number): { x: number, z: number }
  /** The square a place stands for, in parts from the corner of the raster: its own corner and its side. */
  squareOf(place: number): { i: number, j: number, n: number }
  /** The place of a surface at a point, or -1 if the surface does not come near it, or is buried there. */
  placeAt(x: number, z: number, surface: Surface): number
  /** The highest surface at a point with its height from `lo` to `hi`. */
  groundAt(x: number, z: number, lo: number, hi: number): Surface | null
  /** Where an agent put down at a point comes to stand (ADR-0001 R4), or -1. */
  land(x: number, z: number, feet: number): number
  /** Marks a free place, and everything that can be walked to from it when `spread` is called next. */
  begin(place: number, state: number): void
  spread(state: number): void
  /** The place from which the search came to a marked one, or -1 where it began. */
  cameFrom(place: number): number
  /**
   * Lands the agent on the free places beyond an edge, as `begin` does; false if there is none: those over a narrow
   * gap or straight down or, `inARun`, those that a run and a flight lead to.
   */
  jump(edge: OpenEdge, inARun: boolean): boolean
  /** Whether the agent gets to any place of a surface. */
  isReached(surface: Surface): boolean
  /** Whether it gets to a surface at a point. */
  isReachedAt(x: number, z: number, surface: Surface): boolean
  /** Of the solids at the body's heights over `feet` the nearest to a point, if nearer than `most`. */
  nearestSolid(x: number, z: number, feet: number, most?: number): { solid: Solid, distance: number } | null
  /** Whether the body can move straight from one point to another at a height of the feet. */
  clearLine(ax: number, az: number, bx: number, bz: number, feet: number): boolean
  /**
   * A point at most `half` off (x, z) in x and in z where the agent can stand on a surface. Certain as long as
   * it is in the same cell: only solids near that are looked at.
   */
  standNear(x: number, z: number, half: number, surface: Surface): { x: number, z: number } | null
  /** Whether the agent has room at a free place inside an outline that touches its cell. */
  hasRoomIn(place: number, outline: Outline): boolean
  /** The cells an outline touches. */
  cellsIn(outline: Outline): number[]
  /** The places in these cells that have been looked at. */
  placesIn(outline: Outline): number[]
  /** Every place of a surface in these cells where the agent can stand, looked for now if it has not been. */
  placesOn(surface: Surface, outline: Outline): number[]
  /** Solids that stood in the way of a reached place, with the height of the feet there. */
  readonly stops: ReadonlyMap<Solid, number>
  /** Solids that stood in the way anywhere. */
  readonly inTheWay: ReadonlySet<Solid>
}

export interface SpaceOptions {
  /** Side of a cell, cm; default: a round size that gives at most about 400 x 400 cells. */
  cell?: number
  /** Whole cells as large as is worth while: for a search nobody looks at. */
  coarse?: boolean
  /** Default: the agent's. */
  body?: Body
}

const agentBody = (rig: RigFacts): Body =>
  ({ reach: rig.reach - TOLERANCE / 2, low: rig.step + TOLERANCE, high: rig.headroom - TOLERANCE })

/** The raster for a scene: aligned to multiples of its cell, a little larger than the solids. */
function rasterFor(solids: readonly Solid[], options: SpaceOptions, reach: number) {
  const box = solids.length ? solids.map(s => s.bounds).reduce(unite) : { x0: 0, x1: 0, z0: 0, z1: 0 }
  const place = (cell: number) => {
    const x0 = Math.floor((box.x0 - reach) / cell - 1e-9), z0 = Math.floor((box.z0 - reach) / cell - 1e-9)
    const x1 = Math.ceil((box.x1 + reach) / cell + 1e-9), z1 = Math.ceil((box.z1 + reach) / cell + 1e-9)
    return { cell, x0: x0 * cell, z0: z0 * cell, columns: x1 - x0, rows: z1 - z0 }
  }
  if (options.cell !== undefined) return place(options.cell)
  if (options.coarse) {
    // The number of cells falls with the square of their side, that of the parts along the borders of
    // the solids grows with it: area / cell^2 + length cell / FINE^2 is least at the cube root below
    const area = (box.x1 - box.x0) * (box.z1 - box.z0)
    const length = solids.reduce((sum, { outline }) =>
      sum + (outline.kind === 'disc' ? 2 * Math.PI * outline.r : lengthRound(cornersOf(outline))), 0)
    const best = Math.max(Math.cbrt((2 * FINE * FINE * area) / Math.max(length, 1)), Math.sqrt(area / MOST_COARSE))
    return place(FINE * Math.max(2, Math.ceil(best / FINE)))
  }
  for (let tens = 0.1; ; tens *= 10) {
    for (const round of CELLS) {
      const cell = Number((round * tens).toPrecision(6))
      if (cell < SMALLEST_CELL) continue
      const raster = place(cell)
      if (raster.columns * raster.rows <= MOST_CELLS) return raster
    }
  }
}

/**
 * A list for every cell. Most cells have the same things as the one before them: these share one, as 160,000 of them
 * take long to make.
 */
class Lists<T> {
  private readonly lists: Array<readonly T[]> = [[]]
  /** The number of each cell's list. */
  private readonly which: Int32Array

  constructor(cells: number) {
    this.which = new Int32Array(cells)
  }

  of(cell: number): readonly T[] {
    return this.lists[this.which[cell]!]!
  }

  set(cell: number, list: readonly T[]): void {
    const before = this.which[cell - 1] ?? 0, same = this.lists[before]!
    const isSame = list.length === same.length && list.every((thing, i) => thing === same[i])
    this.which[cell] = isSame ? before : this.lists.push(list) - 1
  }
}

/** What is in the cells of a raster. */
interface Cells {
  /** The floors in each cell, but for those that are buried under a solid all over it. */
  floors: Lists<Surface>
  /** The solids near enough to a cell to be in the way over one of its floors. */
  near: Lists<Solid>
  /** Whether a cell is divided into parts: a floor ends in it, or a solid is near. */
  divided: Uint8Array
  /** Parts per side of a divided cell. */
  parts: number
  hindering: readonly Solid[]
  /** The solids that bury a floor somewhere. */
  inTheWay: Set<Solid>
  /** The cells an outline touches. */
  cellsIn(outline: Outline): number[]
}

function sortIntoCells(
  solids: readonly Solid[], surfaces: readonly Surface[], { reach, low, high }: Body,
  { x0, z0, cell: size, columns, rows }: ReturnType<typeof rasterFor>
): Cells {
  const cells = columns * rows

  /** Calls `visit` with the first and the last cell of each row that an outline touches, grown by `grow`. */
  function eachRow(outline: Outline, grow: number, visit: (first: number, last: number) => void): void {
    const corners = cornersOf(outline), bounds = boundsOf(outline)
    // A shape that ends exactly at the border of a cell is not in the next one
    const j0 = Math.max(0, Math.floor((bounds.z0 - grow - z0) / size + SAME))
    const j1 = Math.min(rows - 1, Math.floor((bounds.z1 + grow - z0) / size - SAME))
    for (let j = j0; j <= j1; j++) {
      const span = rowSpan(outline, corners, z0 + j * size - grow, z0 + (j + 1) * size + grow)
      if (!span) continue
      const i0 = Math.max(0, Math.floor((span[0] - grow - x0) / size + SAME))
      const i1 = Math.min(columns - 1, Math.floor((span[1] + grow - x0) / size - SAME))
      if (i0 <= i1) visit(j * columns + i0, j * columns + i1)
    }
  }

  /**
   * The first and the last cell in the row of another that a convex outline covers wholly; the last is less if there is
   * none.
   */
  function wholeCells(outline: Outline, corners: readonly Vec2[], cell: number): readonly [number, number] {
    const j = Math.floor(cell / columns), row = j * columns
    // Those whose upper and lower side both lie in it
    const a = rowSpan(outline, corners, z0 + j * size + SAME, z0 + j * size + SAME)
    const b = rowSpan(outline, corners, z0 + (j + 1) * size - SAME, z0 + (j + 1) * size - SAME)
    if (!a || !b) return [1, 0]
    return [
      row + Math.ceil((Math.max(a[0], b[0]) - x0) / size - SAME),
      row + Math.floor((Math.min(a[1], b[1]) - x0) / size + SAME) - 1,
    ]
  }

  const floors = new Lists<Surface>(cells)
  /** Where floors end. */
  const ends: Array<{ cell: number, surface: Surface }> = []
  for (const surface of surfaces) {
    const { outline, round } = surface, corners = cornersOf(outline)
    eachRow(outline, 0, (first, last) => {
      const [w0, w1] = round ? [1, 0] : wholeCells(outline, corners, first)
      for (let c = first; c <= last; c++) {
        floors.set(c, [surface, ...floors.of(c)])
        if (c < w0 || c > w1) ends.push({ cell: c, surface })
      }
    })
  }

  // Heights of the feet at which a solid is in the way: of some that a surface has, or of all
  const hinders = (solid: Solid, s: Surface) =>
    s.solid !== solid && s.height > solid.bottom - high && rimOf(s) < solid.top - low
  const bars = (solid: Solid, s: Surface) =>
    s.solid !== solid && rimOf(s) > solid.bottom - high && s.height < solid.top - low
  const hindering = solids.filter(solid => surfaces.some(s => hinders(solid, s)))
  // Under a solid that covers a whole cell there is no place on the floors it bars: they are no floors
  // of this cell. So the inside of a platform or of a stair is one open floor, not a filled one
  const inTheWay = new Set<Solid>()
  for (const solid of hindering) {
    if (!solid.upright) continue
    const { outline } = solid, corners = cornersOf(outline)
    eachRow(outline, 0, (first) => {
      const [w0, w1] = wholeCells(outline, corners, first)
      for (let c = w0; c <= w1; c++) {
        const left = floors.of(c).filter(s => !bars(solid, s))
        if (left.length === floors.of(c).length) continue
        floors.set(c, left)
        inTheWay.add(solid)
      }
    })
  }

  const divided = new Uint8Array(cells)
  for (const { cell, surface } of ends) if (floors.of(cell).includes(surface)) divided[cell] = 1
  const nearIn = (fine: number): Lists<Solid> => {
    const near = new Lists<Solid>(cells)
    for (const solid of hindering) {
      // Half a part more than the reach, for the way between two places, which may cut a third cell
      eachRow(solid.outline, reach + fine / 2, (first, last) => {
        for (let c = first; c <= last; c++) {
          if (!floors.of(c).some(s => hinders(solid, s))) continue
          near.set(c, [solid, ...near.of(c)])
          divided[c] = 1
        }
      })
    }
    return near
  }
  let parts = Math.max(1, Math.ceil(size / FINE - 1e-9)), near = nearIn(size / parts), inParts = 0
  for (let c = 0; c < cells; c++) inParts += divided[c]!
  const most = Math.max(1, Math.floor(Math.sqrt(MOST_PARTS / Math.max(1, inParts))))
  if (parts > most) {
    parts = most
    near = nearIn(size / parts)
  }
  return {
    floors, near, divided, parts, hindering, inTheWay,
    cellsIn(outline) {
      const list: number[] = []
      eachRow(outline, 0, (first, last) => { for (let c = first; c <= last; c++) list.push(c) })
      return list
    },
  }
}

/** A point where the agent can stand, with the height of its feet. */
interface Spot {
  x: number
  z: number
  height: number
  /** How much farther than the reach every solid is, cm; at most half a part, beyond which nobody looked. */
  room: number
}

export function createSpace(world: CompiledWorld, rig: RigFacts, options: SpaceOptions = {}): Space {
  const body = options.body ?? agentBody(rig)
  const { reach, low, high } = body
  const solids = solidsOf(world)
  const surfaces = solids.flatMap(s => s.surface ?? [])
  const raster = rasterFor(solids, options, reach), { x0, z0, cell: size, columns, rows } = raster
  const { floors, near, divided, parts, hindering, inTheWay, cellsIn } = sortIntoCells(solids, surfaces, body, raster)
  const cells = columns * rows, perCell = parts * parts, fine = size / parts
  // The agent stands on the higher of two surfaces this much apart, and climbs from one to the other
  const step = rig.step + TOLERANCE, down = rig.stepDown + TOLERANCE
  const falls = world.fall === 'gravity'
  // A gap in the floor the agent gets across at any speed: with gravity its body rests on both rims;
  // without, a sub-step must land beyond it (ADR-0001 R3, R4)
  const crossable = falls ? 2 * reach : SUB_STEP

  // ---- places: one per surface in a whole cell or in a part of a divided one, made when asked for

  /** First node of a divided cell, or -1: nodes below `cells` are whole cells. */
  const partsFrom = new Int32Array(cells).fill(-1)
  const dividedCells: number[] = []
  /** The most places there can be. */
  let most = 0
  for (let c = 0; c < cells; c++) {
    most += floors.of(c).length * (divided[c] ? perCell : 1)
    if (!divided[c]) continue
    partsFrom[c] = cells + dividedCells.length * perCell
    dividedCells.push(c)
  }
  /** The place made last at a node, and the one made there before a place; -1 for none. */
  const placeHead = new Int32Array(cells + dividedCells.length * perCell).fill(-1)
  const placeNext = new Int32Array(most), placeNode = new Int32Array(most), placeSurface = new Int32Array(most)
  const placeX = new Float64Array(most), placeZ = new Float64Array(most), placeHeight = new Float64Array(most)
  const placeRoom = new Float64Array(most), placeState = new Uint8Array(most), placeFrom = new Int32Array(most)
  let count = 0

  const cellOf = (place: number) => {
    const node = placeNode[place]!
    return node < cells ? node : dividedCells[Math.floor((node - cells) / perCell)]!
  }
  const surfaceOf = (place: number) => surfaces[placeSurface[place]!]!
  /** The first and the last node of a cell. */
  const nodesOf = (cell: number): [number, number] =>
    partsFrom[cell]! < 0 ? [cell, cell] : [partsFrom[cell]!, partsFrom[cell]! + perCell - 1]

  const stops = new Map<Solid, number>()
  /** Whether what is in the way is noted there. */
  let marking = false
  const nearby: Nearest = { distance: 0, nx: 0, nz: 0 }

  /**
   * The point nearest to (cx, cz), within `half` of it in x and z, where the axis can be over a
   * surface: in all the outlines of `inside`, its own for one, not under a higher surface within a step, off every
   * solid by the reach. Each rule that is broken moves the point by just enough; where they contradict each
   * other, as in a gap that is too narrow, the point never settles.
   */
  function settle(
    cell: number, cx: number, cz: number, half: number, surface: Surface, inside: readonly Outline[]
  ): Spot | null {
    let x = cx, z = cz
    for (let round = 0; round < 24; round++) {
      let moved = false, room = fine / 2
      for (const outline of inside) {
        const { distance, nx, nz } = nearest(outline, x, z, nearby)
        if (distance <= -INSET / 2) continue
        x -= nx * (distance + INSET)
        z -= nz * (distance + INSET)
        moved = true
      }
      const height = heightAt(surface, x, z)
      for (const other of floors.of(cell)) {
        if (other === surface || !covers(other, surface, height, x, z)) continue
        const { distance, nx, nz } = nearest(other.outline, x, z, nearby)
        if (distance >= INSET / 2) continue
        x += nx * (INSET - distance)
        z += nz * (INSET - distance)
        moved = true
      }
      for (const solid of near.of(cell)) {
        const outline = outlineBetween(solid, height + low, height + high)
        if (!outline) continue
        const { distance, nx, nz } = nearest(outline, x, z, nearby)
        if (distance >= reach) {
          room = Math.min(room, distance - reach)
          continue
        }
        x += nx * (reach - distance + TOLERANCE / 10)
        z += nz * (reach - distance + TOLERANCE / 10)
        moved = true
        if (marking) stops.set(solid, Math.max(height, stops.get(solid) ?? -Infinity))
        inTheWay.add(solid)
      }
      const dx = Math.abs(x - cx), dz = Math.abs(z - cz)
      if (dx > 3 * half + reach || dz > 3 * half + reach) return null
      if (!moved) return dx <= half + TOLERANCE && dz <= half + TOLERANCE ? { x, z, height, room } : null
    }
    return null
  }

  /** Whether the agent stands on `other` rather than on `surface`, whose height there is h. */
  function covers(other: Surface, surface: Surface, h: number, x: number, z: number): boolean {
    const rise = heightAt(other, x, z) - h
    return rise > SAME ? rise <= step : rise >= -SAME && other.index < surface.index
  }

  /** The place of a surface at a node of a cell; made, and its point looked for, when it is first asked for. */
  function placeOf(node: number, surface: Surface, cell: number): number {
    for (let p = placeHead[node]!; p >= 0; p = placeNext[p]!) if (placeSurface[p] === surface.index) return p
    // The middle of the cell
    const x = x0 + ((cell % columns) + 0.5) * size, z = z0 + (Math.floor(cell / columns) + 0.5) * size
    let spot: Spot | null
    if (node < cells) {
      // Every surface here covers the whole cell and no solid is near: only a higher floor can matter
      const { height } = surface
      spot = { x, z, height, room: fine / 2 }
      for (const other of floors.of(cell)) if (other !== surface && covers(other, surface, height, x, z)) spot = null
    } else {
      const part = (node - cells) % perCell
      const px = x + (((part % parts) + 0.5) * fine - size / 2)
      const pz = z + ((Math.floor(part / parts) + 0.5) * fine - size / 2)
      spot = settle(cell, px, pz, fine / 2, surface, [surface.outline])
    }
    const place = count++
    placeNode[place] = node
    placeNext[place] = placeHead[node]!
    placeHead[node] = place
    placeSurface[place] = surface.index
    placeState[place] = spot ? FREE : BLOCKED
    if (spot) {
      placeX[place] = spot.x
      placeZ[place] = spot.z
      placeHeight[place] = spot.height
      placeRoom[place] = spot.room
    }
    return place
  }

  function squareOf(place: number): { i: number, j: number, n: number } {
    const node = placeNode[place]!, cell = cellOf(place), part = node < cells ? 0 : (node - cells) % perCell
    return {
      i: (cell % columns) * parts + (part % parts), j: Math.floor(cell / columns) * parts + Math.floor(part / parts),
      n: node < cells ? parts : 1,
    }
  }

  // ---- from place to place

  /** What is in the way of the body, its feet at a height, in one or the other of two cells. */
  function barriers(h: number, cellA: number, cellB: number): Outline[] {
    const found: Outline[] = []
    for (const solids of cellA === cellB ? [near.of(cellA)] : [near.of(cellA), near.of(cellB)]) {
      for (const solid of solids) {
        const outline = outlineBetween(solid, h + low, h + high)
        if (outline) found.push(outline)
      }
    }
    return found
  }

  /** Whether the body can go from one point to another nearby, straight or round the corner of a solid. */
  function way(ax: number, az: number, bx: number, bz: number, around: readonly Outline[], detours = 5): boolean {
    if (!around.some(outline => comesNear(outline, reach - 2 * TOLERANCE, ax, az, bx, bz))) return true
    if (detours === 0) return false
    // By the free point nearest to the middle, then each half in the same way
    const cx = (ax + bx) / 2, cz = (az + bz) / 2, length = Math.hypot(bx - ax, bz - az)
    let mx = cx, mz = cz
    for (let round = 0; ; round++) {
      let moved = false
      for (const outline of around) {
        const { distance, nx, nz } = nearest(outline, mx, mz, nearby)
        if (distance >= reach) continue
        mx += nx * (reach - distance + TOLERANCE / 10)
        mz += nz * (reach - distance + TOLERANCE / 10)
        moved = true
      }
      if (!moved) break
      if (round === 8 || Math.hypot(mx - cx, mz - cz) > length) return false
    }
    return way(ax, az, mx, mz, around, detours - 1) && way(mx, mz, bx, bz, around, detours - 1)
  }

  /** The point of a whole cell nearest to another one. */
  function nearestIn(cell: number, x: number, z: number): [number, number] {
    const left = x0 + (cell % columns) * size, above = z0 + Math.floor(cell / columns) * size
    return [Math.max(left, Math.min(left + size, x)), Math.max(above, Math.min(above + size, z))]
  }

  /** Whether the agent can walk from one place to a neighbouring one, whose floors are within a step. */
  function linked(from: number, to: number): boolean {
    const isWholeA = placeNode[from]! < cells, isWholeB = placeNode[to]! < cells
    if (isWholeA && isWholeB) return true
    const cellA = cellOf(from), cellB = cellOf(to)
    let ax = placeX[from]!, az = placeZ[from]!, bx = placeX[to]!, bz = placeZ[to]!
    // A whole cell is free all over: go from its point nearest to the other place
    if (isWholeA) [ax, az] = nearestIn(cellA, bx, bz)
    else if (isWholeB) [bx, bz] = nearestIn(cellB, ax, az)
    const ha = placeHeight[from]!, hb = placeHeight[to]!
    const length = Math.sqrt((bx - ax) ** 2 + (bz - az) ** 2)
    if (placeSurface[from] !== placeSurface[to] && length > SAME) {
      const dx = (bx - ax) / length, dz = (bz - az) / length
      const leave = clipLine(surfaceOf(from).outline, ax, az, dx, dz)?.[1] ?? 0
      const arrive = clipLine(surfaceOf(to).outline, ax, az, dx, dz)?.[0] ?? length
      if (arrive - leave > crossable) return false
      if (Math.abs(hb - ha) > TOLERANCE) {
        // The feet change height at the edge of the higher floor: before it the body is at one height,
        // after it at the other, with other solids in its way
        const t = Math.max(0, Math.min(length, hb > ha ? arrive : leave)), ex = ax + t * dx, ez = az + t * dz
        return way(ax, az, ex, ez, barriers(ha, cellA, cellB)) && way(ex, ez, bx, bz, barriers(hb, cellA, cellB))
      }
    }
    // Every point between them is within the room of one or the other
    return placeRoom[from]! + placeRoom[to]! >= length || way(ax, az, bx, bz, barriers(ha, cellA, cellB))
  }

  // The places begun with, in order. From those before `beside` the search has gone on over the sides,
  // from those before `across` over the corners
  const queue: number[] = []
  let beside = 0, across = 0
  const reached = new Uint8Array(surfaces.length)

  function begin(place: number, state: number, from = -1): void {
    placeState[place] = state
    placeFrom[place] = from
    if (state === REACHED) reached[placeSurface[place]!] = 1
    queue.push(place)
  }

  /** The column, or the row, of the cell that a part of the raster is in. */
  const along = Int32Array.from({ length: Math.max(columns, rows) * parts }, (_, i) => Math.floor(i / parts))
  const isStep = (rise: number) => rise <= step && rise >= -down

  /** Goes on from a place to the places at a node that can be walked to. */
  function tryNode(from: number, node: number, cell: number, state: number): void {
    const h = placeHeight[from]!
    for (const surface of floors.of(cell)) {
      if (!surface.round && !isStep(surface.height - h)) continue
      const to = placeOf(node, surface, cell)
      if (placeState[to] === FREE && isStep(placeHeight[to]! - h) && linked(from, to)) begin(to, state, from)
    }
  }

  /** The same with the part (i, j) of the raster, or with the cell it is in if that is not divided; whether it is. */
  function tryPart(from: number, i: number, j: number, state: number): boolean {
    if (i < 0 || i >= columns * parts || j < 0 || j >= rows * parts) return false
    const ci = along[i]!, cj = along[j]!, cell = cj * columns + ci, first = partsFrom[cell]!
    tryNode(from, first < 0 ? cell : first + (j - cj * parts) * parts + i - ci * parts, cell, state)
    return first >= 0
  }

  function spread(state: number): void {
    marking = state === REACHED
    // Most places are reached over a side sooner or later; only what is left is tried over the
    // corners, where the way is longer and has to be looked at more closely
    while (across < queue.length) {
      const isBeside = beside < queue.length, from = queue[isBeside ? beside++ : across++]!
      const isWhole = placeNode[from]! < cells
      if (!isBeside && isWhole) continue
      const { i, j, n } = squareOf(from)
      if (isBeside) {
        if (!isWhole) tryNode(from, placeNode[from]!, cellOf(from), state) // another floor in the same part
        for (const [di, dj] of SIDES) {
          // All parts that share this side; a cell that is not divided is one place, however long the side
          for (let q = 0; q < n; q++) {
            const pi = di < 0 ? i - 1 : di > 0 ? i + n : i + q, pj = dj < 0 ? j - 1 : dj > 0 ? j + n : j + q
            if (!tryPart(from, pi, pj, state)) break
          }
        }
      } else {
        for (const [di, dj] of CORNERS) tryPart(from, i + di, j + dj, state)
      }
    }
    marking = false
    queue.length = 0
    beside = 0
    across = 0
  }

  // ---- questions about points

  /** The cell of a point, if a surface is in it; else -1. */
  function cellAt(x: number, z: number, surface: Surface): number {
    const i = Math.floor((x - x0) / size), j = Math.floor((z - z0) / size)
    const cell = i >= 0 && i < columns && j >= 0 && j < rows ? j * columns + i : -1
    return cell >= 0 && floors.of(cell).includes(surface) ? cell : -1
  }

  function placeAt(x: number, z: number, surface: Surface): number {
    const cell = cellAt(x, z, surface), first = partsFrom[cell] ?? -1
    if (first < 0) return cell < 0 ? -1 : placeOf(cell, surface, cell)
    // On the border of a cell the part may come out just beside it
    const partOf = (within: number) => Math.max(0, Math.min(parts - 1, Math.floor(within / fine)))
    const pi = partOf(x - x0 - (cell % columns) * size), pj = partOf(z - z0 - Math.floor(cell / columns) * size)
    return placeOf(first + pj * parts + pi, surface, cell)
  }

  function groundAt(x: number, z: number, lo: number, hi: number): Surface | null {
    let best: Surface | null = null, top = -Infinity
    for (const surface of surfaces) {
      const { bounds, outline } = surface
      if (x < bounds.x0 - SAME || x > bounds.x1 + SAME || z < bounds.z0 - SAME || z > bounds.z1 + SAME
        || nearest(outline, x, z, nearby).distance > SAME) continue
      const h = heightAt(surface, x, z)
      if (h < lo || h > hi || h < top || (h === top && best && best.index < surface.index)) continue
      best = surface
      top = h
    }
    return best
  }

  function land(x: number, z: number, feet: number): number {
    const surface = groundAt(x, z, feet - down, feet + rig.stepDown + TOLERANCE)
      ?? (falls ? groundAt(x, z, -Infinity, feet) : null)
    if (!surface) return -1
    // Put into a solid, the agent cannot move at all; put within the skin of one, it comes free
    const touching = nearestSolid(x, z, heightAt(surface, x, z), rig.radius - TOLERANCE)
    if (touching) return -1
    for (const [di, dj] of [[0, 0], ...SIDES, ...CORNERS] as const) {
      const place = placeAt(x + di * fine, z + dj * fine, surface)
      if (place >= 0 && placeState[place] !== BLOCKED) return place
    }
    return -1
  }

  function clearLine(ax: number, az: number, bx: number, bz: number, feet: number): boolean {
    for (const solid of solids) {
      const { bounds } = solid
      if (Math.min(ax, bx) > bounds.x1 + reach || Math.max(ax, bx) < bounds.x0 - reach
        || Math.min(az, bz) > bounds.z1 + reach || Math.max(az, bz) < bounds.z0 - reach) continue
      const outline = outlineBetween(solid, feet + low, feet + high)
      if (outline && comesNear(outline, reach - 2 * TOLERANCE, ax, az, bx, bz)) return false
    }
    return true
  }

  function nearestSolid(x: number, z: number, feet: number, most = Infinity) {
    let best: { solid: Solid, distance: number } | null = null
    for (const solid of solids) {
      const { bounds } = solid, limit = Math.min(most, best ? best.distance : Infinity)
      if (x < bounds.x0 - limit || x > bounds.x1 + limit || z < bounds.z0 - limit || z > bounds.z1 + limit) continue
      const outline = outlineBetween(solid, feet + low, feet + high)
      if (!outline) continue
      const { distance } = nearest(outline, x, z, nearby)
      if (distance < limit) best = { solid, distance }
    }
    return best
  }

  // ---- falls and jumps (ADR-0001 R4)

  const g = Math.abs(world.gravity), stride = rig.thinnestZone
  const floorOfAll = surfaces.reduce((least, s) => Math.min(least, rimOf(s)), Infinity)

  /**
   * How far the feet are below the edge when an agent at full speed has flown `distance`: at the rig's
   * sample rate the feet keep their height during a sample and drop at its end, and at a higher rate
   * they follow the parabola. The lesser of the two, so that a place counts as out of reach only if it
   * is at any rate.
   */
  const dropAfter = (distance: number): number => {
    const sample = Math.max(1, Math.ceil(distance / stride - 1e-9)), seconds = distance / rig.maxSpeed
    return Math.min((g * rig.samplePeriodS ** 2 * sample * (sample - 1)) / 2, (g * seconds * seconds) / 2)
  }

  function jump({ from: [ax, az], to: [bx, bz], out: [ox, oz], height }: OpenEdge, inARun: boolean): boolean {
    // Straight down, just clear of the edge; without falls, over a gap a sub-step passes. In a run, as far as the
    // lowest floor allows
    let range = falls ? 2 * reach + size : crossable
    if (falls && inARun) while (range < 1e4 && height - dropAfter(range) + step >= floorOfAll) range++
    const length = Math.hypot(bx - ax, bz - az)
    const ex = length > 0 ? (bx - ax) / length : 0, ez = length > 0 ? (bz - az) / length : 0

    /** Whether an agent that leaves the edge at the point nearest to a place comes down on that. */
    function landsOn(place: number, cell: number): boolean {
      let x = placeX[place]!, z = placeZ[place]!
      const t = Math.max(0, Math.min(length, (x - ax) * ex + (z - az) * ez)), px = ax + t * ex, pz = az + t * ez
      const isWhole = placeNode[place]! < cells
      if (isWhole) [x, z] = nearestIn(cell, px, pz)
      const dx = x - px, dz = z - pz, distance = Math.hypot(dx, dz)
      // It need not get to the middle of a part, only into it
      const least = isWhole ? distance : Math.max(0, distance - fine / 2)
      const isTooHigh = placeHeight[place]! > height - dropAfter(least) + step
      if (dx * ox + dz * oz <= 0 || least > range || isTooHigh) return false
      // The flight in short pieces, each at the height the feet have where it begins
      const pieces = Math.max(1, Math.ceil(distance / Math.min(stride, 2)))
      for (let i = 0; i < pieces; i++) {
        const a = i / pieces, b = (i + 1) / pieces, feet = height - dropAfter(a * distance)
        if (!clearLine(px + a * dx, pz + a * dz, px + b * dx, pz + b * dz, feet)) return false
      }
      return true
    }

    let landed = false
    marking = true
    const far = range + fine
    const nearEdge: Outline = {
      kind: 'rect', x: (ax + bx) / 2, z: (az + bz) / 2, ux: 1, uz: 0,
      hu: Math.abs(bx - ax) / 2 + far, hv: Math.abs(bz - az) / 2 + far,
    }
    for (const cell of cellsIn(nearEdge)) {
      const [first, last] = nodesOf(cell)
      for (const surface of floors.of(cell)) {
        if (surface.height > height + step || (!falls && surface.height < height - down)) continue
        for (let node = first; node <= last; node++) {
          const place = placeOf(node, surface, cell)
          if (placeState[place] !== FREE || !landsOn(place, cell)) continue
          begin(place, REACHED)
          landed = true
        }
      }
    }
    marking = false
    return landed
  }

  return {
    world, rig, body, solids, hindering, surfaces, x0, z0, cell: size, columns, rows, parts,
    exact: fine <= FINE + 1e-9,
    count: () => count,
    placesOf(state) {
      const places: number[] = []
      for (let place = 0; place < count; place++) if (placeState[place] === state) places.push(place)
      return places
    },
    stateOf: place => placeState[place] ?? 0,
    heightOf: place => placeHeight[place]!,
    surfaceOf,
    pointOf: place => ({ x: placeX[place]!, z: placeZ[place]! }),
    cellOf, squareOf, placeAt, groundAt, land, begin, spread, jump, nearestSolid, clearLine,
    cameFrom: place => placeFrom[place]!,
    isReached: surface => reached[surface.index] === 1,
    isReachedAt: (x, z, surface) => placeState[placeAt(x, z, surface)] === REACHED,
    standNear(x, z, half, surface) {
      const cell = cellAt(x, z, surface)
      return cell < 0 ? null : settle(cell, x, z, half, surface, [surface.outline])
    },
    hasRoomIn(place, outline) {
      if (placeNode[place]! < cells) return true
      const { i, j } = squareOf(place), x = x0 + (i + 0.5) * fine, z = z0 + (j + 0.5) * fine
      const surface = surfaceOf(place)
      return settle(cellOf(place), x, z, fine / 2, surface, [surface.outline, outline]) !== null
    },
    cellsIn,
    placesIn(outline) {
      const places: number[] = []
      for (const cell of cellsIn(outline)) {
        const [first, last] = nodesOf(cell)
        for (let node = first; node <= last; node++) {
          for (let place = placeHead[node]!; place >= 0; place = placeNext[place]!) places.push(place)
        }
      }
      return places
    },
    placesOn(surface, outline) {
      const places: number[] = []
      for (const cell of cellsIn(outline)) {
        if (!floors.of(cell).includes(surface)) continue
        const [first, last] = nodesOf(cell)
        for (let node = first; node <= last; node++) {
          const place = placeOf(node, surface, cell)
          if (placeState[place] !== BLOCKED) places.push(place)
        }
      }
      return places
    },
    stops, inTheWay,
  }
}

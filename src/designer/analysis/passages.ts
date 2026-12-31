// Passages that are too narrow or too low for the agent (TM416). A gap of 1.03 cm looks like a
// doorway and is a wall. Not every such gap matters: two pillars close to each other bar nothing.
// So the question is asked of the search: what could a smaller body get to that the agent cannot? The
// same space is searched again with a body half as wide and 1 cm high, starting from everywhere the
// agent gets to. Where that body comes out on a floor, or in a zone, that the agent misses, it has
// been through a passage; the tightest spot on its way is what is reported. Most mazes have no spot
// that tight anywhere, which is quickly told, and are not searched again.
import { boundsMeet, distanceTo, gapBetween, nearest } from './outline.ts'
import type { Nearest, Outline } from './outline.ts'
import { outlineBetween, rimOf } from './solids.ts'
import type { Solid } from './solids.ts'
import { APART, BLOCKED, createSpace, FREE, REACHED } from './space.ts'
import type { Space } from './space.ts'
import { markApart } from './walkable.ts'
import { fits } from './zoneAccess.ts'
import type { ZoneShape } from './zoneAccess.ts'

export interface Passage {
  /** 'narrow': between two solids; 'low': under one. */
  kind: 'narrow' | 'low'
  /** Its width or height, cm. */
  size: number
  solids: Solid[]
}

/** Half the agent's width, and low enough for anything one would call a passage rather than a crack. */
const SMALL = { reach: 0.25, high: 1 }

/** Whether the smaller body fits through a gap and the agent does not; a gap of 0 is a corner. */
const isNarrow = (gap: number, { rig }: Space) => gap >= 2 * SMALL.reach - 0.01 && gap < rig.narrowest

/**
 * Whether there is a spot anywhere that could be reported below: two solids that close together, or
 * one that hangs at the height of the agent's body over a floor.
 */
function hasTightSpot(space: Space): boolean {
  const { hindering, surfaces, rig } = space
  const hangsLow = ({ bottom, bounds }: Solid) => surfaces.some(floor => bottom < floor.height + rig.headroom
    && bottom >= rimOf(floor) + SMALL.high - 0.01 && boundsMeet(floor.bounds, bounds, rig.reach))
  const isBeside = (a: Solid, b: Solid) => a.index < b.index && boundsMeet(a.bounds, b.bounds, rig.narrowest)
    // What leans has another outline at every height
    && (!a.upright || !b.upright || isNarrow(gapBetween(a.outline, b.outline), space))
  return hindering.some(a => hangsLow(a) || hindering.some(b => isBeside(a, b)))
}

/**
 * The passages through which a smaller body gets to floors, or into the zones given, that the agent
 * misses; the tightest first.
 */
export function tightPassages(space: Space, missed: readonly ZoneShape[]): Passage[] {
  if (!hasTightSpot(space)) return []
  markApart(space)
  if (!space.placesOf(APART).length && !missed.length) return []

  const small = createSpace(space.world, space.rig, { cell: space.cell, body: { ...space.body, ...SMALL } })
  // The same floors under the same numbers: both are read from one world
  const twin = (place: number, from: Space, to: Space): number => {
    const { x, z } = from.pointOf(place)
    return to.placeAt(x, z, to.surfaces[from.surfaceOf(place).index]!)
  }
  for (const p of space.placesOf(REACHED)) {
    const q = twin(p, space, small)
    if (small.stateOf(q) === FREE) small.begin(q, REACHED)
  }
  small.spread(REACHED)
  /** What a place of the small body is for the agent. */
  const forAgent = (place: number): number => space.stateOf(twin(place, small, space))

  const found = new Map<string, Passage>()
  /** Follows the small body's way back to where the agent can be, and keeps the tightest spot. */
  const report = (place: number) => {
    let tightest: Passage | null = null
    for (let p = place; p >= 0 && forAgent(p) !== REACHED; p = small.cameFrom(p)) {
      const { x, z } = small.pointOf(p), spot = squeezeAt(space, x, z, small.heightOf(p))
      if (spot && (!tightest || need(space, spot) > need(space, tightest))) tightest = spot
    }
    if (!tightest) return
    const key = `${tightest.kind} ${tightest.solids.map(s => s.index).sort((a, b) => a - b).join()}`
    const known = found.get(key)
    if (!known || tightest.size < known.size) found.set(key, tightest)
  }

  // Where the small body steps onto a floor the agent misses: the end of a passage
  for (const p of small.placesOf(REACHED)) {
    const from = small.cameFrom(p)
    if (from >= 0 && forAgent(p) === APART && forAgent(from) !== APART) report(p)
  }
  // Or a zone inside the passage itself, such as the end of a tunnel
  for (const zone of missed) {
    const entered = small.placesIn(zone.outline).find((p) => {
      if (small.stateOf(p) !== REACHED || !fits(small, zone, small.heightOf(p))) return false
      const { x, z } = small.pointOf(p)
      return distanceTo(zone.outline, x, z) <= 0 && forAgent(p) <= BLOCKED
    })
    if (entered !== undefined) report(entered)
  }
  return [...found.values()].sort((a, b) => need(space, b) - need(space, a))
}

/** How many times as large as the passage the agent is. */
const need = (space: Space, { kind, size }: Passage): number =>
  (kind === 'low' ? space.rig.headroom : space.rig.narrowest) / Math.max(size, 1e-6)

const near: Nearest = { distance: 0, nx: 0, nz: 0 }

/** What squeezes the agent at a point: a solid over its head, or two on opposite sides. */
function squeezeAt(space: Space, x: number, z: number, feet: number): Passage | null {
  const { rig, body, solids } = space
  const sides: Array<{ solid: Solid, outline: Outline, distance: number, nx: number, nz: number }> = []
  let low: Passage | null = null
  for (const solid of solids) {
    const { bounds } = solid, limit = rig.narrowest
    if (x < bounds.x0 - limit || x > bounds.x1 + limit || z < bounds.z0 - limit || z > bounds.z1 + limit) continue
    const outline = outlineBetween(solid, feet + body.low, feet + body.high)
    if (!outline) continue
    nearest(outline, x, z, near)
    if (solid.bottom >= feet + SMALL.high - 1e-3) {
      const size = solid.bottom - feet
      if (near.distance < rig.reach && (!low || size < low.size)) low = { kind: 'low', size, solids: [solid] }
    } else if (near.distance < rig.narrowest) {
      sides.push({ solid, outline, distance: near.distance, nx: near.nx, nz: near.nz })
    }
  }
  let narrow: Passage | null = null
  for (let i = 0; i < sides.length; i++) {
    for (let j = i + 1; j < sides.length; j++) {
      const s = sides[i]!, t = sides[j]!
      if (s.nx * t.nx + s.nz * t.nz > -0.3 || s.distance + t.distance >= rig.narrowest) continue
      const size = gapBetween(s.outline, t.outline)
      if (!isNarrow(size, space) || (narrow && size >= narrow.size)) continue
      narrow = { kind: 'narrow', size, solids: [s.solid, t.solid] }
    }
  }
  return low && (!narrow || need(space, low) >= need(space, narrow)) ? low : narrow
}

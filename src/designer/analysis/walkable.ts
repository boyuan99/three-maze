// The walkable map: which places of a scene the agent can get to from its start, at what height its
// feet are there, and where it can fall off (docs/scene-designer.md; ADR-0001 R3-R5). The designer
// lays it over the top view, so that an author sees that an arm is closed or a doorway too narrow
// before an animal finds out. The rules and what they simplify are in ./space.ts and ./edges.ts; the
// map is checked against the real mover walked through scenes (test/frontend/designer/analysis).
//
// Of a scene with several floors above one another, a cell shows the highest one the agent gets to.
import type { CompiledExperiment, CompiledWorld, Vec3 } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import { openEdges } from './edges.ts'
import type { OpenEdge } from './edges.ts'
import type { RigFacts } from './rig.ts'
import { APART, createSpace, FREE, REACHED } from './space.ts'
import type { Space, SpaceOptions } from './space.ts'
import { fallsInto, walksInto, zoneShape } from './zoneAccess.ts'

/** What a cell of the map is; `states` holds the index in this list, and the constants below have it. */
export const CELL_STATES = [
  /** No floor there. */
  'void',
  /** Solids leave the agent no room there. */
  'blocked',
  /** A floor the agent could stand on but cannot get to. */
  'unreachable',
  /** Reachable, and the floor ends here with nothing beside it (WalkableMap.edges). */
  'edge',
  'reachable',
] as const
const [VOID, WALLED, UNREACHABLE, EDGE, OPEN] = [0, 1, 2, 3, 4] as const

export interface WalkableMap {
  /** Cell (i, j) covers x0 + i cell <= x < x0 + (i + 1) cell, and z likewise with j; lengths in cm. */
  x0: number
  z0: number
  cell: number
  columns: number
  rows: number
  /** Per cell, row j after row j - 1 (index j columns + i): its state, an index in CELL_STATES. */
  states: Uint8Array
  /** Per cell: the height of the agent's feet, NaN where it cannot stand. */
  feet: Float32Array
  stateAt(x: number, z: number): { state: (typeof CELL_STATES)[number], feet: number | null }
  /** The open edges the agent gets to, longest first. */
  edges: OpenEdge[]
  /** The zones the agent can be in, by id. */
  zones: Id[]
}

export interface WalkableOptions extends Pick<SpaceOptions, 'cell'> {
  /** Where the agent may start; default: the spawn `start`. */
  from?: Id[]
}

/** The search of a world from its spawns: the space with its reached places marked, and the edges found. */
export interface Exploration {
  space: Space
  edges: OpenEdge[]
}

/** Searches from spawns, and from the feet positions `at` if there are any. */
export function explore(
  world: CompiledWorld, rig: RigFacts, from: readonly Id[], options: SpaceOptions & { at?: readonly Vec3[] } = {},
): Exploration {
  const space = createSpace(world, rig, options)
  const starts = from.filter(id => Object.hasOwn(world.spawns, id)).map(id => world.spawns[id]!.position)
  for (const [x, y, z] of [...starts, ...options.at ?? []]) {
    const place = space.land(x, z, y)
    if (space.stateOf(place) === FREE) space.begin(place, REACHED)
  }
  space.spread(REACHED)
  // Over narrow gaps and straight down from every edge, level after level; then, by a run and a flight,
  // to what is left
  for (const inARun of world.fall === 'gravity' ? [false, true] : [false]) {
    while (openEdges(space, true).map(edge => space.jump(edge, inARun)).includes(true)) space.spread(REACHED)
  }
  return { space, edges: openEdges(space) }
}

const searches = new WeakMap<CompiledWorld, { rig: RigFacts, search: WeakRef<Exploration> }>()

/**
 * The search of a whole world, from all its spawns, on a raster nobody looks at: what the checks and the
 * plan go by. Both come after every edit, one soon after the other, and the search takes most of their
 * time, so they share it. Whoever has it may look at more places or mark floors as APART, but nobody
 * goes on from a spawn or from anywhere else: REACHED stays as it was found. It is large, so it goes when
 * the memory is needed.
 */
export function searchOf(world: CompiledWorld, rig: RigFacts): Exploration {
  const known = searches.get(world)
  const search = known?.rig === rig ? known.search.deref() : undefined
  if (search) return search
  const made = explore(world, rig, Object.keys(world.spawns), { coarse: true })
  searches.set(world, { rig, search: new WeakRef(made) })
  return made
}

/** The zones of a world the agent can be in, in the order of the world. */
export function zonesReached({ space, edges }: Exploration): Id[] {
  return Object.entries(space.world.zones).filter(([, zone]) => {
    const shape = zoneShape(zone)
    return walksInto(space, shape) || edges.some(edge => fallsInto(space, shape, edge))
  }).map(([id]) => id)
}

/** Marks the floors the agent cannot get to: everything it could walk on if it were put there. */
export function markApart(space: Space): void {
  // From the lowest floor up, so that the walls that stand on a floor are known as such before their
  // own tops, on which nobody means the agent to stand, would count as floors
  for (const surface of [...space.surfaces].sort((a, b) => a.height - b.height)) {
    if (space.inTheWay.has(surface.solid)) continue
    for (const place of space.placesOn(surface, surface.outline)) {
      if (space.stateOf(place) !== FREE) continue
      space.begin(place, APART)
      space.spread(APART)
    }
  }
}

export function walkableMap(
  ir: CompiledExperiment, rig: RigFacts, { from = ['start'], ...options }: WalkableOptions = {},
): WalkableMap {
  const search = explore(ir.world, rig, from, options), { space, edges } = search
  markApart(space)
  const { x0, z0, cell, columns, rows } = space
  const states = new Uint8Array(columns * rows)
  const feet = new Float32Array(columns * rows).fill(NaN)
  for (const solid of space.solids) for (const c of space.cellsIn(solid.outline)) states[c] = WALLED
  for (const [shown, state] of [[UNREACHABLE, APART], [OPEN, REACHED]] as const) {
    for (const place of space.placesOf(state)) {
      const c = space.cellOf(place), h = space.heightOf(place)
      if (states[c] === shown && feet[c]! >= h) continue
      states[c] = shown
      feet[c] = h
    }
  }
  const at = (x: number, z: number) => {
    const i = Math.floor((x - x0) / cell), j = Math.floor((z - z0) / cell)
    return i >= 0 && i < columns && j >= 0 && j < rows ? j * columns + i : -1
  }
  for (const edge of edges) {
    const [ax, az] = edge.from, dx = edge.to[0] - ax, dz = edge.to[1] - az
    const steps = Math.max(1, Math.ceil((2 * Math.hypot(dx, dz)) / cell))
    for (let s = 0; s <= steps; s++) {
      const c = at(ax + (s / steps) * dx - 1e-3 * edge.out[0], az + (s / steps) * dz - 1e-3 * edge.out[1])
      if (c >= 0 && states[c] === OPEN && Math.abs(feet[c]! - edge.height) < 1e-3) states[c] = EDGE
    }
  }
  return {
    x0, z0, cell, columns, rows, states, feet,
    stateAt(x, z) {
      const c = at(x, z), state = c < 0 ? VOID : states[c]!
      return { state: CELL_STATES[state]!, feet: state > WALLED ? feet[c]! : null }
    },
    edges, zones: zonesReached(search),
  }
}

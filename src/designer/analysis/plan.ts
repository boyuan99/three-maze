// The plan of a scene: what it looks like cut open at the height of the animal's eye and seen from
// above, as shapes in cm (docs/scene-designer.md). ./planSvg.ts draws it: as a small picture on the
// start screen, as the preview of a maze generator, and as a figure for a methods section.
//
// It is an architect's plan. What rises past the cut is solid: walls and pillars. What lies below it
// is seen from above: floors, platforms, steps, low blocks, in the order of their height. What hangs
// above it is only outlined. The cut runs at eye height over the floor the animal has there, so a wall
// that hides the way for the animal is a wall in the plan, and whatever it can walk on is a floor, also
// the path that winds up a hill high over the start. Shapes without a collider are cues; a cue panel,
// which has no thickness, is a line on the side it faces, if it rises over the floor. Of a floor only the
// part inside the walls is drawn (./region.ts), and its edge only where it is open.
//
// No text and no pixel here, and nothing decided about colour: only what a material does to the look
// of a floor is passed on, so that the blue ends of a track can be told from its middle.
import type {
  CompiledExperiment, CompiledMaterial, CompiledPrimitive, CompiledWorld, Vec2,
} from '../../compiler/ir.ts'
import type { Color, Id, LengthUnit } from '../../experiment/types.ts'
import { materialOf } from './faces.ts'
import {
  areaOf, boundsMeet, boundsOf, boundsOfPoints, clipLine, clipLineNear, clipPolygon, cornersOf, distanceTo, gapBetween,
  thicknessOf, unite,
} from './outline.ts'
import type { Bounds, Outline } from './outline.ts'
import { reachedRegion } from './region.ts'
import { DEFAULT_RIG } from './rig.ts'
import type { RigFacts } from './rig.ts'
import { axesOf, outlineBetween, solidOf } from './solids.ts'
import type { Solid } from './solids.ts'
import { REACHED } from './space.ts'
import type { Space } from './space.ts'
import { searchOf } from './walkable.ts'
import { fits, zoneShape } from './zoneAccess.ts'

export type PlanRole =
  /** Below the cut and level: walked on, or at least seen from above. */
  | 'floor'
  /** Below the cut and in the way: a low block. */
  | 'block'
  /** Cut: a wall or a pillar. */
  | 'wall'
  /** Hangs above the cut. */
  | 'above'
  /** Drawn, but passed through: scenery and cues without a collider. */
  | 'cue'

export interface PlanShape {
  id: Id
  role: PlanRole
  outline: Outline
  /**
   * What is drawn of a floor the agent gets to: rings of points [x, z] round its part inside the walls,
   * and the other way round the holes in it. Null: the whole outline.
   */
  parts: Vec2[][] | null
  /** Height of its top, cm. */
  top: number
  /** The colour of its material, if that sets it off from the main floor; null for the floors like that one. */
  tint: Color | null
}

/** A cue panel standing upright: a line, and the side from which it is seen. */
export interface PlanPanel {
  id: Id
  from: Vec2
  to: Vec2
  /** Unit vector [x, z] towards its viewer. */
  facing: Vec2
}

export interface PlanZone {
  id: Id
  outline: Outline
  /** Height of the floor it is over, cm; of several the highest. */
  floor: number
}

export interface PlanSpawn {
  id: Id
  position: Vec2
  /** Unit vector [x, z] of its heading. */
  forward: Vec2
}

/**
 * A length worth stating. It is measured between two points at right angles to `out`, the side of the
 * maze its line is drawn on; the points themselves may lie at different depths.
 */
export interface PlanDimension {
  from: Vec2
  to: Vec2
  /** Unit vector [x, z]. */
  out: Vec2
  /** cm */
  length: number
  /** The overall size stands outside the width of a corridor. */
  overall: boolean
}

export interface PlanDrawing {
  /** Around everything that is drawn, cm. */
  bounds: Bounds
  /**
   * In the order to draw them: floors and blocks from the lowest up, then walls, then what hangs above. A floor that lies
   * higher than a wall ends, as on a hill, comes after that wall.
   */
  shapes: PlanShape[]
  /** Height of the floor the animal starts on. */
  ground: number
  /** Where that floor, or another the agent gets to, ends with nothing beside it. */
  edges: Array<{ from: Vec2, to: Vec2 }>
  panels: PlanPanel[]
  /** The zones the agent can stand in, as they lie on the floor. */
  zones: PlanZone[]
  /** `start` first. */
  spawns: PlanSpawn[]
  dimensions: PlanDimension[]
  /** The unit to write lengths in: the file's. */
  unit: LengthUnit
  title: string | null
}

export interface PlanOptions {
  /** With the dimension lines; default true. */
  dimensions?: boolean
  rig?: RigFacts
}

/** A low block narrower than this, or higher than that, is an obstacle and no platform, cm. */
const PLATFORM_WIDTH = 4
const PLATFORM_HEIGHT = 2

export function planDrawing(ir: CompiledExperiment, options: PlanOptions = {}): PlanDrawing {
  const { world } = ir, rig = options.rig ?? DEFAULT_RIG
  const { space, edges } = searchOf(world, rig)
  const { solids, surfaces } = space, ground = groundOf(world, space), cut = ground + rig.eyeHeight
  const groundBeside = groundsOf(space, ground)
  const roles = solids.map((solid): PlanRole => {
    const { surface, top, outline } = solid, beside = groundBeside(solid)
    // What the agent walks on is a floor, however small or high up, as the steps of a stair are; not the top of a wall
    // on which it could come down if it fell
    const isWalked = surface && !surface.round && space.isReached(surface)
      && (thicknessOf(outline) >= rig.narrowest || top <= beside + rig.eyeHeight)
    return isWalked ? 'floor' : roleOf(solid, beside, rig)
  })
  const region = reachedRegion(space, solids.filter((_, i) => roles[i] === 'wall').map(solid => solid.outline))
  const main = mainFloor(world, solids, ground + rig.step)
  const tintOf = (primitive: CompiledPrimitive, role: PlanRole): Color | null => {
    const material = materialOf(world, primitive)
    return role !== 'floor' || !main || lookOf(material) === lookOf(main) ? null : material.color
  }

  const shapes = solids.map(({ id, outline, top, surface, primitive }, i): PlanShape => ({
    id, role: roles[i]!, outline, top, tint: tintOf(primitive, roles[i]!),
    parts: roles[i] === 'floor' && surface && space.isReached(surface)
      ? region.map(ring => clipPolygon(ring, cornersOf(outline))).filter(ring => ring.length > 2) : null,
  }))
  const panels: PlanPanel[] = []
  const maze = solids.length ? solids.map(solid => solid.bounds).reduce(unite) : null
  for (const primitive of world.primitives) {
    if (primitive.solid || materialOf(world, primitive).opacity === 0) continue
    const panel = panelOf(primitive), solid = sceneryOf(primitive)
    if (panel) {
      // One on the side of a floor, below its edge, is not seen from above
      const isBelow = solid !== null && solid.top <= groundBeside(solid) + 1e-3
      if (!isBelow && (!maze || belongs(boundsOfPoints([panel.from, panel.to]), maze))) panels.push(panel)
      continue
    }
    if (!solid || (maze && !belongs(solid.bounds, maze))) continue
    const like = roleOf(solid, groundBeside(solid), rig), role = like === 'wall' || like === 'block' ? 'cue' : like
    const { id, outline, top } = solid
    shapes.push({ id, role, outline, top, parts: null, tint: tintOf(primitive, role) })
  }
  const layer = ({ role, top }: PlanShape) =>
    (role === 'above' ? 2 : role === 'wall' || (role !== 'cue' && top > cut) ? 1 : 0)
  // Of a wall and a floor that end at one height the floor lies on the wall
  shapes.sort((a, b) => layer(a) - layer(b) || a.top - b.top || Number(a.role !== 'wall') - Number(b.role !== 'wall'))

  const zones = Object.entries(world.zones).flatMap(([id, zone]): PlanZone[] => {
    // A zone far below the floor, which waits for falls, is not part of the plan
    const shape = zoneShape(zone), { outline } = shape, box = boundsOf(outline)
    const under = surfaces.filter(s => boundsMeet(s.bounds, box) && fits(space, shape, s.height)).map(s => s.height)
    return under.length ? [{ id, outline, floor: Math.max(...under) }] : []
  })
  const spawns = Object.entries(world.spawns).map(([id, { position, yaw }]): PlanSpawn =>
    ({ id, position: [position[0], position[2]], forward: [-Math.sin(yaw), -Math.cos(yaw)] }))
    .sort((a, b) => Number(b.id === 'start') - Number(a.id === 'start'))

  const boxes = [
    ...shapes.flatMap(({ parts, outline }) => (parts ? parts.map(boundsOfPoints) : [boundsOf(outline)])),
    ...zones.map(({ outline }) => boundsOf(outline)), ...panels.map(({ from, to }) => boundsOfPoints([from, to])),
    ...spawns.map(({ position }) => boundsOfPoints([position])),
  ]
  return {
    bounds: boxes.length ? boxes.reduce(unite) : { x0: -10, x1: 10, z0: -10, z1: 10 },
    shapes, ground, edges: edges.map(({ from, to }) => ({ from, to })), panels, zones, spawns,
    dimensions: options.dimensions === false ? [] : dimensionsOf(world, space),
    unit: ir.sourceUnits, title: ir.title,
  }
}

/** Height of the floor the animal starts on; without a start on a floor, that of the largest floor. */
function groundOf(world: CompiledWorld, { surfaces }: Space): number {
  const level = surfaces.filter(s => !s.round)
  if (Object.hasOwn(world.spawns, 'start')) {
    const [x, y, z] = world.spawns.start!.position
    const under = level.filter(s => distanceTo(s.outline, x, z) <= 1e-6 && s.height <= y + 1).map(s => s.height)
    if (under.length) return Math.max(...under)
  }
  const area = (s: { outline: Outline }) => areaOf(cornersOf(s.outline))
  return level.length ? level.reduce((best, s) => (area(s) > area(best) ? s : best)).height : 0
}

/** A floor nearer to a thing than this, cm, is beside it. */
const BESIDE = 0.5

/**
 * The height from which the animal sees a thing: that of the highest floor it has beside it, as long as the thing rises
 * over it, or else of the one it starts on. So the rim of a path is low for who walks there, and the hill it runs on is
 * high for who walks below.
 */
function groundsOf({ surfaces, isReached }: Space, start: number): (solid: Solid) => number {
  const floors = surfaces.filter(s => !s.round && isReached(s)).sort((a, b) => b.height - a.height)
  return ({ outline, bounds, top }) => floors.find(({ height, ...floor }) => height < top - 1e-3
    && boundsMeet(floor.bounds, bounds, BESIDE) && gapBetween(floor.outline, outline) <= BESIDE)?.height ?? start
}

function roleOf({ bottom, top, surface, bounds }: Solid, ground: number, rig: RigFacts): PlanRole {
  const cut = ground + rig.eyeHeight
  if (bottom >= cut) return 'above'
  if (top > cut) return 'wall'
  if (top <= ground + rig.step + 1e-3) return 'floor'
  const width = Math.min(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0)
  const isPlatform = surface && !surface.round && top <= ground + PLATFORM_HEIGHT && width >= PLATFORM_WIDTH
  return isPlatform ? 'floor' : 'block'
}

/** A panel that stands upright, or nearly; null for any other shape. */
function panelOf({ id, shape, position: [x, , z], rotation }: CompiledPrimitive): PlanPanel | null {
  if (shape.kind !== 'plane') return null
  const [u, , n] = axesOf(rotation), dx = (shape.size[0] / 2) * u[0], dz = (shape.size[0] / 2) * u[2]
  const length = Math.hypot(n[0], n[2])
  if (length < 0.7) return null
  return { id, from: [x - dx, z - dz], to: [x + dx, z + dz], facing: [n[0] / length, n[2] / length] }
}

/** A shape without a collider as a solid, for its outline; a panel that lies flat is a very thin one. */
const sceneryOf = (primitive: CompiledPrimitive): Solid | null => solidOf(primitive.shape.kind === 'plane'
  ? { ...primitive, shape: { kind: 'box', size: [...primitive.shape.size, 1e-3] } } : primitive)

/** Whether scenery stands at the maze, and is not a sky round it or a landmark far away that would shrink it. */
export function belongs(scenery: Bounds, maze: Bounds): boolean {
  const { x0, x1, z0, z1 } = maze, reach = 0.12 * Math.max(x1 - x0, z1 - z0)
  return scenery.x0 >= x0 - reach && scenery.x1 <= x1 + reach
    && scenery.z0 >= z0 - reach && scenery.z1 <= z1 + reach
}

const lookOf = (m: CompiledMaterial) => `${m.color} ${m.texture ?? ''}`

/** The material most of the floor has. */
function mainFloor(world: CompiledWorld, solids: readonly Solid[], height: number): CompiledMaterial | null {
  const areas = new Map<string, { area: number, material: CompiledMaterial }>()
  for (const { surface, top, primitive, outline } of solids) {
    if (!surface || top > height) continue
    const material = materialOf(world, primitive), key = lookOf(material)
    const known = areas.get(key) ?? { area: 0, material }
    known.area += areaOf(cornersOf(outline))
    areas.set(key, known)
  }
  return [...areas.values()].sort((a, b) => b.area - a.area)[0]?.material ?? null
}

// ---- dimensions ----

/** Lengths nearer to each other than this, cm, are the same dimension. */
const SAME_LENGTH = 0.05
/** So often one looks, over the width of a corridor, whether it goes on. */
const STEPS = 12

/** A length between two points at right angles to `out`; none if there is nothing to measure. */
function dimension(from: Vec2, to: Vec2, out: Vec2, overall: boolean): PlanDimension[] {
  const length = Number(Math.abs((to[1] - from[1]) * out[0] - (to[0] - from[0]) * out[1]).toFixed(2))
  return length > 0 ? [{ from, to, out, length, overall }] : []
}

/** The overall size of the floor the animal has, and the width of the corridor it starts in. */
function dimensionsOf(world: CompiledWorld, space: Space): PlanDimension[] {
  const overall = sizeOf(space)
  return [...overall, ...widthAtStart(world, space, overall)]
}

/** How large the floor is that the animal gets to; if it gets nowhere, the lowest floor there is. */
function sizeOf(space: Space): PlanDimension[] {
  const places = space.placesOf(REACHED).map(p => ({ ...space.pointOf(p), h: space.heightOf(p) }))
  if (!places.length) {
    if (!space.surfaces.length) return []
    const lowest = Math.min(...space.surfaces.map(s => s.height))
    const { x0, x1, z0, z1 } = space.surfaces.filter(s => s.height <= lowest + space.rig.step)
      .map(s => s.bounds).reduce(unite)
    return [...dimension([x0, z1], [x1, z1], [0, 1], true), ...dimension([x0, z0], [x0, z1], [-1, 0], true)]
  }

  /**
   * How far the floor goes in a direction, and from where to where, at right angles to it, lie the
   * places that far out.
   */
  const end = (dx: number, dz: number) => {
    const depth = (p: { x: number, z: number }) => p.x * dx + p.z * dz
    const farthest = places.reduce((best, p) => (depth(p) > depth(best) ? p : best)), { x, z, h } = farthest
    const { way } = freeWay(space, x, z, h, dx, dz)
    const beside = places.filter(p => depth(p) > depth(farthest) - 1).map(p => (dx ? p.z : p.x))
    return { at: dx ? x + way * dx : z + way * dz, least: Math.min(...beside), most: Math.max(...beside) }
  }
  const west = end(-1, 0), east = end(1, 0), north = end(0, -1), south = end(0, 1)
  // Each on the side of the maze that is clearly nearer to the points it is measured between, as above
  // the arms of a T; otherwise at the bottom and on the left
  const middle = (e: typeof west) => (e.least + e.most) / 2
  const above = middle(west) + middle(east) < north.at + south.at - 0.2 * (south.at - north.at)
  const right = middle(north) + middle(south) > west.at + east.at + 0.2 * (east.at - west.at)
  const near = (e: typeof west, least: boolean) => (least ? e.least : e.most)
  return [
    ...dimension([west.at, near(west, above)], [east.at, near(east, above)], [0, above ? -1 : 1], true),
    ...dimension([near(north, !right), north.at], [near(south, !right), south.at], [right ? 1 : -1, 0], true),
  ]
}

/** The width of the corridor the animal starts in; none if it starts in the open, or if the size of the whole says it. */
function widthAtStart(world: CompiledWorld, space: Space, overall: readonly PlanDimension[]): PlanDimension[] {
  const start = Object.hasOwn(world.spawns, 'start') ? world.spawns.start! : null
  const place = start ? space.land(start.position[0], start.position[2], start.position[1]) : -1
  if (!start || space.stateOf(place) !== REACHED) return []
  // Across the corridor: at right angles to the heading, or along it if the animal starts sideways
  const { x, z } = space.pointOf(place), h = space.heightOf(place)
  const sin = Math.sin(start.yaw), cos = Math.cos(start.yaw)
  /** The free way through a point, there and back in a direction; `closed`: from wall to wall. */
  const wayThrough = (px: number, pz: number, [dx, dz]: Vec2) => {
    const a = freeWay(space, px, pz, h, -dx, -dz), b = freeWay(space, px, pz, h, dx, dz)
    const at = (way: number): Vec2 => [px + way * dx, pz + way * dz]
    return { from: at(-a.way), to: at(b.way), a: a.way, b: b.way, length: a.way + b.way, closed: a.wall && b.wall }
  }
  let across: Vec2 = [cos, -sin], along: Vec2 = [-sin, -cos]
  let short = wayThrough(x, z, across), long = wayThrough(x, z, along)
  if (short.length > long.length) {
    [across, along] = [along, across];
    [short, long] = [long, short]
  }
  const { from, to, length: width, closed } = short
  const isKnown = overall.some(({ length }) => Math.abs(length - width) < SAME_LENGTH)
  if (!closed || width > 0.6 * long.length || isKnown) return []
  /** For how many steps from the start the walls on both sides stay as far off as they are there. */
  const steps = (step: number) => {
    for (let n = 1; n <= STEPS; n++) {
      const next = wayThrough(x + n * step * along[0], z + n * step * along[1], across)
      if (!next.closed || Math.abs(next.a - short.a) > SAME_LENGTH || Math.abs(next.b - short.b) > SAME_LENGTH) return n - 1
    }
    return STEPS
  }
  // A corridor is about as long as it is wide at least; the way from a wall to a ball, or across the hub of a maze, is not
  if (steps(width / STEPS) + steps(-width / STEPS) < 0.8 * STEPS) return []
  // Beside the end that is nearer
  return dimension(from, to, (long.a <= long.b ? along.map(v => -v + 0) : along) as Vec2, false)
}

/** How far it is from a point, in a direction, to the face of a wall, or else to the end of the floor. */
function freeWay(
  space: Space, x: number, z: number, feet: number, dx: number, dz: number,
): { way: number, wall: boolean } {
  const { rig, body } = space
  let wall = Infinity
  for (const solid of space.solids) {
    const outline = outlineBetween(solid, feet + body.low, feet + body.high)
    const near = outline && clipLineNear(outline, rig.reach, x, z, dx, dz)
    if (!near || near[1] < 1e-3 || near[0] >= wall) continue
    // Where the axis stops, and on from there to the face itself if it stands across the way
    const face = clipLine(outline, x, z, dx, dz), stop = Math.max(0, near[0])
    const isAcross = face && face[0] >= stop - 1e-3 && face[0] <= stop + 2 * rig.reach
    wall = Math.min(wall, isAcross ? face[0] : stop + rig.reach)
  }
  // The floors at this height, one after the other
  let floor = 0
  for (let grown = true; grown;) {
    grown = false
    for (const surface of space.surfaces) {
      if (Math.abs(surface.height - feet) > rig.step) continue
      const over = clipLine(surface.outline, x, z, dx, dz)
      if (over && over[0] <= floor + 0.01 && over[1] > floor + 0.01) {
        floor = over[1]
        grown = true
      }
    }
  }
  return { way: Math.min(wall, floor), wall: wall <= floor }
}

// The map of a world of an experiment (design.ts) from above: the same as planWith() of map.ts gives for a maze of v0.3,
// so that a page lays it out and draws it alike, and with it the names and places that the task has in that world.
//
//   const plan = planOf(design, 'dusk')                 // the same object for the same design and world
//   const now = planWith(design, 'dusk', settings)      // with the lines of its zones where these settings have them
//   const laid = layOut(plan, 522, 340)                 // map.ts, for all that lies on it
//   plan.places                                         // the zones by name, and which of them give water
//   wayIn(laid, trial.path, 0.4, 'dusk')                // of a way through several worlds what lies in this one
//
// The shapes are those of the plan that the scene designer draws (src/designer/analysis/plan.ts), and so is what each of
// them is to the animal: a floor, also of a path that winds up a hill high over the start; a low block; a wall, which
// rises past its eye; what hangs above it; and scenery, through which it walks. A sign on a wall is a line.
//
// The designer paints them from the ground up. A map has a path for each kind, all floors first, as the maps of v0.3
// have. So what a higher floor lies over is cut away here: on a hill it would be drawn over the way that crosses it.
//
// This needs the compiler and the search for the ways through a world, which takes up to 0.05 s for a shipped one: load
// it when a design is shown, not with the page.
import { areaOf, boundsMeet, boundsOf, boundsOfPoints, clipPolygon, cornersOf, distanceTo, thicknessOf, unite } from '../designer/analysis/outline.ts'
import type { Bounds, Outline } from '../designer/analysis/outline.ts'
import { planDrawing } from '../designer/analysis/plan.ts'
import type { PlanDrawing, PlanShape } from '../designer/analysis/plan.ts'
import { DEFAULT_RIG } from '../designer/analysis/rig.ts'
import { sceneWith, worldWith } from '../compiler/ir.ts'
import type { CompiledExperiment, Vec2 } from '../compiler/ir.ts'
import { beyondLimits } from '../experiment/limits.ts'
import type { Id } from '../experiment/types.ts'
import { compiledOf, worldOf } from './design.ts'
import type { Design } from './design.ts'
import type { MapPlan } from './map.ts'
import { cm, levelsOf, pathOf, ringOf } from './plan.ts'
import type { PositionRow } from './plan.ts'
import { waterIn } from './water.ts'

/** A zone in which the animal can stand */
export interface Place {
  /** As the task calls it */
  id: Id
  /** The task gives water there, always or in some trials (water.ts) */
  isRewarded: boolean
  /** The part of the floors that lies in it, and the lines at which it begins: path data */
  d: string
  edge: string
  /** Its middle, for its name */
  at: readonly [x: number, z: number]
  /** Whether a position lies in it, with the height of the feet, to half a centimetre */
  holds(row: PositionRow): boolean
}

export interface DesignPlan extends MapPlan {
  world: Id
  places: Place[]
  /** Where the animal stands when it comes to this world, for arrowOf() and animalAt() */
  start: PositionRow
  /** How large the floor is that it gets to, across and along, cm: for measuredPlan() */
  floor: readonly [across: number, along: number]
}

/** Lower than its eye and narrower than this, cm, something is a rim, and nothing to stand on */
const RIM = 4

const plans = new WeakMap<Design, Map<Id, DesignPlan>>()

/** The plan of one world of an experiment, by default of that in which a session starts */
export function planOf(design: Design, world: Id = compiledOf(design).ir.initialWorld): DesignPlan {
  const known = plans.get(design) ?? new Map<Id, DesignPlan>()
  plans.set(design, known)
  let plan = known.get(world)
  if (!plan) known.set(world, plan = draw(design, worldOf(design, world)))
  return plan
}

/** So many places of its lines are kept of an experiment: an operator tries a few of them */
const MOST_KEPT = 40
const moved = new WeakMap<Design, Map<string, DesignPlan>>()

/**
 * The same with the values that settings have by now, or had in some trial: the side of a zone can follow one, and with
 * it the line at which a trial ends. All others change nothing here, and what a setting cannot be does not count.
 */
export function planWith(design: Design, world: Id | undefined, settings: ReadonlyArray<{ name: string, value: number }> = []): DesignPlan {
  const { ir } = compiledOf(design), there = ir.worlds[world ?? ir.initialWorld], variables = ir.task?.variables ?? {}
  if (!there || !settings.length) return planOf(design, world)
  const values = Object.fromEntries(Object.entries(variables).map(([name, { initial }]) => [name, initial]))
  for (const { name, value } of settings) if (Object.hasOwn(variables, name) && beyondLimits(variables[name]!, value) === null) values[name] = value
  const now = worldWith(there, values)
  if (now === there) return planOf(design, world)
  const known = moved.get(design) ?? new Map<string, DesignPlan>(), key = JSON.stringify([now.id, now.zones])
  moved.set(design, known)
  let plan = known.get(key)
  if (!plan) {
    if (known.size >= MOST_KEPT) known.delete(known.keys().next().value!)
    known.set(key, plan = draw(design, sceneWith(ir, now)))
  }
  return plan
}

function draw(design: Design, ir: CompiledExperiment): DesignPlan {
  const { world } = ir, drawing = planDrawing(ir)
  // The designer measures how wide a block is along the axes, where a rim at an angle seems to be a floor
  const shapes = drawing.shapes.map(shape => shape.role === 'floor' && !shape.parts && shape.top > drawing.ground + DEFAULT_RIG.step
    && thicknessOf(shape.outline) < RIM ? { ...shape, role: 'block' as const } : shape)
  const floors = shapes.filter(({ role }) => role === 'floor')
  const covers = shapes.map((shape): Cover | null => shape.role === 'floor' ? { box: boundsOf(shape.outline), corners: cornersOf(shape.outline) } : null)
  const of = (role: PlanShape['role']) => shapes.map((shape, i) => shape.role === role ? seenOf(shape, role === 'above' ? [] : covers.slice(i + 1)) : '').join('')
  const water = waterIn(compiledOf(design).file, world.id), solids = shapes.filter(({ role }) => role === 'wall' || role === 'block')
  const places = drawing.zones.map(({ id, outline }): Place => {
    const { position: [x, y, z], size } = world.zones[id]!, corners = cornersOf(outline)
    // The animal is in a zone while a point above its feet is, and on another floor it is not
    const reaches = (feet: number, most: number) => Math.abs(feet + DEFAULT_RIG.zonePoint - y) <= size[1] / 2 + most
    const rings = floors.filter(({ top }) => reaches(top, 1e-6)).flatMap(floor => ringsOf(floor).map(ring => clipPolygon(ring, corners)))
    return {
      id, isRewarded: water.has(id), d: rings.map(ringOf).join(''), edge: edgesOn(outline, rings, solids), at: [x, z],
      holds: ([, x, z, feet]) => distanceTo(outline, x, z) <= 0.5 && reaches(feet, 0.5)
    }
  })
  const rewarded = places.filter(({ isRewarded }) => isRewarded), { position, yaw } = world.spawns.start!
  const bounds = boundsIn(drawing)
  return {
    world: world.id, bounds, floors: levelsOf(floors.map(floor => ({ top: floor.top, d: ringsOf(floor).map(ringOf).join('') }))),
    rewards: rewarded.map(({ d }) => d).join(''), ends: rewarded.map(({ edge }) => edge).join(''),
    scenery: of('cue') + drawing.panels.map(({ from, to }) => `M${from.map(cm).join(' ')}L${to.map(cm).join(' ')}`).join(''),
    blocks: of('block'), walls: of('wall'), above: of('above'),
    places, start: [0, position[0], position[2], position[1], yaw, 0], floor: sizeOf(drawing, bounds)
  }
}

/** What is seen of a floor: the part inside the walls, if the animal gets to it */
const ringsOf = ({ parts, outline }: PlanShape): Vec2[][] => parts ?? [cornersOf(outline)]

interface Cover { box: Bounds, corners: readonly Vec2[] }

/** A shape as path data, without what the floors lie over that come after it, from the lowest up */
function seenOf({ outline }: PlanShape, later: ReadonlyArray<Cover | null>): string {
  const box = boundsOf(outline), corners = cornersOf(outline)
  let pieces: Vec2[][] | null = null
  for (const cover of later) {
    if (!cover || !boundsMeet(cover.box, box)) continue
    const left: Vec2[][] = (pieces ?? [corners]).flatMap(piece => without(piece, cover.corners))
    // What only touches it stays as it is: a disc is a disc
    if (pieces || areaIn(left) < areaIn([corners]) - 1e-6) pieces = left
  }
  if (pieces) return pieces.map(ringOf).join('')
  return pathOf(outline.kind === 'disc' ? { disc: [outline.x, outline.z, outline.r] } : { corners })
}

/** What is left of a convex shape without another: a convex piece beyond each side of that */
function without(shape: Vec2[], cover: readonly Vec2[]): Vec2[][] {
  const pieces: Vec2[][] = []
  let rest = shape
  for (let i = 0; i < cover.length && rest.length > 2; i++) {
    const a = cover[i]!, b = cover[(i + 1) % cover.length]!
    const beyond = beside(rest, b, a)
    if (areaIn([beyond]) > 1e-6) pieces.push(beyond)
    rest = beside(rest, a, b)
  }
  return pieces
}

/** Longer than any maze, cm */
const FAR = 1e6
/** The part of a shape on one side of a line, by a square on that side that is larger than all there is */
function beside(shape: Vec2[], [ax, az]: Vec2, [bx, bz]: Vec2): Vec2[] {
  const length = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / length, dz = (bz - az) / length
  const at = (along: number, into: number): Vec2 => [ax + along * dx - into * dz, az + along * dz + into * dx]
  return clipPolygon(shape, [at(-FAR, 0), at(FAR, 0), at(FAR, FAR), at(-FAR, FAR)])
}

const areaIn = (rings: readonly Vec2[][]): number => rings.reduce((sum, ring) => sum + Math.abs(areaOf(ring)), 0)

/** The sides of some rings that lie on the border of a zone, and not at a joint of the floor, or so near to something that the animal never crosses them */
function edgesOn(zone: Outline, rings: readonly Vec2[][], solids: readonly PlanShape[]): string {
  const isOn = (x: number, z: number) => Math.abs(distanceTo(zone, x, z)) < 0.01
  const isFree = (x: number, z: number) => solids.every(({ outline }) => distanceTo(outline, x, z) > DEFAULT_RIG.reach)
  return rings.flatMap(ring => ring.flatMap(([x, z], i) => {
    const [ax, az] = ring.at(i - 1)!
    const mx = (ax + x) / 2, mz = (az + z) / 2
    return isOn(ax, az) && isOn(x, z) && isOn(mx, mz) && isFree(mx, mz) ? [`M${cm(ax)} ${cm(az)}L${cm(x)} ${cm(z)}`] : []
  })).join('')
}

/** Round all that is drawn. A zone may reach beyond the walls, but nothing of it is seen there */
function boundsIn({ shapes, panels, spawns }: PlanDrawing): Bounds {
  return [
    ...shapes.flatMap(shape => shape.parts ? shape.parts.map(boundsOfPoints) : [boundsOf(shape.outline)]),
    ...panels.map(({ from, to }) => boundsOfPoints([from, to])), ...spawns.map(({ position }) => boundsOfPoints([position]))
  ].reduce(unite)
}

function sizeOf({ dimensions }: PlanDrawing, { x0, x1, z0, z1 }: Bounds): DesignPlan['floor'] {
  const along = (axis: 0 | 1) => dimensions.find(({ overall, out }) => overall && out[axis] === 0)?.length
  return [Math.round(along(0) ?? x1 - x0), Math.round(along(1) ?? z1 - z0)]
}

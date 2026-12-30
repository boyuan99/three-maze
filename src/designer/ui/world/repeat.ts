// Repeating the selection in a row, a ring or a grid (dialogs/ArrayDialog.vue): what a person sets, and
// what is made of it with core array(). Lengths in cm; the dialog shows them in the file's unit. The
// originals stay where they are and count as the first.
import type { Vec2, Vec3 } from '../../../experiment/types.ts'
import { array, group, rotate, selectionBounds } from '../../core/commands.ts'
import { boundsCenter, boundsSize } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import { idsOf, parseRef } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { findNode, shapesOf, walkNodes } from '../../core/tree.ts'
import type { Scope } from '../../core/tree.ts'

export type RepeatKind = 'row' | 'ring' | 'grid'
export type RowAxis = 0 | 1 | 2

export interface RepeatPlan {
  kind: RepeatKind
  row: {
    /** In all, the original included. */
    count: number
    axis: RowAxis
    /** From one to the next, middle to middle. Negative: the other way. */
    every: number
    /** Each one is this much higher than the one before: a stair, a rising row. */
    rise: number
  }
  ring: {
    count: number
    /** The middle of the ring, [x, z]. */
    center: Vec2
    /** Degrees from the first to the last; 360 is the whole ring, evenly filled. */
    over: number
    /** The copies turn with the ring, so that each faces its middle as the first does. */
    turns: boolean
  }
  grid: { across: number, deep: number, everyX: number, everyZ: number }
  /** All of them in a group of their own. */
  grouped: boolean
}

/** More than this at once is a slip of the hand. */
export const MOST = 500
/** Free space between the things at the start: a corridor's width. */
const GAP = 10

export interface Repeated {
  /** The middle and the size of what is repeated, cm. */
  middle: Vec3
  size: Vec3
  /** Only cue panels, which hang on a wall. */
  panels: boolean
}

/** What is repeated, or null if nothing of it has a place. */
export function repeatedOf(scope: Scope, refs: readonly Ref[]): Repeated | null {
  const bounds = selectionBounds(scope, refs)
  if (!bounds) return null
  const shapes = refs.map(parseRef).map(({ kind, id }) => {
    const node = kind === 'object' ? findNode(scope.world, id)?.node : null
    return node ? shapesOf(node) : []
  })
  return {
    middle: boundsCenter(bounds).map(v => tidy(v)) as Vec3, size: boundsSize(bounds).map(v => tidy(v)) as Vec3,
    panels: shapes.every(list => list.length > 0 && list.every(shape => shape.type === 'plane')),
  }
}

/** A plan to begin with, for something of this size in this place. */
export function firstPlan(
  { middle: [x, , z], size: [sx, , sz], panels }: Repeated, before: Partial<Pick<RepeatPlan, 'kind' | 'grouped'>> = {},
): RepeatPlan {
  // A long thing is repeated beside itself, not end to end; panels along the wall they hang on
  const axis: RowAxis = (panels ? sx >= sz : sx <= sz) ? 0 : 2
  // Mazes are built around the origin; something that stands there is taken round a point beside it
  const center: Vec2 = Math.hypot(x, z) >= 1 ? [0, 0] : [tidy(x), tidy(z - 20)]
  return {
    kind: before.kind ?? 'row', grouped: before.grouped ?? false,
    row: { count: 3, axis, every: tidy((axis === 0 ? sx : sz) + GAP), rise: 0 },
    ring: { count: 8, center, over: 360, turns: true },
    grid: { across: 3, deep: 3, everyX: tidy(sx + GAP), everyZ: tidy(sz + GAP) },
  }
}

/** How many copies of the selection a plan makes. */
export const copiesOf = ({ kind, row, ring, grid }: RepeatPlan): number =>
  (kind === 'row' ? row.count : kind === 'ring' ? ring.count : grid.across * grid.deep) - 1

/** The angle from one to the next, degrees. */
export function stepOfRing({ count, over }: RepeatPlan['ring']): number {
  if (count < 2) return 0
  return Math.abs(over) >= 360 ? Math.sign(over) * 360 / count : over / (count - 1)
}

export const radiusOf = ({ center }: RepeatPlan['ring'], { middle }: Repeated): number =>
  tidy(Math.hypot(center[0] - middle[0], center[1] - middle[2]))

/** The ring's middle for another radius: the first one stays, the middle moves away from it or towards it. */
export function centerFor(ring: RepeatPlan['ring'], { middle: [x, , z] }: Repeated, radius: number): Vec2 {
  const [dx, dz] = [ring.center[0] - x, ring.center[1] - z], now = Math.hypot(dx, dz)
  const [ux, uz] = now < 1e-6 ? [0, -1] : [dx / now, dz / now]
  return [tidy(x + ux * radius), tidy(z + uz * radius)]
}

/** Makes the copies in a draft; all of them are selected, or the group they are in. */
export function repeatThings(draft: Scope, refs: readonly Ref[], plan: RepeatPlan): readonly Ref[] {
  const all = made(draft, refs, plan)
  inOrder(draft, all)
  if (!plan.grouped) return all
  const objects = all.filter(ref => parseRef(ref).kind === 'object')
  // Zones, spawn points and lights are in no group
  return objects.length ? [...group(draft, objects, nameFor(refs)), ...all.filter(ref => !objects.includes(ref))] : all
}

/**
 * Each copy stands behind its original in the list. For several things, and for a grid, which is a row
 * of rows, they take the same places in the order they were made instead: pillar, pillar2, pillar3.
 */
function inOrder({ world }: Scope, made: readonly Ref[]): void {
  const turn = new Map(made.map((ref, i) => [ref, i]))
  const lists = new Set([...walkNodes(world.objects)].filter(({ node }) => turn.has(`object:${node.id}`)).map(({ siblings }) => siblings))
  for (const list of lists) {
    const places = list.flatMap((node, i) => turn.has(`object:${node.id}`) ? [i] : [])
    const nodes = places.map(i => list[i]!).sort((a, b) => turn.get(`object:${a.id}`)! - turn.get(`object:${b.id}`)!)
    places.forEach((place, i) => { list[place] = nodes[i]! })
  }
}

/** 'pillars' for a row of 'pillar3'. */
function nameFor(refs: readonly Ref[]): string {
  const [only, ...others] = idsOf(refs, 'object')
  const stem = others.length ? '' : only?.replace(/_?\d+$/, '')
  return !stem ? 'row' : /s$/i.test(stem) ? `${stem}Row` : `${stem}s`
}

function made(draft: Scope, refs: readonly Ref[], { kind, row, ring, grid }: RepeatPlan): readonly Ref[] {
  if (kind === 'row') {
    const offset: Vec3 = [0, row.axis === 1 ? 0 : row.rise, 0]
    offset[row.axis] = row.every
    return array(draft, refs, { kind: 'line', count: row.count, offset })
  }
  if (kind === 'grid') {
    const first = array(draft, refs, { kind: 'line', count: grid.across, offset: [grid.everyX, 0, 0] })
    return array(draft, first, { kind: 'line', count: grid.deep, offset: [0, 0, grid.everyZ] })
  }
  const step = stepOfRing(ring)
  const all = array(draft, refs, { kind: 'ring', count: ring.count, center: [ring.center[0], 0, ring.center[1]], step })
  if (!ring.turns) {
    // Each copy is turned back about its own middle
    for (let i = 1; i < ring.count; i++) rotate(draft, all.slice(i * refs.length, (i + 1) * refs.length), -step * i)
  }
  return all
}

// Where things dragged in the contents list will go: into a group, or between two lines at a depth the
// person chooses by moving sideways. A gap at the end of a group is several places at once (last in the
// group, or after it); the depth tells them apart, and starts as that of the thing that is dragged, so
// that a plain drag up or down keeps it at its level.
//
// Only objects have an order and groups; zones, spawn points, lights and materials cannot be dragged
// here. What is dropped keeps its place in the world (core reparent()).
import type { Id, SceneNode } from '../../../experiment/types.ts'
import { reparent } from '../../core/commands.ts'
import { groupFrame, multiply, nodeMatrix } from '../../core/geometry.ts'
import { idsOf } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { findNode, topNodes, walkNodes } from '../../core/tree.ts'
import type { Scope } from '../../core/tree.ts'
import type { Line } from './lines.ts'

export type Drop =
  /** Last in a group. */
  | { kind: 'into', parent: Id }
  /** Before the line `gap` (which may be one past the last), in `parent` (null: the top) at `index`. */
  | { kind: 'between', parent: Id | null, index: number, gap: number, depth: number }

export interface DropPlace {
  /** The objects' lines, without the title of their section. */
  lines: readonly Line[]
  /** The line under the pointer (may be past either end) and how far down in it, 0 to 1. */
  line: number
  part: number
  /** The depth asked for by moving sideways. */
  depth: number
}

/** The place under the pointer. Null if there is none (no object yet). */
export function dropAt({ lines, line, part, depth }: DropPlace): Drop | null {
  if (!lines.length) return { kind: 'between', parent: null, index: 0, gap: 0, depth: 1 }
  const under = lines[line]
  if (under?.node?.type === 'group' && part >= 0.25 && part < 0.75) return { kind: 'into', parent: under.node.id }
  const gap = line < 0 ? 0 : line >= lines.length ? lines.length : line + (part < 0.5 ? 0 : 1)
  const before = lines[gap - 1], after = lines[gap]
  // From the depth of what follows to the depth of what stands before; under an open group, in it
  const least = after?.depth ?? 1
  const empty = before?.node?.type === 'group' && before.count === 0
  const most = !before ? least : empty ? before.depth + 1 : before.depth
  const at = Math.max(least, Math.min(Math.max(least, most), depth))
  if (after && at === after.depth) return { kind: 'between', parent: after.parent, index: after.index, gap, depth: at }
  if (!before) return { kind: 'between', parent: null, index: 0, gap, depth: 1 }
  if (at > before.depth) return { kind: 'between', parent: before.node!.id, index: 0, gap, depth: at }
  // After the line before, or after the group that ends there
  let last = before
  while (last.depth > at) last = lines.find(l => l.node?.id === last.parent)!
  return { kind: 'between', parent: last.parent, index: last.index + 1, gap, depth: at }
}

/** The objects among some references that move by themselves: not what is in a group that moves too. */
export const movedBy = ({ world }: Scope, refs: readonly Ref[]): SceneNode[] =>
  topNodes(world, idsOf(refs, 'object')).map(visit => visit.node)

/** Why these objects cannot go there, in words for the person; '' if it would change nothing; null if they can. */
export function dropProblem(scope: Scope, moved: readonly SceneNode[], drop: Drop): string | null {
  const { world, unit } = scope
  if (!moved.length) return ''
  if (drop.parent !== null) {
    const visit = findNode(world, drop.parent)
    if (visit?.node.type !== 'group') return ''
    const chain = [...visit.ancestors, visit.node]
    const itself = moved.find(node => chain.some(group => group.id === node.id))
    if (itself) return `${itself.id} cannot go into itself`
    const matrix = multiply(groupFrame(visit.ancestors, unit).matrix, nodeMatrix(visit.node))
    const walls = moved.some(node => [...walkNodes([node])].some(v => v.node.type === 'wall'))
    if (walls && Math.abs(matrix[4] - 1) > 1e-9) return `Walls stand upright: they cannot go into ${drop.parent}, which leans`
  }
  return sameOrder(scope, moved, drop) ? '' : null
}

/** What a drop changes besides the order: the group the objects come into, or the one they leave for the top. */
export function dropChange({ world }: Scope, moved: readonly SceneNode[], drop: Drop): { into: Id } | { outOf: Id } | null {
  const parents = [...new Set(moved.map(({ id }) => findNode(world, id)?.ancestors.at(-1)?.id ?? null))]
  const from = parents.length === 1 ? parents[0]! : null
  if (drop.parent === null) return from === null ? null : { outOf: from }
  return from === drop.parent ? null : { into: drop.parent }
}

const siblingsOf = ({ world }: Scope, parent: Id | null): readonly SceneNode[] => {
  if (parent === null) return world.objects
  const node = findNode(world, parent)?.node
  return node?.type === 'group' ? node.children : []
}

/** Whether the objects already stand there, one after the other. */
function sameOrder(scope: Scope, moved: readonly SceneNode[], drop: Drop): boolean {
  const siblings = siblingsOf(scope, drop.parent)
  const at = siblings.indexOf(moved[0]!)
  if (at < 0 || moved.some((node, i) => siblings[at + i] !== node)) return false
  return drop.kind === 'into' ? at + moved.length === siblings.length : drop.index >= at && drop.index <= at + moved.length
}

/** Puts the objects there, in the order they have in the tree; nothing moves in the world. */
export function dropThings(draft: Scope, refs: readonly Ref[], drop: Drop): void {
  const moved = movedBy(draft, refs).map(node => node.id)
  const siblings = siblingsOf(draft, drop.parent)
  // The one they go before, by name: indices change with every one that is moved
  const next = drop.kind === 'into' ? undefined : siblings.slice(drop.index).find(node => !moved.includes(node.id))
  for (const id of moved) {
    const list = siblingsOf(draft, drop.parent)
    reparent(draft, id, drop.parent, next ? list.indexOf(next) : undefined)
  }
}

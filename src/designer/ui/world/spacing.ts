// The free space between things that stand beside one another along an axis: how wide it is, and making
// it the same everywhere. Things that stand side by side across the axis (the pillars of one column of
// a grid, the two walls of a corridor along its length) count as one rank and stay together, and so do
// a thing and what stands within its length (a wall and the cues on it, a floor and all that is on it):
// between those there is no space to speak of.
import { fromCm, toCm } from '../../../compiler/units.ts'
import type { Vec3 } from '../../../experiment/types.ts'
import { moveBy } from '../../core/geometry.ts'
import type { Bounds } from '../../core/geometry.ts'
import { tidy } from '../../../ui/numbers.ts'
import type { Ref } from '../../core/refs.ts'
import type { Scope } from '../../core/tree.ts'
import { carry, common, thingsOf } from './things.ts'
import type { Thing } from './things.ts'

export type Axis = 0 | 1 | 2

interface Rank {
  things: Thing[]
  min: number
  max: number
}

/** Side by side, not one behind the other: they overlap by half of the shorter one at least. */
const beside = (a: Rank, b: Rank) =>
  Math.min(a.max, b.max) - Math.max(a.min, b.min) > Math.min(a.max - a.min, b.max - b.min) / 2 - 1e-6

/** The things in ranks along an axis, from the lowest to the highest. */
function ranksAlong(things: readonly Thing[], axis: Axis): Rank[] {
  const middle = ({ min, max }: Bounds) => min[axis]! + max[axis]!
  const placed = things.filter((thing): thing is Thing & { bounds: Bounds } => thing.bounds !== null && !thing.carried)
    .sort((a, b) => middle(a.bounds) - middle(b.bounds))
  const ranks: Rank[] = []
  for (const thing of placed) {
    let rank: Rank = { things: [thing], min: thing.bounds.min[axis]!, max: thing.bounds.max[axis]! }
    // Something long can take in several ranks that stood apart until then
    for (let last = ranks.at(-1); last && beside(last, rank); last = ranks.at(-1)) {
      ranks.pop()
      rank = { things: [...last.things, ...rank.things], min: Math.min(last.min, rank.min), max: Math.max(last.max, rank.max) }
    }
    ranks.push(rank)
  }
  return ranks
}

export interface Spacing {
  axis: Axis
  /** The space from one rank to the next, all the same, in the file's unit; null where it differs. Negative: they overlap. */
  gap: number | null
}

/** The space between the things along the axes on which they stand apart: x and z, or upwards if there only. */
export function spacingOf(things: readonly Thing[]): Spacing[] {
  const along = (axis: Axis): Spacing[] => {
    const ranks = ranksAlong(things, axis)
    if (ranks.length < 2) return []
    const gap = common(ranks.slice(1).map((rank, i) => tidy(rank.min - ranks[i]!.max, 4)))
    return [{ axis, gap: gap === null ? null : tidy(fromCm(gap, things[0]!.scope.unit)) }]
  }
  const level = [...along(0), ...along(2)]
  return level.length ? level : along(1)
}

/** Makes the space between neighbours `gap` along an axis; the first of them stays where it is. */
export function setSpacing(draft: Scope, refs: readonly Ref[], axis: Axis, gap: number): void {
  const [first, ...rest] = ranksAlong(thingsOf(draft, refs), axis)
  if (!first) return
  const space = toCm(gap, draft.unit)
  let at = first.max + space
  for (const rank of rest) {
    const offset: Vec3 = [0, 0, 0]
    offset[axis] = at - rank.min
    for (const thing of rank.things) carry(thing, moveBy(offset))
    at += rank.max - rank.min + space
  }
}

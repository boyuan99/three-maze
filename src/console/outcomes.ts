// With what the trials of a session of v1 have ended: how many with each outcome, block by block or world by world, and how many of these with
// water. An outcome is a name of the experiment's own, such as 'correct' or 'timeUp', and its file does not say which one is wanted. As near as
// one gets to that is the water: an outcome that brings it is told first. Plain functions.
//
//   tally = tallied(tally, trial, 1)             a trial has ended; with -1 it is taken out again, before it is put back as it is now
//   const kinds = kindsOf(tally, offers)         the outcomes, each with its shape: the same one in the charts, on the sheet and in the table
//   const { rows, all } = tableOf(tally, kinds, 'block', offers)
//   shareWords(tally, kinds, block)              '82 % correct in delay5', or '' where all trials end in the same way
//   <path :d="shapeAt(kind.shape, x, y, r)">
//
// A shape says which outcome it was, and whether it is full that the trial has had water.
import type { Offers } from './offers.ts'

export interface Tally {
  /** null for a trial that is of no block */
  block: string | null
  world: string | null
  /** null if the task began the next trial without ending this one */
  outcome: string | null
  trials: number
  /** So many of them had water from the task */
  rewarded: number
  /** So many more do not count, and are in no other figure and no share */
  void?: number
}
interface Ended { endedAt: number | null, rewarded: boolean, block?: string | null | undefined, world?: string | null | undefined, outcome?: string | null | undefined, void?: string | undefined }

export type Shape = 'circle' | 'square' | 'triangle' | 'diamond' | 'turned' | 'dash'
/** The last one is that of all others: more shapes nobody could tell apart */
const SHAPES: readonly Shape[] = ['circle', 'square', 'triangle', 'diamond', 'turned', 'dash']
/** The corners of each round its middle, in radii of a circle that looks as large. A `turned` triangle stands on its point */
const CORNERS: Record<Exclude<Shape, 'circle'>, ReadonlyArray<readonly [x: number, y: number]>> = {
  square: [[-0.9, -0.9], [0.9, -0.9], [0.9, 0.9], [-0.9, 0.9]], triangle: [[0, -1.25], [1.2, 0.95], [-1.2, 0.95]], diamond: [[0, -1.3], [1.3, 0], [0, 1.3], [-1.3, 0]],
  turned: [[0, 1.25], [-1.2, -0.95], [1.2, -0.95]], dash: [[-1.4, -0.45], [1.4, -0.45], [1.4, 0.45], [-1.4, 0.45]]
}
const px = (value: number): string => value.toFixed(1)
/** A shape as path data: its middle, and how large it is, px */
export function shapeAt(shape: Shape, x: number, y: number, r: number): string {
  if (shape === 'circle') return `M${px(x - r)} ${px(y)}a${px(r)} ${px(r)} 0 1 0 ${px(2 * r)} 0a${px(r)} ${px(r)} 0 1 0 ${px(-2 * r)} 0`
  return `M${CORNERS[shape].map(([dx, dy]) => `${px(x + r * dx)} ${px(y + r * dy)}`).join('L')}Z`
}

export interface Kind {
  outcome: string | null
  label: string
  shape: Shape
  /** Most of its trials had water */
  isRewarded: boolean
}
export interface Row {
  /** The name of the block or the world; '' for trials without one, and for all together */
  name: string
  trials: number
  /** So many the experiment plans for it */
  planned?: number
  rewarded: number
  /** So many more do not count */
  void: number
  /** How many trials there are of each kind, in their order */
  counts: number[]
}

type Which = Pick<Tally, 'block' | 'world' | 'outcome'>
const isSame = (a: Which, b: Which) => a.block === b.block && a.world === b.world && a.outcome === b.outcome

export function tallied(tally: readonly Tally[], { endedAt, rewarded, block = null, world = null, outcome = null, void: whyVoid }: Ended, by: 1 | -1): Tally[] {
  if (!endedAt) return [...tally]
  const its = { block, world, outcome }, more = (one: Tally): Tally => whyVoid ? { ...one, void: (one.void ?? 0) + by } : { ...one, trials: one.trials + by, rewarded: one.rewarded + (rewarded ? by : 0) }
  return tally.some(one => isSame(one, its)) ? tally.map(one => isSame(one, its) ? more(one) : one) : [...tally, more({ ...its, trials: 0, rewarded: 0 })]
}

/** So many trials do not count: the runtime has them among all that have ended, and the task takes them for trials like the others */
export const voidIn = (tally: readonly Tally[]): number => tally.reduce((sum, one) => sum + (one.void ?? 0), 0)

/** So many rows are kept with the record of a session, which is read again with every other one */
const MOST_KEPT = 40
/** The same trials in fewer rows, where there are many: without their worlds, and if need be without their blocks */
export function shortTally(tally: readonly Tally[]): Tally[] {
  const without = (lost: Partial<Tally>) => tally.reduce<Tally[]>((rows, one) => {
    const its = { ...one, ...lost }, i = rows.findIndex(row => isSame(row, its))
    return i < 0 ? [...rows, its] : rows.map((row, k) => k === i ? { ...row, trials: row.trials + one.trials, rewarded: row.rewarded + one.rewarded, ...((row.void || one.void) && { void: voidIn([row, one]) }) } : row)
  }, [])
  const those = tally.filter(one => one.trials > 0 || one.void)
  return [those, without({ world: null })].find(rows => rows.length <= MOST_KEPT) ?? without({ world: null, block: null })
}

/** An operator who ends a trial from the control window has given it this name, and no experiment would be meant by it */
export const BY_HAND = 'by_hand'
const labelOf = (outcome: string | null): string => outcome === null ? 'no outcome' : outcome === BY_HAND ? 'by hand' : outcome

/** Those that bring water first, then in the order of the file, then those that it does not name. The order does not change any more once each that brings water has done so */
export function kindsOf(tally: readonly Tally[], offers?: Pick<Offers, 'outcomes'>): Kind[] {
  const there = tally.filter(({ trials }) => trials > 0).map(({ outcome }) => outcome), names = new Set([...offers?.outcomes ?? [], ...there.filter(one => one !== null), ...there.filter(one => one === null)])
  const kinds = [...names].map((outcome) => {
    const those = tally.filter(one => one.outcome === outcome), sum = (key: 'trials' | 'rewarded') => those.reduce((all, one) => all + one[key], 0)
    return { outcome, label: labelOf(outcome), isRewarded: sum('rewarded') > sum('trials') / 2 }
  })
  return [...kinds.filter(({ isRewarded }) => isRewarded), ...kinds.filter(({ isRewarded }) => !isRewarded)].map((kind, i) => ({ ...kind, shape: SHAPES[Math.min(i, SHAPES.length - 1)]! }))
}
/** What a trial is drawn as */
export const kindFor = (kinds: readonly Kind[], { outcome = null }: Pick<Ended, 'outcome'>): Kind | undefined => kinds.find(kind => kind.outcome === outcome)
/** Whether its trials can end in more than one way. Where all of them end alike there is nothing to compare */
export const isTelling = (kinds: readonly Kind[]): boolean => kinds.length > 1

/** What there is to compare: the blocks and the worlds, each only if there is more than one name */
export function waysOf(tally: readonly Tally[]): Array<'block' | 'world'> {
  const there = tally.filter(({ trials }) => trials > 0), count = (by: 'block' | 'world') => new Set(there.map(one => one[by])).size
  return (['block', 'world'] as const).filter(by => count(by) > 1)
}

function rowOf(name: string, those: readonly Tally[], kinds: readonly Kind[]): Row {
  const counts = kinds.map(({ outcome }) => those.reduce((sum, one) => sum + (one.outcome === outcome ? one.trials : 0), 0))
  return { name, counts, trials: counts.reduce((sum, count) => sum + count, 0), rewarded: those.reduce((sum, one) => sum + one.rewarded, 0), void: voidIn(those) }
}
/** One row for each block or world in which a trial has ended, in the order in which they came, and one for all */
export function tableOf(tally: readonly Tally[], kinds: readonly Kind[], by: 'block' | 'world', offers?: Pick<Offers, 'blocks'>): { rows: Row[], all: Row } {
  const names = [...new Set(tally.map(one => one[by]))]
  const rows = [...names.filter(name => name !== null), ...names.filter(name => name === null)].map((name): Row => {
    const planned = by === 'block' ? offers?.blocks.find(({ id }) => id === name)?.trials : undefined
    return { ...rowOf(name ?? '', tally.filter(one => one[by] === name), kinds), ...(planned !== undefined && { planned }) }
  })
  return { rows: rows.filter(({ trials }) => trials > 0), all: rowOf('', tally, kinds) }
}

/** '82 %'. Only all of them are 100 %, and only none are 0 % */
export const percent = (part: number, whole: number): string => whole ? `${part === whole ? 100 : part ? Math.max(1, Math.min(99, Math.round(100 * part / whole))) : 0} %` : '\u2013'

/** How often the trials end as they should, in the block that runs, or if there are none in all of the session */
export function shareWords(tally: readonly Tally[], kinds: readonly Kind[], block: string | null = null): string {
  const [first, second] = kinds
  if (!first?.isRewarded || !second || second.isRewarded) return '' // nobody knows which one is wanted
  const its = block !== null && tally.some(one => one.block === block && one.trials > 0) ? block : null
  const { trials, counts } = rowOf('', its === null ? tally : tally.filter(one => one.block === its), kinds)
  return trials ? `${percent(counts[0]!, trials)} ${first.label}${its === null ? '' : ` in ${its}`}` : ''
}

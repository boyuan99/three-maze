// What comes of the rewards of an experiment of v1 on a rig, to be told before somebody presses Run: for how long the valve would open for each,
// how much water that is, and why the rig would give none of it. Else the first reward that an animal has earned would tell it. Plain functions of
// the experiment's file and of what the rig file says of its valve (threemaze/config/describe.py). The rules are those of the rig runtime
// (threemaze/runtime/water.py), and one table holds both to them (test/frontend/console/rewardCases.json).
//
//   sizesIn(content, chosen)  what the experiment can ask for, by its text: { sizes, isOpen }. `chosen`: with what its settings are
//                             to start, where that is not as in the file
//   pulseFor(size, water)     what the valve does then: { ms, ul, why }
import type { RigWater } from '../electron.d.ts'
import type { Action, ExperimentFile, NumberOperand, Operand } from '../experiment/types.ts'

/** As the experiment asks for a reward: for how long the valve is open, or how much water it is to be */
export type Size = { ms: number } | { ul: number }
/**
 * Each size once, the least first. isOpen: the task can come to others, because it works them out while it runs
 */
export interface Sizes { sizes: Size[], isOpen: boolean }

/** Of an experiment that the checker has nothing against */
export function sizesIn(content: string, chosen: Readonly<Record<string, number>> = {}): Sizes {
  const { worlds = {}, task } = JSON.parse(content.replace(/^\uFEFF/, '')) as Partial<ExperimentFile>
  const { factors = {}, blocks = [] } = task?.trials ?? {}
  const ofStates: Action[] = Object.values(task?.stateMachine.states ?? {}).flatMap(({ entry = [], exit = [], on = {}, always = [] }) =>
    [...entry, ...exit, ...[...Object.values(on).flat(), ...always].flatMap(one => one.do ?? [])])
  const actions = [...ofStates, ...Object.values(task?.buttons ?? {}).flatMap(button => button.do)]
  let isOpen = false

  /** All that can stand there. `among`: the variables whose values are being looked for */
  function valuesOf(operand: Operand | { add: NumberOperand } | undefined, among: readonly string[] = []): unknown[] {
    if (typeof operand !== 'object') return [operand]
    if ('add' in operand) {
      isOpen = true
      return []
    }
    if ('factor' in operand) {
      const its = factors[operand.factor]
      return !its ? [] : 'uniform' in its ? its.uniform : 'choice' in its ? its.choice : its.balancedShuffle
    }
    if ('param' in operand) {
      const { param } = operand, ofBlocks = blocks.map(({ params }) => params?.[param])
      // What a block does not say the world says in which the animal is
      const isTold = blocks.length > 0 && !ofBlocks.includes(undefined)
      return [...ofBlocks, ...isTold ? [] : Object.values(worlds).map(({ taskParams }) => taskParams?.[param])]
    }
    const { var: name } = operand, its = task?.variables?.[name]
    if (!its || among.includes(name)) return []
    if ('countOf' in its) {
      isOpen = true
      return []
    }
    const begins = chosen[name] ?? its.initial
    // What the operator can set it to stands in the setting
    if (its.enum && !its.setting) return its.enum
    return [begins, ...actions.flatMap(action => 'set' in action && Object.hasOwn(action.set, name) ? valuesOf(action.set[name], [...among, name]) : [])]
  }

  const ms = new Set<number>(), ul = new Set<number>()
  for (const action of actions) {
    if (!('reward' in action)) continue
    const { reward } = action, [into, amount] = 'durationMs' in reward ? [ms, reward.durationMs] : [ul, reward.volumeUl]
    for (const value of valuesOf(amount)) if (typeof value === 'number' && value > 0) into.add(value)
  }
  const inOrder = (all: Set<number>) => [...all].sort((a, b) => a - b)
  return { sizes: [...inOrder(ms).map(one => ({ ms: one })), ...inOrder(ul).map(one => ({ ul: one }))], isOpen }
}

/**
 * Why the rig gives none of it: nobody has calibrated the valve, or not for so much; the pulse is longer than the rig file allows for one, or for a
 * whole session; or it is none at all. '': it does
 */
export type WhyNot = '' | 'calibration' | 'beyond' | 'long' | 'total' | 'short'
/** ms, ul: null if nobody knows it */
export interface Pulse { ms: number | null, ul: number | null, why: WhyNot }

/** The runtime counts whole microseconds */
const usOf = (ms: number): number => Math.round(ms * 1000)
/** The y at x on the straight lines through the points, whose x rise; null beyond them */
function between(x: number, xs: readonly number[], ys: readonly number[]): number | null {
  const at = xs.findIndex(one => one >= x)
  if (at < 0 || x < xs[0]!) return null
  if (xs[at] === x) return ys[at]!
  return ys[at - 1]! + (ys[at]! - ys[at - 1]!) * (x - xs[at - 1]!) / (xs[at]! - xs[at - 1]!)
}

export function pulseFor(size: Size, { limits: { maxPulseMs, maxTotalMsPerSession }, points }: Pick<RigWater, 'limits' | 'points'>): Pulse {
  const [us, uls] = [points?.map(([ms]) => usOf(ms)) ?? [], points?.map(([, ul]) => ul) ?? []]
  if ('ul' in size) {
    const width = between(size.ul, uls, us)
    if (width === null) return { ms: null, ul: size.ul, why: points ? 'beyond' : 'calibration' }
    return { ms: Math.round(width) / 1000, ul: size.ul, why: whyNot(Math.round(width)) }
  }
  const ul = between(usOf(size.ms), us, uls)
  return { ms: size.ms, ul: ul === null ? null : Math.round(ul * 1000) / 1000, why: whyNot(usOf(size.ms)) }

  function whyNot(width: number): WhyNot {
    return width < 1 ? 'short' : width > usOf(maxPulseMs) ? 'long' : width > usOf(maxTotalMsPerSession) ? 'total' : ''
  }
}

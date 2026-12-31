// The trial table (ADR-0005 F8; ADR-0002 Decision, Motion worker; plan item TS-12): the blocks and
// factors of a task's `trials`, expanded before the session starts into one row per planned trial,
// from one seed and one generator (src/compiler/splitmix64.ts). The table is part of the compiled
// experiment, so the seed and its hash say which trials a session was given.
//
// The table must come out the same in any implementation and for any order of keys in the file, so
// the order in which the generator is used is part of the format:
//
// 1. The blocks in the order of the file.
// 2. Within a block, the factors by id, compared by character code (ADR-0005 F4).
// 3. A factor draws for all the block's trials before the next factor draws. Every block is drawn
//    on its own, so a balanced factor is balanced within each block.
//
// What a factor draws for a block of n trials (the draws are those of splitmix64.ts):
//
// - `uniform` [low, high): one uniform(low, high) per trial, in trial order.
// - `choice`: one fraction() per trial, in trial order, times the sum of the weights (added up in
//   the order of the values; without weights each is 1): the first value whose cumulative sum
//   exceeds it. So leaving the weights out gives the same table as giving each the weight 1.
// - `balancedShuffle` of k values: a list of floor(n / k) copies of the values, one after another,
//   then the n mod k trials left over, each filled by below(m) from the m values not drawn yet,
//   which keep their order; then shuffle() of that list. So every value comes floor(n / k) times
//   or once more. A value listed twice counts twice: [true, false, false, false] is one in four.
// - `balancedShuffle` with `maxRun` r: as many trials of each value, but nowhere in the table more than r of
//   one value in a row, also from one block to the next. c trials of a value fit into the next n if
//   c <= r * (n - c + 1) - a, where a is how often the value has come in a row right before them: the
//   n - c others leave n - c + 1 gaps for it, and a gap holds r.
//   1. The n mod k trials left over are each filled by below(m) from the m values not drawn yet of which
//      one more fits into the block; those not drawn yet keep their order.
//   2. Then trial by trial, one below(s) for each. A value may come if there is one left of it, if it has
//      not come r times in a row, and if what is left of every other value fits into the trials after this
//      one. s is how many trials are left of all the values that may come. The first of these, in the order
//      of the list, comes for which the trials left of it and of those before it are more than the number.
//
// A factor that needs no randomness draws nothing: a uniform with low = high, a choice with one
// value of weight above 0, a balancedShuffle of one value. It neither needs a seed nor moves the
// draws of the others.
//
// Why a value with a maxRun may always come, so that no draw ends in a place from which the rest cannot be
// drawn. Say that everything fits, with n trials left. If the c of x did not fit into those after this one,
// c would be more than r times the n - c others. That can be so of one value only, since each would be more
// than r times the other; and this one has not come r times in a row, or it would not have fitted before.
// So it comes. Else every value may come but one that has come r times in a row, and that is not the only
// one left, or it would not fit. And then everything fits again: the others by the rule, and the one that
// has come because it is one fewer and its gap holds one fewer. When a block begins, all of it fits whatever
// came before, and there is a value for every trial left over, as long as no value is in the list more than
// r times as often as all the others together. A file that wants less is refused (leastRun()).
//
// test/frontend/task/fixtures/make_vectors.py is a second implementation of this text, in Python.
import { pointer } from '../experiment/diagnostics.ts'
import { leastRun } from '../experiment/ranges.ts'
import type { Factor, Id, Scalar, Trials } from '../experiment/types.ts'
import { createSplitMix64, isSeed, MAX_SEED } from './splitmix64.ts'
import type { SplitMix64 } from './splitmix64.ts'
import type { PlannedTrial, TrialTable } from './ir.ts'

/**
 * The most trials a table holds. A trial every second for a day is 86,400: a larger number is a
 * slip of the pen, and a table for it would take the designer's memory while it is being typed.
 */
export const MAX_PLANNED_TRIALS = 100_000

/** Why no table can be made of `trials`, with the code and the place for a diagnostic. */
export class TrialsError extends RangeError {
  readonly code: string
  /** JSON Pointer within `trials`, '' for the whole of it. */
  readonly pointer: string

  constructor(code: string, at: string, message: string) {
    super(message)
    this.name = 'TrialsError'
    this.code = code
    this.pointer = at
  }
}

const byCharacterCode = ([a]: [string, unknown], [b]: [string, unknown]) => (a < b ? -1 : a > b ? 1 : 0)

/** The weights of a choice, one per value (default: equal). */
const weightsOf = (factor: { choice: Scalar[], weights?: number[] }): number[] =>
  factor.weights ?? factor.choice.map(() => 1)

/** Whether a factor is drawn at random at all: then the table needs a seed. */
export function needsSeed(factor: Factor): boolean {
  if ('uniform' in factor) return factor.uniform[0] !== factor.uniform[1]
  if ('choice' in factor) return weightsOf(factor).filter((w) => w > 0).length > 1
  return factor.balancedShuffle.length > 1
}

/**
 * Whether every session is to have trials of its own: the file asks for it, and draws something. Then whoever
 * starts a session draws a seed and gives it to all that compile the file for this session.
 */
export const needsOwnSeed = ({ seedPerSession, factors = {} }: Trials = {}): boolean =>
  seedPerSession === true && Object.values(factors).some(needsSeed)

/** Throws where a factor has nothing to draw from, or asks for what cannot be drawn. */
function checkFactor(id: Id, factor: Factor): void {
  const fail = (key: string, problem: string, code = 'TM405'): never => {
    throw new TrialsError(code, pointer('factors', id, key), `The factor "${id}" ${problem}.`)
  }
  if ('uniform' in factor) {
    const [low, high] = factor.uniform
    if (!(low <= high && Number.isFinite(high - low))) {
      fail('uniform', `needs a range [low, high] with low at most high, not ${JSON.stringify([low, high])}`)
    }
  } else if ('choice' in factor) {
    const weights = weightsOf(factor), values = factor.choice.length
    if (values === 0) fail('choice', 'has no value to choose', 'TM105')
    if (weights.length !== values) {
      fail('weights', `needs one weight for each of its ${values} values, not ${weights.length}`)
    }
    const total = weights.reduce((sum, weight) => sum + weight, 0)
    if (!weights.every((weight) => weight >= 0) || !(total > 0 && Number.isFinite(total))) {
      fail('weights', 'needs weights of 0 or more, at least one of them above 0')
    }
  } else {
    const { balancedShuffle: values, maxRun } = factor
    if (values.length === 0) fail('balancedShuffle', 'has no value to shuffle', 'TM105')
    if (maxRun !== undefined && !(Number.isInteger(maxRun) && maxRun >= leastRun(values))) {
      fail('maxRun', `has a value that comes too often to be kept to ${maxRun} in a row`)
    }
  }
}

/** The last value of a factor in a table, and how often it has come there in a row. */
interface Run { value: Scalar | undefined, length: number }

/** `most`: no run is longer. */
function runOf(id: Id, table: readonly PlannedTrial[], most: number): Run {
  const value = table.at(-1)?.factors[id]
  let length = 0
  while (length < Math.min(most, table.length) && table.at(-1 - length)!.factors[id] === value) length++
  return { value, length }
}

/** The values of a balancedShuffle with a maxRun for the n trials of one block; `run` comes right before it. */
function drawInRuns(values: readonly Scalar[], most: number, n: number, random: SplitMix64, run: Run): Scalar[] {
  let { value: last, length } = run
  const lengthOf = (value: Scalar) => (value === last ? length : 0)
  const fits = (count: number, trials: number, before = 0) => count <= most * (trials - count + 1) - before
  const left = new Map<Scalar, number>()
  const add = (value: Scalar, count: number) => left.set(value, (left.get(value) ?? 0) + count)
  for (const value of values) add(value, Math.floor(n / values.length))
  const over = [...values]
  for (let i = 0; i < n % values.length; i++) {
    const may = over.flatMap((value, at) => (fits(left.get(value)! + 1, n, lengthOf(value)) ? [at] : []))
    add(over.splice(may[random.below(may.length)], 1)[0], 1)
  }
  const drawn: Scalar[] = []
  for (let trials = n; trials > 0; trials--) {
    const all = [...left], due = all.filter(([, count]) => !fits(count, trials - 1))
    const may = due.length ? due : all.filter(([value, count]) => count > 0 && lengthOf(value) < most)
    let at = random.below(may.reduce((sum, [, count]) => sum + count, 0))
    const [value] = may.find(([, count]) => (at -= count) < 0)!
    length = lengthOf(value) + 1
    last = value
    add(value, -1)
    drawn.push(value)
  }
  return drawn
}

/** The values of a factor for the n trials of one block, in trial order (see the file comment). */
function drawFactor(factor: Factor, n: number, random: SplitMix64, runBefore: (most: number) => Run): Scalar[] {
  const constant = (value: Scalar) => new Array<Scalar>(n).fill(value)
  const perTrial = (draw: () => Scalar) => Array.from({ length: n }, draw)
  const drawn = needsSeed(factor)
  if ('uniform' in factor) {
    const [low, high] = factor.uniform
    return drawn ? perTrial(() => random.uniform(low, high)) : constant(low)
  }
  if ('choice' in factor) {
    const cumulative: number[] = []
    let total = 0, last = 0
    weightsOf(factor).forEach((weight, i) => {
      total += weight
      cumulative.push(total)
      if (weight > 0) last = i
    })
    if (!drawn) return constant(factor.choice[last])
    return perTrial(() => {
      const at = random.fraction() * total
      const i = cumulative.findIndex((sum) => at < sum)
      // rounding can put the product at the total itself: the last value that can be drawn
      return factor.choice[i < 0 ? last : i]
    })
  }
  const { balancedShuffle: values, maxRun } = factor
  if (!drawn) return constant(values[0])
  if (maxRun !== undefined) return drawInRuns(values, maxRun, n, random, runBefore(maxRun))
  const list: Scalar[] = []
  while (list.length + values.length <= n) for (const value of values) list.push(value)
  const left = [...values]
  while (list.length < n) list.push(...left.splice(random.below(left.length), 1))
  return random.shuffle(list)
}

/**
 * The planned trials of a task, or null if it has no blocks: nothing is planned then, and the task
 * engine numbers the trials as they start. `seed` replaces the file's (ADR-0005 F8: the seed given
 * at session start). The table names the seed it was made from: null when neither gives one, which
 * is possible only when nothing is drawn at random.
 *
 * Throws a TrialsError for what no table can be made of: no seed, or one that is not an integer
 * from 0 to 2^53 - 1; a factor with nothing to draw from; more than MAX_PLANNED_TRIALS trials.
 */
export function expandTrials(trials: Trials | undefined, seed?: number): TrialTable | null {
  if (!trials?.blocks?.length) return null
  const { blocks } = trials
  const factors = Object.entries(trials.factors ?? {}).sort(byCharacterCode)
  for (const [id, factor] of factors) checkFactor(id, factor)
  const total = blocks.reduce((sum, block) => sum + block.trials, 0)
  if (!(total <= MAX_PLANNED_TRIALS)) {
    throw new TrialsError('TM105', '/blocks', `The blocks have ${total} trials; a session can plan at most `
      + `${MAX_PLANNED_TRIALS}.`)
  }
  const used = seed ?? trials.seed ?? null
  if (used !== null && !isSeed(used)) {
    throw new TrialsError('TM105', '/seed',
      `The seed must be an integer from 0 to ${MAX_SEED}, not ${String(used)}.`)
  }
  const drawn = factors.find(([, factor]) => needsSeed(factor))
  if (used === null && drawn) {
    throw new TrialsError('TM306', '',
      `The factor "${drawn[0]}" is drawn at random, so the trials need a seed.`)
  }
  const random = createSplitMix64(used ?? 0) // without a seed nothing is drawn from it

  const table: PlannedTrial[] = []
  for (const block of blocks) {
    const columns = factors.map(([id, factor]) =>
      [id, drawFactor(factor, block.trials, random, most => runOf(id, table, most))] as const)
    for (let i = 0; i < block.trials; i++) {
      table.push({
        trial: table.length + 1,
        block: block.id,
        params: { ...block.params },
        factors: Object.fromEntries(columns.map(([id, values]) => [id, values[i]])),
      })
    }
  }
  return { seed: used, trials: table }
}

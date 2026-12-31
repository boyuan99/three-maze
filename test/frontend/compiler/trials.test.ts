// The seeded trial table (src/compiler/trials.ts; ADR-0005 F8; plan item TS-12): the tables and
// hashes of an independent Python implementation of the documented order of draws
// (test/frontend/task/fixtures/make_vectors.py), balanced factors exact in every block, orders without
// long runs, weights, what draws nothing, the seeds, and what no table can be made of.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { hashJson } from '../../../src/compiler/hash.ts'
import type { PlannedTrial, TrialTable } from '../../../src/compiler/ir.ts'
import {
  expandTrials, MAX_PLANNED_TRIALS, needsOwnSeed, needsSeed, TrialsError,
} from '../../../src/compiler/trials.ts'
import { leastRun } from '../../../src/experiment/ranges.ts'
import type { Scalar, Trials } from '../../../src/experiment/types.ts'

interface TableVector {
  trials: Trials
  /** Of the planned trials: how many, the first twelve and the last. */
  count: number
  first: PlannedTrial[]
  last: PlannedTrial
  /** Of the whole table. */
  sha256: string
}
const vectors = readFileSync(new URL('../task/fixtures/splitmix64.json', import.meta.url), 'utf8')
const { tables }: { tables: Record<string, TableVector> } = JSON.parse(vectors)

const table = (trials: Trials, seed?: number) => expandTrials(trials, seed) as TrialTable
const column = (t: TrialTable, factor: string, block?: string): Scalar[] =>
  t.trials.filter((trial) => block === undefined || trial.block === block).map((trial) => trial.factors[factor])
/** How often each value comes, by its JSON text. */
function counts(values: Scalar[]): Record<string, number> {
  const result: Record<string, number> = {}
  for (const value of values) result[JSON.stringify(value)] = (result[JSON.stringify(value)] ?? 0) + 1
  return result
}

describe('the table of the independent implementation', () => {
  for (const [name, expected] of Object.entries(tables)) {
    it(`is this one, draw for draw: ${name}`, () => {
      const result = table(expected.trials)
      expect(result.trials).toHaveLength(expected.count)
      expect(result.trials.slice(0, expected.first.length)).toEqual(expected.first)
      expect(result.trials.at(-1)).toEqual(expected.last)
      expect(result.seed).toBe(expected.trials.seed)
      // the hash covers every trial; Python took it of its own canonical JSON
      expect(hashJson(result)).toBe(expected.sha256)
    })
  }

  it('comes out the same every time', () => {
    const { trials, sha256 } = tables.mixed
    const before = structuredClone(trials)
    const runs = [1, 2, 3].map(() => table(trials))
    expect(new Set(runs.map(hashJson))).toEqual(new Set([sha256]))
    expect(runs[1]).toEqual(runs[0])
    expect(trials).toEqual(before)
  })
})

describe('the order of draws', () => {
  const { trials } = tables.mixed

  it('does not depend on the order of keys in the file', () => {
    const reversed = Object.fromEntries(Object.entries(trials.factors!).reverse())
    expect(table({ ...trials, factors: reversed })).toEqual(table(trials))
  })

  it('takes the factors by character code: a capital letter before every small one', () => {
    // Texture draws first: alone in the file it gives the same first block
    const { Texture } = trials.factors!
    const alone = table({ ...trials, factors: { Texture } })
    expect(column(alone, 'Texture', 'early')).toEqual(column(table(trials), 'Texture', 'early'))
    // and iti, which comes after it, does not
    const { iti } = trials.factors!
    expect(column(table({ ...trials, factors: { iti } }), 'iti', 'early'))
      .not.toEqual(column(table(trials), 'iti', 'early'))
  })

  it('is not moved by a factor that needs no randomness', () => {
    const drawn = Object.fromEntries(Object.entries(trials.factors!).filter(([, factor]) => needsSeed(factor)))
    expect(Object.keys(drawn).sort()).toEqual(['Texture', 'iti', 'odour', 'side'])
    const without = table({ ...trials, factors: drawn })
    const all = table(trials)
    for (const id of Object.keys(drawn)) expect(column(without, id)).toEqual(column(all, id))
    expect(new Set(column(all, 'fixed'))).toEqual(new Set(['only']))
    expect(new Set(column(all, 'delay'))).toEqual(new Set([1.5]))
  })
})

describe('balancedShuffle', () => {
  it('gives every value floor(n / k) times or once more, in every block', () => {
    const values = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    for (let k = 1; k <= values.length; k++) {
      for (const n of [1, 2, 6, 7, 20, 61]) {
        const chosen = values.slice(0, k)
        const t = table({
          seed: 100 * k + n, factors: { f: { balancedShuffle: chosen } },
          blocks: [{ id: 'one', trials: n }, { id: 'two', trials: n + 1 }],
        })
        for (const [block, trials] of [['one', n], ['two', n + 1]] as const) {
          const found = counts(column(t, 'f', block))
          const each = chosen.map((value) => found[JSON.stringify(value)] ?? 0)
          const less = Math.floor(trials / k), more = trials % k
          expect(each.filter((c) => c === less + 1), `${trials} trials of ${k} values`).toHaveLength(more)
          expect(each.filter((c) => c === less)).toHaveLength(k - more)
        }
      }
    }
  })

  it('counts a value that is listed twice twice: exactly one probe trial in ten', () => {
    const t = table(tables.probes.trials)
    expect(counts(column(t, 'probe', 'main'))).toEqual({ true: 10, false: 90 })
    const tail = counts(column(t, 'probe', 'tail'))
    expect([2, 3]).toContain(tail.true)
    expect(tail.true + tail.false).toBe(25)
  })

  it('mixes the order and draws the trials left over from all values', () => {
    const extra = new Set<Scalar>()
    const orders = new Set<string>()
    for (let seed = 0; seed < 200; seed++) {
      const values = column(table({
        seed, factors: { f: { balancedShuffle: ['a', 'b', 'c'] } }, blocks: [{ id: 'b', trials: 4 }],
      }), 'f')
      for (const [value, n] of Object.entries(counts(values))) if (n === 2) extra.add(value)
      orders.add(values.join(''))
    }
    expect(extra).toEqual(new Set(['"a"', '"b"', '"c"']))
    expect(orders.size).toBe(36) // 3 values that can come twice, times 4! / 2! orders
  })
})

describe('balancedShuffle with maxRun', () => {
  const blocksOf = (...sizes: number[]) => sizes.map((trials, i) => ({ id: `b${i}`, trials }))
  const drawn = (seed: number, balancedShuffle: Scalar[], maxRun: number, sizes: number[]) =>
    table({ seed, factors: { f: { balancedShuffle, maxRun } }, blocks: blocksOf(...sizes) })
  const longestRun = (values: Scalar[]) => {
    let run = 0
    return Math.max(...values.map((value, i) => (run = value === values[i - 1] ? run + 1 : 1)))
  }
  const LISTS: Scalar[][] = [
    ['left', 'right'], ['a', 'b', 'c'], [true, false, false, false], [1, 1, 2, 3], ['x', 'x', 'y', 'y', 'y'], [1, true, '1'],
  ]
  // One or two trials, a part of the list, exactly the list and many times the list, one behind the other
  const SIZES = [20, 1, 1, 3, 4, 2, 61, 1, 5]

  it.each(LISTS.flatMap(values => [0, 1, 2].map(more => [values, leastRun(values) + more] as const)))(
    '%j, %i in a row: no more, also from block to block, and each as often as without', (values, maxRun) => {
      const longest = new Set<number>()
      for (let seed = 0; seed < 60; seed++) {
        const t = drawn(seed, values, maxRun, SIZES)
        longest.add(longestRun(column(t, 'f')))
        for (const [i, n] of SIZES.entries()) {
          const found = counts(column(t, 'f', `b${i}`)), listed = counts(values)
          for (const [value, times] of Object.entries(listed)) {
            const least = times * Math.floor(n / values.length)
            expect(found[value] ?? 0).toBeGreaterThanOrEqual(least)
            expect(found[value] ?? 0).toBeLessThanOrEqual(least + times)
          }
          expect(column(t, 'f', `b${i}`)).toHaveLength(n)
        }
      }
      // As many as are allowed do come
      expect(Math.max(...longest)).toBe(maxRun)
    })

  it.each<[values: string, maxRun: number, sizes: number[]]>([
    ['ab', 2, [6]], ['ab', 1, [1, 3, 2]], ['aab', 2, [2, 4]], ['abc', 1, [4, 2]],
  ])('lets every order come that is allowed: of %s with %i in a row, in blocks of %j', (values, maxRun, sizes) => {
    const list = [...values], kinds = [...new Set(list)]
    /** Whether a block of an order has each value as often as the shuffle would give it. */
    const isEven = (block: string[]) => kinds.every((kind) => {
      const times = list.filter(value => value === kind).length, least = times * Math.floor(block.length / list.length)
      const count = block.filter(value => value === kind).length
      return count >= least && count <= least + times
    })
    let allowed: string[][] = [[]]
    for (const size of sizes) {
      for (let i = 0; i < size; i++) allowed = allowed.flatMap(order => kinds.map(kind => [...order, kind]))
      allowed = allowed.filter(order => longestRun(order) <= maxRun && isEven(order.slice(-size)))
    }
    const met = new Set<string>()
    for (let seed = 0; seed < 3000; seed++) met.add(column(drawn(seed, list, maxRun, sizes), 'f').join(''))
    expect([...met].sort()).toEqual(allowed.map(order => order.join('')).sort())
  })

  it('takes a run on into the next block', () => {
    // Of the first block every order can come. In each of the others the only trial has to be another value
    for (let seed = 0; seed < 50; seed++) {
      const [first, ...others] = column(drawn(seed, ['a', 'b'], 1, [1, 1, 1, 1, 1]), 'f')
      expect(others).toEqual(first === 'a' ? ['b', 'a', 'b', 'a'] : ['a', 'b', 'a', 'b'])
    }
  })

  it('says how long a run of a list has to be at least', () => {
    const least = (text: string) => leastRun([...text])
    expect(['ab', 'aab', 'aabb', 'aaab', 'aaabb', 'abcd', 'aaaabcd', 'a', 'aa'].map(least))
      .toEqual([1, 2, 1, 3, 2, 1, 2, Infinity, Infinity])
  })
})

describe('choice and uniform', () => {
  const many = (factor: NonNullable<Trials['factors']>[string]) =>
    column(table({ seed: 5, factors: { f: factor }, blocks: [{ id: 'b', trials: 20_000 }] }), 'f')

  it('draws the values as often as their weights say, and one of weight 0 never', () => {
    const found = counts(many({ choice: ['a', 'b', 'never', 'c'], weights: [1, 2.5, 0, 0.5] }))
    expect(found['"never"']).toBeUndefined()
    // the standard deviation of each count is at most 71
    expect(Math.abs(found['"a"'] - 5000)).toBeLessThan(300)
    expect(Math.abs(found['"b"'] - 12_500)).toBeLessThan(300)
    expect(Math.abs(found['"c"'] - 2500)).toBeLessThan(300)
  })

  it('treats a choice without weights as one with equal weights', () => {
    const choice = [1, 2, 3, 4, 5]
    expect(many({ choice })).toEqual(many({ choice, weights: [1, 1, 1, 1, 1] }))
    for (const n of Object.values(counts(many({ choice })))) expect(Math.abs(n - 4000)).toBeLessThan(300)
  })

  it('draws numbers from low up to high', () => {
    const drawn = many({ uniform: [-1, 3] }) as number[]
    expect(Math.min(...drawn)).toBeGreaterThanOrEqual(-1)
    expect(Math.max(...drawn)).toBeLessThan(3)
    expect(drawn.reduce((sum, x) => sum + x, 0) / drawn.length).toBeCloseTo(1, 1)
    expect(drawn.filter((x) => x < 0).length / drawn.length).toBeCloseTo(0.25, 1)
  })
})

describe('blocks, parameters and seeds', () => {
  const blocks = [{ id: 'a', trials: 2, params: { rule: 'any' } }, { id: 'b', trials: 1 }]

  it('numbers the trials through the blocks and copies the parameters', () => {
    const source: Trials = { blocks }
    const t = table(source)
    expect(t).toEqual({
      seed: null,
      trials: [
        { trial: 1, block: 'a', params: { rule: 'any' }, factors: {} },
        { trial: 2, block: 'a', params: { rule: 'any' }, factors: {} },
        { trial: 3, block: 'b', params: {}, factors: {} },
      ],
    })
    t.trials[0].params.rule = 'changed'
    expect(blocks[0].params).toEqual({ rule: 'any' })
    expect(t.trials[1].params).toEqual({ rule: 'any' })
  })

  it('plans nothing without blocks', () => {
    const factors: Trials['factors'] = { f: { choice: [1, 2] } }
    const none: Array<Trials | undefined> = [undefined, {}, { seed: 1 }, { blocks: [] }, { seed: 1, factors }]
    for (const trials of none) expect(expandTrials(trials)).toBeNull()
  })

  it('takes the seed of the session instead of the one in the file, and names the one it used', () => {
    const factors = { f: { uniform: [0, 1] as [number, number] } }
    const file: Trials = { seed: 1, factors, blocks }
    expect(table(file, 2)).toEqual(table({ seed: 2, factors, blocks }))
    expect(table(file, 2)).not.toEqual(table(file))
    expect(table(file, 0).seed).toBe(0)
    expect(table({ factors, blocks }, 7)).toEqual(table({ seed: 7, factors, blocks }))
    // recorded also when nothing is drawn
    expect(table({ seed: 3, blocks }).seed).toBe(3)
  })

  it('asks for a seed of its own for every session where the file wants one and something is drawn', () => {
    const drawn = { f: { balancedShuffle: ['a', 'b'] } }, fixed = { f: { balancedShuffle: ['a'] } }
    expect(needsOwnSeed({ seed: 1, seedPerSession: true, factors: drawn, blocks })).toBe(true)
    expect(needsOwnSeed({ seed: 1, seedPerSession: true, factors: fixed, blocks })).toBe(false)
    for (const other of [undefined, {}, { seedPerSession: true, blocks }, { seed: 1, factors: drawn, blocks },
      { seed: 1, seedPerSession: false, factors: drawn, blocks }]) expect(needsOwnSeed(other)).toBe(false)
    // The wish alone changes no trial: whoever gives no seed gets those of the file
    expect(table({ seed: 1, seedPerSession: true, factors: drawn, blocks })).toEqual(table({ seed: 1, factors: drawn, blocks }))
  })
})

describe('what no table can be made of', () => {
  const blocks = [{ id: 'b', trials: 3 }]
  const refusal = (trials: Trials, seed?: number) => {
    try {
      expandTrials(trials, seed)
    } catch (error) {
      expect(error).toBeInstanceOf(TrialsError)
      const { code, pointer, message } = error as TrialsError
      return { code, pointer, message }
    }
    throw new Error('no error')
  }

  it('is a random factor without a seed; one that draws nothing needs none', () => {
    expect(refusal({ factors: { iti: { uniform: [1, 2] } }, blocks })).toEqual({
      code: 'TM306', pointer: '', message: 'The factor "iti" is drawn at random, so the trials need a seed.',
    })
    const constant: Trials = {
      factors: {
        a: { uniform: [2, 2] }, b: { choice: ['x'] }, c: { choice: ['x', 'y'], weights: [0, 1] },
        d: { balancedShuffle: [true] },
      },
      blocks,
    }
    expect(table(constant).seed).toBeNull()
    expect(table(constant).trials[2].factors).toEqual({ a: 2, b: 'x', c: 'y', d: true })
  })

  it('is a seed that is not an integer from 0 to 2^53 - 1', () => {
    const factors = { f: { choice: [1, 2] } }
    for (const seed of [-1, 1.5, 2 ** 53]) {
      expect(refusal({ seed, factors, blocks })).toMatchObject({ code: 'TM105', pointer: '/seed' })
      expect(refusal({ seed: 1, factors, blocks }, seed)).toMatchObject({ code: 'TM105', pointer: '/seed' })
    }
  })

  it('is a factor with nothing to draw from', () => {
    const at = (factor: NonNullable<Trials['factors']>[string]) => {
      const { code, pointer } = refusal({ seed: 1, factors: { f: factor }, blocks })
      return `${code} ${pointer}`
    }
    expect(at({ choice: ['a', 'b'], weights: [1] })).toBe('TM405 /factors/f/weights')
    expect(at({ choice: ['a', 'b'], weights: [0, 0] })).toBe('TM405 /factors/f/weights')
    expect(at({ choice: ['a', 'b'], weights: [2, -1] })).toBe('TM405 /factors/f/weights')
    expect(at({ choice: [] })).toBe('TM105 /factors/f/choice')
    expect(at({ balancedShuffle: [] })).toBe('TM105 /factors/f/balancedShuffle')
    for (const wish of [{ balancedShuffle: ['a', 'a', 'b'], maxRun: 1 }, { balancedShuffle: ['a'], maxRun: 9 },
      { balancedShuffle: ['a', 'b'], maxRun: 0 }, { balancedShuffle: ['a', 'b'], maxRun: 1.5 }]) {
      expect(at(wish)).toBe('TM405 /factors/f/maxRun')
    }
    expect(at({ uniform: [4, 2] })).toBe('TM405 /factors/f/uniform')
  })

  it('is a number of trials that no session has', () => {
    const half = MAX_PLANNED_TRIALS / 2
    const t = table({ blocks: [{ id: 'a', trials: half }, { id: 'b', trials: half }] })
    expect(t.trials).toHaveLength(MAX_PLANNED_TRIALS)
    expect(refusal({ blocks: [{ id: 'a', trials: half }, { id: 'b', trials: half + 1 }] }))
      .toMatchObject({ code: 'TM105', pointer: '/blocks' })
    // at once, before a table is made for it
    expect(refusal({ blocks: [{ id: 'a', trials: Number.MAX_SAFE_INTEGER }] })).toMatchObject({ code: 'TM105' })
  })
})

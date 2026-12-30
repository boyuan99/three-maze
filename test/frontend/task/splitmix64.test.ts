// The generator of the trial table (src/compiler/splitmix64.ts; ADR-0005 F8, Validation 4; plan item
// TS-12) against fixtures/splitmix64.json, which an independent Python implementation wrote
// (fixtures/make_vectors.py).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { createSplitMix64, isSeed, MAX_SEED } from '../../../src/compiler/splitmix64.ts'

interface GeneratorVectors {
  seed: number
  next: string[]
  fraction: number[]
  uniform: Array<{ a: number, b: number, values: number[] }>
  below: Array<{ n: number, values: number[] }>
  shuffle: number[]
}
const vectors = JSON.parse(readFileSync(new URL('fixtures/splitmix64.json', import.meta.url), 'utf8')) as {
  generator: GeneratorVectors[]
  rejection: { seed: number, n: number, rejected: string, values: number[] }
}

const times = <T>(n: number, draw: () => T) => Array.from({ length: n }, draw)

describe('SplitMix64', () => {
  it('gives the outputs of the reference code for seed 0', () => {
    const random = createSplitMix64(0)
    expect(times(5, random.next)).toEqual([
      0xE220A8397B1DCDAFn, 0x6E789E6AA1B965F4n, 0x06C45D188009454Fn, 0xF88BB8A8724C81ECn, 0x1B39896A51A8749Bn,
    ])
  })

  it('gives the outputs and the derived draws of the Python implementation', () => {
    expect(vectors.generator.map((v) => v.seed)).toEqual([0, 1234567, MAX_SEED])
    for (const v of vectors.generator) {
      expect(times(v.next.length, createSplitMix64(v.seed).next).map(String)).toEqual(v.next)
      expect(times(v.fraction.length, createSplitMix64(v.seed).fraction)).toEqual(v.fraction)
      for (const { a, b, values } of v.uniform) {
        const random = createSplitMix64(v.seed)
        expect(times(values.length, () => random.uniform(a, b))).toEqual(values)
      }
      for (const { n, values } of v.below) {
        const random = createSplitMix64(v.seed)
        expect(times(values.length, () => random.below(n)), `below(${n})`).toEqual(values)
      }
      expect(createSplitMix64(v.seed).shuffle(times(20, () => 0).map((_, i) => i))).toEqual(v.shuffle)
    }
  })

  it('draws again where a remainder would favour the small numbers', () => {
    // n was chosen so that the outputs from 2^64 - (2^64 mod n) up, 1 in 2,049, are rejected; the
    // first output of this seed is one of them
    const { seed, n, rejected, values } = vectors.rejection
    expect(createSplitMix64(seed).next().toString()).toBe(rejected)
    expect(BigInt(rejected)).toBeGreaterThanOrEqual(2n ** 64n - (2n ** 64n % BigInt(n)))
    const random = createSplitMix64(seed)
    expect(times(values.length, () => random.below(n))).toEqual(values)
    expect(values[0]).not.toBe(Number(BigInt(rejected) % BigInt(n)))
  })

  it('keeps every draw in its range', () => {
    const random = createSplitMix64(42)
    for (const u of times(2000, random.fraction)) expect(u >= 0 && u < 1).toBe(true)
    for (const n of [1, 2, 7, 2 ** 53]) {
      for (const k of times(500, () => random.below(n))) {
        expect(Number.isInteger(k) && k >= 0 && k < n).toBe(true)
      }
    }
    expect(new Set(times(200, () => random.below(7)))).toEqual(new Set([0, 1, 2, 3, 4, 5, 6]))
  })

  it('shuffles a copy, every order equally often', () => {
    const random = createSplitMix64(7)
    const list = ['a', 'b', 'c']
    const counts = new Map<string, number>()
    for (let i = 0; i < 60_000; i++) {
      const order = random.shuffle(list).join('')
      counts.set(order, (counts.get(order) ?? 0) + 1)
    }
    expect(list).toEqual(['a', 'b', 'c'])
    expect(counts.size).toBe(6)
    // 10,000 expected of each; the standard deviation is 91
    for (const n of counts.values()) expect(Math.abs(n - 10_000)).toBeLessThan(400)
    expect(random.shuffle([])).toEqual([])
  })

  it('refuses a seed that is not an integer from 0 to 2^53 - 1, and an empty range', () => {
    for (const seed of [-1, 0.5, 2 ** 53, Number.NaN, '1' as never]) {
      expect(isSeed(seed)).toBe(false)
      expect(() => createSplitMix64(seed)).toThrow(/seed must be an integer from 0 to 9007199254740991/)
    }
    expect(isSeed(MAX_SEED)).toBe(true)
    for (const n of [0, -3, 1.5, 2 ** 53 + 2]) {
      expect(() => createSplitMix64(1).below(n)).toThrow(/below\(n\) needs an integer/)
    }
  })
})

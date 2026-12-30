// SplitMix64, the random generator of the experiment format (ADR-0005 F8; plan item TS-12). The
// compiler expands a task's trial table with it (./trials.ts), and phase 2's code tasks draw
// their ctx.rng from the same generator in Python. So the draws derived from it are defined here
// step by step, with 64-bit integers (BigInt, as Python's int) and IEEE-754 double precision, which
// both languages compute alike; Math.random cannot be seeded and is never used in a task.
//
// The published test vectors, made with an independent Python implementation, are in
// test/frontend/task/fixtures/splitmix64.json.

const MASK = 0xffff_ffff_ffff_ffffn
const TWO_64 = 1n << 64n
const GAMMA = 0x9e37_79b9_7f4a_7c15n
const MIX_1 = 0xbf58_476d_1ce4_e5b9n
const MIX_2 = 0x94d0_49bb_1331_11ebn

/** The largest seed, 2^53 - 1: the integers a JavaScript number holds exactly (F8). */
export const MAX_SEED = Number.MAX_SAFE_INTEGER

/** Whether a value is a seed: an integer from 0 to MAX_SEED. */
export const isSeed = (value: unknown): value is number =>
  Number.isSafeInteger(value) && (value as number) >= 0

export interface SplitMix64 {
  /** The next output: an integer from 0 to 2^64 - 1. Every draw below takes its randomness here. */
  next(): bigint
  /** One output x as the fraction (x >> 11) * 2^-53, in [0, 1). */
  fraction(): number
  /** a + (b - a) * fraction(), in double precision. One output. */
  uniform(a: number, b: number): number
  /**
   * An integer from 0 to n - 1, all equally likely, for n from 1 to 2^53: outputs x are drawn until
   * one is below 2^64 - (2^64 mod n), and x mod n is returned. One output in almost every case.
   */
  below(n: number): number
  /**
   * A shuffled copy, every order equally likely: Fisher-Yates from the last position i down to 1,
   * swapping position i with position below(i + 1). A list of n items takes n - 1 draws of below().
   */
  shuffle<T>(list: readonly T[]): T[]
}

/** A generator whose initial state is `seed` (F8); equal seeds give equal draws, everywhere. */
export function createSplitMix64(seed: number): SplitMix64 {
  if (!isSeed(seed)) {
    throw new RangeError(`the seed must be an integer from 0 to ${MAX_SEED} (got ${String(seed)})`)
  }
  let state = BigInt(seed)

  function next(): bigint {
    state = (state + GAMMA) & MASK
    let z = state
    z = ((z ^ (z >> 30n)) * MIX_1) & MASK
    z = ((z ^ (z >> 27n)) * MIX_2) & MASK
    return z ^ (z >> 31n)
  }

  // At most 53 bits are left after the shift, so the conversion and the scaling are exact
  const fraction = () => Number(next() >> 11n) * 2 ** -53

  const uniform = (a: number, b: number) => a + (b - a) * fraction()

  function below(n: number): number {
    if (!Number.isInteger(n) || n < 1 || n > 2 ** 53) {
      throw new RangeError(`below(n) needs an integer n from 1 to 2^53 (got ${String(n)})`)
    }
    const range = BigInt(n)
    const limit = TWO_64 - (TWO_64 % range)
    let x = next()
    while (x >= limit) x = next()
    return Number(x % range)
  }

  function shuffle<T>(list: readonly T[]): T[] {
    const copy = [...list]
    for (let i = copy.length - 1; i > 0; i--) {
      const j = below(i + 1)
      const item = copy[i]
      copy[i] = copy[j]
      copy[j] = item
    }
    return copy
  }

  return { next, fraction, uniform, below, shuffle }
}

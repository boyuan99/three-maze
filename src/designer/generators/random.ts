// Seeded random numbers for what the designer makes up: grid mazes, dots, noise. The same seed gives
// the same maze and the same image on every machine, so a file made here can be made again.
//
// This is mulberry32, a 32-bit generator in integer arithmetic (Math.imul, shifts), fast enough to
// redraw a pattern while a slider moves. It is not the generator of an experiment's trial table:
// that is SplitMix64 (ADR-0005 F8), which the compiler and Python share. What is drawn here is
// written to the file as walls and pixels, so nobody has to draw it again.

export interface Random {
  /** The next 32 random bits, as an integer from 0 to 2^32 - 1. */
  bits(): number
  /** A number in [0, 1), a multiple of 2^-32. */
  fraction(): number
  /** An integer from 0 to n - 1, every one equally likely; n from 1 to 2^32. */
  below(n: number): number
  /** The list in random order (Fisher-Yates, in place). */
  shuffle<T>(list: T[]): T[]
}

/** The seeds a generator tells apart: integers from 0 to 2^32 - 1. */
export const MAX_SEED = 0xffff_ffff

export function createRandom(seed: number): Random {
  if (!Number.isInteger(seed) || seed < 0 || seed > MAX_SEED) {
    throw new RangeError(`a seed is an integer from 0 to ${MAX_SEED} (got ${seed})`)
  }
  let state = seed
  const bits = () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return (t ^ (t >>> 14)) >>> 0
  }
  const below = (n: number) => {
    if (!Number.isInteger(n) || n < 1 || n > 2 ** 32) {
      throw new RangeError(`below(n) needs an integer from 1 to 2^32 (got ${n})`)
    }
    // Draws from the last, incomplete run of n values are thrown away, so that no value is favoured
    const limit = 2 ** 32 - (2 ** 32 % n)
    let x = bits()
    while (x >= limit) x = bits()
    return x % n
  }
  return {
    bits,
    fraction: () => bits() / 2 ** 32,
    below,
    shuffle<T>(list: T[]): T[] {
      for (let i = list.length - 1; i > 0; i--) {
        const j = below(i + 1)
        const item = list[i]!
        list[i] = list[j]!
        list[j] = item
      }
      return list
    },
  }
}

// What the comparisons of a guard mean: written down once, for the task engine that decides them
// (src/task/engine.ts) and for the checks that know the outcome beforehand (./places.ts).
import type { Comparison, Scalar } from './types.ts'

const between = (compare: (a: number, b: number) => boolean) => (a: Scalar, b: Scalar): boolean =>
  typeof a === 'number' && typeof b === 'number' && compare(a, b)

/** Equal means the same type and value; an order holds between two numbers only. */
export const COMPARE: Readonly<Record<Comparison, (a: Scalar, b: Scalar) => boolean>> = {
  eq: (a, b) => a === b,
  ne: (a, b) => a !== b,
  lt: between((a, b) => a < b),
  le: between((a, b) => a <= b),
  gt: between((a, b) => a > b),
  ge: between((a, b) => a >= b),
}

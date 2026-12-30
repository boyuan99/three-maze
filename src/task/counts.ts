// The variables that count over the last trials by themselves (src/experiment/types.ts, TrialCount): which trials
// one still looks back on, and what number they make. The engine (./engine.ts) takes in every trial as it is
// ended; the walker of the scene designer asks beforehand what a trial would make of the number
// (src/designer/walk/prospects.ts).
import type { CompiledVariable } from '../compiler/ir.ts'
import type { Id } from '../experiment/types.ts'

/** The trials that a count looks back on, the last one last: whether each ended with an outcome that it counts. */
export type Counted = readonly boolean[]

/** The same when one more trial has ended. */
export function takeIn(
  { countOf, inLast, among }: NonNullable<CompiledVariable['count']>, trials: Counted, outcome: Id,
): Counted {
  if (among && !among.includes(outcome)) return trials
  return [...trials, countOf.includes(outcome)].slice(-inLast)
}

export const numberOf = (trials: Counted): number => trials.filter(Boolean).length

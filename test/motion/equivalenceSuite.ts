// What the fast tier's mover.equivalence.*.test.ts files share: they run the TypeScript hover mover
// (src/motion/mover.ts), driven through the motion core, against the vendored reference mover
// (reference/lib/hover.mjs, U+RS at top 4.15) on Rapier 0.14.0, for samples without rotation: every
// sample's pose must be identical bit for bit, and so must every counter (./equivalence.ts).
// Several files, so that the test runner spreads them over its workers. Samples with rotation are
// ADR-0001 Validation 1-5's business (validation/). The full tier repeats this on the whole wall
// study, longer soaks and more directed runs (full/mover.{walls,seams,rooms}.test.ts).
import { describe, expect, it } from 'vitest'
import { RAPIER_VERSION } from './reference/lib/rapier.mjs'
import { compareAll, differences, totals } from './equivalence.ts'
import type { Run, RunResult } from './equivalence.ts'

/**
 * Compares the runs of each group, then the sums over all of them with `expected`: runs, samples
 * and counters (src/motion/mover.ts HoverStats), so that no case, and no branch of the mover the
 * cases are there for, is lost unnoticed. No case of the fast tier reaches a floor over 0.3 higher
 * under the ground ray (rayHigh: at a step the controller meets the step's side first) or a guard
 * undo (reverts), which the full tier reaches on an uncapped 1,200-unit thin wall.
 */
export function equivalenceTests(
  groups: Array<[title: string, runs: () => Run[]]>, expected: Record<string, number>,
) {
  describe('hover mover against the vendored reference (fast tier)', () => {
    const all: RunResult[] = []

    it('runs on Rapier 0.14.0, the build the reference was validated on', () => {
      expect(RAPIER_VERSION).toBe('0.14.0')
    })

    it.each(groups)('gives identical poses and counters: %s', async (_, runs) => {
      const results = await compareAll(runs())
      all.push(...results)
      expect(differences(results)).toEqual([])
    }, 300_000)

    it('compared every case, and reached the branches of the mover the cases are there for', () => {
      const samples = all.reduce((n, r) => n + r.samples, 0)
      expect({ runs: all.length, samples, ...totals(all) })
        .toMatchObject({ rayHigh: 0, reverts: 0, ...expected })
    })
  })
}

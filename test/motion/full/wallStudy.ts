// What mover.walls.test.ts and mover.seams.test.ts share: the TypeScript hover mover
// (src/motion/mover.ts, through the motion core) against the vendored reference on the inputs of the
// whole vertical-wall study t3 (reference/t3_walls.mjs), built by test/motion/equivalence.ts. Every
// sample's pose and every counter must be identical. Two files, so that they run side by side.
import { expect, it } from 'vitest'
import { RAPIER_VERSION } from '../reference/lib/rapier.mjs'
import { compareAll, differences, totals } from '../equivalence.ts'
import type { Run } from '../equivalence.ts'

/** Per file: runs, guard undos, recoveries, and recoveries that came out clear. */
const TOTALS = { walls: [1546, 7187, 3351, 382], seams: [115, 0, 1, 1] }

export function wallStudyTest(part: keyof typeof TOTALS, sections: string, runs: () => Run[]) {
  it(`t3, ${sections}: identical poses and counters, and the archived undo totals`, async () => {
    expect(RAPIER_VERSION).toBe('0.14.0')
    const results = await compareAll(runs())
    expect(differences(results)).toEqual([])
    const t = totals(results)
    expect([results.length, t.reverts, t.recoveries, t.recoverOk]).toEqual(TOTALS[part])
    // archive/t3_walls_top415_out.txt, last line: "U+RS 2 / 1661 ... guard reverts 7187
    // recoveries 3352 (383)". No t3 run leaves the floor, so the whole-µs dt changes nothing.
    expect(TOTALS.walls.map((n, i) => n + TOTALS.seams[i])).toEqual([1661, 7187, 3352, 383])
  })
}

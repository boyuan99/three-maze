// Fast tier: the hover mover against the vendored reference on long walls, a T-junction, a corner
// and wedges (test/motion/equivalenceSuite.ts).
import { longWallRuns, seamRuns, viaManifest } from '../equivalence.ts'
import { equivalenceTests } from '../equivalenceSuite.ts'

// the T-junction, and the corner and wedges at 30 units/s (at 20/s an agent wedged into the
// 30-degree wedge costs about 10 ms per sample: full tier)
const seams = () => seamRuns().filter((r) => /^S3b |^S3c .*120\/s v30$/.test(r.name))

equivalenceTests([
  ['long walls: t3 S1, 200-unit wall split into 40-unit pieces and a 400-unit wall in one piece',
    () => [...longWallRuns(200, 40), ...longWallRuns(400, 0)]],
  ['in worlds built by instantiate() from a collider manifest: long walls, a T-junction, a corner '
    + 'and wedges', () => [...longWallRuns(200, 40), ...seams()].map(viaManifest)],
], {
  runs: 59, samples: 35_940, incl: 78_347, itCap: 21,
  // the six recoveries of the uncapped 400-unit wall (archived S1 row, reference.test.mjs)
  recoveries: 6, recoverOk: 6,
})

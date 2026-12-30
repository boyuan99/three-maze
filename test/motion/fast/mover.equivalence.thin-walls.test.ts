// Fast tier: the hover mover against the vendored reference at a thin wall (t3 S2), 0.1 thick and
// 400 units long in 40-unit pieces, hit head-on (test/motion/equivalenceSuite.ts). 10 of these 20
// runs change if the agent's own collider is in Rapier's query tree (src/motion/mover.ts), which no
// other case of the fast tier shows.
import { thinWallRuns, withZoneSwitch } from '../equivalence.ts'
import { equivalenceTests } from '../equivalenceSuite.ts'

const thin = () => thinWallRuns([400]).filter((r) => /split 40 141@20 90 deg/.test(r.name))

equivalenceTests([
  ['a thin wall hit at 7.05 units per sample (141 units/s at 20/s) from 20 start phases', thin],
  ['the same after a zone was switched, which refreshes the scene queries while the agent is in '
    + 'the world', () => thin().map(withZoneSwitch)],
], { runs: 40, samples: 132, incl: 2054 })

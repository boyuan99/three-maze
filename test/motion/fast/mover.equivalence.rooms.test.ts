// Fast tier: the hover mover against the vendored reference in the soak rooms and at inclined and
// round shapes, steps, a drop and falls (test/motion/equivalenceSuite.ts).
import { inclinedRuns, roundRuns, soakRuns, viaManifest } from '../equivalence.ts'
import { equivalenceTests } from '../equivalenceSuite.ts'

// balls and cylinders from a collider manifest: t2's balls and dome, the fall onto t5's ball, balls
// of radius 25 and 60, the lying and upright cylinders
const balls = () => inclinedRuns().filter((r) => /^t2 (ball|dome) |^t5d onto R4 ball/.test(r.name))

equivalenceTests([
  ['both soak rooms: vertical walls, and with the inclined additions (10 s per rate)',
    () => [...soakRuns(false, [20, 120, 250], [1], 10), ...soakRuns(true, [20, 120, 250], [7], 10)]],
  ['inclined faces, balls, cones, steps, a drop and falls onto steep faces', () => inclinedRuns()],
  ['in worlds built by instantiate(): balls of radius 3, 4, 10, 25 and 60, a dome, a cylinder '
    + 'lying on the floor and upright cylinders of radius 0.5-20 run into head-on',
  () => [...balls(), ...roundRuns()].map(viaManifest)],
], {
  runs: 205, samples: 30_128, incl: 48_284, itCap: 7, raySteep: 794, raySlides: 794, airIncl: 60,
  airClip: 6, fallStarts: 25, lands: 20,
})

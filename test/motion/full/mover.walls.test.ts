// Full tier: the TypeScript hover mover against the vendored reference on the long, thin and trimesh
// walls of the vertical-wall study t3 (test/motion/full/wallStudy.ts). The thin walls include the
// uncapped 1,200-unit wall, where the guard undoes moves, so this compares the undo path too, which
// the fast tier never reaches.
import { longWallRuns, thinWallRuns, trimeshWallRuns } from '../equivalence.ts'
import { wallStudyTest } from './wallStudy.ts'

wallStudyTest('walls', 'long, thin and trimesh walls (S1, S2, S3g)', () => [
  ...[200, 400, 600].flatMap((L) => [0, 40].flatMap((split) => longWallRuns(L, split))),
  ...thinWallRuns(), ...trimeshWallRuns(),
])

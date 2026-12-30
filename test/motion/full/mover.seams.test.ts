// Full tier: the TypeScript hover mover against the vendored reference on the seams, the T-junction,
// the corner and the wedges of the vertical-wall study t3 (test/motion/full/wallStudy.ts).
import { seamRuns } from '../equivalence.ts'
import { wallStudyTest } from './wallStudy.ts'

wallStudyTest('seams', 'seams, a T-junction, a corner and wedges (S3a-S3e)', seamRuns)

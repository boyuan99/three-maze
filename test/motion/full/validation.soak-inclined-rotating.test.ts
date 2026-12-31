// Full tier: ADR-0001 Validation 5, the inclined soak room on the rotating stream, at 20
// and 120 samples/s (test/motion/validation/soakSuite.ts, test/motion/validation/soaks.ts).
import { soakTests } from '../validation/soakSuite.ts'

soakTests('inclined', 'rotating', [20, 120])

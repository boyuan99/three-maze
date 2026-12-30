// What the scene checks need to know about a rig (ADR-0005 F2: rig facts stay out of the experiment
// file): the eye height, the fastest running speed and the sample period of a rig file
// (docs/rig-file-v1.md, motion.eyeHeight, motion.maxSpeed and the motion device's periodUs), and the
// limits that follow from them and from the agent's body (ADR-0001 R1 and R3; every limit with its
// reason in docs/movement-and-collision-limits.md). One place, so that the walkable map, the checks
// and their messages cannot disagree about a number. Lengths in cm, times in seconds.
import { RADIUS, SKIN, STEP_HEIGHT, TOP_ABOVE_EYE } from '../../motion/agent.ts'
import { ZONE_POINT_HEIGHT } from '../../motion/zones.ts'
import { tidy } from '../../ui/numbers.ts'

/** The values a rig file sets. */
export interface RigValues {
  /** Eye above the feet; 3.7 is the only height ADR-0001's validation covers. */
  eyeHeight: number
  /** The fastest running speed the checks assume, cm/s. Not a clamp. */
  maxSpeed: number
  /** Time between two device samples, s. */
  samplePeriodS: number
}

export interface RigFacts extends RigValues {
  /** Radius of the agent's body, an upright cylinder. */
  radius: number
  /** The closest the agent's axis comes to a wall: the radius, and the skin the mover keeps to every surface. */
  reach: number
  /** The narrowest passage the agent fits through: twice the reach. */
  narrowest: number
  /** The body starts this far above the feet and ends at `bodyTop`. */
  bodyBottom: number
  bodyTop: number
  /** The agent cannot pass under anything lower than this above its feet: body top and skin. */
  headroom: number
  /** The highest step the agent climbs: body bottom less skin. A step of 0.29 blocks. */
  step: number
  /** The deepest step down that is not a fall: the ground ray's reach below the feet (ADR-0001 R4). */
  stepDown: number
  /** Height above the feet of the point that decides whether the agent is in a zone (ADR-0001 R1). */
  zonePoint: number
  /** The farthest the agent moves between two samples: a thinner zone can be skipped. */
  thinnestZone: number
}

/**
 * The facts for a rig's values. The defaults are what holds unless a rig says otherwise
 * (docs/movement-and-collision-limits.md, docs/rig-file-v1.md).
 */
export function rigFacts({ eyeHeight = 3.7, maxSpeed = 141, samplePeriodS = 0.05 }: Partial<RigValues> = {}): RigFacts {
  for (const [name, value] of Object.entries({ eyeHeight, maxSpeed, samplePeriodS })) {
    if (Number.isFinite(value) && value > 0) continue
    throw new TypeError(`rig: ${name} must be greater than 0 (got ${value})`)
  }
  // Without the binary residue of the sums: 3.7 + 0.45 is 4.15
  return {
    eyeHeight,
    maxSpeed,
    samplePeriodS,
    radius: RADIUS,
    reach: tidy(RADIUS + SKIN, 9),
    narrowest: tidy(2 * (RADIUS + SKIN), 9),
    bodyBottom: STEP_HEIGHT,
    bodyTop: tidy(eyeHeight + TOP_ABOVE_EYE, 9),
    headroom: tidy(eyeHeight + TOP_ABOVE_EYE + SKIN, 9),
    step: tidy(STEP_HEIGHT - SKIN, 9),
    stepDown: STEP_HEIGHT,
    zonePoint: ZONE_POINT_HEIGHT,
    thinnestZone: tidy(maxSpeed * samplePeriodS, 9),
  }
}

/** The facts of a rig with the documented defaults. */
export const DEFAULT_RIG: Readonly<RigFacts> = rigFacts()

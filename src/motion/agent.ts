// The agent's dimensions and the motion core's sub-step (ADR-0001 R3): numbers only, without Rapier
// or the mover, so that code which needs them and no physics, such as the scene compiler on the
// scene window's main thread (src/compiler/physics/partition.ts), loads nothing else of the motion
// worker. The mover (./mover.ts) and the motion core (./core.ts) use and re-export them.

/** Agent radius, scene units (ADR-0001 R3). */
export const RADIUS = 0.5
/** Step height: the cylinder's bottom above the feet (ADR-0001 R3). */
export const STEP_HEIGHT = 0.3
/** Skin: the character controller's offset (ADR-0001 R3). */
export const SKIN = 0.02
/** The cylinder's top is this far above the eye (ADR-0001 R3). */
export const TOP_ABOVE_EYE = 0.45
/** Largest horizontal sub-step, scene units (ADR-0001 R3). */
export const SUB_STEP = 0.25
/** The only eye height that ADR-0001's validation covers, scene units (its R3). */
export const VALIDATED_EYE_HEIGHT = 3.7

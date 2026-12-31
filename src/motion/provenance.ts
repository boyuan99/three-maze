// What the motion worker says of itself in its hello (protocol/v1/SPEC.md, C5), for the session record: the code and
// the settings that make poses and events of samples, the colliders that it has built, and what they were made from.
// It is about what the worker was given and runs, not about what somebody meant it to run. With the experiment file,
// the samples and an operator's actions it is what a session is run again from (docs/data-format-v1.md).
import { hashJson } from '../compiler/hash.ts'
import type { HelloData, MotionProvenance } from '../protocol/linkTypes.ts'
import {
  RADIUS, SKIN, STEP_HEIGHT, SUB_STEP, TOP_ABOVE_EYE, VALIDATED_EYE_HEIGHT,
} from './agent.ts'
import type { CoreSource } from './experiment.ts'
import type { Rapier } from './instantiate.ts'
import { linkText } from './link.ts'
import type { ColliderManifest } from './manifest.ts'
import type { WorkerExperiment } from './port.ts'
import { slopeAngles } from './rapierCompat.ts'

/**
 * The motion core with the mover and the task engine (./core.ts, ./mover.ts, src/task). Raise the number whenever the
 * same samples, experiment and actions give another pose or another event, so that two records with one number were
 * made by the same rules (as COMPILER of src/compiler/compileExperiment.ts does for the compiled form).
 * test/frontend/motion/provenance.test.ts notices when it was forgotten.
 */
export const MOTION_CORE = 'three-maze motion core 2'

/** `init`: what the worlds are built from (./experiment.ts, prepareCore()). */
export function provenanceOf(R: Rapier, init: CoreSource): Pick<HelloData, 'motion' | 'compiled' | 'settings'> {
  const { eyeHeight } = init.motion, { climb, slide } = slopeAngles(R.version())
  return {
    motion: {
      core: MOTION_CORE,
      validated: eyeHeight === VALIDATED_EYE_HEIGHT,
      settings: {
        eye_height_cm: eyeHeight, radius_cm: RADIUS, step_height_cm: STEP_HEIGHT, top_above_eye_cm: TOP_ABOVE_EYE,
        skin_cm: SKIN, sub_step_cm: SUB_STEP, steepest_climb_rad: climb, least_slide_rad: slide,
      },
      colliders: collidersOf(init),
    },
    ...('experiment' in init ? compiledOf(init.experiment) : {}),
  }
}

function collidersOf(init: CoreSource): MotionProvenance['colliders'] {
  const said = (manifests: ColliderManifest[], hashed: unknown) =>
    ({ builder: linkText(manifests[0]?.builder ?? 'not named'), sha256: hashJson(hashed) })
  if (!('experiment' in init)) return said([init.manifest], init.manifest)
  const { worlds } = init.experiment
  const byWorld = Object.fromEntries(Object.entries(worlds).map(([id, { manifest }]) => [id, manifest]))
  return said(Object.values(byWorld), byWorld)
}

/** What the scene knows of the compiled form, with the settings in it, and the trials that the task has got with it. */
function compiledOf({ compiled, settings, task }: WorkerExperiment): Pick<HelloData, 'compiled' | 'settings'> {
  if (!compiled) return {}
  const chosen = settings ? { settings } : {}
  const table = task?.trials
  if (!table) return { compiled, ...chosen }
  const { seed, trials } = table
  return {
    compiled: {
      ...compiled,
      trials: { planned: trials.length, ...(seed === null ? {} : { seed }), sha256: hashJson(table) },
    },
    ...chosen,
  }
}

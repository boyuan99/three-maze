// A compiled experiment as the motion worker is given it (./port.ts, WorkerExperiment). The scene that shows a
// session (src/scenes/v1/sceneInput.ts) and the tool that runs one again from its folder (tools/replay) both take
// it from here, so that one file gives the worker the same in both. No Rapier and no motion core: the scene's main
// thread loads this.
import type { CompileResult } from '../compiler/ir.ts'
import type { WorkerExperiment } from './port.ts'

/**
 * id: the name of the file without .experiment.json. The experiment must have compiled without an error. settings:
 * those with which it was compiled.
 */
export function workerExperiment(
  id: string, { ir, worlds, hashes }: CompileResult, settings: WorkerExperiment['settings'] = {},
): WorkerExperiment {
  if (!ir || !hashes) throw new Error(`the experiment ${id} has errors, and cannot run`)
  return {
    id, task: ir.task, initialWorld: ir.initialWorld,
    worlds: Object.fromEntries(Object.entries(ir.worlds).map(([world, { spawns }]) =>
      [world, { manifest: worlds[world]!.manifest!, spawns }])),
    compiled: {
      format_version: ir.formatVersion, compiler: ir.compiler, source_sha256: hashes.source, sha256: hashes.compiled,
    },
    settings,
  }
}

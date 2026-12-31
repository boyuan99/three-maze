// The motion worker's messages (plan item MOT-12; ADR-0003 Decision 1a and Decision 3): what the
// motion worker and the render host send each other over a MessagePort, and what the scene window
// and the worker send each other on the worker itself. See README.md in this folder.
//
//   rig runtime ◀──WebSocket (protocol/v1/SPEC.md)──▶ motion worker ◀──MessagePort──▶ render host
//                                                         ▲
//                                     init, stop, status  │ (Worker.postMessage)
//                                                         ▼
//                                                  scene window (main thread)
//
// The render port. The worker owns the sample socket (ADR-0003 1a): no device sample, zone event
// or task decision crosses the stimulus window's main thread, which receives only stamped poses
// and render-state changes and returns only its reports. Both ends are plain objects that a
// structured clone carries, and the port is a MessagePort that the scene window creates and gives
// to the worker, so a render worker (ADR-0003 Decision 3) can take over the host's end without a
// change here.
//
// Types only: no code runs here, so the scene window's main thread can import this module without
// loading anything of the motion core or Rapier.
import type { CompiledSpawn, CompiledTask, CompiledWorldTransition } from '../compiler/ir.ts'
import type { Id } from '../experiment/types.ts'
import type { CompiledProvenance, MotionDevice, RenderReportData, Versions } from '../protocol/linkTypes.ts'
import type { Turned } from '../rehearsal/mouseLook.ts'
import type { Parts } from '../rehearsal/port.ts'
import type { PoseRecord } from './core.ts'
import type { ColliderManifest } from './manifest.ts'

// --- the render port: motion worker -> render host ----------------------------------------------

/**
 * One pose record as the render host draws it (core.ts PoseRecord without contact and airborne):
 * the agent's feet (x, feetY, z) and heading yaw after sample `seq`, stamped with that sample's
 * seq and t_dev_us and the epoch in force (ADR-0003 1a, ADR-0002 Stamps). The camera stands at
 * feetY + eyeHeight (core.ts eyePose).
 */
export type PortPose = Pick<PoseRecord, 'seq' | 'epoch' | 't_dev_us' | 'x' | 'feetY' | 'z' | 'yaw'>

/**
 * A render-state change (ADR-0003 1a: cue visibility, display blanking, freeze; ADR-0005, Amendment
 * 2026-12-24: the world), stamped with the sample after which it applies: its seq and t_dev, and
 * the epoch (ADR-0003 1a). Fields left out keep their state.
 */
export interface RenderStateChange {
  /**
   * The sample after which the change was made: it applies from the first frame that shows the pose of
   * this sample or a later one (plan item REN-10). Absent for a change made before the first sample,
   * which applies at once.
   */
  seq?: number
  /**
   * The epoch in force when the change was made. If the task has moved the agent at the same sample
   * before, that is the new epoch, whose first pose is the next sample's. `display: 'on'` always has the
   * one in force at the end of the sample, so that the light does not go on where the agent is no longer.
   * A change of the worker's own, such as the freeze at the end of the link, has the epoch of sample
   * `seq`'s pose: no other may follow.
   */
  epoch: number
  /** t_dev_us of sample `seq`, integer µs on the device clock; present when `seq` is. */
  t_dev_us?: number
  /**
   * 'blank' shows black, 'on' the world (experiment-file action `display`, ADR-0005 F5). The first sample is
   * blanked too if the task moves the agent at it.
   */
  display?: 'blank' | 'on'
  /**
   * The agent is frozen (experiment-file action `freeze`): the motion core stops it, so the host
   * only marks its frames. The worker also sets it when the link to the rig runtime is lost.
   */
  freeze?: boolean
  /** Cue objects shown (true) or hidden (false), by object id (applied by plan item REN-10). */
  cues?: Readonly<Record<string, boolean>>
  /**
   * The world of every pose from this change's `epoch` on (experiment-file action `switchWorld`).
   * The last pose before it is from the old world, so the new one is to be drawn from the first pose
   * of that epoch on and not earlier. Of several switches at one sample only the last comes, once the
   * sample is over: there is no pose from the other worlds. An operator's, between two samples, come one
   * by one.
   */
  world?: Id
  /**
   * With `world`: the agent has kept its place, so the two worlds have the same coordinates. The first pose of
   * `epoch` goes on from the last one before it, and as long as a fade has not covered the old world, that is
   * seen from where the agent is now, or was before it was put somewhere in the new one.
   */
  kept?: true
  /**
   * What hides the change of world. Its colour begins with the first frame that shows a pose of the
   * change's sample or a later one; what is seen of the old world until a fade has covered it is its
   * last pose, unless the place was `kept`. Null: it is over, and the world is to be seen (never sent for a
   * cut).
   *
   * If the change comes while another transition still runs, or at the sample at which that one ends,
   * the old colour stays as it is until the first pose of the new epoch; only a fade begins before
   * that, and covers the old colour with its own. Otherwise the world in between, which the task has
   * left again, would be seen for one sample. No `null` comes for the transition that is replaced.
   */
  transition?: CompiledWorldTransition | null
}

/**
 * What the motion worker posts on the render port:
 * - `pose`: one message for every sample the motion core applied, in seq order, posted as soon as
 *   the sample is applied. Every sample gives exactly one pose; the render host keeps them in its
 *   pose history (src/motion/poseHistory.ts; plan items MOT-13, REN-10). A new epoch starts with
 *   the first pose that carries it: the history never interpolates across it. Only in a rehearsal it has
 *   `turned`, for the scene, which draws the turn of a person's mouse ahead of the ball. The host does not look at it.
 * - `render_state`: a render-state change, in the order made, but `display: 'on'` last: what a task does
 *   at a sample right before that sample's pose, so that no frame can show the one without the other; what
 *   an operator has done between two samples at once. Either way a change of world comes before the first
 *   pose of the new one.
 * - `flush`: the session is ending, and the link still open for a moment: the host is to report the
 *   frames it holds.
 *
 * These are the shapes of the render host's own messages (src/render/RenderHost.ts, HostMessage),
 * so the host's end can pass them straight to host.handleMessage().
 */
export type ToRenderHost =
  | { type: 'pose', pose: PortPose, turned?: Turned }
  | { type: 'render_state', change: RenderStateChange }
  | { type: 'flush' }

// --- the render port: render host -> motion worker ----------------------------------------------

/**
 * What comes to the worker on the render port:
 * - `render_report`: one report of the render host (its warm-up report, a batch of its frame log,
 *   long-task entries, a frame-clock result), which the worker forwards unchanged as a
 *   `render.report` message to the rig runtime (protocol/v1/SPEC.md section 11). `report` is that
 *   message's data and must validate against render.report.schema.json; its times are on the render
 *   host's clock, named by time_origin_us (rule R1).
 * - `stop`: the scene's last word (WorkerStop), behind the last reports.
 */
export type FromRenderHost = { type: 'render_report', report: RenderReportData } | WorkerStop

// --- the worker itself: scene window -> motion worker -------------------------------------------

/** Where the agent starts: feet position and heading (the scene's start spawn). */
export interface StartPose {
  x: number
  feetY: number
  z: number
  yaw: number
}

/**
 * The first message to the worker, for one world without a task. A Worker has no preload and no IPC,
 * so the scene window passes everything the worker needs, the link's URL included.
 */
export interface WorkerInit {
  type: 'init'
  /** The compiled colliders and zones of the world (src/motion/manifest.ts; plan item MOT-08). */
  manifest: ColliderManifest
  /** The rig file's motion settings: the eye height above the feet (ADR-0001 R3). */
  motion: { eyeHeight: number }
  /** Where the agent starts. */
  start: StartPose
  /** The rig runtime's link server, for example ws://127.0.0.1:52011. */
  url: string
  /** The session the worker is started for; its hello names it (rule C3). */
  session: string
  /** The world the manifest belongs to; the session's welcome must name the same one. */
  world?: string
  /**
   * Versions the scene window knows and the worker does not, for the hello (rule C5), for example
   * {three: '0.169.0'}. The worker adds Rapier's and the browser engine's.
   */
  versions: Versions
  /** The render port: the worker's end of the MessageChannel whose other end the host holds. */
  port: MessagePort
  /** Of a rehearsal: the worker's end of the port to that of the walker (src/rehearsal/port.ts). */
  walker?: MessagePort
}

/** An experiment: its task and every world a session can come to (ADR-0005, Amendment 2026-12-24). */
export interface WorkerExperiment {
  /**
   * The name of its file without .experiment.json. If the rig runtime says which experiment the session is
   * of (session.state), it must be this one, or the record would name another than the one that ran.
   */
  id: string
  /** The compiled task; null: the agent only moves, in initialWorld. */
  task: CompiledTask | null
  worlds: Readonly<Record<Id, {
    manifest: ColliderManifest, spawns: Readonly<Record<Id, CompiledSpawn>>,
  }>>
  /** The world the session starts in, at its spawn `start`; the session's welcome must name it. */
  initialWorld: Id
  /**
   * What the compiler says of all this, for the session record. The worker adds what it can tell of the trials
   * itself. Absent: the record says that nobody knows.
   */
  compiled?: Omit<CompiledProvenance, 'trials'>
  /** What the operator chose for settings before the session, for the record; the task starts with it already. */
  settings?: Readonly<Record<Id, number>>
}

/** The same message for an experiment, which says itself what its worlds are and where it begins. */
export interface WorkerExperimentInit extends Omit<WorkerInit, 'manifest' | 'start' | 'world'> {
  experiment: WorkerExperiment
}

/**
 * Closes the link (code 1000) and stops the worker's timers. The scene sends it when it closes, and
 * when it cannot go on, with the reason, which reaches the rig runtime with the close of the link. Once
 * the render host is there, it goes the way of the host's reports, on the render port: nothing keeps the
 * order between that and the worker itself, and a report that came after it would be lost.
 */
export interface WorkerStop {
  type: 'stop'
  reason?: string
}

/** Of a rehearsal: a person at the window of the stimulus rolls the ball so, until the next word of it, or for 0.5 s. */
export interface WorkerDrive {
  type: 'drive'
  parts: Parts
}

export type ToMotionWorker = WorkerInit | WorkerExperimentInit | WorkerStop | WorkerDrive

// --- the worker itself: motion worker -> scene window -------------------------------------------

/**
 * Where the worker is:
 * - `loading`: building the worlds from their manifests (Rapier, colliders, mover);
 * - `connecting`: the socket is opening, or the hello waits for its welcome;
 * - `running`: welcomed; samples are applied as they arrive;
 * - `ended`: the runtime ended the session (session.state complete or aborted, close code 4004);
 * - `fault`: the link was refused, closed or went silent, a mistake in the experiment stopped its
 *   task, or the worker failed: the agent is frozen and the scene shows its error screen; nothing
 *   resumes on its own (plan item MOT-12);
 * - `stopped`: the scene stopped the worker.
 */
export type MotionWorkerState = 'loading' | 'connecting' | 'running' | 'ended' | 'fault' | 'stopped'

export interface WorkerStatus {
  type: 'status'
  state: MotionWorkerState
  /** Why the worker ended up in `fault` (or `ended`), in one line. */
  reason?: string
  /** The WebSocket close code, when the link closed. */
  code?: number
  /** From `running` on: the world the session starts in and its motion device, from the welcome. */
  world?: string
  device?: MotionDevice
  /** From `running` on: the versions the hello reported. */
  versions?: Versions
}

export type FromMotionWorker = WorkerStatus

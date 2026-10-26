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
import type { MotionDevice, RenderReportData, Versions } from '../protocol/linkTypes.ts'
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
 * A render-state change (ADR-0003 1a: cue visibility, display blanking, freeze), stamped with the
 * sample after which it applies: its seq and t_dev, and the epoch (ADR-0003 1a). Fields left out
 * keep their state.
 */
export interface RenderStateChange {
  /**
   * The last sample whose pose the worker posted before the change: the change applies from the
   * first frame that shows a pose of this sample or later (plan item REN-10). Absent for a change
   * made before the first sample, which applies at once.
   */
  seq?: number
  /** The epoch in force when the change was made. */
  epoch: number
  /** t_dev_us of sample `seq`, integer µs on the device clock; present when `seq` is. */
  t_dev_us?: number
  /** 'blank' shows black, 'on' the world (experiment-file action `display`, ADR-0005 F5). */
  display?: 'blank' | 'on'
  /**
   * The agent is frozen (experiment-file action `freeze`): the motion core stops it, so the host
   * only marks its frames. The worker also sets it when the link to the rig runtime is lost.
   */
  freeze?: boolean
  /** Cue objects shown (true) or hidden (false), by object id (applied by plan item REN-10). */
  cues?: Readonly<Record<string, boolean>>
}

/**
 * What the motion worker posts on the render port:
 * - `pose`: one message for every sample the motion core applied, in seq order, posted as soon as
 *   the sample is applied. Every sample gives exactly one pose; the render host keeps them in its
 *   pose history (src/motion/poseHistory.ts; plan items MOT-13, REN-10). A new epoch starts with
 *   the first pose that carries it: the history never interpolates across it.
 * - `render_state`: a render-state change, in the order made, between the poses it falls between.
 *
 * These are the shapes of the render host's own messages (src/render/RenderHost.ts, HostMessage),
 * so the host's end can pass them straight to host.handleMessage().
 */
export type ToRenderHost =
  | { type: 'pose', pose: PortPose }
  | { type: 'render_state', change: RenderStateChange }

// --- the render port: render host -> motion worker ----------------------------------------------

/**
 * What the render host posts on the render port: one report of the render host (its warm-up
 * report, a batch of its frame log, long-task entries, a frame-clock result), which the worker
 * forwards unchanged as a `render.report` message to the rig runtime (protocol/v1/SPEC.md section
 * 11). `report` is that message's data and must validate against render.report.schema.json; its
 * times are on the render host's clock, named by time_origin_us (rule R1).
 */
export type FromRenderHost = { type: 'render_report', report: RenderReportData }

// --- the worker itself: scene window -> motion worker -------------------------------------------

/** Where the agent starts: feet position and heading (the scene's start spawn). */
export interface StartPose {
  x: number
  feetY: number
  z: number
  yaw: number
}

/**
 * The first message to the worker. A Worker has no preload and no IPC, so the scene window passes
 * everything the worker needs, the link's URL included (src/services/MinimalBackendClient.js:65-72
 * asks Electron for the port on the main thread).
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
}

/** Closes the link (code 1000) and stops the worker's timers; the scene sends it when it closes. */
export interface WorkerStop {
  type: 'stop'
}

export type ToMotionWorker = WorkerInit | WorkerStop

// --- the worker itself: motion worker -> scene window -------------------------------------------

/**
 * Where the worker is:
 * - `loading`: building the world from the manifest (Rapier, colliders, mover);
 * - `connecting`: the socket is opening, or the hello waits for its welcome;
 * - `running`: welcomed; samples are applied as they arrive;
 * - `ended`: the runtime ended the session (session.state complete or aborted, close code 4004);
 * - `fault`: the link was refused, closed or went silent, or the worker failed: the agent is frozen
 *   and the scene shows its error screen; nothing resumes on its own (plan item MOT-12);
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
  /** From `running` on: the session's world and motion device, as the welcome gave them. */
  world?: string
  device?: MotionDevice
  /** From `running` on: the versions the hello reported. */
  versions?: Versions
}

export type FromMotionWorker = WorkerStatus

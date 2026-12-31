// What the parts of a rehearsal say to each other in the window of the stimulus (docs/running-v1-experiments.md, Rehearsing):
//
//   motion worker  --- Sight, after every sample --->  walker's worker (./walkerWorker.ts)
//   motion worker  <-- Parts, how the ball is to roll, and what keeps the walker from getting on ---  walker's worker
//   page           --- Parts, of a person's keys --->  motion worker
//
// The motion worker tells the rig runtime with its next heartbeat how the ball is to roll (protocol/v1/SPEC.md, Rehearsal), and the
// runtime, which has the ball, tells who rolls it. Types, and the full speed, which is the runtime's (threemaze/runtime/rehearsal.py).
import type { CompiledExperiment } from '../compiler/ir.ts'
import type { TaskView } from '../designer/walk/prospects.ts'
import type { Trouble } from '../designer/walk/walker.ts'
import type { Id } from '../experiment/types.ts'
import type { HeartbeatDrive } from '../protocol/linkTypes.ts'

/** cm/s, and rad/s of a turn. */
export const FULL_SPEED = 50
export const FULL_TURN = (120 * Math.PI) / 180

/** How the ball is to roll, in parts of full speed from -1 to 1. */
export type Parts = Omit<HeartbeatDrive, 'by'>

/** How the animal and the task stand after a sample, and after all that came of it. */
export interface Sight {
  /** The time of the sample on the device's clock, s. */
  seconds: number
  epoch: number
  world: Id
  x: number
  z: number
  feetY: number
  yaw: number
  airborne: boolean
  frozen: boolean
  /** Samples since the animal was last put somewhere: a change of the world around it does not count. */
  steps: number
  /** The zones it is in. */
  zones: Id[]
  /** Goes up with everything that happens to the task and to the zones. */
  news: number
  /** The task, if something has happened since the last one; null in an experiment without one. `trials`: the last one at most. */
  task?: TaskView | null
}

export type ToWalker =
  /** The period of the samples, from the welcome of the rig runtime. */
  | { type: 'begin', periodUs: number }
  | { type: 'walk', on: boolean }
  | { type: 'sight', sight: Sight }

export type FromWalker =
  | { type: 'drive', parts: Parts }
  /** gaveUp: it stands from now on, because nothing it can do leads on. */
  | { type: 'trouble', trouble: Trouble['reason'], zone: Id | null, gaveUp: boolean }

/** The first message to the walker's worker. */
export interface WalkerInit {
  type: 'init'
  /** The motion worker's end is the other one. */
  port: MessagePort
  experiment: CompiledExperiment
  eyeHeight: number
  /** Of its choices: another one walks another way. */
  seed: number
}

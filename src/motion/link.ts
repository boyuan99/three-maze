// The motion worker's link to the rig runtime (plan items MOT-12, TS-14, TS-09; ADR-0003 1a;
// ADR-0002 Motion worker): the client end of three-maze/link v1, role motion (protocol/v1/SPEC.md,
// core subset). It sends the hello, applies every sample of every sample.batch to the motion core
// in seq order, sends a pose for each sample and the events of the core and its task to the
// runtime, keeps the heartbeat, and posts each pose to the render host as soon as its sample is
// applied (./port.ts). worker.ts runs it in the motion worker with a WebSocket and the real clock;
// the tests run it with a mock socket and a mock clock.
//
// With the rule ids of SPEC.md:
// - C1, C5: hello first, with the session, the versions and what moves the agent (./provenance.ts); nothing
//   else before the welcome.
// - C4: the motion core starts in the welcome's epoch, and the agent in the welcome's world. If that is
//   not the world the scene starts in, or if session.state names another experiment than the scene has
//   opened, the link fails.
// - S1, P1: the samples of a batch are applied in order, each once, and each applied sample gives
//   exactly one pose, which goes to the runtime (pose.batch) and to the render host (port).
// - S3: a sample with gap > 0 gives a seq_gap event stamped with it, whoever numbered the samples
//   (the core's own seq_gap event, from a jump in seq, is not sent: for seq_source device it is the
//   same gap, and for host the gap shows only in the sample's `gap`).
// - P2, V2: the poses up to and including a sample are sent before any event stamped with it;
//   otherwise poses are sent about every 20 ms with the heartbeat; events go in the order the core
//   dispatched them, those dispatched between samples at the latest with the next heartbeat.
// - P3, V1: a pose.batch holds the poses of one world, and an event names the world of its epoch: a
//   new epoch begins with every teleport and every switch to another world, after the pose of the
//   sample that caused it. Only a zone that was left by one of them is of the world before.
// - B1: a heartbeat every heartbeat_ms from the welcome on, from a timer, and also between samples
//   when a long batch keeps the worker busy, so the gaps stay short whatever the batch size.
// - B2: no heartbeat from the runtime for longer than RUNNING_WAIT_MS: the runtime is unresponsive,
//   and the link fails (below). Time the worker spends on messages, or in which its thread stands
//   still, does not count: heartbeats that arrive meanwhile wait in the socket's queue. Nor does the
//   time after the session's final state, in which the runtime reads what is still on the way. And
//   until the session runs the limit is ARMING_WAIT_MS.
// - Q1, O2: every command is answered once, after the events that it has caused, unless the link ends
//   before.
// - E5, Q2: unknown message types are counted and ignored (a request of an unknown type gets
//   error unknown_type); a frame that is not JSON gets error bad_json.
// - render.report: what the render host posts on the port is forwarded unchanged (section 11);
//   reports posted before the welcome wait for it. R4: when the session is stopping, the host is
//   asked for the frames it still holds.
//
// A task (plan item TS-14) runs in the core (src/task/coreTask.ts), as part of applying a sample.
// Its log goes to the runtime as events, among the motion core's own in the order in which both
// came. What it changes in the picture goes to the render host right before the sample's pose: no
// frame can then show that sample without what the task did at it. When the task has ended,
// samples are applied on, without it, until the runtime ends the session.
//
// An operator's `command` has the core do an action between two samples (its perform(), README.md),
// after the pose of the last one. What it changes in the picture goes to the render host at once, and its
// events go to the runtime, followed by the answer.
//
// A rehearsal (docs/running-v1-experiments.md, Rehearsing) is a session with somebody at the ball. What that is to do goes to the
// runtime with every heartbeat, and session.state tells who rolls it (options.rehearsal). How a walker does it is not for the link
// to know (src/rehearsal/).
//
// Failure (plan item MOT-12): when the link is refused, closes or goes silent, a sample cannot be
// applied, or a mistake in the experiment has stopped the task (once its task_fault and task_end are
// sent, and every command has its answer), the worker freezes the stimulus (a render-state change with
// freeze: true), reports state `fault` to the scene window, which shows its error screen, and closes the
// socket. Nothing resumes on its own: a mid-trial resume is phase 2 (decision D20), and the runtime
// refuses a second motion client for a session anyway (decision log, default 54). The end of a session
// (session.state complete or aborted, close code 4004) is not a fault: state `ended`, also frozen.
//
// Not here: a teleport to the start spawn before the first sample (decision log, default 47). An event
// before the first sample has no sample to be stamped with, and every event of the protocol needs one.
import type { CompiledWorldTransition } from '../compiler/ir.ts'
import type { Action, Scalar } from '../experiment/types.ts'
import type {
  CommandData, EventData, HeartbeatData, HeartbeatDrive, HelloData, MotionDevice, Pose, SampleBatchData, TaskValue, TaskValues,
  SessionStateData, Versions, WelcomeData, WorldTransition,
} from '../protocol/linkTypes.ts'
import type { CoreTask } from '../task/coreTask.ts'
import type { ActionSource, Performed, TaskRecord } from '../task/engine.ts'
import type { MotionCore, MotionEvent, PoseRecord, SeqSource } from './core.ts'
import type {
  MotionWorkerState, PortPose, RenderStateChange, ToRenderHost, WorkerStatus,
} from './port.ts'

export const PROTOCOL = 'three-maze/link'
/** The highest version of the protocol this client speaks. */
export const LINK_VERSION = '1.0'
/** The id of the hello, which the welcome answers in `re`. */
export const HELLO_ID = 'h1'
/** pose.batch holds at most this many poses (pose.batch.schema.json). */
export const MAX_POSE_BATCH = 1000
/**
 * How long the runtime may be silent before the session runs. Arming it is the runtime's heaviest work, on a
 * computer that loads the scene at the same time, and there are no samples yet that could come late.
 */
export const ARMING_WAIT_MS = 5000
/**
 * ... and while it runs. The picture stands still meanwhile, as long as it may for any other reason (SPEC.md, R5), and
 * the samples come afterwards: a runtime that got no processor for 0.1 s is no reason to end a session
 */
export const RUNNING_WAIT_MS = 2000
/** Render reports kept while the link waits for its welcome; later ones are dropped and counted. */
export const MAX_WAITING_REPORTS = 256

/** WebSocket close codes the worker sends (SPEC.md section 5; RFC 6455). */
export const CLOSE = {
  /** The scene stopped the worker, or the worker failed (the reason says why). */
  normal: 1000,
  /** The runtime sent something the worker cannot use: a malformed sample or batch. */
  protocolError: 4000,
  /** No heartbeat from the runtime for longer than watchdog_ms (rule B2). */
  heartbeatTimeout: 4008,
} as const
/** The runtime closes the motion client's connection with this code after the session's end. */
export const SESSION_ENDED = 4004

/** The open socket, as the link uses it. */
export interface LinkSocket {
  send(text: string): void
  close(code: number, reason: string): void
}

/** What happens on the socket; the link reacts to each. */
export interface SocketHandlers {
  open(): void
  message(data: unknown): void
  /** The connection closed (or never opened): its close code and reason. */
  close(code: number, reason: string): void
}

/** The link's view of the worker's realm, so that tests can run it on a mock socket and clock. */
export interface LinkEnvironment {
  /** Opens a WebSocket to url and reports what happens on it to handlers. */
  connect(url: string, handlers: SocketHandlers): LinkSocket
  /** Milliseconds on a monotonic clock: the realm's performance.now(). */
  now(): number
  /** Calls callback every ms milliseconds until the returned function is called. */
  every(ms: number, callback: () => void): () => void
}

/** A session's motion core. One with a task on it also does what an operator asks for (README.md). */
export type SessionCore = MotionCore & Partial<Pick<CoreTask, 'perform'>>

/** Where a core with a task (src/task/coreTask.ts) says what it does while it applies a sample. */
export interface TaskOutput {
  /** The task's log. The record of an action comes right before what the action does. */
  log(record: TaskRecord): void
  /** What is new in the picture from this sample on, stamped with it. */
  renderState(change: RenderStateChange): void
}

/**
 * C4: the name of an experiment's file as an id of the protocol, by the same rule as the rig runtime's
 * (threemaze/link/server.py, experiment_id): a name may begin with a digit, or have a space.
 */
export const experimentId = (name: string): string =>
  (/^[A-Za-z][A-Za-z0-9_:-]{0,63}$/.test(name) ? name
    : `x_${name.replace(/[^A-Za-z0-9_:-]/gu, '_').slice(0, 62)}`)

export interface MotionLinkOptions {
  url: string
  session: string
  /** The world the scene starts in: the welcome must name the same one (if given). */
  world?: string
  /**
   * The experiment that the scene has opened (./port.ts, WorkerExperiment): the session must be of the
   * same one, if both are known.
   */
  experiment?: string
  /** The client program for the hello, for example {impl: 'three-maze-motion-worker', ...}. */
  client: { impl: string, version: string }
  /** Versions for the hello and the session record (rule C5). */
  versions: Versions
  /** What else the session record gets with the hello (./provenance.ts). */
  provenance?: Pick<HelloData, 'motion' | 'compiled' | 'settings'>
  /**
   * Creates the motion core in the epoch the welcome names, or one with a task on it, whose agent
   * starts in the welcome's world; onEvent gets all events of the motion core, `task` what the task
   * says.
   */
  createCore(epoch: number, onEvent: (event: MotionEvent) => void, task: TaskOutput): SessionCore
  /**
   * Of a rehearsal: how the ball is to roll as a heartbeat goes out, null for no word about it; who rolls it now, whenever that changes;
   * and that the runtime says so, too: it is one.
   */
  rehearsal?: { drive(): HeartbeatDrive | null, driver(who: SessionStateData['driver']): void, isOne(): void }
  /** Posts a message on the render port. */
  postToHost(message: ToRenderHost): void
  /** Posts a status to the scene window. */
  postStatus(status: WorkerStatus): void
  env: LinkEnvironment
  /** Where the link's warnings go (default: nowhere). */
  log?(level: 'info' | 'warn' | 'error', text: string): void
}

export interface MotionLinkStats {
  /** Samples applied: each gave one pose to the runtime and one to the render host. */
  samples: number
  poseBatches: number
  /**
   * Poses that could not be sent because the runtime had already closed the link: zero unless
   * samples arrived after the session's final state (rule S1 rules that out).
   */
  posesUnsent: number
  /** Events sent to the runtime. */
  events: number
  /** Core events with no sample to stamp them with (before the first sample): not sent. */
  unstamped: number
  /** Samples the core rejected because their seq was not after the last one (no pose). */
  regressions: number
  heartbeatsSent: number
  /** Longest time between two heartbeats sent, ms on the link's clock. */
  maxHeartbeatGapMs: number
  runtimeHeartbeats: number
  /** Longest time between two heartbeats received from the runtime, ms. */
  maxRuntimeHeartbeatGapMs: number
  reportsForwarded: number
  /** Render reports dropped: too many before the welcome, or posted after the link ended. */
  reportsDropped: number
  /** Messages ignored: unknown types (E5), or unexpected before the welcome. */
  ignored: number
  /** error messages the runtime sent after the welcome. */
  runtimeErrors: number
}

export interface MotionLink {
  readonly state: MotionWorkerState
  readonly stats: Readonly<MotionLinkStats>
  /** The motion core, from the welcome on. */
  readonly core: SessionCore | null
  /** Opens the socket; the hello goes out when it is open. */
  start(): void
  /** A message from the render port (./port.ts FromRenderHost). */
  fromRenderHost(message: unknown): void
  /** Posts a render-state change, stamped with the last sample whose pose was posted. */
  setRenderState(change: Omit<RenderStateChange, 'seq' | 'epoch' | 't_dev_us'>): void
  /** Tells the runtime that the walker of a rehearsal cannot get on, stamped with the last sample applied; not before the first. */
  tellTrouble(what: Pick<Extract<EventData, { kind: 'walker' }>, 'trouble' | 'zone' | 'gave_up'>): void
  /** The scene closes: poses not yet sent go out, then the socket closes with code 1000. */
  stop(reason?: string): void
  /** Fails the link (see the file comment); code is the close code to send, if the socket is open. */
  fail(reason: string, code?: number): void
}

const FINAL_SESSION_STATES = new Set(['complete', 'aborted'])
const FLUSH_SESSION_STATES = new Set(['stopping', 'complete', 'aborted'])

/** Up to 500 characters, with a space for each that the protocol's Text type does not admit (E3). */
const admitted = (value: string): string => value.slice(0, 500)
  .replace(/[/\\\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
  .replace(/\.([Pp][Yy][CcDdOoWw]?)(?![A-Za-z0-9_])/g, ' $1')

/** A message as the protocol's Text type admits it (common.schema.json). */
export const linkText = (value: string): string => admitted(value).trim() || '-'

/** The browser engine's versions from a user agent string (Electron's names Electron and Chrome). */
export function engineVersions(userAgent: string): Versions {
  const out: Versions = {}
  const electron = /\bElectron\/([0-9][0-9A-Za-z.+-]*)/.exec(userAgent)
  const chrome = /\bChrome\/([0-9][0-9.]*)/.exec(userAgent)
  if (electron) out.electron = electron[1]
  if (chrome) out.chromium = chrome[1]
  return out
}

/** A pose record for pose.batch; throws if a coordinate is not finite (rule E2). */
export function linkPose(record: PoseRecord): Pose {
  const { seq, epoch, t_dev_us, x, feetY, z, yaw, contact, airborne } = record
  if (![x, feetY, z, yaw].every(Number.isFinite)) {
    throw new RangeError(`the pose of sample ${seq} is not finite: ${JSON.stringify([x, feetY, z, yaw])}`)
  }
  return { seq, epoch, t_dev_us, x, feet_y: feetY, z, yaw, contact, airborne }
}

/** A pose record for the render host (./port.ts PortPose). */
export function portPose(record: PoseRecord): PortPose {
  const { seq, epoch, t_dev_us, x, feetY, z, yaw } = record
  return { seq, epoch, t_dev_us, x, feetY, z, yaw }
}

/** How an epoch began. The motion core knows no worlds and no spawns: for it, both are teleports. */
export interface Arrival {
  cause: 'teleport' | 'world_switch'
  /** The spawn the agent was put on, if one was named; a switch that has kept its place names none. */
  spawn?: string
  /** Who had it put there, if not the task, and with which button. */
  source?: ActionSource
  button?: string
}

/** The fields of an event that say who caused it, if it was not the task, and with which button (V5). */
const by = ({ source, button }: { source?: ActionSource, button?: string }) =>
  ({ ...(source && { source }), ...(button !== undefined && { button }) })

/**
 * The link event of a motion-core event: null for the events the protocol does not carry
 * (seq_gap, which the link takes from the sample's gap; seq_regression; params, since the task's log
 * tells of a freeze) and for guard recoveries that did not come out clear (the guard undo that follows
 * is sent); 'unstamped' for an event before the first sample. `world`: the event's; `arrival`: how the
 * event's epoch began, for a teleport and the zones it changed.
 */
export function linkEvent(
  event: MotionEvent, world: string, arrival: Arrival = { cause: 'teleport' },
): EventData | null | 'unstamped' {
  switch (event.type) {
    case 'seq_gap':
    case 'seq_regression':
    case 'params':
      return null
    case 'zone':
    case 'teleport':
      if (event.seq === null || event.t_dev_us === null) return 'unstamped'
      if (event.type === 'zone') {
        const isMove = event.cause === 'move'
        return {
          kind: 'zone', seq: event.seq, epoch: event.epoch, t_dev_us: event.t_dev_us, world,
          ...(isMove ? {} : by(arrival)),
          zone: event.zone, edge: event.edge, cause: isMove ? 'move' : arrival.cause,
        }
      }
      return {
        kind: 'teleport_applied', seq: event.seq, epoch: event.epoch, t_dev_us: event.t_dev_us,
        world, ...by(arrival), ...(arrival.spawn === undefined ? {} : { spawn: arrival.spawn }),
        x: event.x, feet_y: event.feetY, z: event.z, yaw: event.yaw,
      }
    case 'fall_start':
    case 'land':
      return {
        kind: event.type === 'land' ? 'land' : 'fall', seq: event.seq, epoch: event.epoch,
        t_dev_us: event.t_dev_us, world,
      }
    case 'guard_recovery':
      if (!event.ok) return null
      return {
        kind: 'guard', seq: event.seq, epoch: event.epoch, t_dev_us: event.t_dev_us, world,
        result: 'recovered',
      }
    case 'guard_undo':
      return {
        kind: 'guard', seq: event.seq, epoch: event.epoch, t_dev_us: event.t_dev_us, world,
        result: 'undone',
      }
  }
}

/** Values of the task; a text loses what the link may not carry, such as a slash (SPEC.md, 10). */
const linkValues = (values: Readonly<Record<string, Scalar | null>>): TaskValues =>
  Object.fromEntries(Object.entries(values).map(([id, value]): [string, TaskValue] =>
    [id, typeof value === 'string' ? admitted(value) : value]))

function linkTransition(transition: CompiledWorldTransition): WorldTransition {
  if (transition.type === 'cut') return { type: 'cut' }
  const { type, duration, color, motion } = transition
  // One that is never to end can be longer than the protocol can say (E2), which is 285 years
  const duration_us = Math.min(Math.round(duration * 1e6), Number.MAX_SAFE_INTEGER)
  return { type, duration_us, color, motion }
}

/**
 * The link event of a record of the task's log (src/task/engine.ts), which happened in `world`; the
 * end of a trial names the world the trial took place in instead. Null for what other events say: a
 * teleport of the task and its endSession (teleport_applied, task_end); for a button that was pressed, which
 * the record of the command says; and for `put`, which does not happen here: the session begins in the
 * welcome's world, and only the task leads to another.
 */
export function linkTaskEvent(record: TaskRecord, world: string): EventData | null {
  const { seq, epoch, t_dev_us } = record
  // The record of a press has a button, too, and is no event
  const stamp = { seq, epoch, t_dev_us, world, ...by(record) }
  switch (record.type) {
    case 'state':
      return { kind: 'task_state', ...stamp, state: record.state, from: record.from }
    case 'event': {
      const { event, state, transition, cause, stale, due_us } = record
      return {
        kind: 'task_event', ...stamp, event, state, transition,
        ...(cause === undefined ? {} : { cause }), ...(stale === undefined ? {} : { stale }),
        ...(due_us === undefined ? {} : { due_us }),
      }
    }
    case 'action': {
      const { action, trial = null, waits } = record
      if ('reward' in action) {
        const { reward } = action
        return 'durationMs' in reward
          ? { kind: 'reward', ...stamp, trial, duration_ms: reward.durationMs }
          : { kind: 'reward', ...stamp, trial, volume_ul: reward.volumeUl }
      }
      if ('set' in action) return { kind: 'variables', ...stamp, values: linkValues(action.set), ...(waits && { waits }) }
      if ('display' in action) return { kind: 'display', ...stamp, display: action.display }
      if ('freeze' in action) return { kind: 'freeze', ...stamp, freeze: action.freeze }
      return null
    }
    case 'timer':
      return record.edge === 'start'
        ? { kind: 'timer', ...stamp, edge: 'start', timer: record.timer, due_us: record.due_us }
        : { kind: 'timer', ...stamp, edge: 'cancel', timer: record.timer, running: record.running }
    case 'world': {
      if (record.edge === 'put') return null
      const { from, to, spawn, transition, due_us } = record
      return {
        kind: 'world_switch', ...stamp, from, to, ...(spawn === undefined ? {} : { spawn }), due_us,
        transition: linkTransition(transition),
      }
    }
    case 'trial': {
      if (record.edge === 'ignored') {
        const { request, reason } = record
        return { kind: 'trial_ignored', ...stamp, request, reason }
      }
      const { trial, block } = record
      if (record.edge === 'start') {
        return {
          kind: 'trial_start', ...stamp, trial, block, params: linkValues(record.params),
          factors: linkValues(record.factors), variables: linkValues(record.variables),
        }
      }
      return {
        kind: 'trial_end', ...stamp, world: record.world, trial, block, outcome: record.outcome,
        values: linkValues(record.values),
      }
    }
    case 'press':
      return null
    case 'fault':
      return { kind: 'task_fault', ...stamp, message: linkText(record.message), state: record.state }
    case 'end':
      return { kind: 'task_end', ...stamp, reason: record.reason, trial: record.trial }
  }
}

/** A close reason: at most 123 bytes of UTF-8 (RFC 6455), so printable ASCII only. */
const closeReason = (reason: string) => reason.replace(/[^\x20-\x7e]/g, '?').slice(0, 120)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/** An epoch, the world the agent is in during it, and how it came there. */
interface Epoch extends Arrival {
  epoch: number
  world: string
}

export function createMotionLink(options: MotionLinkOptions): MotionLink {
  const { env } = options
  const log = options.log ?? (() => {})
  const stats: MotionLinkStats = {
    samples: 0, poseBatches: 0, posesUnsent: 0, events: 0, unstamped: 0, regressions: 0,
    heartbeatsSent: 0, maxHeartbeatGapMs: 0, runtimeHeartbeats: 0, maxRuntimeHeartbeatGapMs: 0,
    reportsForwarded: 0, reportsDropped: 0, ignored: 0, runtimeErrors: 0,
  }
  let state: MotionWorkerState = 'connecting'
  let socket: LinkSocket | null = null
  let started = false
  let core: SessionCore | null = null
  let device: MotionDevice | undefined
  let heartbeatMs = 20
  let watchdogMs = 100
  let cancelTimer: (() => void) | null = null
  // times on env.now(), ms
  let lastHeartbeatAt: number | null = null
  let lastRuntimeHeartbeatAt: number | null = null
  // B2: how long the runtime has been silent, ms, and up to which time that is counted
  let silentMs = 0
  let countedAt = 0
  let sessionState: string | null = null
  let sessionReason: string | undefined // why it was aborted, if the runtime says so
  let hasBegun = false // the session runs, or did
  let driver: SessionStateData['driver'] // of a rehearsal, as the runtime has told it last
  let refusal: string | null = null
  // the last sample whose pose went to the render host: render-state changes carry its stamp
  let lastPosed: { seq: number, epoch: number, t_dev_us: number } | null = null
  // the epochs that the sample in progress has gone through; the agent is in the last
  const epochs: Epoch[] = []
  // how the next one begins: the task's record says so right before the core's teleport event
  let arrival: Omit<Epoch, 'epoch'> | null = null
  // poses not yet sent, all of one world (P3)
  const poses: Pose[] = []
  let posesWorld = ''
  // of the sample being applied: its events, which are sent once its pose has gone out (P2), and what its
  // task has changed in the picture, which goes to the render host before the pose does
  const pending: EventData[] = []
  const changes: RenderStateChange[] = []
  let isApplying = false
  // why the task has stopped, if a mistake in the experiment stopped it
  let taskFault: string | null = null
  // commands that have no answer yet
  let unanswered = 0
  const waitingReports: unknown[] = []
  const unknownTypes = new Set<string>()

  const time = () => Math.round(env.now() * 1000)

  function send(message: { type: string, [key: string]: unknown }): void {
    if (!socket) return
    socket.send(JSON.stringify({ ...message, t: time() }))
  }

  function sendError(code: string, message: string, re?: unknown): void {
    const error: { type: string, re?: string, data: object } = {
      type: 'error', data: { code, message: linkText(message) },
    }
    if (typeof re === 'string') error.re = re
    send(error)
  }

  function status(next: MotionWorkerState, extra: Omit<WorkerStatus, 'type' | 'state'> = {}): void {
    state = next
    options.postStatus({ type: 'status', state: next, ...extra })
  }

  // ADR-0003 1a: stamped with the last sample whose pose the render host got, and not as the core
  // stands: a sample that failed half way has already taken the core's last seq, and a teleport has
  // begun an epoch without a pose yet. The host would wait for a pose that may never come
  function setRenderState(change: Omit<RenderStateChange, 'seq' | 'epoch' | 't_dev_us'>): void {
    const stamp = lastPosed ?? { epoch: core?.epoch ?? 0 }
    options.postToHost({ type: 'render_state', change: { ...change, ...stamp } })
  }

  function stopTimer(): void {
    cancelTimer?.()
    cancelTimer = null
  }

  function flushPoses(): void {
    while (poses.length) {
      const batch = poses.splice(0, MAX_POSE_BATCH)
      send({ type: 'pose.batch', data: { world: posesWorld, poses: batch } })
      stats.poseBatches++
    }
  }

  // The poses not yet sent, then the events that wait for them (P2): with a heartbeat, the events
  // dispatched since the last sample (a teleport) do not wait for the next sample
  function flush(): void {
    flushPoses()
    sendPending()
  }

  function heartbeat(): void {
    if (!core) return
    flush()
    const now = env.now()
    const data: HeartbeatData = { n: stats.heartbeatsSent, epoch: core.epoch }
    if (core.lastSeq !== null) data.last_seq = core.lastSeq
    const drive = options.rehearsal?.drive()
    if (drive) data.drive = drive
    send({ type: 'heartbeat', data })
    if (lastHeartbeatAt !== null) {
      stats.maxHeartbeatGapMs = Math.max(stats.maxHeartbeatGapMs, now - lastHeartbeatAt)
    }
    lastHeartbeatAt = now
    stats.heartbeatsSent++
  }

  // B2: adds the time since the last count to the runtime's silence. The timer comes every period, so
  // in a gap of two periods or more this thread stood still (a garbage collection, another program
  // on its core): such a gap counts as one period
  function countSilence(): void {
    const now = env.now(), gap = now - countedAt
    silentMs += gap < 2 * heartbeatMs ? gap : heartbeatMs
    countedAt = now
  }

  /** The session runs. A silence of the runtime from before, while it armed the session, no longer counts. */
  function begin(): void {
    if (hasBegun) return
    hasBegun = true
    silentMs = 0
  }

  /** The runtime has said how the session ended. It closes the link once it has read all we sent. */
  const isFinal = () => sessionState !== null && FINAL_SESSION_STATES.has(sessionState)

  // The timer: poses, heartbeat and the watchdog on the runtime's heartbeats (B1, B2)
  function tick(): void {
    if (state !== 'running') return
    countSilence()
    try {
      heartbeat()
    } catch (error) {
      fail(`the heartbeat could not be sent: ${errorText(error)}`)
      return
    }
    const limitMs = Math.max(watchdogMs, hasBegun ? RUNNING_WAIT_MS : ARMING_WAIT_MS)
    if (silentMs > limitMs && !isFinal()) {
      fail(`no heartbeat from the rig runtime for ${Math.round(silentMs)} ms (the limit is `
        + `${limitMs} ms)`, CLOSE.heartbeatTimeout)
    }
  }

  function end(reason: string, code: number): void {
    if (state === 'ended' || state === 'fault' || state === 'stopped') return
    stopTimer()
    socket = null
    stats.posesUnsent += poses.length
    poses.length = 0
    setRenderState({ freeze: true })
    status('ended', { reason, code })
  }

  function fail(reason: string, code: number = CLOSE.normal): void {
    if (state === 'ended' || state === 'fault' || state === 'stopped') return
    log('error', `motion link: ${reason}`)
    const open = socket
    if (open && state === 'running') {
      try {
        flush() // the runtime keeps a pose for every sample applied (P1)
      } catch {
        // the socket is failing too; the close below reports it
      }
    }
    stopTimer()
    socket = null
    state = 'fault'
    stats.posesUnsent += poses.length
    poses.length = 0
    setRenderState({ freeze: true })
    if (open) {
      try {
        open.close(code, closeReason(reason))
      } catch {
        // already closing
      }
    }
    status('fault', { reason, code })
  }

  function onWelcome(message: Record<string, unknown>): void {
    const data = message.data as WelcomeData | undefined
    if (message.re !== HELLO_ID || !isObject(data) || data.role !== 'motion') {
      fail('the rig runtime answered the hello with an unexpected welcome', CLOSE.protocolError)
      return
    }
    if (!/^1\.\d+$/.test(String(data.version))) {
      fail(`the rig runtime welcomed version ${String(data.version)}, not 1.x`, CLOSE.protocolError)
      return
    }
    if (data.session !== options.session) {
      fail(`the welcome names session ${String(data.session)}, not ${options.session}`,
        CLOSE.protocolError)
      return
    }
    if (options.world !== undefined && data.world !== options.world) {
      fail(`the session runs world ${String(data.world)}, but this scene loaded ${options.world}`,
        CLOSE.protocolError)
      return
    }
    device = data.device
    heartbeatMs = data.heartbeat_ms
    watchdogMs = data.watchdog_ms
    try {
      core = options.createCore(data.epoch, onCoreEvent, { log: onTaskRecord, renderState: onChange })
    } catch (error) {
      fail(`the motion core could not start: ${errorText(error)}`)
      return
    }
    epochs.push({ epoch: data.epoch, world: data.world, cause: 'teleport' })
    silentMs = 0
    status('running', { world: data.world, device, versions: options.versions })
    cancelTimer = env.every(heartbeatMs, tick)
    heartbeat()
    for (const report of waitingReports.splice(0)) forward(report)
  }

  /** Where the agent is. */
  const here = () => epochs[epochs.length - 1]

  /** V1: the world of an epoch or, for a zone that was left as it began, that of the one before. */
  function worldOf(epoch: number, isLeft: boolean): string {
    const i = epochs.findIndex((known) => known.epoch === epoch)
    return epochs[isLeft ? i - 1 : i].world
  }

  function onCoreEvent(event: MotionEvent): void {
    if (event.type === 'teleport') {
      epochs.push({ world: here().world, cause: 'teleport', ...arrival, epoch: event.epoch })
      arrival = null
    }
    const isLeft = event.type === 'zone' && event.edge === 'exit' && event.cause !== 'move'
    const data = linkEvent(event, worldOf(event.epoch, isLeft), here())
    if (data === 'unstamped') stats.unstamped++
    else if (data !== null) pending.push(data)
  }

  function onTaskRecord(record: TaskRecord): void {
    const { source, button } = record
    if (record.type === 'world' && record.edge === 'switch') {
      arrival = { world: record.to, cause: 'world_switch', spawn: record.spawn, source, button }
    } else if (record.type === 'action' && 'teleport' in record.action) {
      arrival = { world: here().world, cause: 'teleport', spawn: record.action.teleport, source, button }
    } else if (record.type === 'fault') taskFault = record.message
    const isLeft = record.type === 'event' && record.event.startsWith('exit:')
      && record.cause !== 'move'
    const data = linkTaskEvent(record, worldOf(record.epoch, isLeft))
    if (data !== null) pending.push(data)
  }

  // Between two samples, where the pose of the last one is with the render host already, a change goes
  // out at once: the first pose of a new world must find it there (./port.ts). A blank is for what is seen
  // now, also where an operator has moved the agent just before: the first pose of that epoch comes only
  // with the next sample, and never if the ball has fallen silent
  function onChange(change: RenderStateChange): void {
    if (isApplying) changes.push(change)
    else {
      const stamp = change.display === 'blank' ? lastPosed : null
      options.postToHost({ type: 'render_state', change: { ...change, ...stamp } })
    }
  }

  function sendPending(): void {
    if (!pending.length) return
    flushPoses()
    for (const data of pending) send({ type: 'event', data })
    stats.events += pending.length
    pending.length = 0
  }

  function onSamples(data: SampleBatchData): void {
    const { seq_source: seqSource, samples } = data ?? {}
    if ((seqSource !== 'device' && seqSource !== 'host') || !Array.isArray(samples)) {
      fail('the rig runtime sent a sample.batch without seq_source or samples', CLOSE.protocolError)
      return
    }
    begin() // the first samples come a moment before the state `running`
    for (let i = 0; i < samples.length; i++) {
      if (state !== 'running') return
      applySample(samples[i], seqSource, i)
    }
  }

  function applySample(sample: SampleBatchData['samples'][number], seqSource: SeqSource,
    index: number): void {
    const c = core as MotionCore
    sendPending() // events the core dispatched between samples (a teleport) go first
    if (failWithTask()) return
    const { world } = here() // of this sample's pose: a task moves the agent on after it
    const gap = sample?.gap
    if (!Number.isSafeInteger(gap) || gap < 0) {
      fail(`sample.batch sample ${index}: gap must be an integer >= 0`, CLOSE.protocolError)
      return
    }
    // S3: the gap's event first, stamped with this sample (the core moves nothing before it)
    if (gap > 0) {
      pending.push({
        kind: 'seq_gap', seq: sample.seq, epoch: c.epoch, t_dev_us: sample.t_dev_us, world,
        lost: gap,
      })
    }
    let record: PoseRecord | null
    isApplying = true
    try {
      record = c.apply({
        seq: sample.seq, seq_source: seqSource, t_dev_us: sample.t_dev_us, dt_us: sample.dt_us,
        d: sample.d,
      })
    } catch (error) {
      pending.length = 0
      fail(`sample.batch sample ${index} cannot be applied: ${errorText(error)}`,
        error instanceof TypeError ? CLOSE.protocolError : CLOSE.normal)
      return
    } finally {
      isApplying = false
    }
    if (record === null) {
      // A sample that is not after the last one (S1 rules it out): no pose, reported once each
      pending.length = 0
      stats.regressions++
      sendError('bad_message', `sample ${sample.seq} is not after sample ${String(c.lastSeq)}: `
        + 'it was not applied')
      return
    }
    let pose: Pose
    try {
      pose = linkPose(record)
    } catch (error) {
      pending.length = 0 // stamped with a sample that has no pose
      fail(errorText(error))
      return
    }
    if (world !== posesWorld) flushPoses() // P3
    posesWorld = world
    poses.push(pose)
    stats.samples++
    lastPosed = { seq: record.seq, epoch: record.epoch, t_dev_us: record.t_dev_us }
    // The change first: a frame can be drawn between any two messages
    for (const change of changes.splice(0)) options.postToHost({ type: 'render_state', change })
    options.postToHost({ type: 'pose', pose: portPose(record) })
    epochs.splice(0, epochs.length - 1)
    sendPending()
    if (failWithTask()) return
    if (lastHeartbeatAt === null || env.now() - lastHeartbeatAt >= heartbeatMs) heartbeat()
  }

  /**
   * Fails the link if a mistake in the experiment has stopped the task; its events are sent first, and the
   * answers to all commands, which the end of the task has decided. No sample is applied meanwhile.
   */
  function failWithTask(): boolean {
    if (taskFault !== null && unanswered === 0) fail(`the task stopped: ${taskFault}`)
    return taskFault !== null
  }

  /**
   * An operator's action. The core does it, if it has a task, and looks at all of it itself (README.md).
   * Once the link has ended there is nobody to answer any more.
   */
  function onCommand({ id, data }: Record<string, unknown>): void {
    if (typeof id !== 'string' || !isObject(data)) {
      sendError('bad_message', 'a command must have an id and data', id)
      return
    }
    const { action, apply_seq: applySeq, trial } = data as Partial<CommandData>
    const answer: Promise<Performed> = core?.perform?.(action as Action, { source: 'operator', applySeq, trial })
      ?? Promise.resolve({ refused: 'This session has no task, and only a task can do this.' })
    unanswered++
    answer.then((done) => {
      unanswered--
      if (state !== 'running') return
      flush()
      if ('seq' in done) send({ type: 'ack', re: id, data: { applied_seq: done.seq } })
      else sendError('refused', done.refused, id)
      failWithTask()
    }).catch((error: unknown) => fail(`a command could not be answered: ${errorText(error)}`))
  }

  function onRunning(type: string, message: Record<string, unknown>): void {
    switch (type) {
      case 'sample.batch':
        onSamples(message.data as SampleBatchData)
        return
      case 'command':
        onCommand(message)
        return
      case 'heartbeat': {
        const now = env.now()
        if (lastRuntimeHeartbeatAt !== null) {
          stats.maxRuntimeHeartbeatGapMs = Math.max(stats.maxRuntimeHeartbeatGapMs,
            now - lastRuntimeHeartbeatAt)
        }
        lastRuntimeHeartbeatAt = now
        silentMs = 0
        stats.runtimeHeartbeats++
        return
      }
      case 'session.state': {
        const data = message.data as { state?: unknown, reason?: unknown, experiment?: unknown, driver?: SessionStateData['driver'], rehearsal?: true } | undefined
        const run = data?.experiment, { experiment: opened } = options
        if (opened !== undefined && typeof run === 'string' && run !== experimentId(opened)) {
          fail(`the session runs the experiment ${run}, but this scene opened ${opened}`, CLOSE.protocolError)
          return
        }
        const before = sessionState
        sessionState = typeof data?.state === 'string' ? data.state : sessionState
        sessionReason = typeof data?.reason === 'string' ? data.reason : undefined
        if (sessionState === 'running' || sessionState === 'stopping') begin()
        if (data?.driver !== driver) options.rehearsal?.driver(driver = data?.driver)
        if (data?.rehearsal) options.rehearsal?.isOne()
        // The runtime waits a moment for the frames that the render host still holds (section 11)
        if (sessionState === 'stopping' && before !== 'stopping') options.postToHost({ type: 'flush' })
        // The end is near: the runtime closes the connection after the final state, so every
        // pose goes out now (P1)
        if (sessionState !== null && FLUSH_SESSION_STATES.has(sessionState)) flush()
        return
      }
      case 'error': {
        stats.runtimeErrors++
        const data = message.data as { code?: unknown, message?: unknown } | undefined
        log('warn', `motion link: the rig runtime reported ${String(data?.code)}: `
          + String(data?.message))
        return
      }
      case 'welcome':
      case 'ack':
        stats.ignored++
        return
      default:
        // E5: a later version's type, logged once and ignored; a request gets unknown_type
        stats.ignored++
        if (!unknownTypes.has(type)) {
          unknownTypes.add(type)
          log('info', `motion link: ignoring messages of type ${type}`)
        }
        if (typeof message.id === 'string') {
          sendError('unknown_type', `this motion client does not know the type ${type}`,
            message.id)
        }
    }
  }

  function onMessage(text: unknown): void {
    let message: unknown
    try {
      message = JSON.parse(String(text))
    } catch (error) {
      if (state === 'running') sendError('bad_json', errorText(error))
      return
    }
    const type = isObject(message) && typeof message.type === 'string' ? message.type : null
    if (type === null) {
      if (state === 'running') sendError('bad_message', 'a message must be an object with a type')
      return
    }
    const m = message as Record<string, unknown>
    if (state === 'connecting') {
      if (type === 'welcome') onWelcome(m)
      else if (type === 'error') {
        const data = m.data as { code?: unknown, message?: unknown } | undefined
        refusal = `the rig runtime refused the motion client: ${String(data?.code)}: `
          + String(data?.message)
      } else stats.ignored++
    } else if (state === 'running') {
      try {
        onRunning(type, m)
      } catch (error) {
        fail(`the motion worker failed on a ${type} message: ${errorText(error)}`)
      }
    }
  }

  function onClose(code: number, reason: string): void {
    socket = null
    if (state === 'ended' || state === 'fault' || state === 'stopped') return
    if (code === SESSION_ENDED || isFinal()) {
      const why = sessionReason ? `: ${sessionReason}` : ''
      end(`the session ended${sessionState ? ` (${sessionState})` : ''}${why}`, code)
    } else if (state === 'connecting') {
      fail(refusal ?? `could not connect to the rig runtime at ${options.url} (close code ${code}`
        + `${reason ? `: ${reason}` : ''})`, code)
    } else {
      fail(`the link to the rig runtime closed (code ${code}${reason ? `: ${reason}` : ''})`, code)
    }
  }

  function start(): void {
    if (started) throw new Error('motion link: start() was called twice')
    started = true
    status('connecting')
    try {
      socket = env.connect(options.url, {
        open() {
          if (state !== 'connecting') return
          send({
            type: 'hello', id: HELLO_ID,
            data: {
              protocol: PROTOCOL, version: LINK_VERSION, role: 'motion', client: options.client,
              session: options.session, versions: options.versions, ...options.provenance,
            },
          })
        },
        message(data) {
          countSilence()
          onMessage(data)
          countedAt = env.now() // B2: heartbeats may wait behind it, so its time is not silence
        },
        close: onClose,
      })
    } catch (error) {
      fail(`could not connect to the rig runtime at ${options.url}: ${errorText(error)}`)
    }
  }

  function forward(report: unknown): void {
    send({ type: 'render.report', data: report })
    stats.reportsForwarded++
  }

  function fromRenderHost(message: unknown): void {
    if (!isObject(message) || message.type !== 'render_report' || !isObject(message.report)) {
      stats.ignored++
      log('warn', 'motion link: the render port carried a message that is not a render_report')
      return
    }
    if (state === 'running') {
      try {
        forward(message.report)
      } catch (error) {
        fail(`a render report could not be sent: ${errorText(error)}`)
      }
    } else if (state === 'connecting' && waitingReports.length < MAX_WAITING_REPORTS) {
      waitingReports.push(message.report)
    } else stats.reportsDropped++
  }

  function tellTrouble(what: Parameters<MotionLink['tellTrouble']>[0]): void {
    if (state === 'running' && lastPosed) pending.push({ kind: 'walker', ...lastPosed, epoch: here().epoch, world: here().world, ...what })
  }

  function stop(reason = 'the scene closed'): void {
    if (state === 'stopped') return
    const open = state === 'running' || state === 'connecting' ? socket : null
    if (open && state === 'running') {
      try {
        flush()
      } catch {
        // closing anyway
      }
    }
    stopTimer()
    socket = null
    state = 'stopped'
    if (open) {
      try {
        open.close(CLOSE.normal, closeReason(reason))
      } catch {
        // already closing
      }
    }
    status('stopped', { reason })
  }

  return {
    get state() { return state },
    get stats() { return stats },
    get core() { return core },
    start,
    fromRenderHost,
    tellTrouble,
    setRenderState,
    stop,
    fail,
  }
}

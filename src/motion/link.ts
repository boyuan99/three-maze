// The motion worker's link to the rig runtime (plan item MOT-12; ADR-0003 1a; ADR-0002 Motion
// worker): the client end of three-maze/link v1, role motion (protocol/v1/SPEC.md, core subset).
// It sends the hello, applies every sample of every sample.batch to the motion core in seq order,
// sends a pose for each sample and the core's events to the runtime, keeps the heartbeat, and posts
// each pose to the render host as soon as its sample is applied (./port.ts). worker.ts runs it in
// the motion worker with a WebSocket and the real clock; the tests run it with a mock socket and a
// mock clock.
//
// With the rule ids of SPEC.md:
// - C1, C5: hello first, with the session and the versions; nothing else before the welcome.
// - C4: the motion core starts in the welcome's epoch; poses and events name the welcome's world.
// - S1, P1: the samples of a batch are applied in order, each once, and each applied sample gives
//   exactly one pose, which goes to the runtime (pose.batch) and to the render host (port).
// - S3: a sample with gap > 0 gives a seq_gap event stamped with it, whoever numbered the samples
//   (the core's own seq_gap event, from a jump in seq, is not sent: for seq_source device it is the
//   same gap, and for host the gap shows only in the sample's `gap`).
// - P2, V2: the poses up to and including a sample are sent before any event stamped with it;
//   otherwise poses are sent about every 20 ms with the heartbeat; events go in the order the core
//   dispatched them, those dispatched between samples (a teleport) with the next heartbeat at the
//   latest.
// - B1: a heartbeat every heartbeat_ms from the welcome on, from a timer, and also between samples
//   when a long batch keeps the worker busy, so the gaps stay short whatever the batch size.
// - B2: no heartbeat from the runtime for longer than watchdog_ms: the runtime is unresponsive,
//   and the link fails (below). Time the worker itself spent on a long message does not count:
//   heartbeats that arrived meanwhile wait behind it in the socket's queue.
// - E5, Q2: unknown message types are counted and ignored (a request of an unknown type gets
//   error unknown_type); a frame that is not JSON gets error bad_json.
// - render.report: what the render host posts on the port is forwarded unchanged (section 11);
//   reports posted before the welcome wait for it.
//
// Failure (plan item MOT-12): when the link is refused, closes or goes silent, or a sample cannot
// be applied, the worker freezes the stimulus (a render-state change with freeze: true), reports
// state `fault` to the scene window, which shows its error screen, and closes the socket. Nothing
// resumes on its own: a mid-trial resume is phase 2 (decision D20), and the runtime refuses a
// second motion client for a session anyway (decision log, default 54). The end of a session
// (session.state complete or aborted, close code 4004) is not a fault: state `ended`, also frozen.
//
// Not here, because the core subset of the protocol has no messages for them: commands from the
// runtime (teleport, setGain, freeze, display with apply_seq and epoch; plan item DPR-05b) and a
// teleport to the start spawn before the first sample (decision log, default 47): an event before
// the first sample has no sample to be stamped with, and every event of the protocol needs one.
import type {
  EventData, HeartbeatData, MotionDevice, Pose, SampleBatchData, Versions, WelcomeData,
} from '../protocol/linkTypes.ts'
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

export interface MotionLinkOptions {
  url: string
  session: string
  /** The world the scene loaded: the welcome must name the same one (if given). */
  world?: string
  /** The client program for the hello, for example {impl: 'three-maze-motion-worker', ...}. */
  client: { impl: string, version: string }
  /** Versions for the hello and the session record (rule C5). */
  versions: Versions
  /** Creates the motion core in the epoch the welcome names; onEvent gets all its events. */
  createCore(epoch: number, onEvent: (event: MotionEvent) => void): MotionCore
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
  readonly core: MotionCore | null
  /** Opens the socket; the hello goes out when it is open. */
  start(): void
  /** A message from the render port (./port.ts FromRenderHost). */
  fromRenderHost(message: unknown): void
  /**
   * Posts a render-state change, stamped with the seq and t_dev of the last sample whose pose was
   * posted and with the epoch.
   */
  setRenderState(change: Omit<RenderStateChange, 'seq' | 'epoch' | 't_dev_us'>): void
  /** The scene closes: poses not yet sent go out, then the socket closes with code 1000. */
  stop(reason?: string): void
  /** Fails the link (see the file comment); code is the close code to send, if the socket is open. */
  fail(reason: string, code?: number): void
}

const FINAL_SESSION_STATES = new Set(['complete', 'aborted'])
const FLUSH_SESSION_STATES = new Set(['stopping', 'complete', 'aborted'])

/** A string the protocol's Text type admits (common.schema.json; rule E3). */
export function linkText(value: string): string {
  const clean = value
    .replace(/[/\\\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\.([Pp][Yy][CcDdOoWw]?)(?![A-Za-z0-9_])/g, ' $1')
    .trim()
  return (clean || '-').slice(0, 500)
}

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

/**
 * The link event of a motion-core event: null for the events the protocol does not carry
 * (seq_gap, which the link takes from the sample's gap; seq_regression; params, whose commands are
 * DPR-05b's) and for guard recoveries that did not come out clear (the guard undo that follows is
 * sent); 'unstamped' for an event before the first sample.
 */
export function linkEvent(event: MotionEvent, world: string): EventData | null | 'unstamped' {
  switch (event.type) {
    case 'seq_gap':
    case 'seq_regression':
    case 'params':
      return null
    case 'zone':
    case 'teleport':
      if (event.seq === null || event.t_dev_us === null) return 'unstamped'
      if (event.type === 'zone') {
        return {
          kind: 'zone', seq: event.seq, epoch: event.epoch, t_dev_us: event.t_dev_us, world,
          zone: event.zone, edge: event.edge, cause: event.cause,
        }
      }
      return {
        kind: 'teleport_applied', seq: event.seq, epoch: event.epoch, t_dev_us: event.t_dev_us,
        world, x: event.x, feet_y: event.feetY, z: event.z, yaw: event.yaw,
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

/** A close reason: at most 123 bytes of UTF-8 (RFC 6455), so printable ASCII only. */
const closeReason = (reason: string) => reason.replace(/[^\x20-\x7e]/g, '?').slice(0, 120)

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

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
  let core: MotionCore | null = null
  let world = options.world ?? ''
  let device: MotionDevice | undefined
  let heartbeatMs = 20
  let watchdogMs = 100
  let cancelTimer: (() => void) | null = null
  // times on env.now(), ms
  let welcomedAt = 0
  let lastHeartbeatAt: number | null = null
  let lastRuntimeHeartbeatAt: number | null = null
  let workedUntil = 0
  let sessionState: string | null = null
  let refusal: string | null = null
  // the last sample whose pose went to the render host: render-state changes carry its stamp
  let lastPosed: { seq: number, t_dev_us: number } | null = null
  const poses: Pose[] = []
  // events of the sample being applied, sent once its pose has gone out (P2)
  const pending: EventData[] = []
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

  // ADR-0003 1a: stamped with the seq and t_dev of the last sample whose pose the render host got,
  // not the core's last seq, which a sample that failed half way has already taken: the host would
  // wait for that sample's pose forever
  function stamp(change: Omit<RenderStateChange, 'seq' | 'epoch' | 't_dev_us'>): RenderStateChange {
    const stamped: RenderStateChange = { ...change, epoch: core?.epoch ?? 0 }
    if (lastPosed) {
      stamped.seq = lastPosed.seq
      stamped.t_dev_us = lastPosed.t_dev_us
    }
    return stamped
  }

  function setRenderState(change: Omit<RenderStateChange, 'seq' | 'epoch' | 't_dev_us'>): void {
    options.postToHost({ type: 'render_state', change: stamp(change) })
  }

  function stopTimer(): void {
    cancelTimer?.()
    cancelTimer = null
  }

  function flushPoses(): void {
    while (poses.length) {
      const batch = poses.splice(0, MAX_POSE_BATCH)
      send({ type: 'pose.batch', data: { world, poses: batch } })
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
    send({ type: 'heartbeat', data })
    if (lastHeartbeatAt !== null) {
      stats.maxHeartbeatGapMs = Math.max(stats.maxHeartbeatGapMs, now - lastHeartbeatAt)
    }
    lastHeartbeatAt = now
    stats.heartbeatsSent++
  }

  // The timer: poses, heartbeat and the watchdog on the runtime's heartbeats (B1, B2)
  function tick(): void {
    if (state !== 'running') return
    try {
      heartbeat()
    } catch (error) {
      fail(`the heartbeat could not be sent: ${errorText(error)}`)
      return
    }
    const now = env.now()
    const heard = Math.max(lastRuntimeHeartbeatAt ?? welcomedAt, workedUntil)
    if (now - heard > watchdogMs) {
      fail(`no heartbeat from the rig runtime for ${Math.round(now - heard)} ms (the limit is `
        + `${watchdogMs} ms)`, CLOSE.heartbeatTimeout)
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
    world = data.world
    device = data.device
    heartbeatMs = data.heartbeat_ms
    watchdogMs = data.watchdog_ms
    try {
      core = options.createCore(data.epoch, onCoreEvent)
    } catch (error) {
      fail(`the motion core could not start: ${errorText(error)}`)
      return
    }
    welcomedAt = env.now()
    status('running', { world, device, versions: options.versions })
    cancelTimer = env.every(heartbeatMs, tick)
    heartbeat()
    for (const report of waitingReports.splice(0)) forward(report)
  }

  function onCoreEvent(event: MotionEvent): void {
    const data = linkEvent(event, world)
    if (data === 'unstamped') stats.unstamped++
    else if (data !== null) pending.push(data)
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
    for (let i = 0; i < samples.length; i++) {
      if (state !== 'running') return
      applySample(samples[i], seqSource, i)
    }
  }

  function applySample(sample: SampleBatchData['samples'][number], seqSource: SeqSource,
    index: number): void {
    const c = core as MotionCore
    sendPending() // events the core dispatched between samples (a teleport) go first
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
    poses.push(pose)
    stats.samples++
    lastPosed = { seq: record.seq, t_dev_us: record.t_dev_us }
    options.postToHost({ type: 'pose', pose: portPose(record) })
    sendPending()
    if (lastHeartbeatAt === null || env.now() - lastHeartbeatAt >= heartbeatMs) heartbeat()
  }

  function onRunning(type: string, message: Record<string, unknown>): void {
    switch (type) {
      case 'sample.batch':
        onSamples(message.data as SampleBatchData)
        return
      case 'heartbeat': {
        const now = env.now()
        if (lastRuntimeHeartbeatAt !== null) {
          stats.maxRuntimeHeartbeatGapMs = Math.max(stats.maxRuntimeHeartbeatGapMs,
            now - lastRuntimeHeartbeatAt)
        }
        lastRuntimeHeartbeatAt = now
        stats.runtimeHeartbeats++
        return
      }
      case 'session.state': {
        const data = message.data as { state?: unknown } | undefined
        sessionState = typeof data?.state === 'string' ? data.state : sessionState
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
    const t0 = env.now()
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
    const t1 = env.now()
    // B2: heartbeats that arrived while this message was handled wait behind it
    if (t1 - t0 >= heartbeatMs) workedUntil = t1
  }

  function onClose(code: number, reason: string): void {
    socket = null
    if (state === 'ended' || state === 'fault' || state === 'stopped') return
    if (code === SESSION_ENDED || (sessionState !== null && FINAL_SESSION_STATES.has(sessionState))) {
      end(`the session ended${sessionState ? ` (${sessionState})` : ''}`, code)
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
              session: options.session, versions: options.versions,
            },
          })
        },
        message: onMessage,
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
    setRenderState,
    stop,
    fail,
  }
}

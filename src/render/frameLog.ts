// The frame log of the render host (plan item REN-11; ADR-0003 1d and Decision 2): one record per
// frame from renderer ready on, sent to the rig runtime as `render.report` `frames` batches through
// the motion worker (link protocol v1, section 11; the worker forwards each report unchanged). The
// runtime writes them to frames.tsv (threemaze/record/recorder.py), the input of the gate analysis
// (docs/timing/gate-analysis.md, section 2), which reads them without conversion.
//
// - Per frame the host records, into preallocated typed arrays (no allocation on the frame path):
//   the frame index, the rAF timestamp, performance.now() at the callback's entry and exit, the
//   epoch, the pose presented (seq, the later seq when interpolating, the device time shown; for a
//   blanked frame the pose it would have drawn), and the flags: blanked, frozen, document hidden,
//   WebGL context lost, programs or textures rose after ready, the colour of a transition between
//   two worlds in the picture (veiled), nothing but that colour (covered), and, in a rehearsal, a heading that
//   is not that of the pose but that of a person's mouse, ahead of the ball (looked). Hidden is set if the
//   page was hidden at any time since the previous frame, context lost if it is lost by this one.
// - Records go out at the start of a frame, so the cost of a batch falls inside a callback's
//   measured time: at the last frame before the oldest waiting record would have waited
//   flushIntervalMs (default 1 s), the next frame being expected one frame interval (the one that
//   just ended) later. So while frames come at a steady rate a batch holds less than the interval
//   of frames and batches go out at most the interval apart (link protocol, section 11: frames at
//   least every second; rule R3). A batch holds at most 1,000 frames, all of one world (rule R3):
//   every record keeps the world its frame showed. A crash loses at most the records of one interval.
//   Records stay in the ring until they are sent, so a stall loses none: they go out with the first
//   frame after it.
// - Every report names its clock domain: time_origin_us, performance.timeOrigin of the host's
//   realm in whole µs (rule R1); every time is Math.round(performance.now() * 1000) on that clock.
// - Long-task entries (./longTasks.ts, plan item REN-12) are batched with the frames: they go out
//   as `render.report` `long_tasks` with the next batch of frames, or on their own once the oldest
//   has waited the interval.
//
// This module never touches the DOM or a port: whoever runs the host passes `send` (for example a
// MessagePort's post, ./portLink.ts) and tells of the page's visibility (noteHidden).
import type { FrameRecord, LongTaskEntry, RenderReady, RenderReportData } from '../protocol/linkTypes.ts'

/** The frame record's flag bits (link protocol v1, render.report.schema.json, FrameRecord.flags) */
export const FRAME_FLAGS = Object.freeze({
  blank: 1, frozen: 2, hidden: 4, contextLost: 8, postReadyRise: 16, veiled: 32, covered: 64, looked: 128
})

/** At most this many frames, or long-task entries, per batch (render.report.schema.json maxItems) */
export const MAX_BATCH = 1000

/** No frame for so long: the picture stood still. The runtime ends a session that sends fewer frames than this in 3 s (R5) */
const STOOD_STILL_MS = 250
const FEW_FRAMES = 10

/** Long-task entries held unsent at most; beyond that the oldest is dropped and counted */
const TASK_CAPACITY = 10_000

/** The world id grammar of the link protocol (common.schema.json, Id), without its .py rule */
const WORLD_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/

/** What the frame log records of one frame: the host's FrameInfo has these fields (RenderHost.ts) */
export interface FrameLogInput {
  /** requestAnimationFrame timestamp, ms; null for a frame drawn outside the loop (tStartMs is used) */
  tRafMs: number | null
  tStartMs: number
  tEndMs: number
  epoch: number
  seq: number | null
  seqNext: number | null
  tDevUs: number | null
  blank: boolean
  frozen: boolean
  /** How much of the picture the colour of a transition between worlds took, 0 to 1 */
  colorShare: number
  /** In a rehearsal: the heading drawn was that of a person's mouse */
  looked?: boolean
}

/** The renderer's counts after the frame (renderer.info): a rise after ready is flagged */
export interface RendererCounts {
  programs: number
  textures: number
}

export interface FrameLogOptions {
  /** Takes a report (render.report data), to be forwarded unchanged to the rig runtime */
  send(report: RenderReportData): void
  /** The world the first frames show; a host with several worlds then says which one (setWorld) */
  world: string
  /** performance.timeOrigin of the host's realm, ms; default the realm's own */
  timeOriginMs?: number
  /** The longest a record waits before its batch is sent, ms; default 1,000 (rule R3) */
  flushIntervalMs?: number
  /** Records held unsent at most; default 8,192. Beyond that the oldest is dropped and counted */
  capacity?: number
}

export interface FrameLogStats {
  /** Frames recorded since start(), sent, waiting, and dropped because the ring was full */
  recorded: number
  sent: number
  pending: number
  dropped: number
  batches: number
  /** send() calls that threw; their records are kept and sent again an interval later */
  sendErrors: number
  /** Frames flagged for a rise in programs or textures after ready */
  postReadyRises: number
  hiddenFrames: number
  contextLostFrames: number
  /** Long-task entries taken, sent, waiting, and dropped because too many waited */
  tasks: number
  tasksSent: number
  tasksPending: number
  tasksDropped: number
}

export interface FrameLog {
  /** Whether frames are being recorded (between start() and stop()) */
  readonly started: boolean
  /** The world the next frames show */
  readonly world: string
  /** performance.timeOrigin of the host's realm in whole µs: the reports' time_origin_us */
  readonly timeOriginUs: number
  /**
   * Starts recording at renderer ready: the next frame is frame 0, and the renderer's counts now are
   * the baseline a rise is measured from
   */
  start(counts: RendererCounts): void
  /** Records one frame, after it was drawn (the host calls it; allocation-free) */
  record(frame: FrameLogInput, counts: RendererCounts, contextLost?: boolean): void
  /**
   * Called at the start of each frame, nowMs being its start: sends the waiting records if, by the
   * next frame (expected one frame interval later), the oldest would have waited flushIntervalMs or
   * longer, or if a batch is full; true if it sent
   */
  maybeFlush(nowMs: number): boolean
  /** Sends every waiting record now (end of a session, a hidden page, a stopped loop) */
  flush(): void
  /**
   * The world the next frames show. It ends the batch and begins the next one; both go out when they
   * are due, so that the frame of a change of worlds has no more to do than another
   */
  setWorld(world: string): void
  /** The page's visibility: a frame is flagged hidden if the page was hidden at any time since the last */
  noteHidden(hidden: boolean): void
  /**
   * A long-task entry (./longTasks.ts), sent with the frames as a long_tasks report, until stop();
   * taken before start() too, so that entries of the warm-up are not lost (the gate analysis lists
   * tasks outside the session's frames apart)
   */
  addTask(entry: LongTaskEntry, nowMs?: number): void
  /** Sends what waits and stops recording */
  stop(): void
  stats(): FrameLogStats
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const us = (ms: number) => Math.round(ms * 1000)

/** The session header's fields of the ready report: what the frame log's frames were drawn on */
export type SessionHeader = Pick<RenderReady, 'host' | 'fallback_reason' | 'canvas_width' | 'canvas_height' | 'pixel_ratio' | 'refresh_hz' | 'settings'>

/**
 * The frame log's session header, as fields of the `render.report` `ready` report (link protocol
 * v1, section 11), which REN-8 sends after warm-up with its own fields (warm-up time, programs,
 * textures, asset hashes): host kind (and why it fell back, if it did), drawing-buffer size, pixel
 * ratio, the display's refresh rate when the scene window knows it, and the effective renderer
 * settings (host.info(): describeRenderer). The GPU string and the software versions have no field
 * in the frozen v1 core subset: the session record takes the GPU from rig:info (REN-1) and the
 * versions from the motion worker's hello (rule C5).
 */
export function sessionHeader(
  info: { drawingBuffer: readonly [number, number], pixelRatio: number, settings: Readonly<Record<string, boolean | number | string>> },
  host: 'main' | 'worker',
  display: { refreshHz?: number, fallbackReason?: string } = {}
): SessionHeader {
  const header: SessionHeader = {
    host, canvas_width: info.drawingBuffer[0], canvas_height: info.drawingBuffer[1], pixel_ratio: info.pixelRatio,
    settings: { ...info.settings }
  }
  if (display.fallbackReason !== undefined) header.fallback_reason = display.fallbackReason
  if (display.refreshHz !== undefined) header.refresh_hz = display.refreshHz
  return header
}

/** The world, if it can be named in a report; throws a TypeError otherwise */
export function checkWorldId(world: string): string {
  if (typeof world === 'string' && WORLD_ID.test(world)) return world
  throw new TypeError(`render host: world ${JSON.stringify(world)} is not an id`)
}

export function createFrameLog(options: FrameLogOptions): FrameLog {
  if (typeof options.send !== 'function') throw new TypeError('frame log: send must be a function')
  /** The worlds that frames have shown, each once, and which of them the next frames show */
  const worlds = [checkWorldId(options.world)]
  let shown = 0
  const timeOriginMs = options.timeOriginMs ?? performance.timeOrigin
  if (!finite(timeOriginMs) || timeOriginMs < 0) throw new TypeError(`frame log: timeOriginMs must be a time >= 0 (got ${timeOriginMs})`)
  const timeOriginUs = us(timeOriginMs)
  const intervalMs = options.flushIntervalMs ?? 1000
  if (!finite(intervalMs) || intervalMs <= 0 || intervalMs > 1000) {
    throw new RangeError(`frame log: flushIntervalMs must be in (0, 1000] (got ${intervalMs})`)
  }
  const capacity = options.capacity ?? 8192
  if (!Number.isSafeInteger(capacity) || capacity < MAX_BATCH) throw new RangeError(`frame log: capacity must be a whole number >= ${MAX_BATCH}`)

  // The ring: record i of the waiting ones is at (head + i) % capacity
  const index = new Float64Array(capacity)
  const tRaf = new Float64Array(capacity)
  const tStart = new Float64Array(capacity)
  const tEnd = new Float64Array(capacity)
  const epoch = new Float64Array(capacity)
  const seq = new Float64Array(capacity) // -1: none
  const seqNext = new Float64Array(capacity) // -1: none
  const tDev = new Float64Array(capacity) // -1: none
  const flags = new Uint8Array(capacity)
  const worldOf = new Uint32Array(capacity) // an index into worlds
  let head = 0
  let size = 0

  let started = false
  let nextIndex = 0
  let lastPrograms = 0
  let lastTextures = 0
  let hiddenNow = false
  let hiddenSince = false
  let retryAtMs = -Infinity
  let hasStood = false
  let stopped = false
  // Long-task entries waiting, and when the oldest of them was taken (local ms)
  let tasks: LongTaskEntry[] = []
  let oldestTaskMs = 0
  const stats: FrameLogStats = {
    recorded: 0, sent: 0, pending: 0, dropped: 0, batches: 0, sendErrors: 0, postReadyRises: 0, hiddenFrames: 0,
    contextLostFrames: 0, tasks: 0, tasksSent: 0, tasksPending: 0, tasksDropped: 0
  }

  function start(counts: RendererCounts): void {
    if (started) throw new Error('frame log: already started')
    if (stopped) throw new Error('frame log: stopped')
    started = true
    nextIndex = 0
    lastPrograms = counts.programs
    lastTextures = counts.textures
  }

  function record(frame: FrameLogInput, counts: RendererCounts, contextLost = false): void {
    if (!started) return
    let flag = (frame.blank ? FRAME_FLAGS.blank : 0) | (frame.frozen ? FRAME_FLAGS.frozen : 0)
    if (frame.colorShare > 0) flag |= FRAME_FLAGS.veiled
    if (frame.colorShare === 1) flag |= FRAME_FLAGS.covered
    if (frame.looked) flag |= FRAME_FLAGS.looked
    if (hiddenNow || hiddenSince) flag |= FRAME_FLAGS.hidden
    if (contextLost) flag |= FRAME_FLAGS.contextLost
    if (counts.programs > lastPrograms || counts.textures > lastTextures) flag |= FRAME_FLAGS.postReadyRise
    hiddenSince = false
    lastPrograms = counts.programs
    lastTextures = counts.textures

    let at: number
    if (size === capacity) {
      // Full (send() keeps failing): the oldest record goes; the frame index shows the gap downstream
      at = head
      head = (head + 1) % capacity
      stats.dropped++
    } else {
      at = (head + size) % capacity
      size++
    }
    index[at] = nextIndex++
    tStart[at] = frame.tStartMs
    tRaf[at] = frame.tRafMs ?? frame.tStartMs
    tEnd[at] = frame.tEndMs
    epoch[at] = frame.epoch
    seq[at] = frame.seq ?? -1
    seqNext[at] = frame.seqNext ?? -1
    tDev[at] = frame.tDevUs ?? -1
    flags[at] = flag
    worldOf[at] = shown
    stats.recorded++
    if (flag & FRAME_FLAGS.postReadyRise) stats.postReadyRises++
    if (flag & FRAME_FLAGS.hidden) stats.hiddenFrames++
    if (flag & FRAME_FLAGS.contextLost) stats.contextLostFrames++
  }

  /** The waiting records, oldest first, as frame records (allocates: once per batch, not per frame) */
  function batch(count: number): FrameRecord[] {
    const out: FrameRecord[] = new Array(count)
    for (let i = 0; i < count; i++) {
      const at = (head + i) % capacity
      const r: FrameRecord = {
        frame: index[at]!, t_raf_us: us(tRaf[at]!), t_start_us: us(tStart[at]!), t_end_us: us(tEnd[at]!),
        epoch: epoch[at]!, flags: flags[at]!
      }
      if (seq[at]! >= 0) r.seq = seq[at]!
      if (seqNext[at]! >= 0) r.seq_next = seqNext[at]!
      if (tDev[at]! >= 0) r.t_dev_us = Math.round(tDev[at]!)
      out[i] = r
    }
    return out
  }

  /** Sends one report; false (counted, retried an interval later) if send threw */
  function trySend(report: RenderReportData, nowMs: number | null): boolean {
    try {
      options.send(report)
      return true
    } catch {
      stats.sendErrors++
      if (nowMs !== null) retryAtMs = nowMs + intervalMs
      return false
    }
  }

  /** Sends the waiting long-task entries in reports of at most MAX_BATCH */
  function sendTasks(nowMs: number | null): boolean {
    while (tasks.length > 0) {
      const entries = tasks.slice(0, MAX_BATCH)
      if (!trySend({ kind: 'long_tasks', time_origin_us: timeOriginUs, entries }, nowMs)) return false
      tasks = tasks.slice(entries.length)
      stats.tasksSent += entries.length
      stats.batches++
    }
    return true
  }

  /** How many of the oldest records can go into one batch: at most MAX_BATCH, and all of one world */
  function batchSize(): number {
    let count = 1
    while (count < Math.min(size, MAX_BATCH) && worldOf[(head + count) % capacity] === worldOf[head]) count++
    return count
  }

  /**
   * Sends the waiting records in batches, then the long-task entries; stops at the first send that throws
   */
  function sendAll(nowMs: number | null): void {
    while (size > 0) {
      const count = batchSize()
      const report: RenderReportData = {
        kind: 'frames', time_origin_us: timeOriginUs, world: worlds[worldOf[head]!]!, frames: batch(count)
      }
      if (!trySend(report, nowMs)) return
      head = (head + count) % capacity
      size -= count
      stats.sent += count
      stats.batches++
    }
    sendTasks(nowMs)
  }

  function maybeFlush(nowMs: number): boolean {
    if ((size === 0 && tasks.length === 0) || nowMs < retryAtMs) return false
    // The next frame is expected one frame interval later: the one from the newest record to now
    const ahead = size > 0 ? Math.max(0, nowMs - tStart[(head + size - 1) % capacity]!) : 0
    // The picture stood still and moves again: whoever waits for frames (SPEC.md, R5) hears it at once, not a second later
    if (ahead > STOOD_STILL_MS) hasStood = true
    const isBack = hasStood && ahead <= STOOD_STILL_MS && size >= FEW_FRAMES
    if (isBack) hasStood = false
    const framesDue = size > 0 && (nowMs + ahead - tStart[head]! >= intervalMs || size >= MAX_BATCH || isBack)
    const tasksDue = tasks.length > 0 && (nowMs + ahead - oldestTaskMs >= intervalMs || tasks.length >= MAX_BATCH)
    if (!framesDue && !tasksDue) return false
    const before = stats.batches
    sendAll(nowMs)
    return stats.batches > before
  }

  function addTask(entry: LongTaskEntry, nowMs: number = performance.now()): void {
    if (stopped) return
    if (tasks.length === 0) oldestTaskMs = nowMs
    if (tasks.length >= TASK_CAPACITY) {
      tasks.shift()
      stats.tasksDropped++
    }
    tasks.push(entry)
    stats.tasks++
  }

  function flush(): void {
    sendAll(null)
  }

  function setWorld(next: string): void {
    if (next === worlds[shown]) return
    shown = worlds.indexOf(checkWorldId(next))
    if (shown < 0) shown = worlds.push(next) - 1
  }

  function noteHidden(hidden: boolean): void {
    hiddenNow = hidden
    if (hidden) hiddenSince = true
  }

  function stop(): void {
    flush()
    started = false
    stopped = true
  }

  return {
    get started() { return started },
    get world() { return worlds[shown]! },
    timeOriginUs,
    start,
    record,
    maybeFlush,
    flush,
    setWorld,
    noteHidden,
    addTask,
    stop,
    stats: () => ({ ...stats, pending: size, tasksPending: tasks.length })
  }
}

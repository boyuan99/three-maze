// The render host (ADR-0003 Decision 1c; plan item REN-9): draws the experiment scene into a canvas
// it is given, an HTMLCanvasElement in the scene window or an OffscreenCanvas in a worker. Size,
// pixel ratio, poses and render-state changes arrive as calls or as messages; the host owns the
// renderer, the scene graph and the camera. It never touches the window, the document, DOM events
// or Vue (src/render/tsconfig.json has no DOM library; test/frontend/render/domScan.test.ts), so the
// same code can move into a render worker (ADR-0003 Decision 3).
//
// The camera stands on the pose the presentation shows (./presentation.ts, plan item REN-10): at
// its feet plus the eye height, turned by its yaw, with no other offset (ADR-0001 R1, R3; eyePose in
// src/motion/core.ts). The presentation picks the pose from MOT-13's pose history, 'latest' or
// 'smooth' as the caller configures it (no default: D17), and applies stamped render-state changes
// at the first frame that shows their sample. Until the content is warmed up and a first pose has
// arrived, and while the display is blanked, frames are cleared to black (D14 a) and still counted.
//
// Warm-up before ready (plan item REN-8, ./warmup.ts): warmUp() refuses content with an asset that
// did not load, uploads every texture, compiles every program and draws one 1 x 1 frame, and returns
// the ready report (render.report ready: the frame log's session header, ./frameLog.ts, with the
// warm-up's own fields). From then on every frame compares the renderer's program and texture counts
// with the frame before and flags a rise (FrameInfo.postReadyRise; the frame log's flag bit 4,
// ADR-0003 1b): a gate session with one must be repeated.
//
// With a frame log (./frameLog.ts, plan item REN-11), every frame from startFrameLog() on (called at
// renderer ready) is recorded after it is drawn, and the waiting records are sent at the start of a
// frame before the oldest has waited the log's interval, so that the cost of a batch is inside a
// measured callback.
//
// The frame-clock check (plan item REN-4, ./clockCheck.ts): checkClock() feeds the rAF timestamps of
// the loop's frames after ready to the display-based check, which gives its 5 s self-test and then a
// result every 5 s to the caller, to go to the runtime and the control window.
import * as THREE from 'three'
import type { PoseRecord } from '../motion/core.ts'
import type { RenderReady, RenderReportDataBase } from '../protocol/linkTypes.ts'
import { createClockCheck } from './clockCheck.ts'
import type { ClockCheck, ClockDisplay, ClockReport } from './clockCheck.ts'
import { AssetLoadError, assetHashes, checkCues, checkProjection, disposeContent, failedAssets } from './content.ts'
import type { RenderContent } from './content.ts'
import { sessionHeader } from './frameLog.ts'
import type { FrameLog, RendererCounts } from './frameLog.ts'
import { checkRenderStateChange, createPresentation } from './presentation.ts'
import type { PresentationOptions, PresentationSettings, RenderStateChange } from './presentation.ts'
import {
  applyStimulusPolicy, BLANK_COLOR, checkSize, createStimulusRenderer, DEFAULT_STIMULUS_SETTINGS, describeRenderer
} from './renderer.ts'
import type { HostCanvas, RenderSettingValue, StimulusPolicyResult, StimulusSettings } from './renderer.ts'
import { warmUpScenes } from './warmup.ts'

/** Eye height above the feet without a rig file value: 3.7, the only validated one (ADR-0001 R3). */
export const DEFAULT_EYE_HEIGHT = 3.7

const POSE_NUMBERS = ['x', 'feetY', 'z', 'yaw'] as const
/** Whole numbers >= 0: the stamp that each frame drawn from the pose carries (ADR-0003 1a) */
const POSE_STAMP = ['seq', 'epoch', 't_dev_us'] as const

/** The part of a motion-core pose record the host draws from (src/motion/core.ts, PoseRecord) */
export type HostPose = Pick<PoseRecord, 'seq' | 'epoch' | 't_dev_us' | 'x' | 'feetY' | 'z' | 'yaw'>

export type { RenderStateChange }

/** The host's inputs as messages, for a MessagePort or a worker */
export type HostMessage =
  | { type: 'pose', pose: HostPose }
  | { type: 'poses', poses: readonly HostPose[] }
  | { type: 'render_state', change: RenderStateChange }
  | { type: 'resize', width: number, height: number, pixelRatio: number }

/** requestAnimationFrame of the realm the host runs in, passed in: the host never names the frame timer */
export interface FrameScheduler {
  request(callback: (time: number) => void): number
  cancel(handle: number): void
}

/** What a frame drew: the scene, or black (blanked, no content yet, not warmed up yet, no pose yet) */
export type FrameOutcome = 'scene' | 'blank' | 'no_content' | 'not_ready' | 'no_pose'

/** The ready report's data (render.report, kind ready; protocol/v1/render.report.schema.json) */
export type RenderReadyReport = RenderReportDataBase & { kind: 'ready' } & RenderReady

export interface HostWarmupOptions {
  /** Which host draws: the scene window's main thread (default) or a worker (ADR-0003 Decision 3) */
  host?: 'main' | 'worker'
  /** Why the main thread draws although a worker was asked for */
  fallbackReason?: string
  /** The refresh rate of the display the scene window is on, as Electron reports it */
  refreshHz?: number
  /** performance.now() when loading began, so that warmup_us covers loading too (default: now) */
  loadStartedMs?: number
  /** ms (./warmup.ts, DEFAULT_COMPILE_TIMEOUT_MS) */
  compileTimeoutMs?: number
}

/** A rise of the program or texture count after ready (ADR-0003 1b) */
export interface PostReadyRise {
  frame: number
  programs: number
  textures: number
}

/** One frame of the host. The same object is updated every frame: copy what must be kept. */
export interface FrameInfo {
  /** Index of the frame: 0 for the host's first, then +1 per frame */
  frame: number
  /** requestAnimationFrame timestamp, ms; null for a frame drawn outside the loop */
  tRafMs: number | null
  /** performance.now() when the frame started and ended, ms */
  tStartMs: number
  tEndMs: number
  outcome: FrameOutcome
  /**
   * The pose presented, null before the first pose: drawn, or shown as black while the display is
   * blanked (outcome tells which), so that every frame names the sample it stands at. seq is the
   * newest record at or before the device time shown (MOT-13's seq_shown), seqNext the later record
   * when the frame interpolated between two (null otherwise), tDevUs the device time shown, µs (a
   * fraction when interpolated)
   */
  seq: number | null
  seqNext: number | null
  tDevUs: number | null
  /** Epoch of the pose presented; 0 before the first pose (the epoch a session starts with) */
  epoch: number
  blank: boolean
  frozen: boolean
  /** Render-state changes applied at this frame */
  changes: number
  /** The program or texture count rose after ready, since the frame before (ADR-0003 1b) */
  postReadyRise: boolean
}

export interface RenderHostInfo {
  /** Drawing area in CSS pixels, and the drawing buffer in device pixels */
  size: [number, number]
  drawingBuffer: [number, number]
  pixelRatio: number
  eyeHeight: number
  /** Effective renderer settings by name (./renderer.ts, describeRenderer) */
  settings: Record<string, RenderSettingValue>
  /** Shader programs, textures and geometries on the GPU (renderer.info) */
  programs: number
  textures: number
  geometries: number
  /** Draw calls and triangles of the last frame that drew the scene */
  calls: number
  triangles: number
  frames: number
  /** What the stimulus policy changed in the content, or null before content */
  policy: StimulusPolicyResult | null
  /** Whether the content is warmed up (warmUp()) */
  ready: boolean
  /** Frames whose program or texture count rose after ready, and the first 100 of them */
  postReadyRises: number
  rises: PostReadyRise[]
  /** The presentation's mode, sample period and delay (for the session record), and its queue */
  presentation: PresentationSettings & { pending: number, late: number }
  /** Cue changes skipped because the content had no such cue when they applied */
  cueMisses: number
  /** Whether the frame log records (null: the host has none) */
  frameLog: { started: boolean } | null
}

export interface RenderHostOptions {
  canvas: HostCanvas
  /** Drawing area in CSS pixels */
  width: number
  height: number
  /** Device pixels per CSS pixel, explicit (the scene window passes its display's ratio) */
  pixelRatio: number
  /**
   * How poses are presented (./presentation.ts): 'latest' or 'smooth', the device's sample period
   * and the smooth mode's delay. Required: the display mode has no default (owner decision D17).
   */
  presentation: PresentationOptions
  /** Eye height above the feet, from the rig file (ADR-0001 R3); default DEFAULT_EYE_HEIGHT */
  eyeHeight?: number
  /** Stimulus settings; the rest are DEFAULT_STIMULUS_SETTINGS (D7 a) */
  settings?: Partial<StimulusSettings>
  /** The renderer class; tests pass a stand-in, since Node has no WebGL */
  WebGLRenderer?: new (parameters: THREE.WebGLRendererParameters) => THREE.WebGLRenderer
  /**
   * The frame log (./frameLog.ts) the host records its frames into from startFrameLog() on, and
   * sends from at the start of frames; flushed when the loop stops
   */
  frameLog?: FrameLog
}

export interface RenderHost {
  readonly renderer: THREE.WebGLRenderer
  readonly camera: THREE.PerspectiveCamera
  readonly settings: Readonly<StimulusSettings>
  readonly eyeHeight: number
  /** Whether the frame loop runs (start()) */
  readonly running: boolean
  /** Whether the content is warmed up: the scene is drawn from then on */
  readonly ready: boolean
  /** Takes the content to draw (disposing of earlier content) and applies the stimulus policy */
  setContent(content: RenderContent): StimulusPolicyResult
  /**
   * Warms up the content (./warmup.ts) and returns the ready report. Rejects with AssetLoadError if an
   * asset did not load, and if the compile times out or the content changes meanwhile.
   */
  warmUp(options?: HostWarmupOptions): Promise<RenderReadyReport>
  /**
   * A pose record, arrived at local time tLocalMs (default performance.now()); records come in seq
   * order. The presentation decides in which frames it is drawn (the host keeps a copy).
   */
  setPose(pose: HostPose, tLocalMs?: number): void
  /** A render-state change: applied at the first frame that shows its sample (unstamped: the next) */
  setRenderState(change: RenderStateChange): void
  resize(width: number, height: number, pixelRatio?: number): void
  /** The calls above as messages: { type: 'pose' | 'poses' | 'render_state' | 'resize', ... } */
  handleMessage(message: HostMessage): void
  /** Draws one frame now; the frame loop calls it with the rAF timestamp */
  renderFrame(tRafMs?: number | null): Readonly<FrameInfo>
  /**
   * Checks the frame clock (./clockCheck.ts) on the loop's frames from ready on, against the display
   * the scene window is on: the self-test after the first 5 s, then a result every 5 s, each given
   * to onReport. A second call replaces the first. An error thrown by onReport does not stop the loop.
   */
  checkClock(display: ClockDisplay | null, onReport: (report: ClockReport) => void, options?: { windowMs?: number }): ClockCheck
  /** Draws a frame on every callback of the scheduler until stop() */
  start(scheduler: FrameScheduler): void
  /** Stops the loop and sends what the frame log holds */
  stop(): void
  /**
   * Starts the frame log at renderer ready (once warmUp() has resolved): the next frame is its frame
   * 0, and the shader programs and textures now are the baseline a rise is flagged from
   */
  startFrameLog(): void
  /** The renderer's shader programs and textures (renderer.info), as the frame log compares them */
  counts(): Readonly<RendererCounts>
  info(): RenderHostInfo
  /** Stops the loop and the frame log, and frees the content and the renderer's GPU resources */
  dispose(): void
}

export function createRenderHost(options: RenderHostOptions): RenderHost {
  const settings: StimulusSettings = Object.freeze({ ...DEFAULT_STIMULUS_SETTINGS, ...options.settings })
  const eyeHeight = options.eyeHeight ?? DEFAULT_EYE_HEIGHT
  if (!(Number.isFinite(eyeHeight) && eyeHeight > 0)) throw new TypeError(`render host: eyeHeight must be > 0 (got ${eyeHeight})`)
  // Checked before the renderer exists, so that a bad option leaves no WebGL context behind
  if (options.presentation === null || typeof options.presentation !== 'object') {
    throw new TypeError("render host: presentation { mode: 'latest' | 'smooth', samplePeriodUs } is required (no default mode: D17)")
  }
  const presentation = createPresentation(options.presentation)
  let width = options.width
  let height = options.height
  let pixelRatio = options.pixelRatio
  const renderer = createStimulusRenderer({
    canvas: options.canvas, width, height, pixelRatio, settings, WebGLRenderer: options.WebGLRenderer
  })
  const camera = new THREE.PerspectiveCamera(75, width / height, 0.1, 1000)
  const frameLog = options.frameLog ?? null
  // Read every frame for the post-ready monitor and the frame log: one object, updated in place
  const rendererCounts: RendererCounts = { programs: 0, textures: 0 }
  const gl = renderer.getContext() as { isContextLost?: () => boolean }
  const contextLost = () => typeof gl.isContextLost === 'function' && gl.isContextLost()

  let content: RenderContent | null = null
  let policy: StimulusPolicyResult | null = null
  let ready = false
  let watched: { programs: number, textures: number } | null = null
  let postReadyRises = 0
  const rises: PostReadyRise[] = []
  let cueMisses = 0
  let frames = 0
  const frame: FrameInfo = {
    frame: -1, tRafMs: null, tStartMs: 0, tEndMs: 0, outcome: 'no_content', seq: null, seqNext: null, tDevUs: null,
    epoch: 0, blank: false, frozen: false, changes: 0, postReadyRise: false
  }

  let clock: { check: ClockCheck, onReport: (report: ClockReport) => void } | null = null
  let scheduler: FrameScheduler | null = null
  let handle: number | null = null
  let running = false
  let disposed = false
  const alive = () => {
    if (disposed) throw new Error('render host: used after dispose()')
  }

  function setContent(next: RenderContent): StimulusPolicyResult {
    alive()
    checkProjection(next.projection)
    checkCues(next)
    if (content && content.scene !== next.scene) disposeContent(content)
    content = next
    ready = false
    watched = null
    camera.fov = next.projection.fov
    camera.near = next.projection.near
    camera.far = next.projection.far
    camera.updateProjectionMatrix()
    policy = applyStimulusPolicy(next.scene, settings, renderer.capabilities.getMaxAnisotropy())
    return policy
  }

  async function warmUp(options: HostWarmupOptions = {}): Promise<RenderReadyReport> {
    alive()
    const target = content
    if (!target) throw new Error('render host: warmUp() needs content (setContent)')
    const t0 = options.loadStartedMs ?? performance.now()
    const failed = failedAssets(target)
    if (failed.length) throw new AssetLoadError(failed)
    ready = false
    watched = null
    camera.position.set(target.start.x, target.start.feetY + eyeHeight, target.start.z)
    camera.rotation.set(0, target.start.yaw, 0)
    const cues = target.cues ? [...target.cues.values()] : undefined
    const warmed = await warmUpScenes(renderer, [{ scene: target.scene, camera, cues }],
      { compileTimeoutMs: options.compileTimeoutMs })
    if (disposed || content !== target) throw new Error('render host: the content changed during the warm-up')
    // The warm-up frame drew one pixel of the scene: black again until the first frame after ready
    renderer.setClearColor(BLANK_COLOR, 1)
    renderer.clear(true, true, true)
    watched = { programs: warmed.programs, textures: warmed.textures }
    ready = true
    const buffer = renderer.getDrawingBufferSize(new THREE.Vector2())
    // The session header (host kind, drawing buffer, pixel ratio, refresh rate, settings) is the
    // frame log's, so that the one ready report carries what the frames were drawn on
    const header = sessionHeader(
      { drawingBuffer: [buffer.x, buffer.y], pixelRatio: renderer.getPixelRatio(), settings: describeRenderer(renderer, settings) },
      options.host ?? 'main', { refreshHz: options.refreshHz, fallbackReason: options.fallbackReason })
    return {
      kind: 'ready',
      time_origin_us: Math.round(performance.timeOrigin * 1000),
      ...header,
      warmup_us: Math.max(0, Math.round((performance.now() - t0) * 1000)),
      programs: warmed.programs,
      textures: warmed.textures,
      geometries: warmed.geometries,
      assets: assetHashes(target.assets)
    }
  }

  function setPose(next: HostPose, tLocalMs = performance.now()): void {
    alive()
    for (const key of POSE_NUMBERS) {
      if (!Number.isFinite(next[key])) throw new TypeError(`render host: pose ${key} must be a finite number (got ${next[key]})`)
    }
    for (const key of POSE_STAMP) {
      if (!Number.isSafeInteger(next[key]) || next[key] < 0) throw new TypeError(`render host: pose ${key} must be an integer >= 0 (got ${next[key]})`)
    }
    // The pose history keeps a copy of what was checked: a caller may reuse its pose object
    presentation.push(next, tLocalMs)
  }

  function setRenderState(change: RenderStateChange): void {
    alive()
    const checked = checkRenderStateChange(change)
    for (const id of Object.keys(checked.cues ?? {})) {
      if (!content?.cues?.has(id)) throw new TypeError(`render host: the content has no cue ${id}`)
    }
    presentation.change(checked)
  }

  function resize(nextWidth: number, nextHeight: number, nextPixelRatio = pixelRatio): void {
    alive()
    checkSize(nextWidth, nextHeight, nextPixelRatio)
    width = nextWidth
    height = nextHeight
    pixelRatio = nextPixelRatio
    renderer.setPixelRatio(pixelRatio)
    renderer.setSize(width, height, false)
    camera.aspect = width / height
    camera.updateProjectionMatrix()
  }

  function handleMessage(message: HostMessage): void {
    switch (message?.type) {
      case 'pose':
        setPose(message.pose)
        break
      case 'poses': {
        const tLocalMs = performance.now()
        for (const pose of message.poses) setPose(pose, tLocalMs)
        break
      }
      case 'render_state':
        setRenderState(message.change)
        break
      case 'resize':
        resize(message.width, message.height, message.pixelRatio)
        break
      default:
        throw new TypeError(`render host: unknown message type ${JSON.stringify((message as { type?: unknown } | null)?.type)}`)
    }
  }

  function renderFrame(tRafMs: number | null = null): Readonly<FrameInfo> {
    alive()
    const tStartMs = performance.now()
    // Records of earlier frames go out at the start of a frame, inside its measured time
    frameLog?.maybeFlush(tStartMs)
    // The frame's time on the local clock: in the loop, the rAF timestamp (vsync-aligned)
    const shown = presentation.frame(tRafMs ?? tStartMs)
    for (const change of shown.applied) {
      if (!change.cues) continue
      for (const [id, visible] of Object.entries(change.cues)) {
        const cue = content?.cues?.get(id)
        if (cue) cue.visible = visible
        else cueMisses++
      }
    }

    const drawn = content && ready && shown.display === 'on' ? shown.pose : null
    if (drawn && content) {
      camera.position.set(drawn.x, drawn.feetY + eyeHeight, drawn.z)
      camera.rotation.set(0, drawn.yaw, 0)
      renderer.render(content.scene, camera)
    } else {
      // The clear colour may have been changed by a scene background colour: black is set each time
      renderer.setClearColor(BLANK_COLOR, 1)
      renderer.clear(true, true, true)
    }

    // After ready: a program compiled or a texture uploaded since the frame before (ADR-0003 1b)
    const now = counts()
    let rose = false
    if (watched) {
      if (now.programs > watched.programs || now.textures > watched.textures) {
        rose = true
        postReadyRises++
        if (rises.length < 100) rises.push({ frame: frames, programs: now.programs, textures: now.textures })
      }
      watched.programs = now.programs
      watched.textures = now.textures
    }

    frame.frame = frames++
    frame.tRafMs = tRafMs
    frame.tStartMs = tStartMs
    frame.outcome = drawn ? 'scene' : !content ? 'no_content' : !ready ? 'not_ready' : !shown.pose ? 'no_pose' : 'blank'
    // The pose presented, drawn or blanked: a frame log record leaves it out only before the first
    // pose (link protocol v1, render.report FrameRecord seq and t_dev_us)
    const presented = shown.pose
    frame.seq = presented ? presented.seq_shown : null
    frame.seqNext = presented && presented.seq_after !== null && presented.alpha > 0 ? presented.seq_after : null
    frame.tDevUs = presented ? presented.t_dev_us : null
    frame.epoch = shown.epoch
    frame.blank = shown.display === 'blank'
    frame.frozen = shown.frozen
    frame.changes = shown.applied.length
    frame.postReadyRise = rose
    frame.tEndMs = performance.now()
    if (frameLog?.started) frameLog.record(frame, now, contextLost())
    return frame
  }

  function counts(): Readonly<RendererCounts> {
    rendererCounts.programs = renderer.info.programs?.length ?? 0
    rendererCounts.textures = renderer.info.memory.textures
    return rendererCounts
  }

  function startFrameLog(): void {
    alive()
    if (!frameLog) throw new Error('render host: no frame log was given (options.frameLog)')
    frameLog.start(counts())
  }

  const loop = (time: number) => {
    handle = null
    if (!running || !scheduler) return
    try {
      renderFrame(time)
    } catch (error) {
      running = false
      throw error
    }
    if (clock && ready) {
      const report = clock.check.addFrame(time)
      if (report) {
        const { onReport } = clock
        try {
          onReport(report)
        } catch (error) {
          setTimeout(() => { throw error }, 0) // reported, without stopping the frames
        }
      }
    }
    if (running) handle = scheduler.request(loop)
  }

  function checkClock(display: ClockDisplay | null, onReport: (report: ClockReport) => void, options: { windowMs?: number } = {}): ClockCheck {
    alive()
    const check = createClockCheck({ display, windowMs: options.windowMs })
    clock = { check, onReport }
    return check
  }

  function start(next: FrameScheduler): void {
    alive()
    if (running) throw new Error('render host: the frame loop is already running')
    scheduler = next
    running = true
    handle = scheduler.request(loop)
  }

  function stop(): void {
    running = false
    if (handle !== null && scheduler) scheduler.cancel(handle)
    handle = null
    frameLog?.flush()
  }

  function info(): RenderHostInfo {
    const buffer = renderer.getDrawingBufferSize(new THREE.Vector2())
    return {
      size: [width, height],
      drawingBuffer: [buffer.x, buffer.y],
      pixelRatio: renderer.getPixelRatio(),
      eyeHeight,
      settings: describeRenderer(renderer, settings),
      programs: renderer.info.programs?.length ?? 0,
      textures: renderer.info.memory.textures,
      geometries: renderer.info.memory.geometries,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      frames,
      policy,
      ready,
      postReadyRises,
      rises: rises.map(rise => ({ ...rise })),
      presentation: { ...presentation.settings, pending: presentation.pending, late: presentation.late },
      cueMisses,
      frameLog: frameLog && { started: frameLog.started }
    }
  }

  function dispose(): void {
    if (disposed) return
    stop()
    if (frameLog?.started) frameLog.stop()
    if (content) disposeContent(content)
    content = null
    ready = false
    watched = null
    renderer.dispose()
    disposed = true
  }

  return {
    renderer,
    camera,
    settings,
    eyeHeight,
    get running() { return running },
    get ready() { return ready },
    setContent,
    warmUp,
    checkClock,
    setPose,
    setRenderState,
    resize,
    handleMessage,
    renderFrame,
    start,
    stop,
    startFrameLog,
    counts,
    info,
    dispose
  }
}

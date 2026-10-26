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
// at the first frame that shows their sample. Until content and a first pose arrive, and while the
// display is blanked, frames are cleared to black (D14 a) and still counted.
//
// With a frame log (./frameLog.ts, plan item REN-11), every frame from renderer ready on is
// recorded after it is drawn, and the waiting records are sent at the start of a frame before the
// oldest has waited the log's interval, so that the cost of a batch is inside a measured callback.
//
// Built on this host by later items: warm-up before ready and the post-ready compile monitor
// (REN-8) and the frame-clock check (REN-4).
import * as THREE from 'three'
import type { PoseRecord } from '../motion/core.ts'
import { checkCues, checkProjection, disposeContent } from './content.ts'
import type { RenderContent } from './content.ts'
import type { FrameLog, RendererCounts } from './frameLog.ts'
import { checkRenderStateChange, createPresentation } from './presentation.ts'
import type { PresentationOptions, PresentationSettings, RenderStateChange } from './presentation.ts'
import {
  applyStimulusPolicy, BLANK_COLOR, checkSize, createStimulusRenderer, DEFAULT_STIMULUS_SETTINGS, describeRenderer
} from './renderer.ts'
import type { HostCanvas, RenderSettingValue, StimulusPolicyResult, StimulusSettings } from './renderer.ts'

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

/** What a frame drew: the scene, or black (blanked, no content yet, no pose yet) */
export type FrameOutcome = 'scene' | 'blank' | 'no_content' | 'no_pose'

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
  /** Takes the content to draw (disposing of earlier content) and applies the stimulus policy */
  setContent(content: RenderContent): StimulusPolicyResult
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
  /** Draws a frame on every callback of the scheduler until stop() */
  start(scheduler: FrameScheduler): void
  /** Stops the loop and sends what the frame log holds */
  stop(): void
  /**
   * Starts the frame log at renderer ready (REN-8 calls it once warm-up is done): the next frame is
   * its frame 0, and the shader programs and textures now are the baseline a rise is flagged from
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
  // Read every frame for the frame log: one object, updated in place
  const rendererCounts: RendererCounts = { programs: 0, textures: 0 }
  const gl = renderer.getContext() as { isContextLost?: () => boolean }
  const contextLost = () => typeof gl.isContextLost === 'function' && gl.isContextLost()

  let content: RenderContent | null = null
  let policy: StimulusPolicyResult | null = null
  let cueMisses = 0
  let frames = 0
  const frame: FrameInfo = {
    frame: -1, tRafMs: null, tStartMs: 0, tEndMs: 0, outcome: 'no_content',
    seq: null, seqNext: null, tDevUs: null, epoch: 0, blank: false, frozen: false, changes: 0
  }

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
    camera.fov = next.projection.fov
    camera.near = next.projection.near
    camera.far = next.projection.far
    camera.updateProjectionMatrix()
    policy = applyStimulusPolicy(next.scene, settings, renderer.capabilities.getMaxAnisotropy())
    return policy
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

    const drawn = content && shown.display === 'on' ? shown.pose : null
    if (drawn && content) {
      camera.position.set(drawn.x, drawn.feetY + eyeHeight, drawn.z)
      camera.rotation.set(0, drawn.yaw, 0)
      renderer.render(content.scene, camera)
    } else {
      // The clear colour may have been changed by a scene background colour: black is set each time
      renderer.setClearColor(BLANK_COLOR, 1)
      renderer.clear(true, true, true)
    }

    frame.frame = frames++
    frame.tRafMs = tRafMs
    frame.tStartMs = tStartMs
    frame.outcome = drawn ? 'scene' : !content ? 'no_content' : !shown.pose ? 'no_pose' : 'blank'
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
    frame.tEndMs = performance.now()
    if (frameLog?.started) frameLog.record(frame, counts(), contextLost())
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
    if (running) handle = scheduler.request(loop)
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
    renderer.dispose()
    disposed = true
  }

  return {
    renderer,
    camera,
    settings,
    eyeHeight,
    get running() { return running },
    setContent,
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

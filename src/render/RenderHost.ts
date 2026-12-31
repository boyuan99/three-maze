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
// Several worlds (ADR-0005, Amendment 2026-12-24): setWorlds() takes a content for each, and the change
// of worlds comes as a render-state change. The presentation says for every frame which world the pose
// is in and how much of a transition's colour lies over it (./worldChanges.ts); the host draws that
// world's scene with that world's projection, then the colour (./cover.ts). Every world is warmed up
// before ready, so a change costs a frame nothing.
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
import {
  AssetLoadError, assetHashes, checkCues, checkProjection, checkSettings, disposeContent, failedAssets
} from './content.ts'
import type { RenderAsset, RenderContent } from './content.ts'
import { createCover } from './cover.ts'
import type { Cover } from './cover.ts'
import { checkWorldId, sessionHeader } from './frameLog.ts'
import type { FrameLog, RendererCounts } from './frameLog.ts'
import { checkRenderStateChange, createPresentation } from './presentation.ts'
import type { PresentationOptions, PresentationSettings, RenderStateChange, ShownPose } from './presentation.ts'
import {
  applyStimulusPolicy, BLANK_COLOR, checkSize, createStimulusRenderer, DEFAULT_STIMULUS_SETTINGS, describeRenderer
} from './renderer.ts'
import type { HostCanvas, RenderSettingValue, StimulusPolicyResult, StimulusSettings } from './renderer.ts'
import { warmUpScenes } from './warmup.ts'
import type { WarmupTarget } from './warmup.ts'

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
  | { type: 'flush' }

/** requestAnimationFrame of the realm the host runs in, passed in: the host never names the frame timer */
export interface FrameScheduler {
  request(callback: (time: number) => void): number
  cancel(handle: number): void
}

/**
 * What a frame drew: the scene; the colour of a transition between worlds alone; or black (blanked, no
 * content yet, not warmed up yet, no pose yet)
 */
export type FrameOutcome = 'scene' | 'color' | 'blank' | 'no_content' | 'not_ready' | 'no_pose'

/** The ready report's data (render.report, kind ready; protocol/v1/render.report.schema.json) */
export type RenderReadyReport = RenderReportDataBase & { kind: 'ready' } & RenderReady

export interface HostWarmupOptions {
  /** Which host draws: the scene window's main thread (default) or a worker (ADR-0003 Decision 3) */
  host?: 'main' | 'worker'
  /** Why the main thread draws although a worker was asked for */
  fallbackReason?: string
  /** The refresh rate of the display the scene window is on, as Electron reports it */
  refreshHz?: number
  /** Which of the computer's displays that is, by its id in `rig_info` of the session record */
  displayId?: number
  /** The experiment file, for a hash in the report before those of its images */
  file?: RenderAsset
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
  /** The world of the pose presented; null if the host was given one content (setContent) */
  world: string | null
  /**
   * What of a transition between worlds lies over the world: its colour, a display value '#rrggbb', or
   * null, and its share of the picture, 0 to 1 (1: the outcome is 'color'). Not of a frame that is black
   */
  color: string | null
  colorShare: number
  /**
   * The pose presented, null before the first pose: drawn, or shown as black while the display is
   * blanked (outcome tells which), so that every frame names the sample it stands at. seq is the
   * newest record at or before the device time shown (MOT-13's seq_shown), seqNext the later record
   * when the frame interpolated between two (null otherwise), tDevUs the device time shown, µs (a
   * fraction when interpolated). While a fade covers the old world, pose and seq are those of the last
   * sample there; tDevUs goes on with the fade, also where the pose stands still
   */
  pose: Readonly<ShownPose> | null
  seq: number | null
  seqNext: number | null
  tDevUs: number | null
  /** Epoch of the pose presented; 0 before the first pose (the epoch a session starts with) */
  epoch: number
  blank: boolean
  frozen: boolean
  /** The heading drawn is not that of the pose but that of a person's mouse (options.heading) */
  looked: boolean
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
  /** What frames are drawn with, by name, as the ready report gives it */
  settings: Record<string, RenderSettingValue>
  /** Shader programs, textures and geometries on the GPU (renderer.info) */
  programs: number
  textures: number
  geometries: number
  /** Draw calls and triangles of the last frame that drew the scene */
  calls: number
  triangles: number
  frames: number
  /** The ids of the worlds, and the one shown; none and null with one content or none */
  worlds: string[]
  world: string | null
  /** What the stimulus policy changed in the content shown, or null before content */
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
  /**
   * Of a rehearsal alone: the heading to draw in the place of that of the pose presented, asked for in every frame that has one. A
   * person's mouse turns the eye ahead of the ball (src/rehearsal/mouseLook.ts). A host without it draws the poses
   */
  heading?: (pose: Readonly<ShownPose>) => number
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
  /**
   * Takes the content to draw, the only world there is (disposing of earlier content), and applies the
   * stimulus policy
   */
  setContent(content: RenderContent): StimulusPolicyResult
  /**
   * Takes the content of several worlds by their ids (disposing of earlier content that is not among
   * them) and applies the stimulus policy to each. The poses are in `initial` until a render-state change
   * leads to another world; changes of worlds that came before are forgotten. All worlds are drawn with
   * this host's renderer settings, and what they share, such as an image, is on the GPU once.
   */
  setWorlds(worlds: Readonly<Record<string, RenderContent>>, initial: string): Record<string, StimulusPolicyResult>
  /**
   * Warms up the content, every world of it (./warmup.ts), and returns the ready report. Rejects with
   * AssetLoadError if an asset did not load, and if the compile times out or the content changes
   * meanwhile. A second call waits until the first has ended.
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
  /**
   * The calls above as messages: { type: 'pose' | 'poses' | 'render_state' | 'resize', ... }; and
   * { type: 'flush' }, which sends what the frame log holds
   */
  handleMessage(message: HostMessage): void
  /** Draws one frame now; the frame loop calls it with the rAF timestamp */
  renderFrame(tRafMs?: number | null): Readonly<FrameInfo>
  /**
   * Checks the frame clock (./clockCheck.ts) on the loop's frames from ready on, against the display
   * the scene window is on: the self-test after the first 5 s, then a result every 5 s, each given
   * to onReport. A second call replaces the first. An error thrown by onReport does not stop the loop.
   */
  checkClock(display: ClockDisplay | null, onReport: (report: ClockReport) => void, options?: { windowMs?: number }): ClockCheck
  /**
   * Draws a frame on every callback of the scheduler until stop(). A frame that throws ends the loop;
   * the error goes to onError, by default on to the scheduler
   */
  start(scheduler: FrameScheduler, onError?: (error: unknown) => void): void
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
  /**
   * Stops the loop and the frame log, frees every world and the renderer's GPU resources, and gives the
   * graphics context back, of which a browser allows only a few: at once, or when the warm-up under way
   * has ended. Nothing can be drawn on this canvas any more
   */
  dispose(): void
}

export function createRenderHost(options: RenderHostOptions): RenderHost {
  const settings: StimulusSettings = Object.freeze({ ...DEFAULT_STIMULUS_SETTINGS, ...options.settings })
  const eyeHeight = options.eyeHeight ?? DEFAULT_EYE_HEIGHT
  if (!(Number.isFinite(eyeHeight) && eyeHeight > 0)) throw new TypeError(`render host: eyeHeight must be > 0 (got ${eyeHeight})`)
  // Checked before the renderer exists, so that a bad option leaves no WebGL context behind
  if (options.presentation === null || typeof options.presentation !== 'object') {
    throw new TypeError("render host: presentation { mode: 'latest' | 'smooth', samplePeriodUs } is required: "
      + 'how poses are shown is a choice of the experiment, so there is no default mode')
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

  /** What there is to draw, by world; one content has no world (null) */
  let contents: ReadonlyMap<string | null, RenderContent> = new Map()
  let policies: ReadonlyMap<string | null, StimulusPolicyResult> = new Map()
  /** The world shown, and its content */
  let world: string | null = null
  let content: RenderContent | null = null
  // A change of cues is about the world that the changes before it have led to: all that have come (told),
  // or those that have been applied (entered)
  let told: string | null = null
  let entered: string | null = null
  let cover: Cover | null = null
  let ready = false
  let watched: { programs: number, textures: number } | null = null
  let postReadyRises = 0
  const rises: PostReadyRise[] = []
  let cueMisses = 0
  let frames = 0
  const frame: FrameInfo = {
    frame: -1, tRafMs: null, tStartMs: 0, tEndMs: 0, outcome: 'no_content', world: null, color: null,
    colorShare: 0, pose: null, seq: null, seqNext: null, tDevUs: null, epoch: 0, blank: false, frozen: false,
    looked: false, changes: 0, postReadyRise: false
  }

  let clock: { check: ClockCheck, onReport: (report: ClockReport) => void } | null = null
  let scheduler: FrameScheduler | null = null
  let onFrameError: (error: unknown) => void
  let handle: number | null = null
  let running = false
  let disposed = false
  /** The warm-up under way, and what to free when it has ended */
  let warming: Promise<unknown> | null = null
  const unfreed: Array<() => void> = []
  const alive = () => {
    if (disposed) throw new Error('render host: used after dispose()')
  }

  /**
   * Frees GPU resources once no warm-up is under way: until its compile ends, three polls the programs
   * of the materials, and polling one that was freed throws from three's timer
   */
  function whenNoWarmUp(free: () => void): void {
    if (warming) unfreed.push(free)
    else free()
  }

  /**
   * Frees content the host draws no more, unless it is content again by then. The copy keeps the scene it
   * has now: a content may be a view of what its owner switches
   */
  function release(old: RenderContent): void {
    const last = { ...old }
    whenNoWarmUp(() => {
      const isShown = [...contents.values()].some(({ scene }) => scene === last.scene)
      if (!isShown) disposeContent(last)
    })
  }

  /**
   * What frames are drawn with, by name: the effective renderer settings (./renderer.ts), the eye
   * height, the camera's projection and how poses are presented. The session record keeps it, next to
   * the rig file's values: whoever opens the scene says what it is to use
   */
  function drawnWith(): Record<string, RenderSettingValue> {
    const { mode, sample_period_us: samplePeriodUs, delay_us: displayDelayUs } = presentation.settings
    return {
      ...describeRenderer(renderer, settings), eyeHeight, ...content?.projection, displayMode: mode, samplePeriodUs,
      ...(mode === 'smooth' ? { displayDelayUs } : {}) // the latest mode has no delay
    }
  }

  /** Lets a camera see a world as the agent does at its start */
  function stand(at: THREE.PerspectiveCamera, { projection, start }: RenderContent): THREE.PerspectiveCamera {
    at.fov = projection.fov
    at.near = projection.near
    at.far = projection.far
    at.updateProjectionMatrix()
    at.position.set(start.x, start.feetY + eyeHeight, start.z)
    at.rotation.set(0, start.yaw, 0)
    return at
  }

  /** Shows another world from here on, through its own projection */
  function enter(next: string | null): void {
    world = next
    content = contents.get(next)!
    stand(camera, content)
  }

  /** Replaces what there is to draw; the poses are in `initial` until a change says otherwise */
  function take(next: ReadonlyMap<string | null, RenderContent>, initial: string | null): void {
    for (const each of next.values()) {
      checkProjection(each.projection)
      checkCues(each)
      checkSettings(each, settings)
    }
    const old = [...contents.values()]
    contents = next
    for (const each of old) release(each)
    ready = false
    watched = null
    const maxAnisotropy = renderer.capabilities.getMaxAnisotropy()
    policies = new Map([...next].map(([id, { scene }]) => [id, applyStimulusPolicy(scene, settings, maxAnisotropy)]))
    presentation.startIn(initial)
    told = initial
    entered = initial
    enter(initial)
  }

  function setContent(next: RenderContent): StimulusPolicyResult {
    alive()
    take(new Map([[null, next]]), null)
    return policies.get(null)!
  }

  function setWorlds(
    next: Readonly<Record<string, RenderContent>>, initial: string
  ): Record<string, StimulusPolicyResult> {
    alive()
    const ids = Object.keys(next)
    for (const id of ids) checkWorldId(id)
    if (!ids.includes(initial)) {
      throw new TypeError(`render host: ${JSON.stringify(initial)} is none of the worlds `
        + `(${ids.join(', ') || 'none given'})`)
    }
    cover ??= createCover()
    take(new Map(Object.entries(next)), initial)
    return Object.fromEntries(ids.map(id => [id, policies.get(id)!]))
  }

  async function warmUp(options: HostWarmupOptions = {}): Promise<RenderReadyReport> {
    alive()
    const target = [...contents.values()]
    if (!target.length) throw new Error('render host: warmUp() needs content (setContent)')
    const t0 = options.loadStartedMs ?? performance.now()
    const failed = target.flatMap(failedAssets)
    if (failed.length) throw new AssetLoadError(failed)
    ready = false
    watched = null
    const check = () => {
      const now = [...contents.values()]
      const isSame = !disposed && now.length === target.length && now.every((each, i) => each === target[i])
      if (!isSame) throw new Error('render host: the content changed during the warm-up')
    }
    // One at a time: the content this one replaced is freed before what is on the GPU is counted
    while (warming) await warming
    check()
    const targets = target.map((each): WarmupTarget => ({
      scene: each.scene, camera: stand(new THREE.PerspectiveCamera(camera.fov, camera.aspect), each),
      cues: each.cues && [...each.cues.values()]
    }))
    // The colour of a transition is drawn with a program of its own
    if (cover && world !== null) targets.push({ scene: cover.scene, camera: cover.camera })
    const run = warmUpScenes(renderer, targets, { compileTimeoutMs: options.compileTimeoutMs, check })
      .finally(() => {
        warming = null
        for (const free of unfreed.splice(0)) free()
      })
    warming = run.catch(() => {})
    const warmed = await run
    check()
    // The warm-up frame drew one pixel of the scene: black again until the first frame after ready
    renderer.setClearColor(BLANK_COLOR, 1)
    renderer.clear(true, true, true)
    watched = { programs: warmed.programs, textures: warmed.textures }
    ready = true
    const buffer = renderer.getDrawingBufferSize(new THREE.Vector2())
    // The session header (host kind, drawing buffer, pixel ratio, refresh rate, settings) is the
    // frame log's, so that the one ready report carries what the frames were drawn on
    const header = sessionHeader(
      { drawingBuffer: [buffer.x, buffer.y], pixelRatio: renderer.getPixelRatio(), settings: { ...drawnWith(), ...(options.displayId !== undefined && { displayId: options.displayId }) } },
      options.host ?? 'main', { refreshHz: options.refreshHz, fallbackReason: options.fallbackReason })
    return {
      kind: 'ready',
      time_origin_us: Math.round(performance.timeOrigin * 1000),
      ...header,
      warmup_us: Math.max(0, Math.round((performance.now() - t0) * 1000)),
      programs: warmed.programs,
      textures: warmed.textures,
      geometries: warmed.geometries,
      assets: assetHashes([...options.file ? [options.file] : [], ...target.flatMap(({ assets }) => assets)])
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
    const { world: to, cues = {} } = checked
    if (to !== undefined && !contents.has(to)) {
      throw new TypeError(`render host: there is no world ${to} (setWorlds)`)
    }
    // The cues are those of the world that the changes before this one, and this one, lead to
    const cuesThere = contents.get(to ?? told)?.cues
    for (const id of Object.keys(cues)) {
      if (!cuesThere?.has(id)) throw new TypeError(`render host: the content has no cue ${id}`)
    }
    presentation.change(checked)
    told = to ?? told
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
      case 'flush':
        frameLog?.flush()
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
      entered = change.world ?? entered
      if (!change.cues) continue
      for (const [id, visible] of Object.entries(change.cues)) {
        const cue = contents.get(entered)?.cues?.get(id)
        if (cue) cue.visible = visible
        else cueMisses++
      }
    }
    if (shown.world !== world) enter(shown.world)

    const drawn = content && ready && shown.display === 'on' ? shown.pose : null
    const heading = shown.pose && options.heading ? options.heading(shown.pose) : shown.pose?.yaw
    const color = drawn ? shown.color : null
    const isCovered = color !== null && shown.colorShare === 1
    if (drawn && content && !isCovered) {
      camera.position.set(drawn.x, drawn.feetY + eyeHeight, drawn.z)
      camera.rotation.set(0, heading!, 0)
      renderer.render(content.scene, camera)
      if (color !== null) cover!.draw(renderer, color, shown.colorShare)
    } else {
      // The clear colour may have been changed by a scene background colour: it is set each time, and
      // stays black, as the settings say
      renderer.setClearColor(color ?? BLANK_COLOR, 1)
      renderer.clear(true, true, true)
      if (color !== null) renderer.setClearColor(BLANK_COLOR, 1)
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
    frame.outcome = isCovered ? 'color' : drawn ? 'scene'
      : !content ? 'no_content' : !ready ? 'not_ready' : !shown.pose ? 'no_pose' : 'blank'
    frame.world = world
    frame.color = color
    frame.colorShare = color === null ? 0 : shown.colorShare
    // The pose presented, drawn or blanked: a frame log record leaves it out only before the first
    // pose (link protocol v1, render.report FrameRecord seq and t_dev_us)
    const presented = shown.pose
    frame.pose = presented
    frame.seq = presented ? presented.seq_shown : null
    frame.seqNext = presented && presented.seq_after !== null && presented.alpha > 0 ? presented.seq_after : null
    frame.tDevUs = presented ? presented.t_dev_us : null
    frame.epoch = shown.epoch
    frame.blank = shown.display === 'blank'
    frame.frozen = shown.frozen
    frame.looked = drawn !== null && heading !== drawn.yaw
    frame.changes = shown.applied.length
    frame.postReadyRise = rose
    if (world !== null) frameLog?.setWorld(world)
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
      onFrameError(error)
      return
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

  function start(next: FrameScheduler, onError = (error: unknown): void => { throw error }): void {
    alive()
    if (running) throw new Error('render host: the frame loop is already running')
    scheduler = next
    onFrameError = onError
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
      settings: drawnWith(),
      programs: renderer.info.programs?.length ?? 0,
      textures: renderer.info.memory.textures,
      geometries: renderer.info.memory.geometries,
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      frames,
      worlds: [...contents.keys()].filter(id => id !== null),
      world,
      policy: policies.get(world) ?? null,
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
    const last = [...contents.values()]
    contents = new Map()
    content = null
    ready = false
    watched = null
    disposed = true
    for (const each of last) release(each)
    whenNoWarmUp(() => {
      cover?.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
    })
  }

  return {
    renderer,
    camera,
    settings,
    eyeHeight,
    get running() { return running },
    get ready() { return ready },
    setContent,
    setWorlds,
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

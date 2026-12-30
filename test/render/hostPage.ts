// The render host's development page (test/render/host.html; plan items REN-9 and REN-8). It plays
// the part of the scene window around the host: it owns the canvas, its size and the window's frame
// timer, loads a v0 maze through the v0 reference loader with the host's loaders, warms it up, and
// feeds the host poses as the motion worker will, about every 20 ms. The host itself
// (src/render) never touches the page.
//
//   ?maze=Hallway04   a maze of public/mazes (default Hallway04), or in smoke mode one of
//                     ASSET_FAILURE_CASES (a maze with an asset that cannot load)
//   ?mode=walk        walk the corridor and back, looking left and right (default)
//   ?mode=still       stand at the start
//   ?mode=smoke       warm up, draw the canonical poses, run SMOKE_TRAJECTORY_FRAMES frames of a
//                     scripted walk that toggles every cue, then the frame loop for 1 s, and resolve
//                     window.renderHostSmoke with what was drawn (test/render/smoke.mjs)
//   ?mode=longtasks   warm up, run the frame loop with the frame log and the long-task observer
//                     (REN-11, REN-12), inject 60, 120 and 40 ms busy-waits as tasks and 10 and 1 ms
//                     ones in a timed handler, and resolve window.renderHostLongTasks with the reports
//                     the host sent and the times of the injections (test/render/smoke.mjs)
//   ?mode=worlds      warm up all worlds of ?experiment=<a folder of public/experiments, or one of
//                     MADE_UP>, go from one to the next by a cut, a fade and a blank, compare the pixels
//                     with what a host with that world alone draws, and resolve window.renderHostWorlds
//                     (test/render/smoke.mjs)
//   ?dpr=1            the pixel ratio given to the host (default: the display's)
//   ?present=smooth   how the host presents the poses (REN-10): smooth (default; interpolated with
//                     a delay of one feed period plus 1 ms) or latest; the smoke and longtasks modes
//                     always use latest
import type { Object3D, Texture } from 'three'
import { compileExperiment } from '../../src/compiler/compileExperiment.ts'
import { sceneOf } from '../../src/compiler/ir.ts'
import type { CompiledWorldTransition } from '../../src/compiler/ir.ts'
import type { ExperimentFile } from '../../src/experiment/types.ts'
import type { RenderReportData } from '../../src/protocol/linkTypes.ts'
import {
  createAssetLoaders, createFrameLog, createLongTaskObserver, createRenderHost, hostV0Loaders, loadPublicMaze,
  loadSceneContent, loadV0Content
} from '../../src/render/index.ts'
import type {
  DisplayMode, FrameScheduler, HostPose, PostReadyRise, PresentationOptions, RenderContent, RenderHost,
  RenderReadyReport
} from '../../src/render/index.ts'

declare global {
  interface Window {
    renderHostSmoke?: Promise<SmokeResult>
    renderHostLongTasks?: Promise<LongTaskSmokeResult>
    renderHostWorlds?: Promise<WorldsResult>
  }
}

/** Busy-waits injected on the main thread: as their own tasks, and inside a timed handler */
export const INJECTED_TASK_MS = [60, 120, 40]
export const INJECTED_HANDLER_MS = [10, 1]

export interface Injection {
  kind: 'task' | 'handler'
  ms: number
  /** performance.now() when the busy-wait started and ended, ms */
  startMs: number
  endMs: number
}

export interface LongTaskSmokeResult {
  maze: string
  error?: string
  /** Entry types the page's PerformanceObserver observed, and those it lacks */
  observed?: string[]
  unsupported?: string[]
  injected?: Injection[]
  /** Every report the host sent (render.report data: frames and long_tasks) */
  reports?: RenderReportData[]
  frameLog?: unknown
}

/**
 * Smoke cases whose maze has an asset that cannot load (plan item REN-8): each must end in an error
 * that names the asset, within the asset timeout, instead of a hang or a silent fallback. The
 * smoke's server never answers a request under /__hang/ (test/e2e/lib/static-server.mjs).
 */
export const ASSET_FAILURE_CASES: Record<string, { maze: string, texture?: string, skybox?: string, timeoutMs?: number }> = {
  'missing-texture': { maze: 'Hallway04', texture: 'assets/missing.jpg' },
  'missing-sky': { maze: 'Hallway02', skybox: 'assets/missing.exr' },
  'hanging-texture': { maze: 'Hallway04', texture: '/__hang/never.jpg', timeoutMs: 1500 }
}

/**
 * Experiments with something that no design has, made from one that comes with the app, and the order in which
 * the walk goes through their worlds. lamp-by-day: a world has the sky of the one listed before it, but another
 * light, and is entered from a third one, with another sky. three makes the program of a sky for the lights of
 * the scene, and only when the sky changes (src/render/warmup.ts).
 */
const MADE_UP: Record<string, { design: string, worlds(from: ExperimentFile['worlds']): ExperimentFile['worlds'], walk: string[] }> = {
  'lamp-by-day': {
    design: 'day-to-night',
    worlds({ day, night }) {
      const lamp = { type: 'point' as const, position: [0, 30, -40] as [number, number, number], intensity: 2000 }
      return { day: day!, lamp: { ...day!, lights: [...day!.lights ?? [], lamp] }, night: night! }
    },
    walk: ['day', 'night', 'lamp']
  }
}

/** Frames of the scripted walk after ready, in the smoke (plan item REN-8: 600) */
export const SMOKE_TRAJECTORY_FRAMES = 600
/** Every this many frames of the walk, the next cue is shown or hidden (more than one in a large maze) */
const CUE_TOGGLE_EVERY = 10

/** Offsets from the maze's start: x, z (scene units) and yaw (rad). Both ends of each corridor. */
export const CANONICAL_POSES: ReadonlyArray<{ dx: number, dz: number, yaw: number }> = [
  { dx: 0, dz: 0, yaw: 0 },
  { dx: 0, dz: -30, yaw: 0 },
  { dx: 0, dz: 30, yaw: Math.PI },
  { dx: 0, dz: 6, yaw: 0 },
  { dx: 2, dz: 0, yaw: Math.PI / 2 }
]

export interface PoseResult {
  pose: HostPose
  outcome: string
  calls: number
  triangles: number
  /** Share of pixels with a channel above 8 (of 255), mean colour, and a hash of the pixels */
  nonBlack: number
  meanRgb: [number, number, number]
  fnv1a: string
  /** The frame as a PNG data URL (first pose only) */
  png?: string
}

export interface SmokeResult {
  maze: string
  error?: string
  loadMs?: number
  webgl?: { renderer: string, vendor: string, version: string }
  assets?: RenderContent['assets']
  diagnostics?: string[]
  policy?: unknown
  /** The ready report, and how long the warm-up itself took (ms, after loading) */
  ready?: RenderReadyReport
  warmupMs?: number
  /** The scripted walk after ready: frames drawn, cues and toggles, the counts after it, rises */
  trajectory?: { frames: number, cues: number, toggles: number, programs: number, textures: number, geometries: number, postReadyRises: number, rises: PostReadyRise[] }
  info?: unknown
  poses?: PoseResult[]
  /** Frames the loop drew in 1 s on the window's requestAnimationFrame */
  loopFrames?: number
  /** The image files of the colour maps, each counted once per way of wrapping it */
  images?: number
  /** colorSpace of every material's colour map, and point lights that still cast shadows */
  colorMapSpaces?: string[]
  pointLightShadows?: number
  /** An ASSET_FAILURE_CASES case: the error it ended in, and when, ms after loading began */
  assetError?: string | null
  assetErrorMs?: number
  assetTimeoutMs?: number
}

/** A frame of the walk through several worlds, as a picture, and how far it is from what it should be */
export interface WorldPicture {
  name: string
  /** Device time it stands at, ms */
  ms: number
  world: string | null
  outcome: string
  color: string | null
  share: number
  /**
   * The largest difference of a pixel's channel, of 255, and the share of pixels that differ by more than
   * one: from the world as a host with that world alone draws it, under so much of the colour
   */
  most: number
  differing: number
  nonBlack: number
  png: string
}

export interface WorldsResult {
  maze: string
  error?: string
  worlds?: string[]
  /** The change of worlds made at each sample: to which world, by what, and whether the agent has kept its place */
  changes?: Array<{ seq: number, from: string, to: string, transition: CompiledWorldTransition, kept?: true }>
  ready?: RenderReadyReport
  warmupMs?: number
  /** Image files of all worlds: each way of sampling one counts once, and each sky; and what was uploaded */
  images?: { textures: number, skies: number, textureUploads: number, skyUploads: number }
  /** Uploads after ready, and what the host counted */
  after?: {
    uploads: number, programs: number, textures: number, geometries: number, postReadyRises: number,
    rises: PostReadyRise[]
  }
  /** Every frame drawn: device time, world, outcome, share, how long its callback took, ms, and where the eye was, cm */
  frames?: Array<{
    ms: number, world: string | null, seq: number | null, epoch: number, outcome: string, share: number,
    tookMs: number, at: [x: number, z: number]
  }>
  reports?: RenderReportData[]
  pictures?: WorldPicture[]
  /** The graphics context after dispose() */
  contextLost?: boolean
}

const params = new URLSearchParams(location.search)
const mazeName = params.get('maze') ?? 'Hallway04'
const mode = params.get('mode') ?? 'walk'
const pixelRatio = Number(params.get('dpr') ?? window.devicePixelRatio)
/** The page feeds a pose every FEED_MS, as the motion worker sends them about every 20 ms */
const FEED_MS = 20
const presentation: PresentationOptions = {
  mode: (params.get('present') ?? 'smooth') as DisplayMode, samplePeriodUs: FEED_MS * 1000
}
/** The smoke modes draw the newest pose each frame, whatever its device time */
const LATEST: PresentationOptions = { mode: 'latest', samplePeriodUs: 50_000 }
const canvas = document.getElementById('stimulus') as HTMLCanvasElement
const rafScheduler: FrameScheduler = {
  request: callback => requestAnimationFrame(callback),
  cancel: handle => cancelAnimationFrame(handle)
}

function canvasSize(): [number, number] {
  return [Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight)]
}

async function loadMaze(name: string, timeoutMs?: number): Promise<RenderContent> {
  const failure = ASSET_FAILURE_CASES[name]
  const config = await loadPublicMaze(failure ? failure.maze : name)
  if (failure?.texture) {
    const textured = (config.objects ?? []).find(object => object.material?.map)
    if (!textured) throw new Error(`${failure.maze} has no texture to replace`)
    textured.material!.map = failure.texture
  }
  if (failure?.skybox) config.skybox = failure.skybox
  return loadV0Content(config, hostV0Loaders({ timeoutMs }))
}

function poseAt(start: RenderContent['start'], seq: number, offset: { dx: number, dz: number, yaw: number }): HostPose {
  return { seq, epoch: 0, t_dev_us: seq * 50_000, x: start.x + offset.dx, feetY: start.feetY, z: start.z + offset.dz, yaw: start.yaw + offset.yaw }
}

/**
 * The scripted walk, a sine every 20 s: from the start 50 units along -z, back through the start to
 * 50 units along +z and back to it; looking up to 0.6 rad left and right every 8 s
 */
function walkPose(start: RenderContent['start'], seq: number, tMs: number): HostPose {
  const t = tMs / 1000
  return {
    seq, epoch: 0, t_dev_us: Math.round(tMs * 1000), x: start.x, feetY: start.feetY,
    z: start.z - 50 * Math.sin((2 * Math.PI * t) / 20), yaw: start.yaw + 0.6 * Math.sin((2 * Math.PI * t) / 8)
  }
}

async function run(still: boolean) {
  const t0 = performance.now()
  const content = await loadMaze(mazeName)
  const [width, height] = canvasSize()
  const host = createRenderHost({ canvas, width, height, pixelRatio, presentation })
  host.setContent(content)
  const ready = await host.warmUp({ loadStartedMs: t0 })
  let seq = 0
  // Poses arrive as messages, about every 20 ms, as the motion worker will send them
  const feed = () => {
    seq++
    host.handleMessage({ type: 'pose', pose: still ? poseAt(content.start, seq, CANONICAL_POSES[0]!) : walkPose(content.start, seq, performance.now() - t0) })
  }
  feed()
  setInterval(feed, FEED_MS)
  new ResizeObserver(() => {
    const [w, h] = canvasSize()
    host.handleMessage({ type: 'resize', width: w, height: h, pixelRatio })
  }).observe(canvas)
  // Any compile or upload after ready is reported (ADR-0003 1b)
  setInterval(() => {
    const { postReadyRises, rises } = host.info()
    if (postReadyRises) console.warn(`render host: ${postReadyRises} post-ready rise(s)`, JSON.stringify(rises.slice(-3)))
  }, 5000)
  host.start(rafScheduler)
  document.title = `Render host: ${mazeName}`
  console.info('render host ready', mazeName, JSON.stringify(ready))
}

function pixelStats(pixels: Uint8Array) {
  let lit = 0
  const sum = [0, 0, 0]
  let hash = 0x811c9dc5
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]!
    const g = pixels[i + 1]!
    const b = pixels[i + 2]!
    if (r > 8 || g > 8 || b > 8) lit++
    sum[0] += r
    sum[1] += g
    sum[2] += b
  }
  for (let i = 0; i < pixels.length; i++) hash = Math.imul(hash ^ pixels[i]!, 0x01000193)
  const n = pixels.length / 4
  return {
    nonBlack: lit / n,
    meanRgb: sum.map(value => +(value / n).toFixed(2)) as [number, number, number],
    fnv1a: (hash >>> 0).toString(16).padStart(8, '0')
  }
}

const nextFrame = () => new Promise<number>(resolve => requestAnimationFrame(resolve))

/** An ASSET_FAILURE_CASES case: loading and warming up must end in an error naming the asset */
async function assetFailure(): Promise<SmokeResult> {
  const timeoutMs = ASSET_FAILURE_CASES[mazeName]!.timeoutMs
  const t0 = performance.now()
  const [width, height] = canvasSize()
  const host = createRenderHost({ canvas, width, height, pixelRatio, presentation: LATEST })
  try {
    const content = await loadMaze(mazeName, timeoutMs)
    host.setContent(content)
    await host.warmUp({ loadStartedMs: t0 })
    return { maze: mazeName, assetError: null, assetErrorMs: performance.now() - t0, assetTimeoutMs: timeoutMs }
  } catch (error) {
    return { maze: mazeName, assetError: error instanceof Error ? error.message : String(error), assetErrorMs: performance.now() - t0, assetTimeoutMs: timeoutMs }
  } finally {
    host.dispose()
  }
}

async function smoke(): Promise<SmokeResult> {
  if (ASSET_FAILURE_CASES[mazeName]) return assetFailure()
  const t0 = performance.now()
  const content = await loadMaze(mazeName)
  const loadMs = performance.now() - t0
  const [width, height] = canvasSize()
  // Each canonical pose is drawn by the next frame: the newest pose, whatever its device time
  const host = createRenderHost({ canvas, width, height, pixelRatio, presentation: LATEST })
  const policy = host.setContent(content)

  // Every mesh is a cue for this test: half of them hidden at the warm-up, every one toggled after
  // ready. Nothing may be compiled or uploaded when a cue first shows (ADR-0003 1b)
  const cues: Object3D[] = []
  content.scene.traverse(object => {
    if ((object as { isMesh?: boolean }).isMesh) cues.push(object)
  })
  content.cues = new Map(cues.map((cue, i) => [`mesh_${i}`, cue]))
  cues.forEach((cue, i) => { cue.visible = i % 2 === 0 })
  const tWarm = performance.now()
  const ready = await host.warmUp({ loadStartedMs: t0 })
  const warmupMs = performance.now() - tWarm
  for (const cue of cues) cue.visible = true

  const gl = host.renderer.getContext()
  const [bufferWidth, bufferHeight] = host.info().drawingBuffer
  const pixels = new Uint8Array(bufferWidth * bufferHeight * 4)
  const poses: PoseResult[] = []
  for (const [i, offset] of CANONICAL_POSES.entries()) {
    const pose = poseAt(content.start, i + 1, offset)
    host.setPose(pose)
    const frame = host.renderFrame()
    // Read back in the same task, before the frame is presented and the buffer cleared
    gl.readPixels(0, 0, bufferWidth, bufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
    const png = i === 0 ? canvas.toDataURL('image/png') : undefined
    const { calls, triangles } = host.info()
    poses.push({ pose, outcome: frame.outcome, calls, triangles, ...pixelStats(pixels), png })
  }

  // The scripted walk, one frame per animation frame; every cue is toggled at least once
  const togglesAtOnce = Math.ceil(cues.length / (SMOKE_TRAJECTORY_FRAMES / CUE_TOGGLE_EVERY))
  let toggles = 0
  for (let i = 0; i < SMOKE_TRAJECTORY_FRAMES; i++) {
    for (let n = 0; n < togglesAtOnce && i % CUE_TOGGLE_EVERY === 0; n++) {
      const cue = cues[toggles++ % cues.length]!
      cue.visible = !cue.visible
    }
    const seq = CANONICAL_POSES.length + 1 + i
    host.setPose(walkPose(content.start, seq, seq * 50))
    host.renderFrame(await nextFrame())
  }
  for (const cue of cues) cue.visible = true
  const after = host.info()
  const trajectory = {
    frames: SMOKE_TRAJECTORY_FRAMES, cues: cues.length, toggles, programs: after.programs, textures: after.textures,
    geometries: after.geometries, postReadyRises: after.postReadyRises, rises: after.rises
  }

  host.setPose(poseAt(content.start, CANONICAL_POSES.length + SMOKE_TRAJECTORY_FRAMES + 1, CANONICAL_POSES[0]!))
  const before = host.info().frames
  host.start(rafScheduler)
  await new Promise(resolve => setTimeout(resolve, 1000))
  host.stop()
  const info = host.info()

  // The meshes with a colour map stand in the order their textures were loaded in
  const urls = content.assets.filter(asset => asset.kind === 'texture').map(asset => asset.url)
  const images = new Set<string>()
  const colorMapSpaces: string[] = []
  let pointLightShadows = 0
  content.scene.traverse(object => {
    const light = object as { isPointLight?: boolean, castShadow: boolean }
    if (light.isPointLight && light.castShadow) pointLightShadows++
    const { map } = (object as { material?: { map?: Texture | null } }).material ?? {}
    if (!map) return
    images.add(`${urls[colorMapSpaces.length]} ${map.wrapS} ${map.wrapT}`)
    colorMapSpaces.push(map.colorSpace)
  })
  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
  const webgl = {
    renderer: String(gl.getParameter(debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
    vendor: String(gl.getParameter(debugInfo ? debugInfo.UNMASKED_VENDOR_WEBGL : gl.VENDOR)),
    version: String(gl.getParameter(gl.VERSION))
  }
  const result: SmokeResult = {
    maze: mazeName, loadMs, webgl, assets: content.assets, diagnostics: content.diagnostics, policy, ready, warmupMs, trajectory, info,
    poses, loopFrames: info.frames - before, images: images.size, colorMapSpaces, pointLightShadows
  }
  host.dispose()
  return result
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

function busyWait(ms: number): [number, number] {
  const start = performance.now()
  let now = start
  while (now - start < ms) now = performance.now()
  return [start, now]
}

/**
 * The frame log and the long-task observer in a running page (plan items REN-11, REN-12): busy-waits
 * of INJECTED_TASK_MS as tasks of their own, 400 ms apart while the frame loop runs, then
 * INJECTED_HANDLER_MS inside a timed handler; what the host sent is returned for smoke.mjs to check.
 */
async function longTaskSmoke(): Promise<LongTaskSmokeResult> {
  const content = await loadMaze(mazeName)
  const [width, height] = canvasSize()
  const reports: RenderReportData[] = []
  const frameLog = createFrameLog({ send: report => { reports.push(structuredClone(report)) }, world: 'smoke' })
  const host = createRenderHost({ canvas, width, height, pixelRatio, presentation: LATEST, frameLog })
  host.setContent(content)
  host.setPose(poseAt(content.start, 1, CANONICAL_POSES[0]!))
  // Renderer ready (REN-8): the warm-up compiled the shaders and uploaded the textures
  await host.warmUp()
  const observer = createLongTaskObserver({ sink: entry => frameLog.addTask(entry) })
  host.startFrameLog()
  const { observed, unsupported } = observer.start()
  host.start(rafScheduler)
  const injected: Injection[] = []
  for (const ms of INJECTED_TASK_MS) {
    await sleep(400)
    await new Promise<void>(resolve => setTimeout(() => {
      const [startMs, endMs] = busyWait(ms)
      injected.push({ kind: 'task', ms, startMs, endMs })
      resolve()
    }, 0))
  }
  const handler = observer.timed('smoke_handler', (ms: number) => { busyWait(ms) })
  for (const ms of INJECTED_HANDLER_MS) {
    await sleep(100)
    const startMs = performance.now()
    handler(ms)
    injected.push({ kind: 'handler', ms, startMs, endMs: performance.now() })
  }
  // Entries reach the observer after their task; give them time, then send what waits
  await sleep(500)
  observer.stop()
  host.stop()
  frameLog.stop()
  const result: LongTaskSmokeResult = { maze: mazeName, observed, unsupported, injected, reports, frameLog: frameLog.stats() }
  host.dispose()
  return result
}

/** Everything on the canvas, bottom row first */
function readPixels(host: RenderHost): Uint8Array {
  const gl = host.renderer.getContext(), [width, height] = host.info().drawingBuffer
  const pixels = new Uint8Array(width * height * 4)
  gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  return pixels
}

/**
 * How far a picture is from another with a colour laid over it: the largest difference, and how many pixels
 * differ by more than 1. A pixel that lets the page behind the canvas through is as far off as can be
 */
function compare(picture: Uint8Array, under: Uint8Array, color: string | null, share: number) {
  const over = [1, 3, 5].map(at => parseInt((color ?? '#000000').slice(at, at + 2), 16))
  let most = 0, differing = 0
  for (let i = 0; i < picture.length; i += 4) {
    let off = 255 - picture[i + 3]!
    for (let c = 0; c < 3; c++) {
      const right = under[i + c]! * (1 - share) + over[c]! * share
      off = Math.max(off, Math.abs(picture[i + c]! - right))
    }
    if (off > 1.01) differing++
    most = Math.max(most, off)
  }
  return { most: Number(most.toFixed(2)), differing: differing / (picture.length / 4) }
}

/** Notes every image that goes to the GPU: decoded pictures, and the numbers of a sky */
function countUploads(gl: WebGLRenderingContext | WebGL2RenderingContext) {
  const uploads = { textures: 0, skies: 0 }
  for (const name of ['texImage2D', 'texSubImage2D'] as const) {
    const upload = gl[name] as (...args: unknown[]) => void
    Object.assign(gl, { [name]: (...args: unknown[]) => {
      const image = args.at(-1)
      if (image instanceof ImageBitmap) uploads.textures++
      else if (ArrayBuffer.isView(image) && image.byteLength > 1024) uploads.skies++
      upload.apply(gl, args)
    } })
  }
  return uploads
}

/**
 * Several worlds in one host (ADR-0005, Amendment 2026-12-24): all worlds of an experiment file, warmed up;
 * then a walk whose task goes from one to the next by a cut at sample 10, a fade of 1 s at sample 30 and a
 * blank of 0.5 s at sample 60, and that changes the world around the agent by a fade at sample 84 and a cut
 * at sample 105, one frame of 1/60 s of device time per animation frame. At chosen moments the pixels are
 * read and compared with those of a host that was given that world alone.
 */
async function worldsSmoke(): Promise<WorldsResult> {
  const name = params.get('experiment') ?? 'day-to-night', made = Object.hasOwn(MADE_UP, name) ? MADE_UP[name]! : null
  const design = made?.design ?? name, folder = `/experiments/${design}/`
  const file: ExperimentFile = await (await fetch(`${folder}${design}.experiment.json`)).json()
  if (made) {
    file.worlds = made.worlds(file.worlds)
    delete file.task // it goes by the names of the worlds
  }
  const { ok, ir, diagnostics } = compileExperiment(file, { rapierVersion: '0.14.0' })
  if (!ok || !ir) throw new Error(`${name}: ${diagnostics.map(d => d.message).join(' ')}`)
  const ids = Object.keys(ir.worlds), walk = made?.walk ?? ids, first = walk.indexOf(ir.initialWorld)
  /** All worlds in turn, from the first on */
  const worldAt = (i: number) => walk[(first + i) % walk.length]!
  const load = async (loaders = createAssetLoaders()) => Object.fromEntries(await Promise.all(ids.map(async id =>
    [id, await loadSceneContent(sceneOf(ir, id), loaders, path => folder + path)] as const)))

  const [width, height] = canvasSize()
  const presentation: PresentationOptions = { mode: 'smooth', samplePeriodUs: 50_000, delayUs: 50_000 }
  const reports: RenderReportData[] = []
  const frameLog = createFrameLog({
    send: report => { reports.push(structuredClone(report)) }, world: ir.initialWorld, flushIntervalMs: 500
  })
  const host = createRenderHost({ canvas, width, height, pixelRatio, presentation, settings: ir.renderer, frameLog })
  const uploads = countUploads(host.renderer.getContext())
  const contents = await load()
  host.setWorlds(contents, ir.initialWorld)
  const tWarm = performance.now()
  const ready = await host.warmUp()
  const warmupMs = performance.now() - tWarm
  const textures = ids.flatMap(id => Object.values(ir.worlds[id]!.textures))
  const images = {
    textures: new Set(textures.map(({ image, period, filter }) => [image, !period, filter].join())).size,
    skies: new Set(ids.flatMap(id => ir.worlds[id]!.environment.skybox?.image ?? [])).size,
    textureUploads: uploads.textures, skyUploads: uploads.skies
  }

  // The same worlds one at a time, on a canvas of their own: what a session of that world alone would show
  const other = createRenderHost({
    canvas: new OffscreenCanvas(width, height), width, height, pixelRatio, settings: ir.renderer,
    presentation: LATEST
  })
  let otherSeq = 0
  const reference = async (world: string, { x, feetY, z, yaw }: Pick<HostPose, 'x' | 'feetY' | 'z' | 'yaw'>) => {
    other.setContent((await load())[world]!)
    await other.warmUp()
    other.setPose({ seq: ++otherSeq, epoch: 0, t_dev_us: otherSeq, x, feetY, z, yaw })
    if (other.renderFrame().outcome !== 'scene') throw new Error(`the reference did not draw ${world}`)
    return readPixels(other)
  }

  const changes: NonNullable<WorldsResult['changes']> = [
    { seq: 10, transition: { type: 'cut' } as const },
    { seq: 30, transition: { type: 'fade', duration: 1, color: '#f2efe6', motion: 'freeze' } as const },
    { seq: 60, transition: { type: 'blank', duration: 0.5, color: '#3060a0', motion: 'freeze' } as const },
    { seq: 84, transition: { type: 'fade', duration: 1, color: '#204060', motion: 'continue' } as const, kept: true as const },
    { seq: 105, transition: { type: 'cut' } as const, kept: true as const }
  ].map((change, i) => ({ ...change, from: worldAt(i), to: worldAt(i + 1) }))
  let world = ir.initialWorld, epoch = 0
  /** The world at whose start the agent was put last: where the world changes around it, it goes on from there */
  let begun = world
  /** Device times at which a picture is taken, ms, by name */
  const wanted: Array<[string, number]> = [
    ['1-first', 450], ['2-after-the-cut', 550], ['3-going-under', 1750], ['4-the-colour', 2000],
    ['5-coming-out', 2250], ['6-there', 2600], ['7-blank', 3200], ['8-back', 3500],
    ['9-around-it-under', 4500], ['10-around-it-out', 4950], ['11-around-it-cut', 5275]
  ]
  const frames: NonNullable<WorldsResult['frames']> = []
  const pictures: WorldPicture[] = []
  const uploadsAtReady = uploads.textures + uploads.skies
  host.startFrameLog()
  for (let seq = 0, step = 0; seq <= 110; seq++) {
    const { x, feetY, z, yaw: heading } = contents[begun]!.start, t_dev_us = seq * 50_000
    // The agent goes ahead slowly and looks around
    const ahead = (seq % 10) * 0.8, yaw = heading + 0.3 * Math.sin(seq / 8)
    const place = { x: x - ahead * Math.sin(heading), feetY, z: z - ahead * Math.cos(heading), yaw }
    host.setPose({ seq, epoch, t_dev_us, ...place }, seq * 50)
    const change = changes.find(one => one.seq === seq)
    if (change) {
      world = change.to
      if (!change.kept) begun = world
      host.setRenderState({ seq, epoch: ++epoch, t_dev_us, world, transition: change.transition, ...change.kept && { kept: true } })
    }
    // The frames until the next sample arrives; the picture is one sample behind
    for (; step < (seq + 1) * 3; step++) {
      await nextFrame()
      const t = (step * 50) / 3
      const { pose, tStartMs, tEndMs, ...frame } = host.renderFrame(t)
      if (!pose) continue
      const ms = pose.t_dev_us / 1000, { world: shown, outcome, color, colorShare: share } = frame
      const tookMs = tEndMs - tStartMs
      frames.push({ ms, world: shown, seq: frame.seq, epoch: frame.epoch, outcome, share, tookMs, at: [pose.x, pose.z] })
      const [picture] = wanted
      if (!picture || t - 50 < picture[1] - 1e-6) continue
      wanted.shift()
      const pixels = readPixels(host), png = canvas.toDataURL('image/png'), { nonBlack } = pixelStats(pixels)
      const distance = compare(pixels, await reference(shown!, pose), color, share)
      pictures.push({ name: picture[0], ms, world: shown, outcome, color, share, ...distance, nonBlack, png })
    }
  }
  host.stop()
  const info = host.info(), gl = host.renderer.getContext()
  const after = {
    uploads: uploads.textures + uploads.skies - uploadsAtReady, programs: info.programs, textures: info.textures,
    geometries: info.geometries, postReadyRises: info.postReadyRises, rises: info.rises
  }
  host.dispose()
  other.dispose()
  const contextLost = gl.isContextLost()
  return { maze: name, worlds: ids, changes, ready, warmupMs, images, after, frames, reports, pictures, contextLost }
}

function showError(error: unknown) {
  const pre = document.createElement('pre')
  pre.textContent = `Render host (${mazeName}): ${error instanceof Error ? error.stack ?? error.message : String(error)}`
  document.body.append(pre)
  console.error(error)
}

if (mode === 'smoke') {
  window.renderHostSmoke = smoke().catch(error => ({ maze: mazeName, error: error instanceof Error ? error.stack ?? error.message : String(error) }))
} else if (mode === 'longtasks') {
  window.renderHostLongTasks = longTaskSmoke().catch(error => ({ maze: mazeName, error: error instanceof Error ? error.stack ?? error.message : String(error) }))
} else if (mode === 'worlds') {
  window.renderHostWorlds = worldsSmoke().catch((error: unknown) => {
    const said = error instanceof Error ? error.stack ?? error.message : String(error)
    return { maze: String(params.get('experiment')), error: said }
  })
} else if (mode === 'walk' || mode === 'still') {
  run(mode === 'still').catch(showError)
} else {
  showError(new Error(`unknown mode '${mode}': walk, still, smoke, longtasks or worlds`))
}

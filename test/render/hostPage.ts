// The render host's development page (test/render/host.html; plan items REN-9 and REN-8). It plays
// the part of the scene window around the host: it owns the canvas, its size and the window's frame
// timer, loads a shipped v0 maze through the v0 reference loader with the host's loaders, warms it
// up, and feeds the host poses as the motion worker will, about every 20 ms. The host itself
// (src/render) never touches the page.
//
//   ?maze=Hallway04   one of SHIPPED_MAZES (default Hallway04), or in smoke mode one of
//                     ASSET_FAILURE_CASES (a maze with an asset that cannot load)
//   ?mode=walk        walk the corridor and back, looking left and right (default)
//   ?mode=still       stand at the start
//   ?mode=smoke       warm up, draw the canonical poses, run SMOKE_TRAJECTORY_FRAMES frames of a
//                     scripted walk that toggles every cue, then the frame loop for 1 s, and resolve
//                     window.renderHostSmoke with what was drawn (test/render/smoke.mjs)
//   ?dpr=1            the pixel ratio given to the host (default: the display's)
import type { Object3D } from 'three'
import type { V0SceneConfig } from '../../src/compat/v0/index.ts'
import { createRenderHost, hostV0Loaders, loadV0Content } from '../../src/render/index.ts'
import type { FrameScheduler, HostPose, PostReadyRise, RenderContent, RenderReadyReport } from '../../src/render/index.ts'

declare global {
  interface Window {
    renderHostSmoke?: Promise<SmokeResult>
  }
}

export const SHIPPED_MAZES = ['Example01', 'Hallway01', 'Hallway02', 'Hallway04', 'HallwaySerialMigrated', 'Hallway_fog']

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

/** Frames of the scripted walk after ready, in the smoke (plan item REN-8: 600) */
export const SMOKE_TRAJECTORY_FRAMES = 600
/** Every this many frames of the walk, the next cue is shown or hidden */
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
  /** colorSpace of every material's colour map, and point lights that still cast shadows */
  colorMapSpaces?: string[]
  pointLightShadows?: number
  /** An ASSET_FAILURE_CASES case: the error it ended in, and when, ms after loading began */
  assetError?: string | null
  assetErrorMs?: number
  assetTimeoutMs?: number
}

const params = new URLSearchParams(location.search)
const mazeName = params.get('maze') ?? 'Hallway04'
const mode = params.get('mode') ?? 'walk'
const pixelRatio = Number(params.get('dpr') ?? window.devicePixelRatio)
const canvas = document.getElementById('stimulus') as HTMLCanvasElement
const rafScheduler: FrameScheduler = {
  request: callback => requestAnimationFrame(callback),
  cancel: handle => cancelAnimationFrame(handle)
}

function canvasSize(): [number, number] {
  return [Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight)]
}

async function mazeConfig(name: string): Promise<V0SceneConfig> {
  if (!SHIPPED_MAZES.includes(name)) throw new Error(`unknown maze '${name}': one of ${SHIPPED_MAZES.join(', ')}`)
  // As v0.3's scene store sets _basePath (src/stores/scenes.js:274): the maze's folder under the served root
  const [json, basePath] = name === 'Example01'
    ? ['/mazes/Example01.json', 'mazes/']
    : [`/mazes/${name}/${name}.json`, `mazes/${name}/`]
  const response = await fetch(json)
  if (!response.ok) throw new Error(`${json}: HTTP ${response.status}`)
  return { ...(await response.json()), _basePath: basePath }
}

async function loadMaze(name: string, timeoutMs?: number): Promise<RenderContent> {
  const failure = ASSET_FAILURE_CASES[name]
  const config = await mazeConfig(failure ? failure.maze : name)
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
  const host = createRenderHost({ canvas, width, height, pixelRatio })
  host.setContent(content)
  const ready = await host.warmUp({ loadStartedMs: t0 })
  let seq = 0
  // Poses arrive as messages, about every 20 ms, as the motion worker will send them
  const feed = () => {
    seq++
    host.handleMessage({ type: 'pose', pose: still ? poseAt(content.start, seq, CANONICAL_POSES[0]!) : walkPose(content.start, seq, performance.now() - t0) })
  }
  feed()
  setInterval(feed, 20)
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
  const host = createRenderHost({ canvas, width, height, pixelRatio })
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
  const host = createRenderHost({ canvas, width, height, pixelRatio })
  const policy = host.setContent(content)

  // Every mesh is a cue for this test: half of them hidden at the warm-up, every one toggled after
  // ready. Nothing may be compiled or uploaded when a cue first shows (ADR-0003 1b)
  const cues: Object3D[] = []
  content.scene.traverse(object => {
    if ((object as { isMesh?: boolean }).isMesh) cues.push(object)
  })
  content.cues = cues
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

  // The scripted walk, one frame per animation frame, a cue toggled every CUE_TOGGLE_EVERY frames
  let toggles = 0
  for (let i = 0; i < SMOKE_TRAJECTORY_FRAMES; i++) {
    if (i % CUE_TOGGLE_EVERY === 0 && cues.length) {
      const cue = cues[(i / CUE_TOGGLE_EVERY) % cues.length]!
      cue.visible = !cue.visible
      toggles++
    }
    host.setPose(walkPose(content.start, CANONICAL_POSES.length + 1 + i, i * 50))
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

  const colorMapSpaces: string[] = []
  let pointLightShadows = 0
  content.scene.traverse(object => {
    const light = object as { isPointLight?: boolean, castShadow: boolean }
    if (light.isPointLight && light.castShadow) pointLightShadows++
    const material = (object as { material?: { map?: { colorSpace: string } | null } }).material
    if (material?.map) colorMapSpaces.push(material.map.colorSpace)
  })
  const debugInfo = gl.getExtension('WEBGL_debug_renderer_info')
  const webgl = {
    renderer: String(gl.getParameter(debugInfo ? debugInfo.UNMASKED_RENDERER_WEBGL : gl.RENDERER)),
    vendor: String(gl.getParameter(debugInfo ? debugInfo.UNMASKED_VENDOR_WEBGL : gl.VENDOR)),
    version: String(gl.getParameter(gl.VERSION))
  }
  const result: SmokeResult = {
    maze: mazeName, loadMs, webgl, assets: content.assets, diagnostics: content.diagnostics, policy, ready, warmupMs, trajectory, info,
    poses, loopFrames: info.frames - before, colorMapSpaces, pointLightShadows
  }
  host.dispose()
  return result
}

function showError(error: unknown) {
  const pre = document.createElement('pre')
  pre.textContent = `Render host (${mazeName}): ${error instanceof Error ? error.stack ?? error.message : String(error)}`
  document.body.append(pre)
  console.error(error)
}

if (mode === 'smoke') {
  window.renderHostSmoke = smoke().catch(error => ({ maze: mazeName, error: error instanceof Error ? error.stack ?? error.message : String(error) }))
} else if (mode === 'walk' || mode === 'still') {
  run(mode === 'still').catch(showError)
} else {
  showError(new Error(`unknown mode '${mode}': walk, still or smoke`))
}

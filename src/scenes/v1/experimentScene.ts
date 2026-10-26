// The v1 experiment scene's main thread (plan item MOT-12; ADR-0003 1a, 1c): it loads the scene,
// gives the render host its canvas and content, starts the motion worker with the collider manifest
// and the link's URL, and joins the two with the render port. From then on the main thread only
// renders: the worker owns the sample socket, applies every sample and posts the stamped poses and
// render-state changes the host draws (src/motion/README.md). No Rapier, no world.step, no setLinvel,
// no serialData slot and no position_update here or in what this module loads
// (test/frontend/scenes/v1Scene.test.ts); ExperimentScene.vue is the Vue shell around it, with the
// error screen.
//
// The scene comes from a shipped v0 maze through the v0 reference loader (render content) and the
// v0 bridge (collider manifest), the gate's scene input until the experiment-file compiler (plan
// items TS-28, TS-04). The session's settings come from the route's query until plan item TS-19a
// opens the scene from the session entry; the scene is reachable from tests only until then.
import packageJson from '../../../package.json'
import type * as THREE from 'three'
import type { V0AssetLoaders, V0SceneConfig } from '../../compat/v0/index.ts'
import { v0Manifest } from '../../compiler/physics/fromV0.ts'
import type {
  FromMotionWorker, ToMotionWorker, ToRenderHost, WorkerInit, WorkerStatus,
} from '../../motion/port.ts'
import { createRenderHost, DEFAULT_EYE_HEIGHT, hostV0Loaders, loadV0Content } from '../../render/index.ts'
import type { FrameScheduler, RenderHost } from '../../render/index.ts'

/** The shipped v0 mazes (public/mazes), the scene inputs this scene accepts for now. */
export const SHIPPED_MAZES = ['Example01', 'Hallway01', 'Hallway02', 'Hallway04', 'HallwaySerialMigrated',
  'Hallway_fog'] as const

export interface ExperimentSceneConfig {
  /** The rig runtime's link server: ws:// on the loopback interface. */
  link: string
  /** The session the motion worker is started for. */
  session: string
  /** The shipped v0 maze to show (TS-28). */
  maze: string
  /** The session's world, if the scene must check it against the welcome. */
  world?: string
  /** Eye height above the feet, from the rig file (ADR-0001 R3); default 3.7. */
  eyeHeight: number
}

const LOOPBACK_WS = /^ws:\/\/(127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5}\/?$/
const SESSION_ID = /^[A-Za-z0-9_.:-]{1,128}$/
const WORLD_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/

/**
 * The scene's settings from the route's query (link, session, maze, and optionally world and
 * eyeHeight). Throws an Error that names what is missing or wrong.
 */
export function sceneConfigFromQuery(query: Record<string, unknown>): ExperimentSceneConfig {
  const one = (name: string): string | undefined => {
    const value = query[name]
    const first = Array.isArray(value) ? value[0] : value
    return typeof first === 'string' && first !== '' ? first : undefined
  }
  const problems: string[] = []
  const link = one('link')
  const session = one('session')
  const maze = one('maze')
  const world = one('world')
  const eye = one('eyeHeight')
  if (!link || !LOOPBACK_WS.test(link)) problems.push('link must be the rig runtime\'s ws://127.0.0.1:<port>')
  if (!session || !SESSION_ID.test(session)) problems.push('session must be a session id')
  if (!maze || !(SHIPPED_MAZES as readonly string[]).includes(maze)) {
    problems.push(`maze must be one of ${SHIPPED_MAZES.join(', ')}`)
  }
  if (world !== undefined && !WORLD_ID.test(world)) problems.push('world must be a world id')
  const eyeHeight = eye === undefined ? DEFAULT_EYE_HEIGHT : Number(eye)
  if (!(Number.isFinite(eyeHeight) && eyeHeight > 0)) problems.push('eyeHeight must be a number above 0')
  if (problems.length) throw new Error(`The experiment scene cannot start: ${problems.join('; ')}.`)
  return { link: link!, session: session!, maze: maze!, eyeHeight, ...(world ? { world } : {}) }
}

/** A shipped maze's JSON, with the base path its assets resolve against (src/stores/scenes.js:274). */
export async function loadMaze(name: string, fetchJson: (url: string) => Promise<unknown>): Promise<V0SceneConfig> {
  const [url, basePath] = name === 'Example01'
    ? ['/mazes/Example01.json', 'mazes/']
    : [`/mazes/${name}/${name}.json`, `mazes/${name}/`]
  const config = await fetchJson(url) as V0SceneConfig
  return { ...config, _basePath: basePath }
}

/** What the worker needs of a Worker: the main thread's end of it. */
export interface MotionWorkerHandle {
  postMessage(message: ToMotionWorker, transfer: Transferable[]): void
  onmessage: ((event: MessageEvent<FromMotionWorker>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  terminate(): void
}

export interface StartOptions {
  canvas: HTMLCanvasElement
  config: ExperimentSceneConfig
  /** The drawing area in CSS pixels and the display's pixel ratio */
  width: number
  height: number
  pixelRatio: number
  /** The window's frame timer */
  scheduler: FrameScheduler
  /** Every status of the motion worker; fault and ended put up the scene's screen */
  onStatus(status: WorkerStatus): void
  /** Starts the motion worker; the default bundles src/motion/worker.ts (tests pass their own) */
  createWorker?(): MotionWorkerHandle
  /** Reads a JSON file of the app; default fetch */
  fetchJson?(url: string): Promise<unknown>
  /** The maze's asset loaders; default hostV0Loaders() (tests pass Node's) */
  loaders?: V0AssetLoaders
  /** The renderer class; tests pass a stand-in, since Node has no WebGL */
  WebGLRenderer?: new (parameters: THREE.WebGLRendererParameters) => THREE.WebGLRenderer
}

export interface ExperimentScene {
  readonly host: RenderHost
  /** Poses and render-state changes the host refused (a malformed message), counted */
  readonly refused: number
  resize(width: number, height: number, pixelRatio: number): void
  /** Stops the worker's link (code 1000), the frame loop and the worker, and frees the host */
  stop(): void
}

const defaultWorker = (): MotionWorkerHandle =>
  new Worker(new URL('../../motion/worker.ts', import.meta.url), { type: 'module' })

async function defaultFetchJson(url: string): Promise<unknown> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response.json()
}

/**
 * Starts the scene: the maze, the render host on the canvas, the motion worker and the render port
 * between them. Resolves once the worker has its init message; the worker's progress then arrives
 * through onStatus.
 */
export async function startExperimentScene(options: StartOptions): Promise<ExperimentScene> {
  const { config } = options
  const loadStartedMs = performance.now()
  const maze = await loadMaze(config.maze, options.fetchJson ?? defaultFetchJson)
  // The compiler loads no Rapier, so it names the build: the pinned one (ADR-0001 R8), which the
  // worker checks against the build it runs
  const rapierVersion = packageJson.dependencies['@dimforge/rapier3d-compat']
  const { manifest } = v0Manifest(maze, { rapierVersion })
  const content = await loadV0Content(maze, options.loaders ?? hostV0Loaders())

  const host = createRenderHost({
    canvas: options.canvas, width: options.width, height: options.height, pixelRatio: options.pixelRatio,
    eyeHeight: config.eyeHeight, WebGLRenderer: options.WebGLRenderer
  })
  host.setContent(content)
  // The host draws the scene only once its content is warmed up (REN-8): every texture uploaded and
  // every program compiled before the first frame that shows it; an asset that did not load is an
  // error for the scene's screen (AssetLoadError)
  try {
    await host.warmUp({ loadStartedMs })
  } catch (error) {
    host.dispose()
    throw error
  }

  // The render port: the host's end stays here, the worker's end goes with the init message
  const channel = new MessageChannel()
  let refused = 0
  channel.port1.onmessage = (event: MessageEvent<ToRenderHost>) => {
    try {
      host.handleMessage(event.data)
    } catch (error) {
      refused++
      if (refused <= 10) console.error('experiment scene: the render host refused a message:', error)
    }
  }

  const worker = (options.createWorker ?? defaultWorker)()
  worker.onmessage = (event) => options.onStatus(event.data)
  worker.onerror = (event) => {
    options.onStatus({ type: 'status', state: 'fault', reason: `the motion worker failed: ${event.message}` })
  }
  const init: WorkerInit = {
    type: 'init',
    manifest,
    motion: { eyeHeight: config.eyeHeight },
    start: content.start,
    url: config.link,
    session: config.session,
    ...(config.world ? { world: config.world } : {}),
    versions: { three: packageJson.dependencies.three },
    port: channel.port2
  }
  worker.postMessage(init, [channel.port2])
  host.start(options.scheduler)

  let stopped = false
  return {
    host,
    get refused() { return refused },
    resize: (width, height, pixelRatio) => host.resize(width, height, pixelRatio),
    stop() {
      if (stopped) return
      stopped = true
      worker.postMessage({ type: 'stop' }, [])
      host.stop()
      channel.port1.close()
      // The worker's stop closes the link with code 1000; terminate after it had the chance to
      setTimeout(() => worker.terminate(), 200)
      host.dispose()
    }
  }
}

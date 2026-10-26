// The v1 experiment scene's main thread (plan item MOT-12; ADR-0003 1a, 1c): it loads the scene,
// starts the motion worker with the collider manifest and the link's URL, gives the render host its
// canvas and content once the worker is welcomed, and joins the two with the render port. From then
// on the main thread only renders: the worker owns the sample socket, applies every sample and posts
// the stamped poses and render-state changes the host draws (src/motion/README.md). No Rapier, no
// world.step, no setLinvel, no serialData slot and no position_update here or in what this module
// loads (test/frontend/scenes/v1Scene.test.ts); ExperimentScene.vue is the Vue shell around it, with
// the error screen.
//
// The render host is created when the worker reports `running`: how it presents the poses
// (src/render/presentation.ts, plan item REN-10) takes the motion device's sample period, which the
// welcome names (link protocol, rule C4: device.period_us), and the display mode with its delay,
// which the scene takes as explicit input. The display mode has no default: the mode for paper data
// is owner decision D17, still open (src/motion/poseHistory.ts), so a scene without one shows its
// error screen. Poses the worker posts before then wait in the render port.
//
// The host's reports go back through the render port to the worker, which forwards each as a
// render.report to the rig runtime (link protocol, section 11): the ready report once, when the host
// has warmed up (REN-8), before its first frame; and from then on the frame log (REN-11), with the
// long tasks of the main thread and its timed handling of the port (REN-12), and the frame-clock
// check against the window's display (REN-4: its 5 s self-test, then every 5 s). The runtime writes
// them to frames.tsv, longtasks.jsonl and events.jsonl, and its telemetry reads the frames and the
// clock check (DPR-20). The port, the document's visibility and the canvas's WebGL context events
// are joined to the host here (./renderWiring.ts), since the host never touches the DOM.
//
// The scene comes from a shipped v0 maze through the v0 reference loader (render content) and the
// v0 bridge (collider manifest), the gate's scene input until the experiment-file compiler (plan
// items TS-28, TS-04). The session's settings come from the route's query until plan item TS-19a
// opens the scene from the session entry with the rig file's (motion.displayMode,
// motion.displayDelayUs; docs/rig-file-v1.md); the scene is reachable from tests only until then.
import packageJson from '../../../package.json'
import type * as THREE from 'three'
import type { V0AssetLoaders, V0SceneConfig } from '../../compat/v0/index.ts'
import { v0Manifest } from '../../compiler/physics/fromV0.ts'
import type {
  FromMotionWorker, ToMotionWorker, WorkerInit, WorkerStatus,
} from '../../motion/port.ts'
import {
  AssetLoadError, createFrameLog, createLongTaskObserver, createRenderHost, DEFAULT_EYE_HEIGHT, failedAssets,
  hostV0Loaders, loadV0Content,
} from '../../render/index.ts'
import type {
  ClockDisplay, DisplayMode, FrameScheduler, LongTaskObserver, LongTaskObserverOptions, RenderHost, RenderReadyReport,
} from '../../render/index.ts'
import { connectRenderPort, watchStimulusPage } from './renderWiring.ts'
import type { PageDocument, RenderPortConnection } from './renderWiring.ts'

/** The shipped v0 mazes (public/mazes), the scene inputs this scene accepts for now. */
export const SHIPPED_MAZES = ['Example01', 'Hallway01', 'Hallway02', 'Hallway04', 'HallwaySerialMigrated',
  'Hallway_fog'] as const

/** The display modes of the render host's presentation (src/render/presentation.ts) */
export const DISPLAY_MODES: readonly DisplayMode[] = ['latest', 'smooth']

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
  /**
   * How the render host presents the poses: 'latest' (the newest pose) or 'smooth' (interpolated with
   * a delay), the rig file's motion.displayMode. Required: no default while owner decision D17 is open.
   */
  displayMode: DisplayMode
  /** D of the smooth mode, µs (the rig file's motion.displayDelayUs); default one sample period + 1 ms */
  displayDelayUs?: number
}

const LOOPBACK_WS = /^ws:\/\/(127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5}\/?$/
const SESSION_ID = /^[A-Za-z0-9_.:-]{1,128}$/
const WORLD_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/
const WHOLE = /^[0-9]{1,15}$/

/**
 * The scene's settings from the route's query (link, session, maze and displayMode, and optionally
 * world, eyeHeight and displayDelayUs). Throws an Error that names what is missing or wrong.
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
  const mode = one('displayMode')
  const delay = one('displayDelayUs')
  if (!link || !LOOPBACK_WS.test(link)) problems.push('link must be the rig runtime\'s ws://127.0.0.1:<port>')
  if (!session || !SESSION_ID.test(session)) problems.push('session must be a session id')
  if (!maze || !(SHIPPED_MAZES as readonly string[]).includes(maze)) {
    problems.push(`maze must be one of ${SHIPPED_MAZES.join(', ')}`)
  }
  if (world !== undefined && !WORLD_ID.test(world)) problems.push('world must be a world id')
  const eyeHeight = eye === undefined ? DEFAULT_EYE_HEIGHT : Number(eye)
  if (!(Number.isFinite(eyeHeight) && eyeHeight > 0)) problems.push('eyeHeight must be a number above 0')
  if (!(DISPLAY_MODES as readonly string[]).includes(mode ?? '')) {
    problems.push('displayMode must be latest or smooth (it has no default: owner decision D17)')
  }
  if (delay !== undefined && !WHOLE.test(delay)) problems.push('displayDelayUs must be a whole number of µs')
  if (problems.length) throw new Error(`The experiment scene cannot start: ${problems.join('; ')}.`)
  return {
    link: link!, session: session!, maze: maze!, eyeHeight, displayMode: mode as DisplayMode,
    ...(world ? { world } : {}), ...(delay !== undefined ? { displayDelayUs: Number(delay) } : {})
  }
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
  /** The stimulus canvas; its webglcontextlost and webglcontextrestored events flag the frame log */
  canvas: HTMLCanvasElement
  config: ExperimentSceneConfig
  /** The drawing area in CSS pixels and the display's pixel ratio */
  width: number
  height: number
  pixelRatio: number
  /** The window's frame timer */
  scheduler: FrameScheduler
  /**
   * The display the scene window is on, as electron/main.js's get-window-display-info reports it:
   * its refresh rate goes into the ready report, and the frame-clock check compares the frames with
   * it. Null or absent: not known (outside Electron; the check then cannot pass)
   */
  display?: ClockDisplay | null
  /** The page's document, whose visibility flags the frame log; default the window's (none in Node) */
  document?: PageDocument
  /**
   * Every status of the motion worker, and a fault of the scene's own (the render host could not
   * start); fault and ended put up the scene's screen
   */
  onStatus(status: WorkerStatus): void
  /** Starts the motion worker; the default bundles src/motion/worker.ts (tests pass their own) */
  createWorker?(): MotionWorkerHandle
  /** Reads a JSON file of the app; default fetch */
  fetchJson?(url: string): Promise<unknown>
  /** The maze's asset loaders; default hostV0Loaders() (tests pass Node's) */
  loaders?: V0AssetLoaders
  /** The renderer class; tests pass a stand-in, since Node has no WebGL */
  WebGLRenderer?: new (parameters: THREE.WebGLRendererParameters) => THREE.WebGLRenderer
  /** The long-task observer's PerformanceObserver and clock; tests pass stand-ins */
  longTasks?: Pick<LongTaskObserverOptions, 'PerformanceObserver' | 'now'>
}

export interface ExperimentScene {
  /** The render host, from the worker's `running` on (null before) */
  readonly host: RenderHost | null
  /**
   * The render host's ready report, once it has warmed up and draws; rejects if it could not start
   * (the scene then reports a fault)
   */
  readonly ready: Promise<RenderReadyReport>
  /** Poses and render-state changes the host refused (a malformed message), counted */
  readonly refused: number
  resize(width: number, height: number, pixelRatio: number): void
  /**
   * Stops the frame loop (what the frame log holds goes to the worker), the worker's link (code
   * 1000) and the worker, and frees the host
   */
  stop(): void
}

const defaultWorker = (): MotionWorkerHandle =>
  new Worker(new URL('../../motion/worker.ts', import.meta.url), { type: 'module' })

async function defaultFetchJson(url: string): Promise<unknown> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  return response.json()
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Starts the scene: the maze, the motion worker and the render port, and the render host once the
 * worker is welcomed. Resolves once the worker has its init message; the worker's progress then
 * arrives through onStatus, and `ready` resolves when the host draws.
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
  // An asset that did not load is an error for the scene's screen before the worker connects: the
  // host would refuse to warm the content up (REN-8)
  const failed = failedAssets(content)
  if (failed.length) throw new AssetLoadError(failed)

  // The render port: the host's end stays here, the worker's end goes with the init message. Until
  // the host takes its end, what the worker posts waits in the port
  const channel = new MessageChannel()
  let host: RenderHost | null = null
  let connection: RenderPortConnection | null = null
  let longTasks: LongTaskObserver | null = null
  let unwatch: (() => void) | null = null
  let size = { width: options.width, height: options.height, pixelRatio: options.pixelRatio }
  let hostStarted = false
  let stopped = false
  let resolveReady!: (report: RenderReadyReport) => void
  let rejectReady!: (error: unknown) => void
  const ready = new Promise<RenderReadyReport>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  ready.catch(() => {}) // a scene that does not wait for it learns of a failure through onStatus

  const worker = (options.createWorker ?? defaultWorker)()

  /**
   * The render host, with the welcome's sample period and the scene's display mode, and its frame
   * log in the welcome's world; its reports go to the worker over the render port
   */
  async function startHost(status: WorkerStatus): Promise<RenderReadyReport> {
    const samplePeriodUs = status.device?.period_us
    if (!(Number.isSafeInteger(samplePeriodUs) && samplePeriodUs! > 0)) {
      throw new Error('the welcome named no sample period for the motion device')
    }
    const frameLog = createFrameLog({
      send: report => connection!.link.report(report), world: status.world ?? config.world ?? ''
    })
    const created = createRenderHost({
      canvas: options.canvas, ...size, eyeHeight: config.eyeHeight, WebGLRenderer: options.WebGLRenderer,
      presentation: {
        mode: config.displayMode, samplePeriodUs: samplePeriodUs!,
        ...(config.displayDelayUs !== undefined ? { delayUs: config.displayDelayUs } : {})
      },
      frameLog
    })
    host = created
    created.setContent(content)
    const observer = createLongTaskObserver({ ...options.longTasks, sink: entry => frameLog.addTask(entry) })
    longTasks = observer
    let logged = 0
    connection = connectRenderPort(channel.port1, created, {
      // A message from the worker whose handling takes 3 ms or more is a handler entry (REN-12)
      wrap: handler => observer.timed('render_port', handler),
      onRefused: (error) => {
        if (++logged <= 10) console.error('experiment scene: the render host refused a message:', error)
      }
    })
    const page = options.document ?? globalThis.document
    if (page) unwatch = watchStimulusPage({ document: page, canvas: options.canvas }, frameLog)
    // The host draws the scene only once its content is warmed up (REN-8): every texture uploaded
    // and every program compiled before the first frame that shows it
    const refreshHz = options.display?.displayFrequency
    const report = await created.warmUp({
      host: 'main', loadStartedMs, ...(refreshHz ? { refreshHz } : {})
    })
    if (stopped) throw new Error('the scene stopped during the warm-up')
    // The one ready report (link protocol, section 11), then the frame log from frame 0 on, the long
    // tasks (those of the warm-up too: the observer is buffered) and the frame-clock check
    const link = connection.link
    link.report(report)
    created.startFrameLog()
    observer.start()
    created.checkClock(options.display ?? null, clock => link.report(clock))
    created.start(options.scheduler)
    return report
  }

  worker.onmessage = (event) => {
    const status = event.data
    options.onStatus(status)
    if (status.state !== 'running' || hostStarted || stopped) return
    hostStarted = true
    startHost(status).then(resolveReady, (error: unknown) => {
      rejectReady(error)
      if (stopped) return
      // Without a stimulus the session cannot go on: the motion worker leaves the link
      options.onStatus({ type: 'status', state: 'fault', reason: `the render host could not start: ${errorText(error)}` })
      worker.postMessage({ type: 'stop' }, [])
    })
  }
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

  return {
    get host() { return host },
    ready,
    get refused() { return connection?.link.refused ?? 0 },
    resize(width, height, pixelRatio) {
      size = { width, height, pixelRatio }
      host?.resize(width, height, pixelRatio)
    },
    stop() {
      if (stopped) return
      stopped = true
      // The frame log's last records go to the worker before its link closes
      longTasks?.stop()
      host?.stop()
      worker.postMessage({ type: 'stop' }, [])
      unwatch?.()
      connection?.disconnect()
      channel.port1.close()
      // The worker's stop closes the link with code 1000; terminate after it had the chance to
      setTimeout(() => worker.terminate(), 200)
      host?.dispose()
    }
  }
}

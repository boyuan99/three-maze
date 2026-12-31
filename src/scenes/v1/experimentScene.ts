// The v1 experiment scene's main thread (plan item MOT-12; ADR-0003 1a, 1c): it loads the scene,
// starts the motion worker with the colliders, the experiment's task and the link's URL, gives the
// render host its canvas and content once the worker is welcomed, and joins the two with the render
// port. From then on the main thread only renders: the worker owns the sample socket, applies every
// sample, runs the task on it and posts the stamped poses and render-state changes the host draws,
// a change of worlds among them (src/motion/README.md). No Rapier, no world.step, no setLinvel, no
// task, no serialData slot and no position_update here or in what this module loads
// (test/frontend/scenes/v1Scene.test.ts); ExperimentScene.vue is the Vue shell around it, with the
// screen that says how it ended (./endScreen.ts).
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
// The scene is that of an experiment file, with all of its worlds, or of a v0 maze of public/mazes
// (./sceneInput.ts). Every world is loaded before the worker starts and warmed up before ready, so
// that the task can go to any of them at any sample. The session's settings and the experiment file come
// from Electron's main process (electron/v1Session.cjs), which has those of the picture from the rig file
// (`motion` in docs/rig-file-v1.md). A test that has no main process gives them in the route's query.
//
// A rehearsal is drawn as a session is. Only then a second worker starts, that of the walker, with a port to the
// motion worker (src/rehearsal/), and a person at this window can roll the ball with the keys, and turn with the mouse, which
// the picture follows before the ball does.
import packageJson from '../../../package.json'
import type * as THREE from 'three'
import type {
  FromMotionWorker, ToMotionWorker, WorkerExperimentInit, WorkerInit, WorkerStatus, WorkerStop,
} from '../../motion/port.ts'
import type { MouseLook, Turned } from '../../rehearsal/mouseLook.ts'
import type { Parts, WalkerInit } from '../../rehearsal/port.ts'
import {
  createAssetLoaders, createFrameLog, createLongTaskObserver, createRenderHost, DEFAULT_EYE_HEIGHT, isMazeName,
} from '../../render/index.ts'
import type {
  ClockDisplay, DisplayMode, FrameScheduler, LongTaskObserver, LongTaskObserverOptions, RenderHost, RenderReadyReport,
} from '../../render/index.ts'
import { connectRenderPort, watchStimulusPage } from './renderWiring.ts'
import type { PageDocument, RenderPortConnection } from './renderWiring.ts'
import { checkImages, isExperimentPath, openExperiment, openMaze } from './sceneInput.ts'
import type { GivenFile, OwnOfSession, SceneFiles } from './sceneInput.ts'

/** The display modes of the render host's presentation (src/render/presentation.ts) */
export const DISPLAY_MODES: readonly DisplayMode[] = ['latest', 'smooth']

interface SessionSettings {
  /** The rig runtime's link server: ws:// on the loopback interface. */
  link: string
  /** The session the motion worker is started for. */
  session: string
  /**
   * The world the session starts in, if the scene must check it against the welcome. An experiment file
   * says itself where it begins, and that is always checked.
   */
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
  /** It is a rehearsal: the walker or a person is at the ball */
  rehearsal?: boolean
}

/**
 * What to show: a v0 maze, by its name in public/mazes, or an experiment file, by its path from the root of
 * the app, such as experiments/linear-track/linear-track.experiment.json. One from anywhere else on the disk is
 * given by its name. Of the session's own are `seed`, the one that it has drawn for its trials, and `settings`, what
 * the operator has chosen for the start, by the ids of the variables; what is not given is as in the file
 */
export type ExperimentSceneConfig = SessionSettings
  & ({ maze: string, experiment?: undefined } | { experiment: string, given?: GivenFile, maze?: undefined } & OwnOfSession)

const LOOPBACK_WS = /^ws:\/\/(127\.0\.0\.1|localhost|\[::1\]):[0-9]{1,5}\/?$/
const SESSION_ID = /^[A-Za-z0-9_.:-]{1,128}$/
const WORLD_ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/
const WHOLE = /^[0-9]{1,15}$/

/**
 * The scene's settings from the route's query (link, session, maze or experiment, and displayMode, and
 * optionally seed, settings, world, eyeHeight and displayDelayUs). Throws an Error that names what is missing or wrong.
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
  const experiment = one('experiment')
  const seed = one('seed')
  const chosen = one('settings')
  const world = one('world')
  const eye = one('eyeHeight')
  const mode = one('displayMode')
  const delay = one('displayDelayUs')
  if (!link || !LOOPBACK_WS.test(link)) problems.push('link must be the rig runtime\'s ws://127.0.0.1:<port>')
  if (!session || !SESSION_ID.test(session)) problems.push('session must be a session id')
  if (experiment !== undefined) {
    if (maze !== undefined) problems.push('maze and experiment exclude each other')
    if (!isExperimentPath(experiment)) {
      problems.push('experiment must be the path of an .experiment.json file of the app')
    }
  } else if (!maze || !isMazeName(maze)) {
    problems.push('maze must be the name of a maze in public/mazes, '
      + 'or experiment the path of an .experiment.json file')
  }
  if (seed !== undefined && !(experiment && WHOLE.test(seed))) {
    problems.push('seed must be a whole number, and is that of an experiment')
  }
  const settings = chosen === undefined ? undefined : numbersIn(chosen)
  if (settings === null || (settings && !experiment)) {
    problems.push('settings must be JSON such as {"rewardMs": 50}, and are those of an experiment')
  }
  if (world !== undefined && !WORLD_ID.test(world)) problems.push('world must be a world id')
  const eyeHeight = eye === undefined ? DEFAULT_EYE_HEIGHT : Number(eye)
  if (!(Number.isFinite(eyeHeight) && eyeHeight > 0)) problems.push('eyeHeight must be a number above 0')
  if (!(DISPLAY_MODES as readonly string[]).includes(mode ?? '')) {
    problems.push('displayMode must be latest or smooth (there is no default)')
  }
  if (delay !== undefined && !WHOLE.test(delay)) problems.push('displayDelayUs must be a whole number of µs')
  if (problems.length) throw new Error(`The experiment scene cannot start: ${problems.join('; ')}.`)
  return {
    link: link!, session: session!,
    ...(experiment ? { experiment, ...(seed !== undefined && { seed: Number(seed) }), ...(settings && { settings }) } : { maze: maze! }),
    eyeHeight, displayMode: mode as DisplayMode,
    ...(world ? { world } : {}), ...(delay !== undefined ? { displayDelayUs: Number(delay) } : {})
  }
}

/** The numbers by their names that a text has as JSON; null if it is something else */
function numbersIn(text: string): Record<string, number> | null {
  try {
    const value: unknown = JSON.parse(text)
    const isRight = typeof value === 'object' && value !== null && !Array.isArray(value)
      && Object.values(value).every(one => typeof one === 'number')
    return isRight ? value as Record<string, number> : null
  } catch {
    return null
  }
}

/** What the worker needs of a Worker: the main thread's end of it. */
export interface MotionWorkerHandle {
  postMessage(message: ToMotionWorker, transfer: Transferable[]): void
  onmessage: ((event: MessageEvent<FromMotionWorker>) => void) | null
  onerror: ((event: ErrorEvent) => void) | null
  terminate(): void
}

export interface StartOptions {
  /** The stimulus canvas; a webglcontextlost event on it ends the scene */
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
   * start, a frame could not be drawn, the worker failed); fault and ended put up the scene's screen,
   * and only the first of them comes
   */
  onStatus(status: WorkerStatus): void
  /** Starts the motion worker; the default bundles src/motion/worker.ts (tests pass their own) */
  createWorker?(): MotionWorkerHandle
  /** ... and in a rehearsal that of the walker, src/rehearsal/walkerWorker.ts */
  createWalker?(): Pick<Worker, 'postMessage' | 'terminate'>
  /** How a maze and an experiment file are read; default fetch */
  fetchJson?: SceneFiles['fetchJson']
  fetchBytes?: SceneFiles['fetchBytes']
  /** The loaders of the images; default createAssetLoaders() (tests pass Node's) */
  loaders?: SceneFiles['loaders']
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
  /** In a rehearsal: a person at this window rolls the ball so (src/console/drive.js) */
  drive(parts: Parts): void
  /** ... and turns the picture with the mouse, ahead of the ball. Null in a session, which does not even load it */
  readonly look: MouseLook | null
  /**
   * Stops the frame loop (what the frame log holds goes to the worker), the worker's link (code
   * 1000, with the reason) and the worker, and frees the host
   */
  stop(reason?: string): void
}

const defaultWorker = (): MotionWorkerHandle =>
  new Worker(new URL('../../motion/worker.ts', import.meta.url), { type: 'module' })

const defaultWalker = () => new Worker(new URL('../../rehearsal/walkerWorker.ts', import.meta.url), { type: 'module' })

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * Starts the scene: the maze or the experiment file, the motion worker and the render port, and the render
 * host once the worker is welcomed. Resolves once the worker has its init message; the worker's progress
 * then arrives through onStatus, and `ready` resolves when the host draws.
 */
export async function startExperimentScene(options: StartOptions): Promise<ExperimentScene> {
  const { config } = options
  const loadStartedMs = performance.now()
  // The compiler loads no Rapier, so it is told the build: the pinned one (ADR-0001 R8), which the
  // worker checks against the build it runs
  const files: SceneFiles = {
    fetchJson: options.fetchJson, fetchBytes: options.fetchBytes, loaders: options.loaders ?? createAssetLoaders(),
    rapierVersion: packageJson.dependencies['@dimforge/rapier3d-compat'],
  }
  const name = config.experiment ?? config.maze
  const input = await (config.experiment !== undefined ? openExperiment(config.experiment, files, config)
    : openMaze(config.maze, files))
  const contents = input.experiment ? Object.values(input.contents) : [input.content]
  const world = input.experiment?.initialWorld ?? config.world
  if (config.world && config.world !== world) {
    throw new Error(`${name} begins in the world ${world}, not in ${config.world}`)
  }
  // What the compiler and the loader changed or left out: nothing in the picture says so
  console.info(`experiment scene: the colliders of ${name}:\n  ${input.notes.join('\n  ')}`)
  for (const line of input.warnings) console.warn(`experiment scene: ${name}: ${line}`)
  // An image that did not load is an error for the scene's screen before the worker connects: the
  // host would refuse to warm the content up (REN-8)
  checkImages(contents)
  const look = config.rehearsal && input.experiment ? (await import('../../rehearsal/mouseLook.ts')).createMouseLook() : null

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
  /** The session has ended or failed; the screen that says how stays up */
  let over = false
  let resolveReady!: (report: RenderReadyReport) => void
  let rejectReady!: (error: unknown) => void
  const ready = new Promise<RenderReadyReport>((resolve, reject) => {
    resolveReady = resolve
    rejectReady = reject
  })
  ready.catch(() => {}) // a scene that does not wait for it learns of a failure through onStatus

  const worker = (options.createWorker ?? defaultWorker)()

  /**
   * The last long tasks and frames go to the worker, and behind them the word to close its link, with the
   * reason: on the render port too, since on the worker itself it would overtake them
   */
  function leave(reason?: string): void {
    longTasks?.stop()
    host?.stop()
    const stop: WorkerStop = { type: 'stop', reason }
    if (connection) channel.port1.postMessage(stop)
    else worker.postMessage(stop, [])
  }

  /**
   * What the session cannot go on without has failed (the stimulus, the motion worker): the error
   * screen instead of a picture that stands still, and the reason for the rig runtime's record
   */
  function fault(what: string, error: unknown): void {
    if (stopped) return
    console.error(`experiment scene: ${what}:`, error)
    if (over) return
    over = true
    const reason = `${what}: ${errorText(error)}`
    options.onStatus({ type: 'status', state: 'fault', reason })
    leave(reason)
  }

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
      send: report => connection!.link.report(report), world: status.world ?? world ?? ''
    })
    const created = createRenderHost({
      canvas: options.canvas, ...size, eyeHeight: config.eyeHeight, settings: contents[0].settings,
      WebGLRenderer: options.WebGLRenderer,
      presentation: {
        mode: config.displayMode, samplePeriodUs: samplePeriodUs!,
        ...(config.displayDelayUs !== undefined ? { delayUs: config.displayDelayUs } : {})
      },
      ...(look && { heading: ({ yaw, seq_before: seq, alpha }) => look.heading({ yaw, seq, alpha }) }),
      frameLog
    })
    host = created
    if (input.experiment) created.setWorlds(input.contents, input.experiment.initialWorld)
    else created.setContent(input.content)
    const observer = createLongTaskObserver({ ...options.longTasks, sink: entry => frameLog.addTask(entry) })
    longTasks = observer
    let logged = 0
    connection = connectRenderPort(channel.port1, created, {
      // A message from the worker whose handling takes 3 ms or more is a handler entry (REN-12)
      wrap: handler => observer.timed('render_port', look === null ? handler : (data) => {
        const { turned } = data as { turned?: Turned }
        if (turned) look.heard(turned)
        handler(data)
      }),
      onRefused: (error) => {
        if (++logged <= 10) console.error('experiment scene: the render host refused a message:', error)
      }
    })
    const page = options.document ?? globalThis.document
    // The browser may bring the context back after a second, but a session that has been black is over (DEC-068)
    const onContextLost = () => fault('the picture was lost', 'the graphics card stopped drawing for this window')
    if (page) unwatch = watchStimulusPage({ document: page, canvas: options.canvas }, frameLog, onContextLost)
    // The host draws the scene only once its content is warmed up (REN-8): every texture uploaded
    // and every program compiled before the first frame that shows it
    const refreshHz = options.display?.displayFrequency
    const report = await created.warmUp({
      host: 'main', loadStartedMs, ...(input.experiment ? { file: input.file } : {}), ...(refreshHz ? { refreshHz } : {}),
      ...(options.display?.id !== undefined && { displayId: options.display.id })
    })
    if (stopped || over) throw new Error('the session was over before the scene was ready')
    // The one ready report (link protocol, section 11), with the hash of the experiment file among those of
    // its images; then the frame log from frame 0 on, the long tasks (those of the warm-up too: the observer
    // is buffered) and the frame-clock check
    const link = connection.link
    link.report(report)
    created.startFrameLog()
    observer.start()
    created.checkClock(options.display ?? null, clock => link.report(clock))
    created.start(options.scheduler, error => fault('a frame could not be drawn', error))
    return report
  }

  worker.onmessage = (event) => {
    const status = event.data
    if (status.state === 'ended' || status.state === 'fault') {
      if (over) return // the scene failed first
      over = true
    }
    options.onStatus(status)
    if (status.state !== 'running' || hostStarted || stopped || over) return
    hostStarted = true
    startHost(status).then(resolveReady, (error: unknown) => {
      rejectReady(error)
      fault('the render host could not start', error)
    })
  }
  // An uncaught error has a message; a script that did not load gives a bare event
  worker.onerror = event => fault('the motion worker failed', event.message ?? 'its script could not be loaded')
  const common: Omit<WorkerExperimentInit, 'experiment'> = {
    type: 'init' as const,
    motion: { eyeHeight: config.eyeHeight },
    url: config.link,
    session: config.session,
    versions: { three: packageJson.dependencies.three },
    port: channel.port2
  }
  let walker: Pick<Worker, 'postMessage' | 'terminate'> | null = null
  if (look && input.experiment) {
    const between = new MessageChannel()
    walker = (options.createWalker ?? defaultWalker)()
    const about: WalkerInit = {
      type: 'init', port: between.port1, experiment: input.compiled, eyeHeight: config.eyeHeight, seed: Math.floor(2 ** 32 * Math.random())
    }
    walker.postMessage(about, [between.port1])
    common.walker = between.port2
  }
  const init: WorkerInit | WorkerExperimentInit = input.experiment
    ? { ...common, experiment: input.experiment }
    : { ...common, manifest: input.manifest, start: input.content.start, ...(world ? { world } : {}) }
  worker.postMessage(init, [channel.port2, ...common.walker ? [common.walker] : []])

  return {
    get host() { return host },
    ready,
    get refused() { return connection?.link.refused ?? 0 },
    resize(width, height, pixelRatio) {
      size = { width, height, pixelRatio }
      host?.resize(width, height, pixelRatio)
    },
    look,
    drive: parts => { if (walker && !stopped) worker.postMessage({ type: 'drive', parts }, []) },
    stop(reason) {
      if (stopped) return
      stopped = true
      leave(reason)
      unwatch?.()
      connection?.disconnect()
      channel.port1.close()
      // The worker's stop closes the link with code 1000; terminate after it had the chance to
      setTimeout(() => worker.terminate(), 200)
      walker?.terminate()
      host?.dispose()
    }
  }
}

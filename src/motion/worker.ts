// The motion worker (plan items MOT-12, TS-14; ADR-0002 Motion worker; ADR-0003 1a): a dedicated Web
// Worker of the scene window that owns the sample socket. Vite bundles it with its imports, Rapier's
// ES build included, when the scene creates it:
//
//   new Worker(new URL('../../motion/worker.ts', import.meta.url), { type: 'module' })
//
// The scene window posts one init message (./port.ts) with the render port. The worker builds the
// world, or every world of the experiment (./experiment.ts), then opens the link to the rig runtime
// (./link.ts), whose welcome starts the motion core, with the experiment's task on it. From then on
// every sample is applied here, its pose goes to the runtime and over the render port to the render
// host, and the host's reports come back over the port and go on to the runtime. The worker tells
// the scene window where it is with WorkerStatus messages. A `stop` closes the link: it comes behind the
// host's last reports, on the port, or on the worker itself as long as the host has not started.
//
// In a rehearsal the init message has the port to the walker, too, and the scene posts what a person does with the
// keys (../rehearsal/atTheBall.ts).
//
// No DOM: the worker uses only what a worker realm has (WebSocket, MessagePort, performance,
// setInterval), so the same module also runs in a Node worker thread for the tests.
import RAPIER from '@dimforge/rapier3d-compat'
import packageJson from '../../package.json'
import { prepareCore } from './experiment.ts'
import { createMotionLink, engineVersions } from './link.ts'
import type { LinkEnvironment, MotionLink, MotionLinkOptions } from './link.ts'
import type {
  FromMotionWorker, FromRenderHost, ToMotionWorker, ToRenderHost, WorkerExperimentInit, WorkerInit, WorkerStop,
} from './port.ts'
import { provenanceOf } from './provenance.ts'
import { createAtTheBall } from '../rehearsal/atTheBall.ts'
import type { AtTheBall } from '../rehearsal/atTheBall.ts'

/** The client named in the hello (rule C5). */
export const MOTION_CLIENT = 'three-maze-motion-worker'

/** The worker's global scope, as far as this module uses it. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<ToMotionWorker>) => void) | null
  postMessage(message: FromMotionWorker): void
  navigator?: { userAgent?: string }
}

const scope = globalThis as unknown as WorkerScope
let link: MotionLink | null = null
let atTheBall: AtTheBall | null = null
let initialised = false
let stopped = false

const post = (message: FromMotionWorker) => scope.postMessage(message)

/** The realm's WebSocket, clock and timers, as the link uses them. */
const environment: LinkEnvironment = {
  connect(url, handlers) {
    const ws = new WebSocket(url)
    ws.onopen = () => handlers.open()
    ws.onmessage = (event) => handlers.message(event.data)
    // A connection that fails also closes (code 1006); its error event adds nothing
    ws.onclose = (event) => handlers.close(event.code, event.reason)
    return {
      // Between the close of the runtime and the close event a message would go nowhere, with an error in the console. Nothing
      // of the session is among these: its last poses and frames go out when it is stopping, before its final state
      send: (text) => { if (ws.readyState === WebSocket.OPEN) ws.send(text) },
      close: (code, reason) => ws.close(code, reason),
    }
  },
  now: () => performance.now(),
  every(ms, callback) {
    const handle = setInterval(callback, ms)
    return () => clearInterval(handle)
  },
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

function stop({ reason }: WorkerStop): void {
  stopped = true
  if (link) link.stop(reason)
  else post({ type: 'status', state: 'stopped', reason: reason ?? 'the scene closed' })
}

function start(init: WorkerInit | WorkerExperimentInit): void {
  if (stopped) return // the scene closed while Rapier was starting
  post({ type: 'status', state: 'loading' })
  let createCore: MotionLinkOptions['createCore'], provenance: MotionLinkOptions['provenance']
  try {
    createCore = prepareCore(RAPIER, init)
    provenance = provenanceOf(RAPIER, init)
  } catch (error) {
    post({ type: 'status', state: 'fault', reason: errorText(error) })
    return
  }
  const { port, walker } = init, world = 'experiment' in init ? init.experiment.initialWorld : init.world
  if (walker) {
    atTheBall = createAtTheBall(walker, () => link, environment.now)
    createCore = atTheBall.witnessed(createCore, world ?? '')
  }
  const versions = {
    ...init.versions,
    ...engineVersions(scope.navigator?.userAgent ?? ''),
    'rapier3d-compat': RAPIER.version(),
  }
  link = createMotionLink({
    url: init.url,
    session: init.session,
    world,
    experiment: 'experiment' in init ? init.experiment.id : undefined,
    client: { impl: MOTION_CLIENT, version: packageJson.version },
    versions,
    provenance,
    createCore,
    rehearsal: atTheBall?.rehearsal,
    postToHost: (message: ToRenderHost) => port.postMessage(atTheBall ? atTheBall.withTurn(message) : message),
    postStatus(status) {
      atTheBall?.heard(status)
      post(status)
    },
    env: environment,
    log: (level, text) => console[level](text),
  })
  port.onmessage = ({ data }: MessageEvent<FromRenderHost>) => {
    if (data?.type === 'stop') stop(data)
    else link?.fromRenderHost(data)
  }
  link.start()
}

scope.onmessage = (event) => {
  const message = event.data
  if (message?.type === 'init' && !initialised) {
    initialised = true
    // Rapier's WebAssembly is inlined (the compat build) and compiled here, off the main thread
    RAPIER.init().then(() => start(message), (error: unknown) => {
      post({ type: 'status', state: 'fault', reason: `Rapier could not start: ${errorText(error)}` })
    })
  } else if (message?.type === 'stop') stop(message)
  else if (message?.type === 'drive') atTheBall?.drive(message.parts)
}

// The motion worker (plan item MOT-12; ADR-0002 Motion worker; ADR-0003 1a): a dedicated Web
// Worker of the scene window that owns the sample socket. Vite bundles it with its imports, Rapier's
// ES build included, when the scene creates it:
//
//   new Worker(new URL('../../motion/worker.ts', import.meta.url), { type: 'module' })
//
// The scene window posts one WorkerInit (./port.ts) with the render port. The worker builds the
// world from the collider manifest (instantiate(), the zones, the hover mover at the start pose),
// then opens the link to the rig runtime (./link.ts), whose welcome starts the motion core. From
// then on every sample is applied here, its pose goes to the runtime and over the render port to
// the render host, and the host's reports come back over the port and go on to the runtime. The
// worker tells the scene window where it is with WorkerStatus messages; a `stop` closes the link.
//
// No DOM: the worker uses only what a worker realm has (WebSocket, MessagePort, performance,
// setInterval), so the same module also runs in a Node worker thread for the tests.
import RAPIER from '@dimforge/rapier3d-compat'
import packageJson from '../../package.json'
import { createMotionCore } from './core.ts'
import { instantiate } from './instantiate.ts'
import { createMotionLink, engineVersions } from './link.ts'
import type { LinkEnvironment, MotionLink } from './link.ts'
import { createHoverMover } from './mover.ts'
import type { FromMotionWorker, ToMotionWorker, ToRenderHost, WorkerInit } from './port.ts'
import { createZones } from './zones.ts'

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
      send: (text) => ws.send(text),
      close: (code, reason) => ws.close(code, reason),
    }
  },
  now: () => performance.now(),
  every(ms, callback) {
    const handle = setInterval(callback, ms)
    return () => clearInterval(handle)
  },
}

function start(init: WorkerInit): void {
  const { manifest, motion, start: pose, port } = init
  if (stopped) return // the scene closed while Rapier was starting
  post({ type: 'status', state: 'loading' })
  let world: ReturnType<typeof instantiate>
  let mover: ReturnType<typeof createHoverMover>
  let zones: ReturnType<typeof createZones>
  try {
    if (manifest.rapierVersion !== undefined && manifest.rapierVersion !== RAPIER.version()) {
      throw new Error(`the manifest was compiled for Rapier ${manifest.rapierVersion}; this `
        + `worker runs ${RAPIER.version()} (ADR-0001 R8)`)
    }
    world = instantiate(RAPIER, manifest)
    zones = createZones(RAPIER, world)
    mover = createHoverMover(RAPIER, world.world, {
      x: pose.x, z: pose.z, feetY: pose.feetY, eyeHeight: motion.eyeHeight,
      gravity: manifest.motion?.gravity, fall: manifest.motion?.fall,
    })
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    post({ type: 'status', state: 'fault', reason: `the world could not be built: ${reason}` })
    return
  }
  const versions = {
    ...init.versions,
    ...engineVersions(scope.navigator?.userAgent ?? ''),
    'rapier3d-compat': RAPIER.version(),
  }
  link = createMotionLink({
    url: init.url,
    session: init.session,
    world: init.world,
    client: { impl: MOTION_CLIENT, version: packageJson.version },
    versions,
    createCore: (epoch, onEvent) => createMotionCore({ mover, zones, yaw: pose.yaw, epoch, onEvent }),
    postToHost: (message: ToRenderHost) => port.postMessage(message),
    postStatus: post,
    env: environment,
    log: (level, text) => console[level](text),
  })
  port.onmessage = (event) => link?.fromRenderHost(event.data)
  link.start()
}

scope.onmessage = (event) => {
  const message = event.data
  if (message?.type === 'init' && !initialised) {
    initialised = true
    // Rapier's WebAssembly is inlined (the compat build) and compiled here, off the main thread
    RAPIER.init().then(() => start(message), (error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      post({ type: 'status', state: 'fault', reason: `Rapier could not start: ${reason}` })
    })
  } else if (message?.type === 'stop') {
    stopped = true
    if (link) link.stop()
    else post({ type: 'status', state: 'stopped', reason: 'the scene closed' })
  }
}

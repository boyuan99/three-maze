// The motion worker of a session once more, in this process: its link (src/motion/link.ts) with the core that it
// builds for the experiment (src/motion/experiment.ts), on a socket that leads nowhere. So the poses and events are
// what the worker sends, and none of its rules is written down here a second time.
import RAPIER from '@dimforge/rapier3d-compat'
import { prepareCore } from '../../src/motion/experiment.ts'
import { createMotionLink, HELLO_ID } from '../../src/motion/link.ts'
import type { SocketHandlers } from '../../src/motion/link.ts'
import type { WorkerExperiment } from '../../src/motion/port.ts'
import type { EventData, Pose } from '../../src/protocol/linkTypes.ts'
import type { Asked } from './operator.ts'

/** What the worker has said, in its order. */
export type Said =
  | { type: 'pose', world: string, pose: Pose }
  | { type: 'event', event: EventData }
  /** An action of an operator that it will not do now, by its place in the list, and why. */
  | { type: 'refused', asked: number, reason: string }

export interface Again {
  /** Has the worker apply samples, each as it is on the link, in JSON. */
  give(samples: readonly string[]): Promise<Said[]>
  /** Why the worker has given up, if it has: it applies no more samples then. */
  readonly fault: string | null
}

const SESSION = 'again'

/** Throws if the core cannot be built, as the worker does. RAPIER must be initialised. */
export function startAgain(
  experiment: WorkerExperiment, eyeHeight: number, seqSource: 'device' | 'host', asked: readonly Asked[],
): Again {
  let handlers!: SocketHandlers, tick = () => {}, fault: string | null = null
  const sent: string[] = []
  const link = createMotionLink({
    url: '', session: SESSION, world: experiment.initialWorld, experiment: experiment.id,
    client: { impl: 'three-maze-replay', version: '1' }, versions: {},
    createCore: prepareCore(RAPIER, { experiment, motion: { eyeHeight } }),
    postToHost() {}, postStatus({ state, reason }) { if (state === 'fault') fault = reason ?? 'for no reason' },
    env: {
      connect(_url, theirs) {
        handlers = theirs
        return { send: text => { sent.push(text) }, close() {} }
      },
      // No time passes, so nobody falls silent; the poses that wait go out when `give` lets the timer fire
      now: () => 0,
      every(_ms, callback) {
        tick = callback
        return () => {}
      },
    },
  })
  const tell = (type: string, data: object, more: object = {}) =>
    handlers.message(JSON.stringify({ type, t: 0, ...more, data }))
  link.start()
  handlers.open()
  // The first and only motion worker of a session: epoch 0
  tell('welcome', {
    protocol: 'three-maze/link', version: '1.0', role: 'motion', heartbeat_ms: 20, watchdog_ms: 100, epoch: 0,
    session: SESSION, world: experiment.initialWorld,
  }, { re: HELLO_ID })
  asked.forEach(({ action, seq }, i) => tell('command', { action, apply_seq: seq }, { id: String(i) }))

  const saidIn = (text: string): Said[] => {
    const { type, re, data } = JSON.parse(text)
    if (type === 'pose.batch') return data.poses.map((pose: Pose) => ({ type: 'pose', world: data.world, pose }))
    if (type === 'event') return [{ type: 'event', event: data }]
    return type === 'error' && re !== undefined ? [{ type: 'refused', asked: Number(re), reason: data.message }] : []
  }
  return {
    get fault() { return fault },
    async give(samples) {
      if (samples.length) {
        handlers.message(`{"type":"sample.batch","t":0,"data":{"seq_source":"${seqSource}","samples":[${samples.join()}]}}`)
        // The core answers an operator's action with a promise, and a fault of the task waits for the answers
        await new Promise(resolve => { setImmediate(resolve) })
        tick()
      }
      return sent.splice(0).flatMap(saidIn)
    },
  }
}

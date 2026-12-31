// A rehearsal without a window and without the rig runtime, in virtual time: the link of the motion worker with the core that it builds, on a
// mock socket; the walker's side behind a port that takes its time; and a ball that rolls as threemaze/runtime/rehearsal.py has it (its own
// tests are in test/backend/runtime/test_rehearsal_v1.py). So what the walker wants reaches the ball as late as it does in the program: with a
// heartbeat of the motion worker, in the middle of the next sample.
import RAPIER from '@dimforge/rapier3d-compat'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type { ExperimentFile } from '../../../src/experiment/types.ts'
import { prepareCore } from '../../../src/motion/experiment.ts'
import { createMotionLink } from '../../../src/motion/link.ts'
import type { MotionLink } from '../../../src/motion/link.ts'
import type { ToRenderHost } from '../../../src/motion/port.ts'
import type { EventData, HeartbeatDrive, Sample } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { createAtTheBall } from '../../../src/rehearsal/atTheBall.ts'
import { FULL_SPEED, FULL_TURN } from '../../../src/rehearsal/port.ts'
import type { Parts } from '../../../src/rehearsal/port.ts'
import { createWalkerSide } from '../../../src/rehearsal/walkerSide.ts'
import { initOf } from '../motion/experimentHarness.ts'
import { command, heartbeat, mockRuntime, sampleBatch, SESSION, welcome } from '../motion/linkHarness.ts'

/** Two ends of a port: each message is cloned, as between two workers, and comes some ms later */
function ports(laterMs: number, later: (ms: number, act: () => void) => void) {
  type End = Pick<MessagePort, 'postMessage' | 'onmessage'>
  const make = (): End => ({ postMessage() {}, onmessage: null }), one = make(), other = make()
  const join = (from: End, to: End) => {
    from.postMessage = (message: unknown) => {
      const data: unknown = structuredClone(message)
      later(laterMs, () => to.onmessage?.call(to as MessagePort, { data } as MessageEvent))
    }
  }
  join(one, other)
  join(other, one)
  return [one, other] as const
}

export interface RehearsalOptions {
  periodMs?: number
  /** How long the walker takes to think, and its words to come */
  thinksMs?: number
  /** From when on it says nothing any more, because its worker has died or hangs, s */
  silentFrom?: number
  seed?: number
  mistakes?: number
}

export function rehearse(file: ExperimentFile, { periodMs = 50, thinksMs = 4, silentFrom = Infinity, seed = 1, mistakes }: RehearsalOptions = {}) {
  const init = initOf(file), { ir } = compileExperiment(file, { rapierVersion: RAPIER.version() })
  const rt = mockRuntime(), host: ToRenderHost[] = [], { initialWorld } = init.experiment
  let due: Array<{ at: number, act: () => void }> = []
  const later = (ms: number, act: () => void) => { due.push({ at: rt.now + ms, act }) }
  const [atBall, atWalker] = ports(thinksMs / 2, later)
  let link: MotionLink | null = null

  const walker = createWalkerSide({ experiment: ir!, eyeHeight: init.motion.eyeHeight, seed, mistakes }, message => atWalker.postMessage(message))
  atWalker.onmessage = ({ data }) => { if (rt.now < 1000 * silentFrom) walker(data) }
  const ball = createAtTheBall(atBall, () => link, () => rt.now)
  link = createMotionLink({
    url: init.url, session: init.session, world: initialWorld, experiment: init.experiment.id, client: { impl: 'test', version: '1' }, versions: init.versions,
    createCore: ball.witnessed(prepareCore(RAPIER, init), initialWorld), rehearsal: ball.rehearsal,
    postToHost: message => { host.push(ball.withTurn(message)) }, postStatus: ball.heard, env: rt.env,
  })
  link.start()
  rt.open()
  rt.deliver(welcome({ world: initialWorld, device: { profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device', time_source: 'device', period_us: 1000 * periodMs, n_axes: 3 } }))

  // ---- the runtime ----
  let driver: 'keys' | 'walker' | undefined, rolls: { parts: Parts, until: number } | null = null
  /** What the mouse has turned in all, as it was said last, and how much of that is in the samples */
  let look = 0, lookSent = 0
  const moved = [0, 0, 0] as [number, number, number]
  let read = 0, seq = 0, beats = 0
  const drives: HeartbeatDrive[] = [], events: EventData[] = [], said: unknown[] = []
  const tell = () => rt.deliver({ type: 'session.state', t: 1, data: { state: 'running', session: SESSION, rehearsal: true, ...driver && { driver } } })
  tell()
  function take(): void {
    for (; read < rt.sent.length; read++) {
      const message = rt.sent[read]!
      const problems = linkErrors(message)
      if (problems.length) said.push([message, problems])
      if (message.type === 'event') events.push(message.data)
      const drive: HeartbeatDrive | undefined = message.type === 'heartbeat' ? message.data.drive : undefined
      if (!drive) continue
      drives.push(drive)
      const { by, ...parts } = drive, moves = Boolean(parts.forward || parts.left || parts.turn || (parts.look ?? look) !== look)
      if (by === 'walker' ? driver !== 'walker' : driver === 'walker' && !moves) continue
      look = parts.look ?? look
      rolls = moves ? { parts, until: rt.now + 500 } : null
      const now = by === 'walker' ? 'walker' : moves ? 'keys' : undefined
      if (now !== driver) {
        driver = now
        tell()
      }
    }
  }
  /** One ms goes by */
  function tick(): void {
    rt.advance(1)
    take()
    const ready = due.filter(({ at }) => at <= rt.now)
    due = due.filter(({ at }) => at > rt.now)
    for (const { act } of ready) act()
    if (rolls && rt.now <= rolls.until) {
      const { forward, left, turn } = rolls.parts, slower = Math.max(1, Math.hypot(forward, left))
      moved[0] += FULL_SPEED * forward / slower / 1000
      moved[1] += FULL_SPEED * left / slower / 1000
      moved[2] += FULL_TURN * turn / 1000
    }
    if (rt.now % 20 === 0) rt.deliver(heartbeat(beats++))
    if (rt.now % periodMs) return
    moved[2] += look - lookSent
    lookSent = look
    const sample: Sample = { seq, t_dev_us: 1000 * periodMs * ++seq, dt_us: 1000 * periodMs, d: [...moved], raw: [0, 0, 0], flags: 0, gap: 0 }
    moved.fill(0)
    rt.deliver(sampleBatch([sample]))
    take()
  }
  return {
    /** For so many seconds, or until it is so */
    run(seconds: number, until: () => boolean = () => false): void {
      for (let ms = 0; ms < 1000 * seconds && !until(); ms++) tick()
    },
    walk(on: boolean): void {
      driver = on ? 'walker' : undefined
      rolls = null
      tell()
    },
    /** A person at the window of the stimulus */
    keys: ball.drive,
    ask: (action: object) => rt.deliver(command(`c${seq}`, action)),
    host, drives, events,
    get driver() { return driver },
    get link() { return link! },
    get seconds() { return seq * periodMs / 1000 },
    now: () => rt.now,
    /** Messages that the protocol does not allow */
    wrong: said,
    poses: () => rt.sent.flatMap(({ type, data }) => type === 'pose.batch' ? data.poses as Array<{ x: number, z: number, yaw: number, epoch: number }> : []),
    of: <K extends EventData['kind']>(kind: K) => events.filter((event): event is Extract<EventData, { kind: K }> => event.kind === kind),
  }
}

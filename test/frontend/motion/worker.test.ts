// The motion worker (plan item MOT-12): its link to the rig runtime (src/motion/link.ts) on a mock
// socket and a mock clock, the render port as a MessageChannel, and the message contract
// (src/motion/port.ts). Every message the link sends is validated strictly against the link
// protocol's schemas (protocol/v1; rule E4).
//
// Acceptance of MOT-12: zero samples without a pose record (10^4 samples, each exactly one pose to
// the runtime and one to the render host, in seq order); heartbeat gaps under 100 ms on the mock
// clock, also while one batch keeps the worker busy; freeze and the fault state when the socket is
// lost or the runtime falls silent, with no resume.
import { readFileSync } from 'node:fs'
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import { createFreeMover, createMotionCore } from '../../../src/motion/core.ts'
import type { MotionEvent, Mover, ZoneSensor } from '../../../src/motion/core.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import {
  ARMING_WAIT_MS, RUNNING_WAIT_MS, CLOSE, createMotionLink, engineVersions, experimentId, HELLO_ID, linkEvent,
  linkPose, linkText,
  MAX_POSE_BATCH,
} from '../../../src/motion/link.ts'
import type { MotionLinkOptions } from '../../../src/motion/link.ts'
import { validateManifest } from '../../../src/motion/manifest.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import type {
  PortPose, ToRenderHost, WorkerInit, WorkerStatus,
} from '../../../src/motion/port.ts'
import { createZones } from '../../../src/motion/zones.ts'
import type { EventData, RenderReportData, Sample } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import type { HostMessage } from '../../../src/render/index.ts'
import {
  batches, command, heartbeat, makeSamples, mockRuntime, sampleBatch, SESSION, sessionState, welcome, WORLD,
} from './linkHarness.ts'
import type { MockRuntime, Sent } from './linkHarness.ts'
import { buildWorkerBundle } from './workerBundle.ts'
import type { WorkerBundle } from './workerBundle.ts'
import { startWsServer } from './wsServer.ts'
import type { WsConnection } from './wsServer.ts'

const example = (name: string) => JSON.parse(readFileSync(
  new URL(`../../../protocol/v1/examples/${name}`, import.meta.url), 'utf8'))
const FRAMES: RenderReportData = example('render.report--frames.json').data
const READY: RenderReportData = example('render.report--ready.json').data

/** A zone sensor with stripes 5 units deep along -z: 'stripe' is entered and left as z falls. */
function stripes(): ZoneSensor {
  let inside = false
  return {
    update(_x, _feetY, z) {
      const now = Math.floor(-z / 5) % 2 === 1
      if (now === inside) return []
      inside = now
      return [{ zone: 'stripe', edge: now ? 'enter' : 'exit' }]
    },
  }
}

type CoreFactory = MotionLinkOptions['createCore']
const freeCore: CoreFactory = (epoch, onEvent) => createMotionCore({
  mover: createFreeMover(), zones: stripes(), epoch, onEvent,
})

interface Setup {
  rt: MockRuntime
  link: ReturnType<typeof createMotionLink>
  host: ToRenderHost[]
  statuses: WorkerStatus[]
  logs: string[]
}

function setup(options: { createCore?: CoreFactory, world?: string, experiment?: string,
  postToHost?: (message: ToRenderHost) => void, rt?: MockRuntime } = {}): Setup {
  const rt = options.rt ?? mockRuntime()
  const host: ToRenderHost[] = []
  const statuses: WorkerStatus[] = []
  const logs: string[] = []
  const link = createMotionLink({
    url: 'ws://127.0.0.1:52011', session: SESSION, world: options.world ?? WORLD,
    experiment: options.experiment, client: { impl: 'three-maze-motion-worker', version: '0.3.0' },
    versions: { three: '0.169.0', 'rapier3d-compat': '0.14.0' },
    createCore: options.createCore ?? freeCore,
    postToHost: options.postToHost ?? ((message) => host.push(message)),
    postStatus: (status) => statuses.push(status),
    env: rt.env,
    log: (level, text) => logs.push(`${level}: ${text}`),
  })
  return { rt, link, host, statuses, logs }
}

/** A link past its welcome. */
function running(options: Parameters<typeof setup>[0] = {}, welcomeData = {}): Setup {
  const s = setup(options)
  s.link.start()
  s.rt.open()
  s.rt.deliver(welcome(welcomeData))
  expect(s.link.state).toBe('running')
  return s
}

const ofType = (sent: Sent[], type: string) => sent.filter((m) => m.type === type)
const posesSent = (sent: Sent[]) => ofType(sent, 'pose.batch').flatMap((m) => m.data.poses)
const hostPoses = (host: ToRenderHost[]) =>
  host.filter((m) => m.type === 'pose').map((m) => (m as { pose: PortPose }).pose)

function expectValid(sent: Sent[]): void {
  for (const message of sent) expect(linkErrors(message), JSON.stringify(message)).toEqual([])
}

/** Gaps between consecutive heartbeats the link sent, ms (from their t, µs). */
function heartbeatGaps(sent: Sent[]): number[] {
  const t = ofType(sent, 'heartbeat').map((m) => m.t / 1000)
  return t.slice(1).map((v, i) => v - t[i])
}

async function until(done: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!done()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

describe('handshake (rules C1, C4, C5)', () => {
  it('sends the hello first, with the session and versions, and nothing else before the welcome',
    () => {
      const { rt, link, statuses } = setup()
      link.start()
      expect(statuses.map((s) => s.state)).toEqual(['connecting'])
      expect(rt.sent).toEqual([])
      rt.open()
      rt.advance(500)
      expect(rt.sent).toHaveLength(1)
      const [hello] = rt.sent
      expectValid(rt.sent)
      expect(hello).toMatchObject({
        type: 'hello', id: HELLO_ID,
        data: {
          protocol: 'three-maze/link', version: '1.0', role: 'motion', session: SESSION,
          client: { impl: 'three-maze-motion-worker', version: '0.3.0' },
          versions: { three: '0.169.0', 'rapier3d-compat': '0.14.0' },
        },
      })
      expect(hello.t).toBe(1000 * 1000) // integer µs on the link's clock (rule E1)
    })

  it('starts the core in the welcome\'s epoch and reports the world and device', () => {
    const { rt, statuses, link } = running({}, { epoch: 3 })
    expect(link.core?.epoch).toBe(3)
    expect(statuses.at(-1)).toMatchObject({
      state: 'running', world: WORLD, device: { profile: 'v1', period_us: 4000 },
    })
    rt.deliver(sampleBatch(makeSamples(2)))
    rt.advance(20)
    expect(posesSent(rt.sent).map((p) => p.epoch)).toEqual([3, 3])
    expectValid(rt.sent)
  })

  it('fails with 4000 on a welcome for another session or world', () => {
    for (const data of [{ session: 'ses-other' }, { world: 'other_world' }]) {
      const { rt, link, statuses } = setup()
      link.start()
      rt.open()
      rt.deliver(welcome(data))
      expect(link.state).toBe('fault')
      expect(rt.closes).toEqual([expect.objectContaining({ code: CLOSE.protocolError })])
      expect(statuses.at(-1)?.reason).toMatch(/session ses-other|world other_world/)
    }
  })

  // The same names and ids as in test/backend/runtime/test_link.py: the two sides must agree
  it.each([
    ['three-rooms', 'three-rooms'], ['3-rooms', 'x_3-rooms'], ['3 rooms', 'x_3_rooms'], ['maze (2)', 'x_maze__2_'],
    ['K\u00e4fig', 'x_K_fig'], ['\u{1F42D}', 'x__'], ['a.py', 'x_a_py'], ['m'.repeat(64), 'm'.repeat(64)],
    ['m'.repeat(65), `x_${'m'.repeat(62)}`],
  ])('compares an experiment of any name with the session\'s: %s', (name, id) => {
    expect(experimentId(name)).toBe(id)
    const { rt, link } = running({ experiment: name })
    rt.deliver(sessionState('armed', { experiment: id }))
    expect(link.state).toBe('running')
    rt.deliver(sessionState('armed', { experiment: experimentId('4 rooms') }))
    expect(link.state).toBe('fault')
  })

  it('fails with 4000 if the session is of another experiment than the scene has opened', () => {
    const { rt, link, statuses } = running({ experiment: 'linear-track' })
    rt.deliver(sessionState('armed', { experiment: 'linear-track' }))
    expect(link.state).toBe('running')
    rt.deliver(sessionState('armed', { experiment: 'y-maze' }))
    const reason = 'the session runs the experiment y-maze, but this scene opened linear-track'
    expect(statuses.at(-1)).toEqual({ type: 'status', state: 'fault', reason, code: CLOSE.protocolError })
    expect(rt.closes).toEqual([{ code: CLOSE.protocolError, reason }])
    // A runtime may not know of which it is, and a scene may have opened a v0 maze, which is none
    const others: Array<[opened: string | undefined, experiment?: string]> = [['linear-track'], [undefined, 'hallway04']]
    for (const [opened, experiment] of others) {
      const other = running({ experiment: opened })
      other.rt.deliver(sessionState('armed', { experiment }))
      expect(other.link.state).toBe('running')
    }
  })

  it('reports the runtime\'s reason when it refuses the hello', () => {
    const { rt, link, statuses, host } = setup()
    link.start()
    rt.open()
    rt.deliver({
      type: 'error', t: 5, re: HELLO_ID,
      data: { code: 'session_mismatch', message: 'the session here is ses-a, not ses-b' },
    })
    rt.close(4005, 'session_mismatch')
    expect(link.state).toBe('fault')
    expect(statuses.at(-1)).toMatchObject({ state: 'fault', code: 4005 })
    expect(statuses.at(-1)?.reason).toMatch(/session_mismatch: the session here is ses-a/)
    expect(host).toEqual([{ type: 'render_state', change: { epoch: 0, freeze: true } }])
    rt.advance(1000)
    expect(rt.sent.map((m) => m.type)).toEqual(['hello'])
  })

  it('reports a connection that never opens', () => {
    const { rt, link, statuses } = setup()
    link.start()
    rt.close(1006)
    expect(link.state).toBe('fault')
    expect(statuses.at(-1)?.reason).toMatch(/could not connect to the rig runtime at ws:/)
    expect(rt.connects).toBe(1)
  })
})

describe('samples and poses (rules S1, S3, P1, P2)', () => {
  it('10^4 samples give exactly one pose record each, in seq order, to the runtime and over a '
    + 'MessageChannel to the render host', async () => {
    const { port1, port2 } = new MessageChannel()
    const received: ToRenderHost[] = []
    port1.onmessage = (event: MessageEvent<ToRenderHost>) => { received.push(event.data) }
    const { rt, link } = running({ postToHost: (message) => port2.postMessage(message) })
    const gaps = { 100: 1, 2500: 3, 7000: 12, 9999: 2 }
    const samples = makeSamples(10_000, 5, 0, gaps)
    // the runtime's heartbeats every 20 ms of the mock clock, between the batches
    let n = 0
    let nextBeat = rt.now + 20
    const pass = (ms: number) => {
      const end = rt.now + ms
      while (nextBeat <= end) {
        rt.advance(nextBeat - rt.now)
        rt.deliver(heartbeat(n++))
        nextBeat += 20
      }
      rt.advance(end - rt.now)
    }
    for (const batch of batches(samples, 64)) {
      rt.deliver(sampleBatch(batch))
      pass(4 * batch.length) // a batch is the backlog of its samples' time
    }
    pass(20)
    expect(link.state).toBe('running')
    await until(() => received.length >= samples.length)
    await new Promise((resolve) => setTimeout(resolve, 20))
    port1.close()

    const seqs = samples.map((s) => s.seq)
    expect(posesSent(rt.sent).map((p) => p.seq)).toEqual(seqs)
    expect(received.map((m) => m.type).every((type) => type === 'pose')).toBe(true)
    expect(hostPoses(received).map((p) => p.seq)).toEqual(seqs)
    // the same pose to both: the render host's is the record without contact and airborne
    const toRuntime = posesSent(rt.sent)
    hostPoses(received).forEach((p, i) => {
      const { feet_y: feetY, contact: _c, airborne: _a, ...rest } = toRuntime[i]
      expect(p).toEqual({ ...rest, feetY })
    })
    expect(link.stats).toMatchObject({ samples: 10_000, posesUnsent: 0, regressions: 0 })
    expect(ofType(rt.sent, 'pose.batch').every((m) => m.data.poses.length <= MAX_POSE_BATCH))
      .toBe(true)
    expectValid(rt.sent)

    // S3: one seq_gap per sample with gap > 0, stamped with it, lost = its gap
    const seqGaps = ofType(rt.sent, 'event').filter((m) => m.data.kind === 'seq_gap')
    expect(seqGaps.map((m) => [m.data.seq, m.data.lost])).toEqual(
      samples.filter((s) => s.gap > 0).map((s) => [s.seq, s.gap]))
    // P2: every event follows the pose of its own sample, and that pose is the last one sent
    let lastPose: number | null = null
    let events = 0
    for (const m of rt.sent) {
      if (m.type === 'pose.batch') lastPose = m.data.poses.at(-1).seq
      if (m.type === 'event') {
        events++
        expect(lastPose).toBe(m.data.seq)
        expect(m.data.world).toBe(WORLD)
      }
    }
    expect(events).toBeGreaterThan(100) // the stripes' zone events
    // B1 on the mock clock: gaps under 100 ms (here at most the 20 ms period)
    expect(Math.max(...heartbeatGaps(rt.sent))).toBeLessThanOrEqual(20)
    expect(ofType(rt.sent, 'heartbeat').map((m) => m.data.n))
      .toEqual(ofType(rt.sent, 'heartbeat').map((_m, i) => i))
    expect(link.state).toBe('running')
  })

  it('sends poses about every 20 ms, before the heartbeat, when no event comes', () => {
    const { rt } = running({ createCore: (epoch, onEvent) => createMotionCore({
      mover: createFreeMover(), epoch, onEvent,
    }) })
    rt.sent.length = 0
    rt.deliver(sampleBatch(makeSamples(5)))
    expect(ofType(rt.sent, 'pose.batch')).toEqual([])
    rt.advance(20)
    expect(rt.sent.map((m) => m.type)).toEqual(['pose.batch', 'heartbeat'])
    expect(rt.sent[1].data).toEqual({ n: 1, epoch: 0, last_seq: 4 })
  })

  it('takes seq_gap from the sample\'s gap, for host-numbered samples too, and never twice', () => {
    for (const seqSource of ['device', 'host'] as const) {
      const { rt } = running()
      let samples = makeSamples(10, 1, 0, { 3: 2 })
      // legacy-v0.3: the runtime numbers the samples as they arrive; a gap is inferred from time
      if (seqSource === 'host') samples = samples.map((s, i) => ({ ...s, seq: i }))
      rt.deliver(sampleBatch(samples, seqSource))
      const gapEvents = ofType(rt.sent, 'event').filter((m) => m.data.kind === 'seq_gap')
      expect(gapEvents.map((m) => m.data)).toEqual([{
        kind: 'seq_gap', seq: samples[3].seq, epoch: 0, t_dev_us: samples[3].t_dev_us,
        world: WORLD, lost: 2,
      }])
      expectValid(rt.sent)
    }
  })

  it('reports a first sample whose seq is above 0 as a gap of its seq', () => {
    const { rt } = running()
    rt.deliver(sampleBatch(makeSamples(3, 1, 7).map((s, i) => ({ ...s, gap: i ? 0 : 7 }))))
    const gapEvents = ofType(rt.sent, 'event').filter((m) => m.data.kind === 'seq_gap')
    expect(gapEvents.map((m) => [m.data.seq, m.data.lost])).toEqual([[7, 7]])
  })

  it('gives no pose for a sample that is not after the last one, and reports it', () => {
    const { rt, link } = running()
    const samples = makeSamples(6)
    rt.deliver(sampleBatch([...samples.slice(0, 4), samples[2], samples[4], samples[5]]))
    rt.advance(20)
    expect(posesSent(rt.sent).map((p) => p.seq)).toEqual([0, 1, 2, 3, 4, 5])
    expect(link.stats.regressions).toBe(1)
    expect(ofType(rt.sent, 'error').map((m) => m.data)).toEqual([{
      code: 'bad_message', message: 'sample 2 is not after sample 3: it was not applied',
    }])
    expect(link.state).toBe('running')
    expectValid(rt.sent)
  })

  it('fails with 4000 on a malformed sample, after sending the poses before it', () => {
    const { rt, link, host } = running()
    const samples: Sample[] = makeSamples(4)
    samples[2] = { ...samples[2], d: [1, 2] as unknown as Sample['d'] }
    rt.deliver(sampleBatch(samples))
    expect(link.state).toBe('fault')
    expect(posesSent(rt.sent).map((p) => p.seq)).toEqual([0, 1])
    expect(rt.closes).toEqual([expect.objectContaining({ code: CLOSE.protocolError })])
    expect(host.at(-1)).toEqual({ type: 'render_state',
      change: { seq: 1, epoch: 0, t_dev_us: samples[1].t_dev_us, freeze: true } })
    expect(hostPoses(host).map((p) => p.seq)).toEqual([0, 1])
  })

  it('stamps the freeze with the last sample whose pose the host got when a sample fails half way',
    () => {
      // A mover that throws in the middle of sample 3: the core has taken its seq, but there is no
      // pose, and a freeze stamped with seq 3 would wait for a frame of a pose that never comes
      const free = createFreeMover()
      let sample = 0
      const mover: Mover = {
        get x() { return free.x },
        get feetY() { return free.feetY },
        get z() { return free.z },
        airborne: false,
        contact: false,
        subStep: (dx, dz, n, emit) => free.subStep(dx, dz, n, emit),
        endSample() {
          if (sample++ === 3) throw new Error('the query world failed')
        },
        place: (x, z, feetY) => free.place(x, z, feetY),
      }
      const { rt, link, host } = running({
        createCore: (epoch, onEvent) => createMotionCore({ mover, epoch, onEvent }),
      })
      const samples = makeSamples(6)
      rt.deliver(sampleBatch(samples))
      expect(link.state).toBe('fault')
      expect(link.core?.lastSeq).toBe(3)
      expect(hostPoses(host).map((p) => p.seq)).toEqual([0, 1, 2])
      expect(posesSent(rt.sent).map((p) => p.seq)).toEqual([0, 1, 2])
      expect(host.at(-1)).toEqual({ type: 'render_state',
        change: { seq: 2, epoch: 0, t_dev_us: samples[2].t_dev_us, freeze: true } })
      expectValid(rt.sent)
    })

  it('sends the mover\'s events with their sample\'s stamp, after its pose', () => {
    // A mover that falls at sample 2, lands at 4, and has a recovery at 5 and an undo at 6
    const free = createFreeMover()
    let sample = 0
    let airborne = false
    const mover: Mover = {
      get x() { return free.x },
      get feetY() { return free.feetY },
      get z() { return free.z },
      get airborne() { return airborne },
      contact: false,
      subStep: (dx, dz, n, emit) => free.subStep(dx, dz, n, emit),
      endSample(_dt, emit) {
        const k = sample++
        if (k === 2) {
          airborne = true
          emit({ type: 'fall_start' })
        }
        if (k === 4) {
          airborne = false
          emit({ type: 'land' })
        }
        if (k === 5) emit({ type: 'guard_recovery', ok: true, x: 0, feetY: 0, z: 0 })
        if (k === 6) {
          emit({ type: 'guard_recovery', ok: false, x: 0, feetY: 0, z: 0 })
          emit({ type: 'guard_undo', kind: 'sub', x: 0, feetY: 0, z: 0 })
        }
      },
      place: (x, z, feetY) => free.place(x, z, feetY),
    }
    const { rt } = running({ createCore: (epoch, onEvent) => createMotionCore({ mover, epoch, onEvent }) })
    rt.deliver(sampleBatch(makeSamples(8)))
    rt.advance(20)
    const events = ofType(rt.sent, 'event').map((m) => [m.data.kind, m.data.seq, m.data.result])
    expect(events).toEqual([
      ['fall', 2, undefined], ['land', 4, undefined], ['guard', 5, 'recovered'],
      ['guard', 6, 'undone'],
    ])
    expect(posesSent(rt.sent).map((p) => p.airborne)).toEqual(
      [false, false, true, true, false, false, false, false])
    expectValid(rt.sent)
  })

  it('sends a teleport\'s events before the next sample, with the new epoch', () => {
    const { rt, link } = running()
    rt.deliver(sampleBatch(makeSamples(3)))
    link.core!.teleport({ x: 0, z: -7.5, cause: 'trial_end' })
    rt.deliver(sampleBatch(makeSamples(5).slice(3)))
    rt.advance(20)
    const order = rt.sent.filter((m) => m.type === 'pose.batch' || m.type === 'event')
      .map((m) => (m.type === 'event'
        ? `${m.data.kind} ${m.data.seq} epoch ${m.data.epoch}${m.data.cause ? ` ${m.data.cause}` : ''}`
        : `poses ${m.data.poses.map((p: { seq: number }) => p.seq).join(',')}`))
    expect(order).toEqual([
      'poses 0,1,2', 'teleport_applied 2 epoch 1', 'zone 2 epoch 1 teleport', 'poses 3,4',
    ])
    expect(posesSent(rt.sent).map((p) => p.epoch)).toEqual([0, 0, 0, 1, 1])
    expectValid(rt.sent)
  })

  it('sends a teleport\'s events with the next heartbeat when no sample follows, after the poses',
    () => {
      const { rt, link } = running()
      rt.deliver(sampleBatch(makeSamples(3)))
      link.core!.teleport({ x: 0, z: -7.5, cause: 'trial_end' })
      expect(ofType(rt.sent, 'event')).toEqual([])
      rt.advance(20)
      const after = rt.sent.slice(rt.sent.findIndex((m) => m.type === 'pose.batch'))
      expect(after.map((m) => (m.type === 'event' ? `${m.type} ${m.data.kind}` : m.type))).toEqual([
        'pose.batch', 'event teleport_applied', 'event zone', 'heartbeat',
      ])
      expect(after[3].data).toMatchObject({ epoch: 1, last_seq: 2 })
      // and at stop(), if the scene closes before the next heartbeat
      link.core!.teleport({ x: 0, z: 0 })
      link.stop()
      expect(ofType(rt.sent, 'event').map((m) => [m.data.kind, m.data.epoch])).toEqual([
        ['teleport_applied', 1], ['zone', 1], ['teleport_applied', 2], ['zone', 2],
      ])
      expectValid(rt.sent)
    })
})

describe('heartbeat and liveness (rules B1, B2)', () => {
  /** A running link whose samples each take `ms` of the mock clock. */
  function slow(ms: number) {
    const rt = mockRuntime()
    return running({ rt, createCore: (epoch, onEvent) => {
      const free = createFreeMover()
      const mover: Mover = {
        get x() { return free.x },
        get feetY() { return free.feetY },
        get z() { return free.z },
        airborne: false,
        contact: false,
        subStep: (dx, dz, n, emit) => free.subStep(dx, dz, n, emit),
        endSample: () => rt.spend(ms),
        place: (x, z, feetY) => free.place(x, z, feetY),
      }
      return createMotionCore({ mover, epoch, onEvent })
    } })
  }

  it('keeps every heartbeat gap under 100 ms on the mock clock, also while one batch keeps the '
    + 'worker busy for seconds', () => {
    const s = slow(0.5) // a batch of 1,000 samples takes 500 ms inside one message
    const samples = makeSamples(10_000, 3)
    let n = 0
    for (const batch of batches(samples, 1000, 9)) {
      s.rt.deliver(sampleBatch(batch))
      // the runtime's heartbeats waited behind the batch; the first timer tick comes before them
      s.rt.advance(1)
      s.rt.deliver(heartbeat(n++))
      s.rt.advance(19)
      s.rt.deliver(heartbeat(n++))
    }
    s.rt.advance(40)
    expect(s.link.state).toBe('running') // no false alarm from the time the worker was busy
    const gaps = heartbeatGaps(s.rt.sent)
    expect(Math.max(...gaps)).toBeLessThan(100)
    expect(Math.max(...gaps)).toBeLessThanOrEqual(20.5)
    expect(s.link.stats.maxHeartbeatGapMs).toBe(Math.max(...gaps))
    expect(posesSent(s.rt.sent).map((p) => p.seq)).toEqual(samples.map((x) => x.seq))
  })

  it('freezes and fails with 4008 when the runtime sends no heartbeat for more than 2 s, '
    + 'and never resumes', () => {
    const { rt, link, host, statuses } = running()
    rt.deliver(sampleBatch(makeSamples(5)))
    for (let n = 0; n < 5; n++) {
      rt.advance(20)
      rt.deliver(heartbeat(n))
    }
    const lastHeard = rt.now
    rt.advance(RUNNING_WAIT_MS)
    expect(link.state).toBe('running') // exactly 2 s is not yet longer than 2 s
    rt.advance(20)
    expect(link.state).toBe('fault')
    expect(rt.now - lastHeard).toBeLessThanOrEqual(RUNNING_WAIT_MS + 20)
    expect(rt.closes).toEqual([expect.objectContaining({ code: CLOSE.heartbeatTimeout })])
    expect(statuses.at(-1)).toMatchObject({ state: 'fault', code: 4008 })
    expect(statuses.at(-1)?.reason).toMatch(/no heartbeat from the rig runtime for 20[0-2]0 ms/)
    expect(host.at(-1)).toEqual({ type: 'render_state',
      change: { seq: 4, epoch: 0, t_dev_us: 1_020_000, freeze: true } })
    const sentAtFault = rt.sent.length
    rt.advance(1000)
    rt.deliver(heartbeat(9))
    rt.deliver(sampleBatch(makeSamples(8).slice(5)))
    expect(rt.sent.length).toBe(sentAtFault)
    expect(hostPoses(host)).toHaveLength(5)
    expect(rt.liveTimers).toBe(0)
    expect(rt.connects).toBe(1)
    expectValid(rt.sent)
  })

  it('finds that no heartbeat comes also while samples do, counting from the first of them', () => {
    const { rt, link } = running()
    const start = rt.now
    for (const sample of makeSamples(1000)) {
      if (link.state !== 'running') break
      rt.deliver(sampleBatch([sample]))
      rt.advance(4)
    }
    expect(rt.closes).toEqual([expect.objectContaining({ code: CLOSE.heartbeatTimeout })])
    expect(rt.now - start).toBe(RUNNING_WAIT_MS + 20) // the first timer after more than 2 s
  })

  // Arming the session can hold up the event loop of the runtime, on a computer that loads the scene as well
  it('bears a longer silence as long as the session is only being armed', () => {
    /** The state of the link after so many ms without a heartbeat, from the last of these messages on. */
    const silentFor = (ms: number, ...messages: object[]) => {
      const { rt, link } = running()
      for (const message of messages) rt.deliver(message)
      rt.advance(ms)
      return link.state
    }
    const armed = sessionState('armed')
    expect([silentFor(200), silentFor(200, armed), silentFor(ARMING_WAIT_MS, armed)])
      .toEqual(['running', 'running', 'running'])
    expect(silentFor(ARMING_WAIT_MS + 20, armed)).toBe('fault')
    // The first samples come a moment before the state
    for (const begun of [sampleBatch(makeSamples(1)), sessionState('running')]) {
      expect([silentFor(RUNNING_WAIT_MS, armed, begun), silentFor(RUNNING_WAIT_MS + 20, armed, begun)])
        .toEqual(['running', 'fault'])
    }
  })

  it('does not hold a silence from before the session against a runtime that has begun it', () => {
    const { rt, link } = running()
    rt.advance(4000)
    rt.deliver(sampleBatch(makeSamples(1))) // the timer comes before the heartbeat that is behind it
    rt.advance(20)
    expect(link.state).toBe('running')
    rt.deliver(heartbeat(0))
    rt.advance(RUNNING_WAIT_MS + 20)
    expect(rt.closes).toEqual([expect.objectContaining({ code: CLOSE.heartbeatTimeout })])
  })

  // The runtime's process, or Chromium's that has the socket, may get no processor for a moment. The picture
  // stands still meanwhile, and the samples come afterwards
  it.each([110, 400, 1900])('goes on after a silence of the runtime of %i ms, with every sample', (ms) => {
    const { rt, link, beat, pass } = beating()
    rt.deliver(sampleBatch(makeSamples(5)))
    rt.advance(ms)
    rt.deliver(sampleBatch(makeSamples(500).slice(5))) // what has piled up comes at once
    beat()
    pass(400)
    expect(link.state).toBe('running')
    expect(posesSent(rt.sent)).toHaveLength(500)
  })

  /** The link in a session that runs, 15 ms after the last of the heartbeats the runtime sends every 20 ms. */
  function beating() {
    const s = running()
    s.rt.deliver(sessionState('running'))
    let n = 0
    const beat = () => s.rt.deliver(heartbeat(n++))
    const pass = (ms: number) => {
      for (let t = 0; t < ms; t += 20) {
        s.rt.advance(20)
        beat()
      }
    }
    pass(100)
    s.rt.advance(15)
    return { ...s, beat, pass }
  }

  // The worker's thread stands still at times: a garbage collection, or another program has its
  // core. The runtime goes on, and its heartbeats wait in the socket's queue
  it.each([60, 90, 150, 2000])('does not take a pause of its own thread, here of %i ms, for '
    + 'silence of the runtime', (ms) => {
    const { rt, link, beat, pass } = beating()
    rt.spend(ms)
    rt.advance(1) // the overdue timer comes before the messages that waited
    expect(link.state).toBe('running')
    rt.deliver(sampleBatch(makeSamples(5)))
    beat()
    pass(400)
    expect(link.state).toBe('running')
    expect(posesSent(rt.sent)).toHaveLength(5)
  })

  it.each(['no heartbeat waited', 'a waiting heartbeat came before the overdue timer',
    'a waiting heartbeat came after the overdue timer'])('finds a runtime that falls silent '
    + 'during such a pause within 2 s of its end: %s', (order) => {
    const { rt, link, beat } = beating()
    rt.spend(2000)
    if (order.includes('before')) beat()
    rt.advance(1)
    if (order.includes('after')) beat()
    const end = rt.now
    while (link.state === 'running' && rt.now - end < 5000) rt.advance(20)
    expect(rt.now - end).toBeLessThanOrEqual(RUNNING_WAIT_MS + 20)
    expect(rt.closes).toEqual([expect.objectContaining({ code: CLOSE.heartbeatTimeout })])
  })

  // Samples that waited for the motion client go out in batches of 1,000 with several of them between
  // two heartbeats, and the timers run between the messages
  it.each([15, 50, 200])('does not take work on a row of messages, here of %i ms each, for silence '
    + 'of the runtime, and finds a silent one within 2 s of its end', (ms) => {
    const { rt, link } = slow(ms)
    for (const sample of makeSamples(12)) {
      rt.deliver(sampleBatch([sample]))
      rt.advance(1)
    }
    expect(link.state).toBe('running')
    const end = rt.now
    while (link.state === 'running' && rt.now - end < 5000) rt.advance(20)
    expect(rt.now - end).toBeLessThanOrEqual(RUNNING_WAIT_MS + 20)
    expect(rt.closes).toEqual([expect.objectContaining({ code: CLOSE.heartbeatTimeout })])
  })

  it('finds a silent runtime also when every timer comes late', () => {
    const { rt, link } = beating()
    let timers = 0
    for (; link.state === 'running' && timers < 500; timers++) {
      rt.spend(80)
      rt.advance(1)
    }
    expect(timers).toBeLessThanOrEqual(RUNNING_WAIT_MS / 20 + 1) // each counts as one period
    expect(rt.closes).toEqual([expect.objectContaining({ code: CLOSE.heartbeatTimeout })])
  })

  it('freezes and reports a fault when the socket is lost, without reconnecting', () => {
    const { rt, link, host, statuses } = running()
    rt.deliver(sampleBatch(makeSamples(10)))
    rt.advance(20)
    rt.close(1006)
    expect(link.state).toBe('fault')
    expect(statuses.at(-1)).toMatchObject({ state: 'fault', code: 1006 })
    expect(statuses.at(-1)?.reason).toBe('the link to the rig runtime closed (code 1006)')
    expect(host.at(-1)).toEqual({ type: 'render_state',
      change: { seq: 9, epoch: 0, t_dev_us: 1_040_000, freeze: true } })
    const sent = rt.sent.length
    rt.advance(2000)
    expect(rt.sent.length).toBe(sent)
    expect(rt.connects).toBe(1)
    expect(rt.closes).toEqual([]) // the socket was already closed
  })
})

describe('the end of a session', () => {
  it('sends every pose at the final state; the close with 4004 ends the link without a fault', () => {
    const { rt, link, host, statuses } = running()
    rt.deliver(sampleBatch(makeSamples(7)))
    expect(posesSent(rt.sent)).toEqual([])
    rt.deliver(sessionState('complete'))
    expect(posesSent(rt.sent).map((p) => p.seq)).toEqual([0, 1, 2, 3, 4, 5, 6])
    rt.close(4004, 'the session ended')
    expect(link.state).toBe('ended')
    expect(statuses.at(-1)).toMatchObject({ state: 'ended', code: 4004,
      reason: 'the session ended (complete)' })
    expect(host.at(-1)).toEqual({ type: 'render_state',
      change: { seq: 6, epoch: 0, t_dev_us: 1_028_000, freeze: true } })
    expect(link.stats.posesUnsent).toBe(0)
    expect(rt.liveTimers).toBe(0)
  })

  it('stop() sends the poses not yet sent and closes with 1000', () => {
    const { rt, link, statuses } = running()
    rt.deliver(sampleBatch(makeSamples(3)))
    link.stop()
    expect(posesSent(rt.sent).map((p) => p.seq)).toEqual([0, 1, 2])
    expect(rt.closes).toEqual([{ code: 1000, reason: 'the scene closed' }])
    expect(statuses.at(-1)).toMatchObject({ state: 'stopped' })
    rt.close(1000)
    expect(link.state).toBe('stopped')
  })
})

describe('render reports and other messages (section 11, rules E5, Q2)', () => {
  it('forwards the render host\'s reports unchanged and in order, holding early ones until the '
    + 'welcome', () => {
    const { rt, link } = setup()
    link.start()
    rt.open()
    link.fromRenderHost({ type: 'render_report', report: READY })
    link.fromRenderHost({ type: 'render_report', report: FRAMES })
    expect(rt.sent.map((m) => m.type)).toEqual(['hello'])
    rt.deliver(welcome())
    link.fromRenderHost({ type: 'render_report', report: FRAMES })
    const reports = ofType(rt.sent, 'render.report')
    expect(reports.map((m) => m.data)).toEqual([READY, FRAMES, FRAMES])
    expect(link.stats.reportsForwarded).toBe(3)
    expectValid(rt.sent)
    link.fromRenderHost({ type: 'pose', pose: {} })
    expect(link.stats.ignored).toBe(1)
    rt.close(1006)
    link.fromRenderHost({ type: 'render_report', report: FRAMES })
    expect(link.stats.reportsDropped).toBe(1)
  })

  it('ignores unknown types, answers an unknown request and bad JSON, and goes on', () => {
    const { rt, link, logs } = running()
    rt.deliver({ type: 'time.sync', t: 1, data: {} })
    rt.deliver({ type: 'world.load', t: 1, id: 'c7', data: { world: 'field' } })
    rt.deliver('{"type": "heartbeat", ')
    rt.deliver(sampleBatch(makeSamples(2)))
    expect(ofType(rt.sent, 'error').map((m) => m.data.code)).toEqual(['unknown_type', 'bad_json'])
    expect(ofType(rt.sent, 'error')[0].re).toBe('c7')
    expect(link.stats.ignored).toBe(2)
    expect(logs.filter((l) => l.includes('ignoring messages of type'))).toHaveLength(2)
    rt.advance(20)
    expect(posesSent(rt.sent).map((p) => p.seq)).toEqual([0, 1])
    expect(link.state).toBe('running')
    expectValid(rt.sent)
  })

  it('refuses an operator\'s command where no task runs, which would do it', async () => {
    const { rt, host } = running()
    rt.deliver(sampleBatch(makeSamples(2)))
    rt.deliver(command('c1', { freeze: true }))
    await null
    expect(ofType(rt.sent, 'error')).toMatchObject([{ re: 'c1', data: {
      code: 'refused', message: 'This session has no task, and only a task can do this.',
    } }])
    expect(host.every(({ type }) => type === 'pose')).toBe(true)
    expectValid(rt.sent)
  })

  it('posts stamped render-state changes for the worker\'s own actions', () => {
    const { rt, link, host } = running()
    link.setRenderState({ display: 'blank' })
    rt.deliver(sampleBatch(makeSamples(4)))
    link.setRenderState({ display: 'on', cues: { wallCue: false } })
    expect(host.filter((m) => m.type === 'render_state')).toEqual([
      { type: 'render_state', change: { epoch: 0, display: 'blank' } },
      { type: 'render_state', change: {
        seq: 3, epoch: 0, t_dev_us: 1_016_000, display: 'on', cues: { wallCue: false },
      } },
    ])
  })
})

describe('message contract (src/motion/port.ts)', () => {
  it('converts every motion-core event the protocol carries, and only those', () => {
    const stamp = { seq: 4, epoch: 1, t_dev_us: 20_000 }
    const cases: Array<[MotionEvent, unknown]> = [
      [{ type: 'zone', ...stamp, zone: 'reward', edge: 'enter', cause: 'move' },
        { kind: 'zone', ...stamp, world: WORLD, zone: 'reward', edge: 'enter', cause: 'move' }],
      [{ type: 'teleport', ...stamp, after_seq: 4, cmd_id: null, cause: null, x: 1, feetY: 0, z: 2,
        yaw: 0.5 },
      { kind: 'teleport_applied', ...stamp, world: WORLD, x: 1, feet_y: 0, z: 2, yaw: 0.5 }],
      [{ type: 'fall_start', ...stamp }, { kind: 'fall', ...stamp, world: WORLD }],
      [{ type: 'land', ...stamp }, { kind: 'land', ...stamp, world: WORLD }],
      [{ type: 'guard_recovery', ...stamp, ok: true, x: 0, feetY: 0, z: 0 },
        { kind: 'guard', ...stamp, world: WORLD, result: 'recovered' }],
      [{ type: 'guard_recovery', ...stamp, ok: false, x: 0, feetY: 0, z: 0 }, null],
      [{ type: 'guard_undo', ...stamp, kind: 'air', x: 0, feetY: 0, z: 0 },
        { kind: 'guard', ...stamp, world: WORLD, result: 'undone' }],
      [{ type: 'seq_gap', ...stamp, prev_seq: 1, lost: 2, seq_source: 'device' }, null],
      [{ type: 'seq_regression', ...stamp, last_seq: 5 }, null],
      [{ type: 'params', ...stamp, cmd_id: 1, apply_seq: 4, gain: { fwd: 1, left: 1, yaw: 1 },
        freeze: { fwd: true, left: true, yaw: true } }, null],
      [{ type: 'zone', seq: null, epoch: 1, t_dev_us: null, zone: 'reward', edge: 'enter',
        cause: 'teleport' }, 'unstamped'],
    ]
    for (const [event, expected] of cases) {
      const data = linkEvent(event, WORLD)
      expect(data).toEqual(expected)
      if (data && data !== 'unstamped') {
        expect(linkErrors({ type: 'event', t: 1, data })).toEqual([])
      }
    }
  })

  it('keeps texts and close reasons within the protocol\'s rules', () => {
    expect(linkText('failed at C:\\data/x.py, line 3\n')).toBe('failed at C: data x py, line 3')
    expect(linkText('')).toBe('-')
    expect(linkText('a'.repeat(900))).toHaveLength(500)
    expect(engineVersions('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, '
      + 'like Gecko) three-maze/0.3.0 Chrome/152.0.7444.59 Electron/44.7.0 Safari/537.36'))
      .toEqual({ electron: '44.7.0', chromium: '152.0.7444.59' })
    expect(engineVersions('Node.js/22')).toEqual({})
  })

  it('posts on the render port what the render host takes as its own messages', () => {
    // Types only: a port message is a HostMessage (src/render/RenderHost.ts), so the host's end
    // can pass it straight to host.handleMessage()
    const message: ToRenderHost = {
      type: 'pose', pose: { seq: 1, epoch: 0, t_dev_us: 4000, x: 0, feetY: 0, z: -1, yaw: 0 },
    }
    const forHost: HostMessage = message
    expect(forHost.type).toBe('pose')
    const change: ToRenderHost = {
      type: 'render_state',
      change: { seq: 1, epoch: 0, t_dev_us: 4000, display: 'blank', freeze: true, cues: { a: false } },
    }
    const changeForHost: HostMessage = change
    expect(changeForHost.type).toBe('render_state')
  })
})

// --- the Vite bundle of src/motion/worker.ts ----------------------------------------------------

const FIXTURE = validateManifest(JSON.parse(readFileSync(
  new URL('./fixtures/colliders.manifest.json', import.meta.url), 'utf8')))
const START = { x: 0, feetY: 0, z: 0, yaw: 0 }

/** The same samples through the same modules in Node: the poses and events the worker must send. */
async function reference(samples: Sample[]) {
  await RAPIER.init()
  const world = instantiate(RAPIER, FIXTURE)
  const mover = createHoverMover(RAPIER, world.world, {
    x: START.x, z: START.z, feetY: START.feetY, eyeHeight: 3.7,
    gravity: FIXTURE.motion?.gravity, fall: FIXTURE.motion?.fall,
  })
  const events: EventData[] = []
  const core = createMotionCore({
    mover, zones: createZones(RAPIER, world), yaw: START.yaw, epoch: 0,
    onEvent: (event) => {
      const data = linkEvent(event, WORLD)
      if (data && data !== 'unstamped') events.push(data)
    },
  })
  const poses = samples.map((s) => {
    if (s.gap > 0) {
      events.push({ kind: 'seq_gap', seq: s.seq, epoch: 0, t_dev_us: s.t_dev_us, world: WORLD,
        lost: s.gap })
    }
    return linkPose(core.apply({ ...s, seq_source: 'device' })!)
  })
  world.world.free()
  return { poses, events }
}

describe('the motion worker bundle (src/motion/worker.ts) on a WebSocket', () => {
  let bundle: WorkerBundle
  beforeAll(async () => {
    bundle = await buildWorkerBundle(new URL('../../../src/motion/worker.ts', import.meta.url))
  }, 120_000)
  afterAll(() => bundle?.remove())

  it('is one module with Rapier inlined and no import', () => {
    const code = bundle.code()
    expect(code).not.toMatch(/^\s*import[\s{*"'`]/m) // no static import
    expect(code).not.toMatch(/\bimport\s*\(/) // no dynamic import
    expect(code).toContain('three-maze-motion-worker')
  })

  it('builds the world, sends a pose for every sample and the same poses and events as Node, '
    + 'forwards the render host\'s report and ends with the session', async () => {
    const samples = makeSamples(2000, 11, 0, { 400: 2, 1500: 5 })
    const received: Array<{ message: Sent, at: number }> = []
    const closes: number[] = []
    let streaming: ReturnType<typeof setInterval> | undefined
    let beating: ReturnType<typeof setInterval> | undefined
    // The runtime: welcome and state, heartbeats every 20 ms, 25 samples every 10 ms (ten times
    // the 250 Hz device), then the final state and the 4004 close
    const server = await startWsServer((conn: WsConnection) => {
      const send = (message: unknown) => conn.send(JSON.stringify(message))
      conn.onmessage = (text, at) => {
        const message = JSON.parse(text) as Sent
        received.push({ message, at })
        if (message.type !== 'hello') return
        send(welcome())
        send(sessionState('running'))
        let n = 0
        beating = setInterval(() => send(heartbeat(n++)), 20)
        const chunks = batches(samples, 25, 4)
        streaming = setInterval(() => {
          const batch = chunks.shift()
          if (batch) {
            send(sampleBatch(batch))
            return
          }
          clearInterval(streaming)
          setTimeout(() => {
            send(sessionState('complete'))
            clearInterval(beating)
            conn.close(4004, 'the session ended')
          }, 50)
        }, 10)
      }
      conn.onclose = (code) => closes.push(code)
    })
    const worker = bundle.start()
    const statuses: WorkerStatus[] = []
    worker.on('message', (status: WorkerStatus) => statuses.push(status))
    const errors: unknown[] = []
    worker.on('error', (error) => errors.push(error))
    const channel = new NodeMessageChannel()
    const toHost: ToRenderHost[] = []
    channel.port1.on('message', (message: ToRenderHost) => toHost.push(message))
    const init: Omit<WorkerInit, 'port'> & { port: unknown } = {
      type: 'init', manifest: FIXTURE, motion: { eyeHeight: 3.7 }, start: START, url: server.url,
      session: SESSION, world: WORLD, versions: { three: '0.169.0' }, port: channel.port2,
    }
    try {
      worker.postMessage(init, [channel.port2])
      channel.port1.postMessage({ type: 'render_report', report: READY })
      await until(() => statuses.some((s) => s.state === 'ended' || s.state === 'fault'), 30_000)
      await until(() => toHost.length >= samples.length + 1, 5_000)
    } finally {
      clearInterval(streaming)
      clearInterval(beating)
      channel.port1.close()
      await worker.terminate()
      await server.close()
    }
    expect(errors).toEqual([])
    expect(statuses.map((s) => s.state)).toEqual(['loading', 'connecting', 'running', 'ended'])
    expect(statuses.at(-1)).toMatchObject({ code: 4004, reason: 'the session ended (complete)' })
    expect(statuses[2].versions).toMatchObject({ three: '0.169.0', 'rapier3d-compat': '0.14.0' })

    const sent = received.map((r) => r.message)
    expectValid(sent)
    expect(sent[0]).toMatchObject({ type: 'hello', data: { role: 'motion', session: SESSION,
      client: { impl: 'three-maze-motion-worker' } } })
    expect(ofType(sent, 'render.report').map((m) => m.data)).toEqual([READY])
    // P1: one pose per sample, the same as in Node, bit for bit
    const expected = await reference(samples)
    expect(posesSent(sent)).toEqual(expected.poses)
    expect(ofType(sent, 'event').map((m) => m.data)).toEqual(expected.events)
    expect(expected.events.length).toBeGreaterThan(2)
    // the render host got the same poses, then the freeze at the end
    expect(hostPoses(toHost).map((p) => p.seq)).toEqual(samples.map((s) => s.seq))
    expect(toHost.at(-1)).toEqual({ type: 'render_state',
      change: { seq: samples.at(-1)!.seq, epoch: 0, t_dev_us: samples.at(-1)!.t_dev_us,
        freeze: true } })
    // B1 on the real clock: the gaps the runtime saw between the worker's heartbeats
    const beats = received.filter((r) => r.message.type === 'heartbeat').map((r) => r.at)
    expect(beats.length).toBeGreaterThan(20)
    expect(Math.max(...beats.slice(1).map((t, i) => t - beats[i]))).toBeLessThan(100)
    expect(closes).toEqual([4004])
  })

  it('reports a world it cannot build as a fault, before connecting', async () => {
    const worker = bundle.start()
    const statuses: WorkerStatus[] = []
    worker.on('message', (status: WorkerStatus) => statuses.push(status))
    const channel = new NodeMessageChannel()
    try {
      worker.postMessage({
        type: 'init', manifest: { ...FIXTURE, rapierVersion: '0.21.0' }, motion: { eyeHeight: 3.7 },
        start: START, url: 'ws://127.0.0.1:9', session: SESSION, versions: {},
        port: channel.port2,
      }, [channel.port2])
      await until(() => statuses.some((s) => s.state === 'fault'), 10_000)
    } finally {
      channel.port1.close()
      await worker.terminate()
    }
    expect(statuses.map((s) => s.state)).toEqual(['loading', 'fault'])
    expect(statuses[1].reason).toMatch(/compiled for Rapier 0\.21\.0; this worker runs 0\.14\.0/)
  })

  it('reports a start that overlaps a solid as a fault naming the object, before connecting',
    async () => {
      // The v1 scene starts the agent at the origin. In Example01 a sphere hangs there, 1.5 to 2.5
      // above the floor; the agent could not move. The other mazes' starts are free
      const starts = async (maze: string) => {
        const file = maze === 'Example01' ? 'Example01.json' : `${maze}/${maze}.json`
        const config = JSON.parse(readFileSync(
          new URL(`../../../public/mazes/${file}`, import.meta.url), 'utf8')) as V0SceneConfig
        const { manifest } = v0Manifest(config, { rapierVersion: '0.14.0' })
        const worker = bundle.start()
        const statuses: WorkerStatus[] = []
        worker.on('message', (status: WorkerStatus) => statuses.push(status))
        const channel = new NodeMessageChannel()
        try {
          worker.postMessage({
            type: 'init', manifest, motion: { eyeHeight: 3.7 }, start: START,
            url: 'ws://127.0.0.1:9', session: SESSION, versions: {}, port: channel.port2,
          }, [channel.port2])
          await until(() => statuses.length > 1, 10_000)
        } finally {
          channel.port1.close()
          await worker.terminate()
        }
        return statuses.slice(0, 2)
      }
      const [example, ...hallways] = await Promise.all(['Example01', 'Hallway01', 'Hallway02',
        'Hallway04', 'HallwaySerialMigrated', 'Hallway_fog'].map(starts))
      expect(example).toEqual([{ type: 'status', state: 'loading' }, {
        type: 'status', state: 'fault',
        reason: "the world could not be built: the animal at its start (0, 0, 0) overlaps 'sphere'",
      }])
      for (const statuses of hallways) {
        expect(statuses.map((s) => s.state)).toEqual(['loading', 'connecting'])
      }
    })

  it('does not connect when the scene stops it while Rapier is starting', async () => {
    let connections = 0
    const server = await startWsServer(() => { connections++ })
    const worker = bundle.start()
    const statuses: WorkerStatus[] = []
    worker.on('message', (status: WorkerStatus) => statuses.push(status))
    const channel = new NodeMessageChannel()
    try {
      worker.postMessage({
        type: 'init', manifest: FIXTURE, motion: { eyeHeight: 3.7 }, start: START, url: server.url,
        session: SESSION, versions: {}, port: channel.port2,
      }, [channel.port2])
      worker.postMessage({ type: 'stop' })
      await until(() => statuses.length > 0, 10_000)
      await new Promise((resolve) => setTimeout(resolve, 500))
    } finally {
      channel.port1.close()
      await worker.terminate()
      await server.close()
    }
    expect(statuses).toEqual([{ type: 'status', state: 'stopped', reason: 'the scene closed' }])
    expect(connections).toBe(0)
  })
})

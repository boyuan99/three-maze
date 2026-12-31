// What the motion worker builds for an experiment (src/motion/experiment.ts; plan items TS-14, TS-09):
// every shipped experiment runs; what would stop a session later stops it before the link opens, with the
// reason; the bundle of src/motion/worker.ts in a worker thread, on a real WebSocket, gives what the core
// with its task gives alone in Node; and what a sample costs.
import { readdirSync } from 'node:fs'
import { Session as Inspector } from 'node:inspector/promises'
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type { ExperimentFile, Id, State } from '../../../src/experiment/types.ts'
import { prepareCore } from '../../../src/motion/experiment.ts'
import type { CoreSource } from '../../../src/motion/experiment.ts'
import { createMotionLink } from '../../../src/motion/link.ts'
import type { SocketHandlers } from '../../../src/motion/link.ts'
import type { ToRenderHost, WorkerStatus } from '../../../src/motion/port.ts'
import { provenanceOf } from '../../../src/motion/provenance.ts'
import { workerExperiment } from '../../../src/motion/workerExperiment.ts'
import type { Sample } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { beginTrial, endTrial, go, goTo, machine, set, start, stay, teleport } from '../task/harness.ts'
import {
  alone, eventsOf, initOf, posesOf, randomWalk, saidIn, shipped, startSession, straight,
} from './experimentHarness.ts'
import type { ExperimentInit } from './experimentHarness.ts'
import { batches, heartbeat, sampleBatch, SESSION, sessionState, welcome } from './linkHarness.ts'
import type { Sent } from './linkHarness.ts'
import { buildWorkerBundle } from './workerBundle.ts'
import type { WorkerBundle } from './workerBundle.ts'
import { startWsServer } from './wsServer.ts'

beforeAll(async () => { await RAPIER.init() })

const SHIPPED = readdirSync(new URL('../../../public/experiments', import.meta.url), { withFileTypes: true })
  .filter((entry) => entry.isDirectory()).map(({ name }) => name)

function expectValid(messages: readonly unknown[]): void {
  for (const message of messages) expect(linkErrors(message), JSON.stringify(message)).toEqual([])
}

describe('the shipped experiments', () => {
  it.each(SHIPPED)('%s starts, and all it says is valid', (id) => {
    const session = startSession(initOf(shipped(id))).give(...batches(randomWalk(250, { seed: 3 }), 40))
    session.link.stop()
    expect(session.statuses.map(({ state }) => state)).toEqual(['connecting', 'running', 'stopped'])
    expectValid(session.rt.sent)
    expect(eventsOf(session.said).some(({ kind }) => kind === 'task_state')).toBe(true)
  })
})

/** Two corridors with this task, contextA and contextB, and a box over the start of some of them. */
function corridors(states: Record<Id, State>, blocked: Id[] = [], bottom = 0): ExperimentFile {
  const file = shipped('context-a-b-a', machine(states))
  for (const id of blocked) {
    file.worlds[id].objects.push({ id: 'pillar', type: 'box', size: [4, 2, 4], position: [0, bottom + 1, 84] })
  }
  return file
}

describe('before the link opens', () => {
  const prepare = (init: CoreSource) => () => prepareCore(RAPIER, init)
  const toB = { s: { on: { 'enter:reward': stay(goTo('contextB')) } } }

  it('the agent must be clear of solids where it starts and wherever the task can put it', () => {
    expect(prepare(initOf(corridors(toB)))).not.toThrow()
    expect(prepare(initOf(corridors(toB, ['contextA'])))).toThrow(
      "the world 'contextA' could not be built: the animal at its spawn point 'start' (0, 0, 84) overlaps 'pillar'")
    expect(prepare(initOf(corridors(toB, ['contextB'])))).toThrow(
      "the world 'contextB' could not be built: the animal at its spawn point 'start' (0, 0, 84) overlaps 'pillar'")
    // any world that has the spawn may be the one that is read from somewhere, or that of a teleport
    for (const action of [goTo({ world: { param: 'next' } }), teleport('start')]) {
      const file = corridors({ s: { on: { 'enter:reward': stay(action) } } }, ['contextB'])
      expect(prepare(initOf(file))).toThrow(/world 'contextB'.*spawn point 'start'/)
    }
    // the agent is as tall as the rig file says
    const low = corridors(toB, ['contextB'], 5)
    expect(prepare(initOf(low))).not.toThrow()
    expect(prepare(initOf(low, { motion: { eyeHeight: 6 } }))).toThrow(/world 'contextB'.*'pillar'/)
  })

  it('it must have a floor there too, if the world lets it take no step without one', () => {
    /** With the feet so far above the floor. */
    const lifted = (height: number, fall: 'none' | 'gravity') => {
      const file = corridors(toB)
      file.worlds.contextB.fall = fall
      file.worlds.contextB.spawns.start.position[1] = height
      return prepare(initOf(file))
    }
    expect(lifted(5, 'none')).toThrow("the world 'contextB' could not be built: the animal at its spawn point 'start' "
      + '(0, 5, 84) has no floor within a step of its feet, and with "fall": "none" it cannot move without one')
    // it steps down by 0.3 at most
    expect(lifted(0.4, 'none')).toThrow(/spawn point 'start' \(0, 0\.4, 84\) has no floor/)
    expect(lifted(0.25, 'none')).not.toThrow()
    expect(lifted(5, 'gravity')).not.toThrow() // it falls
  })

  it('a spawn that the task never uses may be blocked, and so may every world without a task', () => {
    expect(prepare(initOf(corridors({ s: {} }, ['contextB'])))).not.toThrow()
    const { experiment, ...rest } = initOf(corridors(toB, ['contextB']))
    expect(prepare({ ...rest, experiment: { ...experiment, task: null } })).not.toThrow()
  })

  it('an operator is told so when they ask for such a spawn, and the session goes on', async () => {
    const by = { source: 'operator' } as const, first = { ...straight(1, 0)[0], seq_source: 'device' } as const
    const output = { log() {}, renderState() {} }, file = corridors({ s: { entry: [] } }, ['contextB'])
    file.worlds.contextA.spawns.air = { position: [0, 5, 0] }
    const core = prepareCore(RAPIER, initOf(file))(0, () => {}, output)
    expect(await core.perform!(goTo('contextB'), by)).toHaveProperty('refused') // no sample has come yet
    core.apply(first)
    expect(await core.perform!(goTo('contextB'), by)).toEqual({
      refused: 'The animal cannot stand on the spawn point "start" of the world "contextB": it overlaps \'pillar\'.',
    })
    expect(await core.perform!(teleport('air'), by)).toEqual({
      refused: 'The animal cannot stand on the spawn point "air" of the world "contextA": it has no floor within a step '
        + 'of its feet, and with "fall": "none" it cannot move without one.',
    })
    expect(await core.perform!(teleport('start'), by)).toEqual({ seq: 0 })
    expect(core.apply({ ...first, seq: 1, t_dev_us: 1_020_000 })).toMatchObject({ epoch: 1, x: 0, z: 84 })
    // without a task there is nothing that could do it
    const { experiment, ...rest } = initOf(corridors(toB))
    const without = { ...rest, experiment: { ...experiment, task: null } }
    expect(prepareCore(RAPIER, without)(0, () => {}, output).perform).toBeUndefined()
  })

  it('the checks leave the agent at its start, as if it had never been elsewhere', () => {
    const file = corridors({ s: { on: { 'enter:reward': stay(teleport('window')) } } })
    // They are looked at by name, so these two come after the start
    Object.assign(file.worlds.contextA.spawns, {
      window: { position: [0, 0, -20], heading: 90 }, zenith: { position: [0, 5, 0] },
    })
    const core = prepareCore(RAPIER, initOf(file))(0, () => {}, { log() {}, renderState() {} })
    const pose = core.apply({ ...straight(1, 0)[0], seq_source: 'device' })
    expect(pose).toMatchObject({ x: 0, z: 84, yaw: 0, contact: false })
  })

  it('every manifest must be valid and made for this Rapier, and the message names the world', () => {
    const { experiment, ...rest } = initOf(corridors({ s: { entry: [goTo('contextB')] } }))
    const { contextA, contextB } = experiment.worlds
    const withB = (manifest: object, task = experiment.task): CoreSource => {
      const worlds = { contextA, contextB: { ...contextB, manifest: manifest as typeof contextB.manifest } }
      return { ...rest, experiment: { ...experiment, task, worlds } }
    }
    expect(prepare(withB({ ...contextB.manifest, rapierVersion: '0.21.0' }))).toThrow(
      "the world 'contextB' could not be built: the manifest was compiled for Rapier 0.21.0; this worker "
      + 'runs 0.14.0 (ADR-0001 R8)')
    expect(prepare(withB({ ...contextB.manifest, colliders: [{}] })))
      .toThrow(/^the world 'contextB' could not be built: /)
    // no session without a task comes there
    expect(prepare(withB({}, null))).not.toThrow()
  })

  it('the task must find its worlds and spawns, and the session the world that it starts in', () => {
    const { experiment, ...rest } = initOf(corridors({ s: { entry: [goTo('contextB')] } }))
    const { contextA, contextB } = experiment.worlds
    const having = (more: Partial<ExperimentInit['experiment']>): CoreSource =>
      ({ ...rest, experiment: { ...experiment, ...more } })
    expect(prepare(having({ worlds: { contextA } })))
      .toThrow("the task cannot run: there is no world 'contextB', which the task needs")
    expect(prepare(having({ worlds: { contextA, contextB: { ...contextB, spawns: {} } } })))
      .toThrow("the task cannot run: the world 'contextB' has no spawn 'start', which the task needs")
    expect(prepare(having({ task: { ...experiment.task!, initial: 'x' } })))
      .toThrow(/^the task cannot run: .*'x'/)
    expect(prepare(having({ initialWorld: 'contextC' }))).toThrow("there is no world 'contextC' to start in")
  })
})

describe('the worlds of an experiment', () => {
  it('have each their own gravity, and their own way with the edge of a floor', () => {
    // The agent runs 1 cm at a time off a block that is 5 cm high and ends 2 cm before it, in both
    const file = corridors({
      s: { entry: [start('t', 0.6)], on: { 'timer:t': stay(goTo({ world: 'contextB', spawn: 'block' })) } },
    })
    Object.assign(file.worlds.contextA, { fall: 'gravity', gravity: -200 })
    for (const { objects } of Object.values(file.worlds)) {
      objects.push({ id: 'block', type: 'box', size: [4, 5, 4], position: [0, 2.5, 50] })
    }
    file.worlds.contextA.spawns.start = file.worlds.contextB.spawns.block = { position: [0, 5, 50] }
    const init = initOf(file), samples = straight(40, 1)
    const session = startSession(init).give(samples)
    session.link.stop()
    expectValid(session.rt.sent)
    const { said } = session
    expect(JSON.stringify(said)).toBe(JSON.stringify(alone(init, samples).said))
    // 5 cm at 2 m/s2: down 0.22 s after the edge in the first; in the other it stops there
    const falls = eventsOf(said).filter(({ kind }) => kind === 'fall' || kind === 'land')
    expect(falls.map(({ kind, seq }) => [kind, seq])).toEqual([['fall', 2], ['land', 12]])
    const inB = posesOf(said).filter(({ world }) => world === 'contextB')
    expect(inB).toHaveLength(9)
    expect(inB.every((pose) => Math.abs(pose.feet_y - 5) < 1e-3 && pose.z > 47.8)).toBe(true)
    expect(inB.at(-1)!.z).toBeLessThan(48.2)
  })
})

async function until(done: () => boolean, ms = 20_000): Promise<void> {
  const end = Date.now() + ms
  while (!done()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

describe('the motion worker bundle (src/motion/worker.ts) with an experiment', () => {
  let bundle: WorkerBundle
  beforeAll(async () => {
    bundle = await buildWorkerBundle(new URL('../../../src/motion/worker.ts', import.meta.url))
  }, 120_000)
  afterAll(() => bundle?.remove())

  /**
   * Runs the bundle in a worker thread against a runtime that streams the batches, one every 5 ms, and
   * then ends the session; returns when the worker has ended, by the runtime or by itself.
   */
  async function run(init: ExperimentInit, given: Sample[][]) {
    const received: Sent[] = [], statuses: WorkerStatus[] = [], host: ToRenderHost[] = []
    const closes: Array<{ code: number, reason: string }> = []
    let connections = 0
    const timers: Array<ReturnType<typeof setInterval>> = []
    const server = await startWsServer((conn) => {
      connections++
      const send = (message: unknown) => conn.send(JSON.stringify(message))
      conn.onmessage = (message) => {
        received.push(JSON.parse(message))
        if (received.length > 1) return
        send(welcome({ world: init.experiment.initialWorld }))
        send(sessionState('running'))
        let beats = 0, next = 0
        timers.push(setInterval(() => send(heartbeat(beats++)), 20))
        timers.push(setInterval(() => {
          if (next < given.length) send(sampleBatch(given[next++]))
          else if (next++ === given.length + 20) {
            send(sessionState('complete'))
            conn.close(4004, 'the session ended')
          }
        }, 5))
      }
      conn.onclose = (code, reason) => closes.push({ code, reason })
    })
    const worker = bundle.start()
    worker.on('message', (status: WorkerStatus) => statuses.push(status))
    const channel = new NodeMessageChannel()
    channel.port1.on('message', (message: ToRenderHost) => host.push(message))
    const isFrozen = () => host.some((m) => m.type === 'render_state' && m.change.freeze && !m.change.world)
    try {
      worker.postMessage({ ...init, url: server.url, port: channel.port2 }, [channel.port2])
      await until(() => statuses.some(({ state }) => state === 'ended' || state === 'fault'), 30_000)
      // the last that the render host gets is a freeze; the runtime sees the close of its socket
      await until(() => connections === 0 || (closes.length > 0 && isFrozen()), 5000)
    } finally {
      for (const timer of timers) clearInterval(timer)
      channel.port1.close()
      await worker.terminate()
      await server.close()
    }
    return { received, said: saidIn(received), statuses, host, closes, connections }
  }

  it('walks through the worlds: the poses, events and changes of the core alone in Node', async () => {
    const file = shipped('y-maze-gratings')
    const init = initOf(file, {
      experiment: workerExperiment('y-maze-gratings', compileExperiment(file, { rapierVersion: RAPIER.version() })),
    })
    const samples = randomWalk(2500, { seed: 7, gaps: { 700: 2 } })
    const { received, said, statuses, host, closes } = await run(init, batches(samples, 25, 4))
    // Its hello says what it runs, for the session record
    const { motion, compiled } = provenanceOf(RAPIER, init)
    expect(received[0]).toMatchObject({ type: 'hello', data: { motion, compiled } })
    expect(compiled!.trials).toMatchObject({ planned: 200, seed: 180598 })
    expect(statuses.map(({ state }) => state)).toEqual(['loading', 'connecting', 'running', 'ended'])
    expect(statuses[2]).toMatchObject({ world: init.experiment.initialWorld, versions: { 'rapier3d-compat': '0.14.0' } })
    const expected = alone(init, samples)
    expect(JSON.stringify(said)).toBe(JSON.stringify(expected.said))
    expect(JSON.stringify(host.slice(0, -1))).toBe(JSON.stringify(expected.host))
    const { seq, epoch, t_dev_us } = posesOf(said).at(-1)!
    expect(host.at(-1)).toEqual({ type: 'render_state', change: { seq, epoch, t_dev_us, freeze: true } })
    expect(new Set(posesOf(said).map(({ world }) => world)).size).toBeGreaterThan(1)
    expectValid(received)
    expect(closes.map(({ code }) => code)).toEqual([4004])
  })

  it('tells the runtime of a fault of the task and closes the link with the reason', async () => {
    const task = machine({
      s: { entry: [beginTrial, set({ ms: 0 })], on: { 'enter:reward': go('bad', goTo('contextB')) } },
      bad: { entry: [{ reward: { durationMs: { var: 'ms' } } }, endTrial('x')] },
    }, { variables: { ms: { initial: 70 } } })
    // into the zone at the 52nd sample
    const given = batches(straight(200, 3.1), 9)
    const { received, said, statuses, host, closes } = await run(initOf(shipped('context-a-b-a', task)), given)
    expectValid(received)
    const reason = 'the task stopped: A reward cannot have the size 0: it needs a number of milliseconds '
      + 'above 0.'
    expect(statuses.at(-1)).toEqual({ type: 'status', state: 'fault', reason, code: 1000 })
    expect(closes).toEqual([{ code: 1000, reason }])
    expect(eventsOf(said).slice(-2)).toMatchObject([
      { kind: 'task_fault', seq: 51, epoch: 1, world: 'contextB', state: 'bad' },
      { kind: 'task_end', seq: 51, reason: 'fault', trial: 1 },
    ])
    expect(host.at(-1)).toMatchObject({ type: 'render_state', change: { seq: 51, epoch: 0, freeze: true } })
    expect(posesOf(said)).toHaveLength(52)
    expect(host.filter(({ type }) => type === 'pose')).toHaveLength(52)
  })

  it('does not connect when the task can put the agent into a solid, and says where', async () => {
    const file = corridors({ s: { entry: [goTo('contextB')] } }, ['contextB'])
    const { statuses, connections } = await run(initOf(file), [])
    const reason = "the world 'contextB' could not be built: the animal at its spawn point 'start' (0, 0, 84) "
      + "overlaps 'pillar'"
    expect(statuses).toEqual([{ type: 'status', state: 'loading' }, { type: 'status', state: 'fault', reason }])
    expect(connections).toBe(0)
  })
})

describe('what a sample costs', () => {
  /**
   * Gives a link samples one by one, as a device does, and returns the time of each, ms. The socket only
   * counts, and the messages for the render host are copied as its port does; the rest is the worker's.
   */
  function give(init: ExperimentInit, rateHz: number, count: number) {
    let socket: SocketHandlers | null = null
    let bytes = 0
    const { initialWorld } = init.experiment
    const link = createMotionLink({
      url: init.url, session: SESSION, world: initialWorld, client: { impl: 'test', version: '1' },
      versions: init.versions, createCore: prepareCore(RAPIER, init),
      postToHost: (message) => { structuredClone(message) }, postStatus() {},
      env: {
        connect(_url, handlers) {
          socket = handlers
          return { send: (text) => { bytes += text.length }, close() {} }
        },
        now: () => performance.now(), every: () => () => {},
      },
    })
    link.start()
    const { open, message } = socket! as SocketHandlers
    open()
    message(JSON.stringify(welcome({ world: initialWorld })))
    // up to 150 cm/s
    const walk = randomWalk(count, { periodUs: 1e6 / rateHz, stride: 150 / rateHz })
    const texts = walk.map((sample) => JSON.stringify(sampleBatch([sample])))
    return () => {
      const times = texts.map((text) => {
        const t0 = performance.now()
        message(text)
        return performance.now() - t0
      })
      expect(link.state).toBe('running')
      return { times: times.sort((a, b) => a - b), bytes: bytes / count, events: link.stats.events }
    }
  }

  /** Bytes allocated while `what` runs, those already collected again included (V8's sampling profiler). */
  async function allocated(what: () => void): Promise<number> {
    const inspector = new Inspector()
    inspector.connect()
    try {
      await inspector.post('HeapProfiler.startSampling', {
        samplingInterval: 4096, includeObjectsCollectedByMajorGC: true,
        includeObjectsCollectedByMinorGC: true,
      })
      what()
      const { profile: { head } } = await inspector.post('HeapProfiler.stopSampling')
      const size = ({ selfSize, children }: typeof head): number =>
        children.reduce((sum, child) => sum + size(child), selfSize)
      return size(head)
    } finally {
      inspector.disconnect()
    }
  }

  it('is far below one sample period, at 250 samples a second and at 1000', async () => {
    const two = initOf(shipped('context-a-b-a'))
    const kinds: Array<[string, ExperimentInit]> = [
      ['two worlds and their task', two],
      ['one world without a task', { ...two, experiment: { ...two.experiment, task: null } }],
      ['six worlds (evidence-towers)', initOf(shipped('evidence-towers'))],
    ]
    const count = 6000
    for (const [what, init] of kinds) {
      for (const rateHz of [250, 1000]) {
        const { times, bytes, events } = give(init, rateHz, count)()
        const kilobytes = await allocated(give(init, rateHz, count)) / count / 1024
        const ms = (share: number) => times[Math.floor(share * (count - 1))].toFixed(3)
        console.log(`${what}, ${rateHz} samples/s: ${ms(0.5)} ms a sample (99 %: ${ms(0.99)}, longest `
          + `${ms(1)}), ${kilobytes.toFixed(1)} kB allocated, ${Math.round(bytes)} bytes sent; ${events} events`)
        const periodMs = 1000 / rateHz, mean = times.reduce((sum, time) => sum + time, 0) / count
        expect(times[count / 2]).toBeLessThan(periodMs / 4)
        expect(mean).toBeLessThan(periodMs / 2)
      }
    }
  })
})

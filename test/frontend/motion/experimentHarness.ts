// Sessions of experiments for the motion worker's tests. A shipped experiment (public/experiments), or
// its worlds with another task, compiled as the scene gives it to the worker (src/motion/port.ts,
// WorkerExperimentInit); an animal that runs at random; the link on a mock runtime, with the core that
// the worker builds (src/motion/experiment.ts); and what a session has to give for its samples, worked
// out from the core with its task alone: without the link, and with the whole log at hand; or, for the
// task, from the second interpreter of tasks. An operator's actions come into all of them, and can be read
// back from the events of a session.
import { readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import type { Action, ExperimentFile, Id, Task } from '../../../src/experiment/types.ts'
import { createMotionCore } from '../../../src/motion/core.ts'
import type { MotionEvent, ZoneChange } from '../../../src/motion/core.ts'
import { prepareCore } from '../../../src/motion/experiment.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { createMotionLink, linkEvent, linkPose, linkTaskEvent, portPose } from '../../../src/motion/link.ts'
import type { Arrival, MotionLink } from '../../../src/motion/link.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import type { ToRenderHost, WorkerExperimentInit, WorkerStatus } from '../../../src/motion/port.ts'
import { feetAt } from '../../../src/motion/standing.ts'
import type { Place } from '../../../src/motion/standing.ts'
import { createZones } from '../../../src/motion/zones.ts'
import type { EventData, Pose, Sample } from '../../../src/protocol/linkTypes.ts'
import type { Press } from '../../../src/task/actions.ts'
import { createCoreTask } from '../../../src/task/coreTask.ts'
import type { CoreTask, TaskWorld } from '../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'
import { createWorldChanger } from '../../../src/task/worlds.ts'
import { actionOf } from '../../../tools/replay/operator.ts'
import { createReference } from '../task/reference.ts'
import { command, heartbeat, mockRuntime, sampleBatch, SESSION, welcome } from './linkHarness.ts'
import type { MockRuntime, Sent } from './linkHarness.ts'

export type ExperimentInit = Omit<WorkerExperimentInit, 'port'>

/** The name under which the sessions of these tests run their experiments, whatever these are. */
export const EXPERIMENT = 'motion-worker-test'

/** An experiment as it is shipped; with `task`, its worlds with that task instead of its own. */
export function shipped(id: string, task?: Task): ExperimentFile {
  const url = new URL(`../../../public/experiments/${id}/${id}.experiment.json`, import.meta.url)
  const file: ExperimentFile = JSON.parse(readFileSync(url, 'utf8'))
  return task ? { ...file, version: '1.1', task } : file
}

/** The init message for a file of this name, but for the port. Rapier must be initialised. */
export function initOf(
  file: ExperimentFile, more: Partial<ExperimentInit> = {}, name = EXPERIMENT,
): ExperimentInit {
  const { ok, diagnostics, ir, worlds } = compileExperiment(file, { rapierVersion: RAPIER.version() })
  if (!ok || !ir) throw new Error(diagnostics.map((d) => `${d.pointer}: ${d.message}`).join('\n'))
  return {
    type: 'init',
    experiment: {
      id: name,
      task: ir.task,
      worlds: Object.fromEntries(Object.entries(ir.worlds).map(([id, { spawns }]) =>
        [id, { manifest: worlds[id].manifest!, spawns }])),
      initialWorld: ir.initialWorld,
    },
    motion: { eyeHeight: 3.7 }, url: 'ws://127.0.0.1:52011', session: SESSION,
    versions: { three: '0.169.0' }, ...more,
  }
}

// ---- samples ----

export interface Walk {
  seed?: number
  periodUs?: number
  /** The most it runs forward in one sample, cm. */
  stride?: number
  /** Samples lost before the sample at an index. */
  gaps?: Record<number, number>
}

/** An animal that runs forward most of the time, drifts, and turns round now and then. */
export function randomWalk(count: number, options: Walk = {}): Sample[] {
  const { seed = 1, periodUs = 20_000, stride = 3, gaps = {} } = options
  const random = createSplitMix64(seed)
  let seq = -1, t = 1_000_000, turning = 0
  return Array.from({ length: count }, (_, i) => {
    const gap = gaps[i] ?? 0
    seq += 1 + gap
    t += periodUs * (1 + gap)
    if (random.below(80) === 0) turning = 5 + random.below(20)
    const turn = turning-- > 0 ? Math.PI / 20 : random.uniform(-0.05, 0.05)
    return {
      seq, t_dev_us: t, dt_us: periodUs * (1 + gap), raw: [0, 0, 0, 0], flags: 0, gap,
      d: [random.uniform(-0.1, 1) * stride, random.uniform(-0.2, 0.2) * stride, turn],
    }
  })
}

/** An animal that runs straight on, `step` cm in every sample of 20 ms, from sample `first` on. */
export const straight = (count: number, step: number, first = 0): Sample[] =>
  Array.from({ length: count }, (_, i) => ({
    seq: first + i, t_dev_us: 1_000_000 + 20_000 * (first + i), dt_us: 20_000, d: [step, 0, 0],
    raw: [0, 0, 0, 0], flags: 0, gap: 0,
  }))

export const chunks = <T>(items: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size))

// ---- what the runtime gets ----

/** A pose or an event as the runtime gets it: a pose with the world of its batch. */
export type Said = { pose: Pose, world: string } | { event: EventData }

/** The poses and events among the messages of a motion client, in order. */
export const saidIn = (messages: ReadonlyArray<{ type: string, data?: any }>): Said[] =>
  messages.flatMap(({ type, data }): Said[] => {
    if (type === 'pose.batch') return data.poses.map((pose: Pose) => ({ pose, world: data.world }))
    return type === 'event' ? [{ event: data }] : []
  })

export const posesOf = (said: readonly Said[]): Array<Pose & { world: string }> =>
  said.flatMap((one) => ('pose' in one ? [{ ...one.pose, world: one.world }] : []))

export const eventsOf = (said: readonly Said[]): EventData[] =>
  said.flatMap((one) => ('event' in one ? [one.event] : []))

// ---- an operator ----

/** An action of an operator, and the sample after which to do it. */
export interface Asked { action: Action | Press, applySeq: number }

/** What an operator did in a session, as its events have it. */
export function askedIn(events: readonly EventData[]): Asked[] {
  return events.flatMap((event, i) => {
    const action = event.source === 'operator' ? actionOf(event, events[i - 1]) : null
    return action ? [{ action, applySeq: event.seq }] : []
  })
}

// ---- a session on the link ----

export interface Session {
  rt: MockRuntime
  link: MotionLink
  host: ToRenderHost[]
  statuses: WorkerStatus[]
  give(...batches: Sample[][]): Session
  /**
   * An operator's command, as the runtime hands it on, and the answer to it, if there is one before anything
   * else happens.
   */
  ask(action: Action | Press, applySeq?: number, trial?: number): Promise<Sent | undefined>
  /** What the runtime has got so far. */
  readonly said: Said[]
}

/** The link past its welcome, with the core that the worker builds for the experiment. */
export function startSession(
  init: ExperimentInit, { epoch = 0, world = init.experiment.initialWorld } = {},
): Session {
  const rt = mockRuntime()
  const host: ToRenderHost[] = [], statuses: WorkerStatus[] = []
  const link = createMotionLink({
    url: init.url, session: init.session, world, experiment: init.experiment?.id, // the init of a maze has none
    client: { impl: 'three-maze-motion-worker', version: '0.3.0' }, versions: init.versions,
    createCore: prepareCore(RAPIER, init),
    postToHost: (message) => host.push(message), postStatus: (status) => statuses.push(status), env: rt.env,
  })
  link.start()
  rt.open()
  rt.deliver(welcome({ world, epoch }))
  let beats = 0, commands = 0
  const session: Session = {
    rt, link, host, statuses,
    give(...batches) {
      for (const batch of batches) {
        rt.deliver(sampleBatch(batch))
        // the runtime's heartbeat, and time for the link's own, which sends the poses that wait
        rt.deliver(heartbeat(beats++))
        rt.advance(7)
      }
      return session
    },
    async ask(action, applySeq, trial) {
      const id = `c${commands++}`
      rt.deliver(command(id, action, applySeq, trial))
      await null // the core answers with a promise
      return rt.sent.find(({ re }) => re === id)
    },
    get said() { return saidIn(rt.sent) },
  }
  return session
}

// ---- the same without the link ----

export interface Alone {
  core: CoreTask
  said: Said[]
  host: ToRenderHost[]
}

/** What the core with its task does with the samples, one after another, and what has to come of it. */
export function alone(
  init: ExperimentInit, samples: readonly Sample[], epoch = 0, asked: readonly Asked[] = [],
): Alone {
  const { task, worlds, initialWorld } = init.experiment
  if (!task) throw new Error('the experiment has no task')
  const { position: [x, feetY, z], yaw } = worlds[initialWorld].spawns.start
  const bodies: Record<Id, TaskWorld> = {}
  const physics = Object.entries(worlds).map(([id, { manifest, spawns }]) => {
    const queries = instantiate(RAPIER, manifest)
    const mover = createHoverMover(RAPIER, queries.world, {
      x, z, feetY, eyeHeight: init.motion.eyeHeight, ...manifest.motion,
    })
    bodies[id] = {
      mover, zones: createZones(RAPIER, queries), spawns, feetAt: (place) => feetAt(RAPIER, queries, mover, place),
    }
    return queries.world
  })
  type Step = { event: MotionEvent } | { record: TaskRecord }
  const host: ToRenderHost[] = []
  let steps: Step[] = [], shown: ToRenderHost[] = []
  const core = createCoreTask({
    task, worlds: bodies, initialWorld, yaw, epoch,
    onEvent: (event) => steps.push({ event }), log: (record) => steps.push({ record }),
    renderState: (change) => shown.push({ type: 'render_state', change }),
  })
  for (const { action, applySeq } of asked) void core.perform(action, { source: 'operator', applySeq })
  const walked = samples.map((sample) => {
    steps = []
    shown = []
    const record = core.apply({ ...sample, seq_source: 'device' })
    if (record) host.push(...shown, { type: 'pose', pose: portPose(record) })
    return { sample, record, steps }
  })
  for (const world of physics) world.free()

  // With everything there: the world of every epoch, and how each began
  const worldOf = new Map([[epoch, initialWorld]])
  const arrivals = new Map<number, Arrival>()
  const all = walked.flatMap(({ steps: some }) => some)
  all.forEach((step, i) => {
    if (!('event' in step) || step.event.type !== 'teleport') return
    const { epoch: begun } = step.event, before = all[i - 1]
    const record = 'record' in before ? before.record : null
    if (record?.type === 'world' && record.edge === 'switch') {
      worldOf.set(begun, record.to)
      arrivals.set(begun, { cause: 'world_switch', spawn: record.spawn, source: record.source })
    } else if (record?.type === 'action' && 'teleport' in record.action) {
      worldOf.set(begun, worldOf.get(begun - 1)!)
      arrivals.set(begun, { cause: 'teleport', spawn: record.action.teleport, source: record.source })
    } else throw new Error(`nothing in the log says why epoch ${begun} began`)
  })
  const eventOf = (step: Step): EventData | null => {
    if ('event' in step) {
      const { event } = step
      const isLeft = event.type === 'zone' && event.cause !== 'move' && event.edge === 'exit'
      const world = worldOf.get(event.epoch - (isLeft ? 1 : 0))!
      const data = linkEvent(event, world, arrivals.get(event.epoch))
      return data === 'unstamped' ? null : data
    }
    const { record } = step
    const isLeft = record.type === 'event' && /^exit:/.test(record.event) && record.cause !== 'move'
    return linkTaskEvent(record, worldOf.get(record.epoch - (isLeft ? 1 : 0))!)
  }
  const said = walked.flatMap(({ sample, record, steps: some }): Said[] => {
    if (!record) return []
    const { seq, t_dev_us, gap } = sample, { epoch: at } = record, world = worldOf.get(at)!
    const events = some.flatMap((step) => eventOf(step) ?? [])
    if (gap > 0) events.unshift({ kind: 'seq_gap', seq, epoch: at, t_dev_us, world, lost: gap })
    return [{ pose: linkPose(record), world }, ...events.map((event) => ({ event }))]
  })
  return { core, said, host }
}

// ---- the same without the task engine ----

/**
 * What the task does with the samples and the operator's actions by the other interpreter, which was written
 * from the documents (../task/reference.ts): the events of the task, in the order of the log. The agent moves
 * as in the session; where to and when it is held, the reference says.
 */
export function byReference(
  { task, worlds: { ...lands } }: ExperimentFile, init: ExperimentInit, samples: readonly Sample[],
  asked: readonly Asked[] = [],
): EventData[] {
  const { worlds, initialWorld, task: compiled } = init.experiment
  const { position: [x, feetY, z], yaw } = worlds[initialWorld].spawns.start
  const physics = Object.entries(worlds).map(([id, { manifest }]) => {
    const queries = instantiate(RAPIER, manifest)
    const mover = createHoverMover(RAPIER, queries.world, {
      x, z, feetY, eyeHeight: init.motion.eyeHeight, ...manifest.motion,
    })
    const feet = (place: Place) => feetAt(RAPIER, queries, mover, place)
    return { id, world: queries.world, feet, parts: { mover, zones: createZones(RAPIER, queries) } }
  })
  /** How high the agent's feet are if it stays where it is and the world becomes another; null if it cannot. */
  const feetIn = (world: Id) => {
    const { x, feetY, z } = place.mover
    return world === place.world ? feetY : physics.find(({ id }) => id === world)!.feet({ x, feetY, z })
  }
  const place = createWorldChanger(Object.fromEntries(physics.map(({ id, parts }) => [id, parts])), initialWorld)
  let crossed: ZoneChange[] = []
  const core = createMotionCore({
    mover: place.mover, zones: place.zones, yaw, epoch: 0,
    onEvent: (event) => { if (event.type === 'zone') crossed.push({ zone: event.zone, edge: event.edge }) },
  })
  const worldOf = new Map([[0, initialWorld]])
  const goTo = (world: Id, spawn: Id | undefined, cause: 'task' | 'switchWorld') => {
    const here = { x: place.mover.x, z: place.mover.z, feetY: feetIn(world) ?? NaN, yaw: core.yaw }
    if (cause === 'switchWorld') place.enter(world)
    const { position: [toX, toFeetY, toZ], yaw: heading } = worlds[world].spawns[spawn ?? 'start']
    crossed = []
    const to = spawn === undefined ? here : { x: toX, z: toZ, feetY: toFeetY, yaw: heading }
    worldOf.set(core.teleport({ ...to, cause }).epoch, world)
    return crossed
  }
  const reference = createReference({
    task: task!, worlds: lands, initialWorld, plan: compiled!.trials?.trials ?? null,
    around: {
      hasSpawn: (world, spawn) => Object.hasOwn(worlds[world].spawns, spawn), reward() {},
      hasRoom: (world) => feetIn(world) !== null,
      teleport: (spawn) => goTo(place.world, spawn, 'task'),
      switchWorld: (world, spawn) => goTo(world, spawn, 'switchWorld'),
    },
  })
  for (const { action, applySeq } of asked) reference.perform(action, applySeq, () => {})
  samples.forEach((sample, i) => {
    crossed = []
    const moved = core.apply({ ...sample, seq_source: 'device' })!
    reference.sample(moved, crossed)
    const { still: held } = reference
    core.setParams({ cmd_id: i, apply_seq: sample.seq, freeze: { fwd: held, left: held, yaw: held } })
  })
  for (const { world } of physics) world.free()
  return reference.log.flatMap((record) => {
    const isLeft = record.type === 'event' && /^exit:/.test(record.event) && record.cause !== 'move'
    return linkTaskEvent(record, worldOf.get(record.epoch - (isLeft ? 1 : 0))!) ?? []
  })
}

// The task on the motion core (src/task/coreTask.ts; plan items TS-13, TS-14): the example of
// ADR-0005 over several trials, first with a mover without collisions, as a golden log worked out by
// hand, then with the hover mover and the zone sensor of ADR-0001 on the hallway's compiled
// colliders, delivered in many ways (ADR-0002 Validation 1); what the task and an operator do to the
// agent and when it takes effect; the stamps; the caller's own teleports; resuming.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { buildManifest } from '../../../src/compiler/physics/manifest.ts'
import { partition } from '../../../src/compiler/physics/partition.ts'
import type { ColliderManifest, Quat, Vec3 } from '../../../src/motion/manifest.ts'
import type { Action, Task } from '../../../src/experiment/types.ts'
import { createFreeMover } from '../../../src/motion/core.ts'
import type { DeviceSample, MotionEvent, PoseRecord } from '../../../src/motion/core.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { createMotionLink } from '../../../src/motion/link.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import type { RenderStateChange, ToRenderHost } from '../../../src/motion/port.ts'
import { createZones } from '../../../src/motion/zones.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { createPresentation } from '../../../src/render/presentation.ts'
import { createCoreTask, usedSpawns } from '../../../src/task/coreTask.ts'
import type { CoreTask, CoreTaskOptions, TaskWorld } from '../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import { mockRuntime, sampleBatch, SESSION, welcome } from '../motion/linkHarness.ts'
import {
  adrExample, blank, boxZones, compiled, go, goTo, lines, machine, move, reward, show, stay, stop, teleport,
  when,
} from './harness.ts'

const example = adrExample()
const hallway = example.worlds.hallway
const spawns: TaskWorld['spawns'] = { start: { position: [0, 0, 0], yaw: 0 } }

/** The example's task, ended after `maxTrials`. */
const task = (maxTrials: number): Task => ({ ...example.task, end: { maxTrials } })

interface Run {
  core: CoreTask
  log: TaskRecord[]
  events: MotionEvent[]
  changes: RenderStateChange[]
  rewards: string[]
  ends: string[]
  poses: PoseRecord[]
  /** `count` samples of 50 ms, each moving [forward, left, turn]. */
  run(count: number, d: [number, number, number]): Run
}

/** A core task that notes everything it says, on box zones and no walls unless told otherwise. */
function start(options: Partial<CoreTaskOptions & TaskWorld> & { task: CoreTaskOptions['task'] }): Run {
  const log: TaskRecord[] = [], events: MotionEvent[] = [], changes: RenderStateChange[] = []
  const rewards: string[] = [], ends: string[] = [], poses: PoseRecord[] = []
  const core = createCoreTask({
    mover: createFreeMover(), zones: boxZones(hallway.zones!), spawns,
    log: (record) => log.push(record),
    onEvent: (event) => events.push(event),
    renderState: (change) => changes.push(change),
    reward: (amount, { seq, epoch }, trial) =>
      rewards.push(`${seq}/${epoch} trial ${trial} ${JSON.stringify(amount)}`),
    endSession: (reason, { seq, epoch }) => ends.push(`${seq}/${epoch} ${reason}`),
    ...options,
  })
  let seq = 0
  const result: Run = {
    core, log, events, changes, rewards, ends, poses,
    run(count, d) {
      for (let i = 0; i < count; i++) {
        poses.push(core.apply(sample(seq++, d)) as PoseRecord)
      }
      return result
    },
  }
  return result
}

const sample = (seq: number, d: [number, number, number]): DeviceSample =>
  ({ seq, seq_source: 'device', t_dev_us: 1_000_000 + 50_000 * seq, dt_us: 50_000, d })

describe('the example of ADR-0005 (reward at either end, 2 s blank interval)', () => {
  // 20 samples/s, 4 cm each. Forward is -z: the south zone reaches from z = -70 to -100, so the
  // 18th sample of a run (z = -72) is the first inside it; backwards the same at the north end.
  // The agent runs on during the interval, which must not move it.
  const session = () => start({ task: compiled(task(3)) })
    .run(58, [4, 0, 0]).run(58, [-4, 0, 0]).run(40, [4, 0, 0])

  it('gives this log', () => {
    const s = session()
    expect(lines(s.log)).toEqual([
      '0/0 -> run',
      '0/0 trial 1 starts',
      // z = -72 after sample 17, at 1 s + 17 x 50 ms = 1850 ms
      '17/0 enter:endSouth: transition 0',
      '17/0 reward {"durationMs":70} for trial 1',
      '17/0 trial 1 ends: rewarded',
      '17/0 -> interTrial',
      '17/0 display "blank"',
      '17/0 freeze true',
      '17/0 teleport "start"',
      '17/1 timer iti due 3850',
      '17/1 exit:endSouth by teleport: nothing',
      // 2 s later, 40 samples
      '57/1 timer:iti: transition 0',
      '57/1 display "on"',
      '57/1 freeze false',
      '57/1 -> run',
      '57/1 trial 2 starts',
      // samples 58 to 75 run back to z = 72
      '75/1 enter:endNorth: transition 0',
      '75/1 reward {"durationMs":70} for trial 2',
      '75/1 trial 2 ends: rewarded',
      '75/1 -> interTrial',
      '75/1 display "blank"',
      '75/1 freeze true',
      '75/1 teleport "start"',
      '75/2 timer iti due 6750',
      '75/2 exit:endNorth by teleport: nothing',
      '115/2 timer:iti: transition 0',
      '115/2 display "on"',
      '115/2 freeze false',
      '115/2 -> run',
      '115/2 trial 3 starts',
      '133/2 enter:endSouth: transition 0',
      '133/2 reward {"durationMs":70} for trial 3',
      '133/2 trial 3 ends: rewarded',
      '133/2 -> interTrial',
      '133/2 display "blank"',
      '133/2 freeze true',
      '133/2 teleport "start"',
      '133/3 timer iti due 9650',
      '133/3 exit:endSouth by teleport: nothing',
      '133/3 end: maxTrials',
    ])
    for (const { seq, t_dev_us } of s.log) expect(t_dev_us).toBe(1_000_000 + 50_000 * seq)
    expect(s.rewards).toEqual([
      '17/0 trial 1 {"durationMs":70}', '75/1 trial 2 {"durationMs":70}', '133/2 trial 3 {"durationMs":70}',
    ])
    expect(s.ends).toEqual(['133/3 maxTrials'])
    expect(s.core.engine.trials.map(({ start: a, end: b }) => [a.seq, a.epoch, b.seq, b.epoch]))
      .toEqual([[0, 0, 17, 0], [57, 1, 75, 1], [115, 2, 133, 2]])
  })

  it('moves and stops the agent between the samples', () => {
    const { poses, core, events } = session()
    const at = (seq: number) => [poses[seq].epoch, poses[seq].z]
    // the sample that crossed keeps its own pose; the next one is at the start, in the new epoch
    expect([at(16), at(17), at(18), at(57), at(58)]).toEqual([[0, -68], [0, -72], [1, 0], [1, 0], [1, 4]])
    expect(core.stats).toMatchObject({ teleports: 3, frozenSamples: 40 + 40 + 22, samples: 156 })
    // applied seq = triggering seq (ADR-0002 Validation 6), and the teleport's before its zone events
    const freezes = events.flatMap((e) => (e.type === 'params' ? [{ seq: e.seq, ...e.freeze }] : []))
    const all = (frozen: boolean) => ({ fwd: frozen, left: frozen, yaw: frozen })
    expect(freezes).toEqual([[17, true], [57, false], [75, true], [115, false], [133, true]]
      .map(([seq, frozen]) => ({ seq, ...all(frozen as boolean) })))
    expect(events.filter((e) => e.seq === 17).map((e) => [e.type, e.epoch]))
      .toEqual([['zone', 0], ['params', 0], ['teleport', 1], ['zone', 1]])
  })

  it('hands on the render-state changes with their stamps, the light last', () => {
    const { changes } = session()
    expect(changes.slice(0, 4)).toEqual([
      { seq: 17, epoch: 0, t_dev_us: 1_850_000, display: 'blank' },
      { seq: 17, epoch: 0, t_dev_us: 1_850_000, freeze: true },
      { seq: 57, epoch: 1, t_dev_us: 3_850_000, freeze: false },
      { seq: 57, epoch: 1, t_dev_us: 3_850_000, display: 'on' },
    ])
    expect(changes).toHaveLength(10)
  })

  it('lets the render host blank the screen before the agent is moved and show it when it is back', () => {
    const screen = createPresentation({ mode: 'latest', samplePeriodUs: 50_000 })
    const s = start({ task: compiled(task(3)), renderState: (change) => screen.change(change) })
    const shown = Array.from({ length: 80 }, (_, seq) => {
      s.run(1, [4, 0, 0])
      screen.push(s.poses[seq], 50 * seq)
      const { pose, display, frozen } = screen.frame(50 * seq + 1)
      return [pose!.z, display, frozen]
    })
    // black from the sample that crossed: the way back is never seen
    expect(shown.slice(16, 19)).toEqual([[-68, 'on', false], [-72, 'blank', true], [0, 'blank', true]])
    expect(shown.slice(56, 59)).toEqual([[0, 'blank', true], [0, 'on', false], [-4, 'on', false]])
    expect(screen.late).toBe(0)
  })

  it('goes on moving the agent after the end, without the task', () => {
    const s = session()
    const length = s.log.length
    s.core.setParams({ cmd_id: 99, apply_seq: 0, freeze: { fwd: false } })
    s.run(30, [4, 0, 0])
    expect(s.poses.at(-1)!.z).toBe(-120)
    expect(s.events.at(-1)).toMatchObject({ type: 'zone', zone: 'endSouth', edge: 'exit' })
    expect(s.log).toHaveLength(length)
  })
})

describe('the hallway with its walls (Rapier, the hover mover and the zone sensor)', () => {
  const IDENTITY: Quat = [0, 0, 0, 1]
  const half = (size: Vec3) => size.map((s) => s / 2) as Vec3
  let manifest: ColliderManifest

  beforeAll(async () => {
    await RAPIER.init()
    const parts = partition({
      solids: hallway.objects.map((node) => {
        if (node.type !== 'box') throw new Error('the example has boxes only')
        return { id: node.id, halfExtents: half(node.size), translation: node.position!, rotation: IDENTITY }
      }),
      zones: Object.entries(hallway.zones!).map(([id, zone]) => ({
        id, zone: id, tags: [], shape: { kind: 'cuboid' as const, halfExtents: half(zone.size) },
        translation: zone.position, rotation: IDENTITY, enabled: true, sources: [id],
      })),
    })
    const motion = { gravity: -981, fall: hallway.fall }
    manifest = buildManifest(parts, { rapierVersion: RAPIER.version(), motion })
  })

  /** The animal: runs mostly forward at up to 80 cm/s, drifts, turns and now and then turns round. */
  function animal(samples: number): DeviceSample[] {
    const random = createSplitMix64(1005)
    let turn = 0
    return Array.from({ length: samples }, (_, seq) => {
      if (random.below(400) === 0) turn = 60
      const dyaw = turn > 0 ? Math.PI / 60 : random.uniform(-0.02, 0.02)
      if (turn > 0) turn--
      return {
        seq, seq_source: 'device', t_dev_us: 5_000_000 + 4000 * seq, dt_us: 4000,
        d: [random.uniform(0, 0.32), random.uniform(-0.05, 0.05), dyaw],
      }
    })
  }

  /** Calls `each` for every sample of the session, in order, when it likes. */
  type Delivery = (each: (one: DeviceSample) => void) => Promise<void> | void

  async function session(samples: DeviceSample[], deliver: Delivery) {
    const world = instantiate(RAPIER, manifest)
    try {
      const mover = createHoverMover(RAPIER, world.world, { x: 0, z: 0, feetY: 0, ...manifest.motion! })
      const s = start({ task: compiled(task(6)), mover, zones: createZones(RAPIER, world) })
      await deliver((one) => { s.poses.push(s.core.apply(one) as PoseRecord) })
      expect(s.poses).toHaveLength(samples.length)
      return s
    } finally {
      world.world.free()
    }
  }

  it('runs the same task: rewards at the ends, back to the start, no guard undo', async () => {
    const samples = animal(12_000)
    const s = await session(samples, (each) => samples.forEach(each))
    expect(s.core.engine.ended).toBe('maxTrials')
    expect(s.rewards).toHaveLength(6)
    expect(s.core.stats.teleports).toBe(6)
    expect(s.events.some((e) => e.type === 'guard_undo' || e.type === 'fall_start')).toBe(false)
    const crossings = s.log.flatMap((r) => (r.type === 'event' && r.cause === 'move' ? [r] : []))
    expect(new Set(crossings.map((r) => r.event))).toEqual(new Set(['enter:endNorth', 'enter:endSouth']))
    const last = crossings.at(-1)!.seq
    for (const { seq } of crossings) {
      // the reward and the end of the trial belong to the sample that crossed, the next is at the start
      expect(Math.abs(s.poses[seq].z)).toBeGreaterThan(70)
      expect(Math.abs(s.poses[seq].z)).toBeLessThan(70.4)
      expect([s.poses[seq + 1].x, s.poses[seq + 1].z, s.poses[seq + 1].yaw]).toEqual([0, 0, 0])
      expect(s.poses[seq + 1].epoch).toBe(s.poses[seq].epoch + 1)
      expect(s.log.filter((r) => r.seq === seq).map((r) => r.type)).toEqual([
        'event', 'action', 'trial', 'state', 'action', 'action', 'action', 'timer', 'event',
        ...(seq === last ? ['end'] : []),
      ])
    }
    // the interval is 500 samples of 4 ms, whatever the display does
    const { trials } = s.core.engine
    expect(trials.slice(1).map((trial, i) => trial.start.seq - trials[i].end.seq)).toEqual(Array(5).fill(500))
  })

  it('gives one log and one path however the samples arrive (ADR-0002 Validation 1)', async () => {
    const samples = animal(8000)
    const whole = await session(samples, (each) => samples.forEach(each))
    expect(whole.rewards.length).toBeGreaterThan(2)
    const pause = () => new Promise<void>((resolve) => { setImmediate(resolve) })
    /** Batches of what has arrived at each frame; a frame takes `frame(n)` ms. */
    const frames = (frame: (n: number) => number): Delivery => async (each) => {
      let now = 0, i = 0
      for (let n = 0; i < samples.length; n++) {
        now += frame(n)
        while (i < samples.length && 4 * i < now) each(samples[i++])
        await pause()
      }
    }
    const schedules: Record<string, Delivery> = {
      'one by one': async (each) => {
        for (const [i, one] of samples.entries()) {
          each(one)
          if (i % 20 === 0) await pause()
        }
      },
      '60 Hz': frames(() => 1000 / 60),
      '144 Hz with long frames': frames((n) => (n % 50 === 0 ? 100 : 1000 / 144)),
      'a stall of 2 s': frames((n) => (n === 90 ? 2000 : 1000 / 75)),
    }
    for (const [name, deliver] of Object.entries(schedules)) {
      const other = await session(samples, deliver)
      expect(JSON.stringify(other.log), name).toBe(JSON.stringify(whole.log))
      expect(JSON.stringify(other.poses), name).toBe(JSON.stringify(whole.poses))
      expect(JSON.stringify(other.events), name).toBe(JSON.stringify(whole.events))
    }
  })
})

describe('what a task does to the agent', () => {
  it('puts it on the spawn, at its height and heading', () => {
    const away = machine({ s: { on: { 'enter:endSouth': stay(teleport('deck')) } } })
    const s = start({ task: compiled(away), spawns: { deck: { position: [3, 7, -20], yaw: Math.PI / 2 } } })
    s.run(19, [4, 0, 0])
    expect(s.poses.at(-1)).toMatchObject({ epoch: 1, feetY: 7, yaw: Math.PI / 2, z: -20 })
    // heading pi / 2 looks down -x (ADR-0001 R1)
    expect(s.poses.at(-1)!.x).toBeCloseTo(3 - 4, 12)
  })

  it('refuses a task that teleports to a spawn the world does not have', () => {
    expect(() => start({ task: compiled(task(1)), spawns: {} })).toThrow(/no world has a spawn 'start'/)
    // also one in a transition that would never be taken
    const hidden = machine({ s: { always: [when({ any: [] }, stay(teleport('constructor')))] } })
    expect(() => start({ task: compiled(hidden) })).toThrow(/no world has a spawn 'constructor'/)
  })
})

describe('what an operator has done between two samples', () => {
  const by = { source: 'operator' } as const

  it('takes effect with the next one, as when the task does it', async () => {
    const s = start({ task: compiled(task(5)) }).run(10, [4, 0, 0])
    expect(await s.core.perform(teleport('start'), by)).toEqual({ seq: 9 })
    s.run(2, [4, 0, 0])
    expect(await s.core.perform(stop, by)).toEqual({ seq: 11 })
    s.run(3, [4, 0, 0])
    void s.core.perform(move, by)
    s.run(1, [4, 0, 0])
    // the last pose before the teleport keeps its place and its epoch
    expect(s.poses.slice(8).map(({ epoch, z }) => [epoch, z]))
      .toEqual([[0, -36], [0, -40], [1, -4], [1, -8], [1, -8], [1, -8], [1, -8], [1, -12]])
    expect(s.core.stats).toMatchObject({ teleports: 1, frozenSamples: 3 })
    expect(lines(s.log).slice(2)).toEqual([
      '9/0 teleport "start" (operator)', '11/1 freeze true (operator)', '14/1 freeze false (operator)',
    ])
  })

  it('is told to the render host and the valve at once, with the stamp of the last sample', () => {
    const s = start({ task: compiled(task(5)) }).run(3, [1, 0, 0])
    for (const action of [blank, stop, reward, move, show]) void s.core.perform(action, by)
    const at = { seq: 2, epoch: 0, t_dev_us: 1_100_000 }
    expect(s.changes).toEqual([
      { ...at, display: 'blank' }, { ...at, freeze: true }, { ...at, freeze: false }, { ...at, display: 'on' },
    ])
    expect(s.rewards).toEqual(['2/0 trial 1 {"durationMs":70}'])
  })

  it('outlasts what the task does meanwhile: the interval lets nobody go whom the operator holds', () => {
    // into the south zone at sample 17, and 40 samples later the task shows the world and lets the agent run
    const s = start({ task: compiled(task(5)) }).run(20, [4, 0, 0])
    void s.core.perform(stop, by)
    void s.core.perform(blank, by)
    s.run(60, [4, 0, 0])
    expect(s.core.engine.state).toBe('run')
    expect(s.poses.at(-1)).toMatchObject({ epoch: 1, z: 0 })
    const told = () => s.changes.map(({ seq, display, freeze }) => [seq, display ?? freeze])
    expect(told()).toEqual([[17, 'blank'], [17, true]])
    void s.core.perform(show, by)
    void s.core.perform(move, by)
    s.run(1, [4, 0, 0])
    expect(told().slice(2)).toEqual([[79, 'on'], [79, false]])
    expect(s.poses.at(-1)!.z).toBe(-4)
  })

  it('is refused where there is no place for the agent', async () => {
    const s = start({
      task: compiled(task(5)), spawns: { ...spawns, wall: { position: [0, 0, 99], yaw: 0 } },
      blocked: { wall: 'There is a wall.' },
    }).run(2, [1, 0, 0])
    const { length } = s.log
    for (const action of [teleport('wall'), goTo({ world: 'world', spawn: 'wall' })]) {
      expect(await s.core.perform(action, by)).toEqual({ refused: 'There is a wall.' })
    }
    expect(await s.core.perform(teleport('constructor'), by))
      .toEqual({ refused: 'The world "world" has no spawn "constructor".' })
    s.run(1, [1, 0, 0])
    expect([s.log.length, s.poses.at(-1)!.z, s.core.epoch, s.core.engine.ended]).toEqual([length, -3, 0, null])
  })

  it('is no business of a callback: nothing can be done in the middle of a sample', () => {
    let core: CoreTask | null = null
    const thrown: unknown[] = []
    const tries = () => {
      try {
        void core!.perform(stop, by)
      } catch (error) {
        thrown.push((error as Error).message)
      }
    }
    const s = start({ task: compiled(task(5)), onEvent: tries, log: tries })
    core = s.core
    s.run(18, [4, 0, 0])
    expect(thrown.length).toBeGreaterThan(5)
    expect(new Set(thrown)).toEqual(new Set(['perform() was called while the core was applying a sample']))
    expect(s.core.engine.frozen).toBe(true) // by the task itself
  })
})

describe('the spawns that a task can put the agent on', () => {
  const at: TaskWorld['spawns'][string] = { position: [0, 0, 0], yaw: 0 }
  const worlds = { a: { spawns: { start: at, door: at } }, b: { spawns: { start: at, door: at, back: at } } }
  const used = (...actions: Action[]) => {
    const states = { s: { entry: actions.slice(0, 1), on: { 'enter:x': go('t', ...actions.slice(1)) } }, t: {} }
    const facts = { worlds: { a: {}, b: {} }, initialWorld: 'a' }
    return usedSpawns(compiled(machine(states, { variables: { to: { initial: 'a' } } }), facts), worlds)
      .map(({ world, spawn }) => `${world}/${spawn}`)
  }

  it('are those of a switch in its own world, and in any if its world is only known when it is read', () => {
    expect(used(goTo('b'))).toEqual(['b/start'])
    expect(used(goTo({ world: 'a', spawn: 'door' }), goTo('b'))).toEqual(['a/door', 'b/start'])
    expect(used(goTo({ world: { var: 'to' }, spawn: 'door' }))).toEqual(['a/door', 'b/door'])
  })

  it('are those of a teleport in every world that has one of that name, each once', () => {
    expect(used(teleport('door'), teleport('back'))).toEqual(['a/door', 'b/door', 'b/back'])
    expect(used(teleport('start'), goTo('b'))).toEqual(['a/start', 'b/start'])
    expect(used({ freeze: true })).toEqual([])
  })
})

describe('the core task is a motion core', () => {
  it('passes on what the core gives, and takes the caller\'s own commands', () => {
    const s = start({ task: compiled(task(5)), yaw: 0.5, gain: { fwd: 2 }, epoch: 7 })
    const { yaw, epoch, lastSeq, gain, pending } = s.core
    expect([yaw, epoch, lastSeq, gain.fwd, pending]).toEqual([0.5, 7, null, 2, 0])
    s.run(2, [1, 0, 0])
    expect(s.poses[1]).toMatchObject({ seq: 1, epoch: 7 })
    expect(Math.hypot(s.poses[1].x, s.poses[1].z)).toBeCloseTo(4, 12)
    s.core.setParams({ cmd_id: 1, apply_seq: 5, freeze: { yaw: true } })
    expect([s.core.lastSeq, s.core.pending, s.core.freeze.yaw]).toEqual([1, 1, false])
    // a sample that is not after the last one moves nothing and runs nothing
    const length = s.log.length
    expect(s.core.apply(sample(1, [50, 0, 0]))).toBeNull()
    expect([s.log.length, s.core.stats.seqRegressions]).toEqual([length, 1])
  })

  it('logs the caller\'s teleports as such: the task is not told', () => {
    const s = start({ task: compiled(task(5)) })
    // placed at the start of the session: the zone it starts in is entered by teleport
    s.core.teleport({ x: 0, z: -80, cause: 'start' })
    s.run(1, [0, 0, 0])
    expect(lines(s.log)).toEqual([
      '0/1 -> run', '0/1 trial 1 starts', '0/1 enter:endSouth by teleport: nothing',
    ])
    // an operator's reset in the middle of a trial
    s.core.teleport({ x: 0, z: 0 })
    expect(lines(s.log.slice(3))).toEqual(['0/2 exit:endSouth by teleport: nothing'])
    // the way back is the animal's own again
    s.run(18, [4, 0, 0])
    expect(s.rewards).toEqual(['18/2 trial 1 {"durationMs":70}'])
  })

  it('counts a zone the agent starts in as entered at the first sample if it was not placed there', () => {
    const s = start({ task: compiled(task(5)), mover: createFreeMover({ z: -80 }) }).run(1, [0, 0, 0])
    expect(s.rewards).toEqual(['0/0 trial 1 {"durationMs":70}'])
  })

  it('can take the core\'s place in the motion worker\'s link (plan item TS-14)', () => {
    const rt = mockRuntime()
    const toHost: ToRenderHost[] = []
    let core: CoreTask | null = null
    const link = createMotionLink({
      url: 'ws://127.0.0.1:52011', session: SESSION,
      client: { impl: 'test', version: '1' }, versions: { three: '0.169.0' },
      createCore: (epoch, onEvent) => (core = createCoreTask({
        mover: createFreeMover(), zones: boxZones(hallway.zones!), epoch, onEvent,
        task: compiled(task(3)), spawns, log: () => {},
        renderState: (change) => toHost.push({ type: 'render_state', change }),
      })),
      postToHost: (message) => toHost.push(message), postStatus: () => {}, env: rt.env,
    })
    link.start()
    rt.open()
    rt.deliver(welcome({ epoch: 4 }))
    rt.deliver(sampleBatch(Array.from({ length: 60 }, (_, seq) =>
      ({ seq, t_dev_us: 1_000_000 + 50_000 * seq, dt_us: 50_000, d: [4, 0, 0], raw: [0], flags: 0, gap: 0 }))))
    link.stop()
    expect(link.state).toBe('stopped')
    expect(core!.engine.trials).toHaveLength(1)
    // the runtime gets the crossing, the teleport and the exit it caused, in this order, all valid
    for (const message of rt.sent) expect(linkErrors(message), JSON.stringify(message)).toEqual([])
    const events = rt.sent.filter((m) => m.type === 'event').map(({ data }) => data)
    expect(events.map((e) => [e.kind, e.seq, e.epoch, e.cause])).toEqual([
      ['zone', 17, 4, 'move'], ['teleport_applied', 17, 5, undefined], ['zone', 17, 5, 'teleport'],
    ])
    expect(rt.sent.filter((m) => m.type === 'pose.batch').flatMap((m) => m.data.poses)).toHaveLength(60)
    // the changes come with the pose of their sample
    expect(toHost.flatMap((m) => (m.type === 'render_state' ? [[m.change.seq, m.change.epoch]] : [])))
      .toEqual([[17, 4], [17, 4], [57, 5], [57, 5]])
  })

  it('leaves the agent where it is when a malformed sample throws, and the task with it', () => {
    const s = start({ task: compiled(task(5)) }).run(17, [4, 0, 0])
    const length = s.log.length
    expect(() => s.core.apply({ ...sample(17, [4, 0, 0]), dt_us: 0 })).toThrow(TypeError)
    expect(s.log).toHaveLength(length)
    s.core.apply(sample(17, [4, 0, 0]))
    expect(s.rewards).toHaveLength(1)
  })
})

describe('resuming (ADR-0002, Rig runtime)', () => {
  it('goes on with the next trial on a new core, with the screen and the freeze as they were', () => {
    const first = start({ task: compiled(task(3)) }).run(30, [4, 0, 0]) // in the interval after trial 1
    const snapshot = JSON.parse(JSON.stringify(first.core.engine.snapshot()))
    const again = start({ task: compiled(task(3)), resume: snapshot, epoch: 1 })
    // the restarted worker's samples go on where the lost one's ended
    for (let seq = 30; seq < 58; seq++) again.poses.push(again.core.apply(sample(seq, [4, 0, 0])) as PoseRecord)
    expect(lines(again.log)).toEqual([
      '30/1 display "blank"', '30/1 freeze true', '30/1 -> interTrial (resumed)',
      '57/1 timer:iti: transition 0', '57/1 display "on"', '57/1 freeze false', '57/1 -> run',
      '57/1 trial 2 starts',
    ])
    expect(again.changes.slice(0, 2)).toMatchObject([{ seq: 30, display: 'blank' }, { seq: 30, freeze: true }])
    // the first sample came before the task could stop the agent again
    expect(again.poses[0].z).toBe(-4)
    expect(again.poses.at(-1)!.z).toBe(-4)
  })
})

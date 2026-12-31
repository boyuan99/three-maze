// Several worlds under one motion core (src/task/coreTask.ts, worlds.ts; ADR-0005, Amendment 2026-12-24):
// the agent goes on with the mover and the zones of the world it is in, no pose is of one world with
// the place of another, and whole sessions with three worlds are the same for the same samples, also with an
// operator who sends the agent about.
import { readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type { CompiledTask, CompileResult } from '../../../src/compiler/ir.ts'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import type { Action, Id, State, SwitchWorld, Zone } from '../../../src/experiment/types.ts'
import { createFreeMover } from '../../../src/motion/core.ts'
import type { DeviceSample, MotionEvent, PoseRecord } from '../../../src/motion/core.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import { createZones } from '../../../src/motion/zones.ts'
import { createPresentation } from '../../../src/render/presentation.ts'
import { createCoreTask } from '../../../src/task/coreTask.ts'
import type { CoreTask, CoreTaskOptions, TaskRenderChange, TaskWorld } from '../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'
import { createWorldChanger } from '../../../src/task/worlds.ts'
import {
  beginTrial, boxZones, change, compiled, endSession, endTrial, go, goTo, lines, machine, move, reward, set,
  start, stay, stop, teleport, when,
} from './harness.ts'

const zone = (x: number, z: number, size = 10): Zone => ({ position: [x, 5, z], size: [size, 10, size] })
const flat = (zones: Record<Id, Zone>, spawns: TaskWorld['spawns']): TaskWorld =>
  ({ mover: createFreeMover(), zones: boxZones(zones), spawns })

interface Run {
  core: CoreTask
  log: TaskRecord[]
  events: MotionEvent[]
  changes: TaskRenderChange[]
  /** Every pose with the world it was walked in. */
  poses: Array<PoseRecord & { world: Id }>
  step(...d: [number, number, number]): Run
}

type Options = Pick<CoreTaskOptions, 'task' | 'resume'> & { worlds: Record<Id, TaskWorld>, initialWorld: Id }

function begin(options: Options): Run {
  const log: TaskRecord[] = [], events: MotionEvent[] = [], changes: TaskRenderChange[] = []
  const core = createCoreTask({
    ...options, log: (record) => log.push(record), onEvent: (event) => events.push(event),
    renderState: (made) => changes.push(made),
  })
  let seq = 0
  const run: Run = {
    core, log, events, changes, poses: [],
    step(...d) {
      const { world } = core
      const sample: DeviceSample =
        { seq, seq_source: 'device', t_dev_us: seq * 50_000, dt_us: 50_000, d }
      run.poses.push({ ...core.apply(sample)!, world })
      seq++
      return run
    },
  }
  return run
}

describe('a switch', () => {
  const facts = { worlds: { a: {}, b: {} }, initialWorld: 'a' }
  /** World a has its zones ahead and at the start, b other zones of the same names and one of its own. */
  const worlds = () => ({
    a: flat({ goal: zone(0, -20), home: zone(0, 0) }, { start: { position: [0, 0, 0], yaw: 0 } }),
    b: flat({ goal: zone(100, 50), home: zone(0, -20), lake: zone(100, 50, 30) },
      { start: { position: [0, 0, 0], yaw: 0 }, door: { position: [100, 7, 50], yaw: Math.PI / 2 } }),
  })
  const task = compiled(machine({
    s: {
      on: {
        'enter:goal': stay(goTo({ world: 'b', spawn: 'door' })), 'exit:lake': stay(goTo('a')),
        'enter:lake': stay(reward),
      },
    },
  }), facts)

  it('moves the agent on in the other world, from its spawn, by its zones', () => {
    const run = begin({ task, worlds: worlds(), initialWorld: 'a' }).step(5, 0, 0).step(5, 0, 0)
    expect(run.core.world).toBe('a')
    run.step(5, 0, 0)
    expect(run.core.world).toBe('b')
    // the sample that crossed has its own pose in the old world; the next one is the first of the new
    run.step(0, 0, 0).step(5, 0, 0)
    const rounded = run.poses.map(({ world, epoch, x, feetY, z }) =>
      [world, epoch, ...[x, feetY, z].map((v) => Math.round(v) + 0)])
    expect(rounded).toEqual([
      ['a', 0, 0, 0, -5], ['a', 0, 0, 0, -10], ['a', 0, 0, 0, -15], ['b', 1, 100, 7, 50], ['b', 1, 95, 7, 50],
    ])
    expect(lines(run.log)).toEqual([
      '0/0 -> s', '0/0 enter:home: nothing', '1/0 exit:home: nothing', '2/0 enter:goal: transition 0',
      '2/0 a -> b at door, cut',
      // left in a, then entered in b, although the two are called alike
      '2/1 exit:goal by switch: nothing', '2/1 enter:goal by switch: nothing',
      '2/1 enter:lake by switch: nothing',
      '2/1 world:switched: nothing',
    ])
    expect(run.changes).toEqual([
      { seq: 2, epoch: 1, t_dev_us: 100_000, world: 'b', transition: { type: 'cut' } },
    ])
  })

  it('back to a world begins there afresh: no zone is left or entered that was not', () => {
    const run = begin({ task, worlds: worlds(), initialWorld: 'a' })
    // through the goal of a into the lake of b, out of it on the far side and so back to a, twice
    for (let round = 0; round < 2; round++) for (let i = 0; i < 7; i++) run.step(5, 0, 0)
    const crossed = run.log.flatMap((r) =>
      (r.type === 'event' && r.cause ? [`${r.seq} ${r.event} ${r.cause}`] : []))
    expect(crossed).toEqual([
      '0 enter:home move', '1 exit:home move', '2 enter:goal move',
      '2 exit:goal world_switch', '2 enter:goal world_switch', '2 enter:lake world_switch',
      '4 exit:goal move', '6 exit:lake move', '6 enter:home world_switch',
      '8 exit:home move', '9 enter:goal move',
      '9 exit:goal world_switch', '9 enter:goal world_switch', '9 enter:lake world_switch',
      '11 exit:goal move', '13 exit:lake move', '13 enter:home world_switch',
    ])
    expect(run.core.epoch).toBe(4)
    expect(run.core.stats.teleports).toBe(4)
  })

  it('is refused before the session if its world or spawn is not there', () => {
    const to = (world: Id, spawn: Id) => () => {
      const task = compiled(machine({ s: { exit: [goTo({ world, spawn })] } }), facts)
      return begin({ task, worlds: worlds(), initialWorld: 'a' })
    }
    expect(to('b', 'door')).not.toThrow()
    expect(to('a', 'door')).toThrow("the world 'a' has no spawn 'door', which the task needs")
    const { b, ...rest } = worlds()
    expect(() => begin({ task, worlds: rest, initialWorld: 'a' }))
      .toThrow("there is no world 'b', which the task needs")
    expect(() => begin({ task, worlds: { b }, initialWorld: 'a' })).toThrow(/no world 'a'/)
  })

  it('stops the task, which says why, if that shows only when it runs', () => {
    const why = 'The task goes to the spawn "door", which the world "a" does not have.'
    const last = ({ log }: Run) =>
      log.slice(-2).map(record => [record.type, 'message' in record ? record.message : ''])
    // what only a variable says is found when it is read
    const read = compiled(machine({ s: { entry: [goTo({ world: { var: 'to' }, spawn: 'door' })] } },
      { variables: { to: { initial: 'a' } } }), facts)
    const run = begin({ task: read, worlds: worlds(), initialWorld: 'b' }).step(0, 0, 0)
    expect([run.core.engine.ended, run.core.world, last(run)]).toEqual(['fault', 'b', [['fault', why], ['end', '']]])
    // and a teleport is one within the world the agent is in, into which an operator may have put it
    const back = compiled(
      machine({ s: { entry: [start('t', 0.05)], on: { 'timer:t': stay(teleport('door')) } } }), facts)
    const put = begin({ task: back, worlds: worlds(), initialWorld: 'b' }).step(0, 0, 0)
    put.core.teleport({ world: 'a', x: 1, z: 1 })
    put.step(0, 0, 0)
    expect([put.core.engine.ended, last(put)]).toEqual(['fault', [['fault', why], ['end', '']]])
    // the agent stands where it stood, and can still be walked about
    expect(put.step(1, 0, 0).poses.at(-1)).toMatchObject({ world: 'a', x: 1, z: 0 })
  })
})

describe('a transition', () => {
  const crossing = (motion: 'freeze' | 'continue') => begin({
    task: compiled(machine({
      s: { on: { 'enter:goal': go('wait',
        goTo({ world: 'b', transition: { type: 'fade', duration: 0.5, motion } })) } },
      wait: { on: { 'world:switched': go('run') } },
      run: { on: { 'enter:goal': stay(teleport('door')) } },
    }), { worlds: { a: {}, b: {} } }),
    worlds: {
      a: flat({ goal: zone(0, -20) }, { start: { position: [0, 0, 0], yaw: 0 } }),
      b: flat({ goal: zone(0, -40) },
        { start: { position: [0, 0, 0], yaw: 0 }, door: { position: [9, 0, 9], yaw: 0 } }),
    },
    initialWorld: 'a',
  })

  it('holds the agent on the new spawn until it is over, turning included', () => {
    const run = crossing('freeze').step(5, 0, 0).step(5, 0, 0).step(5, 0, 0)
    for (let i = 0; i < 12; i++) run.step(5, 1, 0.1)
    const { seq } = run.log.find((r) => r.type === 'world')!
    const held = run.poses.filter((pose) => pose.epoch === 1 && pose.seq <= seq + 10)
    expect(held).toHaveLength(10)
    for (const { x, z, yaw, world } of held) expect([x + 0, z + 0, yaw, world]).toEqual([0, 0, 0, 'b'])
    // half a second is ten samples: the sample at which it ends still belongs to it, the next one moves
    expect(run.poses[seq + 11]!.z).toBeLessThan(-4)
    expect(run.core.stats.frozenSamples).toBe(10)
    // what is new about the worlds comes when the sample is over
    expect(run.changes).toEqual([
      { seq, epoch: 1, t_dev_us: seq * 50_000, freeze: true },
      { seq, epoch: 1, t_dev_us: seq * 50_000, world: 'b',
        transition: { type: 'fade', duration: 0.5, color: '#000000', motion: 'freeze' } },
      { seq: seq + 10, epoch: 1, t_dev_us: (seq + 10) * 50_000, freeze: false },
      { seq: seq + 10, epoch: 1, t_dev_us: (seq + 10) * 50_000, world: 'b', transition: null },
    ])
  })

  it('lets it run on in the new world if it says so', () => {
    const run = crossing('continue')
    for (let i = 0; i < 9; i++) run.step(5, 0, 0)
    expect(run.poses.map(({ world, z }) => `${world} ${z}`)).toEqual([
      'a -5', 'a -10', 'a -15', 'b -5', 'b -10', 'b -15', 'b -20', 'b -25', 'b -30',
    ])
    expect(run.changes.some((made) => 'freeze' in made)).toBe(false)
    // the zone it enters meanwhile is the new world's, and the state that waits for the end does not hear it
    for (let i = 0; i < 4; i++) run.step(5, 0, 0)
    const events = run.log.filter((r) => r.type === 'event' && r.cause !== 'world_switch')
    expect(lines(events)).toEqual([
      '2/0 enter:goal: transition 0', '9/1 enter:goal: nothing', '12/1 exit:goal: nothing',
      '12/1 world:switched: transition 0',
    ])
  })
})

describe('what the render host is told of the worlds', () => {
  const blank = (world: Id, duration = 0.1): SwitchWorld => ({ world, transition: { type: 'blank', duration } })
  /** Goes to b when the session begins; `next`: what the task does at the event, or at a timer of 50 ms. */
  const told = (next: State['on'], ...first: Action[]) => {
    const run = begin({
      task: compiled(machine({ s: { entry: [...first, start('t', 0.05), start('late', 0.1)], on: next } },
        { variables: { n: { initial: 0 } } }), { worlds: { a: {}, b: {}, c: {} }, initialWorld: 'a' }),
      worlds: Object.fromEntries(['a', 'b', 'c'].map((id) =>
        [id, flat({}, { start: { position: [0, 0, 0], yaw: 0 } })])),
      initialWorld: 'a',
    })
    for (let i = 0; i < 6; i++) run.step(0, 0, 0)
    return run.changes.flatMap(({ seq, epoch, world, transition }) =>
      (transition === undefined ? [] : [`${seq}/${epoch} ${world} ${transition?.type ?? 'is seen'}`]))
  }

  it('is a switch, and the end of its transition', () => {
    expect(told({}, goTo(blank('b')))).toEqual(['0/1 b blank', '2/1 b is seen'])
    expect(told({}, goTo('b'))).toEqual(['0/1 b cut'])
  })

  it('is not that a world can be seen that the task has left again', () => {
    // while the transition runs, at the sample at which it ends, and by a timer that is due there as well
    expect(told({ 'timer:t': stay(goTo('c')) }, goTo(blank('b')))).toEqual(['0/1 b blank', '1/2 c cut'])
    expect(told({ 'world:switched': [when({ var: 'n', eq: 0 }, stay(set({ n: 1 }), goTo('c')))] },
      goTo(blank('b')))).toEqual(['0/1 b blank', '2/2 c cut'])
    expect(told({ 'timer:late': stay(goTo(blank('c'))) }, goTo(blank('b'))))
      .toEqual(['0/1 b blank', '2/2 c blank', '4/2 c is seen'])
    // of two at one sample, the last
    expect(told({}, goTo(blank('b')), goTo('c'))).toEqual(['0/2 c cut'])
    expect(told({ 'world:switched': [when({ var: 'n', eq: 0 }, stay(set({ n: 1 }), goTo(blank('c'))))] },
      goTo('b'))).toEqual(['0/2 c blank', '2/2 c is seen'])
  })

  it('comes before the end of the session, at whose sample a transition may end as well', () => {
    const told: string[] = []
    const world = () => flat({}, { start: { position: [0, 0, 0], yaw: 0 } })
    const core = createCoreTask({
      task: compiled(machine({ s: { entry: [goTo(blank('b'))], on: { 'world:switched': stay(endSession) } } }),
        { worlds: { a: {}, b: {} }, initialWorld: 'a' }),
      worlds: { a: world(), b: world() }, initialWorld: 'a', log() {},
      renderState: ({ transition }) => { if (transition === null) told.push('is seen') },
      endSession: (reason) => told.push(reason),
    })
    for (let seq = 0; seq < 4; seq++) {
      core.apply({ seq, seq_source: 'device', t_dev_us: seq * 50_000, dt_us: 50_000, d: [0, 0, 0] })
    }
    expect(told).toEqual(['is seen', 'endSession'])
  })
})

describe('an operator', () => {
  const by = { source: 'operator' } as const
  const waits = () => begin({
    task: compiled(machine({ s: {} }), { worlds: { a: {}, b: {} }, initialWorld: 'a' }),
    worlds: {
      a: flat({ goal: zone(0, -20) }, { start: { position: [0, 0, 0], yaw: 0 } }),
      b: flat({ goal: zone(0, 0) },
        { start: { position: [0, 0, 50], yaw: 0 }, door: { position: [9, 0, 0], yaw: 1 } }),
    },
    initialWorld: 'a',
  })

  it('sends the agent to another world between two samples, by its zones and its mover', async () => {
    const run = waits().step(5, 0, 0).step(5, 0, 0).step(5, 0, 0)
    expect(await run.core.perform(goTo({ world: 'b', spawn: 'door' }), by)).toEqual({ seq: 2 })
    expect([run.core.world, run.core.epoch]).toEqual(['b', 1])
    expect(run.changes)
      .toEqual([{ seq: 2, epoch: 1, t_dev_us: 100_000, world: 'b', transition: { type: 'cut' } }])
    run.step(0, 0, 0)
    expect(run.poses.at(-1)).toMatchObject({ world: 'b', epoch: 1, x: 9, z: 0, yaw: 1 })
    expect(lines(run.log).slice(2)).toEqual([
      '2/0 a -> b at door, cut (operator)', '2/1 exit:goal by switch: nothing (operator)',
      '2/1 world:switched: nothing (operator)',
    ])
    // the spawns are those of the world that it is in by now
    expect(await run.core.perform(teleport('door'), by)).toEqual({ seq: 3 })
    void run.core.perform(goTo('a'), by)
    expect(await run.core.perform(teleport('door'), by))
      .toEqual({ refused: 'The world "a" has no spawn "door".' })
  })

  it('comes after frames have shown the last sample: none shows one world with a pose of the other', () => {
    const shown = (action: Action) => {
      const screen = createPresentation({ mode: 'latest', samplePeriodUs: 50_000 })
      screen.startIn('a')
      const run = waits()
      let told = 0
      const frame = (ms: number) => {
        for (; told < run.changes.length; told++) screen.change(run.changes[told]!)
        const { pose, world, color, colorShare } = screen.frame(ms)
        return `${world} ${Math.round(pose!.z)}${color ? ` ${Math.round(colorShare * 100)} %` : ''}`
      }
      const frames: string[] = []
      for (let i = 0; i < 6; i++) {
        run.step(5, 0, 0)
        screen.push(run.poses.at(-1)!, 50 * i)
        frames.push(frame(50 * i + 10))
        if (i === 1) void run.core.perform(action, by)
        frames.push(frame(50 * i + 30))
      }
      return frames
    }
    // in a at -5 and -10; in b, whose spawn is at 50, from the first sample after it
    expect(shown(goTo('b'))).toEqual([
      'a -5', 'a -5', 'a -10', 'a -10', 'b 45', 'b 45', 'b 40', 'b 40', 'b 35', 'b 35', 'b 30', 'b 30',
    ])
    const veiled = (type: 'blank' | 'fade') => goTo({ world: 'b', transition: { type, duration: 0.1 } })
    const after = ['b 50 100 %', 'b 50 100 %', 'b 50', 'b 50', 'b 45', 'b 45', 'b 40', 'b 40']
    expect(shown(veiled('blank'))).toEqual(['a -5', 'a -5', 'a -10', 'a -10 100 %', ...after])
    expect(shown(veiled('fade'))).toEqual(['a -5', 'a -5', 'a -10', 'a -10', ...after])
  })
})

describe('the caller', () => {
  const facts = { worlds: { a: { taskParams: { p: 1 } }, b: { taskParams: { p: 2 } } } }
  const worlds = () => ({
    a: flat({ x: zone(0, 0) }, { start: { position: [0, 0, 0], yaw: 0 } }),
    b: flat({ y: zone(0, 0) }, { start: { position: [0, 0, 0], yaw: 0 } }),
  })
  const task = compiled(machine({ s: { on: { 'enter:x': stay(reward), 'enter:y': stay(reward) } } }), facts)

  it('can put the agent into another world, which the task\'s log says and the task is not told', () => {
    const run = begin({ task, worlds: worlds(), initialWorld: 'a' })
    run.core.teleport({ world: 'b', x: 0, z: 0, yaw: 1, cause: 'start' })
    run.step(0, 0, 0)
    expect(lines(run.log)).toEqual(['0/1 put into b', '0/1 -> s', '0/1 enter:y by switch: nothing'])
    const event = run.core.teleport({ world: 'a', x: 0, z: 0 })
    expect(event).toMatchObject({ epoch: 2, x: 0, z: 0 })
    expect(lines(run.log.slice(3)))
      .toEqual(['0/2 put into a', '0/2 exit:y by switch: nothing', '0/2 enter:x by switch: nothing'])
    // within the world it is a teleport like any other
    run.core.teleport({ world: 'a', x: 50, z: 0 })
    expect(lines(run.log.slice(6))).toEqual(['0/3 exit:x by teleport: nothing'])
    expect([run.core.world, run.core.engine.world]).toEqual(['a', 'a'])
    expect(() => run.core.teleport({ world: 'c', x: 0, z: 0 })).toThrow("there is no world 'c'")
    expect(run.core.world).toBe('a')
  })

  it('goes on from a snapshot in the snapshot\'s world', () => {
    const run = begin({ task, worlds: worlds(), initialWorld: 'a' }).step(0, 0, 0)
    run.core.teleport({ world: 'b', x: 0, z: 0 })
    run.step(0, 0, 0)
    const again = begin({ task, worlds: worlds(), initialWorld: 'a', resume: run.core.engine.snapshot() })
    expect(again.core.world).toBe('b')
  })

  it('can give a single world as before, also to a task that begins again in it', () => {
    const only = compiled(machine({ s: { on: { 'enter:goal': stay(goTo('world')) } } }))
    const log: TaskRecord[] = []
    const { start: home } = { start: { position: [0, 0, 0] as [number, number, number], yaw: 0 } }
    const core = createCoreTask({
      task: only, mover: createFreeMover(), zones: boxZones({ goal: zone(0, -10) }), spawns: { start: home },
      log: (record) => log.push(record),
    })
    for (let seq = 0; seq < 3; seq++) {
      core.apply({ seq, seq_source: 'device', t_dev_us: seq, dt_us: 1, d: [3, 0, 0] })
    }
    expect([core.world, core.epoch]).toEqual(['world', 1])
    expect(lines(log).slice(2)).toEqual([
      '1/0 world -> world at start, cut', '1/1 exit:goal by switch: nothing', '1/1 world:switched: nothing',
    ])
  })
})

describe('the zones behind the core', () => {
  it('are those of the current world, and left all together when it changes', () => {
    const calls: string[] = []
    const sensor = (id: string, reports: string[][]) => ({
      update: () => {
        calls.push(id)
        return (reports.shift() ?? []).map(change)
      },
    })
    const mover = createFreeMover()
    const place = createWorldChanger({
      a: { mover, zones: sensor('a', [['enter:q', 'enter:p'], ['exit:p', 'enter:r']]) }, b: { mover },
    }, 'a')
    const names = () => place.zones.update(0, 0, 0).map(({ edge, zone: name }) => `${edge}:${name}`)
    expect(names()).toEqual(['enter:q', 'enter:p'])
    place.enter('b') // a world without zones
    expect(names()).toEqual(['exit:p', 'exit:q'])
    expect(names()).toEqual([])
    place.enter('a')
    // its sensor still had the agent in p and q: what counts is where it is now
    expect(names()).toEqual(['enter:q', 'enter:r'])
    expect(calls).toEqual(['a', 'a'])
    expect(() => place.enter('c')).toThrow("there is no world 'c'")
    expect(place.world).toBe('a')
  })
})

describe('whole sessions with three worlds', () => {
  const IDS = ['a', 'b', 'c'] as const
  /** Goes to a world drawn for the trial through every kind of transition, back and forth. */
  const task: CompiledTask = compiled(machine({
    next: {
      entry: [beginTrial, set({ visits: { add: 1 } })],
      always: [
        when({ factor: 'how', eq: 'cut' }, go('run', goTo({ world: { factor: 'to' }, spawn: 'door' }))),
        when({ factor: 'how', eq: 'blank' },
          go('arrive', goTo({ world: { factor: 'to' }, transition: { type: 'blank', duration: 0.4 } }))),
        ...go('arrive',
          goTo({ world: { factor: 'to' }, transition: { type: 'fade', duration: 3, motion: 'continue' } })),
      ],
    },
    // another switch before the first is over
    arrive: {
      entry: [start('early', { param: 'early' })],
      on: { 'timer:early': stay(goTo('a')), 'world:switched': go('run') },
    },
    run: {
      entry: [start('limit', { param: 'limit' })],
      on: {
        'enter:left': go('next', { reward: { durationMs: { param: 'ms' } } }, endTrial('left')),
        'enter:right': go('next', endTrial('right')),
        'timer:limit': go('next', endTrial('late')),
        'enter:trap': stay(teleport('door')),
      },
    },
  }, {
    variables: { visits: { initial: 0 } },
    trials: {
      seed: 20261224,
      factors: { to: { choice: [...IDS] }, how: { choice: ['cut', 'blank', 'fade'] } },
      blocks: [{ id: 'main', trials: 5000 }],
    },
    record: { perTrial: ['to', 'how', 'ms', 'visits'] },
  }), {
    worlds: Object.fromEntries(IDS.map((id, i) => [id,
      { taskParams: { ms: 10 * (i + 1), limit: 2 + i, early: i + 0.2 } }])),
  })
  const zones: Record<Id, Record<Id, Zone>> = {
    a: { left: zone(-15, -15), right: zone(15, -15), trap: zone(0, -25, 20) },
    b: { left: zone(15, 15), right: zone(-15, 15), trap: zone(0, 25, 20) }, // turned round
    c: { left: zone(0, -25, 20), trap: zone(15, 0) }, // without a zone 'right'
  }
  const spawns: Record<Id, TaskWorld['spawns']> = Object.fromEntries(IDS.map((id, i) => [id, {
    start: { position: [i, 0, 1], yaw: i }, door: { position: [-i, i, 2], yaw: -i },
  }]))

  /** `before`: what somebody does before the first sample; `after`: between each and the next. */
  function session(samples: number, before?: (run: Run) => void, after?: (run: Run, seq: number) => void): Run {
    const run = begin({
      task, worlds: Object.fromEntries(IDS.map((id) => [id, flat(zones[id]!, spawns[id]!)])), initialWorld: 'a',
    })
    before?.(run)
    const random = createSplitMix64(7)
    for (let i = 0; i < samples; i++) {
      run.step(random.uniform(-1, 3), random.uniform(-1, 1), random.uniform(-0.3, 0.3))
      after?.(run, i)
    }
    return run
  }
  const run = session(10_000)

  it('are the same for the same samples and seed', () => {
    const other = session(10_000)
    expect(JSON.stringify(other.log)).toBe(JSON.stringify(run.log))
    expect(JSON.stringify(other.poses)).toBe(JSON.stringify(run.poses))
    expect(JSON.stringify([other.events, other.changes])).toBe(JSON.stringify([run.events, run.changes]))
    // and they are about something: every world, every kind of transition, every outcome
    const switches = run.log.flatMap((r) => (r.type === 'world' ? [r] : []))
    const kinds = new Set(switches.flatMap((r) =>
      (r.edge === 'switch' ? [`${r.from}${r.to} ${r.transition.type}`] : [])))
    expect(kinds.size).toBeGreaterThan(20) // of 27
    expect(new Set(run.core.engine.trials.map(({ outcome }) => outcome)))
      .toEqual(new Set(['left', 'right', 'late']))
    expect(run.core.engine.ended).toBeNull()
  })

  it('are the same for what an operator does in between, whether it was asked for then or before', () => {
    const actions = [
      goTo('b'), goTo({ world: 'c', spawn: 'door', transition: { type: 'blank', duration: 1 } }),
      teleport('door'), stop, move, set({ visits: { add: 10 } }), start('limit', 0.5), endTrial('late'),
      beginTrial, reward,
    ]
    const random = createSplitMix64(8), by = { source: 'operator' } as const
    const asked = Array.from({ length: 300 }, () =>
      ({ seq: random.below(6000), action: actions[random.below(actions.length)]! }))
    const live = session(6000, undefined, ({ core }, seq) => {
      for (const one of asked) if (one.seq === seq) void core.perform(one.action, by)
    })
    const planned = session(6000, ({ core }) => {
      for (const { seq, action } of asked) void core.perform(action, { ...by, applySeq: seq })
    })
    expect(JSON.stringify(live.log)).toBe(JSON.stringify(planned.log))
    expect(JSON.stringify([live.poses, live.events])).toBe(JSON.stringify([planned.poses, planned.events]))
    expect(live.log.filter(({ source }) => source).length).toBeGreaterThan(400)
    // the render host is told of a switch in between at once, and of those of a sample when it is over: what
    // holds from each sample on is the same
    const holds = ({ changes }: Run) => {
      const bySample = new Map<number, TaskRenderChange>()
      for (const change of changes) bySample.set(change.seq!, { ...bySample.get(change.seq!), ...change })
      return [...bySample.values()]
    }
    expect(holds(live)).toEqual(holds(planned))
  })

  it('never show one world with a place of another', () => {
    const worldOf = new Map<number, Id>()
    let last: Run['poses'][number] | null = null
    const inside = (id: Id, { x, feetY, z }: PoseRecord) =>
      boxZones(zones[id]!).update(x, feetY, z).map((c) => c.zone)
    for (const pose of run.poses) {
      const known = worldOf.get(pose.epoch)
      expect(known ?? pose.world).toBe(pose.world)
      worldOf.set(pose.epoch, pose.world)
      // the zones that the core reports for a pose are those of the world it is in
      if (last && last.epoch !== pose.epoch) expect(pose.epoch).toBeGreaterThan(last.epoch)
      last = pose
    }
    for (const { type, ...event } of run.events) {
      if (type !== 'zone') continue
      const { zone: name, edge, epoch, cause } = event as Extract<MotionEvent, { type: 'zone' }>
      if (edge !== 'enter' || cause !== 'move') continue
      const { seq } = event as { seq: number }
      expect(inside(worldOf.get(epoch)!, run.poses[seq]!)).toContain(name)
    }
  })

  it('can be followed from the log alone: the world, the transition, what holds the agent', () => {
    let world: Id = task.initialWorld, due: number | null = null, read = 0
    const other = session(0)
    const random = createSplitMix64(7)
    for (let i = 0; i < 3000; i++) {
      other.step(random.uniform(-1, 3), random.uniform(-1, 1), random.uniform(-0.3, 0.3))
      for (; read < other.log.length; read++) {
        const r = other.log[read]!
        if (r.type === 'world' && r.edge === 'switch') [world, due] = [r.to, r.due_us]
        if (r.type === 'event' && r.event === 'world:switched') due = null
        if (r.type === 'trial' && r.edge === 'start') expect(r.world).toBe(world)
      }
      const { engine } = other.core
      expect([engine.world, other.core.world, engine.transition?.due_us ?? null]).toEqual([world, world, due])
    }
  })

  it('give every trial the parameters of the world it took place in', () => {
    let world: Id = task.initialWorld, ended = 0, elsewhere = 0
    for (const r of run.log) {
      if (r.type === 'world' && r.edge === 'switch') world = r.to
      if (r.type !== 'trial' || r.edge !== 'end') continue
      expect(r.values.ms).toBe(10 * (IDS.indexOf(r.world as 'a') + 1))
      if (world === 'c') expect(r.outcome).not.toBe('right')
      if (world !== r.world) elsewhere++
      ended++
    }
    expect(ended).toBe(run.core.engine.trials.length)
    expect(elsewhere).toBeGreaterThan(10) // in some of them the agent went on to another
    expect(run.core.engine.variables.visits).toBe(ended + 1)
  })

  it('take no more time for a sample than one world does', () => {
    const t0 = performance.now()
    session(10_000)
    // 10 us a sample would still be a five-hundredth of a sample period of 5 ms
    expect(performance.now() - t0).toBeLessThan(1500)
  })
})

describe('the experiment with three contexts, compiled, with walls and floors (Rapier)', () => {
  let result: CompileResult
  beforeAll(async () => {
    await RAPIER.init()
    const text = readFileSync(new URL('../experiment/contexts.experiment.json', import.meta.url), 'utf8')
    result = compileExperiment(JSON.parse(text), { rapierVersion: RAPIER.version() })
  })

  it('runs its trials, its rests and its falls, each in its own world', () => {
    expect(result.diagnostics).toEqual([])
    const made: Array<{ free(): void }> = []
    const parts = Object.entries(result.worlds)
    const worlds = Object.fromEntries(parts.map(([id, { ir, manifest }]): [Id, TaskWorld] => {
      const queries = instantiate(RAPIER, manifest!)
      made.push(queries.world)
      const { spawns, gravity, fall } = ir!.world
      const { position: [x, feetY, z] } = spawns.start!
      const mover = createHoverMover(RAPIER, queries.world, { x, z, feetY, gravity, fall })
      return [id, { mover, zones: createZones(RAPIER, queries), spawns }]
    }))
    try {
      const { ir } = result
      const run = begin({ task: ir!.task!, worlds, initialWorld: ir!.initialWorld })
      const { core } = run
      // straight ahead at 60 cm/s, but in the first trial of the novel track over its edge
      let strayed = false
      for (let i = 0; i < 20_000 && !core.engine.ended; i++) {
        const astray = core.world === 'novel' && !strayed && core.engine.state === 'run'
        if (core.world === 'novel' && run.poses.at(-1)?.airborne) strayed = true
        run.step(astray ? 0 : 3, astray ? 3 : 0, 0)
      }
      expect(core.engine.ended).toBe('whenBlocksDone')
      const { trials } = core.engine
      expect(trials.map(({ block, outcome }) => `${block} ${outcome}`)).toEqual([
        ...Array(4).fill('before rewarded'), ...Array(6).fill('new rewarded'),
        ...Array(4).fill('after rewarded'),
      ])
      // what the track gives belongs to the world the trial was run in
      expect(trials.map(({ values }) => [values.rewardMs, values.side])).toEqual([
        ...Array(4).fill([60, 'left']), ...Array(6).fill([90, 'right']), ...Array(4).fill([60, 'left']),
      ])
      expect(trials.map(({ values }) => values.laps)).toEqual([1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2, 3, 1, 2])
      expect(trials.at(-1)!.values.falls).toBe(1)
      const visited = run.log.flatMap((r) =>
        (r.type === 'world' && r.edge === 'switch' && r.from !== r.to ? [r.to] : []))
      // a rest after every third lap; a new block, and the way back from a rest, switch the track
      expect(visited).toEqual([
        'rest', 'familiar', 'novel', 'rest', 'familiar', 'novel', 'rest', 'familiar', 'novel', 'familiar',
        'rest', 'familiar',
      ])
      // nobody fell out of any world for good, and no move had to be undone
      expect(run.events.filter(({ type }) => type === 'fall_start')).toHaveLength(1)
      expect(run.events.some(({ type }) => type === 'guard_undo')).toBe(false)
      for (const { world, feetY } of run.poses) {
        if (world !== 'novel') expect(Math.abs(feetY)).toBeLessThan(1e-6)
      }
    } finally {
      for (const world of made) world.free()
    }
  })
})

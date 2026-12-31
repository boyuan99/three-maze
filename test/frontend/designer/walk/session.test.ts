// A walk (src/designer/walk/session.ts) is what a session is: the same samples give the same poses, bit
// for bit, as the motion core and the task engine put together the way the motion worker does it; walls
// stop; zones, rewards and trials come in the task's order; and a recording walked again is the same walk.
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompileResult } from '../../../../src/compiler/ir.ts'
import { createWalkSession, startOf } from '../../../../src/designer/walk/session.ts'
import type { Locomotion, WalkSession } from '../../../../src/designer/walk/session.ts'
import { createWalker } from '../../../../src/designer/walk/walker.ts'
import type { Task } from '../../../../src/experiment/types.ts'
import { createMotionCore } from '../../../../src/motion/core.ts'
import type { MotionCore, PoseRecord } from '../../../../src/motion/core.ts'
import { instantiate } from '../../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../../src/motion/mover.ts'
import { createZones } from '../../../../src/motion/zones.ts'
import { createCoreTask } from '../../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../../src/task/engine.ts'
import { box, compiled, DEFAULT_RIG, go, hall, maze, PERIOD_S, RAPIER, replay, said, walk, wall, waysOf } from './fixture.ts'

beforeAll(() => RAPIER.init())

/** The motion core as src/motion/worker.ts builds it, with the task on it. */
function reference({ ir, manifest }: CompileResult): { core: MotionCore, log: TaskRecord[] } {
  const world = instantiate(RAPIER, manifest!)
  const zones = createZones(RAPIER, world)
  const { position: [x, feetY, z], yaw } = ir!.world.spawns.start!
  const mover = createHoverMover(RAPIER, world.world, {
    x, z, feetY, eyeHeight: DEFAULT_RIG.eyeHeight, gravity: manifest!.motion?.gravity, fall: manifest!.motion?.fall,
  })
  const log: TaskRecord[] = [], { task, world: { spawns } } = ir!
  const core = task ? createCoreTask({ mover, zones, yaw, task, spawns, log: record => log.push(record) })
    : createMotionCore({ mover, zones, yaw })
  return { core, log }
}

/** Walks with the walker for some seconds and returns the samples and the poses. */
function walked(result: CompileResult, seconds: number, mistakes = 0.3) {
  const session = walk(result), walker = createWalker(session, waysOf(result), PERIOD_S, { mistakes, seed: 5 })
  const poses: PoseRecord[] = [session.step([0, 0, 0]).pose]
  walker.send({ kind: 'task' })
  while (session.seconds < seconds && !session.ended) poses.push(session.step(walker.sample()).pose)
  return { session, poses, samples: session.recording().samples }
}

describe('a walk and the motion core', () => {
  it.each([['tMaze', { trials: 4, shaping: 2 }], ['radialArm', { arms: 5 }], ['gridMaze', {}], ['serpentine', {}]] as const)(
    'gives the same poses in the %s for the same samples, over several trials', (id, values) => {
      const result = maze(id, values), { poses, samples } = walked(result, 40)
      expect(poses.length).toBeGreaterThan(400)
      const { core, log } = reference(result)
      poses.forEach((pose, seq) => {
        const d: [number, number, number] = [samples[3 * seq]!, samples[3 * seq + 1]!, samples[3 * seq + 2]!]
        expect(core.apply({ seq, seq_source: 'device', t_dev_us: seq * 50_000, dt_us: 50_000, d })).toEqual(pose)
      })
      expect(log.filter(record => record.type === 'trial' && record.edge === 'end').length).toBeGreaterThan(0)
    })

  it('gives the same poses along walls, round corners and up steps, without a task', () => {
    const result = maze('steps', { count: 4, rise: 0.28, tread: 3 }), { core } = reference(result), session = walk(result)
    for (let seq = 0; seq < 600; seq++) {
      const d: Locomotion = [1.5 + Math.sin(seq / 9), 0.4 * Math.cos(seq / 5), 0.06 * Math.sin(seq / 40)]
      const pose = core.apply({ seq, seq_source: 'device', t_dev_us: seq * 50_000, dt_us: 50_000, d: [...d] })
      expect(session.step(d).pose).toEqual(pose)
    }
    expect(session.engine).toBeNull()
  })
})

describe('walking', () => {
  it('is stopped by a wall and slides along it', () => {
    const session = walk(compiled(hall({ objects: [wall('across', [-30, -10], [30, -10])] })))
    go(session, 2, 20)
    expect(session.step([1, 0, 0]).pose.contact).toBe(true)
    // Half the wall, the body and the skin before its middle
    expect(session.place.z).toBeGreaterThan(-9)
    expect(session.place.z).toBeLessThan(-8.9)
    go(session, 1, 20, 45)
    expect(session.place.x).toBeLessThan(-3)
    expect(session.place.z).toBeGreaterThan(-9)
  })

  it('stops at the edge of the floor, or falls off it, as the world says', () => {
    const none = walk(compiled(hall()))
    go(none, 3, 20)
    expect(none.place.z).toBeCloseTo(-30, 0)
    expect([none.airborne, none.place.feetY]).toEqual([false, expect.closeTo(0, 3)])
    const falls = walk(compiled(hall({ fall: 'gravity' })))
    go(falls, 2, 20)
    expect(falls.airborne).toBe(true)
    expect(falls.place.feetY).toBeLessThan(-10)
    expect(said(falls)).toEqual(['Falls off an edge'])
  })

  it('tells of the zones it comes through without a task', () => {
    const zones = { near: box([0, 5, -10], [10, 10, 4]), far: box([0, 5, -20], [10, 10, 4]) }
    const session = walk(compiled(hall({ zones })))
    go(session, 0.7, 20)
    expect([session.zones, said(session)]).toEqual([[], ['Enters near', 'Leaves near']])
    go(session, 0.3, 20)
    expect(session.zones).toEqual(['far'])
    expect(session.events.at(-1)).toMatchObject({ before: 'Enters', name: 'far', seconds: expect.closeTo(0.85, 5) })
  })

  it('has a speed, but none from before it was put somewhere', () => {
    const session = walk(compiled(hall()))
    expect(session.speed).toBe(0)
    go(session, 0.1, 20)
    expect(session.speed).toBeCloseTo(20, 6)
    go(session, 0.15, 10)
    expect(session.speed).toBeCloseTo(14, 6) // of the last five samples
    session.put({ world: 'hall', x: 5, z: 5, feetY: 0, yaw: 0 })
    expect(session.speed).toBe(0)
    go(session, 0.05, 30)
    expect(session.speed).toBeCloseTo(30, 6)
  })

  it('begins at the spawn start, or anywhere else', () => {
    const result = maze('tMaze')
    expect(walk(result).place).toEqual({ ...startOf(result), feetY: expect.closeTo(0, 5) })
    const place = { world: 'maze', x: 20, z: 0, feetY: 0, yaw: -Math.PI / 2 }, session = walk(result, place)
    expect(session.place).toEqual({ ...place, feetY: expect.closeTo(0, 5) })
    go(session, 1, 10)
    expect(session.place.x).toBeCloseTo(30, 1)
  })

  it('refuses an experiment with errors', () => {
    const result = { ...compiled(hall()), ok: false }
    expect(() => createWalkSession({ R: RAPIER, result, rig: DEFAULT_RIG })).toThrow(/errors/)
  })
})

/** Reward in `goal`, 1 s of black at the start again, three trials. */
const TASK: Task = {
  trials: {
    seed: 3, factors: { side: { choice: ['left', 'right'] } }, blocks: [{ id: 'only', trials: 3, params: { reward: 70 } }],
  },
  variables: { visits: { initial: 0 } }, record: { perTrial: ['visits'] },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [{ trial: 'start' }],
        on: {
          'enter:goal': [{ do: [{ reward: { durationMs: 70 } }, { trial: { end: 'correct' } }], goto: 'pause' }],
          'enter:trap': [{ do: [{ trial: { end: 'error' } }], goto: 'pause' }],
        },
      },
      pause: {
        entry: [{ display: 'blank' }, { freeze: true }, { teleport: 'start' }, { timer: { start: 'black', duration: 1 } }],
        on: { 'timer:black': [{ do: [{ display: 'on' }, { freeze: false }], goto: 'run' }] },
      },
    },
  },
}
const ZONES = { goal: box([0, 5, -20], [20, 10, 6]), trap: box([-20, 5, 0], [6, 10, 20]) }
const experiment = () => compiled(hall({ zones: ZONES }, TASK))

describe('the task in a walk', () => {
  it('goes from zone to reward to the next trial, in this order', () => {
    const session = walk(experiment())
    go(session, 1, 20)
    expect(said(session, true)).toEqual([
      'Starts in run', 'Trial 1 starts', 'Enters goal > pause', 'Reward 70 ms', 'Trial 1 correct', 'Screen black', 'Held still',
      'Put back to start', 'Timer black starts', 'Taken out of goal',
    ])
    expect(session).toMatchObject({ world: 'hall', frozen: true, zones: [], ended: null, epoch: 1 })
    expect([session.place.x, session.place.z]).toEqual([0, 0])
    expect(session.trials).toEqual([{
      trial: 1, outcome: 'correct', rewards: 1, seconds: expect.closeTo(0.85, 1), tone: 'good', world: 'hall',
      values: { visits: 0 },
    }])
    // Held still: running moves nothing until the second is over
    go(session, 0.7, 30)
    expect([session.place.x, session.place.z]).toEqual([0, 0])
    go(session, 0.4, 0)
    expect(session.frozen).toBe(false)
    expect(said(session).slice(-2)).toEqual(['Timer black is over > run', 'Trial 2 starts'])
    go(session, 1, 20, 90)
    expect(session.rewards).toEqual([{ trial: 1, amount: { durationMs: 70 } }])
  })

  it('counts a reward for its trial, whether the task gives it before or after the end of that', () => {
    const { stateMachine: { states } } = TASK, reward = { reward: { durationMs: 70 } }, run = { ...states.run!, on: {
      'enter:goal': [{ do: [{ trial: { end: 'after' } }, reward], goto: 'pause' }],
      'enter:trap': [{ do: [reward, { trial: { end: 'before' } }], goto: 'pause' }],
    } }
    const session = walk(compiled(hall({ zones: ZONES }, { ...TASK, stateMachine: { initial: 'run', states: { ...states, run } } })))
    go(session, 2.2, 20)
    go(session, 0.8, 0, 112)
    go(session, 1, 20)
    expect(session.trials.map(({ outcome, rewards, tone }) => [outcome, rewards, tone])).toEqual([['after', 1, 'good'], ['before', 1, 'good']])
  })

  it('ends with the plan, and one can still walk', () => {
    const session = walk(experiment())
    for (let trial = 1; trial <= 3; trial++) go(session, 2.2, 20)
    expect(session.trials.map(t => t.outcome)).toEqual(['correct', 'correct', 'correct'])
    expect([session.ended, session.planned]).toEqual(['whenBlocksDone', 3])
    expect(said(session).at(-1)).toBe('The session ends')
    const { samples } = session
    go(session, 1, 5)
    expect(session.samples).toBe(samples + 20)
  })

  it('counts a trial once that was taken back, also in the words for the end', () => {
    const session = walk(compiled(hall({ zones: ZONES }, { ...TASK, trials: undefined, end: { maxTrials: 2 } })))
    for (let trial = 1; trial <= 2; trial++) go(session, 2.2, 20)
    session.again()
    go(session, 1.1, 20)
    expect([session.trials.length, session.ended]).toEqual([2, 'maxTrials'])
    expect(session.events.at(-1)).toMatchObject({ before: 'The session ends', detail: 'its 2 trials are done' })
  })

  it('takes a trial back to its start, with its own number, factors and time', () => {
    const session = walk(experiment())
    go(session, 2.2, 20) // trial 1, rewarded, and the pause after it
    go(session, 0.5, 20, -20)
    const { factors } = session.engine!.trial!
    expect(session.engine!.trial!.trial).toBe(2)
    session.again()
    expect([session.place.x, session.place.z, session.place.yaw]).toEqual([0, 0, 0])
    session.step([0, 0, 0])
    expect(session.engine!.trial).toMatchObject({ trial: 2, factors })
    expect(session.trials.length).toBe(1)
    go(session, 1, 20)
    expect(session.trials.map(t => [t.trial, t.outcome])).toEqual([[1, 'correct'], [2, 'correct']])
    // Between two trials it is the last one that comes again, and what it gave is taken back with it
    expect(session.rewards.length).toBe(2)
    session.again()
    expect([session.trials.length, session.rewards.length]).toEqual([1, 1])
    // The picture hears of it, too
    const { changes } = session.step([0, 0, 0])
    expect(changes).toMatchObject([{ world: 'hall' }, { display: 'on', freeze: false }])
    expect([session.frozen, session.engine!.state, session.engine!.trial!.trial]).toEqual([false, 'run', 2])
  })

  it('takes back with a trial all that it gave, also what it gives as it starts', () => {
    const { stateMachine: { states } } = TASK, run = { ...states.run!, entry: [...states.run!.entry!, { reward: { durationMs: 5 } }] }
    const session = walk(compiled(hall({ zones: ZONES }, { ...TASK, stateMachine: { initial: 'run', states: { ...states, run } } })))
    go(session, 1, 20)
    const { rewards, trials } = session, once = [...rewards]
    expect([once.length, trials[0]!.rewards]).toEqual([2, 2])
    session.again()
    expect([rewards, trials]).toEqual([[], []])
    go(session, 1, 20)
    expect([rewards, trials[0]!.rewards]).toEqual([once, 2])
  })

  it('takes back a trial out of a count over the last ones, too', () => {
    const task: Task = { ...TASK, variables: { lately: { countOf: 'correct', inLast: 5 } }, record: { perTrial: ['lately'] } }
    const session = walk(compiled({ ...hall({ zones: ZONES }, task), version: '1.1' }))
    go(session, 2.2, 20)
    go(session, 1, 20)
    expect(session.trials.map(t => t.values.lately)).toEqual([1, 2])
    session.again()
    expect(session.engine!.variables).toEqual({ lately: 1 })
    go(session, 1, 20)
    expect(session.trials.map(t => t.values.lately)).toEqual([1, 2])
  })

  it('takes back an open trial only, if it is not to keep the last one', () => {
    const session = createWalkSession({ R: RAPIER, result: experiment(), rig: DEFAULT_RIG, keepsLast: false })
    go(session, 0.5, 20)
    expect(session.canRepeat).toBe(true)
    session.again()
    session.step([0, 0, 0])
    // It had begun with the first sample, 1 cm on
    expect([session.engine!.trial!.trial, session.place.z]).toEqual([1, -1])
    go(session, 1, 20) // the trial is over, and the pause after it has begun
    expect([session.trials.length, session.canRepeat]).toEqual([1, false])
    session.again()
    expect([session.trials.length, session.engine!.state]).toEqual([1, 'pause'])
  })

  it('says why a task has stopped', () => {
    const wait = { timer: { start: 't', duration: { var: 'wait' } } }
    const task: Task = {
      variables: { wait: { initial: 1 } },
      stateMachine: {
        initial: 'a', states: { a: { on: { 'enter:goal': [{ do: [{ set: { wait: -1 } }, wait] }], 'timer:t': [{ goto: 'a' }] } } },
      },
    }
    const session = walk(compiled(hall({ zones: { goal: ZONES.goal } }, task)))
    go(session, 1, 20)
    expect(session.ended).toBe('fault')
    expect(session.fault).toMatch(/"t" cannot run for -1/)
    expect(said(session).at(-1)).toBe('The task stops')
  })
})

describe('the way', () => {
  it('is kept in pieces of a minute that go on where the last one ended', () => {
    const session = walk(compiled(hall()))
    for (let round = 0; round < 5; round++) go(session, 30, 10, 90)
    expect([session.trails.length, session.trail.length]).toEqual([2, expect.any(Number)])
    for (const [i, { points }] of session.trails.entries()) {
      expect(points.length).toBe(2400)
      const after = session.trails[i + 1]?.points ?? session.trail
      expect([after[0], after[1]]).toEqual(points.slice(-2))
    }
    for (let round = 0; round < 40; round++) go(session, 30, 10, 90)
    expect([session.trails.length, session.trail.length <= 2400]).toEqual([12, true])
  })
})

describe('a recording', () => {
  const sameWalk = (a: WalkSession, b: WalkSession) => {
    expect(b.events).toEqual(a.events)
    expect([b.place, b.trials, b.rewards, b.trail, b.epoch]).toEqual([a.place, a.trials, a.rewards, a.trail, a.epoch])
  }

  it('walked again is the same walk, with everything the author did in between', () => {
    const result = maze('tMaze', { shaping: 3, trials: 5 }), { session } = walked(result, 15)
    session.again()
    go(session, 1, 30)
    session.put({ world: 'maze', x: 10, z: 0, feetY: 0, yaw: Math.PI / 2 })
    go(session, 1, 20)
    const recording = session.recording()
    expect(recording.interventions.map(i => i.do)).toEqual(['again', 'put'])
    sameWalk(session, replay(result, JSON.parse(JSON.stringify(recording))))
  })

  it('can be walked up to any sample', () => {
    const result = maze('tMaze'), { session, poses } = walked(result, 6)
    const half = replay(result, session.recording(), 60)
    expect(half.samples).toBe(60)
    expect([half.place.x, half.place.z]).toEqual([poses[59]!.x, poses[59]!.z])
  })
})

// The generated mazes at work (src/designer/generators): an agent walks through them on the compiled
// colliders with the hover mover, the zone sensor and the task engine of the v1 runtime, as in a
// session, and the tasks they come with score it. Every way is searched on the floor plan (./plan.ts)
// and walked at 30 cm/s.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { generateExperiment, generatorById } from '../../../../src/designer/generators/index.ts'
import type { LengthParameter, ParameterValues } from '../../../../src/designer/generators/index.ts'
import { createMotionCore } from '../../../../src/motion/core.ts'
import type { MotionCore, MotionEvent, PoseRecord } from '../../../../src/motion/core.ts'
import { instantiate } from '../../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../../src/motion/mover.ts'
import { createZones } from '../../../../src/motion/zones.ts'
import { createCoreTask } from '../../../../src/task/coreTask.ts'
import type { CoreTask } from '../../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../../src/task/engine.ts'
import { footprints, reachable } from './plan.ts'
import type { Point } from './plan.ts'

beforeAll(() => RAPIER.init())

/** 50 samples a second at 30 cm/s. */
const STEP = 0.6
const SAMPLE_US = 20_000

interface Session {
  /** Walks to a zone, or to a point, by the shortest way; ends early if the agent is teleported. */
  walk(target: string | Point): PoseRecord
  /** Pushes straight toward a point for as long as it would take to get there, whatever is in the way. */
  push(target: Point): PoseRecord
  /** Stands still for some seconds. */
  wait(seconds: number): PoseRecord
  core: MotionCore
  task: CoreTask['engine']
  /** The trials' outcomes so far. */
  outcomes(): Array<string | null>
  /** Duration of every reward given, ms. */
  rewards: number[]
  log: TaskRecord[]
  events: MotionEvent[]
}

function session(id: string, values: ParameterValues = {}): Session {
  const file = generateExperiment(id, values)
  const { ir, manifest, diagnostics } = compileExperiment(file, { rapierVersion: RAPIER.version() })
  expect(diagnostics).toEqual([])
  const { gravity, fall, spawns, zones } = ir!.world, { position: [x, feetY, z], yaw } = spawns.start!
  const queries = instantiate(RAPIER, manifest!)
  const mover = createHoverMover(RAPIER, queries.world, { x, z, feetY, gravity, fall })
  const events: MotionEvent[] = [], log: TaskRecord[] = [], rewards: number[] = []
  const onEvent = (event: MotionEvent) => { events.push(event) }
  const options = { mover, zones: createZones(RAPIER, queries), yaw, onEvent }
  const core = ir!.task
    ? createCoreTask({
      ...options, task: ir!.task, spawns, log: record => log.push(record),
      reward: amount => rewards.push('durationMs' in amount ? amount.durationMs : NaN),
    })
    : createMotionCore(options)
  const engine = 'engine' in core ? (core as CoreTask).engine : null

  const plan = footprints(ir!)
  let pose: PoseRecord | null = null, seq = 0
  /** One sample of the ball that moves the agent by [dx, dz] if nothing is in the way. */
  const sample = (dx: number, dz: number): PoseRecord => {
    const heading = pose?.yaw ?? yaw, s = Math.sin(heading), c = Math.cos(heading)
    const d: [number, number, number] = [-s * dx - c * dz, -c * dx + s * dz, 0] // forward, left, turn
    pose = core.apply({ seq, seq_source: 'device', t_dev_us: seq * SAMPLE_US, dt_us: SAMPLE_US, d })!
    seq++
    return pose
  }
  sample(0, 0)
  return {
    push([x, z]) {
      const dx = x - pose!.x, dz = z - pose!.z, steps = Math.ceil(Math.hypot(dx, dz) / STEP)
      for (let i = 0; i < steps; i++) sample(dx / steps, dz / steps)
      return pose!
    },
    walk(target) {
      const from: Point = [pose!.x, pose!.z], epoch = pose!.epoch
      const middleOf = ([x, , z]: readonly number[]): Point => [x!, z!]
      const to = typeof target === 'string' ? middleOf(zones[target]!.position) : target
      const way = reachable(plan, from).way(to)
      expect(way.length, `a way to ${target}`).toBeGreaterThan(0)
      for (const [wx, wz] of [...way.slice(1), to]) {
        for (let tries = 0; tries < 8; tries++) {
          const dx = wx - pose!.x, dz = wz - pose!.z, distance = Math.hypot(dx, dz)
          if (distance < 0.02) break
          const share = Math.min(1, STEP / distance)
          sample(dx * share, dz * share)
          if (pose!.epoch !== epoch || engine?.frozen) return pose!
        }
      }
      return pose!
    },
    wait(seconds) {
      for (let i = 0; i < (seconds * 1e6) / SAMPLE_US; i++) sample(0, 0)
      return pose!
    },
    core, task: engine!, outcomes: () => engine!.trials.map(t => t.outcome), rewards, log, events,
  }
}

/** Nothing may have gone wrong on the way: no fall, no undone movement. */
function smooth({ events }: Session): void {
  const expected: string[] = ['zone', 'teleport', 'params']
  expect(events.map(e => e.type).filter(type => !expected.includes(type))).toEqual([])
}

describe('the task of a maze', () => {
  it('rewards either end of the linear track, is blank for 2 s and starts again in the middle', () => {
    const s = session('linearTrack', { trials: 3, rewardMs: 55 })
    for (const [i, zone] of ['rewardFar', 'rewardNear', 'rewardFar'].entries()) {
      const pose = s.walk(zone)
      expect(Math.abs(pose.z)).toBeGreaterThanOrEqual(70)
      expect(Math.abs(pose.z)).toBeLessThan(71)
      expect(s.rewards).toEqual(Array(i + 1).fill(55))
      if (i === 2) break
      expect([s.task.display, s.task.frozen]).toEqual(['blank', true])
      expect(s.wait(1.9)).toMatchObject({ x: 0, z: 0, epoch: i + 1 })
      expect(s.task.display).toBe('blank')
      s.wait(0.2)
      expect([s.task.display, s.task.frozen, s.task.state]).toEqual(['on', false, 'run'])
    }
    expect(s.outcomes()).toEqual(['rewarded', 'rewarded', 'rewarded'])
    expect(s.task.ended).toBe('maxTrials')
    smooth(s)
  })

  it('starts at the near end of a track that is rewarded only at the far one', () => {
    const s = session('linearTrack', { rewards: 'far', trials: 2 })
    expect(s.wait(0.1)).toMatchObject({ x: 0, z: 95 })
    s.walk([0, 60])
    expect(s.rewards).toEqual([])
    s.walk('rewardFar')
    expect(s.rewards).toEqual([70])
    expect(s.wait(2.1)).toMatchObject({ x: 0, z: 95 })
  })

  it.each([
    ['tMaze', {}], ['yMaze', {}], ['yMaze', { armAngle: 75 }],
  ] as const)('of the %s %o rewards alternation after the shaping block', (id, values) => {
    const s = session(id, { ...values, shaping: 2, trials: 5 })
    const choices = ['left', 'left', 'left', 'right', 'right', 'left', 'right']
    for (const choice of choices) {
      s.walk(choice === 'left' ? 'goalLeft' : 'goalRight')
      s.wait(2.1)
    }
    // Two shaping trials count whatever is chosen; after them, going where one went before is an error
    expect(s.outcomes()).toEqual(['correct', 'correct', 'error', 'correct', 'error', 'correct', 'correct'])
    expect(s.rewards.length).toBe(5)
    expect(s.task.trials.map(t => t.values.choice)).toEqual(choices)
    expect(s.task.ended).toBe('whenBlocksDone')
    smooth(s)
  })

  it('without shaping rewards the first choice and alternation from then on', () => {
    const s = session('tMaze', { shaping: 0, trials: 3 })
    for (const zone of ['goalRight', 'goalRight', 'goalLeft']) {
      s.walk(zone)
      s.wait(2.1)
    }
    expect(s.outcomes()).toEqual(['correct', 'error', 'correct'])
  })

  it.each([
    ['plusMaze', {}, ['northEnd', 'eastEnd', 'southEnd', 'westEnd']],
    ['radialArm', { arms: 5, hubSize: 20 }, ['arm1End', 'arm2End', 'arm3End', 'arm4End', 'arm5End']],
  ] as const)('of the %s rewards every arm once per round', (id, values, ends) => {
    const s = session(id, { ...values, trials: 2 })
    for (let round = 1; round <= 2; round++) {
      s.walk(ends[2]!)
      s.walk([0, 0])
      s.walk(ends[2]!) // a second visit: nothing
      expect(s.rewards.length).toBe((round - 1) * ends.length + 1)
      s.walk([0, 0])
      for (const [i, end] of ends.filter((_, i) => i !== 2).entries()) {
        expect(s.outcomes().length, 'the round goes on').toBe(round - 1)
        s.walk(end)
        expect(s.rewards.length).toBe((round - 1) * ends.length + 2 + i)
      }
      expect(s.outcomes()).toEqual(Array(round).fill('allArms'))
      expect(s.wait(2.1)).toMatchObject({ x: 0, z: 0 })
    }
    expect(s.task.ended).toBe('maxTrials')
    smooth(s)
  })

  it.each([[{}], [{ stemLength: 15, armLength: 15 }]])(
    'of the figure-eight maze %o runs lap after lap without moving the agent', (values) => {
      const s = session('figureEight', { ...values, shaping: 0, trials: 6 })
      const lap = (side: string) => {
        for (const zone of ['stemTop', `reward${side}`, `return${side}`, 'stemFoot']) s.walk(zone)
      }
      s.walk('stemTop')
      s.walk('rewardLeft')
      // Straight across to the other corner, or back down the stem to its foot: no lap, and nothing happens
      s.walk('rewardRight')
      s.walk('stemTop')
      s.walk('stemFoot')
      expect([s.rewards.length, s.task.state]).toEqual([1, 'comeBack'])
      s.walk('returnRight')
      expect(s.task.state).toBe('goHome')
      s.walk('stemFoot')
      expect(s.task.state).toBe('runUp')
      for (const side of ['Right', 'Right', 'Left']) lap(side)
      expect(s.outcomes()).toEqual(['correct', 'correct', 'error', 'correct'])
      // Out of the foot of the stem and up a way back: the corner gives nothing, though it would be its turn
      for (const zone of ['returnRight', 'rewardRight', 'returnRight', 'stemFoot']) s.walk(zone)
      lap('Right')
      expect(s.outcomes().slice(4)).toEqual(['turnedBack', 'correct'])
      expect(s.rewards.length).toBe(4)
      expect(s.events.some(e => e.type === 'teleport')).toBe(false)
      expect(s.task.ended).toBe('whenBlocksDone')
      smooth(s)
    })

  it.each([
    ['openField', {}],
    ['openField', { shape: 'round', goal: 'southWest' }],
    ['openField', { shape: 'rectangle', goal: 'centre' }],
    ['serpentine', {}],
    ['serpentine', { lanes: 4, width: 6 }],
    ['sTrack', {}],
    ['sTrack', { form: 'winding', width: 6 }],
    ['gridMaze', {}],
  ] as const)('of the %s %o rewards the goal and goes back to the start', (id, values) => {
    const s = session(id, { ...values, trials: 2 })
    const start = s.wait(0.1)
    for (let trial = 1; trial <= 2; trial++) {
      s.walk('goal')
      expect(s.outcomes()).toEqual(Array(trial).fill('rewarded'))
      expect(s.rewards.length).toBe(trial)
      expect(s.wait(2.1)).toMatchObject({ x: start.x, z: start.z, yaw: start.yaw })
    }
    expect(s.task.ended).toBe('maxTrials')
    smooth(s)
  })
})

describe('parts', () => {
  /** The limits of a length, which must still be passable. */
  const limits = (id: string, key: string) =>
    generatorById(id).parameters.find(p => p.key === key) as LengthParameter

  it('has steps that the agent climbs up, over the platform and down, however high and short', () => {
    const [rise, tread, platform] = ['rise', 'tread', 'platform'].map(key => limits('steps', key))
    const steepest = { count: 8, rise: rise!.max, tread: tread!.min, platform: platform!.min }
    for (const [values, height] of [[{}, 1], [steepest, 8 * steepest.rise]] as const) {
      const s = session('steps', values)
      const before = s.wait(0.1)
      expect(before.feetY).toBeCloseTo(0, 4)
      expect(s.push([0, 0]).feetY).toBeCloseTo(height, 4)
      const after = s.push([0, -before.z])
      expect(after.feetY).toBeCloseTo(0, 4)
      expect(after.z).toBeCloseTo(-before.z, 3)
      smooth(s)
    }
  })

  it('has a doorway one can walk through, under the lowest lintel too, and a wall beside it', () => {
    const openingHeight = limits('doorway', 'openingHeight').min, opening = limits('doorway', 'opening').min
    const low: ParameterValues = { lintel: true, openingHeight, opening, offset: 7 }
    for (const [values, x] of [[{}, 0], [low, 7]] as const) {
      const s = session('doorway', values)
      expect(s.push([x, -8]).z).toBeCloseTo(-8, 1)
      smooth(s)
    }
    // Beside the opening the wall stops it: half the wall's thickness, the body and the skin away
    const s = session('doorway')
    s.walk([12, 8])
    const stopped = s.push([12, -8])
    expect(stopped.contact).toBe(true)
    expect(stopped.z).toBeGreaterThan(1.019)
    expect(stopped.z).toBeLessThan(1.05)
  })
})

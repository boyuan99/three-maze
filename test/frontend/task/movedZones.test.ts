// A line that the operator moves in the middle of a session (ADR-0005, Amendment 2026-12-30), all the way from the
// file: compiled, built as the motion worker builds it (src/motion/experiment.ts), and run by the task on the motion
// core. An animal meets it where the setting has it by then, in every world of the experiment, whether it stood there
// from the start or was moved there, and whatever the operator does the agent runs the same way.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type { ExperimentFile, Id, Setting, State, World } from '../../../src/experiment/types.ts'
import type { MotionEvent, PoseRecord } from '../../../src/motion/core.ts'
import { prepareCore } from '../../../src/motion/experiment.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import { workerExperiment } from '../../../src/motion/workerExperiment.ts'
import { createZones } from '../../../src/motion/zones.ts'
import { createCoreTask } from '../../../src/task/coreTask.ts'
import type { CoreTask } from '../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'
import { beginTrial, endTrial, go, goTo, lines, set, start, teleport } from './harness.ts'

beforeAll(async () => { await RAPIER.init() })

const track = (): World => ({
  fall: 'none',
  objects: [
    { type: 'box', id: 'floor', size: [40, 1, 200], position: [0, -0.5, 0] },
    { type: 'wall', id: 'left', from: [-20.5, -100], to: [-20.5, 100], height: 10 },
    { type: 'wall', id: 'right', from: [20.5, -100], to: [20.5, 100], height: 10 },
    { type: 'wall', id: 'end', from: [-20, -100.5], to: [20, -100.5], height: 10 },
  ],
  spawns: { start: { position: [0, 0, 0] } },
  zones: { goal: { position: [0, 5, -85], size: [40, 10, 30], edges: { '+z': { var: 'endCm', times: -1 } } } },
})
const run: State = { entry: [beginTrial], on: { 'enter:goal': go('water', { reward: { durationMs: 70 } }, endTrial('rewarded')) } }
const water: State = { entry: [start('pulse', 0.07)], on: { 'timer:pulse': go('run', teleport('start')) } }

/** An experiment on this track, or on several alike. */
const experiment = (applies: Setting['applies'], states: Record<Id, State> = { run, water }, worlds: Id[] = ['a']): ExperimentFile => ({
  format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: worlds[0]!,
  worlds: Object.fromEntries(worlds.map(id => [id, track()])),
  task: {
    variables: { endCm: { initial: 70, setting: { label: 'Trial ends at', unit: 'cm', min: 20, max: 90, applies } } },
    record: { perTrial: ['endCm'] },
    stateMachine: { initial: 'run', states },
  },
})

function session(file: ExperimentFile, variables: Record<Id, number> = {}) {
  const compiled = compileExperiment(file, { rapierVersion: RAPIER.version(), variables })
  expect(compiled.diagnostics).toEqual([])
  const log: TaskRecord[] = [], poses: PoseRecord[] = [], events: MotionEvent[] = []
  const init = { experiment: workerExperiment('lined', compiled, variables), motion: { eyeHeight: 3.7 } }
  const core = prepareCore(RAPIER, init)(0, event => events.push(event), { log: record => log.push(record), renderState() {} }) as CoreTask
  return {
    core, log, poses, events,
    /** So many samples of 50 ms, each with so many cm ahead and to the left. */
    roll(samples: number, ahead: number, left = 0) {
      for (let i = 0; i < samples; i++) {
        const seq = poses.length
        poses.push(core.apply({ seq, seq_source: 'device', t_dev_us: 50_000 * seq, dt_us: 50_000, d: [ahead, left, 0] })!)
      }
    },
    /** Where the animal was at the sample that ended each trial: how far ahead. */
    ends: () => log.flatMap(r => (r.type === 'trial' && r.edge === 'end' ? [-poses[r.seq]!.z] : [])),
    set: (endCm: number) => core.perform(set({ endCm }), { source: 'operator' }),
  }
}

describe('the line at which a trial ends', () => {
  it('is met where the setting has it, from the next trial on', async () => {
    const s = session(experiment('nextTrial'))
    s.roll(30, 1)
    await s.set(20) // the animal is past it already, and the trial goes on
    s.roll(100, 1)
    expect(s.ends()).toEqual([70, 20, 20])
    await s.set(52.5)
    s.roll(80, 1)
    // what a trial had is in its record
    expect(s.core.engine.trials.map(({ values }) => values.endCm)).toEqual([70, 20, 20, 20, 52.5])
    expect(s.ends().at(-1)).toBe(53)
  })

  it('counts at once if the file says nothing else: an animal that is past it then is told so at the next sample', async () => {
    const s = session(experiment(undefined))
    s.roll(31, 1)
    expect(await s.set(20)).toEqual({ seq: 30 })
    expect(s.core.engine.trials).toEqual([])
    s.roll(1, 0)
    expect(lines(s.log.slice(-6))).toEqual([
      '30/0 set {"endCm":20} (operator)', '31/0 enter:goal: transition 0', '31/0 reward {"durationMs":70} for trial 1',
      '31/0 trial 1 ends: rewarded', '31/0 -> water', '31/0 timer pulse due 1620',
    ])
    // the other way it leaves the zone without a step
    const back = session(experiment(undefined))
    back.roll(75, 1)
    await back.set(90)
    expect(back.events.filter(({ type }) => type === 'zone').length).toBeGreaterThan(1)
  })

  it('is the same whether a session begins with it or it is moved there before the first trial', async () => {
    const file = experiment('atOnce')
    for (const end of [20, 33.3, 90]) {
      const chosen = session(file, { endCm: end }), moved = session(file)
      moved.roll(1, 0)
      await moved.set(end)
      chosen.roll(1, 0)
      for (const s of [chosen, moved]) s.roll(400, 0.7, 0.3)
      expect(moved.poses).toEqual(chosen.poses)
      expect(moved.ends()).toEqual(chosen.ends())
      expect(moved.ends().length).toBeGreaterThan(2)
    }
  })

  it('moves in the worlds in which the animal is not, too', async () => {
    const states = {
      run, water: { ...water, on: { 'timer:pulse': go('run', goTo('b')) } },
    }
    const s = session(experiment('nextTrial', states, ['a', 'b']))
    s.roll(30, 1)
    await s.set(40)
    s.roll(100, 1)
    expect(s.core.world).toBe('b')
    expect(s.ends().slice(0, 2)).toEqual([70, expect.closeTo(40, 5)])
  })

  it('stands where it was when a session goes on from a snapshot', async () => {
    const file = experiment('nextTrial'), s = session(file)
    s.roll(1, 0)
    await s.set(30)
    s.roll(75, 1)
    expect(s.core.engine.variables.endCm).toBe(30)
    const compiled = compileExperiment(file, { rapierVersion: RAPIER.version() })
    const queries = instantiate(RAPIER, compiled.manifest!), log: TaskRecord[] = []
    const again = createCoreTask({
      task: compiled.ir!.task!, mover: createHoverMover(RAPIER, queries.world, { fall: 'none' }), zones: createZones(RAPIER, queries),
      spawns: compiled.ir!.world.spawns, log: record => log.push(record), resume: s.core.engine.snapshot(),
    })
    let first = -1
    for (let i = 0; i < 60 && first < 0; i++) {
      const { z } = again.apply({ seq: i, seq_source: 'device', t_dev_us: 10_000_000 + 50_000 * i, dt_us: 50_000, d: [1, 0, 0] })!
      if (log.some(r => r.type === 'trial' && r.edge === 'end')) first = -z
    }
    expect(first).toBeCloseTo(30, 5)
    queries.world.free()
  })
})

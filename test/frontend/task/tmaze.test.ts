// A T-maze with rewarded alternation (fixtures/tmazeAlternation.experiment.json, the example of the
// scene-format design in format 1.0) run from start to end on the motion core: a scripted animal
// walks to the junction and into the arm its script names, and the task must score it. The outcomes
// follow from the rule; those of the 15-trial script are also the ones the design's prototype gave
// (scene_dsl_agent.json, section 3). Last, the same from the file through the scene compiler, with
// the maze's walls, the hover mover and the zone sensor of the motion worker.
import { readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type { CompiledTask } from '../../../src/compiler/ir.ts'
import type { Block, ExperimentFile, Task } from '../../../src/experiment/types.ts'
import { createFreeMover } from '../../../src/motion/core.ts'
import type { MotionEvent, Mover, PoseRecord, ZoneSensor } from '../../../src/motion/core.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import { createZones } from '../../../src/motion/zones.ts'
import { createCoreTask } from '../../../src/task/coreTask.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'
import { boxZones, compiled, lines } from './harness.ts'

const file: ExperimentFile & { task: Task } = JSON.parse(
  readFileSync(new URL('fixtures/tmazeAlternation.experiment.json', import.meta.url), 'utf8'))
const maze = file.worlds.tmaze
const [startX, startY, startZ] = maze.spawns.start.position

/** The task with these blocks instead of its 120 trials. */
const withBlocks = (blocks: Block[]): Task => ({ ...file.task, trials: { ...file.task.trials, blocks } })
const shaping = (trials: number): Block => ({ id: 'shaping', trials, params: { rewardRule: 'any' } })
const alternation = (trials: number): Block =>
  ({ id: 'alternation', trials, params: { rewardRule: 'alternate' } })

/**
 * Runs a session of one trial per letter: L and R walk to the junction at 30 cm/s and into that
 * arm, T stands still until the trial is over. 50 samples a second.
 */
function run(task: CompiledTask, script: string, body: { mover?: Mover, zones?: ZoneSensor } = {}) {
  const log: TaskRecord[] = []
  const events: MotionEvent[] = []
  const rewards: Array<{ seq: number, trial: number | null, amount: unknown }> = []
  const core = createCoreTask({
    mover: createFreeMover({ x: startX, z: startZ, feetY: startY }), zones: boxZones(maze.zones!), ...body,
    task, spawns: { start: { position: [startX, startY, startZ], yaw: 0 } },
    log: (record) => log.push(record), onEvent: (event) => events.push(event),
    reward: (amount, { seq }, trial) => rewards.push({ seq, trial, amount }),
  })
  const poses: PoseRecord[] = []
  let pose = { x: startX, z: startZ }
  const trial = () => core.engine.trial?.trial ?? core.engine.trials.length
  while (!core.engine.ended && core.engine.trials.length < script.length) {
    const choice = script[Math.max(trial(), 1) - 1], step = 0.6
    const d: [number, number, number] = choice === 'T' ? [0, 0, 0]
      : pose.z > -156 ? [Math.min(step, pose.z + 156), 0, 0] : [0, choice === 'L' ? step : -step, 0]
    const seq = poses.length
    if (seq > 100_000) throw new Error('the script does not end')
    pose = core.apply({ seq, seq_source: 'device', t_dev_us: 20_000 * seq, dt_us: 20_000, d }) as PoseRecord
    poses.push(pose as PoseRecord)
  }
  const { trials } = core.engine
  return { core, log, events, rewards, poses, trials, outcomes: trials.map((t) => t.outcome) }
}

describe('T-maze alternation', () => {
  it('scores L, L, R, L, R, R after one shaping trial', () => {
    const s = run(compiled(withBlocks([shaping(1), alternation(5)])), 'LLRLRR')
    // the second L repeats the first, the last R the one before it
    expect(s.outcomes).toEqual(['correct', 'error', 'correct', 'correct', 'correct', 'error'])
    expect(s.trials.map((t) => [t.block, t.values.choice, t.values.lastChoice])).toEqual([
      ['shaping', 'left', 'none'], ['alternation', 'left', 'left'], ['alternation', 'right', 'left'],
      ['alternation', 'left', 'right'], ['alternation', 'right', 'left'], ['alternation', 'right', 'right'],
    ])
    expect(s.rewards.map((r) => r.trial)).toEqual([1, 3, 4, 5])
    for (const { amount } of s.rewards) expect(amount).toEqual({ volumeUl: 4 })
    // every reward at the sample that entered the arm, which also ends the trial
    for (const { seq, trial } of s.rewards) {
      const { end, values } = s.trials[trial! - 1]
      expect(end.seq).toBe(seq)
      expect(s.log.find((r) => r.seq === seq)).toMatchObject({
        type: 'event', event: values.choice === 'left' ? 'enter:goalL' : 'enter:goalR', cause: 'move',
      })
      expect(Math.abs(s.poses[seq].x)).toBeGreaterThanOrEqual(43.5)
      expect(Math.abs(s.poses[seq].x)).toBeLessThan(43.5 + 0.61)
    }
    // the plan is used up with the sixth trial
    expect(s.core.engine.ended).toBe('whenBlocksDone')
  })

  it('rewards the first trial of a session in either arm, and every trial of the shaping block', () => {
    expect(run(compiled(withBlocks([alternation(6)])), 'LLRLRR').outcomes)
      .toEqual(['correct', 'error', 'correct', 'correct', 'correct', 'error'])
    expect(run(compiled(file.task), 'LLRLRR').outcomes).toEqual(Array(6).fill('correct'))
  })

  it('gives the outcomes of the design\'s prototype for its 15-trial script', () => {
    const s = run(compiled(file.task), 'LLRLRRLLLRLLRTR')
    expect(s.outcomes).toEqual([
      ...Array(10).fill('correct'), 'correct', 'error', 'correct', 'timeout', 'error',
    ])
    // the timeout came after 60 s and left lastChoice alone, so the R after it repeats the R before it
    const [before, timeout, after] = s.trials.slice(-3)
    const ran = s.log.find((r) => r.type === 'state' && r.state === 'run' && r.seq > timeout.start.seq)!
    expect(timeout.end.t_dev_us - ran.t_dev_us).toBe(60_000_000)
    expect([before.values.choice, timeout.values, after.values.lastChoice]).toEqual([
      'right', { choice: 'none', lastChoice: 'right', itiDuration: timeout.factors.itiDuration }, 'right',
    ])
    expect(s.core.engine.ended).toBeNull()
  })

  it('runs one trial like this', () => {
    const s = run(compiled(withBlocks([alternation(2)])), 'L')
    const iti = Math.ceil(s.trials[0].factors.itiDuration as number * 50) // samples of 20 ms
    // 151 cm to the junction, then 43.5 to the zone: 252 and 73 samples after the interval
    const goal = iti + 252 + 73
    expect(lines(s.log)).toEqual([
      '0/0 -> iti', '0/0 trial 1 starts', '0/0 display "blank"', '0/0 freeze true', '0/0 teleport "start"',
      `0/1 timer iti due ${Math.round(s.trials[0].factors.itiDuration as number * 1e6) / 1000}`,
      `${iti}/1 timer:iti: transition 0`, `${iti}/1 display "on"`, `${iti}/1 freeze false`, `${iti}/1 -> run`,
      `${iti}/1 timer timeout due ${iti * 20 + 60_000}`,
      `${goal}/1 enter:goalL: transition 0`, `${goal}/1 timer timeout cancelled`,
      `${goal}/1 set {"choice":"left"}`, `${goal}/1 -> evaluate`, `${goal}/1 always: transition 0`,
      `${goal}/1 reward {"volumeUl":4} for trial 1`, `${goal}/1 trial 1 ends: correct`,
      `${goal}/1 -> consume`, `${goal}/1 freeze true`,
      `${goal}/1 timer consume due ${goal * 20 + 2000}`,
    ])
  })

  it('draws the intervals from the seed: 2 to 4 s, the same in every run', () => {
    const task = compiled(file.task)
    const [a, b] = [run(task, 'LRL'), run(task, 'RRR')]
    const planned = task.trials!.trials.slice(0, 3).map((t) => t.factors.itiDuration)
    for (const s of [a, b]) {
      expect(s.trials.map((t) => t.factors.itiDuration)).toEqual(planned)
      for (const { start, factors } of s.trials) {
        const shown = s.log.find((r) => r.type === 'state' && r.state === 'run' && r.seq > start.seq)!
        const waited = (shown.t_dev_us - start.t_dev_us) / 1e6 - (factors.itiDuration as number)
        expect(waited).toBeGreaterThanOrEqual(-1e-6)
        expect(waited).toBeLessThan(0.02)
      }
    }
  })

  it('scores the same in the maze that the compiler builds from the file', async () => {
    await RAPIER.init()
    const { ok, diagnostics, ir, manifest } = compileExperiment(
      { ...file, task: withBlocks([shaping(1), alternation(5)]) }, { rapierVersion: RAPIER.version() })
    expect([ok, diagnostics]).toEqual([true, []])
    expect(ir!.world.spawns.start).toEqual({ position: [startX, startY, startZ], yaw: 0 })
    const { world, ...queries } = instantiate(RAPIER, manifest!)
    try {
      const { gravity, fall } = ir!.world
      const s = run(ir!.task!, 'LLRLRR', {
        mover: createHoverMover(RAPIER, world, { x: startX, z: startZ, feetY: startY, gravity, fall }),
        zones: createZones(RAPIER, { world, ...queries }),
      })
      expect(s.outcomes).toEqual(['correct', 'error', 'correct', 'correct', 'correct', 'error'])
      expect(s.core.engine.ended).toBe('whenBlocksDone')
      // nothing pushed the animal out of a wall, and it never fell
      expect(new Set(s.events.map((e) => e.type))).toEqual(new Set(['zone', 'teleport', 'params']))
    } finally {
      world.free()
    }
  })
})

// A rehearsal in the window of the stimulus (src/rehearsal/): who rolls the ball, what the walker says when it cannot get on, and that nobody who
// looks on changes a pose. ./everyDesign.test.ts has the walker in every design that ships.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import type { ExperimentFile, SceneNode, Task } from '../../../src/experiment/types.ts'
import type { MotionEvent } from '../../../src/motion/core.ts'
import { prepareCore } from '../../../src/motion/experiment.ts'
import type { Sight } from '../../../src/rehearsal/port.ts'
import { witnessed } from '../../../src/rehearsal/witness.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'
import { initOf, randomWalk, shipped } from '../motion/experimentHarness.ts'
import { rehearse } from './rehearsalHarness.ts'

beforeAll(() => RAPIER.init())

const AHEAD = { forward: 1, left: 0, turn: 0 }, STOP = { forward: 0, left: 0, turn: 0 }

/** A floor with a goal 40 cm ahead, which gives a reward and puts the animal back; and what stands in the way */
function hall(objects: SceneNode[] = [], floor: [number, number] = [60, 100], fall: 'none' | 'gravity' = 'none'): ExperimentFile {
  const task: Task = {
    variables: {}, end: { maxTrials: 100 },
    stateMachine: { initial: 'run', states: { run: { entry: [{ trial: 'start' }], on: { 'enter:goal': [{ do: [{ reward: { durationMs: 40 } }, { trial: { end: 'found' } }, { teleport: 'start' }], goto: 'run' }] } } } },
  }
  return {
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'hall', task,
    worlds: { hall: {
      fall, objects: [{ type: 'box', id: 'floor', size: [floor[0], 1, floor[1]], position: [0, -0.5, 0] }, ...objects],
      spawns: { start: { position: [0, 0, 20] } }, zones: { goal: { position: [0, 2, -20], size: [20, 4, 6] } },
    } },
  } as ExperimentFile
}

describe('who rolls the ball', () => {
  it('nobody until somebody is asked: the animal stands, and no heartbeat has a word of it', () => {
    const rehearsal = rehearse(hall())
    rehearsal.run(2)
    expect([rehearsal.drives, new Set(rehearsal.poses().map(({ z }) => z)).size]).toEqual([[], 1])
  })

  it('the walker gives way to the keys at this window, which are said until they are let go, and once that they are', () => {
    const rehearsal = rehearse(hall())
    rehearsal.walk(true)
    rehearsal.run(1)
    expect(new Set(rehearsal.drives.map(({ by }) => by))).toEqual(new Set(['walker']))
    const before = rehearsal.drives.length
    rehearsal.keys({ ...AHEAD, forward: -0.6 })
    rehearsal.run(0.3)
    rehearsal.keys(STOP)
    rehearsal.run(1)
    const { drives, driver, poses } = rehearsal, own = drives.slice(before).filter(({ by }) => by === 'keys')
    expect([driver, own.filter(({ forward }) => !forward).length, drives.at(-1)]).toEqual([undefined, 1, { by: 'keys', ...STOP }])
    expect(own.length).toBeGreaterThan(10)
    // It stands where it was let go, until the walker is asked again
    const [last, then] = [poses().at(-1)!, poses().at(-10)!]
    expect([last.x, last.z]).toEqual([then.x, then.z])
    rehearsal.walk(true)
    rehearsal.run(10, () => rehearsal.of('reward').length > 0)
    expect(rehearsal.of('reward')).toHaveLength(1)
  })

  it('a key whose window hangs holds for half a second, and not for ever', () => {
    const rehearsal = rehearse(hall())
    rehearsal.keys({ ...AHEAD, forward: 0.5 })
    rehearsal.run(3)
    const moved = rehearsal.poses().map(({ z }) => 20 - z).at(-1)!
    // Half a second of it here, and as long again at the ball after the last word
    expect(moved).toBeGreaterThan(12)
    expect(moved).toBeLessThan(26)
  })
})

describe('a walker that cannot get on', () => {
  const wall: SceneNode = { type: 'wall', id: 'wall', from: [-30, 0], to: [30, 0], height: 10 }

  it('says that no way leads to the reward, gives up and stands; put back to the start, it tries again', async () => {
    const rehearsal = rehearse(hall([wall])), troubles = () => rehearsal.of('walker').map(({ trouble, zone, world, gave_up }) => [trouble, zone, world, gave_up])
    rehearsal.walk(true)
    rehearsal.run(4)
    expect(troubles()).toEqual([['no_way', 'goal', 'hall', false]])
    rehearsal.run(20)
    expect(troubles()).toEqual([['no_way', 'goal', 'hall', false], ['no_way', 'goal', 'hall', true]])
    expect(rehearsal.drives.at(-1)).toEqual({ by: 'walker', ...STOP })
    rehearsal.ask({ teleport: 'start' })
    rehearsal.run(10)
    expect(troubles()).toHaveLength(4)
    expect(rehearsal.wrong).toEqual([])
  })

  it('says that it fell off the floor, at once, and tries again once somebody has put it back', () => {
    const rehearsal = rehearse(hall([], [60, 100], 'gravity'))
    for (let i = 0; i < 40; i++) {
      rehearsal.keys({ ...STOP, left: 1 })
      rehearsal.run(0.05)
    }
    rehearsal.run(1)
    rehearsal.walk(true)
    rehearsal.run(3)
    expect(rehearsal.of('walker')).toMatchObject([{ trouble: 'fell', gave_up: true }])
    rehearsal.ask({ teleport: 'start' })
    rehearsal.run(10, () => rehearsal.of('reward').length > 0)
    expect(rehearsal.of('reward')).toHaveLength(1)
  })

  it('does not stand without a word if its worker has died or hangs: that is told after some seconds, and once more when it is asked for again', () => {
    for (const silentFrom of [0, 2]) {
      const rehearsal = rehearse(hall(), { silentFrom }), told = () => rehearsal.of('walker').map(({ trouble, gave_up }) => [trouble, gave_up])
      rehearsal.run(1)
      rehearsal.walk(true)
      rehearsal.run(5)
      expect(told()).toEqual([])
      // Its last word was to run on: that is not said again and again
      const { z } = rehearsal.poses().at(-1)!
      rehearsal.run(10)
      expect([told(), rehearsal.poses().at(-1)!.z]).toEqual([[['silent', true]], z])
      // A person can still move the animal, and is no news of the walker
      rehearsal.keys({ ...AHEAD, forward: -0.6 })
      rehearsal.run(10)
      expect([rehearsal.poses().at(-1)!.z > z, rehearsal.driver, told().length]).toEqual([true, 'keys', 1])
      rehearsal.walk(true)
      rehearsal.run(6)
      expect([told().length, rehearsal.wrong]).toEqual([2, []])
    }
  })

  it('has no trouble while an operator holds it', () => {
    const rehearsal = rehearse(hall())
    rehearsal.walk(true)
    rehearsal.run(0.5)
    rehearsal.ask({ freeze: true })
    rehearsal.run(10)
    expect(rehearsal.of('walker')).toEqual([])
    rehearsal.ask({ freeze: false })
    rehearsal.run(20, () => rehearsal.of('reward').length > 1)
    expect(rehearsal.of('reward').length).toBeGreaterThan(1)
  })
})

it('whoever looks on changes nothing: the same samples give the same poses and events, to the last bit', () => {
  for (const id of ['context-a-b-a', 'figure-eight', 'terraces']) {
    const init = initOf(shipped(id)), samples = randomWalk(1500, { seed: 3 }), sights: Sight[] = []
    const played = (look: boolean) => {
      const said: Array<MotionEvent | TaskRecord> = [], create = prepareCore(RAPIER, init)
      const core = (look ? witnessed(create, init.experiment.initialWorld, sight => sights.push(sight)) : create)(0, event => said.push(event), { log: record => said.push(record), renderState() {} })
      const poses = samples.map((sample, i) => {
        if (i === 700) void core.perform!({ teleport: 'start' }, { source: 'operator' })
        return core.apply({ ...sample, seq_source: 'device' })
      })
      return JSON.stringify([poses, said, core.epoch, core.lastSeq, core.stats])
    }
    expect(played(true)).toBe(played(false))
    // It sees the animal where it is after each sample: where the next pose goes on from
    expect(sights).toHaveLength(samples.length)
    expect(sights.every(({ zones, news }, i) => zones.length < 5 && news >= (sights[i - 1]?.news ?? 0))).toBe(true)
    expect(sights[699]!.steps).toBeGreaterThan(0)
    expect(sights[700]!.steps).toBe(0)
  }
})

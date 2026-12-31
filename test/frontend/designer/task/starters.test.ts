import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { needsOwnSeed } from '../../../../src/compiler/trials.ts'
import { GENERATORS, generateExperiment } from '../../../../src/designer/generators/index.ts'
import { rewardIn, runningStates, sidesOf, startersFor, targetsOf } from '../../../../src/designer/task/starters.ts'
import { flowAt } from '../../../../src/designer/task/parts.ts'
import type { ExperimentFile } from '../../../../src/experiment/types.ts'
import { compiledTask, plainGrounds, rehearse } from './running.ts'
import { alternation, draftOf, radial, timed } from './tasks.ts'

const bare = (id: string): ExperimentFile => {
  const { task: _task, ...file } = structuredClone(generateExperiment(id))
  return file
}
const errors = (file: ExperimentFile) =>
  compileExperiment(file, { rapierVersion: '0.14.0' }).diagnostics.filter(d => d.severity === 'error').map(d => d.message)

describe('tasks to begin with', () => {
  it('work in every maze as they are', () => {
    for (const { id, kind } of GENERATORS) {
      if (kind !== 'maze') continue
      const file = bare(id)
      const world = file.worlds[file.initialWorld]!
      const starters = startersFor(world, 5)
      expect(starters.length).toBeGreaterThanOrEqual(4)
      expect(starters.length).toBeLessThanOrEqual(5)
      for (const starter of starters) {
        expect(starter.task === null).toBe(starter.needs !== null)
        if (!starter.task) continue
        const whole: ExperimentFile = { ...file, version: '1.1', task: starter.task }
        expect([id, starter.id, errors(whole)]).toEqual([id, starter.id, []])
        const { ended, fault } = rehearse(compiledTask(whole), { grounds: plainGrounds(whole), speed: 20 })
        expect([id, starter.id, fault, ['whenBlocksDone', 'maxTrials', 'endSession'].includes(ended)])
          .toEqual([id, starter.id, null, true])
      }
    }
  })
  it('that draw something have another order of trials in every session', () => {
    const tasks = startersFor(bare('tMaze').worlds.maze!, 5).flatMap(({ task }) => task ?? [])
    const drawing = tasks.filter(({ trials }) => trials?.factors)
    expect(drawing.map(({ trials }) => [trials!.seed, needsOwnSeed(trials)])).toEqual([[5, true]])
  })
  it('know a goal from other zones and left from right', () => {
    const world = bare('figureEight').worlds.maze!
    expect(targetsOf(world)).toEqual(['rewardLeft', 'rewardRight'])
    expect(sidesOf(world, ['rewardRight', 'rewardLeft'])).toEqual({ left: 'rewardLeft', right: 'rewardRight' })
    // Seen by an animal that looks the other way, the sides change
    world.spawns.start!.heading = 180
    expect(sidesOf(world, ['rewardRight', 'rewardLeft'])).toEqual({ left: 'rewardRight', right: 'rewardLeft' })
  })
  it('say what they need where there is no zone', () => {
    const world = bare('tMaze').worlds.maze!
    delete world.zones
    expect(startersFor(world, 1).map(({ id, needs }) => [id, needs])).toEqual([
      ['reward', 'a zone to run to'], ['alternation', 'two zones to choose between'], ['choice', 'two zones to choose between'],
      ['free', null],
    ])
  })
})

describe('a reward in a zone', () => {
  it('begins a task where there is none', () => {
    const file = bare('openField')
    rewardIn(draftOf(file), 'goal')
    expect(errors(file)).toEqual([])
    expect(rehearse(compiledTask(file), { grounds: plainGrounds(file), speed: 20 }))
      .toMatchObject({ rewards: 100, ended: 'maxTrials' })
  })
  it('does what the task does in another one', () => {
    const file = structuredClone(generateExperiment('linearTrack'))
    file.worlds.maze!.zones!.middle = { position: [0, 5, -50], size: [10, 10, 10] }
    const at = rewardIn(draftOf(file), 'middle')!
    expect(flowAt(file.task!, at)!.transition)
      .toEqual({ do: [{ reward: { durationMs: 70 } }, { trial: { end: 'rewarded' } }], goto: 'betweenTrials' })
    expect(errors(file)).toEqual([])
  })
  it('is added where the task waits for it already, once', () => {
    const file = alternation()
    rewardIn(draftOf(file), 'goalLeft')
    const again = structuredClone(file)
    rewardIn(draftOf(again), 'goalLeft')
    expect(file.task!.stateMachine.states.choose!.on!['enter:goalLeft'])
      .toEqual([{ do: [{ reward: { durationMs: 70 } }, { set: { choice: 'left' } }], goto: 'judge' }])
    expect(again).toEqual(file)
  })
  it('goes to a state in which the animal runs', () => {
    expect(runningStates({ file: timed() })).toEqual(['run'])
    expect(runningStates({ file: radial() })).toEqual(['forage'])
  })
})

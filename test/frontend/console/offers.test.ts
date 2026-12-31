// What an experiment of v1 offers to whoever runs it (src/console/offers.ts), by the files that are shipped and by some that somebody could write.
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { offersIn } from '../../../src/console/offers.ts'
import { parseExperimentText } from '../../../src/experiment/parse.ts'
import { shipped } from './bothStandIns.ts'

const taskOf = (task: object, more: object = {}) => offersIn(JSON.stringify({ worlds: { a: {} }, task, ...more }))

describe('what an experiment offers', () => {
  it('is how its trials can end, what it plans, and what of its task can be set', () => {
    expect(offersIn(shipped('t-maze-alternation'))).toEqual({
      worlds: ['maze'], hasTrials: true, outcomes: ['correct', 'error'],
      blocks: [{ id: 'shaping', trials: 10 }, { id: 'delay2', trials: 40 }, { id: 'delay5', trials: 40 }, { id: 'delay10', trials: 40 }], mostTrials: 130, mostS: 5400,
      values: [
        { name: 'choice', isPerTrial: true }, { name: 'rewardedSide', isPerTrial: false }, { name: 'correction', isPerTrial: false },
        { name: 'rewardMs', isPerTrial: false, setting: { label: 'Reward', unit: 'ms', min: 20, max: 300, initial: 60 } }
      ],
      buttons: [],
      reward: { ms: 60 }, rewardSetting: 'rewardMs'
    })
    expect(offersIn(shipped('evidence-towers')).worlds).toHaveLength(20)
    expect(offersIn(shipped('context-random')).outcomes).toEqual(['wrongPlace', 'missed', 'rewarded'])
    expect(offersIn(shipped('longer-corridor'))).not.toHaveProperty('reward') // of several sizes
  })

  it('has all the outcomes of every shipped experiment, wherever its task ends a trial', () => {
    const names = readdirSync(path.resolve(import.meta.dirname, '../../../public/experiments'), { withFileTypes: true }).filter(entry => entry.isDirectory()).map(({ name }) => name)
    expect(names.length).toBeGreaterThan(20)
    for (const name of names) {
      const text = shipped(name), ends = [...text.matchAll(/"trial"\s*:\s*\{\s*"end"\s*:\s*"(\w+)"/g)].map(([, end]) => end!), { diagnostics } = parseExperimentText(text)
      expect([diagnostics.filter(({ severity }) => severity === 'error'), offersIn(text).outcomes]).toEqual([[], [...new Set(ends)]])
    }
  })

  it('is nothing to count without a task, or with one that begins no trial', () => {
    expect(offersIn('\uFEFF{"worlds": {"a": {}, "b": {}}}')).toEqual({ worlds: ['a', 'b'], hasTrials: false, outcomes: [], blocks: [], values: [], buttons: [] })
    expect(taskOf({ stateMachine: { states: { run: { entry: [{ freeze: false }] } } } }).hasTrials).toBe(false)
    expect(taskOf({ stateMachine: { states: { run: { entry: [{ trial: 'start' }] } } } })).toMatchObject({ hasTrials: true, outcomes: [] })
  })

  it('does not take a state or a variable that is called trial for one', () => {
    const task = { variables: { trial: { initial: 1 }, note: { initial: 'x' } }, stateMachine: { states: { trial: { entry: [{ trial: 'start' }], on: { 'enter:end': [{ do: [{ trial: { end: 'hit' } }] }] } } } } }
    expect(taskOf(task)).toMatchObject({ hasTrials: true, outcomes: ['hit'], values: [{ name: 'trial' }, { name: 'note' }] })
  })

  it('has the outcomes that only a button gives', () => {
    const task = { buttons: { lost: { label: 'Not counted', do: [{ trial: { end: 'lost' } }, { trial: 'start' }] } }, stateMachine: { states: { run: { entry: [{ trial: 'start' }], on: { 'enter:end': [{ do: [{ trial: { end: 'hit' } }] }] } } } } }
    expect(taskOf(task)).toMatchObject({ hasTrials: true, outcomes: ['lost', 'hit'] })
  })

  it('has of a setting with a list of values those within its limits, and no unit where the file has none; a count over the last trials is only told', () => {
    const setting = { label: 'Laps', min: 2, max: 8 }, variables = { laps: { enum: [1, 2, 8, 10], initial: 2, setting }, pause: { initial: 5 }, right: { countOf: 'hit', inLast: 10 } }
    expect(taskOf({ variables, stateMachine: {} }).values).toEqual([{ name: 'laps', isPerTrial: false, setting: { ...setting, unit: '', initial: 2, values: [2, 8] } }, { name: 'pause', isPerTrial: false }, { name: 'right', isPerTrial: false }])
  })

  it('has its buttons in the order of the file, and which of them mean the trial that runs', () => {
    const buttons = {
      probes: { label: 'Five probes', do: [{ set: { left: 5 } }] }, skip: { label: 'Skip it', do: [{ trial: { end: 'skipped' } }, { trial: 'start' }] }, home: { label: 'Home', do: [{ teleport: 'start' }] },
    }
    expect(taskOf({ buttons, stateMachine: {} }).buttons).toEqual([{ name: 'probes', label: 'Five probes', isOfTrial: false }, { name: 'skip', label: 'Skip it', isOfTrial: true }, { name: 'home', label: 'Home', isOfTrial: true }])
  })

  it('has the size of a reward from the setting that says it, in its own unit, and from no other value', () => {
    const rewardOf = (reward: object, variable: object) => {
      const { reward: size, rewardSetting } = taskOf({ variables: { size: variable }, stateMachine: { states: { run: { entry: [{ reward }] } } } })
      return [size, rewardSetting]
    }
    const setting = { label: 'Reward', min: 1, max: 9 }
    expect(rewardOf({ volumeUl: { var: 'size' } }, { initial: 4, setting })).toEqual([{ ul: 4 }, 'size'])
    expect(rewardOf({ durationMs: { var: 'size' } }, { initial: 4 })).toEqual([undefined, undefined])
  })

  it('has the size of the reward that the animal earns, whatever a button gives; and that of a button where nothing else gives water', () => {
    const buttons = { drops: { label: 'Two drops', do: [{ reward: { durationMs: 40 } }, { reward: { durationMs: 40 } }] } }, setting = { label: 'Reward', min: 20, max: 300 }
    const stateMachine = { states: { run: { entry: [{ reward: { durationMs: { var: 'rewardMs' } } }] } } }
    expect(taskOf({ variables: { rewardMs: { initial: 60, setting } }, buttons, stateMachine })).toMatchObject({ reward: { ms: 60 }, rewardSetting: 'rewardMs' })
    expect(taskOf({ buttons, stateMachine: {} }).reward).toEqual({ ms: 40 })
  })

  it('ends after the trials of its blocks, unless it says otherwise', () => {
    const blocks = { trials: { blocks: [{ id: 'a', trials: 10 }, { id: 'b', trials: 5 }] } }, most = (end?: object) => taskOf({ ...blocks, stateMachine: {}, ...(end && { end }) }).mostTrials
    expect([most(), most({ maxTrials: 12 }), most({ maxTrials: 40 }), most({ whenBlocksDone: false }), most({ whenBlocksDone: false, maxTrials: 40 })]).toEqual([15, 12, 15, undefined, 40])
  })
})

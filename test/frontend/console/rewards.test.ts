// What the rewards of an experiment come to on a rig (src/console/rewards.ts): which sizes a task can ask for, wherever its file says them, and
// what the rig would do with each. The table of the second part is that of the rig runtime, too (test/backend/runtime/test_reward_forecast.py).
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { pulseFor, sizesIn } from '../../../src/console/rewards.ts'
import type { Size, WhyNot } from '../../../src/console/rewards.ts'
import table from './rewardCases.json' with { type: 'json' }

const SHIPPED = path.resolve(import.meta.dirname, '../../../public/experiments')
/** A task that gives this reward, with whatever else its file has */
const experiment = (reward: object, { states = {}, worlds = {}, ...task }: Record<string, object> = {}): string =>
  JSON.stringify({ worlds: { room: {}, ...worlds }, task: { ...task, stateMachine: { initial: 'run', states: { run: { on: { 'enter:goal': [{ do: [{ reward }] }] } }, ...states } } } })

describe('the sizes that a task can ask for', () => {
  it('are each told once, wherever the file says them, the least first', () => {
    const states = {
      first: { entry: [{ reward: { durationMs: 40 } }, { freeze: true }] }, second: { exit: [{ reward: { volumeUl: 4 } }] },
      third: { always: [{ do: [{ reward: { durationMs: 40 } }] }], on: { 'timer:late': [{ goto: 'first' }, { do: [{ reward: { durationMs: 5 } }] }] } }
    }
    expect(sizesIn(experiment({ durationMs: 70 }, { states }))).toEqual({ sizes: [{ ms: 5 }, { ms: 40 }, { ms: 70 }, { ul: 4 }], isOpen: false })
    expect(sizesIn('\uFEFF{"worlds": {"reward": {}}}')).toEqual({ sizes: [], isOpen: false })
    // A state can have this name, too
    expect(sizesIn(experiment({ durationMs: 70 }, { states: { reward: { entry: [{ trial: 'start' }] } } })).sizes).toEqual([{ ms: 70 }])
  })

  it('that a block gives are those of the blocks, and of the worlds only where a block leaves it to them', () => {
    const reward = { durationMs: { param: 'ms' } }, worlds = { a: { taskParams: { ms: 10 } }, b: { taskParams: { ms: 20, other: 5 } } }
    const blocks = (...params: Array<object | undefined>) => ({ trials: { blocks: params.map((params, i) => ({ id: `b${i}`, trials: 5, params })) }, worlds })
    expect(sizesIn(experiment(reward, blocks({ ms: 80 }, { ms: 60 }))).sizes).toEqual([{ ms: 60 }, { ms: 80 }])
    expect(sizesIn(experiment(reward, blocks({ ms: 80 }, undefined))).sizes).toEqual([{ ms: 10 }, { ms: 20 }, { ms: 80 }])
    expect(sizesIn(experiment(reward, { worlds })).sizes).toEqual([{ ms: 10 }, { ms: 20 }])
  })

  it('that a factor draws are all that it can draw, and of a range its two ends', () => {
    const of = (factor: object) => sizesIn(experiment({ volumeUl: { factor: 'ul' } }, { trials: { factors: { ul: factor } } })).sizes
    expect([of({ choice: [4, 2] }), of({ balancedShuffle: [3, 3, 1] }), of({ uniform: [2, 6] })]).toEqual([[{ ul: 2 }, { ul: 4 }], [{ ul: 1 }, { ul: 3 }], [{ ul: 2 }, { ul: 6 }]])
  })

  it('that a variable has are its first one and all that are given to it; one that the task works out nobody knows before', () => {
    const reward = { durationMs: { var: 'ms' } }
    const set = (...values: unknown[]) => ({ far: { entry: values.map(value => ({ set: { ms: value } })) } })
    const of = (variables: object, states: object = {}, more = {}) => sizesIn(experiment(reward, { variables, states, ...more }))
    expect(of({ ms: { initial: 70 } })).toEqual({ sizes: [{ ms: 70 }], isOpen: false })
    expect(of({ ms: { initial: 70 } }, set(30, { factor: 'f' }), { trials: { factors: { f: { choice: [90] } } } })).toEqual({ sizes: [{ ms: 30 }, { ms: 70 }, { ms: 90 }], isOpen: false })
    expect(of({ ms: { initial: 70, enum: [70, 50] } }, set(50))).toEqual({ sizes: [{ ms: 50 }, { ms: 70 }], isOpen: false })
    expect(of({ ms: { initial: 70 } }, set({ add: 5 }))).toEqual({ sizes: [{ ms: 70 }], isOpen: true })
    // Two that hand their values to each other end somewhere
    expect(of({ ms: { initial: 70 }, last: { initial: 20 } }, { far: { entry: [{ set: { ms: { var: 'last' }, last: { var: 'ms' } } }] } })).toEqual({ sizes: [{ ms: 20 }, { ms: 70 }], isOpen: false })
    // How many of the last trials ended well is known as little
    expect(of({ ms: { countOf: 'hit', inLast: 5 } })).toEqual({ sizes: [], isOpen: true })
    // What another variable gets changes no reward
    expect(of({ ms: { initial: 70 }, laps: { initial: 0 } }, { far: { entry: [{ set: { laps: { add: 1 } } }] } })).toEqual({ sizes: [{ ms: 70 }], isOpen: false })
  })

  it('that a setting has are what it starts as, or what was chosen for that, and what the task and a button make of it', () => {
    const setting = { label: 'Reward', unit: 'ms', min: 20, max: 300 }, reward = { durationMs: { var: 'ms' } }, variables = { ms: { initial: 70, setting } }
    expect(sizesIn(experiment(reward, { variables }))).toEqual({ sizes: [{ ms: 70 }], isOpen: false })
    expect(sizesIn(experiment(reward, { variables }), { ms: 50 }).sizes).toEqual([{ ms: 50 }])
    const buttons = { more: { label: 'More', do: [{ set: { ms: 90 } }] }, one: { label: 'One', do: [{ reward: { durationMs: 40 } }] } }
    expect(sizesIn(experiment(reward, { variables, buttons })).sizes).toEqual([{ ms: 40 }, { ms: 70 }, { ms: 90 }])
    // One that says something else is no size of a reward
    expect(sizesIn(experiment({ durationMs: 70 }, { variables }))).toEqual({ sizes: [{ ms: 70 }], isOpen: false })
  })

  it('are known of every experiment that is shipped', () => {
    const all = readdirSync(SHIPPED, { withFileTypes: true }).filter(one => one.isDirectory()).map(({ name }) => [name, sizesIn(readFileSync(path.join(SHIPPED, name, `${name}.experiment.json`), 'utf8'))] as const)
    expect(all.length).toBeGreaterThan(20)
    expect(all.filter(([, { sizes }]) => !sizes.length)).toEqual([])
    expect(all.filter(([, { sizes, isOpen }]) => isOpen || sizes.length > 1).map(([name, { sizes, isOpen }]) => [name, { sizes, isOpen }])).toEqual([
      ['longer-corridor', { sizes: [{ ms: 40 }, { ms: 55 }, { ms: 70 }], isOpen: false }], // one for each world
      ['radial-eight-arm', { sizes: [{ ms: 40 }, { ms: 80 }], isOpen: false }],
      ['s-winding', { sizes: [{ ms: 30 }], isOpen: true }] // and more for each slab
    ])
  })
})

it.each(table.cases)('the rig does with a reward what the page says before: $name', ({ limits: [maxPulseMs, minIntervalMs, maxTotalMsPerSession], points, size, ms, why }) => {
  const water = { limits: { maxPulseMs: maxPulseMs!, minIntervalMs: minIntervalMs!, maxTotalMsPerSession: maxTotalMsPerSession! }, points: points as Array<[number, number]> | null }
  expect(pulseFor(size as Size, water)).toMatchObject({ ms, why: why as WhyNot })
})

it('how much water a pulse gives is known between the points that somebody has measured, and nowhere else', () => {
  const water = { limits: { maxPulseMs: 300, minIntervalMs: 20, maxTotalMsPerSession: 60_000 }, points: [[30, 1.5], [70, 4], [150, 9]] as Array<[number, number]> }
  expect([30, 50, 70, 150, 29.9, 151].map(ms => pulseFor({ ms }, water).ul)).toEqual([1.5, 2.75, 4, 9, null, null])
  expect(pulseFor({ ms: 70 }, { ...water, points: null })).toEqual({ ms: 70, ul: null, why: '' })
  expect(pulseFor({ ul: 4 }, water)).toEqual({ ms: 70, ul: 4, why: '' })
})

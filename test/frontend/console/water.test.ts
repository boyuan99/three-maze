// Where the task of an experiment gives water (src/console/water.ts): in the experiments that come with the app, which a
// person can look up, and in small tasks for each rule.
import { describe, expect, it } from 'vitest'
import { waterIn } from '../../../src/console/water.ts'
import type { Action, ExperimentFile, State, Task, Transition } from '../../../src/experiment/types.ts'
import { corridor, designOf, fileOf, shipped, shippedDesigns } from './designs.ts'

const water = (file: ExperimentFile, world = file.initialWorld) => [...waterIn(file, world)].sort().join(' ')
const numbered = (name: string, count: number) => Array.from({ length: count }, (_, i) => `${name}${i + 1}`).sort().join(' ')

describe('the experiments that come with the app', () => {
  const REWARDED: Record<string, string> = {
    'context-a-b-a': 'reward', 'context-random': 'reward', 'cue-rotation': numbered('spot', 12), 'day-to-night': numbered('spot', 12), detour: 'goal',
    'endless-corridor': 'rewardSite', 'familiar-novel': 'reward', 'figure-eight': 'rewardLeft rewardRight', 'flow-corridor': 'lapEnd',
    'grid-labyrinth': 'goal', hallway01: 'rewardAhead rewardBehind', hallway02: 'rewardAhead rewardBehind', hallway04: 'rewardAhead rewardBehind',
    'hidden-goal-arena': 'goal', 'l-corridor': 'reward', 'linear-track': 'farEnd nearEnd', 'longer-corridor': 'reward', 'night-corridor': 'lastLamp',
    'object-field': ['a', 'b', 'c', 'd'].flatMap(row => [1, 2, 3, 4].map(n => row + n)).join(' '), 'object-moved': numbered('spot', 8),
    'plus-maze': 'eastEnd westEnd', 'rule-reversal': 'goalLeft goalRight', 's-mirrored': 'reward', 's-track': 'farEnd nearEnd', 's-winding': 'endLeft endRight',
    't-maze-alternation': 'goalLeft goalRight', terraces: 'summit', 'three-rooms': 'reward', 'valve-calibration': '', 'y-maze-gratings': 'upright'
  }

  it('each have their zones, the same in every world', () => {
    const rewarded = Object.fromEntries(shippedDesigns.filter(name => !['evidence-towers', 'radial-eight-arm'].includes(name)).map((name) => {
      const file = fileOf(shipped(name)), worlds = new Set(Object.keys(file.worlds).map(world => water(file, world)))
      return [name, [...worlds].join(' | ')]
    }))
    expect(rewarded).toEqual(REWARDED)
  })

  it('or each world its own: the side with more towers, and the arms that are open', () => {
    const towers = fileOf(shipped('evidence-towers')), arms = fileOf(shipped('radial-eight-arm'))
    for (const world of Object.keys(towers.worlds)) {
      const [, left, right] = /^left(\d)right(\d)/.exec(world)!.map(Number)
      expect(water(towers, world), world).toBe(left! > right! ? 'goalLeft' : 'goalRight')
    }
    expect([water(arms, 'open1248'), water(arms, 'allOpen')]).toEqual(['arm1End arm2End arm4End arm8End', numbered('arm', 8).replaceAll(/\d/g, '$&End')])
  })
})

describe('a zone', () => {
  const REWARD: Action = { reward: { durationMs: 50 } }
  const zones = { a: { position: [0, 4, -20], size: [12, 8, 10] }, b: { position: [0, 4, -60], size: [12, 8, 10] } } satisfies ExperimentFile['worlds'][string]['zones']
  const file = (states: Record<string, State>, more: Partial<Task> = {}): ExperimentFile =>
    fileOf(designOf({ day: corridor({ zones, taskParams: { side: 'a' } }), dusk: corridor({ zones, taskParams: { side: 'b' } }) }, { ...more, stateMachine: { initial: 'run', states } }))

  it('gives it at once, when it is left, or from the state behind it', () => {
    expect(water(file({ run: { on: { 'enter:a': [{ do: [REWARD] }] } } }))).toBe('a')
    expect(water(file({ run: { on: { 'exit:a': [{ do: [REWARD] }] } } }))).toBe('a')
    expect(water(file({ run: { on: { 'enter:a': [{ goto: 'given' }] } }, given: { entry: [REWARD] } }))).toBe('a')
    expect(water(file({ run: { on: { 'enter:a': [{ goto: 'given' }], 'enter:b': [{ goto: 'given' }] }, exit: [REWARD] }, given: {} }))).toBe('a b')
    expect(water(file({ run: { on: { 'enter:a': [{ goto: 'judge' }] } }, judge: { always: [{ do: [REWARD], goto: 'run' }] } }))).toBe('a')
  })

  it('gives it for staying there, by the timer that was started for it and by no other', () => {
    const timer = (id: string): Action => ({ timer: { start: id, duration: 2 } }), on = { 'timer:stay': [{ do: [REWARD] }], 'timer:stray': [{ goto: 'run' }] }
    const states: Record<string, State> = { run: { on: { 'enter:a': [{ do: [timer('stay')] }], 'enter:b': [{ do: [timer('stray')] }], 'exit:a': [{ do: [{ timer: { cancel: 'stay' } }] }], ...on } } }
    expect(water(file(states))).toBe('a')
  })

  it('gives it for a number that the end of the trial may change', () => {
    const reached = (then: Action[]): Record<string, State> => ({
      run: { on: { 'enter:a': [{ do: [{ set: { lately: 0 } }, ...then], goto: 'judge' }] } },
      judge: { always: [{ if: { var: 'lately', ge: 1 }, do: [REWARD], goto: 'run' }, { goto: 'run' }] },
    })
    const variables: Task['variables'] = { lately: { countOf: 'good', inLast: 3 } }
    expect(water(file(reached([]), { variables }))).toBe('')
    expect(water(file(reached([{ trial: { end: 'good' } }]), { variables }))).toBe('a')
  })

  it('that only comes before another one does not', () => {
    expect(water(file({ run: { on: { 'enter:a': [{ goto: 'open' }] } }, open: { on: { 'enter:b': [{ do: [REWARD], goto: 'run' }] } } }))).toBe('b')
  })

  it('does not give what comes later, for another trial or in another place, but all that is given in the instant of the crossing', () => {
    const wait: Action = { timer: { start: 'wait', duration: 2 } }, others: Action[] = [{ trial: 'start' }, { teleport: 'start' }, { switchWorld: 'dusk' }, { endSession: {} }]
    const later = (...actions: Action[]) => water(file({ run: { on: { 'enter:a': [{ do: actions, goto: 'given' }] } }, given: { entry: [wait], on: { 'timer:wait': [{ do: [REWARD] }] } } }))
    expect([[], ...others.map(one => [one]), [{ trial: { end: 'good' } } as Action]].map(actions => later(...actions))).toEqual(['a', '', '', '', '', 'a'])
    for (const one of others) {
      expect(water(file({ run: { on: { 'enter:a': [{ do: [one, REWARD] }] } } })), JSON.stringify(one)).toBe('a')
      expect(water(file({ run: { on: { 'enter:a': [{ do: [one], goto: 'given' }] } }, given: { entry: [REWARD] } })), JSON.stringify(one)).toBe('a')
    }
  })

  it('gives what is judged at once after the animal was put somewhere, by the values that hold there', () => {
    // The judge goes by the choice at the zone, and by the side of the world in which the animal is by then: a by day, b at dusk
    const judged = (side: string, ...actions: Action[]) => water(file({
      run: { on: { 'enter:a': [{ do: [{ set: { choice: side } }, ...actions], goto: 'judge' }] } },
      judge: { always: [{ if: { var: 'choice', eq: { param: 'side' } }, do: [REWARD], goto: 'run' }, { goto: 'run' }] }
    }, { variables: { choice: { initial: 'none' } } }))
    expect([judged('a'), judged('b')]).toEqual(['a', ''])
    expect([judged('a', { teleport: 'start' }), judged('b', { teleport: 'start' })]).toEqual(['a', ''])
    expect([judged('a', { switchWorld: 'dusk' }), judged('b', { switchWorld: 'dusk' })]).toEqual(['', 'a'])
    // Which world it goes to nobody knows, and whether the new trial has set the choice back
    expect([judged('b', { switchWorld: { world: { var: 'choice' } } }), judged('b', { trial: 'start' })]).toEqual(['a', 'a'])
  })

  it('does not give what stands behind a condition that holds in any case', () => {
    // The side of the world is the wrong one: water is what comes otherwise
    const go = (side: string): Transition[] => [{ do: [{ set: { choice: side } }], goto: 'judge' }], isWrong = { var: 'choice', eq: { param: 'side' } }
    const task = file({ run: { on: { 'enter:a': go('a'), 'enter:b': go('b') } }, judge: { always: [{ if: isWrong, goto: 'run' }, { do: [REWARD], goto: 'run' }] } }, { variables: { choice: { initial: 'none' } } })
    expect(water(task)).toBe('b')
    const first = (...transitions: Transition[]) => water(file({ run: { on: { 'enter:a': [...transitions, { do: [REWARD] }] } } }))
    expect([first({ goto: 'run' }), first({ if: { param: 'side', eq: 'a' }, goto: 'run' }), first({ if: { param: 'side', eq: 'b' }, goto: 'run' }), first({ if: { var: 'laps', ge: 3 }, goto: 'run' })])
      .toEqual(['', '', 'a', 'a'])
    // Another event of the same state has its own turn
    expect(water(file({ run: { on: { 'enter:a': [{ goto: 'run' }], 'exit:a': [{ do: [REWARD] }] } } }))).toBe('a')
  })

  it('gives what comes after the world has changed around the animal, as that world decides', () => {
    const around = (world: string): Action => ({ switchWorld: { world, keep: 'pose' } })
    const sign = (guard?: Transition['if']) => file({
      run: { on: { 'enter:a': [{ do: [around('dusk'), { timer: { start: 'read', duration: 1 } }], goto: 'reads' }] } },
      reads: { on: { 'timer:read': [{ ...guard ? { if: guard } : {}, do: [REWARD, { switchWorld: 'day' }], goto: 'run' }] } },
    })
    expect([water(sign()), water(sign({ param: 'side', eq: 'b' })), water(sign({ param: 'side', eq: 'a' }))]).toEqual(['a', 'a', ''])
    // Which world that is may differ from trial to trial: then nothing speaks against it
    const drawn = sign({ param: 'side', eq: 'a' })
    drawn.task!.stateMachine.states.run!.on!['enter:a']![0]!.do![0] = { switchWorld: { world: { param: 'next' }, keep: 'pose' } }
    expect(water(drawn)).toBe('a')
    // Nor does it guess where the animal is after a switch that puts it somewhere
    const put = sign()
    put.task!.stateMachine.states.run!.on!['enter:a']![0]!.do![0] = { switchWorld: 'dusk' }
    expect(water(put)).toBe('')
  })

  it('gives it if what the world has decides so, or what was set on the way, but not if that is against it', () => {
    const judge = (side: string): Transition[] => [{ do: [{ set: { choice: side } }], goto: 'judge' }]
    const task = file({
      run: { on: { 'enter:a': judge('a'), 'enter:b': judge('b') } },
      judge: { always: [{ if: { var: 'choice', eq: { param: 'side' } }, do: [REWARD], goto: 'run' }, { goto: 'run' }] }
    }, { variables: { choice: { initial: 'none' } } })
    expect([water(task, 'day'), water(task, 'dusk')]).toEqual(['a', ''])
    // Nothing leads the task to dusk
    const both = structuredClone(task)
    both.task!.stateMachine.states.run!.on!['timer:x'] = [{ do: [{ switchWorld: 'dusk' }] }]
    expect([water(both, 'day'), water(both, 'dusk')]).toEqual(['a', 'b'])
  })

  it('counts if it depends on the trial, or on what nobody knows', () => {
    const when = (guard: object, set: Action[] = []) => water(file({ run: { on: { 'enter:a': [{ do: set, goto: 'judge' }] } }, judge: { always: [{ if: guard as never, do: [REWARD], goto: 'run' }, { goto: 'run' }] } },
      { variables: { laps: { initial: 0 }, kept: { initial: 0 } }, trials: { seed: 1, factors: { side: { choice: ['a', 'b'] } }, blocks: [{ id: 'one', trials: 9 }] } }))
    expect(when({ factor: 'side', eq: 'a' })).toBe('a')
    expect(when({ var: 'laps', ge: 3 })).toBe('a')
    expect(when({ var: 'laps', ge: 3 }, [{ set: { laps: 1 } }])).toBe('')
    expect(when({ var: 'laps', ge: 3 }, [{ set: { laps: 1 } }, { set: { laps: { add: 2 } } }])).toBe('a')
    expect(when({ var: 'laps', ge: 3 }, [{ set: { laps: { add: 2 } } }])).toBe('a')
    expect(when({ var: 'kept', ge: 3 }, [{ set: { laps: 1 } }, { set: { kept: { var: 'laps' } } }])).toBe('')
    expect(when({ var: 'kept', ge: 3 }, [{ set: { kept: 1 } }, { set: { kept: { var: 'laps' } } }])).toBe('a')
  })

  it('of a task that goes round and round is looked at to an end, and one without a task gives nothing', () => {
    const round: State = { always: [{ do: [{ set: { laps: { add: 1 } } }], goto: 'round' }] }
    expect(water(file({ run: { on: { 'enter:a': [{ do: [{ set: { laps: 0 } }], goto: 'round' }] } }, round }, { variables: { laps: { initial: 0 } } }))).toBe('')
    expect(water(fileOf(designOf({ day: corridor() })))).toBe('')
  })
})

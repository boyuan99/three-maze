import { describe, expect, it } from 'vitest'
import { holdsIn, situationIn, situationsOf, worldsOf } from '../../../../src/designer/task/situation.ts'
import type { ExperimentFile } from '../../../../src/experiment/types.ts'
import { alternation, doorway, timed } from './tasks.ts'

/** Two worlds with a zone of the same name and one of their own each; the task goes from one to the other. */
function twoWorlds(): ExperimentFile {
  const { worlds, ...file } = alternation()
  const [a, b] = [structuredClone(worlds.maze!), structuredClone(worlds.maze!)]
  a.zones!.door = { position: [0, 5, -20], size: [10, 10, 10] }
  a.taskParams = { world: 'a' }
  b.taskParams = { world: 'b' }
  return {
    ...file, version: '1.1', worlds: { a, b }, initialWorld: 'a',
    task: {
      stateMachine: {
        initial: 'run',
        states: {
          run: {
            on: {
              'enter:door': [{ do: [{ switchWorld: { world: 'b', spawn: 'start' } }] }],
              'enter:goalLeft': [{ if: { param: 'world', eq: 'b' }, goto: 'onlyB' }, { goto: 'onlyA' }],
              'enter:goalRight': [{ goto: 'both' }],
            }
          },
          onlyB: { on: { 'timer:x': [{ do: [{ switchWorld: 'a' }], goto: 'run' }] } },
          onlyA: {}, both: {}, never: {},
        },
      },
    },
  }
}

describe('where the animal is in a state', () => {
  it('follows from how the state is met first', () => {
    const file = timed()
    const situations = situationsOf(file)
    const seen = (state: string) => situationIn(situations, state, file.initialWorld)!
    expect(seen('iti')).toMatchObject({ place: { kind: 'spawn', id: 'start' }, blank: true, frozen: true })
    expect(seen('run')).toMatchObject({ place: { kind: 'spawn', id: 'start' }, blank: false, frozen: false })
    expect(seen('evaluate'))
      .toMatchObject({ place: { kind: 'zone', id: 'goalLeft' }, from: { kind: 'spawn', id: 'start' }, blank: false })
    expect(seen('consume')).toMatchObject({ place: { kind: 'zone', id: 'goalLeft' }, frozen: true })
  })
  it('knows the worlds a state can be in', () => {
    const file = twoWorlds()
    const situations = situationsOf(file)
    expect(['run', 'onlyA', 'onlyB', 'both', 'never'].map(state => worldsOf(file, situations, state)))
      .toEqual([['a', 'b'], ['a'], ['b'], ['a', 'b'], []])
    expect(situationIn(situations, 'run', 'b')).toMatchObject({ world: 'b', place: { kind: 'spawn', id: 'start' } })
    expect(situationIn(situations, 'onlyB', 'a')!.world).toBe('b')
    expect(situationIn(situations, 'never', 'a')).toBeNull()
  })
  it('is the same place where the world changes around it', () => {
    const file = doorway(), { states } = file.task!.stateMachine
    states.run!.on!['enter:near']![0]!.goto = 'inside'
    states.inside = { on: { 'enter:through': [{ do: [{ switchWorld: { world: 'shut', keep: 'pose' } }], goto: 'past' }] } }
    states.past = { always: [{ do: [{ switchWorld: { world: 'open', keep: 'pose' } }], goto: 'out' }] }
    states.out = {}
    const seen = (state: string, world: string) => situationIn(situationsOf(file), state, world)
    // The zone may be one that only the world before has
    expect(seen('inside', 'open')).toMatchObject({ world: 'open', place: { kind: 'zone', id: 'near' }, placeIn: 'shut', from: { kind: 'spawn', id: 'start' } })
    expect(seen('past', 'shut')).toMatchObject({ world: 'shut', place: { kind: 'zone', id: 'through' }, placeIn: 'open' })
    expect(seen('out', 'open')).toMatchObject({ world: 'open', place: { kind: 'zone', id: 'through' }, placeIn: 'open' })
  })
  it('decides only what a world decides', () => {
    const file = twoWorlds()
    expect(holdsIn(file, { param: 'world', eq: 'a' }, 'a')).toBe(true)
    expect(holdsIn(file, { all: [{ param: 'world', eq: 'a' }, { var: 'x', eq: 1 }] }, 'b')).toBe(false)
    expect(holdsIn(file, { all: [{ param: 'world', eq: 'a' }, { var: 'x', eq: 1 }] }, 'a')).toBeNull()
    expect(holdsIn(file, { not: { any: [{ param: 'world', eq: 'a' }, { param: 'world', eq: 'c' }] } }, 'b')).toBe(true)
    expect(holdsIn(file, undefined, 'a')).toBe(true)
    // As the task engine decides it, an order holds between numbers only
    expect([holdsIn(file, { param: 'world', lt: 'c' }, 'a'), holdsIn(file, { param: 'world', gt: 'c' }, 'a')]).toEqual([false, false])
  })
  it('and what the values of variables decide that are known besides', () => {
    const file = twoWorlds()
    const inA = (guard: Parameters<typeof holdsIn>[1]) => holdsIn(file, guard, 'a', { side: 'left', count: 3 })
    expect([inA({ var: 'side', eq: 'left' }), inA({ var: 'side', eq: 'right' }), inA({ var: 'count', ge: 3 }), inA({ var: 'x', eq: 1 })])
      .toEqual([true, false, true, null])
    expect(inA({ all: [{ var: 'x', eq: 1 }, { not: { var: 'side', eq: 'left' } }] })).toBe(false)
    expect(inA({ var: 'side', eq: { var: 'other' } })).toBeNull()
    // The world still has its say
    expect([inA({ all: [{ param: 'world', eq: 'a' }, { var: 'count', lt: 4 }] }), inA({ all: [{ param: 'world', eq: 'b' }, { var: 'count', lt: 4 }] })]).toEqual([true, false])
  })
})

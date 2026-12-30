// Switching between worlds in the task engine (src/task/engine.ts; ADR-0005, Amendment 2026-12-24): what
// a switch does at one sample, when `world:switched` comes, what a transition holds and what it lets
// go on, which values a world gives, and that a later switch takes the place of one that still runs.
import { describe, expect, it } from 'vitest'
import type { CompiledWorldTransition } from '../../../src/compiler/ir.ts'
import type { Action, Id, Scalar, SwitchWorld, Task } from '../../../src/experiment/types.ts'
import { createTaskEngine, MAX_CUTS } from '../../../src/task/engine.ts'
import type { TaskHost, TaskRecord } from '../../../src/task/engine.ts'
import {
  beginTrial, compiled, endTrial, go, goTo, machine, press, move, reward, session, set, show, start, stay, stop,
  teleport, when,
} from './harness.ts'
import type { SessionOptions } from './harness.ts'

/** Two worlds, 'a' and 'b', with the parameters given. */
const two = (a: Record<Id, Scalar> = {}, b: Record<Id, Scalar> = {}): SessionOptions =>
  ({ worlds: { a: { taskParams: a }, b: { taskParams: b } }, initialWorld: 'a' })

const blankFor = (duration: number, more: Partial<SwitchWorld['transition'] & object> = {}): SwitchWorld =>
  ({ world: 'b', transition: { type: 'blank', duration, ...more } as SwitchWorld['transition'] })

/** 'enter:go' switches to b; the state then waits in `wait` for the end of it. */
const switching = (to: Id | SwitchWorld, rest: Omit<Task, 'stateMachine'> = {}): Task => machine({
  s: { on: { 'enter:go': go('wait', goTo(to)) } },
  wait: { on: { 'world:switched': go('t'), 'enter:door': stay(reward) } },
  t: { on: { 'enter:go': stay(reward) } },
}, rest)

describe('a cut', () => {
  it('puts the agent into the other world at once, and its event comes after the one in progress', () => {
    const s = session(switching('b'),
      { ...two(), spawns: { 'b/start': ['exit:go', 'exit:old', 'enter:door'] } })
    s.at(0).at(1, 'enter:old').lines()
    s.at(2, 'enter:go', 'enter:other')
    expect(s.lines()).toEqual([
      '2/0 enter:go: transition 0',
      '2/0 a -> b at start, cut',
      '2/1 -> wait',
      // the last step in the old world, too late to count, then what the switch itself crossed
      '2/0 enter:other stale: nothing',
      '2/1 exit:go by switch: nothing', '2/1 exit:old by switch: nothing', '2/1 enter:door by switch: nothing',
      '2/1 world:switched: transition 0',
      '2/1 -> t',
    ])
    expect(s.calls).toEqual(['2/0@2 switch to b at start: cut'])
    expect([s.engine.world, s.engine.transition, s.engine.frozen]).toEqual(['b', null, false])
  })

  it('comes before the timers that are due at the same sample', () => {
    const s = session(machine({
      s: { entry: [start('first', 1), start('last', 1)],
        on: { 'timer:first': stay(goTo('b')), 'world:switched': stay() } },
    }), two())
    expect(s.at(0).at(1000).only('event')).toEqual([
      '1/0 timer:first: transition 0', '1/1 world:switched: transition 0', '1/1 timer:last: nothing',
    ])
  })

  it('of a session\'s first actions is made at its first sample', () => {
    const s = session(machine({ s: { entry: [goTo({ world: 'b', spawn: 'door' }), beginTrial] } }), two())
    s.at(0, 'enter:x')
    expect(s.lines()).toEqual([
      '0/0 -> s', '0/0 a -> b at door, cut', '0/1 trial 1 starts', '0/0 enter:x stale: nothing',
      '0/1 world:switched: nothing',
    ])
    expect(s.engine.trial).toMatchObject({ world: 'b' })
  })

  it('takes the place of another by the same event, and one event comes for both', () => {
    const s = session(machine({
      s: { on: { 'enter:go': stay(goTo('b'), goTo('a')), 'world:switched': stay(reward) } },
    }), two())
    expect(s.at(0).at(1, 'enter:go').only('world', 'event')).toEqual([
      '1/0 enter:go: transition 0', '1/0 a -> b at start, cut', '1/1 b -> a at start, cut',
      '1/2 world:switched: transition 0',
    ])
    expect(s.engine.world).toBe('a')
    // also if the other one takes time: the event comes at the end of that
    const later = session(machine({ s: { on: { 'enter:go': stay(goTo('a'), goTo(blankFor(1))) } } }), two())
    expect(later.at(0).at(1, 'enter:go').at(900).only('event')).toEqual(['1/0 enter:go: transition 0'])
    expect(later.at(1001).only('event')).toEqual(['3/2 world:switched: nothing'])
  })

  it('at every world:switched stops the task with a fault, not the program', () => {
    const cutting = (...more: Action[]) => session(machine({
      s: { on: { 'enter:go': stay(goTo('b')), 'world:switched': stay(goTo('a'), ...more) } },
    }, { variables: { n: { initial: 0 } } }), two()).at(0).at(1, 'enter:go')
    // to b, to a, and to a again: from there it would go on the same way for ever
    expect(cutting().only('fault', 'end')).toEqual([
      '1/3 fault: The cuts at "world:switched" go round in a circle: the task is in state "s" again, and '
      + 'nothing that a condition can see has changed.',
      '1/3 end: fault',
    ])
    expect(cutting(set({ n: { add: 1 } })).only('fault')).toEqual([
      `1/${MAX_CUTS + 1} fault: More than ${MAX_CUTS} cuts at "world:switched" in a row, now in state "s": `
      + 'they go round in a circle.',
    ])
    // two timers of one sample that lead to the same world are no circle
    const timers = session(machine({
      s: {
        entry: [start('one', 1), start('two', 1)],
        on: { 'timer:one': stay(goTo('b')), 'timer:two': stay(goTo('b')), 'world:switched': stay(reward) },
      },
    }), two()).at(0).at(1000)
    expect([timers.engine.ended, timers.epoch, timers.calls.filter(call => call.includes('reward')).length])
      .toEqual([null, 2, 2])
    // sample after sample it may go on for ever
    const calm = session(machine({ s: { on: { 'enter:go': stay(goTo('b')) } } }), two())
    for (let ms = 0; ms < 3 * MAX_CUTS; ms++) calm.at(ms, 'enter:go')
    expect([calm.engine.ended, calm.epoch]).toEqual([null, 3 * MAX_CUTS])
  })
})

describe('a switch that keeps the place', () => {
  const inPlace = (more: Partial<SwitchWorld> = {}): SwitchWorld => ({ world: 'b', keep: 'pose', ...more })
  const crossings = { 'b/': ['exit:go', 'enter:door'], 'b/start': ['exit:go'], 'b/side': ['exit:go', 'enter:far'] }

  it('names no spawn, and is a switch in all else', () => {
    const s = session(switching(inPlace()), { ...two(), spawns: crossings, room: ['b'] })
    s.at(0).at(1, 'enter:old').lines()
    s.at(2, 'enter:go', 'enter:other')
    expect(s.lines()).toEqual([
      '2/0 enter:go: transition 0', '2/0 a -> b in place, cut', '2/1 -> wait', '2/0 enter:other stale: nothing',
      '2/1 exit:go by switch: nothing', '2/1 enter:door by switch: nothing', '2/1 world:switched: transition 0',
      '2/1 -> t',
    ])
    expect(s.calls).toEqual(['2/0@2 switch to b in place: cut'])
    expect([s.engine.world, s.engine.transition]).toEqual(['b', null])
    expect(s.log.find(({ type }) => type === 'world')).not.toHaveProperty('spawn')
  })

  it('goes to its spawn where there is no room, by default to start', () => {
    const to = (more?: Partial<SwitchWorld>) =>
      session(switching(inPlace(more)), { ...two(), spawns: crossings, room: ['a'] }).at(0).at(1, 'enter:go')
    expect(to().only('world')).toEqual(['1/0 a -> b at start, cut'])
    const side = to({ spawn: 'side' })
    expect(side.calls).toEqual(['1/0@1 switch to b at side: cut'])
    expect(side.lines()).toContain('1/1 enter:far by switch: nothing')
  })

  it('does so without being asked to only if the file says so', () => {
    for (const keep of [undefined, 'none'] as const) {
      const s = session(switching({ world: 'b', keep }), { ...two(), room: ['a', 'b'] }).at(0).at(1, 'enter:go')
      expect(s.only('world')).toEqual(['1/0 a -> b at start, cut'])
    }
  })

  it('has a transition like any other, which holds the agent or lets it run on', () => {
    const how = (motion: 'freeze' | 'continue') => session(
      switching(inPlace({ transition: { type: 'fade', duration: 2, motion } })), { ...two(), room: ['b'] },
    ).at(0).at(100, 'enter:go').at(1000).at(2100)
    expect(how('freeze').calls).toEqual([
      '1/0@100 switch to b in place: fade 2 #000000 freeze', '1/1@100 freeze true', '3/1@2100 switched to b',
      '3/1@2100 freeze false',
    ])
    expect(how('continue').calls)
      .toEqual(['1/0@100 switch to b in place: fade 2 #000000 continue', '3/1@2100 switched to b'])
  })

  it('can lead into the same world again, and round for ever is a fault as with any other', () => {
    const again = session(switching(inPlace({ world: 'a' })), { ...two(), room: ['a'] }).at(0).at(1, 'enter:go')
    expect(again.only('world')).toEqual(['1/0 a -> a in place, cut'])
    const cutting = session(machine({
      s: { on: { 'enter:go': stay(goTo('b')), 'world:switched': stay(goTo({ world: 'a', keep: 'pose' })) } },
    }), { ...two(), room: ['a'] }).at(0).at(1, 'enter:go')
    expect(cutting.engine.ended).toBe('fault')
  })

  it('goes on from a snapshot, with the place that the agent has by then', () => {
    const task = machine({
      s: { entry: [beginTrial, goTo(inPlace())], on: { 'enter:go': stay(endTrial('done')) } },
    })
    const first = session(task, { ...two(), room: ['b'] }).at(0).at(1)
    const snapshot = first.engine.snapshot()
    expect(snapshot).toMatchObject({ world: 'a', enter: true })
    for (const [room, where] of [[['b'], 'in place'], [[], 'at start']] as const) {
      const s = session(task, { ...two(), room: [...room], resume: snapshot }).at(50)
      expect(s.only('world')).toEqual(['0/0 put into a', `0/0 a -> b ${where}, cut`])
    }
  })

  it('is done by a button in whatever state the task is, and a timer of the task goes on through it', async () => {
    const task: Task = {
      ...machine({ s: { entry: [start('t', 2)], on: { 'timer:t': stay(reward), 'world:switched': stay({ display: 'on' }) } } }),
      buttons: { open: { label: 'Open the door', do: [goTo(inPlace({ spawn: 'side' }))] } },
    }
    for (const [room, where] of [[['b'], 'in place'], [[], 'at side']] as const) {
      const s = session(task, { ...two(), spawns: crossings, room: [...room] }).at(0).at(1, 'enter:go')
      expect(await s.answer(press('open'))).toEqual({ seq: 1 })
      expect(s.only('world')).toEqual([`1/0 a -> b ${where}, cut (operator)`])
      expect(s.at(2000).calls.at(-1)).toBe('2/1@2000 reward {"durationMs":70} for trial null')
    }
  })

  it('is done for an operator, whose spawn has to do even if it is not needed', async () => {
    const s = session(machine({ s: {} }), { ...two(), room: ['b'], closed: { 'b/side': 'It is walled up.' } }).at(0)
    expect(await s.answer(goTo(inPlace({ spawn: 'side' })))).toEqual({ refused: 'It is walled up.' })
    expect(await s.answer(goTo(inPlace()))).toEqual({ seq: 0 })
    expect(s.only('world')).toEqual(['0/0 a -> b in place, cut (operator)'])
    expect(await s.answer(goTo({ world: 'b', keep: 'progress' } as never))).toHaveProperty('refused')
  })
})

describe('a transition that takes time', () => {
  it.each(['blank', 'fade'] as const)('puts the agent into the other world at once: a %s', (type) => {
    const s = session(switching({ world: 'b', transition: { type, duration: 2, color: '#808080' } }),
      { ...two(), spawns: { 'b/start': ['exit:go'] } })
    s.at(0).at(100, 'enter:go')
    expect(s.engine.world).toBe('b')
    expect(s.engine.transition).toEqual({ due_us: 2_100_000, motion: 'freeze' })
    expect(s.lines().slice(1)).toEqual([
      '1/0 enter:go: transition 0', `1/0 a -> b at start, ${type} until 2100`, '1/1 -> wait',
      '1/1 exit:go by switch: nothing',
    ])
    expect(s.calls).toEqual([`1/0@100 switch to b at start: ${type} 2 #808080 freeze`, '1/1@100 freeze true'])
  })

  it('ends like a timer: at the first later sample that is late enough, after a gap late', () => {
    const s = session(switching(blankFor(2)), two()).at(0).at(100, 'enter:go').at(2099.999)
    s.lines()
    expect(s.engine.transition).not.toBeNull()
    s.at(2100)
    expect(s.lines()).toEqual(['3/1 world:switched: transition 0', '3/1 -> t'])
    expect(s.engine.transition).toBeNull()
    // the new world is to be seen, then the agent is let go, then the task goes on
    expect(s.calls.slice(2)).toEqual(['3/1@2100 switched to b', '3/1@2100 freeze false'])
    const gap = session(switching(blankFor(2)), two()).at(0).at(100, 'enter:go').at(9000)
    const last = gap.log.find((r) => r.type === 'event' && r.event === 'world:switched')
    expect(last).toMatchObject({ seq: 2, t_dev_us: 9_000_000, due_us: 2_100_000 })
    // never at the sample that began it, even if it is over in no time
    const short = session(switching(blankFor(1e-9)), two()).at(0).at(1, 'enter:go')
    expect(short.engine.transition).toEqual({ due_us: 1000, motion: 'freeze' })
    expect(short.at(2).engine.state).toBe('t')
  })

  it('is over before a timer that is due at the same time, and after one that was due earlier', () => {
    const s = session(machine({
      s: { on: { 'enter:go': stay(goTo(blankFor(2)), start('same', 2), start('early', 1.5)),
        'world:switched': stay() } },
    }), two()).at(0).at(0, 'enter:go')
    s.lines()
    s.at(5000)
    expect(s.only('event')).toEqual([
      '2/1 timer:early: nothing', '2/1 world:switched: transition 0', '2/1 timer:same: nothing',
    ])
  })

  it('lets events go on: timers fire, and zones of the new world are crossed', () => {
    const s = session(switching(blankFor(2, { motion: 'continue' })), two())
    s.at(0).at(100, 'enter:go').at(500, 'enter:door')
    expect(s.only('action')).toEqual(['2/1 reward {"durationMs":70} for trial null'])
    expect(s.calls).not.toContainEqual(expect.stringContaining('freeze'))
    s.at(2100)
    expect(s.calls.at(-1)).toBe('3/1@2100 switched to b')
  })

  it('holds the agent without touching the task\'s own freeze', () => {
    const freezes = (task: Task, ...samples: Array<[number, ...string[]]>) => {
      const s = session(task, two())
      for (const [ms, ...events] of samples) s.at(ms, ...events)
      return { frozen: s.engine.frozen, calls: s.calls.filter((call) => /freeze (?:true|false)/.test(call)) }
    }
    const on = {
      'enter:go': stay(goTo(blankFor(2))), 'enter:stop': stay(stop), 'enter:move': stay(move),
    }
    const task = machine({ s: { on } })
    // the task has frozen it before: it stays so after the transition, and nothing changes in between
    expect(freezes(task, [0, 'enter:stop'], [1, 'enter:go'], [3000]))
      .toEqual({ frozen: true, calls: ['0/0@0 freeze true'] })
    // it freezes it, or lets it go, while the transition runs: that holds from its end on
    expect(freezes(task, [0, 'enter:go'], [500, 'enter:stop'], [3000]))
      .toEqual({ frozen: true, calls: ['0/1@0 freeze true'] })
    expect(freezes(task, [0, 'enter:stop'], [1, 'enter:go'], [500, 'enter:move'], [3000]))
      .toEqual({ frozen: false, calls: ['0/0@0 freeze true', '3/1@3000 freeze false'] })
    // after the transition its word counts at once again
    expect(freezes(task, [0, 'enter:go'], [3000], [3001, 'enter:stop']).calls)
      .toEqual(['0/1@0 freeze true', '1/1@3000 freeze false', '2/1@3001 freeze true'])
  })

  it('gives way to another switch: the agent goes on at once, and one event comes, at the last end', () => {
    const again = (to: Id | SwitchWorld) => session(machine({
      s: {
        on: { 'enter:go': stay(goTo(blankFor(2))), 'enter:back': stay(goTo(to)), 'world:switched': stay() },
      },
    }), two()).at(0).at(0, 'enter:go')
    // by a cut: the new world is seen, and the agent let go, at once
    const cut = again('a')
    cut.lines()
    cut.at(500, 'enter:back')
    expect(cut.lines()).toEqual([
      '2/1 enter:back: transition 0', '2/1 b -> a at start, cut', '2/2 world:switched: transition 0',
    ])
    expect([cut.engine.world, cut.engine.transition]).toEqual(['a', null])
    expect(cut.calls.slice(1)).toEqual([
      '1/1@0 freeze true', '2/1@500 switch to a at start: cut', '2/2@500 freeze false',
    ])
    expect(cut.at(9000).only('event')).toEqual([])
    // by one that takes time as well: its own time counts, and the agent stays held
    const blank = again({ world: 'a', transition: { type: 'fade', duration: 3 } })
    blank.at(500, 'enter:back').lines()
    expect(blank.engine.transition).toEqual({ due_us: 3_500_000, motion: 'freeze' })
    expect(blank.calls.slice(1))
      .toEqual(['1/1@0 freeze true', '2/1@500 switch to a at start: fade 3 #000000 freeze'])
    expect(blank.at(2000).at(3499).at(3500).lines()).toEqual(['5/2 world:switched: transition 0'])
    // and by one that does not hold it
    const free = again({ world: 'a', transition: { type: 'blank', duration: 3, motion: 'continue' } })
    free.at(500, 'enter:back')
    expect(free.calls.at(-1)).toBe('2/2@500 freeze false')
  })

  it('can be followed by another at its own event', () => {
    const back: SwitchWorld = { world: 'a', transition: { type: 'fade', duration: 1 } }
    const s = session(machine({
      s: { on: { 'enter:go': stay(goTo(blankFor(2))), 'world:switched': stay(goTo(back)) } },
    }), two())
    s.at(0).at(0, 'enter:go').at(2000)
    expect(s.engine.transition).toEqual({ due_us: 3_000_000, motion: 'freeze' })
    expect(s.calls.slice(1)).toEqual([
      '1/1@0 freeze true', '2/1@2000 switched to b', '2/1@2000 freeze false',
      '2/1@2000 switch to a at start: fade 1 #000000 freeze', '2/2@2000 freeze true',
    ])
  })

  it('says nothing more once the session has ended', () => {
    const s = session(switching(blankFor(2), { end: { maxDuration: 1 } }), two())
    s.at(0).at(1, 'enter:go').at(1000)
    expect([s.engine.ended, s.engine.transition]).toEqual(['maxDuration', null])
    s.at(5000)
    expect(s.lines().at(-1)).toBe('2/1 end: maxDuration')
  })

  it('lets the agent go if the session ends before it, but not if the task holds it itself', () => {
    const calls = (...first: Action[]) => {
      const task = machine({ s: { entry: [...first, goTo(blankFor(2))] } }, { end: { maxDuration: 1 } })
      return session(task, two()).at(0).at(1000).calls
    }
    const switched = 'switch to b at start: blank 2 #000000 freeze', end = '1/1@1000 endSession maxDuration'
    expect(calls()).toEqual([`0/0@0 ${switched}`, '0/1@0 freeze true', '1/1@1000 freeze false', end])
    expect(calls(stop)).toEqual(['0/0@0 freeze true', `0/0@0 ${switched}`, end])
    // also if the host ends it
    const stopped = session(switching(blankFor(2)), two()).at(0).at(1, 'enter:go')
    stopped.engine.stop()
    expect(stopped.calls.at(-1)).toBe('1/1@1 freeze false')
  })
})

describe('the target of a switch', () => {
  it('is read when the switch is made: from a parameter, a factor or a variable', () => {
    const task = machine({
      s: {
        entry: [beginTrial],
        on: {
          'enter:p': stay(goTo({ world: { param: 'context' } })),
          'enter:f': stay(goTo({ world: { factor: 'next' } })),
          'enter:v': stay(set({ to: 'c' }), goTo({ world: { var: 'to' }, spawn: 'door' })),
        },
      },
    }, {
      variables: { to: { enum: ['a', 'b', 'c'], initial: 'a' } },
      trials: { factors: { next: { choice: ['a'] } },
        blocks: [{ id: 'x', trials: 1, params: { context: 'b' } }] },
    })
    const s = session(task, { worlds: { a: {}, b: {}, c: {} }, initialWorld: 'a' })
    s.at(0).at(1, 'enter:p').at(2, 'enter:f').at(3, 'enter:v')
    expect(s.only('world'))
      .toEqual(['1/0 a -> b at start, cut', '2/1 b -> a at start, cut', '3/2 a -> c at door, cut'])
  })

  it('that is no world stops the task with a fault that says so', () => {
    const task = machine({ s: { on: { 'enter:go': stay(goTo({ world: { var: 'to' } })) } } },
      { variables: { to: { initial: 'nowhere' } } })
    const s = session(task, two()).at(0).at(1, 'enter:go')
    expect(s.only('fault')).toEqual([
      '1/0 fault: The task switches to the world "nowhere", which the experiment does not have.',
    ])
    expect(s.engine.world).toBe('a')
  })

  it('can be the world the agent is in: it begins there again', () => {
    const s = session(switching('a'), two()).at(0).at(1, 'enter:go')
    expect(s.only('world')).toEqual(['1/0 a -> a at start, cut'])
    expect([s.engine.world, s.engine.state]).toEqual(['a', 't'])
  })
})

describe('the parameters of a world', () => {
  const reading = machine({
    s: {
      entry: [beginTrial],
      on: {
        'enter:goal': [
          when({ param: 'rule', eq: 'pay' },
            stay({ reward: { durationMs: { param: 'ms' } } }, endTrial('hit'))),
          ...stay(endTrial('nothing')),
        ],
        'enter:go': stay(goTo('b')),
        'enter:back': stay(goTo('a')),
        'enter:next': stay(beginTrial),
      },
    },
  }, {
    trials: { blocks: [{ id: 'x', trials: 1 }, { id: 'y', trials: 5, params: { ms: 5 } }] },
    record: { perTrial: ['ms', 'rule'] },
  })

  it('are read where the block of the trial has none of the name', () => {
    const s = session(reading, two({ ms: 60, rule: 'pay' }, { ms: 90, rule: 'pay' })).at(0)
    s.at(1, 'enter:goal').at(2, 'enter:next').at(3, 'enter:go').at(4, 'enter:goal')
    expect(s.calls.filter((call) => call.includes('reward'))).toEqual([
      '1/0@1 reward {"durationMs":60} for trial 1', '4/1@4 reward {"durationMs":5} for trial 2',
    ])
    expect(s.engine.trials.map(({ values }) => values))
      .toEqual([{ ms: 60, rule: 'pay' }, { ms: 5, rule: 'pay' }])
  })

  it('change with the world, for guards and for what is recorded, and need no trial', () => {
    const task = structuredClone(reading)
    delete task.trials
    task.stateMachine.states.s.entry = []
    const s = session(task, two({ ms: 60, rule: 'pay' }, { ms: 90, rule: 'keep' }))
    s.at(0, 'enter:goal').at(1, 'enter:go').at(2, 'enter:goal').at(3, 'enter:back').at(4, 'enter:goal')
    expect(s.calls.filter((call) => call.includes('reward'))).toEqual([
      '0/0@0 reward {"durationMs":60} for trial null', '4/2@4 reward {"durationMs":60} for trial null',
    ])
  })

  it('are recorded for the world the trial took place in, also if the agent has left it by then', () => {
    const recorded = (...atTheGoal: Action[]) => {
      const task = machine({ s: { entry: [beginTrial], on: { 'enter:goal': go('s', ...atTheGoal) } } },
        { record: { perTrial: ['contrast', 'only'] } })
      const s = session(task, two({ contrast: 1 }, { contrast: 0.1, only: 'b' })).at(0).at(1, 'enter:goal')
      return s.log.flatMap((r) => (r.type === 'trial' && r.edge === 'end' ? [[r.world, r.values]] : []))
    }
    const ofA = [['a', { contrast: 1, only: null }]]
    expect(recorded(endTrial('hit'), goTo('b'))).toEqual(ofA)
    expect(recorded(goTo('b'), endTrial('hit'))).toEqual(ofA)
    // the start of the next trial, which is in b, ends this one
    expect(recorded(goTo('b'))).toEqual(ofA)
    expect(recorded(goTo('b'), beginTrial, endTrial('hit')))
      .toEqual([...ofA, ['b', { contrast: 0.1, only: 'b' }]])
  })

  it('that neither has stop the task with a fault that names both', () => {
    const s = session(reading, two({ ms: 60, rule: 'pay' })).at(0).at(1, 'enter:go').at(2, 'enter:goal')
    expect(s.only('fault')).toEqual([
      '2/1 fault: The parameter "rule" has no value: block "x" of trial 1 gives none, and world "b" gives '
      + 'none either.',
    ])
  })
})

describe('amounts and sums', () => {
  const values = (rest: Omit<Task, 'stateMachine'>, ...actions: Parameters<typeof stay>) =>
    session(machine({ s: { on: { 'enter:x': stay(...actions) } } }, rest))
      .at(0).at(1, 'enter:x').at(2, 'enter:x')

  it('add to the value that a variable has, a source and a number below 0 included', () => {
    const variables = { laps: { initial: 0 }, bonus: { initial: 2.5 }, other: { initial: 1 } }
    const s = values({ variables },
      set({ laps: { add: 1 }, bonus: { add: { var: 'laps' } }, other: { add: -2 } }))
    // all is read before anything is written: the first time laps is still 0
    expect(s.engine.variables).toEqual({ laps: 2, bonus: 3.5, other: -3 })
    expect(s.only('action'))
      .toEqual(['1/0 set {"bonus":2.5,"laps":1,"other":-1}', '2/0 set {"bonus":3.5,"laps":2,"other":-3}'])
  })

  it('stop the task where a sum is none, or a value the variable cannot have', () => {
    const fault = (rest: Omit<Task, 'stateMachine'>, ...actions: Parameters<typeof stay>) =>
      values(rest, ...actions).only('fault').join().replace(/^\d+\/\d+ fault: /, '')
    expect(fault({ variables: { word: { initial: 'a' } } }, set({ word: { add: 1 } })))
      .toBe('1 cannot be added to the variable "word", which is "a": only numbers can.')
    expect(fault({ variables: { n: { initial: 1 }, word: { initial: 'a' } } },
      set({ n: { add: { var: 'word' } } })))
      .toBe('"a" cannot be added to the variable "n", which is 1: only numbers can.')
    expect(fault({ variables: { n: { initial: 1e308 } } }, set({ n: { add: 1e308 } })))
      .toMatch(/^1e\+308 cannot be added/)
    expect(fault({ variables: { n: { enum: [0, 1], initial: 0 } } }, set({ n: { add: 1 } })))
      .toBe('The variable "n" is set to 2, but it can only be 0 or 1.')
  })

  it('give rewards of the size that is read, and none of nothing', () => {
    const task = machine({
      s: { on: { 'enter:x': stay({ reward: { durationMs: { var: 'ms' } } }, set({ ms: { add: -40 } })) } },
    }, { variables: { ms: { initial: 70 } } })
    const s = session(task).at(0)
    for (const ms of [1, 2, 3]) s.at(ms, 'enter:x')
    expect(s.calls).toEqual([
      '1/0@1 reward {"durationMs":70} for trial null', '2/0@2 reward {"durationMs":30} for trial null',
      '3/0@3 endSession fault',
    ])
    expect(s.only('fault')).toEqual([
      '3/0 fault: A reward cannot have the size -10: it needs a number of milliseconds above 0.',
    ])
  })
})

describe('the records', () => {
  it('say the world of every switch and trial, in plain JSON', () => {
    const task = machine({
      s: { entry: [beginTrial],
        on: { 'enter:go': go('s', endTrial('x'), goTo({ ...blankFor(1.5), spawn: 'door' })) } },
    })
    const s = session(task, two()).at(0).at(1000, 'enter:go')
    const stamp = { seq: 1, epoch: 0, t_dev_us: 1_000_000 }
    expect(s.log.find((r) => r.type === 'world')).toEqual({
      ...stamp, type: 'world', edge: 'switch', from: 'a', to: 'b', spawn: 'door', due_us: 2_500_000,
      transition: { type: 'blank', duration: 1.5, color: '#000000', motion: 'freeze' },
    })
    const started = s.log.filter((r) => r.type === 'trial' && r.edge === 'start') as Array<{ world: Id }>
    expect(started.map(({ world }) => world)).toEqual(['a', 'b'])
    expect(s.engine.trials.map(({ world }) => world)).toEqual(['a'])
    expect(JSON.parse(JSON.stringify(s.log))).toEqual(s.log)
  })

  it('take a trial to be in the world it goes to as it starts, whichever of the two comes first', () => {
    const next = (...actions: Parameters<typeof go>[1][]) => session(machine({
      s: { on: { 'enter:x': go('s', endTrial('x'), ...actions), 'enter:y': stay(goTo('a')) } },
    }), two()).at(0).at(1, 'enter:x').at(2, 'enter:y').at(3, 'enter:x')
    for (const actions of [[beginTrial, goTo('b')], [goTo('b'), beginTrial], [beginTrial, goTo(blankFor(5))]]) {
      const s = next(...actions)
      // the switch in the middle of the trial does not change what it was
      expect(s.engine.trials.map(({ trial, world }) => [trial, world])).toEqual([[1, 'b']])
      expect(s.engine.trial).toMatchObject({ trial: 2, world: 'b' })
      const ends = s.log.flatMap((r) => (r.type === 'trial' && r.edge === 'end' ? [r.world] : []))
      expect(ends).toEqual(['b'])
    }
  })

  it('say it when the session does not begin in the initial world', () => {
    expect(session(machine({ s: {} }), { ...two(), startWorld: 'b' }).at(0).lines())
      .toEqual(['0/0 put into b', '0/0 -> s'])
    expect(session(machine({ s: {} }), two()).at(0).lines()).toEqual(['0/0 -> s'])
  })

  it('say it when the host puts the agent into another world: the task is not told', () => {
    const s = session(switching('b'), two()).at(0)
    s.lines()
    s.engine.teleported({ epoch: 1, changes: [{ zone: 'go', edge: 'enter' }] }, 'b')
    expect(s.lines()).toEqual(['0/1 put into b', '0/1 enter:go by switch: nothing'])
    expect([s.engine.world, s.engine.state]).toEqual(['b', 's'])
    s.engine.teleported({ epoch: 2, changes: [{ zone: 'go', edge: 'exit' }] })
    expect(s.lines()).toEqual(['0/2 exit:go by teleport: nothing'])
    expect(() => s.engine.teleported({ epoch: 3, changes: [] }, 'nowhere')).toThrow(/no world 'nowhere'/)
  })
})

describe('resuming', () => {
  type Sample = [ms: number, ...events: string[]]
  const resumed = (task: Task, options: SessionOptions, stopAt: number, ...samples: Sample[]) => {
    const s = session(task, options)
    for (const [ms, ...events] of samples.slice(0, stopAt)) s.at(ms, ...events)
    const resume = JSON.parse(JSON.stringify(s.engine.snapshot()))
    const again = session(task, { ...options, resume })
    for (const [ms, ...events] of samples.slice(stopAt)) again.at(ms, ...events)
    return again
  }

  it('goes on in the world the task was in, with its transition and what that holds', () => {
    const again = resumed(switching(blankFor(2)), two(), 2,
      [0], [100, 'enter:go'], [1000], [2100], [2200, 'enter:go'])
    expect(again.lines()).toEqual([
      '0/0 put into b', '0/0 -> wait (resumed)', '1/0 world:switched: transition 0', '1/0 -> t',
      '2/0 enter:go: transition 0', '2/0 reward {"durationMs":70} for trial null',
    ])
    expect(again.calls.slice(0, 3))
      .toEqual(['0/0@1000 freeze true', '1/0@2100 switched to b', '1/0@2100 freeze false'])
  })

  it('starts a lost trial again in the world where it began, and switches again', () => {
    const task = machine({
      s: { entry: [beginTrial, goTo(blankFor(1))], on: { 'world:switched': go('run') } },
      run: { on: { 'enter:goal': go('s', endTrial('hit'), goTo('a')) } },
    })
    const again = resumed(task, two(), 3, [0], [1000], [1100], [2000], [3000])
    expect(again.lines()).toEqual([
      '0/0 put into a', '0/0 -> s (resumed)', '0/0 trial 2 starts', '0/0 a -> b at start, blank until 3000',
      '1/1 world:switched: transition 0', '1/1 -> run',
    ])
  })

  it('goes on with a transition that began before the lost trial, unless that switches itself', () => {
    const later = machine({
      s: { entry: [goTo(blankFor(2))], on: { 'enter:go': go('t') } },
      t: { entry: [beginTrial], on: { 'world:switched': stay(reward) } },
    })
    const goesOn = resumed(later, two(), 2, [0], [100, 'enter:go'], [200], [2000])
    expect(goesOn.only('event', 'action'))
      .toEqual(['1/0 world:switched: transition 0', '1/0 reward {"durationMs":70} for trial 2'])
    const itself = machine({ s: { entry: [goTo(blankFor(2)), beginTrial],
      on: { 'world:switched': stay(reward) } } })
    const again = resumed(itself, two(), 1, [0], [500], [2000], [2500])
    expect(again.only('world', 'event')).toEqual([
      '0/0 put into b', '0/0 b -> b at start, blank until 2500', '2/1 world:switched: transition 0',
    ])
  })

  it('ends a transition at the first sample, if it is due there, as it would have ended', () => {
    const samples: Sample[] = [[0], [100, 'enter:go'], [2100], [2200]]
    const whole = session(switching(blankFor(2)), two())
    for (const [ms, ...events] of samples) whole.at(ms, ...events)
    const again = resumed(switching(blankFor(2)), two(), 2, ...samples)
    const switched = ({ log }: { log: TaskRecord[] }) =>
      log.find((r) => r.type === 'event' && r.event === 'world:switched')
    expect(switched(again)).toEqual({ ...switched(whole), seq: 0, epoch: 0 })
    expect(again.engine.state).toBe('t')
  })

  it('brings the event of a cut that led into the trial that was lost', () => {
    // the trial starts as the state is entered, before world:switched, for which that state waits
    const task = machine({
      rest: { entry: [start('rest', 1)], on: { 'timer:rest': go('begin', goTo('b')) } },
      begin: { entry: [beginTrial], on: { 'world:switched': go('run') } },
      run: { on: { 'enter:goal': go('rest', endTrial('hit'), goTo('a')) } },
    })
    const again = resumed(task, two(), 2, [0], [1000], [1100], [1200, 'enter:goal'])
    expect(again.lines()).toEqual([
      '0/0 put into b', '0/0 -> begin (resumed)', '0/0 trial 2 starts', '0/0 world:switched: transition 0',
      '0/0 -> run',
      '1/0 enter:goal: transition 0', '1/0 trial 2 ends: hit', '1/0 b -> a at start, cut', '1/1 -> rest',
      '1/1 timer rest due 2200', '1/1 world:switched: nothing',
    ])
  })

  it('takes a snapshot without a world for one of the initial world', () => {
    const s = session(switching('b'), two()).at(0)
    const { world: _, transition: __, ...old } = s.engine.snapshot()
    expect(session(switching('b'), { ...two(), resume: old }).engine.world).toBe('a')
  })
})

describe('the host', () => {
  const host: TaskHost = {
    log() {}, teleport: () => ({ epoch: 1, changes: [] }), freeze() {}, display() {}, reward() {},
    endSession() {},
  }

  it('of a single world cannot run a task that switches, and is told so before it begins', () => {
    const task = (to: Id) => compiled(machine({ s: { on: { 'enter:go': stay(goTo(to), show) } } }), two())
    expect(() => createTaskEngine(task('b'), host))
      .toThrow('the task switches between worlds, which this host cannot do')
    const switchWorld = () => ({ epoch: 1, changes: [] })
    expect(() => createTaskEngine(task('nowhere'), { ...host, switchWorld })).toThrow(/no world 'nowhere'/)
    expect(() => createTaskEngine(task('b'), { ...host, switchWorld }, undefined, 'nowhere'))
      .toThrow(/no world 'nowhere'/)
    // switched() is for those that show something
    const engine = createTaskEngine(compiled(switching(blankFor(1)), two()), { ...host, switchWorld })
    engine.sample({ seq: 0, epoch: 0, t_dev_us: 0 }, [{ zone: 'go', edge: 'enter' }])
    engine.sample({ seq: 1, epoch: 1, t_dev_us: 1_000_000 }, [])
    expect(engine.state).toBe('t')
  })

  it('cannot change the task by what it is given', () => {
    const given: CompiledWorldTransition[] = []
    const records: TaskRecord[] = []
    const task = compiled(machine({ s: { on: { 'enter:go': stay(goTo(blankFor(1))) } } }), two())
    const engine = createTaskEngine(task, {
      ...host, log: (record) => records.push(record),
      switchWorld(_world, _spawn, transition) {
        given.push(transition)
        Object.assign(transition, { type: 'cut' })
        return { epoch: 1, changes: [] }
      },
    })
    for (let seq = 0; seq < 4; seq++) {
      engine.sample({ seq, epoch: 0, t_dev_us: seq * 1e6 }, [{ zone: 'go', edge: 'enter' }])
    }
    expect(given).toHaveLength(4)
    const written = records.flatMap((r) =>
      (r.type === 'world' && r.edge === 'switch' ? [r.transition.type] : []))
    expect(written).toEqual(Array(4).fill('blank'))
  })
})

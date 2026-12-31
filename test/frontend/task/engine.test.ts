// The task engine (src/task/engine.ts; plan item TS-13) alone, on a scripted host: ADR-0002's order
// of events, transitions run to completion, `always`, timers on the device clock, teleports and
// their zone events, guards and variables, faults. Trials, the end of a session and resuming are in
// trials.test.ts, the log on random streams in log.test.ts.
import { describe, expect, it } from 'vitest'
import type { Action, Guard, GuardRef, State, Task } from '../../../src/experiment/types.ts'
import { createTaskEngine, MAX_ALWAYS_STEPS } from '../../../src/task/engine.ts'
import type { TaskEngine, TaskHost } from '../../../src/task/engine.ts'
import {
  beginTrial, blank, cancel, compiled, endSession, endTrial, go, machine, reward, session, set, show,
  start, stay, stop, teleport, when,
} from './harness.ts'

/** Leaves a note where an action list ran. */
const note = (text: string): Action => set({ note: text })
const variables = { note: { initial: '' } }

/** A host that does nothing. */
const silent: TaskHost = {
  log() {}, teleport: () => ({ epoch: 1, changes: [] }), freeze() {}, display() {}, reward() {}, endSession() {},
}

describe('clock and order (ADR-0002)', () => {
  it('starts the task at the first sample, before that sample\'s zone changes', () => {
    const s = session(machine({ wait: { entry: [show], on: { 'enter:a': stay(reward) } } }))
    expect(s.engine.state).toBeNull()
    s.at(40, 'enter:a')
    expect(s.lines()).toEqual([
      '0/0 -> wait', '0/0 display "on"',
      '0/0 enter:a: transition 0', '0/0 reward {"durationMs":70} for trial null',
    ])
    expect(s.engine.state).toBe('wait')
  })

  it('runs zones left, zones entered, then due timers by due time, then by id', () => {
    const s = session(machine({
      s: {
        entry: [start('late', 0.09), start('b', 0.05), start('B', 0.05), start('a', 0.05), start('next', 0.2)],
      },
    }))
    s.at(0, 'enter:old', 'enter:older').lines()
    // the zone sensor gives the exits, then the entries, each by id (src/motion/zones.ts)
    s.at(100, 'exit:old', 'exit:older', 'enter:Z', 'enter:a')
    expect(s.lines()).toEqual([
      '1/0 exit:old: nothing', '1/0 exit:older: nothing', '1/0 enter:Z: nothing', '1/0 enter:a: nothing',
      '1/0 timer:B: nothing', '1/0 timer:a: nothing', '1/0 timer:b: nothing', '1/0 timer:late: nothing',
    ])
    expect(s.engine.timers).toEqual([{ timer: 'next', due_us: 200_000 }])
  })

  it('runs every event to completion before the next, which finds the new state', () => {
    const s = session(machine({
      one: {
        entry: [start('t', 0.01)],
        on: { 'enter:a': go('two'), 'enter:b': go('wrong'), 'timer:t': go('wrong') },
      },
      two: { always: go('three'), on: { 'enter:b': go('wrong') } },
      three: { on: { 'enter:b': go('four') } },
      four: { on: { 'timer:t': go('five') } },
      five: {},
      wrong: {},
    }))
    s.at(0).lines()
    s.at(20, 'enter:a', 'enter:b')
    expect(s.lines()).toEqual([
      '1/0 enter:a: transition 0', '1/0 -> two', '1/0 always: transition 0', '1/0 -> three',
      '1/0 enter:b: transition 0', '1/0 -> four',
      '1/0 timer:t: transition 0', '1/0 -> five',
    ])
  })

  it('fires a timer at the first sample whose device time has reached the due time', () => {
    const waiting = machine({ s: { entry: [start('t', 0.1)], on: { 'timer:t': go('done') } }, done: {} })
    const exact = session(waiting).at(1000).at(1099.999)
    expect(exact.engine.state).toBe('s')
    expect(exact.at(1100).engine.state).toBe('done')
    // after a gap in the stream: at the first sample there is
    const gap = session(waiting).at(1000).at(1050).at(1723)
    expect(gap.engine.state).toBe('done')
    expect(gap.log.find((r) => r.type === 'event')).toEqual({
      type: 'event', seq: 2, epoch: 0, t_dev_us: 1_723_000, event: 'timer:t', state: 's', transition: 0,
      due_us: 1_100_000,
    })
  })

  it('keeps a due time that is never reached a number, so that log and snapshot can hold it', () => {
    const s = session(machine({ s: { entry: [start('never', 1e305)] } })).at(5)
    const due_us = Number.MAX_SAFE_INTEGER
    expect(JSON.parse(JSON.stringify(s.log.at(-1)))).toMatchObject({ timer: 'never', due_us })
    expect(s.engine.snapshot().timers).toEqual([{ timer: 'never', due_us }])
  })

  it('gives every record and every call the stamp of its sample', () => {
    const actions = [reward, stop, teleport('x'), blank, endSession]
    const s = session(machine({ s: { on: { 'enter:a': stay(...actions) } } })).at(5).at(7, 'enter:a')
    expect(s.calls).toEqual([
      '1/0@7 reward {"durationMs":70} for trial null', '1/0@7 freeze true', '1/0@7 teleport x',
      '1/1@7 display blank', '1/1@7 endSession endSession',
    ])
    expect(new Set(s.log.slice(1).map((r) => `${r.seq} ${r.t_dev_us}`))).toEqual(new Set(['1 7000']))
  })
})

describe('transitions', () => {
  it('run the exit actions, their own, the entry actions of the next state, then always', () => {
    const s = session(machine({
      a: { exit: [note('exit a')], on: { 'enter:z': go('b', note('do'), note('do more')) } },
      b: {
        entry: [note('entry b')], always: [when({ var: 'note', eq: 'entry b' }, go('c', note('always b')))],
      },
      c: {},
    }, { variables }))
    s.at(0).lines()
    s.at(1, 'enter:z')
    expect(s.lines()).toEqual([
      '1/0 enter:z: transition 0',
      '1/0 set {"note":"exit a"}', '1/0 set {"note":"do"}', '1/0 set {"note":"do more"}',
      '1/0 -> b', '1/0 set {"note":"entry b"}',
      '1/0 always: transition 0', '1/0 set {"note":"always b"}', '1/0 -> c',
    ])
  })

  it('without a goto run their actions only; with one to their own state they leave and enter it', () => {
    const s = session(machine({
      a: {
        entry: [note('entry')], exit: [note('exit')],
        on: { 'enter:stay': stay(note('stayed')), 'enter:again': go('a', note('again')) },
      },
    }, { variables }))
    s.at(0).lines()
    s.at(1, 'enter:stay')
    expect(s.only('state', 'action')).toEqual(['1/0 set {"note":"stayed"}'])
    s.at(2, 'enter:again')
    expect(s.only('state', 'action')).toEqual([
      '2/0 set {"note":"exit"}', '2/0 set {"note":"again"}', '2/0 -> a', '2/0 set {"note":"entry"}',
    ])
  })

  it('are chosen by the first guard that holds', () => {
    const s = session(machine({
      s: {
        on: {
          'enter:z': [
            when({ var: 'note', eq: 'second' }, stay(note('first taken'))),
            when('isEmpty', stay(note('second'))),
            ...stay(note('last')),
          ],
        },
      },
    }, { variables, guards: { isEmpty: { var: 'note', eq: '' } } }))
    s.at(0).at(1, 'enter:z').at(2, 'enter:z').at(3, 'enter:z')
    expect(s.only('event')).toEqual([
      '1/0 enter:z: transition 1', '2/0 enter:z: transition 0', '3/0 enter:z: transition 2',
    ])
  })

  it('leave an event that nothing waits for in the log and the state alone', () => {
    const s = session(machine({ s: { on: { 'enter:z': [when({ not: { all: [] } }, go('s'))] } } }))
    s.at(0).lines()
    s.at(1, 'enter:z', 'enter:unknown')
    expect(s.lines()).toEqual(['1/0 enter:z: nothing', '1/0 enter:unknown: nothing'])
  })
})

describe('always', () => {
  it('is tried after an event that did not leave the state, until no guard holds', () => {
    const left = (n: number): Guard => ({ var: 'left', eq: n })
    const s = session(machine({
      s: {
        on: { 'enter:z': stay(set({ left: 3 })) },
        always: [
          when(left(3), stay(set({ left: 2 }))), when(left(2), stay(set({ left: 1 }))),
          when(left(1), go('done')),
        ],
      },
      done: {},
    }, { variables: { left: { initial: 0 } } }))
    s.at(0)
    expect(s.engine.state).toBe('s')
    s.lines()
    s.at(1, 'enter:z')
    expect(s.only('event', 'state')).toEqual([
      '1/0 enter:z: transition 0', '1/0 always: transition 0', '1/0 always: transition 1',
      '1/0 always: transition 2', '1/0 -> done',
    ])
  })

  /** 'enter:z' leads into states s0 to s<n>, each with an always transition to the next. */
  const chain = (n: number) => machine({
    wait: { on: { 'enter:z': go('s0') } },
    ...Object.fromEntries(Array.from({ length: n + 1 }, (_, i): [string, State] =>
      [`s${i}`, i < n ? { always: go(`s${i + 1}`) } : {}])),
  })

  it('may take 100 steps for one event, and not one more', () => {
    expect(MAX_ALWAYS_STEPS).toBe(100)
    const { engine } = session(chain(100)).at(0).at(1, 'enter:z')
    expect([engine.state, engine.ended]).toEqual(['s100', null])
    const over = session(chain(101)).at(0).at(1, 'enter:z')
    expect([over.engine.state, over.engine.ended]).toEqual(['s100', 'fault'])
    expect(over.lines().slice(-2)).toEqual([
      '1/0 fault: More than 100 "always" transitions in a row, now in state "s100": they go round in a circle.',
      '1/0 end: fault',
    ])
  })

  it('counts its steps for every event anew', () => {
    const s = session(machine({
      s: {
        on: { 'enter:z': stay(set({ on: true })) },
        always: [when({ var: 'on', eq: true }, stay(set({ on: false })))],
      },
    }, { variables: { on: { initial: false } } }))
    s.at(0)
    for (let i = 1; i <= 2 * MAX_ALWAYS_STEPS; i++) s.at(i, 'enter:z')
    expect(s.engine.ended).toBeNull()
  })

  it('that comes back to where nothing has changed is a fault, also without a goto', () => {
    const endless: Array<[state: string, taken: number, states: Record<string, State>]> = [
      ['a', 2, { a: { always: go('b') }, b: { always: go('a') } }],
      // the first step changes the variable, the second one nothing
      ['a', 2, { a: { always: stay(note('again')) } }],
      // what comes before the circle is no part of it
      ['b', 3, { first: { always: go('b') }, b: { always: go('c') }, c: { always: go('b') } }],
    ]
    for (const [state, taken, states] of endless) {
      const s = session(machine(states, { variables })).at(0, 'enter:z')
      expect(s.engine.ended).toBe('fault')
      expect(s.log.filter((r) => r.type === 'event' && r.event === 'always')).toHaveLength(taken)
      expect(s.only('fault')).toEqual([
        `0/0 fault: The "always" transitions go round in a circle: the task is in state "${state}" again, and `
        + 'nothing that a condition can see has changed.',
      ])
      // the sample's zone change was not dispatched any more, and later samples do nothing
      expect(s.log.some((r) => r.type === 'event' && r.event === 'enter:z')).toBe(false)
      expect(s.calls).toEqual(['0/0@0 endSession fault'])
      const { length } = s.log
      s.at(1, 'exit:z')
      expect(s.log).toHaveLength(length)
    }
  })

  it('without the goto that was meant gives its reward once, not a hundred times', () => {
    const s = session(machine({
      run: { entry: [beginTrial], on: { 'enter:left': go('judge', set({ choice: 'left' })) } },
      judge: { always: [when({ var: 'choice', eq: 'left' }, stay(reward, endTrial('correct'))), ...go('run')] },
    }, { variables: { choice: { initial: 'none', resetEachTrial: true } } }))
    s.at(0).at(1, 'enter:left')
    expect(s.calls).toEqual(['1/0@1 reward {"durationMs":70} for trial 1', '1/0@1 endSession fault'])
  })

  it('that changes something at every turn is one, too, after 100 steps', () => {
    const count: State = { always: stay(set({ n: { add: 1 } })) }
    const s = session(machine({ s: count }, { variables: { n: { initial: 0 } } })).at(0)
    expect(s.engine.variables).toEqual({ n: 100 })
    expect(s.only('fault')).toEqual([
      '0/0 fault: More than 100 "always" transitions in a row, now in state "s": they go round in a circle.',
    ])
  })
})

describe('timers', () => {
  it('never fire at the sample that started them, not even after 0 s', () => {
    const s = session(machine({ s: { entry: [start('t', 0)], on: { 'timer:t': stay(start('t', 0)) } } }))
    s.at(10).at(20).at(20)
    expect(s.only('event', 'timer')).toEqual([
      '0/0 timer t due 10', '1/0 timer:t: transition 0', '1/0 timer t due 20',
      '2/0 timer:t: transition 0', '2/0 timer t due 20',
    ])
  })

  it('start anew when started while they run; cancelling stops them, or changes nothing', () => {
    const s = session(machine({
      s: {
        entry: [start('t', 0.1), start('u', 0.1)],
        on: { 'enter:a': stay(start('t', 0.1)), 'enter:b': stay(cancel('u'), cancel('u'), cancel('v')) },
      },
    }))
    s.at(0).lines()
    s.at(60, 'enter:a', 'enter:b')
    expect(s.engine.timers).toEqual([{ timer: 't', due_us: 160_000 }])
    expect(s.only('timer')).toEqual([
      '1/0 timer t due 160', '1/0 timer u cancelled', '1/0 timer u cancelled (not running)',
      '1/0 timer v cancelled (not running)',
    ])
    s.at(100).at(159).at(160)
    expect(s.only('event')).toEqual(['4/0 timer:t: nothing'])
  })

  it('that are due together can stop or restart one another', () => {
    const s = session(machine({
      s: {
        entry: [start('a', 0.1), start('b', 0.1), start('c', 0.1)],
        on: { 'timer:a': stay(cancel('b'), start('c', 0)) },
      },
    }))
    s.at(0).at(100)
    expect(s.only('event')).toEqual(['1/0 timer:a: transition 0'])
    s.at(101)
    expect(s.only('event')).toEqual(['2/0 timer:c: nothing'])
  })

  it('belong to the task, not to the state that started them', () => {
    const s = session(machine({
      a: { entry: [start('t', 0.1)], on: { 'enter:z': go('b'), 'timer:t': go('a') } },
      b: { on: { 'timer:t': go('done') } },
      done: {},
    }))
    expect(s.at(0).at(50, 'enter:z').at(100).engine.state).toBe('done')
  })

  it('count whole microseconds', () => {
    const due = (seconds: number) =>
      session(machine({ s: { entry: [start('t', seconds)] } })).at(1).engine.timers[0].due_us - 1000
    expect([1.005, 0.1 + 0.2, 2.9535, 1e-6, 4e-7, 86_400].map(due))
      .toEqual([1_005_000, 300_000, 2_953_500, 1, 0, 86_400_000_000])
  })

  it('read their duration from a variable, a parameter or a factor when they start', () => {
    const s = session(machine({
      s: {
        entry: [
          beginTrial, start('p', { param: 'pause' }), start('f', { factor: 'iti' }),
          start('v', { var: 'wait' }), set({ wait: 9 }),
        ],
      },
    }, {
      variables: { wait: { initial: 0.5 } },
      trials: { factors: { iti: { choice: [0.25] } }, blocks: [{ id: 'b', trials: 1, params: { pause: 3 } }] },
    })).at(0)
    expect(s.engine.timers).toEqual([
      { timer: 'f', due_us: 250_000 }, { timer: 'v', due_us: 500_000 }, { timer: 'p', due_us: 3_000_000 },
    ])
  })
})

describe('teleports (ADR-0002, Stamps)', () => {
  /** Runs into the goal and is taken out of it; every zone handler afterwards gives a reward. */
  const rewarding = machine({
    run: { on: { 'enter:goal': go('back', teleport('start')) } },
    back: { on: { 'exit:goal': stay(reward), 'enter:box': stay(reward), 'exit:box': go('run', reward) } },
  })

  it('are logged with the zones left and entered by them, and the task reacts to neither', () => {
    const s = session(rewarding, { spawns: { start: ['exit:goal', 'enter:box'] } })
    s.at(0).lines()
    s.at(1, 'enter:goal')
    // after the event has run to completion, with the cause and the new epoch
    expect(s.lines()).toEqual([
      '1/0 enter:goal: transition 0', '1/0 teleport "start"', '1/1 -> back',
      '1/1 exit:goal by teleport: nothing', '1/1 enter:box by teleport: nothing',
    ])
    expect(s.log.at(-1)).toEqual({
      type: 'event', seq: 1, epoch: 1, t_dev_us: 1000, event: 'enter:box', state: 'back', transition: null,
      cause: 'teleport',
    })
    expect([s.engine.state, s.calls]).toEqual(['back', ['1/0@1 teleport start']])
    // the agent then walks out of the zone it was put in: that is its own doing
    s.at(2, 'exit:box')
    expect(s.lines()).toEqual([
      '2/1 exit:box: transition 0', '2/1 reward {"durationMs":70} for trial null', '2/1 -> run',
    ])
  })

  it('do not make the crossings of the same sample count that were still waiting', () => {
    // Two zones side by side under an open edge: without this the second would end the new trial
    const fallen = go('run', endTrial('fall'), teleport('start'))
    const s = session(machine({
      run: { entry: [beginTrial], on: { 'enter:voidLeft': fallen, 'enter:voidRight': fallen } },
    }), { spawns: { start: ['exit:voidLeft', 'exit:voidRight'] } })
    s.at(0).lines()
    s.at(1, 'exit:floor', 'enter:voidLeft', 'enter:voidRight')
    expect(s.lines()).toEqual([
      '1/0 exit:floor: nothing',
      '1/0 enter:voidLeft: transition 0', '1/0 trial 1 ends: fall', '1/0 teleport "start"',
      '1/1 -> run', '1/1 trial 2 starts',
      '1/0 enter:voidRight stale: nothing',
      '1/1 exit:voidLeft by teleport: nothing', '1/1 exit:voidRight by teleport: nothing',
    ])
    expect([s.engine.trial?.trial, s.engine.trials.length]).toEqual([2, 1])
  })

  it('do not hold up the timers of the sample', () => {
    const s = session(machine({
      s: { entry: [start('t', 0.001)], on: { 'enter:a': stay(teleport('start')), 'timer:t': go('done') } },
      done: {},
    }), { spawns: { start: ['exit:a'] } })
    s.at(0).at(1, 'enter:a')
    expect(s.lines().slice(-3)).toEqual([
      '1/1 exit:a by teleport: nothing', '1/1 timer:t: transition 0', '1/1 -> done',
    ])
  })

  it('in one event begin an epoch each, and their zone changes keep theirs', () => {
    const s = session(machine({ s: { on: { 'enter:a': stay(teleport('x'), teleport('y')) } } }),
      { spawns: { x: ['exit:a', 'enter:x'], y: ['exit:x'] } })
    s.at(0).at(1, 'enter:a').at(2)
    expect(s.lines().slice(2)).toEqual([
      '1/0 teleport "x"', '1/1 teleport "y"',
      '1/1 exit:a by teleport: nothing', '1/1 enter:x by teleport: nothing', '1/2 exit:x by teleport: nothing',
    ])
  })

  it('of the host itself are logged with the last sample, or with the first if there is none yet', () => {
    const s = session(rewarding)
    s.engine.teleported({ epoch: 0, changes: [{ zone: 'box', edge: 'enter' }] })
    expect(s.log).toEqual([])
    s.at(5, 'exit:box')
    expect(s.lines()).toEqual(['0/0 -> run', '0/0 enter:box by teleport: nothing', '0/0 exit:box: nothing'])
    s.engine.teleported({ epoch: 3, changes: [{ zone: 'goal', edge: 'enter' }] })
    expect(s.lines()).toEqual(['0/3 enter:goal by teleport: nothing'])
    expect(s.engine.state).toBe('run')
  })
})

describe('variables', () => {
  it('are set together: a swap needs no third one', () => {
    const s = session(machine({ s: { on: { 'enter:z': stay(set({ a: { var: 'b' }, b: { var: 'a' } })) } } },
      { variables: { a: { initial: 1 }, b: { initial: 2 } } }))
    s.at(0).at(1, 'enter:z')
    expect(s.engine.variables).toEqual({ a: 2, b: 1 })
    expect(s.log.at(-1)).toMatchObject({ type: 'action', action: { set: { a: 2, b: 1 } } })
  })
})

describe('guards', () => {
  /** Whether a guard holds in a trial with these values. */
  const holds = (guard: GuardRef, guards: Task['guards'] = {}) => {
    const s = session(machine({ s: { entry: [beginTrial], always: [when(guard, go('yes'))] }, yes: {} }, {
      guards,
      variables: { n: { initial: 2 }, text: { initial: 'b' }, flag: { initial: false } },
      trials: {
        factors: { f: { choice: [2.5] } }, blocks: [{ id: 'b', trials: 1, params: { p: 'b', limit: 3 } }],
      },
    }))
    return s.at(0).engine.state === 'yes'
  }
  const yes: Guard = { var: 'n', eq: 2 }, no: Guard = { var: 'n', eq: 3 }

  it('compare a variable, parameter or factor with a value or with one another', () => {
    const hold: Guard[] = [
      yes, { var: 'text', eq: { param: 'p' } }, { factor: 'f', gt: { var: 'n' } },
      { var: 'n', lt: { param: 'limit' } }, { var: 'n', le: 2 }, { var: 'n', ge: 2 },
      { var: 'flag', eq: false }, { factor: 'f', ne: 2 },
    ]
    const fail: Guard[] = [
      no, { var: 'n', ne: 2 }, { var: 'n', lt: 2 }, { var: 'n', gt: 2 }, { param: 'limit', le: 2 },
    ]
    for (const guard of hold) expect(holds(guard), JSON.stringify(guard)).toBe(true)
    for (const guard of fail) expect(holds(guard), JSON.stringify(guard)).toBe(false)
  })

  it('never convert: another type is not equal, and an order holds between numbers only', () => {
    const mixed: Guard[] = [
      { var: 'n', eq: '2' }, { var: 'flag', eq: 0 }, { var: 'flag', lt: 1 }, { var: 'text', gt: 'a' },
      { var: 'n', lt: '3' },
    ]
    for (const guard of mixed) expect(holds(guard), JSON.stringify(guard)).toBe(false)
    expect(holds({ var: 'n', ne: '2' })).toBe(true)
  })

  it('combine with all, any and not, by name too', () => {
    const all = (...list: GuardRef[]) => holds({ all: list })
    const any = (...list: GuardRef[]) => holds({ any: list })
    expect([all(yes, yes), all(yes, no), all()]).toEqual([true, false, true])
    expect([any(no, yes), any(no, no), any()]).toEqual([true, false, false])
    expect([holds({ not: no }), holds({ not: yes })]).toEqual([true, false])
    // named guards may use one another in any order
    const guards = { outer: { all: ['inner', { not: 'never' }] }, never: { not: 'inner' }, inner: yes }
    expect(holds('outer', guards)).toBe(true)
  })

  it('stop at the first part that decides, so a part may name what only some blocks give', () => {
    const missing: Guard = { param: 'missing', eq: 1 }
    expect(holds({ all: [no, missing] })).toBe(false)
    expect(holds({ any: [yes, missing] })).toBe(true)
  })
})

describe('faults', () => {
  /** What the fault says when an action runs that cannot be done. */
  const fault = (action: Action, rest: Omit<Task, 'stateMachine'> = {}) => {
    const s = session(machine({ s: { on: { 'enter:go': go('s', action, reward) } } }, rest))
    s.at(0).lines()
    s.at(1, 'enter:go', 'enter:more')
    // the task stops there: neither the reward nor the next event follows
    expect(s.engine.ended).toBe('fault')
    expect(s.calls).toEqual(['1/0@1 endSession fault'])
    const said = s.lines()
    expect([said.length, said[0], said[2]]).toEqual([3, '1/0 enter:go: transition 0', '1/0 end: fault'])
    return said[1].replace('1/0 fault: ', '')
  }

  it('stop the task where it reads a value that is not there', () => {
    expect(fault(start('t', { param: 'pause' })))
      .toBe('The parameter "pause" has no value: no trial has started yet, '
        + 'and world "world" gives none either.')
    expect(fault(start('t', { factor: 'iti' }))).toBe('The factor "iti" has no value: no trial has started yet.')
    const blocks = [{ id: 'a', trials: 1, params: { pause: 1 } }, { id: 'b', trials: 1 }]
    const reading = machine({
      s: {
        entry: [beginTrial], on: { 'enter:next': go('s') }, always: [when({ param: 'pause', eq: 2 }, stay())],
      },
    }, { trials: { blocks } })
    expect(session(reading).at(0).at(1, 'enter:next').only('fault')).toEqual([
      '1/0 fault: The parameter "pause" has no value: block "b" of trial 2 gives none, and world "world" gives '
      + 'none either.',
    ])
    // the compiler warns of this one, so the harness would refuse it: the host has the last word
    const unplanned = compiled({ ...reading, trials: { blocks: blocks.slice(0, 1) } })
    unplanned.end.whenBlocksDone = false
    const messages: string[] = []
    const engine = createTaskEngine(unplanned, {
      ...silent, log: (r) => { if (r.type === 'fault') messages.push(r.message) },
    })
    engine.sample({ seq: 0, epoch: 0, t_dev_us: 0 }, [])
    engine.sample({ seq: 1, epoch: 0, t_dev_us: 1 }, [{ zone: 'next', edge: 'enter' }])
    expect(messages).toEqual([
      'The parameter "pause" has no value: trial 2 is not a planned one, and world "world" gives none either.',
    ])
  })

  it('stop the task where a variable would take a value it cannot have', () => {
    const variables = {
      arm: { enum: ['left', 'right'], initial: 'left' }, count: { initial: 0 }, text: { initial: 'x' },
    }
    expect(fault(set({ arm: { var: 'text' } }), { variables }))
      .toBe('The variable "arm" is set to "x", but it can only be "left" or "right".')
    expect(fault(set({ count: { var: 'text' } }), { variables }))
      .toBe('The variable "count" is set to "x", but it is always a number.')
  })

  it('stop the task where a timer has no usable duration', () => {
    const variables = { less: { initial: -1 }, text: { initial: 'soon' } }
    expect(fault(start('t', { var: 'less' }), { variables }))
      .toBe('The timer "t" cannot run for -1: it needs a number of seconds, 0 or more.')
    expect(fault(start('t', { var: 'text' }), { variables })).toMatch(/^The timer "t" cannot run for "soon"/)
  })
})

describe('a task that did not compile', () => {
  const create = (state: State, rest?: Omit<Task, 'stateMachine'>) =>
    () => createTaskEngine(compiled(machine({ s: state }, rest)), silent)

  it('is refused before it runs, with the reference that names nothing', () => {
    expect(create({ on: { 'enter:z': go('nowhere') } })).toThrow(/no state 'nowhere'/)
    expect(create({ always: [when('isGone', stay())] })).toThrow(/no guard 'isGone'/)
    expect(create({ always: [when({ var: 'x', eq: 1 }, stay())] })).toThrow(/no variable 'x'/)
    expect(create({ entry: [set({ x: 1 })] })).toThrow(/no variable 'x'/)
    expect(create({ entry: [start('t', { var: 'x' })] })).toThrow(/no variable 'x'/)
    expect(create({ always: [when({ var: 'n' } as Guard, stay())] }, { variables: { n: { initial: 0 } } }))
      .toThrow('the guard {"var":"n"} compares nothing')
    const guards = { a: { not: 'b' }, b: { any: ['a'] } }
    expect(create({ always: [when('a', stay())] }, { guards })).toThrow(/guard 'a' refers to itself/)
    const lost = compiled({ stateMachine: { initial: 'gone', states: { s: {} } } })
    expect(() => createTaskEngine(lost, silent)).toThrow(/no state 'gone'/)
  })

  it('is refused when it holds what a later version of the format may bring', () => {
    const later = (action: unknown) => create({ entry: [action as Action] },
      { variables: { n: { initial: 0 } } })
    expect(later({ setCue: 'light' })).toThrow('does not know the action {"setCue":"light"}')
    expect(later(set({ n: { times: 2 } as never }))).toThrow('does not know the operand {"times":2}')
  })

  it('does not take a name that every object has for one of the task', () => {
    for (const name of ['constructor', 'toString', 'hasOwnProperty']) {
      expect(create({ always: go(name) })).toThrow(`no state '${name}'`)
      // a parameter that only the other block has
      const s = session(machine({ s: { entry: [beginTrial, endTrial('x')] } }, {
        trials: { blocks: [{ id: 'a', trials: 1 }, { id: 'b', trials: 1, params: { [name]: 1 } }] },
        record: { perTrial: [name] },
      }))
      expect(s.at(0).engine.trials[0].values).toEqual({ [name]: null })
    }
    const named = machine({ constructor: { entry: [set({ toString: 2 })] } },
      { variables: { toString: { initial: 1 } } })
    expect(session(named).at(0).engine.variables).toEqual({ toString: 2 })
  })
})

describe('the engine and its host', () => {
  const task = compiled(machine({ s: { on: { 'enter:a': stay(reward) } } }))
  const at = (seq: number) => ({ seq, epoch: 0, t_dev_us: seq })
  const entered = [{ zone: 'a', edge: 'enter' as const }]
  /** An engine whose host does this at every reward. */
  const reacting = (react: (engine: TaskEngine) => void) => {
    const engine: TaskEngine = createTaskEngine(task, { ...silent, reward: () => react(engine) })
    return engine
  }

  it('refuse a call from inside a sample', () => {
    const calls: Record<string, (engine: TaskEngine) => void> = {
      sample: (engine) => engine.sample(at(1), []),
      teleported: (engine) => engine.teleported({ epoch: 1, changes: [] }),
      stop: (engine) => engine.stop(),
      snapshot: (engine) => engine.snapshot(),
    }
    for (const [name, call] of Object.entries(calls)) {
      const engine = reacting(call)
      expect(() => engine.sample(at(0), entered)).toThrow(`${name}() was called while`)
      // an action was carried out in part: the engine does not go on as if nothing had happened
      expect(engine.ended).toBe('fault')
    }
  })

  it('pass on an error of the host', () => {
    const engine = reacting(() => { throw new Error('the valve is stuck') })
    expect(() => engine.sample(at(0), entered)).toThrow('the valve is stuck')
    expect(engine.ended).toBe('fault')
  })
})

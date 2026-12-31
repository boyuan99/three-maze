// Variables that count over the last trials by themselves (src/experiment/types.ts, TrialCount): which trials
// count, from when on the number has them, how a count begins anew, who may do that, and that it goes on from a
// snapshot. Random sessions with counts are in reference.test.ts, the checks of the file in
// ../experiment/counts.test.ts.
import { describe, expect, it } from 'vitest'
import type { Action, Id, Task, Transition, TrialCount, Variable } from '../../../src/experiment/types.ts'
import type { TaskSnapshot } from '../../../src/task/engine.ts'
import { beginTrial, endTrial, go, machine, press, reward, session, set, stay, when } from './harness.ts'
import type { Session } from './harness.ts'

const eightOfTen: TrialCount = { countOf: 'hit', inLast: 10 }
/** Trials that end as they are told: 'enter:hit' ends one with the outcome hit, and starts the next. */
const told = (count: TrialCount, more: Record<Id, Variable> = {}, always: Transition[] = []): Task => machine({
  s: {
    entry: [beginTrial],
    on: Object.fromEntries(['hit', 'miss', 'late'].map((outcome) =>
      [`enter:${outcome}`, stay(endTrial(outcome), beginTrial)])),
    ...(always.length ? { always } : {}),
  },
}, { variables: { n: count, ...more }, record: { perTrial: ['n'] } })

/** Ends trials with the outcomes of a text, h for a hit, m for a miss, l for a late one; gives the count after each. */
function run(s: Session, outcomes: string): number[] {
  const zones: Record<string, string> = { h: 'hit', m: 'miss', l: 'late' }
  return [...outcomes].map((letter) => {
    s.at(s.log.at(-1)!.t_dev_us / 1000 + 1, `enter:${zones[letter]}`)
    return s.engine.variables.n as number
  })
}
const begun = (count: TrialCount, more?: Record<Id, Variable>, always?: Transition[]) =>
  session(told(count, more, always)).at(0)

describe('a count over the last trials', () => {
  it('begins at 0, counts those there are, and then the last ones', () => {
    const s = begun(eightOfTen)
    expect(s.engine.variables).toEqual({ n: 0 })
    expect(run(s, 'hhmhhhhhh')).toEqual([1, 2, 2, 3, 4, 5, 6, 7, 8])
    // the tenth trial completes the ten, and from the eleventh on the oldest falls out
    expect(run(s, 'mhmmmmmmmmmm')).toEqual([8, 8, 7, 7, 6, 5, 4, 3, 2, 1, 1, 0])
  })

  it('of one trial is whether the last one was right', () => {
    expect(run(begun({ countOf: 'hit', inLast: 1 }), 'hhmh')).toEqual([1, 1, 0, 1])
  })

  it('takes one outcome or several for good', () => {
    expect(run(begun({ countOf: ['hit', 'late'], inLast: 3 }), 'hlmmh')).toEqual([1, 2, 2, 1, 1])
    expect(run(begun({ countOf: ['hit'], inLast: 3 }), 'hlmmh')).toEqual([1, 1, 1, 0, 1])
  })

  it('leaves out the trials that ended otherwise, if it is told which of them count', () => {
    // the late ones push nothing out, however many they are
    expect(run(begun({ countOf: 'hit', inLast: 2, among: ['hit', 'miss'] }), 'hllllhmll'))
      .toEqual([1, 1, 1, 1, 1, 2, 1, 1, 1])
  })

  it('does not take in a trial that ends without an outcome', () => {
    const s = session(machine({
      s: { entry: [beginTrial], on: { 'enter:next': stay(beginTrial), 'enter:hit': stay(endTrial('hit')) } },
    }, { variables: { n: { countOf: 'hit', inLast: 2 } } })).at(0)
    s.at(1, 'enter:hit').at(2, 'enter:next').at(3, 'enter:hit').at(4, 'enter:next')
    expect(s.engine.variables.n).toBe(2)
    for (let i = 5; i < 9; i++) s.at(i, 'enter:next')
    expect(s.engine.trials.slice(-4).map(({ outcome }) => outcome)).toEqual([null, null, null, null])
    expect(s.engine.variables.n).toBe(2)
  })
})

describe('the moment', () => {
  it('is the end of the trial: what is done, asked and recorded after that has it', () => {
    const s = session(machine({
      s: {
        entry: [beginTrial],
        on: {
          'enter:goal': go('s', set({ before: { var: 'n' } }), endTrial('hit'), set({ after: { var: 'n' } })),
          'enter:other': [when({ var: 'n', ge: 1 }, stay(reward))],
        },
      },
    }, { variables: { n: eightOfTen, before: { initial: 0 }, after: { initial: 0 } }, record: { perTrial: ['n'] } }))
    s.at(0).at(1, 'enter:other').at(2, 'enter:goal')
    expect(s.engine.variables).toEqual({ n: 1, before: 0, after: 1 })
    expect(s.engine.trials.map(({ values }) => values)).toEqual([{ n: 1 }])
    const [, ended, started] = s.log.filter((r) => r.type === 'trial')
    expect([ended, started]).toMatchObject([{ edge: 'end', values: { n: 1 } }, { edge: 'start', variables: { n: 1 } }])
    s.at(3, 'enter:other')
    expect(s.calls).toEqual(['3/0@3 reward {"durationMs":70} for trial 2'])
  })

  it('is when a criterion is reached: with the eighth of ten, and not before', () => {
    const s = begun(eightOfTen, {}, [when({ var: 'n', ge: 8 }, stay(reward, set({ n: 0 })))])
    run(s, 'hhhmhhhh')
    expect(s.calls).toEqual([])
    run(s, 'h')
    expect(s.calls).toHaveLength(1)
    // begun anew, the trials before count no more: it takes eight others
    expect(run(s, 'hhhhhhh')).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(s.calls).toHaveLength(1)
    run(s, 'h')
    expect(s.calls).toHaveLength(2)
  })
})

describe('to set it to 0', () => {
  it('forgets all trials so far: that of the same list of actions, if it has ended before', () => {
    const s = session(machine({
      s: {
        entry: [beginTrial],
        on: {
          'enter:a': go('s', endTrial('hit'), set({ n: 0 })), 'enter:b': go('s', set({ n: 0 }), endTrial('hit')),
          'enter:c': go('s', endTrial('hit')),
        },
      },
    }, { variables: { n: { countOf: 'hit', inLast: 3 } } })).at(0)
    s.at(1, 'enter:c').at(2, 'enter:c')
    expect(s.engine.variables.n).toBe(2)
    expect(s.at(3, 'enter:a').engine.variables.n).toBe(0)
    expect(s.at(4, 'enter:c').at(5, 'enter:b').engine.variables.n).toBe(1)
    expect(s.lines()).toContain('3/0 set {"n":0}')
  })

  it('is the only thing that can be set: anything else stops a task that nobody has checked', () => {
    const says = 'The variable "n" counts by itself'
    for (const [action, why] of [
      [set({ n: 5 }), `${says}: it cannot be set to 5, only to 0, which begins it anew.`],
      [set({ n: { var: 'm' } }), `${says}: it cannot be set to 2, only to 0, which begins it anew.`],
      [set({ n: { add: 1 } }), `${says}, so nothing can be added to it.`],
      [set({ n: { add: 0 } }), `${says}, so nothing can be added to it.`],
    ] as Array<[Action, string]>) {
      const s = session(machine({ s: { on: { 'enter:z': stay(action) } } }, {
        variables: { n: eightOfTen, m: { initial: 2 } },
      })).at(0).at(1, 'enter:z')
      expect(s.only('fault')).toEqual([`1/0 fault: ${why}`])
    }
  })
})

describe('an operator', () => {
  it('ends a trial that counts like any other, whatever they call it, and begins the count anew', async () => {
    const s = begun({ countOf: 'hit', inLast: 3 }), n = () => s.engine.variables.n
    expect(await s.answer(endTrial('hit'))).toEqual({ seq: 0 })
    expect(n()).toBe(1)
    s.ask(beginTrial, endTrial('stopped_by_hand'), beginTrial)
    run(s, 'hm')
    // the hit of the operator has fallen out, by the end that they gave a name of their own
    expect(n()).toBe(1)
    expect(await s.answer(set({ n: 0 }))).toEqual({ seq: 2 })
    expect(n()).toBe(0)
    expect(run(s, 'h')).toEqual([1])
  })

  it('can do no more with it, and is told so', async () => {
    const s = begun(eightOfTen, { m: { initial: 0 } })
    run(s, 'hh')
    const before = [s.log.length, s.engine.snapshot()], says = 'The variable "n" counts by itself'
    for (const [value, why] of [
      [3, `${says}: it cannot be set to 3, only to 0, which begins it anew.`],
      [false, `${says}: it cannot be set to false, only to 0, which begins it anew.`],
      // even if that is 0 just now
      [{ var: 'm' }, `${says}: it cannot be set to {"var":"m"}, only to 0, which begins it anew.`],
      [{ add: 0 }, `${says}, so nothing can be added to it.`],
    ] as const) expect(await s.answer(set({ m: 1, n: value }))).toEqual({ refused: why })
    expect([s.log.length, s.engine.snapshot()]).toEqual(before)
  })
})

describe('a button', () => {
  const task: Task = {
    ...told({ countOf: 'hit', inLast: 5 }, { enough: { initial: 3, setting: { label: 'Hits', min: 1, max: 5 } } }, [
      when({ var: 'n', ge: { var: 'enough' } }, stay(reward, set({ n: 0 }))),
    ]),
    buttons: { anew: { label: 'Count anew', do: [set({ n: 0 })] }, well: { label: 'That was right', do: [endTrial('hit'), beginTrial] } },
  }
  const n = (s: Session) => s.engine.variables.n

  it('begins a count anew, and the trial that it ends is counted: the task goes on with the last one it needs', async () => {
    const s = session(task).at(0)
    run(s, 'hh')
    expect([await s.answer(press('anew')), n(s)]).toEqual([{ seq: 2 }, 0])
    run(s, 'hh')
    expect([await s.answer(press('well')), n(s)]).toEqual([{ seq: 4 }, 0])
    expect(s.calls).toHaveLength(1)
  })

  it('leaves the number that it has to come to to the setting of the operator', async () => {
    const s = session(task).at(0)
    run(s, 'hh')
    expect(await s.answer(set({ enough: 2 }))).toEqual({ seq: 2 })
    // at once: the condition is asked after what an operator does, too
    expect([n(s), s.calls.length]).toEqual([0, 1])
  })

  it('has done nothing if the trial is lost in which it was pressed, but the setting stays', () => {
    const s = session(task).at(0)
    run(s, 'hh')
    s.ask(set({ enough: 5 }), press('anew'))
    const resumed = session(task, { resume: JSON.parse(JSON.stringify(s.engine.snapshot())) as TaskSnapshot }).at(9)
    expect(resumed.engine.variables).toEqual({ n: 2, enough: 5 })
    expect(resumed.engine.counts).toEqual({ n: [true, true] })
  })
})

describe('a session that goes on from a snapshot', () => {
  const again = (s: Session, task: Task): Session => {
    const snapshot = JSON.parse(JSON.stringify(s.engine.snapshot())) as TaskSnapshot
    return session(task, { resume: snapshot }).at(s.log.at(-1)!.t_dev_us / 1000 + 1)
  }

  it('has the trials that are counted, and not only how many', () => {
    const task = told({ countOf: 'hit', inLast: 3, among: ['hit', 'miss'] })
    // the same number each time, but another trial falls out next
    for (const [before, after] of [['hmm', [0, 0, 1]], ['mhm', [1, 1, 1]], ['mmh', [1, 1, 2]]] as const) {
      const s = session(task).at(0)
      expect(run(s, before).at(-1)).toBe(1)
      const resumed = again(s, task)
      expect(resumed.engine.variables.n).toBe(1)
      expect(run(resumed, 'mlh'), before).toEqual(after)
    }
  })

  it('has them as they were when the trial that is lost began', () => {
    const task = told(eightOfTen), s = session(task).at(0)
    run(s, 'hhh')
    s.ask(set({ n: 0 }))
    expect(s.engine.variables.n).toBe(0)
    expect(again(s, task).engine.variables.n).toBe(3)
  })

  it('says nothing of counts where there are none', () => {
    const plain = session(machine({ s: {} }, { variables: { m: { initial: 1 } } })).at(0)
    expect(plain.engine.snapshot()).not.toHaveProperty('counts')
    expect(plain.engine.counts).toEqual({})
  })
})

describe('a chain that comes back', () => {
  const says = 'fault: The "always" transitions go round in a circle: the task is in state "t" again, and nothing '
    + 'that a condition can see has changed.'
  const variables = { n: { countOf: 'hit', inLast: 3 } as const }

  it('has not come round as long as other trials are counted, even if the number is the same', () => {
    const task = machine({
      s: { entry: [beginTrial], on: { 'enter:miss': go('s', endTrial('miss')), 'enter:z': go('t') } },
      t: { always: [when({ var: 'n', eq: 0 }, stay(reward, set({ n: 0 })))] },
    }, { variables })
    const rewards = (s: Session) => s.calls.filter((call) => call.includes('reward')).length
    // after two misses the first turn forgets them, although the number stays 0; the second changes nothing
    const s = session(task).at(0).at(1, 'enter:miss').at(2, 'enter:miss').at(3, 'enter:z')
    expect([s.only('fault'), rewards(s)]).toEqual([[`3/0 ${says}`], 2])
    // with nothing to forget the first one changes nothing
    expect(rewards(session(task).at(0).at(1, 'enter:z'))).toBe(1)
  })

  it('has not come round if the trial has ended meanwhile: to end it again would change nothing', () => {
    // it counts the trial, forgets it, and is where it was; but there is no trial any more that it could count
    const s = session(machine({
      s: { entry: [beginTrial], on: { 'enter:z': go('u') } },
      u: { always: [when({ var: 'n', eq: 0 }, go('v', endTrial('hit')))] },
      v: { always: [when({ var: 'n', ge: 1 }, go('u', set({ n: 0 })))], on: { 'enter:goal': go('s') } },
    }, { variables })).at(0).at(1, 'enter:z')
    expect([s.engine.ended, s.engine.state]).toEqual([null, 'v'])
    expect(s.at(2, 'enter:goal').engine.trial?.trial).toBe(2)
  })
})

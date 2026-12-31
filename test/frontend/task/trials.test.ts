// Trials, the end of a session and resuming at a trial boundary in the task engine (src/task/engine.ts;
// plan items TS-12, TS-13; ADR-0002, Rig runtime).
import { describe, expect, it } from 'vitest'
import type { Action, GuardRef, Task } from '../../../src/experiment/types.ts'
import type { OpenTrial, TaskRecord } from '../../../src/task/engine.ts'
import {
  beginTrial, blank, cancel, endSession, endTrial, go, goTo, machine, move, reward, session, set, show, start,
  stay, stop, teleport, when,
} from './harness.ts'
import type { Session } from './harness.ts'
import { alternation, randomStream } from './streams.ts'

describe('trials', () => {
  const planned: Omit<Task, 'stateMachine'> = {
    variables: { choice: { initial: 'none', resetEachTrial: true }, last: { initial: 'none' } },
    trials: {
      factors: { iti: { choice: [2] } },
      blocks: [
        { id: 'easy', trials: 1, params: { rule: 'any' } }, { id: 'hard', trials: 1, params: { rule: 'same' } },
      ],
    },
    record: { perTrial: ['choice', 'last', 'iti', 'rule'] },
  }
  /** 'enter:s' starts a trial, 'enter:e' ends one, 'enter:l' sets both variables to 'left'. */
  const byHand = machine({
    s: {
      on: {
        'enter:s': stay(beginTrial), 'enter:e': stay(endTrial('done')),
        'enter:l': stay(set({ choice: 'left', last: 'left' })),
      },
    },
  }, { ...planned, end: { whenBlocksDone: false } })

  it('take their parameters and factors from the plan and reset the variables that ask for it', () => {
    const s = session(byHand).at(0).at(1, 'enter:l').at(2, 'enter:s')
    expect(s.engine.variables).toEqual({ choice: 'none', last: 'left' })
    expect(s.engine.trial).toEqual({
      trial: 1, block: 'easy', world: 'world', params: { rule: 'any' }, factors: { iti: 2 },
      start: { seq: 2, epoch: 0, t_dev_us: 2000 },
    })
    expect(s.log.at(-1)).toEqual({
      type: 'trial', seq: 2, epoch: 0, t_dev_us: 2000, edge: 'start', trial: 1, block: 'easy', world: 'world',
      params: { rule: 'any' }, factors: { iti: 2 }, variables: { choice: 'none', last: 'left' },
    })
  })

  it('record the outcome and the values of record.perTrial when they end', () => {
    const s = session(byHand).at(0).at(1, 'enter:s').at(2, 'enter:l').at(3, 'enter:e')
    const values = { choice: 'left', last: 'left', iti: 2, rule: 'any' }
    expect(s.engine.trial).toBeNull()
    expect(s.engine.trials).toEqual([{
      trial: 1, block: 'easy', world: 'world', params: { rule: 'any' }, factors: { iti: 2 }, outcome: 'done',
      values,
      start: { seq: 1, epoch: 0, t_dev_us: 1000 }, end: { seq: 3, epoch: 0, t_dev_us: 3000 },
    }])
    expect(s.log.at(-1)).toEqual({
      type: 'trial', seq: 3, epoch: 0, t_dev_us: 3000, edge: 'end', trial: 1, block: 'easy', world: 'world',
      outcome: 'done', values,
    })
  })

  it('go on unplanned after the last planned one, numbered on', () => {
    const s = session(byHand).at(0)
    for (let i = 1; i <= 6; i++) s.at(i, i % 2 ? 'enter:s' : 'enter:e')
    expect(s.engine.trials.map((t) => [t.trial, t.block, t.values.rule, t.values.iti])).toEqual([
      [1, 'easy', 'any', 2], [2, 'hard', 'same', 2], [3, null, null, null],
    ])
    expect(s.engine.ended).toBeNull()
  })

  it('count from 1 without a plan', () => {
    const s = session({ stateMachine: byHand.stateMachine, variables: planned.variables })
    s.at(0).at(1, 'enter:s').at(2, 'enter:e').at(3, 'enter:s')
    expect(s.engine.trial).toMatchObject({ trial: 2, block: null, params: {}, factors: {} })
  })

  it('ending none changes nothing and is logged', () => {
    const s = session(byHand).at(0)
    s.lines()
    s.at(1, 'enter:e')
    expect(s.lines()).toEqual(['1/0 enter:e: transition 0', '1/0 trial end ignored: no trial is open'])
    expect([s.engine.trials, s.engine.ended]).toEqual([[], null])
  })

  it('starting the next closes the open one without an outcome', () => {
    const s = session(byHand).at(0).at(1, 'enter:s')
    s.lines()
    s.at(2, 'enter:s')
    expect(s.lines().slice(1)).toEqual(['2/0 trial 1 ends: null', '2/0 trial 2 starts'])
    expect(s.engine.trials).toMatchObject([{ trial: 1, outcome: null, end: { seq: 2 } }])
    expect(s.engine.trial?.trial).toBe(2)
  })

  it('leave {param} and {factor} readable after their end, until the next one starts', () => {
    // the inter-trial interval is a factor of the trial before it
    const s = session(machine({
      run: { entry: [beginTrial], on: { 'enter:goal': go('iti', endTrial('hit')) } },
      iti: { entry: [start('iti', { factor: 'iti' })], on: { 'timer:iti': go('run') } },
    }, planned)).at(0).at(1000, 'enter:goal')
    expect(s.engine.timers).toEqual([{ timer: 'iti', due_us: 3_000_000 }])
  })

  it('own the rewards of the sample that ends them and of the time after, up to the next', () => {
    const s = session(machine({
      s: {
        on: { 'enter:s': stay(beginTrial), 'enter:g': stay(endTrial('hit'), reward), 'enter:r': stay(reward) },
      },
    }))
    for (const [ms, zone] of ['', 'r', 's', 'g', 'r', 's', 'r'].entries()) s.at(ms, `enter:${zone}`)
    expect(s.log.flatMap((r) => (r.type === 'action' ? [r.trial] : []))).toEqual([null, 1, 1, 2])
    expect(s.calls.map((call) => call.split(' for trial ')[1])).toEqual(['null', '1', '1', '2'])
  })
})

describe('the end of a session', () => {
  /** One trial after the other, each ended by a goal; 'enter:other' blanks the screen. */
  const goals = (rest: Omit<Task, 'stateMachine'> = {}) => machine({
    run: {
      entry: [beginTrial], on: { 'enter:goal': go('run', reward, endTrial('hit')), 'enter:other': stay(blank) },
    },
  }, rest)

  it('comes after the sample in which the last of maxTrials ended, and no new trial starts', () => {
    const s = session(goals({ end: { maxTrials: 2 } })).at(0).at(1, 'enter:goal')
    expect(s.engine.ended).toBeNull()
    s.lines()
    s.at(2, 'enter:goal', 'enter:other')
    expect(s.lines()).toEqual([
      '2/0 enter:goal: transition 0', '2/0 reward {"durationMs":70} for trial 2', '2/0 trial 2 ends: hit',
      '2/0 -> run', '2/0 trial start ignored: the session is ending',
      '2/0 enter:other: transition 0', '2/0 display "blank"',
      '2/0 end: maxTrials',
    ])
    expect(s.engine.ended).toBe('maxTrials')
    expect(s.calls.at(-1)).toBe('2/0@2 endSession maxTrials')
  })

  it('leaves nothing running', () => {
    const s = session(machine({
      s: {
        entry: [start('t', 0.001)],
        on: { 'enter:a': stay(endSession), 'timer:t': stay(reward), 'enter:b': stay(reward) },
      },
    })).at(0).at(0.5, 'enter:a')
    const before = [s.log.length, s.calls.length]
    s.at(1).at(2, 'enter:b')
    s.engine.teleported({ epoch: 5, changes: [{ zone: 'b', edge: 'exit' }] })
    s.engine.stop('too late')
    expect([s.log.length, s.calls.length]).toEqual(before)
    expect([s.engine.ended, s.engine.timers]).toEqual(['endSession', []])
  })

  it('comes when the last trial of the last block has ended, by default', () => {
    const trials = { blocks: [{ id: 'a', trials: 1 }, { id: 'b', trials: 2 }] }
    const run = (end: Task['end']) => {
      const s = session(goals({ trials, end })).at(0)
      for (let i = 1; i <= 5; i++) s.at(i, 'enter:goal')
      return [s.engine.ended, s.engine.trials.length]
    }
    expect(run(undefined)).toEqual(['whenBlocksDone', 3])
    expect(run({ whenBlocksDone: true, maxTrials: 3 })).toEqual(['whenBlocksDone', 3])
    expect(run({ whenBlocksDone: false })).toEqual([null, 5])
    expect(run({ whenBlocksDone: false, maxTrials: 4 })).toEqual(['maxTrials', 4])
    expect(run({ maxTrials: 2 })).toEqual(['maxTrials', 2])
  })

  it('counts maxDuration in device time from the first sample, and leaves the open trial open', () => {
    const s = session(goals({ end: { maxDuration: 1.5 } })).at(7000).at(8499.999)
    expect(s.engine.ended).toBeNull()
    s.lines()
    s.at(8500, 'enter:other')
    expect(s.lines()).toEqual([
      '2/0 enter:other: transition 0', '2/0 display "blank"', '2/0 end: maxDuration, trial 1 open',
    ])
    expect([s.engine.trial?.trial, s.engine.trials]).toEqual([1, []])
  })

  it('is no fault if the first trial would have started at its sample', () => {
    const s = session(machine({
      wait: { on: { 'enter:goal': go('run', beginTrial) } },
      run: { entry: [start('t', { factor: 'iti' }), reward] },
    }, { trials: { factors: { iti: { choice: [2] } }, blocks: [{ id: 'a', trials: 1 }] }, end: { maxDuration: 1 } }))
    s.at(0).at(1000, 'enter:goal', 'enter:more')
    expect(s.lines().slice(1)).toEqual([
      '1/0 enter:goal: transition 0', '1/0 trial start ignored: the session is ending', '1/0 -> run',
      '1/0 end: maxDuration',
    ])
    expect(s.calls).toEqual(['1/0@1000 endSession maxDuration'])
    // a value that is missing for another reason still is one
    const lacking = session(machine({
      s: { entry: [beginTrial], on: { 'enter:goal': stay(endTrial('x'), start('t', { param: 'gone' })) } },
    }, { trials: { blocks: [{ id: 'a', trials: 1 }] } })).at(0).at(1, 'enter:goal')
    expect(lacking.engine.ended).toBe('fault')
  })

  it('by endSession lets the action list and the sample finish', () => {
    const s = session(machine({
      s: { on: { 'enter:a': go('last', endSession, reward) } }, last: { on: { 'enter:b': stay(blank) } },
    })).at(0).at(1, 'enter:a', 'enter:b')
    expect(s.calls).toEqual([
      '1/0@1 reward {"durationMs":70} for trial null', '1/0@1 display blank', '1/0@1 endSession endSession',
    ])
    expect(s.engine.state).toBe('last')
  })

  it('can come from the host: as a stop, or as a fault with its reason', () => {
    const stopped = session(goals()).at(0)
    stopped.lines()
    stopped.engine.stop()
    expect(stopped.lines()).toEqual(['0/0 end: stopped, trial 1 open'])
    // the host is not told what it did itself
    expect([stopped.engine.ended, stopped.calls]).toEqual(['stopped', []])
    const fault = session(goals()).at(0)
    fault.lines()
    fault.engine.stop('no sample for 2 s')
    expect(fault.lines()).toEqual(['0/0 fault: no sample for 2 s', '0/0 end: fault, trial 1 open'])
    // before the first sample there is no stamp to log it with
    const early = session(goals())
    early.engine.stop()
    early.at(0)
    expect([early.engine.ended, early.log]).toEqual(['stopped', []])
  })
})

describe('planned trials that the task passes over', () => {
  const stages = (training: number, test: number): Task['trials'] => ({
    blocks: [{ id: 'training', trials: training, params: { stage: 'training' } },
      ...(test ? [{ id: 'test', trials: test, params: { stage: 'test' } }] : [])],
  })
  const isLeft: GuardRef = { all: [{ param: 'stage', eq: 'training' }, { var: 'learned', eq: true }] }
  /** Leaves the training block at the first reward: does this for each of its other trials, and goes on. */
  const leaving = (training: number, test: number, forEach: Action[] = [endTrial('skipped')], end?: Task['end']) =>
    machine({
      next: { entry: [beginTrial], always: [when(isLeft, go('next', ...forEach)), ...go('run')] },
      run: { on: { 'enter:goal': go('next', reward, set({ learned: true }), endTrial('hit')) } },
    }, { variables: { learned: { initial: false }, n: { initial: 0 } }, trials: stages(training, test), end })
  const played = (task: Task, samples = 6) => {
    const s = session(task).at(0)
    for (let ms = 1; ms < samples; ms++) s.at(ms, 'enter:goal')
    const outcomes = s.engine.trials.map(({ outcome }) => outcome)
    return { ended: s.engine.ended, hits: outcomes.filter(one => one === 'hit').length, trials: outcomes.length,
      rewards: s.calls.filter(call => call.includes('reward')).length, faults: s.only('fault') }
  }

  it.each([[5, 0], [5, 2], [1000, 0], [1000, 2]])(
    'are no circle, and leave the end as it was planned: %i of training and %i of the test', (training, test) => {
      const hits = 1 + test
      expect(played(leaving(training, test)))
        .toEqual({ ended: 'whenBlocksDone', hits, trials: training + test, rewards: hits, faults: [] })
      expect(played(leaving(training, test, undefined, { maxTrials: 4 })))
        .toMatchObject({ ended: 'maxTrials', trials: 4, faults: [] })
    })

  it('are in the log as any others, and the sample ends where the task waits for a trial that does not come', () => {
    const s = session(leaving(3, 0)).at(0)
    s.lines()
    expect(s.at(1, 'enter:goal', 'enter:late').lines()).toEqual([
      '1/0 enter:goal: transition 0', '1/0 reward {"durationMs":70} for trial 1', '1/0 set {"learned":true}',
      '1/0 trial 1 ends: hit', '1/0 -> next', '1/0 trial 2 starts',
      '1/0 always: transition 0', '1/0 trial 2 ends: skipped', '1/0 -> next', '1/0 trial 3 starts',
      '1/0 always: transition 0', '1/0 trial 3 ends: skipped', '1/0 -> next',
      '1/0 trial start ignored: the session is ending', '1/0 end: whenBlocksDone',
    ])
  })

  it('may each lead to another world', () => {
    const task = machine({
      next: {
        entry: [beginTrial, goTo({ world: { factor: 'context' } })],
        on: { 'world:switched': [when(isLeft, go('next', endTrial('skipped'))), ...go('run')] },
      },
      run: { on: { 'enter:goal': go('next', set({ learned: true }), endTrial('hit')) } },
    }, { variables: { learned: { initial: false } }, trials: {
      ...stages(300, 1)!, seed: 1, factors: { context: { balancedShuffle: ['a', 'b'] } } } })
    const s = session(task, { worlds: { a: {}, b: {} }, initialWorld: 'a' }).at(0).at(1, 'enter:goal')
    expect([s.engine.ended, s.engine.state, s.engine.trial?.block, s.epoch]).toEqual([null, 'run', 'test', 301])
  })

  it('stop the task if they do go round: a reward for each, none of them ended, or none planned', () => {
    // a reward each: after so many steps it is a mistake, as ever
    const paid = [reward, endTrial('skipped')], counted = [set({ n: { add: 1 } }), ...paid]
    expect(played(leaving(1000, 0, paid))).toMatchObject({ ended: 'fault', trials: 101, rewards: 101 })
    // also those that come when there is no trial any more: they are not lost in an end as planned
    expect(played(leaving(5, 0, counted))).toMatchObject({ ended: 'fault', trials: 5, rewards: 101 })
    // trials that only the start of the next one closes
    expect(played(leaving(1000, 0, []))).toMatchObject({ ended: 'fault', trials: 101 })
    expect(played(leaving(5, 0, []))).toMatchObject({ ended: 'fault', trials: 5 })
    // and after the plan there is no end to them
    const endless = machine({ s: { entry: [beginTrial], always: go('s', endTrial('again')) } })
    expect(played(endless)).toMatchObject({ ended: 'fault', trials: 100 })
    const planned = { ...endless, trials: stages(5, 0), end: { whenBlocksDone: false } }
    expect(played(planned)).toMatchObject({ ended: 'fault', trials: 104 })
  })

  it('stop the task if only some of them are paid for, however long the plan is', () => {
    // the animal has chosen once, and the choice is never set back: every later trial is judged by it at once
    const judged = (trials: number) => machine({
      choose: {
        entry: [beginTrial], on: { 'enter:goal': go('judge', set({ choice: true })) },
        always: [when({ var: 'choice', eq: true }, go('judge'))],
      },
      judge: {
        always: [when({ factor: 'pays', eq: true }, go('choose', reward, endTrial('correct'))), ...go('choose', endTrial('error'))],
      },
    }, { variables: { choice: { initial: false } },
      trials: { seed: 3, blocks: [{ id: 'one', trials }], factors: { pays: { balancedShuffle: [true, false] } } } })
    for (const trials of [10, 40, 1000]) expect(played(judged(trials))).toMatchObject({ ended: 'fault' })
    expect(played(judged(1000)).rewards).toBeLessThan(100)
  })

  it('may be many after a trial that the task has judged with several rewards in a row', () => {
    const task = machine({
      next: { entry: [beginTrial], always: [when(isLeft, go('next', endTrial('skipped'))), ...go('run')] },
      run: { on: { 'enter:goal': go('judge', set({ learned: true })) } },
      judge: { always: go('bonus', reward) },
      bonus: { always: go('last', reward) },
      last: { always: go('next', reward, endTrial('hit')) },
    }, { variables: { learned: { initial: false } }, trials: stages(300, 0) })
    expect(played(task)).toMatchObject({ ended: 'whenBlocksDone', trials: 300, rewards: 3, faults: [] })
    // nor is one in which the trial that the task then waits in begins with one
    const first = machine({
      next: { entry: [beginTrial], always: [when(isLeft, go('next', endTrial('skipped'))), ...go('run', reward)] },
      run: { on: { 'enter:goal': go('next', set({ learned: true }), endTrial('hit')) } },
    }, { variables: { learned: { initial: false } }, trials: stages(300, 1) })
    const s = session(first).at(0).at(1, 'enter:goal')
    expect([s.engine.ended, s.engine.state, s.engine.trial?.trial, s.only('fault')]).toEqual([null, 'run', 301, []])
  })
})

describe('resuming at a trial boundary (ADR-0002, Rig runtime)', () => {
  const spawns = { start: ['exit:left', 'enter:box'] }
  const json = <T>(value: T): T => JSON.parse(JSON.stringify(value))
  /** The records without sequence numbers and epochs, which the restarted worker counts anew. */
  const said = (log: readonly TaskRecord[]) => log.map(({ seq: _seq, epoch: _epoch, ...rest }) => rest)
  const results = ({ engine }: Session) => engine.trials.map((t) => [t.trial, t.outcome, t.values])

  it('between two trials goes on exactly as if nothing had happened', () => {
    // a pause after every trial, whose length is that trial's factor and whose end sets a variable
    const task = machine({
      run: {
        entry: [beginTrial, start('timeout', 0.4)],
        exit: [cancel('timeout')],
        on: {
          'enter:left': go('pause', set({ hits: 'one' }), endTrial('hit')),
          'timer:timeout': go('pause', endTrial('miss')),
        },
      },
      pause: {
        entry: [blank, stop, teleport('start'), start('pause', { factor: 'iti' })],
        on: { 'timer:pause': go('run', show, move, set({ last: { var: 'hits' } })) },
      },
    }, {
      variables: { hits: { initial: 'none', resetEachTrial: true }, last: { initial: 'none' } },
      trials: { seed: 4, factors: { iti: { uniform: [0.1, 0.2] } }, blocks: [{ id: 'a', trials: 20 }] },
      record: { perTrial: ['hits', 'last', 'iti'] },
    })
    const stream = randomStream(9, 900)
    const whole = session(task, { spawns })
    for (const { ms, events } of stream) whole.at(ms, ...events)
    expect(whole.engine.ended).toBe('whenBlocksDone')

    const run = session(task, { spawns })
    let resumed = 0
    stream.forEach(({ ms, events }, i) => {
      run.at(ms, ...events)
      if (run.engine.state !== 'pause' || run.engine.ended || i % 3) return
      const snapshot = json(run.engine.snapshot())
      expect(snapshot).toMatchObject({ state: 'pause', enter: false, display: 'blank', frozen: true })
      const again = session(task, { spawns, resume: snapshot })
      for (const later of stream.slice(i + 1)) again.at(later.ms, ...later.events)
      // it blanks the screen, stops the agent and says where it goes on; from there the logs are one
      expect(again.lines().slice(0, 3).map((line) => line.replace(/^\S+ /, '')))
        .toEqual(['display "blank"', 'freeze true', '-> pause (resumed)'])
      expect(said(again.log.slice(3))).toEqual(said(whole.log.slice(run.log.length)))
      expect(results(again)).toEqual(results(whole))
      resumed++
    })
    expect(resumed).toBeGreaterThan(20)
  })

  it('during a trial gives that one up and starts the next, with the variables of the boundary', () => {
    const s = session(alternation, { spawns })
    const stream = randomStream(3, 700)
    let i = 0
    let lost: OpenTrial | null = null, before = s.engine.variables
    // the crash comes in a trial in which the task has already changed its variables
    while (!lost || lost.trial < 5 || s.engine.variables.left === before.left) {
      s.at(stream[i].ms, ...stream[i++].events)
      if (s.engine.trial !== lost) [lost, before] = [s.engine.trial, s.engine.variables]
    }
    const snapshot = json(s.engine.snapshot())
    // as they were before the trial's reset, which comes again when a trial starts
    const { last, left } = before
    expect(snapshot).toMatchObject({ state: 'iti', enter: true, trial: lost.trial, variables: { last, left } })
    expect(snapshot.trials).toEqual(s.engine.trials)

    const again = session(alternation, { spawns, resume: snapshot })
    again.at(stream[i].ms)
    const plan = s.task.trials!.trials, next = plan[lost.trial]
    expect(again.log.find((r) => r.type === 'trial')).toMatchObject({
      edge: 'start', trial: lost.trial + 1, block: next.block, params: next.params, factors: next.factors,
      variables: before,
    })
    // the rest of the plan runs; only the lost trial is missing
    for (const { ms, events } of randomStream(8, 900)) again.at(stream[i].ms + ms, ...events)
    expect(again.engine.ended).toBe('whenBlocksDone')
    expect(again.engine.trials.map((t) => t.trial))
      .toEqual(plan.map((t) => t.trial).filter((n) => n !== lost.trial))
  })

  it('ends the session when there is no trial left to start', () => {
    const task = (end?: Task['end']) => machine({
      run: { entry: [beginTrial], on: { 'enter:g': go('run', endTrial('x')) } },
    }, { trials: { blocks: [{ id: 'a', trials: 2 }] }, end })
    const over = (reason: string) =>
      ['0/0 -> run (resumed)', '0/0 trial start ignored: the session is ending', `0/0 end: ${reason}`]
    // the lost trial was the last one of the plan
    const last = session(task()).at(0).at(1, 'enter:g')
    expect(last.engine.ended).toBeNull()
    expect(session(task(), { resume: last.engine.snapshot() }).at(2).lines()).toEqual(over('whenBlocksDone'))
    // or the session had ended already
    const ended = session(task({ maxTrials: 1 })).at(0).at(1, 'enter:g')
    expect(ended.engine.ended).toBe('maxTrials')
    const resume = { ...ended.engine.snapshot(), enter: true }
    expect(session(task({ maxTrials: 1 }), { resume }).at(2).lines()).toEqual(over('maxTrials'))
  })

  it('counts maxDuration from the first sample of the session', () => {
    const task = machine({ s: {} }, { end: { maxDuration: 10 } })
    const s = session(task).at(1000).at(4000)
    const again = session(task, { resume: s.engine.snapshot() }).at(10_999)
    expect(again.engine.ended).toBeNull()
    expect(again.at(11_000).engine.ended).toBe('maxDuration')
  })

  it('before the first sample is a start', () => {
    const s = session(alternation, { spawns })
    const again = session(alternation, { spawns, resume: json(s.engine.snapshot()) })
    s.at(1000)
    again.at(1000)
    expect(again.lines()[0]).toBe('0/0 -> iti (resumed)')
    expect(said(again.log.slice(1))).toEqual(said(s.log.slice(1)))
  })
})

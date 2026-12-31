import { describe, expect, it } from 'vitest'
import { compileTask } from '../../../../src/compiler/task.ts'
import type { CompiledTask } from '../../../../src/compiler/ir.ts'
import type { Grounds } from '../../../../src/designer/task/grounds.ts'
import type { Rehearsal } from '../../../../src/designer/task/rehearse.ts'
import type { TaskRecord } from '../../../../src/task/engine.ts'
import type { ExperimentFile, State } from '../../../../src/experiment/types.ts'
import { alternation, doorway, radial, timed } from './tasks.ts'
import { compiledTask, plainGrounds, realGrounds, rehearse } from './running.ts'

/** 100 cm from the start to every zone, 50 cm from one zone to another. */
const grounds = (file: ExperimentFile): Record<string, Grounds> => plainGrounds(file)
const run = (file: ExperimentFile, speed = 20) => rehearse(compiledTask(file), { grounds: grounds(file), speed })

describe('a rehearsal', () => {
  it('takes the time of the runs and of the intervals', () => {
    const file = alternation()
    const { seconds, trials, ended, worlds, rewards } = run(file)
    expect(ended).toBe('whenBlocksDone')
    expect(trials).toHaveLength(110)
    // 100 cm at 20 cm/s, then 2 s of black; the session ends with the last trial
    expect(seconds).toBeCloseTo(110 * 5 + 109 * 2, 3)
    expect(trials[1]).toMatchObject({ trial: 2, block: 'shaping', world: 'maze', from: 7, to: 12 })
    expect(worlds).toEqual([{ world: 'maze', from: 0, trial: 1, black: false }])
    // Everything is rewarded in the shaping block, about half of the choices after it
    expect(rewards).toBeGreaterThan(30)
    expect(rewards).toBeLessThan(90)
    expect(trials.slice(0, 10).every(trial => trial.outcome === 'correct')).toBe(true)
  })
  it('waits for what is drawn for each trial, and knows a timeout', () => {
    const slow = run(timed(), 1)
    expect(slow.trials.every(trial => trial.outcome === 'timeout')).toBe(true)
    const fast = run(timed())
    // Between 2 and 4 s before each run
    expect(fast.trials[0]!.to).toBeGreaterThan(7)
    expect(fast.trials[0]!.to).toBeLessThan(9)
  })
  it('runs from place to place inside a trial', () => {
    const { trials, rewards, ended } = run(radial())
    expect(trials).toHaveLength(20)
    expect(rewards).toBe(160)
    expect(ended).toBe('maxTrials')
  })
  it('says where a task gets stuck, and why', () => {
    const stuck = (change: (file: ExperimentFile) => void, where = grounds) => {
      const file = alternation()
      change(file)
      const { ended, state, stuck: why } = rehearse(compiledTask(file), { grounds: where(file), speed: 20 })
      return [ended, state, why]
    }
    const states = (file: ExperimentFile) => file.task!.stateMachine.states
    expect(stuck((file) => { states(file).judge = {} })).toEqual(['stuck', 'judge', { why: 'nothing' }])
    expect(stuck((file) => { states(file).judge!.always = [{ if: { var: 'choice', eq: 'none' }, goto: 'betweenTrials' }] }))
      .toEqual(['stuck', 'judge', { why: 'undecided' }])
    expect(stuck((file) => { states(file).betweenTrials!.on!['timer:interval']![0]!.do = [{ display: 'on' }] }))
      .toEqual(['stuck', 'choose', { why: 'frozen' }])
    const closed = (file: ExperimentFile) => ({ maze: { ...grounds(file).maze!, leads: () => false } })
    expect(stuck(() => {}, closed)).toEqual(['stuck', 'choose', { why: 'no way', zones: ['goalLeft', 'goalRight'] }])
    expect(stuck((file) => {
      for (const list of Object.values(states(file).choose!.on!)) list[0]!.if = { param: 'rule', eq: 'never' }
    })).toEqual(['stuck', 'choose', { why: 'circle' }])
  })
  it('stays in a zone where the task makes the animal wait, and runs through where it does not', () => {
    const waiting = (seconds: number, leaves: State['on'], exit: State['exit'] = undefined): ExperimentFile => {
      const file = alternation()
      return {
        ...file,
        task: {
          stateMachine: {
            initial: 'search',
            states: {
              search: { entry: [{ trial: 'start' }], on: { 'enter:goalLeft': [{ goto: 'stay' }] } },
              stay: {
                entry: [{ timer: { start: 'patience', duration: seconds } }],
                on: { ...leaves, 'timer:patience': [{ do: [{ reward: { durationMs: 70 } }, { trial: { end: 'found' } }], goto: 'search' }] },
                ...exit ? { exit } : {},
              },
            },
          },
          end: { maxTrials: 3, maxDuration: 200 },
        },
      }
    }
    const stop = { timer: { cancel: 'patience' } }
    const patient = run(waiting(5, { 'exit:goalLeft': [{ do: [stop], goto: 'search' }] }))
    expect(patient.trials.map(trial => trial.outcome)).toEqual(['found', 'found', 'found'])
    // Out of the zone and in again: 1 cm and 50 cm, then five seconds in it
    expect(patient.trials[1]!.to - patient.trials[1]!.from).toBeCloseTo(50 / 20 + 5, 2)
    expect(run(waiting(5, { 'exit:goalLeft': [{ goto: 'search' }] }, [stop])).rewards).toBe(3)
    // Leaving stops nothing here, so the animal goes on to the other zone, and the time runs out on its way
    const free = run(waiting(5, { 'enter:goalRight': [{ do: [{ trial: { end: 'left' } }], goto: 'search' }] }))
    expect(free.trials.every(trial => trial.outcome === 'left')).toBe(true)
  })
  it('crosses every zone on its way, and turns round when the task waits for something else', () => {
    const file = alternation()
    const { zones } = file.worlds.maze!
    zones!.stem = { position: [0, 5, 50], size: [10, 10, 10] }
    file.task!.stateMachine = {
      initial: 'out',
      states: {
        out: { entry: [{ trial: 'start' }], on: { 'enter:stem': [{ goto: 'on' }] } },
        on: { on: { 'enter:goalLeft': [{ do: [{ trial: { end: 'there' } }], goto: 'back' }] } },
        back: { on: { 'enter:stem': [{ goto: 'home' }] } },
        home: { on: { 'exit:stem': [{ do: [{ teleport: 'start' }], goto: 'out' }] } },
      },
    }
    file.task!.trials = { blocks: [{ id: 'main', trials: 3 }] }
    const records: TaskRecord[] = []
    const { trials, seconds } = rehearse(compiledTask(file), {
      grounds: realGrounds(file), speed: 20, onRecord: record => records.push(record),
    })
    expect(trials).toHaveLength(3)
    const crossed = records.flatMap(record => record.type === 'event' && record.cause === 'move' ? [record.event] : [])
    expect(crossed.slice(0, 6)).toEqual([
      'enter:stem', 'exit:stem', 'enter:goalLeft', 'exit:goalLeft', 'enter:stem', 'exit:stem',
    ])
    expect(seconds).toBeGreaterThan(2 * (120 + 70) / 20)
  })
  it('runs on where the world changes around the animal', () => {
    const file = doorway(), records: TaskRecord[] = []
    const { trials, worlds, seconds, ended } = rehearse(compiledTask(file), { grounds: realGrounds(file), speed: 20, onRecord: record => records.push(record) })
    expect([ended, trials.map(trial => trial.outcome)]).toEqual(['maxTrials', Array(5).fill('through')])
    expect(worlds.slice(0, 5).map(one => one.world)).toEqual(['shut', 'open', 'shut', 'open', 'shut'])
    // From z = 40 to the border of the reward zone at -40, without a stop at the door, and into the zone
    for (const { from, to } of trials) expect((to - from) * 20).toBeGreaterThan(79)
    expect(seconds * 20).toBeLessThan(5 * 85)
    // On the spawn point it is put only after the reward
    const spawns = records.flatMap(record => record.type === 'world' && record.edge === 'switch' ? [record.spawn] : [])
    expect(spawns).toEqual(Array(5).fill([undefined, undefined, 'start']).flat())
  })
  it('goes to the spawn point where the animal has no room, as a session does', () => {
    const file = doorway()
    // The door shuts while the animal is in it, half a centimetre before its middle
    file.worlds.open!.zones!.through!.position = [0, 5, -4.5]
    file.task!.end = { maxDuration: 60 }
    const { worlds, trials, ended } = rehearse(compiledTask(file), { grounds: realGrounds(file), speed: 20 })
    expect([ended, trials]).toEqual(['maxDuration', []])
    expect(worlds.slice(0, 5).map(one => one.world)).toEqual(['shut', 'open', 'shut', 'open', 'shut'])
    // Every time all the way from the start, at z = 40
    expect((worlds[3]!.from - worlds[1]!.from) * 20).toBeCloseTo(39.5, 0)
  })
  it('does not turn round because the world has changed', () => {
    const file = alternation(), { maze } = file.worlds
    file.version = '1.1'
    file.worlds = { day: maze!, night: structuredClone(maze!) }
    file.initialWorld = 'day'
    file.task!.trials = { blocks: [{ id: 'main', trials: 12, params: { rule: 'either' } }] }
    const times = () => rehearse(compiledTask(file), { grounds: realGrounds(file), speed: 20 }).trials.map(({ from, to }) => to - from)
    const before = times()
    // On its way through an arm, whose end it reaches at once
    const { choose } = file.task!.stateMachine.states
    choose!.entry = [...choose!.entry ?? [], { timer: { start: 'dusk', duration: 0.9 * Math.min(...before) } }]
    choose!.on!['timer:dusk'] = [{ if: { param: 'here', eq: 'day' }, do: [{ switchWorld: { world: 'night', keep: 'pose' } }] },
      { do: [{ switchWorld: { world: 'day', keep: 'pose' } }] }]
    for (const [id, world] of Object.entries(file.worlds)) world.taskParams = { here: id }
    const after = times()
    expect(after).toHaveLength(12)
    after.forEach((time, i) => expect(time).toBeCloseTo(before[i]!, 1))
  })
  it('ends with the time of the session', () => {
    const file = alternation()
    file.task!.end = { maxDuration: 60 }
    expect(run(file)).toMatchObject({ ended: 'maxDuration', seconds: 60 })
  })
  it('is the same every time', () => {
    const file = alternation()
    expect(run(file)).toEqual(run(file))
  })
  it('tells a fault as the engine tells it', () => {
    const file = alternation()
    file.task!.stateMachine.states.choose!.entry = [{ timer: { start: 'x', duration: { factor: 'nothing' } } }]
    const task: CompiledTask = compileTask(file.task!, { worlds: file.worlds, initialWorld: 'maze' }).task
    expect(rehearse(task, { grounds: grounds(file), speed: 20 }))
      .toMatchObject({ ended: 'fault', fault: expect.stringContaining('nothing') })
  })
})

describe('a rehearsal with an animal that knows the task', () => {
  const knowing = (file: ExperimentFile, where = grounds(file)) => {
    const entered: string[] = []
    const rehearsal = rehearse(compiledTask(file), {
      grounds: where, speed: 20, knows: true,
      onRecord(record) {
        if (record.type === 'event' && record.cause === 'move' && record.event.startsWith('enter:')) entered.push(record.event)
      },
    })
    return { ...rehearsal, entered }
  }
  /** How many trials ended how. */
  const outcomes = ({ trials }: Pick<Rehearsal, 'trials'>) => {
    const times: Record<string, number> = {}
    for (const { outcome } of trials) times[outcome!] = (times[outcome!] ?? 0) + 1
    return times
  }
  const reward = { reward: { durationMs: 70 } }, end = (outcome: string) => ({ trial: { end: outcome } })
  /** Twenty trials, in ten of which there is something to go for. */
  const goOrNot = (states: Record<string, State>): ExperimentFile => ({
    ...alternation(),
    task: {
      trials: { seed: 1, factors: { isGo: { balancedShuffle: [true, false] } }, blocks: [{ id: 'main', trials: 20 }] },
      stateMachine: { initial: 'run', states: { ...states, back: { entry: [{ teleport: 'start' }], always: [{ goto: 'run' }] } } },
    },
  })
  const isGo = { factor: 'isGo', eq: true }

  it('goes where the reward is', () => {
    const { ended, rewards, ...rest } = knowing(alternation())
    expect([ended, rewards, outcomes(rest)]).toEqual(['whenBlocksDone', 110, { correct: 110 }])
    // Eight arms, with a reward in each for the first visit: it goes into none of them twice
    const arms = knowing(radial())
    expect([arms.trials.length, arms.rewards, arms.entered.length]).toEqual([20, 160, 160])
  })
  it('goes anywhere in a trial without one, but not to an end that is called wrong', () => {
    const file = alternation(), { states } = file.task!.stateMachine
    states.judge = { always: [
      { if: { var: 'choice', eq: 'left' }, do: [end('probe')], goto: 'betweenTrials' }, { do: [end('wrongSide')], goto: 'betweenTrials' },
    ] }
    expect(outcomes(knowing(file))).toEqual({ probe: 110 })
    expect(Object.keys(outcomes(run(file)))).toHaveLength(2)
  })
  // For a moment, or for as long as it takes if there is a reward for it
  it.each([[8, []], [60, [reward]]])('stands still for %i s where that is right', (duration, forIt) => {
    const file = goOrNot({ run: {
      entry: [{ trial: 'start' }, { timer: { start: 'hold', duration } }],
      on: {
        'enter:goalLeft': [{ if: isGo, do: [reward, end('hit')], goto: 'back' }, { do: [end('falseAlarm')], goto: 'back' }],
        'timer:hold': [{ if: isGo, do: [end('miss')], goto: 'back' }, { do: [...forIt, end('rejected')], goto: 'back' }],
      },
    } })
    expect(outcomes(knowing(file))).toEqual({ hit: 10, rejected: 10 })
    expect(outcomes(run(file))).toEqual({ hit: 10, falseAlarm: 10 })
  })
  it('stays in a place for its reward, and runs on through it where a stay is wrong', () => {
    const stop = { timer: { start: 'stop', duration: 1 } }, atEnd = [
      { if: isGo, do: [end('missed')], goto: 'back' }, { do: [end('rejected')], goto: 'back' },
    ]
    const file = goOrNot({
      run: { entry: [{ trial: 'start' }], on: { 'enter:stem': [{ goto: 'inside' }], 'enter:goalLeft': atEnd } },
      inside: { entry: [stop], on: {
        'timer:stop': [{ if: isGo, do: [reward, end('hit')], goto: 'back' }, { do: [end('falseAlarm')], goto: 'back' }],
        'exit:stem': [{ do: [{ timer: { cancel: 'stop' } }], goto: 'past' }],
      } },
      past: { on: { 'enter:stem': [{ goto: 'inside' }], 'enter:goalLeft': atEnd } },
    })
    file.worlds.maze!.zones!.stem = { position: [0, 5, 50], size: [10, 10, 10] }
    expect(outcomes(knowing(file, realGrounds(file)))).toEqual({ hit: 10, rejected: 10 })
  })
  it('goes on where the reward is farther off than it looks ahead, and does not wait until the time is up', () => {
    const file = goOrNot(Object.fromEntries([0, 1, 2, 3, 4, 5].map((leg): [string, State] => [leg ? `leg${leg}` : 'run', {
      ...leg ? {} : { entry: [{ trial: 'start' }, { timer: { start: 'limit', duration: 60 } }] },
      on: {
        [leg % 2 ? 'enter:goalRight' : 'enter:goalLeft']:
          [leg < 5 ? { goto: `leg${leg + 1}` } : { do: [reward, end('done')], goto: 'back' }],
        'timer:limit': [{ do: [end('timeUp')], goto: 'back' }],
      },
    }])))
    expect(outcomes(knowing(file))).toEqual({ done: 20 })
  })
  it('comes back to the place it is in, if the next reward is there', () => {
    const file = goOrNot({})
    file.task!.trials!.factors = { spot: { balancedShuffle: ['goalLeft', 'goalRight'] } }
    file.task!.stateMachine = { initial: 'search', states: { search: {
      entry: [{ trial: 'start' }],
      on: Object.fromEntries(['goalLeft', 'goalRight'].map(spot =>
        [`enter:${spot}`, [{ if: { factor: 'spot', eq: spot }, do: [reward, end('found')], goto: 'search' }]])),
    } } }
    const { entered, ...rest } = knowing(file)
    expect(outcomes(rest)).toEqual({ found: 20 })
    // Into no place without a reward
    expect(entered).toHaveLength(20)
  })
})

// What an experiment offers the operator of a session, tried in a walk (src/designer/walk/session.ts perform()):
// its settings and its buttons do there what they do in a session, the list says so in the operator's words, a
// trial that is taken back keeps what the operator has chosen, and the recording has it all.
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompileResult } from '../../../../src/compiler/ir.ts'
import { offersOf } from '../../../../src/designer/walk/reading.ts'
import type { WalkSession } from '../../../../src/designer/walk/session.ts'
import type { Task, World } from '../../../../src/experiment/types.ts'
import { box, compiled, go, hall, maze, RAPIER, replay, said, walk } from './fixture.ts'

beforeAll(() => RAPIER.init())

/** A reward of `rewardMs` in the goal, half a second at the start again, and a hall beside this one. */
const TASK: Task = {
  variables: {
    rewardMs: { initial: 70, setting: { label: 'Reward', unit: 'ms', min: 40, max: 300 } },
    tries: { initial: 1, setting: { label: 'Tries', min: 1, max: 9 } }, probesLeft: { initial: 0 },
  },
  buttons: {
    probes: { label: 'Five trials without water', do: [{ set: { probesLeft: 5 } }, { set: { rewardMs: 40 } }] },
    aside: { label: 'Into the other hall', do: [{ switchWorld: 'other' }] },
    over: { label: 'To the end', do: [{ set: { probesLeft: 9 } }] },
    anew: { label: 'Begin a trial', do: [{ timer: { start: 'limit', duration: 2 } }, { trial: 'start' }] },
  },
  stateMachine: {
    initial: 'run',
    states: {
      run: {
        entry: [{ trial: 'start' }],
        on: {
          'enter:goal': [{ do: [{ reward: { durationMs: { var: 'rewardMs' } } }, { trial: { end: 'correct' } }], goto: 'pause' }],
          'timer:limit': [{ do: [{ trial: { end: 'late' } }] }],
        },
        always: [{ if: { any: [{ var: 'tries', eq: 9 }, { var: 'probesLeft', eq: 9 }] }, goto: 'done' }],
      },
      pause: {
        entry: [{ teleport: 'start' }, { timer: { start: 'black', duration: 0.5 } }], on: { 'timer:black': [{ goto: 'run' }] },
      },
      done: {},
    },
  },
}
const world = (more: Partial<World> = {}): World => hall({ zones: { goal: box([0, 5, -20], [20, 10, 6]) }, ...more }).worlds.hall!
const experiment = (): CompileResult => compiled({
  ...hall({}, TASK), version: '1.1',
  worlds: { hall: world(), other: world({ spawns: { start: { position: [5, 0, 8], heading: 90 } } }) },
})
const rewards = (session: WalkSession) => session.rewards.map(({ amount }) => amount)

describe('what an experiment offers', () => {
  it('are its settings and its buttons, in the order of the file; or nothing', () => {
    expect(offersOf(experiment().ir!.task)).toEqual({
      settings: [
        { id: 'rewardMs', label: 'Reward', unit: 'ms', min: 40, max: 300 }, { id: 'tries', label: 'Tries', unit: '', min: 1, max: 9 },
      ],
      buttons: [
        { id: 'probes', label: 'Five trials without water' }, { id: 'aside', label: 'Into the other hall' },
        { id: 'over', label: 'To the end' }, { id: 'anew', label: 'Begin a trial' },
      ],
    })
    const buttons = { ...TASK, variables: { probesLeft: { initial: 0 } }, buttons: { zero: { label: 'None', do: [{ set: { probesLeft: 0 } }] } } }
    const only = { ...buttons, stateMachine: { initial: 'run', states: { run: {} } } }
    expect(offersOf(compiled({ ...hall({}, only), version: '1.1' }).ir!.task)).toMatchObject({ settings: [], buttons: [{ id: 'zero' }] })
    expect([offersOf(maze('tMaze').ir!.task), offersOf(null)]).toEqual([null, null])
  })
})

describe('stepping in as an operator', () => {
  it('sets a setting for the rewards to come, and the list says it in the words of the operator', async () => {
    const session = walk(experiment())
    go(session, 0.5, 20)
    expect(await session.perform({ set: { rewardMs: 55 } })).toBeNull()
    expect(session.engine!.variables).toMatchObject({ rewardMs: 55 })
    go(session, 1, 20)
    expect(rewards(session)).toEqual([{ durationMs: 55 }])
    expect(said(session).slice(1, 4)).toEqual(['Trial 1 starts', 'Set Reward to 55 ms', 'Enters goal > pause'])
  })

  it('names the state that a setting or a button has led to, and a setting without a unit without one', async () => {
    const lastLine = async (action: Parameters<WalkSession['perform']>[0]) => {
      const session = walk(experiment())
      go(session, 0.2, 20)
      await session.perform(action)
      return said(session).at(-1)
    }
    expect([await lastLine({ set: { tries: 9 } }), await lastLine({ press: 'over' })])
      .toEqual(['Set Tries to 9 > done', 'Pressed To the end > done'])
  })

  it('tells what the task itself does to a setting by its name in the file, as all that it notes', async () => {
    const states: Task['stateMachine']['states'] = { run: { entry: [{ set: { rewardMs: 60 } }] } }
    const both = { label: 'Both', do: [{ set: { rewardMs: 50, tries: 2 } }] }
    const session = walk(compiled({
      ...hall({}, { variables: TASK.variables, buttons: { both }, stateMachine: { initial: 'run', states } }), version: '1.1',
    }))
    session.step([0, 0, 0])
    await session.perform({ press: 'both' })
    expect(said(session, true)).toEqual([
      'Starts in run', 'Notes rewardMs = 60', 'Pressed Both', 'Notes rewardMs = 50, tries = 2',
    ])
    expect(said(session)).toEqual(['Starts in run', 'Pressed Both'])
  })

  it('presses a button, whose steps are in the full list', async () => {
    const session = walk(experiment())
    go(session, 0.5, 20)
    expect(await session.perform({ press: 'probes' })).toBeNull()
    expect(session.engine!.variables).toMatchObject({ probesLeft: 5, rewardMs: 40 })
    expect(said(session, true).slice(-3)).toEqual(['Pressed Five trials without water', 'Notes probesLeft = 5', 'Set Reward to 40 ms'])
    expect(said(session)).not.toContain('Notes probesLeft = 5')
  })

  it('says why not, and then nothing has happened', async () => {
    const session = walk(experiment())
    go(session, 0.5, 20)
    const { events: { length } } = session
    expect(await session.perform({ set: { rewardMs: 500 } })).toBe('The setting "Reward" can only be 40 to 300 ms, not 500.')
    expect(await session.perform({ press: 'prob' })).toBe('The experiment has no button "prob".')
    expect([session.engine!.variables.rewardMs, session.events.length]).toEqual([70, length])
    expect(await walk(compiled(hall())).perform({ press: 'probes' })).toBe('This experiment has no task.')
  })

  it('changes the world around an animal that runs on, by a button that keeps its place', async () => {
    const buttons = { night: { label: 'Night', do: [{ switchWorld: { world: 'other', keep: 'pose' as const } }] } }
    const session = walk(compiled({ ...hall({}, { ...TASK, buttons }), version: '1.1', worlds: { hall: world(), other: world() } }))
    go(session, 0.5, 20)
    const { steps, place: { x, z } } = session
    expect(await session.perform({ press: 'night' })).toBeNull()
    expect(session).toMatchObject({ world: 'other', steps, place: { x, z } })
    expect(said(session).slice(-2)).toEqual(['Pressed Night', 'To world other'])
    expect(session.events.find(({ before }) => before === 'To world')).toMatchObject({ detail: 'in the same place' })
    // Nor is it put anywhere at the next sample
    go(session, 0.05, 20)
    expect(session.steps).toBe(steps + 1)
  })

  it('goes on in the world where a button has taken the animal, with a way of its own', async () => {
    const session = walk(experiment())
    go(session, 0.5, 20)
    const { trail } = session
    await session.perform({ press: 'aside' })
    expect(session).toMatchObject({ world: 'other', switches: 1, speed: 0, place: { x: 5, z: 8 } })
    expect([session.trails, session.trail]).toEqual([[{ world: 'hall', points: trail }], [5, 8]])
    // The picture hears of it with the next sample
    expect(session.step([1, 0, 0]).changes).toMatchObject([{ epoch: 1, world: 'other' }])
    expect(session.trail).toHaveLength(4)
  })
})

describe('a trial that is taken back', () => {
  it('keeps the settings that the operator has chosen in it, but no other variable, nor what a button did', async () => {
    const session = walk(experiment())
    go(session, 0.3, 20)
    await session.perform({ press: 'probes' })
    await session.perform({ set: { probesLeft: 2 } })
    await session.perform({ set: { tries: 3 } })
    session.again()
    session.step([0, 0, 0])
    expect(session.engine!.variables).toEqual({ rewardMs: 70, tries: 3, probesLeft: 0 })
  })

  it('does so too when it is over, and never takes a value from an earlier trial', async () => {
    const session = walk(experiment())
    go(session, 0.3, 20)
    await session.perform({ set: { rewardMs: 55 } })
    go(session, 1, 20) // the trial is over
    await session.perform({ set: { tries: 3 } })
    session.again()
    session.step([0, 0, 0])
    expect(session.engine!).toMatchObject({ trial: { trial: 1 }, variables: { rewardMs: 55, tries: 3, probesLeft: 0 } })
    go(session, 1.6, 20) // trial 1 again, and into trial 2
    await session.perform({ press: 'probes' })
    session.again()
    session.step([0, 0, 0])
    expect(session.engine!).toMatchObject({ trial: { trial: 2 }, variables: { rewardMs: 55, tries: 3, probesLeft: 0 } })
  })

  it('goes back to where a button has begun it, with the time that it had then', async () => {
    const session = walk(experiment())
    go(session, 0.5, 20)
    await session.perform({ press: 'anew' })
    const { x, z } = session.place, { trial } = session.engine!.trial!
    go(session, 0.6, 10, 90)
    session.again()
    session.step([0, 0, 0])
    expect(session).toMatchObject({ place: { x, z }, engine: { trial: { trial } } })
    // 2 s for the trial from now on, less the sample that has begun it
    expect(session.engine!.timers).toMatchObject([{ timer: 'limit', due_us: (session.seconds + 1.95) * 1e6 }])
  })
})

describe('a recording', () => {
  it('has what the operator did, and does it again at the same samples', async () => {
    const result = experiment(), session = walk(result)
    go(session, 0.4, 20)
    await session.perform({ set: { rewardMs: 500 } })
    await session.perform({ set: { rewardMs: 90 } })
    go(session, 0.8, 20)
    await session.perform({ press: 'aside' })
    await session.perform({ press: 'anew' })
    session.again()
    await session.perform({ press: 'probes' })
    go(session, 3, 20, 40)
    const recording = JSON.parse(JSON.stringify(session.recording()))
    expect(recording.interventions.map((i: { do: string }) => i.do)).toEqual(['perform', 'perform', 'perform', 'perform', 'again', 'perform'])
    const same = replay(result, recording)
    expect(same.events).toEqual(session.events)
    expect([same.place, same.trials, same.rewards, same.trail, same.trails, same.epoch, same.engine!.variables])
      .toEqual([session.place, session.trials, session.rewards, session.trail, session.trails, session.epoch, session.engine!.variables])
    expect(rewards(session)[0]).toEqual({ durationMs: 90 })
    // And what comes of that is a recording as good as the first
    expect(same.recording()).toEqual(session.recording())
  })
})

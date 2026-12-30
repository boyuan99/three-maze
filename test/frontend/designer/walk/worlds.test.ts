// A walk through an experiment with several worlds (format 1.1, ADR-0005, amendment of 2026-12-24): the
// animal goes from one to the other when the task says so, what is seen of it, the walker in both, a
// trial taken back over the change, and the recording.
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompileResult } from '../../../../src/compiler/ir.ts'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'
import { startOf } from '../../../../src/designer/walk/session.ts'
import { createStage } from '../../../../src/designer/walk/stage.ts'
import { createTrialRun } from '../../../../src/designer/walk/trialRun.ts'
import { createWalk } from '../../../../src/designer/walk/walk.ts'
import type { Walk } from '../../../../src/designer/walk/walk.ts'
import { createWalker, DEFAULT_WALKER } from '../../../../src/designer/walk/walker.ts'
import type { Action, ExperimentFile, World, WorldTransition } from '../../../../src/experiment/types.ts'
import type { Sample } from '../../../../src/protocol/linkTypes.ts'
import { chunks, eventsOf, initOf, posesOf, startSession } from '../../motion/experimentHarness.ts'
import { doorway } from '../task/tasks.ts'
import { box, compiled, DEFAULT_RIG, go, hall, page, PERIOD_S, RAPIER, replay, said, walk, waysOf } from './fixture.ts'

beforeAll(() => RAPIER.init())

interface Halls {
  transition?: WorldTransition
  /** Trials after which the session ends. */
  trials?: number
  /** A goal that is reached before the passage is over counts too. */
  hasty?: boolean
}

/** Two halls, the goal ahead in one and behind in the other; a reward there leads to the other hall. */
function halls({ transition, trials = 8, hasty = false }: Halls = {}): CompileResult {
  const world = (z: number, ms: number, more: Partial<World> = {}): World =>
    ({ ...hall({ zones: { goal: box([0, 5, z], [20, 10, 6]) }, ...more }).worlds.hall!, taskParams: { ms } })
  const change = (to: string, back: string) => {
    const actions: Action[] = [{ set: { next: back } }, { switchWorld: transition ? { world: to, transition } : to }]
    return { do: actions, goto: 'wait' }
  }
  const found: Action[] = [
    { reward: { durationMs: { param: 'ms' } } }, { set: { trials: { add: 1 } } }, { trial: { end: 'found' } },
  ]
  return compiled({
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'ahead',
    worlds: {
      ahead: world(-20, 40), behind: world(20, 90, { spawns: { start: { position: [5, 0, 0], heading: 180 } } }),
    },
    task: {
      variables: { next: { enum: ['ahead', 'behind'], initial: 'behind' }, trials: { initial: 0 } },
      stateMachine: {
        initial: 'run',
        states: {
          run: { entry: [{ trial: 'start' }], on: { 'enter:goal': [{ do: found, goto: 'change' }] } },
          change: { always: [{ if: { var: 'next', eq: 'behind' }, ...change('behind', 'ahead') }, change('ahead', 'behind')] },
          wait: { on: { 'world:switched': [{ goto: 'run' }], ...hasty && { 'enter:goal': [{ goto: 'change' }] } } },
        },
      },
      end: { maxTrials: trials },
    },
  })
}
const FADE: WorldTransition = { type: 'fade', duration: 1, color: '#204060' }

describe('a walk through two worlds', () => {
  it('goes on in the other world from the next sample on, on its spawn', () => {
    const session = walk(halls())
    go(session, 0.8, 20)
    expect([session.world, session.place.z]).toEqual(['ahead', expect.closeTo(-16, 1)])
    const { pose, changes } = session.step([1.5, 0, 0])
    // The sample's own pose is the last one in the old world
    expect([pose.epoch, pose.z]).toEqual([0, expect.closeTo(-17.5, 1)])
    expect(changes).toMatchObject([{ world: 'behind', transition: { type: 'cut' }, epoch: 1 }])
    expect(session.place).toEqual({ world: 'behind', x: 5, z: 0, feetY: expect.closeTo(0, 5), yaw: Math.PI })
    expect(said(session)).toEqual([
      'Starts in run', 'Trial 1 starts', 'Enters goal > wait', 'Reward 40 ms', 'Trial 1 found', 'To world behind',
      'World behind is there > run', 'Trial 2 starts',
    ])
    expect(session).toMatchObject({ switches: 1, zones: [], trail: [5, 0], trials: [{ world: 'ahead' }] })
    // Ahead is +Z there; its goal gives that world's reward and leads back
    expect(session.step([1, 0, 0])).toMatchObject({ pose: { epoch: 1, z: expect.closeTo(1, 5) }, changes: [] })
    go(session, 0.85, 20)
    expect([session.world, session.switches]).toEqual(['ahead', 2])
    expect(session.rewards.map(r => r.amount)).toEqual([{ durationMs: 40 }, { durationMs: 90 }])
  })

  it('does not count for a change what leads into the same world again', () => {
    const again = hall({ zones: { goal: box([0, 5, -20], [20, 10, 6]) } }, {
      stateMachine: { initial: 'run', states: { run: { on: { 'enter:goal': [{ do: [{ switchWorld: 'hall' }] }] } } } },
    })
    const session = walk(compiled({ ...again, version: '1.1' }))
    go(session, 0.9, 20)
    // Back at the start, and one step on
    expect([session.epoch, session.place.z, session.switches]).toEqual([1, expect.closeTo(-1, 5), 0])
  })

  it('holds the animal for as long as a fade takes', () => {
    const session = walk(halls({ transition: FADE }))
    go(session, 0.9, 20)
    expect([session.world, session.frozen, session.engine!.state]).toEqual(['behind', true, 'wait'])
    go(session, 0.85, 20)
    expect([session.place.x, session.place.z]).toEqual([5, 0])
    go(session, 0.3, 20)
    expect([session.frozen, session.engine!.state, said(session).at(-1)]).toEqual([false, 'run', 'Trial 2 starts'])
    expect(session.place.z).toBeGreaterThan(1)
  })

  it('lets the animal run on if the passage says so, and a later change takes the place of the first', () => {
    const session = walk(halls({ transition: { ...FADE, duration: 2, motion: 'continue' }, hasty: true }))
    go(session, 1.5, 20)
    expect([session.world, session.frozen, session.engine!.state]).toEqual(['behind', false, 'wait'])
    expect(session.place.z).toBeGreaterThan(10)
    // The goal of the second world is reached before its fade is over
    go(session, 0.3, 20)
    expect([session.world, session.switches, session.engine!.state]).toEqual(['ahead', 2, 'wait'])
    go(session, 2, 0)
    expect(said(session).slice(-5)).toEqual([
      'To world behind', 'Enters goal > wait', 'To world ahead', 'World ahead is there > run', 'Trial 2 starts',
    ])
  })

  it('takes a trial back into the world it began in', () => {
    const session = walk(halls())
    go(session, 0.9, 20)
    expect(session.world).toBe('behind')
    session.step([0, 0, 0]) // trial 2 has begun here
    session.again()
    expect([session.world, session.engine!.world]).toEqual(['behind', 'behind'])
    go(session, 0.85, 20)
    expect([session.world, session.trials.length]).toEqual(['ahead', 2])
    // Before anything else has begun in the first world, trial 3 is the last
    session.again()
    session.step([0, 0, 0])
    expect([session.world, session.engine!.trial!.trial]).toEqual(['ahead', 3])
  })

  it('can be put into another world by the author, with a task and without one', () => {
    const session = walk(halls())
    go(session, 0.2, 20)
    session.put({ world: 'behind', x: 1, z: 2, feetY: 0, yaw: 0 })
    expect(session.place).toMatchObject({ world: 'behind', x: 1, z: 2 })
    // The picture hears of it with the next sample: the task has not said it
    expect(session.step([1, 0, 0])).toMatchObject({ pose: { z: expect.closeTo(1, 5) }, changes: [{ world: 'behind', epoch: 1 }] })
    const other = hall({ zones: { here: box([9, 5, 9], [4, 10, 4]) } }).worlds.hall!
    const plain = walk(compiled({ ...hall(), version: '1.1', worlds: { ...hall().worlds, other } }))
    plain.step([1, 0, 0])
    plain.put({ world: 'other', x: 9, z: 9, feetY: 0, yaw: 0 })
    expect([plain.world, plain.zones, plain.epoch]).toEqual(['other', ['here'], 1])
    go(plain, 0.5, 20)
    expect([plain.place.z, said(plain)]).toEqual([expect.closeTo(-1, 1), ['Leaves here']])
  })

  it('is the same walk again from its recording', () => {
    const result = halls({ transition: FADE }), session = walk(result)
    for (let i = 0; i < 5; i++) go(session, 0.7, 20, 3)
    session.again()
    go(session, 2, 20, -2)
    expect(session.switches).toBeGreaterThan(1)
    const second = replay(result, session.recording())
    expect(second.events).toEqual(session.events)
    expect([second.place, second.trials, second.epoch]).toEqual([session.place, session.trials, session.epoch])
  })
})

describe('the walker in two worlds', () => {
  const LONG: WorldTransition = { type: 'blank', duration: 9 }
  it.each([['a cut', undefined], ['a fade', FADE], ['nine seconds of black', LONG]])('knows its way in each, over %s, and the run counts both', (_, transition) => {
    const result = halls({ transition, trials: 12 })
    const options = { R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), trials: 12, walker: { ...DEFAULT_WALKER } }
    const summary = createTrialRun(options).advance()!
    expect(summary).toMatchObject({
      outcomes: [{ outcome: 'found', count: 12, tone: 'good' }], stuck: [], fault: null,
      worlds: [{ world: 'ahead', trials: 6 }, { world: 'behind', trials: 6 }],
    })
    expect(summary.switches).toBeGreaterThanOrEqual(11)
    expect(summary.rewards.durationMs).toBe(6 * 40 + 6 * 90)
  })

  it('looks for no zone that only the other world has', () => {
    const switchWorld = (world: string) => ({ do: [{ trial: { end: 'through' } }, { switchWorld: world }], goto: 'wait' })
    const world = (zone: string, z: number) => hall({ zones: { [zone]: box([0, 5, z], [20, 10, 6]) } }).worlds.hall!
    const result = compiled({
      format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'here',
      worlds: { here: world('door', -20), there: world('gate', 20) },
      task: { stateMachine: { initial: 'run', states: {
        run: { entry: [{ trial: 'start' }], on: { 'enter:door': [switchWorld('there')], 'enter:gate': [switchWorld('here')] } },
        wait: { on: { 'world:switched': [{ goto: 'run' }] } },
      } } },
    })
    const options = { R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), trials: 8, walker: { ...DEFAULT_WALKER } }
    expect(createTrialRun(options).advance()).toMatchObject({ outcomes: [{ outcome: 'through', count: 8 }], stuck: [] })
  })
})

describe('a world that changes around the animal', () => {
  it('leaves it where it is, with its speed, and says so', () => {
    const session = walk(compiled(doorway())), way: number[] = []
    for (let i = 0; i < 80; i++) {
      const { pose, changes } = session.step([0.9, 0, 0]), { x, z, yaw } = session.place
      expect([pose.x, pose.z, x, z, yaw]).toEqual([0, z, 0, z, 0])
      way.push(z)
      if (i > 0) expect([way[i - 1]! - z, session.speed]).toEqual([expect.closeTo(0.9, 6), expect.closeTo(18, 4)])
      for (const { world, kept } of changes.filter(change => change.transition)) expect([world, kept]).toEqual([session.world, true])
    }
    // The border of the zone before the door is at 15, that behind it at -5: the first sample past it is in it
    const events = session.events.filter(event => event.before === 'To world').map(({ name, detail, seconds }) => [name, detail, Math.round(seconds / PERIOD_S)])
    const opens = way.findIndex(z => z < 15), shuts = way.findIndex(z => z < -5)
    expect(events).toEqual([['open', 'in the same place', opens], ['shut', 'in the same place', shuts]])
    expect([session.switches, session.epoch, session.steps, session.world]).toEqual([2, 2, 80, 'shut'])
    // The zone of the other world is no longer round it, and nobody has put it anywhere
    expect(said(session, true)).toEqual([
      'Starts in run', 'Trial 1 starts', 'Enters near', 'To world open', 'No longer in near', 'World open is there',
      'Enters through', 'To world shut', 'No longer in through', 'World shut is there',
    ])
    // The way goes on where it was, one piece in each world
    expect(session.trails.map(({ world, points }) => [world, points.slice(-2)])).toEqual([['shut', [0, way[opens]]], ['open', [0, way[shuts]]]])
    expect(session.trail.slice(0, 2)).toEqual([0, way[shuts]])
  })

  it('puts it on the spawn point without room there, where its speed begins anew', () => {
    const file = doorway()
    file.worlds.open!.zones!.through!.position = [0, 5, -4.5] // the door shuts right around it
    const session = walk(compiled(file))
    while (session.switches < 2) session.step([0.9, 0, 0])
    expect([session.world, session.place.z]).toEqual(['shut', 40])
    expect(session.events.filter(event => event.before === 'To world').map(event => event.detail)).toEqual(['in the same place', ''])
    expect([session.steps, session.speed]).toEqual([0, 0])
    expect(said(session, true)).toContain('Taken out of through')
  })

  it('does not stop the walker, nor who sends it somewhere', () => {
    const result = compiled(doorway())
    const options = { R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), trials: 5, walker: { ...DEFAULT_WALKER, pace: 20 } }
    const summary = createTrialRun(options).advance()!
    expect(summary).toMatchObject({ outcomes: [{ outcome: 'through', count: 5 }], stuck: [], fault: null })
    // 80 cm at about 20 cm/s, the door in between
    for (const { seconds } of summary.trials) expect(seconds).toBeLessThan(5)

    // To a point behind the door, which is shut when it sets out: it goes as near as it can, and on through the open one
    const session = walk(result), walker = createWalker(session, waysOf(result), PERIOD_S, { pace: 20 })
    walker.send({ kind: 'go', to: { x: 2, z: 12 } })
    for (let i = 0; i < 60 && walker.errand; i++) session.step(walker.sample())
    expect([session.world, walker.lost]).toEqual(['open', false])
    walker.send({ kind: 'go', to: { x: 2, z: -20 } })
    for (let i = 0; i < 100 && walker.errand; i++) session.step(walker.sample())
    expect([session.world, session.place.x, session.place.z]).toEqual(['shut', expect.closeTo(2, 0), expect.closeTo(-20, 0)])
  })

  it('does not make the walker turn round where another goal is as good', () => {
    const file = structuredClone(generateExperiment('tMaze')), { maze } = file.worlds, task = file.task!
    Object.assign(file, { version: '1.1', initialWorld: 'day', worlds: { day: maze!, night: structuredClone(maze!) } })
    for (const [id, world] of Object.entries(file.worlds)) world.taskParams = { here: id }
    task.trials = { blocks: [{ id: 'main', trials: 12, params: { rule: 'either' } }] }
    const times = () => {
      const result = compiled(file)
      return createTrialRun({ R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), trials: 12, walker: { ...DEFAULT_WALKER } }).advance()!
        .trials.map(({ seconds }) => seconds)
    }
    const before = times(), { choose } = task.stateMachine.states
    // The animal is on its way through an arm by then
    choose!.entry = [...choose!.entry ?? [], { timer: { start: 'dusk', duration: 0.85 * Math.min(...before) } }]
    choose!.on!['timer:dusk'] = ['night', 'day'].map(world => ({
      if: { param: 'here', ne: world }, do: [{ switchWorld: { world, keep: 'pose' as const } }],
    }))
    // Every trial is as long as without the change
    times().forEach((seconds, i) => expect(seconds).toBeCloseTo(before[i]!, 6))
  })

  it('is what a session does with the same samples, also where the animal has no room', () => {
    const file: ExperimentFile = JSON.parse(readFileSync(new URL('../../replay/door.experiment.json', import.meta.url), 'utf8'))
    const result = compiled(file), session = walk(result), walker = createWalker(session, waysOf(result), PERIOD_S, { pace: 30, seed: 3 })
    const poses = [session.step([0, 0, 0]).pose]
    walker.send({ kind: 'task' })
    while (poses.length < 400) poses.push(session.step(walker.sample()).pose)
    const { samples } = session.recording(), given = poses.map(({ seq, t_dev_us }): Sample => {
      const [forward = 0, left = 0, turn = 0] = samples.slice(3 * seq)
      return { seq, t_dev_us, dt_us: 50_000, d: [forward, left, turn], raw: [0, 0, 0], flags: 0, gap: 0 }
    })
    // The motion worker's own link and core
    const worker = startSession(initOf(file)).give(...chunks(given, 100))
    worker.link.stop()
    const { said } = worker
    expect(posesOf(said).map(({ seq, epoch, x, feet_y, z, yaw }) => [seq, epoch, x, feet_y, z, yaw]))
      .toEqual(poses.map(({ seq, epoch, x, feetY, z, yaw }) => [seq, epoch, x, feetY, z, yaw]))
    const spawns = eventsOf(said).flatMap(event => event.kind === 'world_switch' ? [event.spawn ?? 'in place'] : [])
    expect(spawns.slice(0, 5)).toEqual(['in place', 'start', 'in place', 'in place', 'start'])
    expect(session.trials.length).toBeGreaterThan(2)
  })

  it('is the same walk again from its recording', () => {
    const result = compiled(doorway()), session = walk(result)
    go(session, 5, 21, 2)
    session.again()
    go(session, 5, 22, -1)
    expect(session.switches).toBeGreaterThan(3)
    const second = replay(result, session.recording())
    expect([second.events, second.place, second.epoch]).toEqual([session.events, session.place, session.epoch])
  })

  it.each([
    ['at once', undefined], ['by a fade', { type: 'fade', duration: 1, motion: 'continue' }],
    ['by a fade that holds the animal', { type: 'fade', duration: 1 }],
  ] satisfies Array<[string, WorldTransition | undefined]>)('is seen from the animal\'s place in every picture, %s', async (_, transition) => {
    const file = doorway()
    file.task!.stateMachine.states.run!.on = {
      'enter:near': [{ do: [{ switchWorld: { world: 'open', keep: 'pose', ...transition ? { transition } : {} } }] }],
    }
    const result = compiled(file), { options, scenesOf } = page()
    const stage = createStage({ ...options, experiment: result.ir!, rig: DEFAULT_RIG })
    for (const world of ['shut', 'open']) await stage.prepare(world)
    await stage.ready()
    const session = walk(result), way: number[] = [], before = scenesOf('render').length
    const seen: Array<{ ms: number, world: string, share: number }> = []
    for (let i = 0; i < 60; i++) {
      stage.show(session.step([0.9, 0, 0]))
      way.push(session.place.z)
      for (const part of [0, 0.5]) {
        const { pose, world, tDevUs, colorShare } = stage.frame((i + part) * 50), at = tDevUs! / 50_000
        // Between two samples it is on the way from the one to the other, over the change as anywhere else
        const [a, b] = [way[Math.floor(at)]!, way[Math.min(way.length - 1, Math.floor(at) + 1)]!]
        expect([pose!.x, pose!.z]).toEqual([0, expect.closeTo(a + (b - a) * (at % 1), 6)])
        seen.push({ ms: tDevUs! / 1000, world: world!, share: colorShare })
      }
    }
    expect(scenesOf('render').length).toBeGreaterThan(before)
    const change = way.findIndex(z => z < 15) * 50, half = transition ? 500 : 0
    for (const { ms, world, share } of seen) {
      expect([ms, world]).toEqual([ms, ms < change + half ? 'shut' : 'open'])
      expect(share).toBeCloseTo(transition ? Math.max(0, 1 - Math.abs((ms - change) / 500 - 1)) : 0, 6)
    }
  })
})

describe('what is seen of a change of world', () => {
  interface Seen { ms: number, world: string, x: number, share: number | null }

  /**
   * Walks for some samples at 20 cm/s and notes each picture: its world, where the animal seems to be, and
   * how much of it the colour hides.
   */
  async function pictures(kind: Halls, samples: number): Promise<Seen[]> {
    const result = halls(kind), { options, scenesOf } = page()
    const stage = createStage({ ...options, experiment: result.ir!, rig: DEFAULT_RIG })
    for (const world of ['ahead', 'behind']) await stage.prepare(world)
    await stage.ready()
    const session = walk(result), seen: Seen[] = [], [scenes, before] = [() => scenesOf('render'), scenesOf('render').length]
    for (let i = 0; i < samples; i++) {
      stage.show(session.step([1, 0, 0]))
      for (const part of [0, 0.5]) {
        const { pose: at, world: shown, outcome, color, colorShare, tDevUs } = stage.frame((i + part) * 50)
        // Of the worlds none but this one is drawn, from this place; and nothing under the colour alone
        const drawn = scenes().slice(before).map(scene => scene.name).filter(name => name === 'ahead' || name === 'behind')
        if (outcome === 'scene') expect([drawn.at(-1), stage.host.camera.position.x]).toEqual([shown, at!.x])
        expect(outcome).toBe(colorShare === 1 ? 'color' : 'scene')
        seen.push({ ms: tDevUs! / 1000, world: shown!, x: at!.x, share: color === null ? null : Number(colorShare.toFixed(3)) })
      }
    }
    return seen
  }
  /** The 17th sample is the first in the goal; the animal comes to x = 5 in the hall behind, x = 0 in the one ahead. */
  const CHANGE = 16 * 50
  const placed = ({ world, x }: Seen) => expect(x).toBe(world === 'behind' ? 5 : 0)

  it('is one picture after the other for a cut, never one world with the other\'s position', async () => {
    for (const picture of await pictures({}, 30)) {
      expect([picture.world, picture.share]).toEqual([picture.ms < CHANGE + 50 ? 'ahead' : 'behind', null])
      placed(picture)
    }
  })

  it('is the colour alone for a blank, until the sample at which the time is over', async () => {
    for (const [duration, end] of [[0.6, 600], [0.62, 650]] as const) {
      const seen = await pictures({ transition: { type: 'blank', duration } }, 40)
      for (const { ms, share } of seen) expect(share).toBe(ms >= CHANGE && ms < CHANGE + end ? 1 : null)
    }
  })

  it('is the old world going under and the new one coming out for a fade', async () => {
    const seen = await pictures({ transition: FADE }, 40)
    for (const picture of seen) {
      const { ms, world, share } = picture, passed = ms - CHANGE
      expect(world).toBe(passed < 500 ? 'ahead' : 'behind')
      placed(picture)
      if (passed <= 0 || passed >= 1000) expect(share).toBeNull()
      else expect(share).toBeCloseTo(1 - Math.abs(passed / 500 - 1), 2)
    }
    expect(Math.max(...seen.map(s => s.share ?? 0))).toBeGreaterThan(0.9)
  })

  it('never lights up the world in between if the world changes again before the passage is over', async () => {
    const transition: WorldTransition = { type: 'fade', duration: 2, motion: 'continue' }
    // It runs on, so the goal of the next hall is reached every 17 samples, before that hall was seen at all:
    // the first hall goes under the colour, and further under with every change
    let last = 0
    for (const { ms, world, share } of await pictures({ transition, hasty: true }, 90)) {
      expect(world).toBe('ahead')
      expect(share ?? 0).toBeGreaterThanOrEqual(last)
      expect(share !== null).toBe(ms > CHANGE)
      last = share ?? 0
    }
    expect(last).toBeGreaterThan(0.99)
  })

  it.each([
    ['puts it there', 9, (made: Walk) => made.put({ world: 'ahead', x: 9, z: 9, feetY: 0, yaw: 0 })],
    ['begins again', 0, (made: Walk) => made.restart()],
  ])('stays under the colour until the animal is at its new place, if the author %s meanwhile', async (_, x, act) => {
    const result = halls({ transition: { type: 'blank', duration: 3, color: '#ffffff' } }), { options } = page()
    let now = 0, turn: ((ms: number) => void) | null = null
    const seen: Array<{ world: string | null, x: number, share: number }> = []
    const made = createWalk({
      ...options, result, rig: DEFAULT_RIG, begin: () => startOf(result), rapier: async () => RAPIER, onChange() {},
      frames: { request(callback) { turn = callback; return 1 }, cancel() { turn = null } },
      onFrame: ({ world, pose, colorShare }) => { seen.push({ world, x: pose!.x, share: colorShare }) },
    })
    const run = (seconds: number) => { for (let i = 0; i < seconds * 60; i++) turn!(now += 1000 / 60) }
    await made.start()
    made.hands.pace = 60
    made.hands.hold('forward', true)
    for (let i = 0; i < 300 && !made.session!.switches; i++) run(1 / 60)
    run(0.5)
    expect([made.session!.world, seen.at(-1)]).toEqual(['behind', { world: 'behind', x: 5, share: 1 }])
    const from = seen.length
    act(made)
    run(0.3)
    // White, and then at once the hall it is in, seen from there
    const lit = seen.slice(from).filter(({ share }) => share < 1)
    expect(lit.length).toBeGreaterThan(10)
    expect(new Set(lit.map(frame => JSON.stringify(frame)))).toEqual(new Set([JSON.stringify({ world: 'ahead', x, share: 0 })]))
    made.dispose()
  })

  it('comes to an end also if the session ends with the change', async () => {
    for (const transition of [{ type: 'blank', duration: 0.6 }, { ...FADE, duration: 0.6 }] as const) {
      const seen = await pictures({ transition, trials: 1 }, 40), hidden = seen.filter(s => s.share !== null)
      expect(hidden.at(-1)!.ms - CHANGE).toBeGreaterThan(570)
      expect(hidden.at(-1)!.ms - CHANGE).toBeLessThan(600)
      expect(seen.at(-1)).toMatchObject({ world: 'behind', share: null })
    }
  })

  it('has every world ready before the walk begins, wherever it begins', async () => {
    const result = halls({ transition: FADE }), { options, scenesOf } = page(), loaded = new Set<string>()
    const made = createWalk({
      ...options, result, rig: DEFAULT_RIG, begin: () => startOf(result, 'behind'), rapier: async () => RAPIER,
      frames: { request: () => 1, cancel() {} }, onFrame() {},
      onChange() { if (made?.phase.name === 'loading' && made.phase.world) loaded.add(made.phase.world) },
    })
    await made.start()
    expect([made.phase.name, made.session!.world, [...loaded]]).toEqual(['walking', 'behind', ['ahead']])
    expect(scenesOf('compileAsync').map(scene => scene.name)).toEqual(expect.arrayContaining(['ahead', 'behind']))
    made.restart(startOf(result))
    expect(made.session!.world).toBe('ahead')
    made.dispose()
  })
})

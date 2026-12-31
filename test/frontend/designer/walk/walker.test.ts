// The walker (src/designer/walk/walker.ts) on the generated mazes: it runs whole sessions of every task
// they come with, in seconds; goes past the reward as often as it is told to; waits where waiting is what
// is rewarded; gives the same walk for the same seed; and says where it cannot get on.
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompileResult, Vec3 } from '../../../../src/compiler/ir.ts'
import { createTrialRun } from '../../../../src/designer/walk/trialRun.ts'
import type { TrialRunSummary } from '../../../../src/designer/walk/trialRun.ts'
import { createWalker, DEFAULT_WALKER } from '../../../../src/designer/walk/walker.ts'
import type { WalkerSettings } from '../../../../src/designer/walk/walker.ts'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'
import { troubleNow } from '../../../../src/designer/walk/reading.ts'
import type { SceneNode, State, Task } from '../../../../src/experiment/types.ts'
import { box, compiled, DEFAULT_RIG, hall, maze, PERIOD_S, RAPIER, walk, wall, waysOf } from './fixture.ts'

beforeAll(() => RAPIER.init())

function run(result: CompileResult, trials: number, settings: Partial<WalkerSettings> = {}): TrialRunSummary {
  const walker = { ...DEFAULT_WALKER, ...settings }
  return createTrialRun({ R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), trials, walker }).advance()!
}
const counts = (summary: TrialRunSummary) => Object.fromEntries(summary.outcomes.map(o => [o.outcome, o.count]))

describe('the walker in the tasks of the generated mazes', () => {
  it('finishes 50 trials of the T-maze in a few seconds, all of them right', () => {
    const result = maze('tMaze'), started = performance.now(), summary = run(result, 50)
    expect(performance.now() - started).toBeLessThan(8000) // about half a second on the development PC
    expect(counts(summary)).toEqual({ correct: 50 })
    expect(summary).toMatchObject({ stuck: [], ended: '', fault: null, switches: 0, worlds: [{ world: 'maze', trials: 50 }] })
    expect(summary.rewards).toEqual({ count: 50, durationMs: 3500, volumeUl: 0 })
    // 100 cm of stem and most of an arm at about 30 cm/s; two seconds between the trials
    expect(summary.perTrial!.median).toBeGreaterThan(3.5)
    expect(summary.perTrial!.median).toBeLessThan(6)
    expect(summary.apart).toBeCloseTo(summary.trials.reduce((sum, t) => sum + t.seconds, 0) / 50 + 2, 0)
  })

  it('knows the right side also where the reward comes a second after the end of the trial', () => {
    const file = generateExperiment('tMaze'), { states } = file.task!.stateMachine, [right] = states.judge!.always!
    states.pay = {
      entry: [{ timer: { start: 'pay', duration: 1 } }],
      on: { 'timer:pay': [{ do: [{ reward: { durationMs: 70 } }], goto: right!.goto! }] },
    }
    Object.assign(right!, { do: [{ trial: { end: 'correct' } }], goto: 'pay' })
    expect(counts(run(compiled(file), 20))).toEqual({ correct: 20 })
  })

  it.each([
    ['linearTrack', { rewarded: 12 }], ['yMaze', { correct: 12 }], ['openField', { rewarded: 12 }],
    ['figureEight', { correct: 12 }], ['serpentine', { rewarded: 12 }], ['gridMaze', { rewarded: 12 }],
  ] as const)('runs the %s without getting stuck', (id, expected) => {
    const summary = run(maze(id), 12, { mistakes: 0 })
    expect([counts(summary), summary.stuck]).toEqual([expected, []])
  })

  it('fetches every reward of a round, whichever arms are left', () => {
    const summary = run(maze('radialArm', { arms: 6 }), 3, { mistakes: 0.3 })
    expect([counts(summary), summary.rewards.count, summary.stuck]).toEqual([{ allArms: 3 }, 18, []])
    expect(run(maze('plusMaze'), 3).rewards.count).toBe(12)
  })

  it('goes wrong about as often as it is told to', () => {
    const result = maze('tMaze', { shaping: 0, trials: 200 })
    const wrong = (mistakes: number) => counts(run(result, 100, { mistakes })).error ?? 0
    expect(wrong(0)).toBe(0)
    expect(wrong(0.3)).toBeGreaterThan(18)
    expect(wrong(0.3)).toBeLessThan(42)
    expect(wrong(1)).toBeGreaterThan(95)
  })

  it('walks the same way for the same seed and another one for another', () => {
    const result = maze('tMaze'), settings = { mistakes: 0.5, seed: 4 }
    const a = run(result, 6, settings), b = run(result, 6, settings), c = run(result, 6, { ...settings, seed: 5 })
    expect(b.recording).toEqual(a.recording)
    expect(b.trials).toEqual(a.trials)
    expect(c.recording.samples).not.toEqual(a.recording.samples)
  })

  it('stays off the walls at any speed of the rig', () => {
    for (const pace of [10, 60, DEFAULT_RIG.maxSpeed]) expect(run(maze('serpentine'), 3, { pace }).stuck).toEqual([])
  })

  it('sums up what was run: the middle of the times, and a session that ended as it should', () => {
    const result = maze('tMaze', { shaping: 0, trials: 6 }), all = run(result, 6), more = run(result, 9), five = run(result, 5)
    const times = all.trials.map(trial => trial.seconds).sort((a, b) => a - b)
    expect(all.perTrial!.median).toBeCloseTo((times[2]! + times[3]!) / 2, 9)
    expect(five.perTrial!.median).toBe(five.trials.map(trial => trial.seconds).sort((a, b) => a - b)[2])
    // As many as were asked for is not an early end, also if the session is over with them
    expect([all, five, more].map(({ trials, open, ended, isWhole }) => [trials.length, open, ended, isWhole]))
      .toEqual([[6, null, '', true], [5, null, '', true], [6, null, 'all blocks are done', true]])
  })
})

const ZONES = { goal: box([0, 5, -25], [6, 10, 6]) }
const task = (on: State['on'], rest: Partial<Task> = {}, more: Record<string, State> = {}): Task =>
  ({ ...rest, stateMachine: { initial: 'run', states: { run: { entry: [{ trial: 'start' }], on }, ...more } } })
/** A trial that ends in the goal. */
const TO_GOAL = task({ 'enter:goal': [{ do: [{ trial: { end: 'in' } }], goto: 'run' }] })

describe('where the walker cannot get on', () => {
  it('says that no way leads to a zone', () => {
    // A room round the goal without a door
    const objects = [wall('a', [-6, -18], [6, -18]), wall('b', [-6, -18], [-6, -30]), wall('c', [6, -18], [6, -30])]
    expect(run(compiled(hall({ objects, zones: ZONES }, TO_GOAL)), 3)).toMatchObject({
      trials: [], ended: 'the walker cannot get on', isWhole: false, stuck: [{ reason: 'no way', zone: 'goal', world: 'hall', times: 1 }],
    })
  })

  it('makes nothing of it that it cannot leave the floor by mistake: the only way is over the edge', () => {
    const zones = { ...ZONES, floor: box([0, 5, 0], [62, 10, 62]) }
    const falling: State = { entry: [{ timer: { start: 'fall', duration: 5 } }], on: { 'timer:fall': [{ do: [{ teleport: 'start' }], goto: 'run' }] } }
    const leaves = (on: State['on'] = {}) => compiled(hall({ fall: 'gravity', zones },
      task({ 'exit:floor': [{ do: [{ trial: { end: 'fell' } }], goto: 'falling' }], ...on }, {}, { falling })))
    const paid = { do: [{ reward: { durationMs: 70 } }, { trial: { end: 'in' } }, { teleport: 'start' }], goto: 'run' }
    const summary = run(leaves({ 'enter:goal': [paid] }), 20, { mistakes: 0.5 })
    expect([counts(summary), summary.stuck]).toEqual([{ in: 20 }, []])
    // But where there is nothing else to do, it says so
    expect(run(leaves(), 1).stuck).toMatchObject([{ reason: 'no way', zone: 'floor' }])
  })

  it('tells of it for as long as the trial goes on that it could not do right', () => {
    // An arm of the T-maze is closed: it goes to the other one, which is wrong in every second trial
    const file = generateExperiment('tMaze', { shaping: 0, trials: 9 })
    Object.values(file.worlds)[0]!.objects!.push({ ...wall('shut', [20, -6], [20, 6]), type: 'wall', thickness: 0.2 } as SceneNode)
    const result = compiled(file), session = walk(result), walker = createWalker(session, waysOf(result), PERIOD_S)
    walker.send({ kind: 'task' })
    const told = new Map<number, Set<string>>()
    while (session.trials.length < 6) {
      session.step(walker.sample())
      const trial = session.engine!.trial ?? session.engine!.trials.at(-1), trouble = troubleNow(walker, session)
      if (!trial) continue
      if (!told.has(trial.trial)) told.set(trial.trial, new Set())
      told.get(trial.trial)!.add(trouble ? `${trouble.reason} ${trouble.zone}` : 'nothing')
    }
    // The first is rewarded on either side; from then on only the closed one is right
    expect(session.trials.map(trial => trial.outcome)).toEqual(['correct', 'error', 'error', 'error', 'error', 'error'])
    for (let trial = 2; trial <= 6; trial++) expect([...told.get(trial)!].filter(said => said !== 'nothing')).toEqual(['no way goalRight'])
    expect(walker.lost).toBe(false)
    // Taken back to its start, the trial has had no trouble until it comes up again
    session.again()
    session.step([0, 0, 0])
    expect(troubleNow(walker, session)).toBeNull()
    walker.send(walker.errand)
    session.step(walker.sample())
    expect(troubleNow(walker, session)).toMatchObject({ reason: 'no way', zone: 'goalRight' })
  })

  it('tells no longer of a way that there was not once there is one', () => {
    // A wall between the animal and the goal, and a lift that takes it to the other side
    const objects = [wall('shut', [-30, -10], [30, -10])], zones = { ...ZONES, lift: box([0, 5, 20], [6, 10, 6]) }
    const end: State['on'] = { 'enter:goal': [{ do: [{ reward: { durationMs: 50 } }, { trial: { end: 'in' } }], goto: 'done' }] }
    const lifted = task(
      { ...end, 'enter:lift': [{ do: [{ teleport: 'behind' }], goto: 'behind' }] }, {},
      { behind: { on: end }, done: { entry: [{ timer: { start: 'pause', duration: 1 } }], on: { 'timer:pause': [{ goto: 'done' }] } } },
    )
    const spawns = { start: { position: [0, 0, 0] as [number, number, number] }, behind: { position: [0, 0, -15] as [number, number, number] } }
    const result = compiled(hall({ objects, zones, spawns }, lifted)), session = walk(result)
    const walker = createWalker(session, waysOf(result), PERIOD_S), told: string[] = []
    walker.send({ kind: 'task' })
    for (let i = 0; i < 100; i++) {
      session.step(walker.sample())
      const says = `${session.engine!.state}: ${troubleNow(walker, session)?.reason ?? 'nothing'}`
      if (says !== told.at(-1)) told.push(says)
    }
    expect(told).toEqual(['run: nothing', 'run: no way', 'behind: no way', 'behind: nothing', 'done: nothing'])
  })

  it('has no trouble with a door that opens before it, but with one that stays shut', () => {
    const door = wall('door', [-30, -10], [30, -10]), zones = { ...ZONES, near: box([0, 5, -5], [60, 10, 6]) }
    const told = (behind: SceneNode[]) => {
      const waits = task({
        'enter:goal': [{ do: [{ reward: { durationMs: 50 } }, { trial: { end: 'in' } }], goto: 'done' }],
        'enter:near': [{ do: [{ switchWorld: { world: 'open', keep: 'pose' } }] }],
      }, {}, { done: { entry: [{ timer: { start: 'pause', duration: 1 } }], on: { 'timer:pause': [{ goto: 'done' }] } } })
      const file = hall({ objects: [door], zones }, waits), [first] = Object.values(hall({ objects: behind, zones }).worlds)
      file.worlds.open = first!
      const result = compiled({ ...file, version: '1.1' }), session = walk(result)
      const walker = createWalker(session, waysOf(result), PERIOD_S), said = new Set<string>()
      walker.send({ kind: 'task' })
      for (let i = 0; i < 100; i++) {
        session.step(walker.sample())
        said.add(`${session.world}: ${troubleNow(walker, session)?.reason ?? 'nothing'}`)
      }
      return [...said]
    }
    expect(told([])).toEqual(['hall: nothing', 'open: nothing'])
    expect(told([door])).toEqual(['hall: nothing', 'open: nothing', 'open: no way'])
  })

  it('says that no way leads there if the world changes to and fro before a wall that stays', () => {
    const zones = { ...ZONES, near: box([0, 5, -5], [60, 10, 6]) }, turns = (world: string) => ({ do: [{ switchWorld: { world, keep: 'pose' as const } }] })
    const file = hall({ objects: [wall('stays', [-30, -10], [30, -10])], zones }, task({
      'enter:goal': [{ do: [{ reward: { durationMs: 50 } }, { trial: { end: 'in' } }], goto: 'run' }], 'enter:near': [turns('other')], 'exit:near': [turns('hall')],
    }))
    file.worlds.other = structuredClone(file.worlds.hall!)
    const result = compiled({ ...file, version: '1.1' }), session = walk(result), walker = createWalker(session, waysOf(result), PERIOD_S)
    walker.send({ kind: 'task' })
    for (let i = 0; i < 300 && session.switches < 4; i++) session.step(walker.sample())
    // The first time in each world the change that comes might have opened a way
    expect(walker.troubles.map(({ reason, zone, world }) => [reason, zone, world])).toEqual([['no way', 'goal', 'hall'], ['no way', 'goal', 'other']])
  })

  it('says that a state waits for nothing an animal can do', () => {
    const waits = task({ 'enter:goal': [{ goto: 'end' }] }, {}, { end: { on: { 'timer:never': [{ goto: 'run' }] } } })
    expect(run(compiled(hall({ zones: ZONES }, waits)), 3)).toMatchObject({
      ended: 'in the state end nothing an animal does leads on', stuck: [{ reason: 'nothing to do', times: 1 }],
    })
  })

  it('says so too if there was a zone before to which no way led', () => {
    // The goal with the reward is behind a wall, so it goes to the other zone; after that there is nothing to do
    const objects = [wall('shut', [-30, -10], [30, -10])], zones = { ...ZONES, open: box([0, 5, 20], [6, 10, 6]) }
    const waits = task(
      { 'enter:goal': [{ do: [{ reward: { durationMs: 50 } }], goto: 'end' }], 'enter:open': [{ goto: 'end' }] },
      {}, { end: { on: { 'timer:never': [{ goto: 'run' }] } } },
    )
    expect(run(compiled(hall({ objects, zones }, waits)), 3)).toMatchObject({
      ended: 'in the state end nothing an animal does leads on',
      stuck: [{ reason: 'no way', zone: 'goal', times: 1 }, { reason: 'nothing to do', zone: null, times: 1 }],
    })
  })

  it('goes on where the trial ends by its time, after it was stuck as after it found no way', () => {
    // The map of the ways knows nothing of the wall: it walks against it until it gives the goal up
    const shut = { objects: [wall('shut', [-30, -10], [30, -10])], zones: ZONES }
    const timed = task(
      { 'enter:goal': [{ do: [{ trial: { end: 'in' } }], goto: 'again' }], 'timer:time': [{ do: [{ trial: { end: 'late' } }], goto: 'again' }] },
      {}, { again: { always: [{ goto: 'run' }] } },
    )
    timed.stateMachine.states.run!.entry = [{ teleport: 'start' }, { trial: 'start' }, { timer: { start: 'time', duration: 20 } }]
    const result = compiled(hall(shut, timed)), open = compiled(hall({ zones: ZONES }, timed))
    const options = { R: RAPIER, result, rig: DEFAULT_RIG, trials: 3, walker: DEFAULT_WALKER }
    for (const [from, reason, times] of [[result, 'no way', 3], [open, 'stuck', 9]] as const) {
      const summary = createTrialRun({ ...options, waysOf: waysOf(from) }).advance()!, { stuck } = summary
      expect([counts(summary), summary.ended]).toEqual([{ late: 3 }, ''])
      expect([new Set(stuck.map(s => s.reason)), stuck.reduce((sum, s) => sum + s.times, 0)]).toEqual([new Set([reason]), times])
    }
  })

  it('gets along a raised path, though a step now and then ends over its edge', () => {
    // Round a corner to an island, over an abyss on both sides
    const path = (id: string, position: Vec3, size: Vec3): SceneNode => ({ type: 'box', id, ...box(position, size) })
    const objects = [
      path('ahead', [0, -0.5, -45], [3, 1, 30]), path('right', [20, -0.5, -60], [43, 1, 3]), path('island', [45, -0.5, -60], [10, 1, 10]),
    ]
    const zones = { goal: box([45, 5, -60], [8, 10, 8]) }
    const back = task({ 'enter:goal': [{ do: [{ trial: { end: 'in' } }, { teleport: 'start' }], goto: 'run' }] })
    const summary = run(compiled(hall({ fall: 'gravity', objects, zones }, back)), 20)
    expect([counts(summary), summary.ended]).toEqual([{ in: 20 }, ''])
  })

  it('says where it falls off the floor, and tries the trial again', () => {
    // Its ways lead over a bridge that is not there. Between two trials there is none to try again
    const zones = { near: box([0, 5, -15], [6, 10, 6]), goal: box([0, 5, -45], [6, 10, 6]) }
    const bridge: SceneNode = { type: 'box', id: 'bridge', ...box([0, -0.5, -39], [6, 1, 18]) }
    const pause: State = { on: { 'enter:goal': [{ goto: 'run' }] } }
    const between = task({ 'enter:near': [{ do: [{ trial: { end: 'in' } }], goto: 'pause' }] }, {}, { pause })
    for (const [ran, trials, open] of [[TO_GOAL, 0, 1], [between, 1, null]] as const) {
      const high = (objects: SceneNode[]) => compiled(hall({ fall: 'gravity', objects, zones }, ran))
      const options = { R: RAPIER, result: high([]), rig: DEFAULT_RIG, waysOf: waysOf(high([bridge])), trials: 2 }
      // With one seed or another a step ends right over the edge, where the body does not fall by itself
      for (let seed = 1; seed <= 6; seed++) {
        const summary = createTrialRun({ ...options, walker: { ...DEFAULT_WALKER, seed } }).advance()!, { stuck } = summary
        expect([summary.ended, summary.trials.length, summary.open]).toEqual(['the walker fell off the floor', trials, open])
        expect([new Set(stuck.map(s => s.reason)), stuck.reduce((sum, s) => sum + s.times, 0)]).toEqual([new Set(['fell']), 4])
        // However often a trial was begun, it is one: there is no time from its start to that of the next
        expect(summary.apart).toBeNull()
      }
    }
  })

  it('says it at once where there is no task and no zone', () => {
    const result = compiled(hall()), session = walk(result), walker = createWalker(session, waysOf(result), PERIOD_S)
    walker.send({ kind: 'task' })
    for (let i = 0; i < 3; i++) session.step(walker.sample())
    expect([walker.lost, walker.troubles.map(t => t.reason)]).toEqual([true, ['nothing to do']])
  })

  it('ends a run in which no trial comes any more, whatever else the task does', () => {
    // After the first trial two states take turns for ever
    const wait = (timer: string, goto: string): State =>
      ({ entry: [{ timer: { start: timer, duration: 5 } }], on: { [`timer:${timer}`]: [{ goto }] } })
    const round = task(
      { 'enter:goal': [{ do: [{ reward: { durationMs: 50 } }, { trial: { end: 'in' } }], goto: 'tick' }] }, {},
      { tick: wait('tick', 'tock'), tock: wait('tock', 'tick') },
    )
    const result = compiled(hall({ zones: ZONES }, round))
    const it = createTrialRun({ R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), trials: 3, walker: DEFAULT_WALKER })
    let summary: TrialRunSummary | null = null
    while (!summary && it.seconds < 1000) summary = it.advance(1)
    expect(summary).toMatchObject({
      ended: 'a trial had not ended after 15 minutes', outcomes: [{ outcome: 'in', count: 1 }], open: null,
    })
  })

  it('stops with the fault of the task, in the trial that was open', () => {
    const timer = { start: 't', duration: { var: 'wait' } }
    const faulty = task(
      { 'enter:goal': [{ do: [{ set: { wait: -1 } }, { timer }] }], 'timer:t': [{ goto: 'run' }] },
      { variables: { wait: { initial: 1 } } },
    )
    expect(run(compiled(hall({ zones: ZONES }, faulty)), 3)).toMatchObject({
      ended: 'the task cannot go on', isWhole: false, open: 1, fault: expect.stringContaining('"t" cannot run for -1'),
    })
  })
})

describe('a reward for staying', () => {
  /** A reward for `seconds` in the goal, 3 s to go there again if one left too early, twenty for the trial. */
  const hold = (seconds: number) => compiled(hall({ zones: ZONES }, {
    stateMachine: {
      initial: 'run', states: {
        run: { entry: [{ trial: 'start' }], on: { 'enter:goal': [{ goto: 'stay' }] } },
        stay: {
          entry: [{ timer: { start: 'held', duration: seconds } }],
          on: {
            'timer:held': [{ do: [{ reward: { durationMs: 50 } }, { trial: { end: 'held' } }], goto: 'pause' }],
            'exit:goal': [{ do: [{ trial: { end: 'left' } }], goto: 'pause' }],
          },
        },
        pause: { entry: [{ teleport: 'start' }, { timer: { start: 'pause', duration: 0.5 } }], on: { 'timer:pause': [{ goto: 'run' }] } },
      },
    },
  }))

  it('is waited for in the zone, however long it takes, but for the mistakes', () => {
    for (const seconds of [0.2, 1.5, 12]) {
      const summary = run(hold(seconds), 4)
      expect([counts(summary), summary.stuck]).toEqual([{ held: 4 }, []])
      expect(summary.perTrial!.shortest).toBeGreaterThan(seconds)
    }
    const careless = counts(run(hold(1), 60, { mistakes: 0.3 }))
    expect(careless.left).toBeGreaterThan(8)
    expect(careless.left).toBeLessThan(32)
    // Who goes there by habit stays as well, and who goes anywhere by chance stays nowhere
    expect(['goal', 'chance'].map(habit => counts(run(hold(1), 6, { habit })))).toEqual([{ held: 6 }, { left: 6 }])
  })

  it('is waited for where no zone is to be entered', () => {
    // Go to the goal in every second trial, keep away from it for 2 s in the others
    const goal = (outcome: string, reward: boolean) => [...reward ? [{ reward: { durationMs: 50 } }] : [], { trial: { end: outcome } }]
    const start: State['entry'] = [{ teleport: 'start' }, { trial: 'start' }, { timer: { start: 'time', duration: 2 } }]
    const noGo = compiled(hall({ zones: ZONES }, {
      stateMachine: {
        initial: 'go', states: {
          go: { entry: start, on: { 'enter:goal': [{ do: goal('hit', true), goto: 'noGo' }], 'timer:time': [{ do: goal('miss', false), goto: 'noGo' }] } },
          noGo: {
            entry: start,
            on: { 'enter:goal': [{ do: goal('falseAlarm', false), goto: 'go' }], 'timer:time': [{ do: goal('keptAway', true), goto: 'go' }] },
          },
        },
      },
    }))
    expect(run(noGo, 10)).toMatchObject({ stuck: [], outcomes: [{ outcome: 'hit', count: 5 }, { outcome: 'keptAway', count: 5 }] })
  })

  /**
   * A track 6 cm wide: to the end one comes through the goal only. One second in the goal ends the trial, and so does
   * the end. Half of the trials are rewarded, and are called `held` or `missed`; the others as is said here.
   */
  function track(stayed: string, passed: string): CompileResult {
    const objects = [wall('left', [-3.5, 5], [-3.5, -30]), wall('right', [3.5, 5], [3.5, -30])]
    const zones = { goal: box([0, 5, -12], [6, 10, 8]), end: box([0, 5, -27], [6, 10, 6]) }
    const pays = { factor: 'pays', eq: true }, ends = (outcome: string) => ({ trial: { end: outcome } })
    return compiled(hall({ objects, zones }, {
      trials: { seed: 3, blocks: [{ id: 'b', trials: 40 }], factors: { pays: { balancedShuffle: [true, false] } } },
      stateMachine: {
        initial: 'run', states: {
          run: { entry: [{ teleport: 'start' }, { trial: 'start' }], always: [{ goto: 'seek' }] },
          seek: {
            on: {
              'enter:goal': [{ goto: 'stay' }],
              'enter:end': [{ if: pays, do: [ends('missed')], goto: 'run' }, { do: [ends(passed)], goto: 'run' }],
            },
          },
          stay: {
            entry: [{ timer: { start: 'held', duration: 1 } }],
            on: {
              'timer:held': [
                { if: pays, do: [{ reward: { durationMs: 50 } }, ends('held')], goto: 'run' }, { do: [ends(stayed)], goto: 'run' },
              ],
              'exit:goal': [{ do: [{ timer: { cancel: 'held' } }], goto: 'seek' }],
            },
          },
        },
      },
    }))
  }

  it('is run past on purpose, on to the end of the track, as often as the walker is told to', () => {
    // A probe trial without a reward ends as the others do
    const probes = track('probe', 'missed')
    expect(run(probes, 40)).toMatchObject({ ended: '', stuck: [], outcomes: [{ outcome: 'held', count: 20 }, { outcome: 'probe', count: 20 }] })
    expect(run(probes, 40, { mistakes: 1 })).toMatchObject({ ended: '', outcomes: [{ outcome: 'missed', count: 40 }] })
    // Who passes the goal by mistake may turn back to it
    expect(counts(run(probes, 40, { mistakes: 0.5 })).missed).toBeGreaterThan(5)
  })

  it('is not waited for where that is a false alarm, but for the mistakes', () => {
    const noGo = track('falseAlarm', 'correctRejection'), summary = run(noGo, 40)
    expect(counts(summary)).toEqual({ held: 20, correctRejection: 20 })
    // It runs through and does not turn back to the goal
    expect(summary.perTrial!.longest).toBeLessThan(3)
    expect(counts(run(noGo, 40, { mistakes: 1 }))).toEqual({ missed: 20, falseAlarm: 20 })
    const careless = counts(run(noGo, 40, { mistakes: 0.3 })).falseAlarm!
    expect(careless).toBeGreaterThan(1)
    expect(careless).toBeLessThan(12)
  })
})

describe('a habit', () => {
  it('takes it to one zone in every trial, and has no say in the rest of the way', () => {
    // After the first trial, in which either side is right, the other one always is
    expect(counts(run(maze('tMaze', { shaping: 0, trials: 200 }), 40, { habit: 'goalLeft' }))).toEqual({ correct: 1, error: 39 })
    const round = run(maze('figureEight', { shaping: 0, trials: 200 }), 12, { habit: 'rewardLeft' })
    expect([counts(round), round.stuck]).toEqual([{ correct: 1, error: 11 }, []])
  })

  it('of going anywhere finds a reward by chance alone', () => {
    const { correct } = counts(run(maze('tMaze', { shaping: 0, trials: 200 }), 200, { habit: 'chance' }))
    expect(correct).toBeGreaterThan(75)
    expect(correct).toBeLessThan(125)
    // One of two places has the reward, and at the other one nothing happens: only who knows passes that by
    const at = (spot: string): State['on'] => ({ [`enter:${spot}`]: [
      { if: { factor: 'spot', eq: spot }, do: [{ reward: { durationMs: 50 } }, { trial: { end: 'in' } }, { teleport: 'start' }], goto: 'run' },
    ] })
    const search = compiled(hall({ zones: { left: box([-20, 5, 0], [8, 10, 20]), right: box([20, 5, 0], [8, 10, 20]) } }, task(
      { ...at('left'), ...at('right') },
      { trials: { seed: 1, factors: { spot: { balancedShuffle: ['left', 'right'] } }, blocks: [{ id: 'search', trials: 40 }] } },
    )))
    const roundabout = (habit?: string) => run(search, 40, { habit }).trials.filter(({ seconds }) => seconds > 1.5).length
    expect(roundabout()).toBe(0)
    expect(roundabout('chance')).toBeGreaterThan(10)
    expect(roundabout('chance')).toBeLessThan(30)
  })
})

describe('an errand', () => {
  const walker = (result: CompileResult) => {
    const session = walk(result), made = createWalker(session, waysOf(result), PERIOD_S)
    session.step([0, 0, 0])
    const go = (seconds: number) => { for (let i = 0; i < seconds / PERIOD_S; i++) session.step(made.sample()) }
    return { session, walker: made, go }
  }

  it('takes it to the middle of a zone and ends there', () => {
    const w = walker(compiled(hall({ zones: ZONES })))
    w.walker.send({ kind: 'go', to: { zone: 'goal' } })
    w.go(1)
    expect(w.walker.errand).not.toBeNull()
    w.go(5)
    expect([w.walker.errand, w.session.zones]).toEqual([null, ['goal']])
    expect(Math.hypot(w.session.place.x, w.session.place.z + 25)).toBeLessThan(0.6)
  })

  it('takes it into a zone that has a thing in its middle', () => {
    const post: SceneNode = { type: 'cylinder', id: 'post', radius: 3, height: 6, position: [0, 3, -25] }
    const w = walker(compiled(hall({ objects: [post], zones: ZONES })))
    w.walker.send({ kind: 'go', to: { zone: 'goal' } })
    w.go(8)
    expect([w.walker.errand, w.walker.lost, w.session.zones]).toEqual([null, false, ['goal']])
    // Beside the post, not somewhere at the border
    expect(Math.hypot(w.session.place.x, w.session.place.z + 25)).toBeLessThan(5)
  })

  it('takes it to a point round a wall', () => {
    const w = walker(compiled(hall({ objects: [wall('across', [-30, -10], [20, -10])] })))
    w.walker.send({ kind: 'go', to: { x: -20, z: -20 } })
    w.go(10)
    expect(w.walker.errand).toBeNull()
    expect(Math.hypot(w.session.place.x + 20, w.session.place.z + 20)).toBeLessThan(0.6)
  })

  it('that it cannot do is over, and it says why', () => {
    const result = compiled(hall({ objects: [wall('shut', [-30, -10], [30, -10])], zones: ZONES }))
    // The second one has a map without the wall
    for (const [from, reasons] of [[result, ['no way']], [compiled(hall({ zones: ZONES })), ['stuck', 'stuck', 'stuck']]] as const) {
      const session = walk(result), made = createWalker(session, waysOf(from), PERIOD_S)
      session.step([0, 0, 0])
      made.send({ kind: 'go', to: { zone: 'goal' } })
      for (let i = 0; i < 20 / PERIOD_S; i++) session.step(made.sample())
      expect([made.errand, made.lost, made.troubles.map(t => t.reason)]).toEqual([null, true, reasons])
    }
  })

  it('stands until it has found the way, if it is given little time to look for it', () => {
    const w = walker(maze('openField')), { z } = w.session.place
    w.walker.send({ kind: 'task' })
    let waited = 0
    for (; w.session.place.z === z && waited < 2000; waited++) w.session.step(w.walker.sample(0.01))
    expect(waited).toBeGreaterThan(3)
    expect(waited).toBeLessThan(2000)
    w.go(3)
    expect(w.session.trials.length).toBe(1)
  })

  it('without a task goes from zone to zone', () => {
    const w = walker(compiled(hall({ zones: { ...ZONES, near: box([20, 5, 20], [6, 10, 6]) } })))
    w.walker.send({ kind: 'task' })
    w.go(20)
    const names = w.session.events.filter(e => e.before === 'Enters').map(e => e.name)
    expect(names.length).toBeGreaterThan(4)
    names.forEach((name, i) => expect(name).not.toBe(names[i - 1]))
  })
})

// What the walker learns of a task before it walks (src/designer/walk/prospects.ts): a copy of the task
// engine says which zones lead to a reward now, after how many more, which end the trial without one, and
// whether standing still is rewarded.
import { describe, expect, it } from 'vitest'
import { compileTask } from '../../../../src/compiler/task.ts'
import { createProspects } from '../../../../src/designer/walk/prospects.ts'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'
import type { State, Task } from '../../../../src/experiment/types.ts'
import { createTaskEngine } from '../../../../src/task/engine.ts'
import type { TaskEngine } from '../../../../src/task/engine.ts'

/** What a task has in store once it has seen these events, 0.1 s apart. Its world has every zone that it names. */
function outlook(task: Task, events: string[], inside: string[]) {
  const { task: compiled, diagnostics } = compileTask(task)
  expect(diagnostics).toEqual([])
  let epoch = 0, us = 0
  const engine: TaskEngine = createTaskEngine(compiled, {
    log() {}, teleport: () => ({ epoch: ++epoch, changes: [] }), freeze() {}, display() {}, reward() {}, endSession() {},
  })
  for (const event of ['', ...events]) {
    const [edge, zone] = event.split(':')
    engine.sample({ seq: us / 100_000, epoch, t_dev_us: us }, zone ? [{ edge: edge as 'enter', zone }] : [])
    us += 100_000
  }
  const zones = Object.values(compiled.states).flatMap(({ on }) => Object.keys(on).map(event => event.split(':')[1]!))
  const before = engine.snapshot(), found = createProspects(compiled, () => zones)(engine, inside, us)
  expect(engine.snapshot()).toEqual(before) // the task itself has not moved
  return found
}
/** What the task looks forward to then. */
function after(task: Task, events: string[] = [], inside: string[] = []) {
  return Object.fromEntries(outlook(task, events, inside).prospects.map(({ edge, zone, outcome, steps, matters }) =>
    [`${edge}:${zone}`, matters ? { outcome, steps } : 'nothing']))
}
/** What standing still brings then. */
const still = (task: Task, events: string[] = [], inside: string[] = []) => outlook(task, events, inside).patience
const machine = (states: Record<string, State>, rest: Partial<Task> = {}): Task =>
  ({ ...rest, stateMachine: { initial: Object.keys(states)[0]!, states } })
const REWARD = { reward: { durationMs: 50 } } as const
const end = (outcome: string) => ({ trial: { end: outcome } })
const start = { trial: 'start' } as const

describe('the prospects of a task', () => {
  it('in alternation are a reward on the side not chosen last', () => {
    const { task } = generateExperiment('tMaze', { shaping: 1, trials: 5 })
    const right = { outcome: 'correct', steps: 0 }
    expect(after(task!)).toEqual({ 'enter:goalLeft': right, 'enter:goalRight': right })
    // One shaping trial to the left; 2 s later the next one starts, and right is right
    const ran = after(task!, ['enter:goalLeft', ...Array<string>(21).fill('')])
    expect(ran).toEqual({ 'enter:goalLeft': { outcome: 'error', steps: Infinity }, 'enter:goalRight': right })
  })

  it('count the zones on the way to a reward', () => {
    const task = machine({
      far: { entry: [start], on: { 'enter:cue': [{ goto: 'near' }], 'enter:goal': [{ do: [end('early')], goto: 'far' }] } },
      near: { on: { 'enter:goal': [{ do: [REWARD, end('right')], goto: 'far' }] } },
    })
    expect(after(task)).toEqual({ 'enter:cue': { outcome: null, steps: 1 }, 'enter:goal': { outcome: 'early', steps: Infinity } })
    expect(after(task, ['enter:cue'])).toEqual({ 'enter:goal': { outcome: 'right', steps: 0 } })
  })

  it('see the reward for waiting in a zone, but do not wait for a trial to run out', () => {
    const entry: State['entry'] = [start, { timer: { start: 'late', duration: 30 } }]
    const late = { 'timer:late': [{ do: [end('late')], goto: 'run' }] }
    const hold = machine({
      run: { entry, on: { 'enter:goal': [{ goto: 'hold' }], ...late } },
      hold: {
        entry: [{ timer: { start: 'stay', duration: 0.5 } }],
        on: {
          'timer:stay': [{ do: [REWARD, end('held')], goto: 'run' }], 'exit:goal': [{ do: [end('left')], goto: 'run' }], ...late,
        },
      },
    })
    expect(after(hold)).toEqual({ 'enter:goal': { outcome: 'held', steps: 0 } })
    expect(after(hold, ['enter:goal'], ['goal'])).toEqual({ 'exit:goal': { outcome: 'left', steps: Infinity } })
    const door = machine({
      run: { entry, on: { 'enter:door': [{ goto: 'inner' }], ...late } },
      inner: { on: { 'enter:goal': [{ do: [REWARD, end('right')], goto: 'run' }], ...late } },
    })
    expect(after(door)).toEqual({ 'enter:door': { outcome: null, steps: 1 } })
  })

  it('say where one runs on to out of a zone', () => {
    const task = machine({
      run: { entry: [start], on: { 'enter:goal': [{ goto: 'hold' }] } },
      hold: { on: { 'exit:goal': [{ goto: 'past' }] } },
      past: { on: { 'enter:goal': [{ goto: 'hold' }], 'enter:end': [{ do: [end('missed')], goto: 'run' }] } },
    })
    const onward = (events: string[], inside: string[]) => outlook(task, events, inside).prospects.map(p => [p.zone, p.onward])
    expect([onward([], []), onward(['enter:goal'], ['goal'])]).toEqual([[['goal', null]], [['goal', 'end']]])
  })

  it('know the arms that were visited, and what leads to nothing', () => {
    const { task } = generateExperiment('radialArm', { arms: 3 })
    const left = { outcome: null, steps: 0 }
    expect(after(task!, ['enter:arm2End'])).toEqual({ 'enter:arm1End': left, 'enter:arm2End': 'nothing', 'enter:arm3End': left })
  })

  it('read the values of the present trial, and take a fault for no way on', () => {
    const task = machine({
      run: {
        entry: [start], on: {
          'enter:left': [
            { if: { factor: 'side', eq: 'left' }, do: [REWARD, end('right')], goto: 'run' }, { do: [end('wrong')], goto: 'run' },
          ],
          'enter:right': [{ do: [{ timer: { start: 'x', duration: { var: 'bad' } } }] }], 'timer:x': [{ goto: 'run' }],
        },
      },
    }, {
      trials: { blocks: [{ id: 'b', trials: 2 }], factors: { side: { choice: ['left'] } } }, variables: { bad: { initial: -1 } },
    })
    expect(after(task)).toEqual({ 'enter:left': { outcome: 'right', steps: 0 }, 'enter:right': 'nothing' })
  })

  it('see the reward that comes with a criterion: only in the trial that reaches it', () => {
    const side = (outcome: string): NonNullable<State['on']>[string] => [{ do: [end(outcome)], goto: 'check' }]
    const task = machine({
      run: { entry: [start], on: { 'enter:left': side('right'), 'enter:right': side('wrong') } },
      check: { always: [{ if: { var: 'lately', ge: 2 }, do: [REWARD, { set: { lately: 0 } }], goto: 'run' }, { goto: 'run' }] },
    }, { variables: { lately: { countOf: 'right', inLast: 3 } } })
    const none = { outcome: 'right', steps: Infinity }, wrong = { outcome: 'wrong', steps: Infinity }
    expect(after(task)).toEqual({ 'enter:left': none, 'enter:right': wrong })
    // Two of the last three: with the right one before, and also past a wrong one, but not past two of them
    const reached = { 'enter:left': { outcome: 'right', steps: 0 }, 'enter:right': wrong }
    expect(after(task, ['enter:left'])).toEqual(reached)
    expect(after(task, ['enter:left', 'enter:right'])).toEqual(reached)
    expect(after(task, ['enter:left', 'enter:right', 'enter:right'])).toEqual({ 'enter:left': none, 'enter:right': wrong })
    expect(after(task, ['enter:left', 'enter:left'])).toEqual({ 'enter:left': none, 'enter:right': wrong })
  })

  it('see the reward of the last trial, after which the session ends', () => {
    const run: State = { entry: [start], on: { 'enter:goal': [{ do: [REWARD, end('right')], goto: 'run' }] } }
    expect(after(machine({ run }, { end: { maxTrials: 1 } }))).toEqual({ 'enter:goal': { outcome: 'right', steps: 0 } })
  })

  it('know what standing still brings: a reward that leaving would cost, one that comes anyway, or none', () => {
    const stay = (then: State['on'] = {}): State['on'] => ({ 'timer:stay': [{ do: [REWARD, end('held')], goto: 'run' }], ...then })
    const timer = (start: string, duration: number) => ({ timer: { start, duration } })
    // In a zone for a second
    const hold = machine({
      run: { entry: [start], on: { 'enter:goal': [{ goto: 'hold' }] } },
      hold: { entry: [timer('stay', 1)], on: stay({ 'exit:goal': [{ do: [{ timer: { cancel: 'stay' } }], goto: 'run' }] }) },
    })
    expect([still(hold), still(hold, ['enter:goal'], ['goal'])]).toEqual([null, 'stay'])
    // The same without a state for it, as a timer that the way out cancels
    const inPlace = machine({
      run: {
        entry: [start],
        on: stay({ 'enter:goal': [{ do: [timer('stay', 1)] }], 'exit:goal': [{ do: [{ timer: { cancel: 'stay' } }] }] }),
      },
    })
    expect(still(inPlace, ['enter:goal'], ['goal'])).toBe('stay')
    // Not to go: the reward is for keeping away from the zone for a while, wherever one is
    const noGo = machine({
      run: { entry: [start, timer('stay', 2)], on: stay({ 'enter:lure': [{ do: [end('false alarm')], goto: 'run' }] }) },
    })
    expect([still(noGo), after(noGo)]).toEqual(['wait', { 'enter:lure': { outcome: 'false alarm', steps: Infinity } }])
    // A timer that ends the trial without a reward is nothing to wait for, unless there is none to be had
    const late = machine({ run: { entry: [start, timer('late', 2)], on: { 'timer:late': [{ do: [end('late')], goto: 'run' }] } } })
    expect(outlook(late, [], [])).toMatchObject({ patience: null, ends: { outcome: 'late', seconds: 1.9 } })
    expect(outlook(inPlace, [], []).ends).toBeNull()
  })

  it('leave out the zones of another world, also in what they look ahead to', () => {
    const { task, diagnostics } = compileTask(machine({
      run: { on: { 'enter:door': [{ goto: 'far' }], 'enter:elsewhere': [{ do: [REWARD], goto: 'run' }] } },
      far: { on: { 'enter:elsewhere': [{ do: [REWARD], goto: 'run' }], 'enter:goal': [{ goto: 'last' }] } },
      last: { on: { 'enter:door': [{ do: [REWARD], goto: 'run' }] } },
    }))
    expect(diagnostics).toEqual([])
    const host = { log() {}, teleport: () => ({ epoch: 1, changes: [] }), freeze() {}, display() {}, reward() {}, endSession() {} }
    const engine = createTaskEngine(task, host)
    engine.sample({ seq: 0, epoch: 0, t_dev_us: 0 }, [])
    const steps = (...zones: string[]) => createProspects(task, () => zones)(engine, [], 0).prospects.map(p => [p.zone, p.steps])
    expect(steps('door', 'goal', 'elsewhere')).toEqual([['door', 1], ['elsewhere', 0]])
    expect(steps('door', 'goal')).toEqual([['door', 2]])
  })

  it('find the animal in the same zone of another world only if it keeps its place, and that world has the zone', () => {
    const steps = (keep: 'none' | 'pose', there: string[]) => {
      const { task, diagnostics } = compileTask(machine({
        run: { on: { 'enter:gate': [{ do: [{ switchWorld: { world: 'b', keep } }], goto: 'inner' }] } },
        inner: { on: { 'exit:gate': [{ do: [REWARD], goto: 'run' }] } },
      }), { worlds: { a: {}, b: {} }, initialWorld: 'a' })
      expect(diagnostics).toEqual([])
      const host = { log() {}, teleport: () => ({ epoch: 1, changes: [] }), freeze() {}, display() {}, reward() {}, endSession() {} }
      const engine = createTaskEngine(task, { ...host, switchWorld: host.teleport })
      engine.sample({ seq: 0, epoch: 0, t_dev_us: 0 }, [])
      return createProspects(task, world => world === 'a' ? ['gate'] : there)(engine, [], 0).prospects.map(p => p.steps)
    }
    expect([steps('pose', ['gate']), steps('none', ['gate']), steps('pose', ['other'])]).toEqual([[1], [Infinity], [Infinity]])
  })
})

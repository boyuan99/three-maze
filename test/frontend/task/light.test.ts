// What is seen of a task: the changes that it makes in the picture (src/task/coreTask.ts), shown as the render
// host shows them (src/render/presentation.ts), frame by frame. The light must never fall on a place or a world
// that the agent has left: not when a black interval ends at the very sample at which the task sends the agent
// on, not at the first sample of a session, and not when the display goes on in the middle of a fade. Held to
// that are every order of the actions, random tasks, and each task and rule that the scene designer writes.
import { describe, expect, it } from 'vitest'
import { compileTask } from '../../../src/compiler/task.ts'
import type { CompiledTask } from '../../../src/compiler/ir.ts'
import { outcomesOf } from '../../../src/designer/task/parts.ts'
import type { Switch } from '../../../src/designer/task/parts.ts'
import { ruleProblem, writeRule } from '../../../src/designer/task/rules.ts'
import type { Condition, Rule } from '../../../src/designer/task/rules.ts'
import { startersFor } from '../../../src/designer/task/starters.ts'
import type {
  Action, ExperimentFile, Id, State, Task, World, Zone,
} from '../../../src/experiment/types.ts'
import { createFreeMover } from '../../../src/motion/core.ts'
import { createPresentation } from '../../../src/render/presentation.ts'
import type { DisplayMode, RenderStateChange } from '../../../src/render/presentation.ts'
import { createCoreTask } from '../../../src/task/coreTask.ts'
import type { CoreTask, TaskWorld } from '../../../src/task/coreTask.ts'
import {
  beginTrial, blank, boxZones, compiled, endTrial, go, goTo, machine, move, show, start, stay, stop, teleport,
} from './harness.ts'
import { createRandom, randomCase } from './randomTasks.ts'

const MODES: DisplayMode[] = ['latest', 'smooth']

interface Frame {
  /** The sample it stands at: for as long as a fade holds the old pose, a later one than the pose's. */
  at: number
  epoch: number
  /** 'black', the colour that covers everything, or the world, with ' goal' if the agent is close to that. */
  shows: string
}

interface Film {
  core: CoreTask
  frames: Frame[]
  /** Where the agent is after each sample, by its epoch, and whether the task has it seen. */
  after: Array<{ epoch: number, isLit: boolean }>
}

interface Filming {
  mode?: DisplayMode
  /** Samples and seconds: 60 frames are drawn in each of these. */
  hz?: number
  seconds?: number
  /** What the ball measures at the next sample, cm forward and to the left; without it the agent stands. */
  walk?(from: { world: Id, x: number, z: number }): [forward: number, left: number]
  /** Somebody who steps in after a sample. */
  meanwhile?(core: CoreTask, seq: number): void
}

/** The goal is 60 cm ahead of the start, and 20 long. */
const GOAL_Z = -60
const CLOSE_Z = GOAL_Z + 20

/** A session as the render host shows it: the changes of a sample come right before its pose, 3 ms after it. */
function film(
  task: CompiledTask, worlds: Record<Id, TaskWorld>, initialWorld: Id,
  { mode = 'latest', hz = 20, seconds = 5, walk = () => [0, 0], meanwhile }: Filming = {},
): Film {
  const periodUs = 1e6 / hz
  const screen = createPresentation({ mode, samplePeriodUs: periodUs })
  screen.startIn(initialWorld)
  const core = createCoreTask({
    task, worlds, initialWorld, log() {}, renderState: (change: RenderStateChange) => screen.change(change),
  })
  const frames: Frame[] = [], after: Film['after'] = []
  for (let frame = 0; frame < seconds * 60; frame++) {
    const ms = (frame * 1000) / 60
    for (let seq = after.length; (seq * 1000) / hz + 3 <= ms; seq++) {
      const { world } = core, { mover: { x, z } } = worlds[world]!
      const sample = { seq, seq_source: 'device', t_dev_us: seq * periodUs, dt_us: periodUs } as const
      screen.push(core.apply({ ...sample, d: [...walk({ world, x, z }), 0] })!, (seq * 1000) / hz + 3)
      meanwhile?.(core, seq)
      after.push({ epoch: core.epoch, isLit: core.engine.display === 'on' })
    }
    const { pose, display, world, color, colorShare } = screen.frame(ms)
    if (!pose) continue
    const isBlack = display === 'blank' || (colorShare === 1 && color === '#000000')
    const shows = isBlack ? 'black' : colorShare === 1 ? color! : `${world}${pose.z <= CLOSE_Z ? ' goal' : ''}`
    frames.push({ at: Math.floor(pose.t_dev_us / periodUs + 1e-6), epoch: pose.epoch, shows })
  }
  if (!meanwhile) expect(screen.late).toBe(0)
  return { core, frames, after }
}

/** What is seen, one after the other. */
const seenIn = ({ frames }: Pick<Film, 'frames'>): string[] =>
  frames.map(({ shows }) => shows).filter((one, i, all) => one !== all[i - 1])

/**
 * The frames that are wrong: they show a place that the agent has left by then, although it was never to be seen
 * while the agent was there, or although the display has been black since.
 */
const strayLight = ({ frames, after }: Film): Frame[] => frames.filter(({ at, epoch, shows }) => {
  const left = after.findIndex(one => one.epoch > epoch)
  if (left < 0 || left > at || shows === 'black' || shows.startsWith('#')) return false
  const came = after.findIndex(one => one.epoch >= epoch)
  return !after.slice(came, left).some(one => one.isLit) || after.slice(left, at).some(one => !one.isLit)
})

// ---- two corridors ----

const box = (x: number, z: number, size = 20): Zone => ({ position: [x, 5, z], size: [size, 10, size] })
const world = (x: number, zones: Record<Id, Zone> = {}): TaskWorld => ({
  mover: createFreeMover({ x }), zones: boxZones(zones),
  spawns: { start: { position: [x, 0, 0], yaw: 0 }, door: { position: [x, 0, 20], yaw: 0 } },
})
const corridors = () => ({ a: world(0, { goal: box(0, GOAL_Z) }), b: world(500, { goal: box(500, GOAL_Z) }) })
/** 100 cm/s: the goal is reached after half a second. */
const running = (hz: number) => (): [number, number] => [100 / hz, 0]
const facts = { worlds: { a: {}, b: {} }, initialWorld: 'a' }
const played = (states: Record<Id, State>, { hz = 20, ...more }: Filming = {}): Film => {
  const shown = film(compiled(machine(states), facts), corridors(), 'a', { hz, walk: running(hz), ...more })
  expect(strayLight(shown)).toEqual([])
  return shown
}

const fade = (duration: number, color = '#000000') => ({ type: 'fade', duration, color }) as const
const WAYS: Array<[string, Switch['transition']]> =
  [['cut', null], ['blank', { type: 'blank', duration: 0.2, color: '#404040' }], ['fade', fade(0.4)]]
const toB = (transition: Switch['transition'] = null) =>
  goTo({ world: 'b', ...(transition && { transition }) })
/** Every order of three things. */
const orders = <T>([p, q, r]: [T, T, T]): T[][] =>
  [[p, q, r], [p, r, q], [q, p, r], [q, r, p], [r, p, q], [r, q, p]]

describe.each(MODES)('a black interval that ends as the task sends the agent on, in %s presentation', (mode) => {
  /** Rests in the dark at the goal; `atTheEnd`: what the task does when that is over. */
  const rest = (...atTheEnd: Action[]): Record<Id, State> => ({
    run: { entry: [beginTrial], on: { 'enter:goal': go('pause', endTrial('done')) } },
    pause: { entry: [blank, stop, start('rest', 0.3)], on: { 'timer:rest': go('on', ...atTheEnd) } },
    on: {},
  })

  it.each([20, 100, 250])('shows it where it is by then, in whatever order this is written, at %i Hz', (hz) => {
    for (const actions of orders([show, move, teleport('start')])) {
      expect(seenIn(played(rest(...actions), { hz, mode })).slice(0, 4)).toEqual(['a', 'a goal', 'black', 'a'])
    }
    for (const [type, transition] of WAYS) {
      for (const actions of orders([show, move, toB(transition)])) {
        const seen = seenIn(played(rest(...actions), { hz, mode }))
        const next = type === 'blank' ? ['#404040', 'b'] : ['b']
        expect([type, ...seen.slice(0, 3 + next.length)]).toEqual([type, 'a', 'a goal', 'black', ...next])
      }
    }
  })

  it('also shows nothing of the places on the way to where it is', () => {
    const states = rest(show, move, teleport('start'), toB(), goTo('a'), show, teleport('door'), toB())
    expect(seenIn(played(states, { mode })).slice(0, 4)).toEqual(['a', 'a goal', 'black', 'b'])
    // the last word is what counts
    expect(seenIn(played(rest(show, toB(), blank), { mode }))).toEqual(['a', 'a goal', 'black'])
    // and a light that goes on a sample before is asked for there
    const { pause, ...others } = rest()
    const early = { ...others, pause: { ...pause, on: { 'timer:rest': go('off', show, start('t', 0.05)) } },
      off: { on: { 'timer:t': go('on', toB()) } } }
    expect(seenIn(played(early, { mode })).slice(0, 5)).toEqual(['a', 'a goal', 'black', 'a goal', 'b'])
  })
})

describe.each(MODES)('the first sample, in %s presentation', (mode) => {
  it('shows nothing of a place that the agent leaves at once', () => {
    for (const [type, transition] of WAYS) {
      // what a transition or the task holds the agent with belongs to the new place, and comes behind the black
      for (const more of [[], [stop], [beginTrial, show]]) {
        const seen = seenIn(played({ s: { entry: [toB(transition), ...more] } }, { mode, seconds: 1 }))
        expect([type, ...seen.slice(0, 2)]).toEqual([type, 'black', type === 'blank' ? '#404040' : 'b'])
      }
    }
    expect(seenIn(played({ s: { entry: [teleport('door'), stop] } }, { mode, seconds: 1 }))).toEqual(['black', 'a'])
    expect(seenIn(played({ s: { entry: [toB(), blank] } }, { mode, seconds: 1 }))).toEqual(['black'])
  })

  it('shows the first place if the agent stays there', () => {
    const { frames } = played({ s: { entry: [beginTrial], on: { 'enter:goal': stay(teleport('start')) } } }, { mode })
    expect([frames[0]!.shows, new Set(frames.map(({ shows }) => shows)).has('black')]).toEqual(['a', false])
  })
})

describe.each(MODES)('a fade while the display is black, in %s presentation', (mode) => {
  const by = { source: 'operator' } as const
  /** Goes to b by a fade of one second at half a second, and does something else before or after it. */
  const fading = (before: Action[], after: Action[], color?: string) => ({
    s: { entry: [start('go', 0.5)], on: { 'timer:go': go('t', ...before, toB(fade(1, color)), ...after) } },
    t: { entry: [start('on', 0.2)], on: { 'timer:on': stay(show) } },
  })

  it('begins in black, or goes on in it: what the agent has left does not light up again', () => {
    // the world is to be seen again 200 ms after it was left, while half of the fade is still to come
    for (const states of [fading([blank], []), fading([], [blank])]) {
      const { frames } = played(states, { mode, walk: undefined, seconds: 2 })
      expect(seenIn({ frames })).toEqual(['a', 'black', 'b'])
      expect(frames.find(({ shows }) => shows === 'b')!.at).toBeGreaterThanOrEqual(20)
    }
    // out of black into the colour of the fade, and then out of that
    const seen = seenIn(played(fading([blank], [], '#ffffff'), { mode, walk: undefined, seconds: 2 }))
    const colours = seen.slice(2, -1)
    expect([seen[0], seen[1], seen.at(-1)]).toEqual(['a', 'black', 'b'])
    expect(colours.length).toBeGreaterThan(3)
    expect(colours).toEqual([...colours].sort())
    expect(colours.every(one => one.startsWith('#'))).toBe(true)
  })

  it('and so it is if it is an operator who blanks the display for a moment', () => {
    const states = { s: { entry: [start('go', 0.5)], on: { 'timer:go': stay(toB(fade(1, '#204060'))) } } }
    /** What is seen besides the colour if they blank it after each of these samples, and show it two later. */
    const shown = (...off: number[]) => {
      const { frames } = film(compiled(machine(states), facts), corridors(), 'a', {
        mode, seconds: 2, meanwhile(core, seq) {
          if (off.includes(seq)) void core.perform(blank, by)
          if (off.includes(seq - 2)) void core.perform(show, by)
        },
      })
      return seenIn({ frames: frames.filter(({ shows }) => !shows.startsWith('#')) })
    }
    // the fade begins at sample 10 and covers the old world until sample 20
    for (const off of [[13], [12, 16]]) expect(shown(...off)).toEqual(['a', 'black', 'b'])
    expect(shown(22)).toEqual(['a', 'b', 'black', 'b'])
    // a moment that is over before the fade begins has nothing to do with it
    const { frames } = played({
      s: { entry: [start('off', 0.1), start('go', 0.5)], on: {
        'timer:off': stay(blank, start('on', 0.1)), 'timer:on': stay(show), 'timer:go': stay(toB(fade(1))) } },
    }, { mode, walk: undefined, seconds: 2 })
    expect(frames.filter(({ at, shows }) => at >= 11 && at < 19 && shows !== 'a')).toEqual([])
  })
})

it('what the task blanks after it has moved the agent is black from the next pose on only', () => {
  // The one exception from the rule that a frame which shows a sample shows all that the task did at it
  for (const [actions, late] of [
    [[blank, teleport('start')], 0], [[teleport('start'), blank], 1], [[toB(), blank], 1], [[toB(fade(1)), blank], 1],
  ] as const) {
    const { frames, after } = played({ run: { on: { 'enter:goal': go('dark', ...actions) } }, dark: {} })
    const done = after.findIndex(({ epoch }) => epoch > 0)
    expect([actions, frames.find(({ shows }) => shows === 'black')!.at - done]).toEqual([actions, late])
  }
})

const text = (value: unknown) => JSON.stringify(value)

describe('no light falls on what the agent has left', () => {
  it.each(MODES)('in random tasks with several worlds, in %s presentation', (mode) => {
    const X = { a: 0, b: 500, c: 1000 }
    const met = { lit: 0, black: 0, moves: 0 }
    for (let seed = 0; seed < 600; seed++) {
      const random = createRandom(seed), { task, worlds, initialWorld } = randomCase(random, false)
      const program = compileTask(task, { worlds, initialWorld }).task
      const lands = Object.fromEntries(Object.entries(X).map(([id, x]) => [id, world(x, {
        Z: box(x, 0), x: box(x - 10, -15), y: box(x + 10, 15),
      })]))
      const walk = (): [number, number] => [5 * random.next() - 2.5, 5 * random.next() - 2.5]
      const shown = film(program, lands, initialWorld, { mode, hz: random.pick([20, 50]), seconds: 6, walk })
      expect(strayLight(shown), `session ${seed}: ${text(task)}`).toEqual([])
      for (const { shows } of shown.frames) met[shows === 'black' ? 'black' : 'lit']++
      met.moves += shown.core.epoch
    }
    expect(met.lit).toBeGreaterThan(5000)
    expect(met.black).toBeGreaterThan(5000)
    expect(met.moves).toBeGreaterThan(3000)
  })

  describe('in any task and with any rule of the scene designer', () => {
    const place = (x: number): World => ({
      fall: 'none', spawns: { start: { position: [x, 0, 0] } }, objects: [],
      zones: { left: box(x - 30, -20), right: box(x + 30, -20), ahead: box(x, -40) },
    })
    const file = (task: Task): ExperimentFile => ({
      format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'a',
      worlds: { a: place(0), b: place(500) }, task: structuredClone(task),
    })
    /** Runs from zone to zone at 120 cm/s, whatever the task makes of it. */
    const runner = ({ worlds }: ExperimentFile): Filming['walk'] => {
      let next = 0
      return ({ world: here, x, z }) => {
        const zones = Object.values(worlds[here]!.zones!), [toX, , toZ] = zones[next % zones.length]!.position
        const far = Math.hypot(toX - x, toZ - z), step = far < 6 ? 1 : 6 / far
        if (far < 6) next++
        return [(z - toZ) * step, (x - toX) * step] // looking down -z
      }
    }
    // "Free running" has no trials and never blanks the display
    const starters = startersFor(place(0), 7).flatMap(({ id, task }): Array<[Id, Task]> =>
      (task && id !== 'free' ? [[id, task]] : []))
    const conditions = (task: Task): Condition[] => [
      { kind: 'zone', zone: 'ahead', edge: 'enter' }, { kind: 'trials', count: 1 }, { kind: 'rewards', count: 1 },
      { kind: 'row', count: 1, outcomes: outcomesOf(task) }, { kind: 'time', seconds: 2, wait: true },
      { kind: 'last', count: 1, inLast: 2, outcomes: outcomesOf(task), among: null },
      { kind: 'time', seconds: 1.5, wait: false },
    ]
    const rulesFor = (task: Task, transition: Switch['transition']): Array<[string, Rule[]]> => {
      const arrival = { spawn: null, transition }
      const thereAndBack = (when: Condition): Rule[] => [
        { kind: 'rule', from: 'a', to: 'b', when, ...arrival }, { kind: 'rule', from: 'b', to: 'a', when, ...arrival },
      ]
      const blocks = Array.from({ length: 40 }, (_, i) => ({ id: `block${i}`, trials: 1, world: i % 2 ? 'a' : 'b' }))
      return [
        ...conditions(task).map((when): [string, Rule[]] => [text(when), thereAndBack(when)]),
        ['by chance', [{ kind: 'chance', worlds: ['a', 'b'], weights: null, ...arrival }]],
        ['in blocks', [{ kind: 'blocks', blocks, ...arrival }]],
      ]
    }

    it.each(starters)('%s', (_id, task) => {
      const together = new Set<string>()
      for (const [type, transition] of WAYS) for (const [name, rules] of rulesFor(task, transition)) {
        const written = file(task)
        for (const rule of rules) {
          expect(ruleProblem(written, rule)).toBeNull()
          writeRule({ file: written } as Parameters<typeof writeRule>[0], rule, 3)
        }
        const { task: program, diagnostics } = compileTask(written.task!, written)
        expect(diagnostics.filter(({ severity }) => severity === 'error')).toEqual([])
        for (const mode of MODES) {
          const places = { a: world(0, written.worlds.a!.zones), b: world(500, written.worlds.b!.zones) }
          const shown = film(program, places, written.initialWorld, { mode, seconds: 20, walk: runner(written) })
          expect(strayLight(shown), `${name}, ${type}`).toEqual([])
          const { epoch, engine } = shown.core
          expect([name, type, engine.ended, epoch > 6]).toEqual([name, type, null, true])
          // whether the light went on at a sample at which the agent was moved
          const { after } = shown
          const isTogether = after.some(({ epoch: now, isLit }, i) =>
            i > 0 && isLit && !after[i - 1]!.isLit && now > after[i - 1]!.epoch)
          if (isTogether) together.add(name)
        }
      }
      // these two do both at one sample, whatever the task is: they change the world as the next trial begins
      expect([...together]).toEqual(expect.arrayContaining(['by chance', 'in blocks']))
    })
  })
})

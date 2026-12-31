// A change of worlds around an agent that stays where it is ("keep": "pose" of switchWorld), from the samples to the
// frames: the real worlds and mover (Rapier), the task on them, and the presentation of the render host on what the
// motion worker posts to it (experimentHarness.ts). An agent that runs on must not notice more of it than the other
// world: its way is that of one around which nothing changes, sample by sample, and so is the picture, frame by
// frame, in both display modes. And where it has no room in the other world it is put on the spawn.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import type { Action, ExperimentFile, Id, SceneNode, State, SwitchWorld, World } from '../../../src/experiment/types.ts'
import type { Sample } from '../../../src/protocol/linkTypes.ts'
import { createPresentation } from '../../../src/render/index.ts'
import type { DisplayMode } from '../../../src/render/index.ts'
import { goTo, machine, start, stay, teleport } from '../task/harness.ts'
import { alone, initOf, posesOf, randomWalk, straight } from './experimentHarness.ts'
import type { Alone } from './experimentHarness.ts'

beforeAll(async () => { await RAPIER.init() })

/** A corridor along z, 4 m long and by default 10 cm wide, and what else stands in it. */
const corridor = (more: SceneNode[] = [], { fall = 'none', width = 10 }: { fall?: World['fall'], width?: number } = {}): World => {
  const x = width / 2 + 0.5
  return {
    fall,
    objects: [
      { type: 'box', id: 'floor', size: [width + 2, 1, 420], position: [0, -0.5, -100] },
      { type: 'wall', id: 'left', from: [-x, 110], to: [-x, -310], height: 8 },
      { type: 'wall', id: 'right', from: [x, -310], to: [x, 110], height: 8 },
      { type: 'wall', id: 'near', from: [x, 109.5], to: [-x, 109.5], height: 8 },
      { type: 'wall', id: 'far', from: [-x, -309.5], to: [x, -309.5], height: 8 }, ...more,
    ],
    spawns: {
      start: { position: [0, 0, 100] }, side: { position: [2, 0, 60], heading: 90 }, near: { position: [0, 0, 3] },
    },
    zones: { gate: { position: [0, 4, 0], size: [10, 8, 20] } },
  }
}
const experiment = (worlds: Record<Id, World>, states: Record<Id, State>): ExperimentFile => ({
  format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, worlds, initialWorld: 'a',
  task: machine(states),
})
const inPlace = (world: Id, more: Partial<SwitchWorld> = {}): Action => goTo({ world, keep: 'pose', ...more })

/** Every half second from the one of two like worlds into the other, or never. */
function turning(transition: SwitchWorld['transition'] | null, width = 80): ExperimentFile {
  const to = (world: Id) => (transition ? [inPlace(world, { transition })] : [])
  return experiment({ a: corridor([], { width }), b: corridor([], { width }) }, {
    a: { entry: [start('t', 0.5)], on: { 'timer:t': [{ do: to('b'), goto: 'b' }] } },
    b: { entry: [start('t', 0.5)], on: { 'timer:t': [{ do: to('a'), goto: 'a' }] } },
  })
}
/** Six seconds of an animal that runs at 30 to 50 cm/s in wide bends, off all walls; twice a sample is lost. */
function running(periodUs: number): Sample[] {
  let seq = -1, t = 1_000_000
  return Array.from({ length: Math.round(6e6 / periodUs) - 3 }, (_, i) => {
    const gap = i === 40 ? 1 : i === 81 ? 2 : 0, dt_us = periodUs * (1 + gap)
    seq += 1 + gap
    t += dt_us
    const seconds = t / 1e6 - 1, d: Sample['d'] = [(40 + 10 * Math.sin(3 * seconds)) * dt_us / 1e6, 0,
      0.6 * Math.cos(2 * seconds) * dt_us / 1e6]
    return { seq, t_dev_us: t, dt_us, gap, raw: [0, 0, 0, 0], flags: 0, d }
  })
}

describe('the way of an agent that keeps its place', () => {
  const both = (samples: readonly Sample[], width?: number) => [{ type: 'cut' } as const, null].map((how) =>
    posesOf(alone(initOf(turning(how, width)), samples).said)) as [Pose[], Pose[]]
  type Pose = ReturnType<typeof posesOf>[number]

  it.each([50_000, 4000])('is that of one around which nothing changes: a sample every %i us', (periodUs) => {
    const [with_, without] = both(running(periodUs))
    expect(new Set(with_.map(({ world }) => world))).toEqual(new Set(['a', 'b']))
    expect(with_.at(-1)!.epoch).toBeGreaterThan(8)
    const way = (poses: Pose[]) => poses.map(({ seq, x, z, yaw, contact }) => [seq, x, z, yaw, contact])
    expect(way(with_)).toEqual(way(without))
    // the feet are put on the floor again, which is the same to the last digits of a single-precision number
    for (const { feet_y } of with_) expect(Math.abs(feet_y)).toBeLessThan(1e-6)
  })

  it('is so along walls as well, but for the last digits of a slide', () => {
    const samples = randomWalk(300, { seed: 5, stride: 1.2 }), [with_, without] = both(samples, 10)
    expect(with_.filter(({ contact }) => contact).length).toBeGreaterThan(50)
    const off = with_.map(({ x, z }, i) => Math.hypot(x - without[i]!.x, z - without[i]!.z))
    expect(Math.max(...off)).toBeLessThan(0.02)
    expect(with_.map(({ yaw }) => yaw)).toEqual(without.map(({ yaw }) => yaw))
  })

  it('goes through a gate that opens before it, and ends at one that stays', () => {
    const leaf: SceneNode = { type: 'box', id: 'leaf', size: [10, 8, 1], position: [0, 4, 0] }
    const worlds = { a: corridor([leaf]), b: corridor() }
    const gate = (...actions: Action[]) => experiment(worlds, {
      s: { on: { 'enter:gate': stay(start('t', 1)), 'timer:t': stay(...actions) } },
    })
    const samples = straight(220, 1) // 50 cm/s
    const ends = (file: ExperimentFile) => posesOf(alone(initOf(file), samples).said).at(-1)!
    expect(ends(gate())).toMatchObject({ world: 'a', contact: true })
    expect(ends(gate()).z).toBeCloseTo(1.02, 1)
    expect(ends(gate(inPlace('b'))).world).toBe('b')
    expect(ends(gate(inPlace('b'))).z).toBeLessThan(-40)
  })
})

describe('an agent without room in the other world', () => {
  const leaf: SceneNode = { type: 'box', id: 'leaf', size: [10, 8, 1], position: [0, 4, 0] }
  /** Closes the gate at a sample, on an agent that runs 1 cm in each; and what is said of it. */
  const closing = (seconds: number, more: Partial<SwitchWorld> = {}, closed = corridor([leaf])) => {
    const file = experiment({ a: corridor(), b: closed }, {
      s: { entry: [start('t', seconds)], on: { 'timer:t': stay(inPlace('b', more)) } },
    })
    const { said } = alone(initOf(file), straight(130, 1))
    const event = said.flatMap((one) => ('event' in one && one.event.kind === 'world_switch' ? [one.event] : []))[0]!
    const [last, first] = [event.seq, event.seq + 1].map((seq) => posesOf(said).find((pose) => pose.seq === seq)!)
    return { spawn: event.spawn, last: last!, first: first! }
  }

  it('goes to the spawn, and the record names it only then', () => {
    // after 100 samples of 1 cm it is where the leaf comes, after 96 before it
    const caught = closing(1.98), clear = closing(1.9)
    expect([caught.last.z, clear.last.z].map((z) => Math.round(z) + 0)).toEqual([0, 4])
    expect(caught.spawn).toBe('start')
    expect(caught.first).toMatchObject({ world: 'b', epoch: 1, x: 0, z: 99 })
    expect(clear.spawn).toBeUndefined()
    expect(clear.first).toMatchObject({ world: 'b', epoch: 1 })
    expect(clear.first.z).toBeCloseTo(clear.last.z - 1, 6)
    // or to that which the action names, and there it looks where that looks
    const side = closing(1.98, { spawn: 'side' })
    expect(side.spawn).toBe('side')
    expect(side.first.yaw).toBeCloseTo(Math.PI / 2, 9)
  })

  it('has its feet on the floor of the other world at once, and falls where that is lower and it can', () => {
    const lowered = (by: number, fall: World['fall']) => {
      const world = corridor([], { fall })
      world.objects = world.objects.map((node) =>
        (node.id === 'floor' && 'position' in node ? { ...node, position: [0, -0.5 - by, -100] } : node))
      world.spawns = { start: { position: [0, -by, 100] } }
      return closing(1, {}, world)
    }
    for (const fall of ['none', 'gravity'] as const) {
      expect(lowered(0.2, fall).spawn).toBeUndefined()
      expect(lowered(0.2, fall).first.feet_y).toBeCloseTo(-0.2, 5)
      expect(lowered(-0.2, fall).first.feet_y).toBeCloseTo(0.2, 5)
    }
    // deeper there is no floor for one that cannot fall; one that can begins to fall from where it was
    expect(lowered(3, 'none').spawn).toBe('start')
    const falling = lowered(3, 'gravity')
    expect(falling.spawn).toBeUndefined()
    expect(falling.first).toMatchObject({ airborne: true })
    expect(falling.first.feet_y).toBeCloseTo(-981 * 0.02 * 0.02, 3)
  })

  it('is judged in the same way every time, by the samples alone', () => {
    const file = experiment({ a: corridor(), b: corridor([leaf]) }, {
      s: { entry: [start('t', 0.3)], on: { 'timer:t': [{ do: [inPlace('b', { spawn: 'near' })], goto: 'back' }] } },
      back: { entry: [start('t', 0.3)], on: { 'timer:t': [{ do: [inPlace('a'), teleport('near')], goto: 's' }] } },
    })
    // to and fro at random near the gate, so that it is caught now and then
    const random = createSplitMix64(3)
    const samples = straight(1000, 0).map((sample): Sample =>
      ({ ...sample, d: [random.uniform(-1.5, 1.5), random.uniform(-0.3, 0.3), 0] }))
    const [one, two] = [1, 2].map(() => JSON.stringify(alone(initOf(file), samples).said))
    expect(one).toBe(two)
    const told = one!.match(/"kind":"world_switch"[^}]*/g)!
    expect(told.filter((text) => text.includes('spawn')).length).toBeGreaterThan(3)
    expect(told.filter((text) => !text.includes('spawn')).length).toBeGreaterThan(3)
  })
})

// ---- the picture ----

interface Frame { x: number, z: number, yaw: number, world: string, share: number, us: number, seq: number, epoch: number }

/**
 * The frames of a display on what the motion worker posts, each sample a little late by chance: what a frame shows is
 * the presentation's (src/render/presentation.ts).
 */
function framesOf({ host }: Alone, mode: DisplayMode, samplePeriodUs: number, hz: number): Frame[] {
  const screen = createPresentation({ mode, samplePeriodUs }), random = createSplitMix64(9), frames: Frame[] = []
  screen.startIn('a')
  let drawn = 0
  const drawUntil = (ms: number) => {
    for (; drawn * (1000 / hz) < ms; drawn++) {
      const { pose, world, colorShare } = screen.frame(drawn * (1000 / hz))
      if (!pose) continue
      const { x, z, yaw, t_dev_us: us, seq_shown: seq, epoch } = pose
      frames.push({ x, z, yaw, world: world!, share: colorShare, us, seq, epoch })
    }
  }
  for (const message of host) {
    if (message.type === 'render_state') screen.change(message.change)
    else if (message.type === 'pose') {
      const ms = message.pose.t_dev_us / 1000 + random.uniform(0, 0.3)
      drawUntil(ms)
      screen.push(message.pose, ms)
    }
  }
  return frames
}

/** Displays whose frames come at every moment between two samples, sooner or later. */
const SHOWN = [50_000, 4000].flatMap((periodUs) => (['latest', 'smooth'] as const)
  .flatMap((mode) => [61, 143].map((hz) => ({ periodUs, mode, hz }))))

describe('the picture of an agent that keeps its place', () => {
  it.each(SHOWN)('goes on through a cut as if nothing had changed: $mode, every $periodUs us, $hz Hz',
    ({ periodUs, mode, hz }) => {
      const samples = running(periodUs)
      const [with_, without] = [{ type: 'cut' } as const, null].map((how) =>
        framesOf(alone(initOf(turning(how)), samples), mode, periodUs, hz)) as [Frame[], Frame[]]
      const place = ({ x, z, yaw, us }: Frame) => [x, z, yaw, us]
      expect(with_.map(place)).toEqual(without.map(place))
      // it is about something: it runs, and every half second the world is another one
      const changes = with_.flatMap(({ world, us }, i) => (i && world !== with_[i - 1]!.world ? [us] : []))
      expect(changes.length).toBeGreaterThan(8)
      if (mode === 'smooth') {
        const still = with_.filter((frame, i) => i && frame.us > with_[i - 1]!.us && frame.z === with_[i - 1]!.z
          && frame.x === with_[i - 1]!.x)
        expect(still).toEqual([])
      }
    })

  it.each(SHOWN)('goes on under a fade, in the old world until the colour has covered it: $mode, every $periodUs us, $hz Hz',
    ({ periodUs, mode, hz }) => {
      const samples = running(periodUs), how = { type: 'fade', duration: 0.4, motion: 'continue' } as const
      const run = alone(initOf(turning(how)), samples)
      const [with_, without] = [run, alone(initOf(turning(null)), samples)].map((one) =>
        framesOf(one, mode, periodUs, hz)) as [Frame[], Frame[]]
      const place = ({ x, z, yaw }: Frame) => [x, z, yaw]
      expect(with_.map(place)).toEqual(without.map(place))
      const switches = run.said.flatMap((one) =>
        ('event' in one && one.event.kind === 'world_switch' ? [one.event] : []))
      expect(switches.length).toBeGreaterThan(8)
      let halves = 0
      for (const { t_dev_us, from, to } of switches) {
        for (const { us, world, share } of with_) {
          const part = (us - t_dev_us) / 200_000
          if (part < 0 || part > 2) continue
          // With a half that ends between two samples the colour holds, whichever world is under it
          if (Math.abs(part - 1) > 1e-9) expect(world).toBe(part < 1 ? from : to)
          if (part > 0 && part < 1) halves++
          expect(share).toBeCloseTo(part <= 1 ? part : 2 - part, 6)
        }
      }
      expect(halves).toBeGreaterThan(20)
    })

  it('shows the way through a gate that has opened in the world in which it is open', () => {
    const leaf: SceneNode = { type: 'box', id: 'leaf', size: [10, 8, 1], position: [0, 4, 0] }
    const file = experiment({ a: corridor([leaf]), b: corridor() }, {
      s: { on: { 'enter:gate': stay(start('t', 0.5)), 'timer:t': stay(inPlace('b')) } },
    })
    const samples = straight(90, 3).map((sample, i) => ({ ...sample, t_dev_us: 50_000 * i, dt_us: 50_000 }))
    const run = alone(initOf(file), samples)
    const { seq } = run.said.flatMap((one) =>
      ('event' in one && one.event.kind === 'world_switch' ? [one.event] : []))[0]!
    for (const mode of ['latest', 'smooth'] as const) {
      const frames = framesOf(run, mode, 50_000, 144)
      // In the closed world the middle of its body stays 1 cm before the gate's middle, also between two samples
      for (const { world, z } of frames) if (world === 'a') expect(z).toBeGreaterThan(1)
      const first = frames.find(({ world }) => world === 'b')!
      // A smooth picture is in the open world from the sample at which that opened, and drawn between it and the next
      expect([first.seq, first.epoch]).toEqual(mode === 'latest' ? [seq + 1, 1] : [seq, 1])
    }
  })
})

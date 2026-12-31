// The mouse at the window of the stimulus (src/rehearsal/mouseLook.ts), in virtual time: what is drawn in each frame of a rehearsal of v1, with
// the link, the core, the witness and the presentation of the program and a ball as the runtime has it (./rehearsalHarness.ts); and by hand
// what that does not come to. In the real program: test/e2e/mouse.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import type { ExperimentFile, SceneNode, Task } from '../../../src/experiment/types.ts'
import type { ToRenderHost } from '../../../src/motion/port.ts'
import { createAtTheBall } from '../../../src/rehearsal/atTheBall.ts'
import { createMouseLook } from '../../../src/rehearsal/mouseLook.ts'
import type { DisplayMode } from '../../../src/render/index.ts'
import { createPresentation } from '../../../src/render/presentation.ts'
import { rehearse } from './rehearsalHarness.ts'
import type { RehearsalOptions } from './rehearsalHarness.ts'

beforeAll(() => RAPIER.init())

const STILL = { forward: 0, left: 0, turn: 0 }, AHEAD = { ...STILL, forward: 1 }

/** A hall whose far end puts the animal back to the start, where it looks to the left */
function hall(objects: SceneNode[] = [], more: Partial<Task> = {}): ExperimentFile {
  const task: Task = {
    variables: {}, stateMachine: { initial: 'run', states: { run: { on: { 'enter:goal': [{ do: [{ teleport: 'start' }], goto: 'run' }] } } } }, ...more,
  }
  return {
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'hall', task,
    worlds: { hall: {
      fall: 'none', objects: [{ type: 'box', id: 'floor', size: [60, 1, 100], position: [0, -0.5, 0] }, ...objects],
      spawns: { start: { position: [0, 0, 20], heading: 90 } }, zones: { goal: { position: [0, 2, -20], size: [60, 4, 6] } },
    } },
  } as ExperimentFile
}

/** A person at the window of a rehearsal, and what every frame shows them, 60 times a second */
function person(file: ExperimentFile, mode: DisplayMode = 'smooth', options: RehearsalOptions = {}) {
  const rehearsal = rehearse(file, options), look = createMouseLook(rehearsal.now)
  const presentation = createPresentation({ mode, samplePeriodUs: 1000 * (options.periodMs ?? 50) })
  const frames: Array<{ at: number, heading: number, pose: number, epoch: number }> = []
  let read = 0
  function draw(): boolean {
    for (; read < rehearsal.host.length; read++) {
      const message = rehearsal.host[read]!
      if (message.type === 'render_state') presentation.change(message.change)
      if (message.type !== 'pose') continue
      if (message.turned) look.heard(message.turned)
      presentation.push(message.pose, rehearsal.now())
    }
    if (rehearsal.now() < (frames.length + 1) * 1000 / 60) return false
    const { pose } = presentation.frame(rehearsal.now())
    const heading = pose ? look.heading({ yaw: pose.yaw, seq: pose.seq_before, alpha: pose.alpha }) : 0
    frames.push({ at: rehearsal.now(), heading, pose: pose?.yaw ?? 0, epoch: pose?.epoch ?? 0 })
    return false
  }
  return {
    rehearsal, look, frames,
    run: (seconds: number) => rehearsal.run(seconds, draw),
    /** The mouse has turned by so much, and the ball is told */
    turn(angle: number, parts = STILL): void {
      look.turn(angle)
      rehearsal.keys({ ...parts, look: look.total })
    },
    /** The frames from now on */
    since() {
      const { length } = frames
      return () => frames.slice(length)
    },
  }
}

describe.each<[DisplayMode, number]>([['smooth', 50], ['latest', 50], ['smooth', 4]])('the picture, %s with a sample every %d ms', (mode, periodMs) => {
  it('is in every frame where the mouse has turned to, however fast, and so is the animal in the end', () => {
    const { run, turn, look, frames, rehearsal } = person(hall(), mode, { periodMs }), random = createSplitMix64(7)
    run(0.5)
    const from = frames.at(-1)!.heading
    let most = 0
    for (let i = 0; i < 200; i++) {
      if (random.below(10) < 6) turn(random.uniform(-1.4, 1.6))
      run(1 / 60)
      most = Math.max(most, Math.abs(frames.at(-1)!.heading - from - look.total))
    }
    expect(Math.abs(look.total)).toBeGreaterThan(1)
    expect(most).toBeLessThan(1e-9)
    run(0.3)
    expect(frames.at(-1)!.pose - from).toBeCloseTo(look.total, 9)
    expect(rehearsal.poses().at(-1)!.yaw - from).toBeCloseTo(look.total, 9)
    // Nothing is added to the heading of the pose any more
    expect(frames.at(-1)!.heading).toBe(frames.at(-1)!.pose)
    expect(rehearsal.wrong).toEqual([])
  })
})

describe('the picture', () => {
  it('goes to the heading of a new place at once, and with the mouse from there on', () => {
    const { run, turn, frames, rehearsal, since } = person(hall())
    run(0.3)
    turn(-Math.PI / 2, AHEAD) // it looks down the hall now, and runs
    const later = since(), epoch = () => rehearsal.poses().at(-1)!.epoch
    while (epoch() === 0) {
      rehearsal.keys({ ...AHEAD, look: -Math.PI / 2 })
      run(0.02)
    }
    rehearsal.keys({ ...STILL, look: -Math.PI / 2 })
    run(0.2)
    const there = later().filter(frame => frame.epoch === 1)
    expect(there.length).toBeGreaterThan(5)
    for (const { heading } of there) expect(heading).toBeCloseTo(Math.PI / 2, 9)
    // Also while the mouse is on its way: what the ball has not turned yet comes on top
    turn(0.4)
    run(0.01)
    rehearsal.ask({ teleport: 'start' })
    run(0.5)
    expect([frames.at(-1)!.epoch, frames.at(-1)!.heading]).toEqual([2, expect.closeTo(Math.PI / 2 + 0.4, 9)])
    const onTheWay = later().filter(frame => frame.epoch === 1).slice(there.length + 1)
    for (const { heading } of onTheWay) expect(heading).toBeCloseTo(Math.PI / 2 + 0.4, 9)
  })

  it('stands while the animal is held, and turns again when it is let go, without a jump', () => {
    const { run, turn, rehearsal, since, frames } = person(hall())
    run(0.3)
    rehearsal.ask({ freeze: true })
    run(0.3)
    const held = since(), from = frames.at(-1)!.heading
    for (let i = 0; i < 30; i++) {
      turn(0.05)
      run(1 / 60)
    }
    expect(new Set(held().map(({ heading }) => heading))).toEqual(new Set([from]))
    const later = since()
    rehearsal.ask({ freeze: false })
    for (let i = 0; i < 30; i++) {
      turn(0.02)
      run(1 / 60)
    }
    run(0.4)
    const headings = [from, ...later().map(({ heading }) => heading)], jumps = headings.slice(1).map((heading, i) => heading - headings[i]!)
    expect(Math.max(...jumps)).toBeLessThan(0.05)
    expect(Math.min(...jumps)).toBeGreaterThan(-1e-9)
    expect(frames.at(-1)!.heading).toBe(frames.at(-1)!.pose)
    expect(frames.at(-1)!.heading - from).toBeGreaterThan(0.4)
  })

  it('is that of the poses while the walker or a key moves the animal, and goes on from there with the mouse', () => {
    const { run, turn, rehearsal, frames, since } = person(hall())
    rehearsal.keys({ ...STILL, turn: 1 })
    run(0.5)
    rehearsal.keys(STILL)
    rehearsal.walk(true)
    run(3)
    expect(new Set(frames.map(({ pose }) => pose)).size).toBeGreaterThan(20)
    expect(frames.every(({ heading, pose }) => heading === pose)).toBe(true)
    const later = since(), from = frames.at(-1)!.heading
    turn(0.3)
    run(1 / 60)
    expect(later()[0]!.heading - from).toBeCloseTo(0.3, 1)
    run(1) // the walker had turned a little on its own, before it heard
    expect([rehearsal.driver, frames.at(-1)!.heading]).toEqual(['keys', frames.at(-1)!.pose])
  })

  it('turns with an arrow in every frame at the full speed of the ball', () => {
    const { run, look, rehearsal, frames, since } = person(hall())
    run(0.3)
    const later = since(), from = frames.at(-1)!.heading
    look.spin(1)
    for (let i = 0; i < 60; i++) {
      run(1 / 60)
      rehearsal.keys({ ...STILL, look: look.total })
    }
    look.spin(0)
    rehearsal.keys({ ...STILL, look: look.total })
    run(0.3)
    const turned = later().map(({ heading }) => heading - from), steps = turned.slice(1, 60).map((heading, i) => heading - turned[i]!)
    for (const step of steps) expect((step * 180 / Math.PI) * 60).toBeCloseTo(120, -1)
    expect([turned.at(-1), frames.at(-1)!.heading]).toEqual([expect.closeTo(2 * Math.PI / 3, 1), frames.at(-1)!.pose])
  })
})

it('no wall keeps an animal from turning, also not while it runs against it', () => {
  const { run, turn, rehearsal } = person(hall([{ type: 'wall', id: 'wall', from: [-1, 0], to: [-1, 40], height: 10 }]))
  run(0.3)
  const before = rehearsal.poses().at(-1)!
  for (const angle of [0.01, 0.7, -1.3]) {
    turn(angle, { ...AHEAD, left: 0 })
    run(0.1)
  }
  expect(rehearsal.poses().at(-1)!.yaw - before.yaw).toBeCloseTo(0.01 + 0.7 - 1.3, 9)
})

describe('without a word of the ball', () => {
  it('nothing but the poses turns the picture: a session never says one', () => {
    const look = createMouseLook(() => 0)
    look.turn(1)
    look.spin(1)
    expect([look.heading({ yaw: 0.25, seq: 7 }), look.total]).toEqual([0.25, 0])
  })

  it('nor does the motion worker say one before the runtime has said that this is a rehearsal', () => {
    const { withTurn, rehearsal } = createAtTheBall({ postMessage() {}, onmessage: null }, () => null, () => 0)
    const pose: ToRenderHost = { type: 'pose', pose: { seq: 1, epoch: 0, t_dev_us: 50_000, x: 0, feetY: 0, z: 0, yaw: 0 } }
    expect(withTurn(pose)).toBe(pose)
    rehearsal.isOne()
    expect(withTurn(pose)).toHaveProperty('turned')
  })

  it('that it has turned, the picture goes back in a glide once the mouse rests: so it is with a rig that has no sensor for it', () => {
    let time = 0
    const look = createMouseLook(() => time), headings: number[] = []
    look.heard({ seq: 1, turned: 0, rolled: 0, gain: 1 })
    look.turn(0.5)
    for (; time < 1000; time += 16) headings.push(look.heading({ yaw: 0, seq: 1 }))
    expect(headings.slice(0, 15).every(heading => heading === 0.5)).toBe(true)
    const steps = headings.slice(1).map((heading, i) => heading - headings[i]!)
    expect([headings.at(-1), Math.max(...steps)]).toEqual([0, 0])
    expect(Math.min(...steps)).toBeGreaterThan(-0.15)
  })
})

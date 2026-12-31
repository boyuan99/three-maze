// A walk through an experiment in which a setting holds the side of a zone (Zone.edges) and counts from the next
// trial on (Setting.applies): the zone moves for the animal, for whoever leads it, in the picture and in a replay.
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompileResult } from '../../../../src/compiler/ir.ts'
import { readWalk } from '../../../../src/designer/walk/reading.ts'
import type { WalkSession } from '../../../../src/designer/walk/session.ts'
import { createStage } from '../../../../src/designer/walk/stage.ts'
import { createWalker } from '../../../../src/designer/walk/walker.ts'
import type { Setting, Task } from '../../../../src/experiment/types.ts'
import { box, compiled, DEFAULT_RIG, go, hall, page, PERIOD_S, RAPIER, replay, said, walk, waysOf } from './fixture.ts'

beforeAll(() => RAPIER.init())

/** The goal begins 20 cm ahead, or where the setting has it; at the start again after each trial. */
function experiment(applies: Setting['applies'] = 'nextTrial'): CompileResult {
  const task: Task = {
    variables: { goalCm: { initial: 20, setting: { label: 'Goal at', unit: 'cm', min: 5, max: 25, applies } } },
    stateMachine: {
      initial: 'run',
      states: {
        run: { entry: [{ trial: 'start' }], on: { 'enter:goal': [{ do: [{ trial: { end: 'there' } }, { teleport: 'start' }], goto: 'pause' }] } },
        pause: { entry: [{ timer: { start: 'pause', durationMs: 250 } }], on: { 'timer:pause': [{ goto: 'run' }] } },
      },
    },
  }
  return compiled({
    ...hall({ zones: { goal: { ...box([0, 5, -24], [20, 10, 8]), edges: { '+z': { var: 'goalCm', times: -1 } } } } }, task), version: '1.1',
  })
}
/** The front of the goal, as the world of the walk has it now. */
function front({ bodies, world }: WalkSession): number {
  const { position, size } = bodies[world]!.world.zones.goal!
  return position[2] + size[2] / 2
}
/** Runs straight on until the trial is over, and says at which z it was then. */
function farthest(session: WalkSession, already = session.trials.length): number {
  let z = 0
  for (let i = 0; i < 200 && session.trials.length === already; i++) z = Math.min(z, session.step([1, 0, 0]).pose.z)
  return z
}

describe('a goal that a setting moves, in a walk', () => {
  it('stands there from the next trial on, and the reading and the list say so', async () => {
    const session = walk(experiment())
    go(session, 0.2, 20)
    expect(await session.perform({ set: { goalCm: 10 } })).toBeNull()
    expect([front(session), readWalk(session).variables.goalCm, readWalk(session).waits]).toEqual([-20, 20, { goalCm: 10 }])
    expect(said(session).at(-1)).toBe('Set Goal at to 10 cm from the next trial on')
    go(session, 0.75, 20) // over the line that is set, which does not count yet
    expect(session.trials).toHaveLength(0)
    farthest(session)
    go(session, 0.4, 0)
    expect([front(session), readWalk(session).variables.goalCm, readWalk(session).waits]).toEqual([-10, 10, {}])
    expect(farthest(session, 1)).toBeCloseTo(-10, 6)
  })

  it('stands there at once if the setting counts at once', async () => {
    const session = walk(experiment('atOnce'))
    go(session, 0.2, 20)
    await session.perform({ set: { goalCm: 10 } })
    expect([front(session), readWalk(session).waits]).toEqual([-10, {}])
    expect(said(session).at(-1)).toBe('Set Goal at to 10 cm')
    expect(farthest(session)).toBeCloseTo(-10, 6)
  })

  it('counts when the trial is taken back, which begins it anew, and moves as it did when the walk is walked again', async () => {
    const result = experiment(), session = walk(result)
    go(session, 0.3, 20)
    await session.perform({ set: { goalCm: 8 } })
    session.again()
    session.step([0, 0, 0])
    expect([front(session), session.engine!.trial!.trial, readWalk(session).waits]).toEqual([-8, 1, {}])
    expect(farthest(session)).toBeCloseTo(-8, 6)
    await session.perform({ set: { goalCm: 12 } })
    go(session, 0.4, 0)
    farthest(session, 1)
    const recording = JSON.parse(JSON.stringify(session.recording())), same = replay(result, recording)
    expect([same.events, same.trail, front(same)]).toEqual([session.events, session.trail, -12])
  })

  it('is where the walker goes', async () => {
    const result = experiment(), session = walk(result), walker = createWalker(session, waysOf(result), PERIOD_S, { mistakes: 0, seed: 3 })
    session.step([0, 0, 0])
    await session.perform({ set: { goalCm: 8 } })
    walker.send({ kind: 'task' })
    const ends: number[] = []
    for (let i = 0; i < 1200 && ends.length < 3; i++) {
      const already = session.trials.length, { z } = session.place
      session.step(walker.sample())
      if (session.trials.length > already) ends.push(z)
    }
    expect(ends).toHaveLength(3)
    // One sample before the line: at 20 cm in the trial that ran when it was set, at 8 cm since
    for (const [i, line] of [-20, -8, -8].entries()) {
      expect(ends[i]!).toBeGreaterThan(line)
      expect(ends[i]!).toBeLessThan(line + 3)
    }
  })

  it('moves in the picture of the zones', async () => {
    const result = experiment(), session = walk(result), at = page()
    const stage = createStage({ ...at.options, experiment: result.ir!, rig: DEFAULT_RIG })
    await stage.prepare('hall')
    await stage.ready()
    stage.setZones([0.3, 0.6, 0.35, 0.13])
    stage.show(session.step([0, 0, 0]))
    stage.frame(0)
    const { scenesOf } = at, zones = () => scenesOf('render').at(-1)!.children.at(-1)!
    const before = zones()
    stage.moveZones({ hall: session.bodies.hall!.world })
    expect(zones()).toBe(before) // nothing has moved
    await session.perform({ set: { goalCm: 8 } })
    farthest(session)
    go(session, 0.4, 0)
    const { world } = session.bodies.hall!
    stage.moveZones({ hall: world })
    stage.frame(0.1)
    expect(zones()).not.toBe(before)
    // The name stands over the middle of the zone where it is now
    const middles: number[] = []
    stage.zoneLabels('hall', 800, 600, (_, to) => middles.push(to[2]) > 0)
    expect(middles[0]).toBeCloseTo((-8 - 28) / 2, 6)
    stage.dispose()
  })
})

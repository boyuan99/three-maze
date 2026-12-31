// The picture of a walk (src/designer/walk/stage.ts, walk.ts) on the render host with a stand-in
// renderer (test/frontend/render/fakeRenderer.ts): which world is drawn from where, when the task shows
// black, what a missing image does, and that nothing is left when one leaves.
import * as THREE from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompileResult } from '../../../../src/compiler/ir.ts'
import { createStage, MissingImages } from '../../../../src/designer/walk/stage.ts'
import type { StageOptions } from '../../../../src/designer/walk/stage.ts'
import { readWalk } from '../../../../src/designer/walk/reading.ts'
import { startOf } from '../../../../src/designer/walk/session.ts'
import type { Step } from '../../../../src/designer/walk/session.ts'
import { createWalk } from '../../../../src/designer/walk/walk.ts'
import type { WalkOptions } from '../../../../src/designer/walk/walk.ts'
import type { SceneNode, Task } from '../../../../src/experiment/types.ts'
import { box, compiled, DEFAULT_RIG, hall, maze, page, RAPIER, wall } from './fixture.ts'

beforeAll(() => RAPIER.init())

function stage(result: CompileResult, { missing, ...options }: Partial<StageOptions> & { missing?: string[] } = {}) {
  const at = page(missing)
  const made = createStage({ ...at.options, experiment: result.ir!, rig: DEFAULT_RIG, ...options })
  return { stage: made, renderer: at.renderer, scenesOf: at.scenesOf, drawn: () => at.scenesOf('render').at(-1)! }
}
/** The same with worlds that are ready to be drawn; by default the first one. */
async function setUp(result: CompileResult, worlds = [result.ir!.initialWorld]) {
  const made = stage(result)
  for (const world of worlds) await made.stage.prepare(world)
  await made.stage.ready()
  return made
}
/** A sample that ends at x, with what changed in the picture. */
const step = (seq: number, epoch: number, x: number, changes: Step['changes'] = [], z = 0): Step =>
  ({ pose: { seq, epoch, t_dev_us: seq * 50_000, x, feetY: 0, z, yaw: 0, contact: false, airborne: false }, changes })

/** Two worlds, as format 1.1 has them; one is the T-maze, the other a hall. */
function twoWorlds(): CompileResult {
  const result = maze('tMaze'), { world } = result.ir!
  const ir = { ...result.ir!, worlds: { ...result.ir!.worlds, hall: compiled(hall()).ir!.worlds.hall! } }
  return { ...result, ir: Object.defineProperty(ir, 'world', { value: world, enumerable: false }) as CompileResult['ir'] & object }
}

describe('the stage', () => {
  it('draws the animal\'s view between two samples, one presentation delay behind', async () => {
    const { stage: s, drawn } = await setUp(maze('tMaze'))
    s.show(step(0, 0, 0))
    expect(s.frame(0)).toMatchObject({ pose: { x: 0 }, world: 'maze', outcome: 'scene' })
    s.show(step(1, 0, 2))
    s.show(step(2, 0, 4))
    const { pose: shown } = s.frame(s.latestMs + s.delayMs / 2)
    expect(shown!.x).toBeCloseTo(3, 1)
    expect([s.host.camera.position.x, s.host.camera.position.y]).toEqual([shown!.x, DEFAULT_RIG.eyeHeight])
    expect(drawn().name).toBe('maze')
    expect(s.latestMs).toBe(100)
  })

  it('shows another world in the very frame that shows the first pose in it', async () => {
    const { stage: s, drawn } = await setUp(twoWorlds(), ['maze', 'hall'])
    for (let i = 0; i < 4; i++) s.show(step(i, 0, i))
    for (let i = 4; i < 8; i++) s.show(step(i, 1, 100 + i, i === 4 ? [{ epoch: 1, world: 'hall' }] : []))
    s.frame(0)
    const rises = s.host.info().postReadyRises
    for (let ms = 0; ms < 500; ms += 7) {
      const { world, pose: shown } = s.frame(ms)
      expect(world).toBe(shown!.x > 50 ? 'hall' : 'maze')
      expect(drawn().name).toBe(world)
    }
    expect(s.frame(500).world).toBe('hall')
    // Nothing was compiled or uploaded when the worlds changed
    expect(s.host.info().postReadyRises).toBe(rises)
  })

  it('keeps the order of the changes while the other worlds are still being read', async () => {
    const { stage: s } = await setUp(twoWorlds())
    const at = (seq: number, epoch: number) => ({ seq, epoch, t_dev_us: seq * 50_000 })
    s.show(step(0, 0, 0, [{ ...at(0, 0), display: 'blank' }]))
    // The first trial is in the other world, and the light goes on behind the change
    s.show(step(1, 0, 0, [
      { ...at(1, 1), world: 'hall', transition: { type: 'fade', duration: 0.2, color: '#000000', motion: 'continue' } }, { ...at(1, 1), display: 'on' },
    ]))
    for (let i = 2; i < 5; i++) s.show(step(i, 1, 0))
    expect(s.frame(200).outcome).toBe('blank')
    await s.prepare('hall')
    await s.ready()
    // Nothing is ever seen of the world that was left in the dark
    for (let i = 5; i < 12; i++) {
      s.show(step(i, 1, 0))
      const { outcome, world } = s.frame(i * 50)
      if (outcome === 'scene') expect(world).toBe('hall')
    }
    expect(s.frame(600)).toMatchObject({ world: 'hall', outcome: 'scene' })
  })

  it('is black as long as the task says so, from the sample at which it says it', async () => {
    const { stage: s, renderer } = await setUp(maze('tMaze'))
    s.show(step(0, 0, 0))
    s.show(step(1, 0, 1, [{ seq: 1, epoch: 0, t_dev_us: 50_000, display: 'blank' }]))
    s.show(step(2, 1, 0))
    s.show(step(3, 1, 0, [{ seq: 3, epoch: 1, t_dev_us: 150_000, display: 'on' }]))
    s.show(step(4, 1, 0))
    expect([90, 110, 160, 190, 215].map(ms => s.frame(ms).outcome)).toEqual(['scene', 'blank', 'blank', 'blank', 'scene'])
    expect(renderer.callsOf('clear').length).toBeGreaterThan(2)
  })

  it('goes on in its own time when a walk begins again, and in the light if the last one ended black', async () => {
    const { stage: s } = await setUp(maze('tMaze'))
    const black = { t_dev_us: 200_000, seq: 4, epoch: 3, display: 'blank', freeze: true } as const
    for (let i = 0; i < 5; i++) s.show(step(i, 3, i, i === 4 ? [black] : []))
    expect(s.frame(s.latestMs + s.delayMs)).toMatchObject({ pose: { x: 4 }, outcome: 'blank' })
    s.show(step(0, 0, 50, [{ epoch: 0, world: 'maze' }, { seq: 0, epoch: 0, display: 'on' }]))
    expect(s.latestMs).toBe(250)
    // It jumps to the new beginning; nothing lies between the two walks
    expect(s.frame(260)).toMatchObject({ pose: { x: 4 }, outcome: 'blank' })
    expect(s.frame(302)).toMatchObject({ pose: { x: 50 }, outcome: 'scene' })
  })

  it('names the images that cannot be read, and draws without them if it is told to', async () => {
    const { stage: s, drawn } = stage(maze('tMaze'), { missing: ['dots'] })
    const failure = await s.prepare('maze').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(MissingImages)
    expect((failure as MissingImages).images).toEqual([
      { path: expect.stringMatching(/^assets\/dots.*png$/), reason: 'It is not in the folder of the experiment.' },
    ])
    await s.prepare('maze', { without: true })
    await s.ready()
    s.show(step(0, 0, 0))
    expect(s.frame(0).outcome).toBe('scene')
    expect(drawn().name).toBe('maze')
    // A path that nobody can give a URL for is named in the same way
    const { stage: nowhere } = stage(maze('tMaze'), { url: async (path) => { throw new Error(`${path} is not there`) } })
    await expect(nowhere.prepare('maze')).rejects.toThrow(/not in the folder/)
    const { stage: shut } = stage(maze('tMaze'), { url: async () => { throw new Error('access denied') } })
    const denied = await shut.prepare('maze').catch((error: unknown) => error)
    expect((denied as MissingImages).images[0]).toMatchObject({ reason: 'Access denied.' })
  })

  it('has the zones in the picture only while they are wanted', async () => {
    const { stage: s, drawn } = await setUp(maze('tMaze'))
    s.show(step(0, 0, 0, [], 60))
    s.frame(0)
    const children = drawn().children.length, names = (sees: boolean) => s.zoneLabels('maze', 800, 600, () => sees).map(l => l.id).sort()
    expect(names(true)).toEqual([])
    s.setZones([0.3, 0.6, 0.35, 0.13])
    s.frame(0)
    expect(drawn().children.length).toBe(children + 1)
    expect([names(true), names(false)]).toEqual([['goalLeft', 'goalRight'], []])
    s.setZones(null)
    s.frame(0)
    expect(drawn().children.length).toBe(children)
  })

  it('names a zone beside what stands in its middle, but not behind a wall', async () => {
    // The names keep to what the body in the world says of the way there
    const { stage: s } = await setUp(compiled(hall({ zones: { round: box([0, 5, -20], [16, 10, 16]) } })))
    s.setZones([0.3, 0.6, 0.35, 0.13])
    s.show(step(0, 0, 0))
    s.frame(0)
    const names = (sees: (to: readonly number[]) => boolean) => s.zoneLabels('hall', 800, 600, (_, to) => sees(to))
    const [free] = names(() => true)
    expect([free!.id, free!.x]).toEqual(['round', expect.closeTo(400, 6)])
    // A pillar of 5 cm radius round the middle hides that; the name moves to the side
    const [beside] = names(([x, , z]) => Math.hypot(x!, z! + 20) > 5)
    expect(Math.abs(beside!.x - 400)).toBeGreaterThan(50)
    expect(names(() => false)).toEqual([])
  })

  it('frees everything of every world', async () => {
    const { stage: s, renderer, scenesOf } = await setUp(twoWorlds(), ['maze', 'hall'])
    s.show(step(0, 0, 0))
    s.frame(0)
    // Those of the two worlds; the host has one more for the colour between them
    const scenes = new Set([...scenesOf('render'), ...scenesOf('compileAsync')].filter(scene => ['maze', 'hall'].includes(scene.name)))
    // Meshes of one shape share it
    const shapes = new Set<THREE.BufferGeometry>(), freed = new Set<THREE.BufferGeometry>()
    for (const scene of scenes) {
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) shapes.add(object.geometry as THREE.BufferGeometry)
      })
    }
    for (const shape of shapes) shape.addEventListener('dispose', () => { freed.add(shape) })
    s.dispose()
    s.dispose()
    expect([scenes.size, freed]).toEqual([2, shapes])
    expect(shapes.size).toBeGreaterThan(10)
    expect(renderer.callsOf('dispose').length).toBe(1)
  })
})

// ---- the whole walk ----

/** A frame timer that the test turns. */
function hand() {
  let waiting: ((ms: number) => void) | null = null, now = 0
  return {
    frames: { request(callback: (ms: number) => void) { waiting = callback; return 1 }, cancel() { waiting = null } },
    get waiting() { return waiting !== null },
    run(seconds: number) {
      for (let i = 0; i < Math.round(seconds * 60) && waiting; i++) {
        const callback = waiting
        waiting = null
        callback(now += 1000 / 60)
      }
    },
  }
}

/** A walk that is not started, on a timer that the test turns. */
function made(result: CompileResult, { missing, ...options }: Partial<WalkOptions> & { missing?: string[] } = {}) {
  const at = page(missing), timer = hand(), phases: string[] = []
  let shown = { x: 0, z: 0, world: '', lit: false }
  const walk = createWalk({
    ...at.options, result, rig: DEFAULT_RIG, begin: () => startOf(result), rapier: async () => RAPIER, frames: timer.frames,
    onChange() { if (walk && phases.at(-1) !== walk.phase.name) phases.push(walk.phase.name) },
    onFrame({ pose: p, world, outcome }) { shown = { x: p?.x ?? 0, z: p?.z ?? 0, world: world!, lit: outcome === 'scene' } }, ...options,
  })
  return { walk, timer, phases, renderer: at.renderer, shown: () => shown }
}
async function started(...options: Parameters<typeof made>) {
  const w = made(...options)
  await w.walk.start()
  return w
}

describe('a walk from beginning to end', () => {
  it('gets ready, begins at the start, and goes where the keys say', async () => {
    const w = await started(maze('tMaze'))
    expect([w.phases.at(-1), w.walk.session!.seconds]).toEqual(['walking', 0])
    w.timer.run(0.1)
    expect(w.shown()).toMatchObject({ x: 0, z: 100, world: 'maze', lit: true })
    w.walk.hands.hold('forward', true)
    w.timer.run(2)
    w.walk.hands.letGo()
    const { place } = w.walk.session!
    expect(place.z).toBeLessThan(74)
    expect(place.z).toBeGreaterThan(70)
    // The picture is a little behind, never ahead
    expect(w.shown().z).toBeGreaterThanOrEqual(place.z)
    expect(w.shown().z - place.z).toBeLessThan(2)
    w.timer.run(0.5)
    expect(w.shown().z).toBeCloseTo(w.walk.session!.place.z, 6)
  })

  it('stands still in a pause, but for single samples', async () => {
    const w = await started(maze('tMaze'))
    w.walk.hands.hold('forward', true)
    w.timer.run(1)
    w.walk.setPaused(true)
    w.timer.run(0.5)
    const { samples } = w.walk.session!, { z } = w.shown()
    expect(z).toBeCloseTo(w.walk.session!.place.z, 9)
    w.timer.run(1)
    expect([w.walk.session!.samples, w.shown().z]).toEqual([samples, z])
    w.walk.step()
    w.timer.run(0.3)
    expect(w.walk.session!.samples).toBe(samples + 1)
    expect(w.shown().z).toBeCloseTo(z - 0.75, 6)
  })

  it('shows the animal at once where the author puts it, in a pause too, and the task goes on in its trial', async () => {
    const told: Array<ReturnType<typeof readWalk>> = []
    const w = made(maze('tMaze'), { onChange: () => { if (w.walk.session) told.push(readWalk(w.walk.session)) } })
    await w.walk.start()
    w.walk.hands.hold('forward', true)
    w.timer.run(1)
    w.walk.setPaused(true)
    w.timer.run(0.3)
    const far = w.walk.next!
    w.walk.put({ world: 'maze', x: 0, z: 40, feetY: 0, yaw: 0 })
    w.timer.run(0.3)
    expect([w.shown().z, w.walk.clock.paused]).toEqual([expect.closeTo(40, 6), true])
    // How far it is from there is known and told, although nothing else goes on
    expect(w.walk.next!.distance).toBeLessThan(far.distance - 30)
    const { samples } = w.walk.session!
    w.walk.again()
    expect(told.at(-1)).toMatchObject({ state: { name: 'choose', seconds: 0 }, trial: { number: 1, ended: null } })
    w.timer.run(0.3)
    expect([w.shown().z, w.walk.session!.samples, w.walk.clock.paused]).toEqual([100, samples + 1, true])
    // Walked again it is the same walk
    const { events, place } = w.walk.session!
    w.walk.replay()
    w.timer.run(3)
    expect([w.walk.session!.events, w.walk.session!.place]).toEqual([events, place])
  })

  it('stays black until the animal is there, if the author takes a trial back out of the dark', async () => {
    const zones = { goal: box([0, 5, -20], [20, 10, 6]) }
    const task: Task = { stateMachine: { initial: 'run', states: {
      run: { entry: [{ trial: 'start' }], on: { 'enter:goal': [{ do: [{ trial: { end: 'in' } }], goto: 'dark' }] } },
      dark: { entry: [{ display: 'blank' }, { timer: { start: 'dark', duration: 9 } }], on: { 'timer:dark': [{ goto: 'run' }] } },
    } } }
    const lit: number[] = []
    const w = await started(compiled(hall({ zones }, task)), {
      onFrame({ pose, outcome }) { if (outcome === 'scene') lit.push(pose!.z) },
    })
    w.walk.hands.pace = 60
    w.walk.hands.hold('forward', true)
    w.timer.run(1.5)
    w.walk.hands.letGo()
    w.timer.run(0.3)
    expect([w.walk.session!.engine!.state, w.walk.session!.place.z < -18]).toEqual(['dark', true])
    lit.length = 0
    w.walk.again()
    w.timer.run(0.3)
    expect(lit.length).toBeGreaterThan(10)
    expect(new Set(lit)).toEqual(new Set([0]))
  })

  it('shows at once what an operator does, in a pause too, and leaves a replay for whoever steps in', async () => {
    const task: Task = {
      variables: { rewardMs: { initial: 70, setting: { label: 'Reward', min: 40, max: 300 } } },
      buttons: { dark: { label: 'Dark', do: [{ display: 'blank' }] }, back: { label: 'Back', do: [{ teleport: 'start' }] } },
      stateMachine: { initial: 'run', states: { run: {
        entry: [{ trial: 'start' }], on: { 'enter:goal': [{ do: [{ reward: { durationMs: { var: 'rewardMs' } } }, { trial: { end: 'in' } }] }] },
      } } },
    }
    const told: unknown[] = []
    const w = made(compiled({ ...hall({ zones: { goal: box([0, 5, -25], [6, 10, 6]) } }, task), version: '1.1' }), {
      onChange: () => { if (w.walk?.session) told.push(readWalk(w.walk.session).variables.rewardMs) },
    })
    await w.walk.start()
    w.walk.hands.hold('forward', true)
    w.timer.run(1)
    const { samples } = w.walk.session!
    // While it goes on, the next sample is soon enough; a number that has changed is told at once
    expect([await w.walk.perform({ set: { rewardMs: 55 } }), told.at(-1), w.walk.session!.samples]).toEqual([null, 55, samples])
    w.walk.hands.letGo()
    w.walk.setPaused(true)
    w.timer.run(0.3)
    expect(w.shown()).toMatchObject({ z: expect.closeTo(w.walk.session!.place.z, 6), lit: true })
    await w.walk.perform({ press: 'back' })
    await w.walk.perform({ press: 'dark' })
    w.timer.run(0.3)
    expect([w.shown(), w.walk.clock.paused]).toMatchObject([{ z: 0, lit: false }, true])
    const { events } = w.walk.session!

    // Walked again it is the same; what is refused leaves the replay alone, and what is done ends it
    w.walk.replay()
    w.timer.run(0.5)
    expect(await w.walk.perform({ set: { rewardMs: 5 } })).toBe('The setting "Reward" can only be 40 to 300, not 5.')
    expect(w.walk.leader).toBe('recording')
    w.timer.run(3)
    expect(w.walk.session!.events).toEqual(events)
    w.walk.replay()
    w.timer.run(0.5)
    await w.walk.perform({ press: 'back' })
    expect([w.walk.leader, w.walk.clock.paused]).toEqual(['author', false])
  })

  it('says how far the nearest zone is that counts now, and nothing until it is known', async () => {
    const zones = { near: box([0, 5, 15], [8, 10, 8]), goal: box([0, 5, -20], [8, 10, 8]) }
    const task: Task = { stateMachine: { initial: 'first', states: {
      first: { on: { 'enter:near': [{ goto: 'second' }] } }, second: { on: { 'enter:goal': [{ goto: 'shut' }] } }, shut: {},
    } } }
    const w = await started(compiled(hall({ zones }, task))), says: unknown[] = []
    w.timer.run(0.5)
    expect(w.walk.next).toEqual({ zone: 'near', distance: expect.closeTo(11, 6), isGoal: false })
    w.walk.put({ world: 'hall', x: 0, z: 12, feetY: 0, yaw: 0 }) // not walked: the task takes no notice
    w.timer.run(0.05)
    expect(w.walk.next).toBeNull() // it is in the zone
    w.walk.put({ world: 'hall', x: 0, z: 10.5, feetY: 0, yaw: 0 })
    w.walk.hands.hold('back', true)
    for (let i = 0; i < 60 && w.walk.session!.engine!.state === 'first'; i++) w.timer.run(1 / 60)
    for (let i = 0; i < 40; i++) {
      says.push(w.walk.next?.zone ?? null)
      w.timer.run(1 / 60)
    }
    expect(new Set(says.slice(1))).not.toContain('near')
    expect(w.walk.next).toEqual({ zone: 'goal', distance: expect.closeTo(w.walk.session!.place.z + 16, 6), isGoal: false })
  })

  it('says of a zone behind a closed door that it cannot be reached', async () => {
    const zones = { goal: box([0, 5, -25], [6, 10, 6]) }
    const w = await started(compiled(hall({ zones, objects: [wall('shut', [-30, -10], [30, -10])] })))
    w.timer.run(0.5)
    expect(w.walk.next).toEqual({ zone: 'goal', distance: Infinity, isGoal: false })
    // The walker does not go there either
    w.walk.send({ kind: 'task' })
    w.timer.run(0.5)
    expect(w.walk.next).toEqual({ zone: 'goal', distance: Infinity, isGoal: false })
  })

  it('lets the walker lead until the author moves', async () => {
    const w = await started(maze('tMaze'))
    w.walk.send({ kind: 'task' })
    w.timer.run(2)
    expect([w.walk.leader, w.walk.session!.place.z < 60, w.walk.next!.isGoal]).toEqual(['walker', true, true])
    w.walk.hands.hold('back', true)
    w.timer.run(0.1)
    expect([w.walk.leader, w.walk.next!.isGoal]).toEqual(['author', false])
    // Sent to one of the two goals it tells how far the nearer one is, not that it goes there
    w.walk.hands.letGo()
    const { zone } = w.walk.next!
    w.walk.send({ kind: 'go', to: { zone: zone === 'goalLeft' ? 'goalRight' : 'goalLeft' } })
    w.timer.run(0.1)
    expect([w.walk.leader, w.walk.next]).toMatchObject(['walker', { zone, isGoal: false }])
  })

  it('tells in a pause, too, that the walker goes nowhere any more', async () => {
    let told: unknown
    const w = made(maze('tMaze'), { onChange: () => { told = w.walk?.next?.isGoal } })
    await w.walk.start()
    w.walk.send({ kind: 'task' })
    w.timer.run(1)
    w.walk.setPaused(true)
    w.timer.run(0.2)
    expect(told).toBe(true)
    w.walk.send(null)
    w.timer.run(0.2)
    expect(told).toBe(false)
  })

  it('lets the walker try again from where the author puts the animal, after it had given up', async () => {
    const zones = { goal: box([0, 5, -25], [6, 10, 6]) }, end = [{ trial: { end: 'in' } }]
    const task: Task = { stateMachine: { initial: 'run', states: {
      run: { entry: [{ trial: 'start' }], on: { 'enter:goal': [{ do: end, goto: 'run' }] } },
    } } }
    const w = await started(compiled(hall({ zones, objects: [wall('shut', [-30, -10], [30, -10])] }, task)))
    w.walk.send({ kind: 'task' })
    w.timer.run(6)
    expect([w.walk.walker!.lost, w.walk.walker!.troubles.length]).toEqual([true, 1])
    // The trial from its start: there is still no way, and it says so again
    w.walk.again()
    expect(w.walk.walker!.lost).toBe(false)
    w.timer.run(0.2)
    expect(w.walk.walker!.troubles.length).toBe(2)
    w.timer.run(6)
    expect(w.walk.walker!.lost).toBe(true)
    // Behind the wall there is one
    w.walk.put({ world: 'hall', x: 0, z: -15, feetY: 0, yaw: 0 })
    w.timer.run(1)
    expect([w.walk.walker!.lost, w.walk.session!.trials[0]?.outcome]).toEqual([false, 'in'])
    // Nothing is said any more of the way that there was not
    expect([w.walk.walker!.troubles.length, w.walk.walker!.trouble]).toEqual([2, null])
  })

  it('begins again, takes a trial back, and walks its recording again', async () => {
    let told: unknown[] = []
    const w = made(maze('tMaze', { trials: 3, shaping: 1 }), {
      onChange: () => { told = [w.walk.leader, w.walk.clock.paused, w.walk.session?.samples] },
    })
    await w.walk.start()
    w.walk.send({ kind: 'task' })
    w.timer.run(12)
    const before = w.walk.session!
    const { events, trials } = before, end = before.place
    expect(trials.length).toBeGreaterThan(0)
    w.walk.replay()
    expect(w.walk.leader).toBe('recording')
    w.walk.clock.rate = 4
    w.timer.run(4)
    expect([w.walk.leader, w.walk.clock.paused, w.walk.replayed]).toEqual(['author', true, 1])
    // The interface has heard of it, although nothing goes on any more
    expect(told).toEqual(['author', true, w.walk.session!.samples])
    expect(w.walk.session!.events).toEqual(events)
    expect(w.walk.session!.place).toEqual(end)
    w.walk.restart()
    expect(w.walk.session!.samples).toBe(1)
    expect(w.walk.session!.place).toMatchObject({ x: 0, z: 100 })
    w.walk.setPaused(false)
    w.timer.run(0.2)
    expect(w.shown()).toMatchObject({ x: 0, z: 100, lit: true })
  })

  it('ends as the task leaves it, black here, and can be begun again', async () => {
    const w = await started(maze('tMaze', { trials: 1, shaping: 0 }))
    w.walk.send({ kind: 'task' })
    w.timer.run(8)
    expect([w.walk.session!.ended, w.walk.session!.frozen, w.shown().lit]).toEqual(['whenBlocksDone', true, false])
    expect([readWalk(w.walk.session!).state, w.walk.next]).toMatchObject([{ name: 'betweenTrials', over: true }, null])
    w.walk.restart()
    w.timer.run(0.2)
    expect([w.walk.session!.ended, w.walk.session!.frozen, w.shown().lit]).toEqual([null, false, true])
  })

  it('tells what is missing, and goes on without it', async () => {
    const w = await started(maze('tMaze'), { missing: ['dots'] })
    expect(w.walk.phase).toMatchObject({ name: 'missing', images: [{ reason: 'It is not in the folder of the experiment.' }] })
    expect([w.timer.waiting, w.walk.session]).toEqual([false, null])
    await w.walk.start({ without: true })
    w.timer.run(0.1)
    expect([w.walk.phase.name, w.shown().lit]).toEqual(['walking', true])
  })

  it('tells at once what all worlds lack, each image once', async () => {
    const image = (name: string) => ({ image: `assets/${name}.png` })
    // With a panel for each image: one that nothing shows is not read
    const world = (textures: Record<string, { image: string }>) => {
      const ids = Object.keys(textures)
      const objects = ids.map((id): SceneNode => ({ type: 'plane', id, size: [5, 5], position: [0, 5, -10], material: id }))
      return { ...hall({ objects }).worlds.hall!, textures, materials: Object.fromEntries(ids.map(id => [id, { texture: id }])) }
    }
    const result = compiled({
      ...hall(), version: '1.1', initialWorld: 'first',
      worlds: {
        first: world({ here: image('here') }), second: world({ both: image('gone-both'), here: image('here') }),
        third: world({ both: image('gone-both'), last: image('gone-last') }),
      },
    })
    const w = await started(result, { missing: ['gone'] })
    expect(w.walk.phase).toMatchObject({
      name: 'missing', images: [{ path: 'assets/gone-both.png' }, { path: 'assets/gone-last.png' }],
    })
    await w.walk.start({ without: true })
    expect(w.walk.phase.name).toBe('walking')
  })

  it('stops everything when one leaves, also while it is getting ready', async () => {
    const w = await started(maze('tMaze'))
    w.timer.run(0.2)
    w.walk.dispose()
    expect([w.timer.waiting, w.walk.session, w.renderer.callsOf('dispose').length]).toEqual([false, null, 1])
    let give: (value: typeof RAPIER) => void = () => {}
    const early = made(maze('tMaze'), { rapier: () => new Promise((resolve) => { give = resolve }) })
    const starting = early.walk.start()
    early.walk.dispose()
    give(RAPIER)
    await starting
    expect([early.timer.waiting, early.walk.session, early.renderer.callsOf('dispose').length]).toEqual([false, null, 1])
  })
})

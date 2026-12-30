// Several worlds in the render host (src/render: setWorlds, worldChanges.ts, cover.ts; ADR-0005, Amendment
// 2026-12-24) on the stand-in renderer: which world a frame draws, from which pose, what a transition lays
// over it, what the frame log says, and that every world is warmed up before ready. The agent of these
// tests walks at x = 0 in world a, at x = 1000 in b and at x = 2000 in c, so that the place of the camera
// says which world a pose is in. What the GPU draws is checked in Electron (test/render/).
import * as THREE from 'three'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import { sceneOf } from '../../../src/compiler/ir.ts'
import type { CompiledWorldTransition } from '../../../src/compiler/ir.ts'
import { createRandom } from '../../../src/designer/generators/random.ts'
import type { Random } from '../../../src/designer/generators/random.ts'
import { createFreeMover } from '../../../src/motion/core.ts'
import type { RenderReportData } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import {
  AssetLoadError, checkRenderStateChange, createAssetLoaders, createFrameLog, createPresentation, createRenderHost,
  FRAME_FLAGS, loadSceneContent
} from '../../../src/render/index.ts'
import type {
  DisplayMode, FrameInfo, FrameLog, HostMessage, HostPose, RenderAsset, RenderContent, RenderHostOptions,
  RenderStateChange
} from '../../../src/render/index.ts'
import { createCoreTask } from '../../../src/task/coreTask.ts'
import type { TaskRenderChange, TaskWorld } from '../../../src/task/coreTask.ts'
import { fetchFromPublic, REPO_ROOT, servedManager } from '../v0Reference/harness.ts'
import { fakeRendererClass } from './fakeRenderer.ts'
import type { FakeRenderer } from './fakeRenderer.ts'

type World = 'a' | 'b' | 'c'
const PLACE: Record<World, number> = { a: 0, b: 1000, c: 2000 }
const PERIOD_US = 50_000
const [WHITE, BLACK, BLUE] = ['#ffffff', '#000000', '#204060']
/** The name of the scene that holds the colour of a transition */
const COVER = 'transition colour'

// ---- worlds, and a host that draws them ----

/** A world with a look of its own: a box, a texture, fog and a lens; its scene has its name */
function room(name: string, { fov = 75, ...more }: Partial<RenderContent> & { fov?: number } = {}): RenderContent {
  const scene = new THREE.Scene()
  scene.name = name
  scene.background = new THREE.Color(name === 'b' ? 0xffffff : 0x101010)
  scene.fog = new THREE.Fog(0x808080, 1, 100)
  scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: new THREE.Texture() })))
  const start = { x: PLACE[name as World] ?? 0, feetY: 0, z: 5, yaw: 0.5 }
  return {
    scene, projection: { fov, near: 0.1, far: 1000 }, start, assets: [], diagnostics: [], source: 'test', ...more
  }
}

const rooms = () => ({ a: room('a'), b: room('b', { fov: 60 }), c: room('c') })

interface Shown extends FrameInfo {
  /** The scenes drawn into this frame, in order (COVER lies over a world), or the colour it was cleared to */
  drew: string[]
  /** What the cover laid over it */
  laid: { color: string, share: number } | null
  /** Where the camera was, and its field of view */
  x: number
  z: number
  fov: number
}

function hostFor(options: Partial<RenderHostOptions> = {}, compiling?: Promise<unknown>) {
  const { FakeWebGLRenderer, instances } = fakeRendererClass({ compiling })
  const host = createRenderHost({
    canvas: { width: 300, height: 150 } as unknown as OffscreenCanvas, width: 800, height: 600, pixelRatio: 1,
    WebGLRenderer: FakeWebGLRenderer, presentation: { mode: 'latest', samplePeriodUs: PERIOD_US }, ...options
  })
  const fake = instances[0]!
  /** Draws a frame at a local time and says what it drew */
  const frame = (tMs: number): Shown => {
    const drew: string[] = []
    let laid: Shown['laid'] = null, x = Number.NaN, z = Number.NaN, fov = Number.NaN
    fake.onRender = (scene, camera) => {
      drew.push(scene.name)
      const { uniforms } = ((scene.children[0] as THREE.Mesh | undefined)?.material ?? {}) as THREE.ShaderMaterial
      if (uniforms) {
        const { r, g, b } = uniforms.color!.value as THREE.Color
        const color = `#${[r, g, b].map(v => Math.round(v * 255).toString(16).padStart(2, '0')).join('')}`
        laid = { color, share: uniforms.share!.value }
      } else {
        const { position } = camera, lens = camera as THREE.PerspectiveCamera
        ;[x, z, fov] = [position.x, position.z, lens.fov]
        const { projectionMatrix } = new THREE.PerspectiveCamera(fov, 800 / 600, 0.1, 1000)
        expect(lens.projectionMatrix.elements).toEqual(projectionMatrix.elements)
      }
    }
    const before = fake.calls.length
    const info = host.renderFrame(tMs)
    fake.onRender = null
    const clear = fake.calls.slice(before).find(call => call[0] === 'setClearColor')
    if (clear) drew.push(`#${(clear[1] as number).toString(16).padStart(6, '0')}`)
    return { ...info, drew, laid, x, z, fov }
  }
  return { host, fake, frame }
}

async function readyHost(
  options: Partial<RenderHostOptions> = {}, worlds: Record<string, RenderContent> = rooms()
) {
  const made = hostFor(options)
  made.host.setWorlds(worlds, 'a')
  return { ...made, worlds, report: await made.host.warmUp() }
}

// ---- what the motion side sends ----

const by = (type: 'blank' | 'fade') => (duration: number, color = BLACK): CompiledWorldTransition =>
  ({ type, duration, color, motion: 'freeze' })
const [blank, fade] = [by('blank'), by('fade')]
const CUT: CompiledWorldTransition = { type: 'cut' }

/** A change made at a sample: to a world, by a transition */
type Switch = [seq: number, to: World, by?: CompiledWorldTransition]

/** Other changes, by the sample they are made at */
type More = Record<number, RenderStateChange[]>

const poseAt = (seq: number, epoch: number, world: World, z = -seq): HostPose =>
  ({ seq, epoch, t_dev_us: seq * PERIOD_US, x: PLACE[world], feetY: 0, z, yaw: 0 })

/**
 * The messages of a walk, one entry per sample: what the task changed at it, then its pose, as the motion
 * worker posts them. The sample of a change is the last one in the old world.
 */
function walk(
  samples: number, switches: Switch[] = [], { periodUs = PERIOD_US, more = {} as More } = {}
): HostMessage[][] {
  let epoch = 0, world: World = 'a'
  return Array.from({ length: samples }, (_, seq) => {
    const t_dev_us = seq * periodUs
    const pose = { ...poseAt(seq, epoch, world), t_dev_us }
    const changes: RenderStateChange[] = switches.filter(([at]) => at === seq).map(([, to, transition = CUT]) => {
      world = to
      return { seq, epoch: ++epoch, t_dev_us, world: to, transition }
    })
    for (const change of more[seq] ?? []) changes.push({ seq, epoch, t_dev_us, ...change })
    return [...changes.map((change): HostMessage => ({ type: 'render_state', change })), { type: 'pose', pose }]
  })
}

/**
 * Gives a host the messages of every sample as they arrive, `delayMs` after the sample, and draws frames
 * all the time. A frame at local time t of the smooth mode stands at device time t - delayMs - 50 ms.
 */
async function play(messages: HostMessage[][], {
  mode = 'latest' as DisplayMode, periodUs = PERIOD_US, frameMs = 1000 / 60, delayMs = 5,
  frameLog = undefined as FrameLog | undefined, worlds = rooms() as Record<string, RenderContent>
} = {}) {
  const presentation = { mode, samplePeriodUs: periodUs, delayUs: 50_000 }
  const made = await readyHost({ presentation, frameLog }, worlds)
  if (frameLog) made.host.startFrameLog()
  const frames: Shown[] = []
  let next = 0
  const end = (messages.length * periodUs) / 1000 + 150
  for (let t = 0; t < end; t += frameMs) {
    for (; next < messages.length && (next * periodUs) / 1000 + delayMs <= t; next++) {
      for (const message of messages[next]!) {
        if (message.type === 'pose') made.host.setPose(message.pose, (next * periodUs) / 1000 + delayMs)
        else made.host.handleMessage(message)
      }
    }
    frames.push(made.frame(t))
  }
  return { ...made, frames }
}

/** Where a frame stands on the device clock, ms */
const at = ({ tDevUs }: Shown) => tDevUs! / 1000
const worldAt = (x: number) => Object.entries(PLACE).find(([, place]) => place === x)?.[0]

/** What holds for every frame of every walk */
function check(frames: Shown[]) {
  for (const f of frames) {
    if (!f.pose) continue
    // The world is the one the pose is in, drawn or not
    expect(f.world).toBe(worldAt(f.pose.x))
    if (f.outcome === 'scene') {
      expect(f.drew[0]).toBe(f.world)
      expect([f.x, f.z]).toEqual([f.pose.x, f.pose.z])
      expect(f.fov).toBe(f.world === 'b' ? 60 : 75)
      expect(f.colorShare).toBeLessThan(1)
      expect(f.laid).toEqual(f.color === null ? null : { color: f.color, share: f.colorShare })
      expect(f.drew).toHaveLength(f.color === null ? 1 : 2)
    }
    if (f.outcome === 'color') expect([f.drew, f.colorShare]).toEqual([[f.color], 1])
    expect(f.color === null).toBe(f.colorShare === 0)
    expect(f.postReadyRise).toBe(false)
  }
  for (const [i, f] of frames.entries()) {
    const before = frames[i - 1]
    if (before?.pose) expect([f.epoch >= before.epoch, f.tDevUs! >= before.tDevUs!]).toEqual([true, true])
  }
}

// ---- the tests ----

describe('worlds given to the host', () => {
  it('are drawn from the first on, and refused if one of them cannot be', async () => {
    const { host, frame, report } = await readyHost(), policy = { colorMaps: 1, pointLightShadowsOff: 0 }
    expect(host.info()).toMatchObject({ worlds: ['a', 'b', 'c'], world: 'a', ready: true, policy })
    expect(linkErrors({ type: 'render.report', t: 0, data: report })).toEqual([])
    expect(frame(0)).toMatchObject({ outcome: 'no_pose', world: 'a', drew: [BLACK] })
    host.setPose(poseAt(0, 0, 'a'))
    expect(frame(1)).toMatchObject({ outcome: 'scene', world: 'a', color: null, colorShare: 0, drew: ['a'] })

    const lamp = new THREE.PointLight()
    const lit = room('b')
    lit.scene.add(lamp)
    const refused: Array<[Record<string, RenderContent>, string, RegExp]> = [
      [rooms(), 'd', /"d" is none of the worlds \(a, b, c\)/],
      [{}, 'a', /"a" is none of the worlds \(none given\)/],
      [rooms(), 'toString', /is none of the worlds/],
      [{ a: room('a'), 'b/c': room('b') }, 'a', /world "b\/c" is not an id/],
      [{ a: room('a'), b: room('b', { fov: 0 }) }, 'a', /fov/],
      [{ a: room('a'), b: { ...lit, cues: new Map([['lamp', lamp]]) } }, 'a', /holds a light/],
      [{ a: room('a'), b: room('b', { settings: { shadows: true } }) }, 'a',
        /made for the renderer setting shadows = true, and the host draws with false/]
    ]
    for (const [worlds, initial, reason] of refused) expect(() => host.setWorlds(worlds, initial)).toThrow(reason)
    // What was refused has changed nothing
    expect(frame(2)).toMatchObject({ outcome: 'scene', world: 'a', drew: ['a'] })
    // One content has no world, and nothing leads to another
    host.setContent(room('only', { settings: { shadows: false } }))
    await host.warmUp()
    expect(host.info()).toMatchObject({ worlds: [], world: null })
    expect(frame(3)).toMatchObject({ outcome: 'scene', world: null, drew: ['only'] })
    expect(() => host.setRenderState({ epoch: 1, world: 'b' })).toThrow('there is no world b')
  })

  it('are all warmed up before ready: textures, programs, a pixel of each and of the colour', async () => {
    const { host, fake } = hostFor()
    const asset = (url: string, hash: string): RenderAsset => ({
      kind: 'texture', url, pointer: '/worlds/x/textures/t/image', loaded: true, status: 'loaded',
      sha256: hash.repeat(32), error: null
    })
    const wall = asset('/wall.png', 'ab'), floor = asset('/floor.png', 'cd'), other = asset('/other/wall.png', 'ef')
    const worlds = {
      a: room('a', { assets: [wall] }), b: room('b', { assets: [wall, floor], fov: 60 }),
      c: room('c', { assets: [other] })
    }
    const policy = { colorMaps: 1, pointLightShadowsOff: 0 }
    expect(host.setWorlds(worlds, 'a')).toEqual({ a: policy, b: policy, c: policy })
    const poses: Array<[string, number, number]> = []
    fake.onRender = (scene, camera) => {
      poses.push([scene.name, camera.position.x, (camera as THREE.PerspectiveCamera).fov])
      expect(fake.getScissor(new THREE.Vector4()).toArray()).toEqual([0, 0, 1, 1])
    }
    const report = await host.warmUp()
    expect(fake.callsOf('compileAsync').map(([, scene]) => scene.name)).toEqual(['a', 'b', 'c', COVER])
    // Every world from its own start, through its own lens
    expect(poses).toEqual([['a', 0, 75], ['b', 1000, 60], ['c', 2000, 75], [COVER, 0, undefined]])
    expect(fake.calls.slice(-2)).toEqual([['setClearColor', 0, 1], ['clear', true, true, true]])
    // Three materials and the colour's; every image once, with a name of its own
    expect(report).toMatchObject({ programs: 4, textures: 3 })
    expect(report.assets!.map(({ id, sha256 }) => [id, sha256]))
      .toEqual([['wall', wall.sha256], ['floor', floor.sha256], ['wall:2', other.sha256]])
  })

  it('have the program of their sky, also if two of them share it, but not their lights or their fog', async () => {
    const [day, night] = [new THREE.Texture(), new THREE.Texture()]
    const lamp = new THREE.PointLight(), haze = new THREE.FogExp2(0x808080, 0.01)
    for (const change of [({ scene }: RenderContent) => { scene.add(lamp) }, ({ scene }: RenderContent) => { scene.fog = haze }]) {
      const worlds = rooms()
      worlds.a.scene.background = worlds.b.scene.background = day
      worlds.c.scene.background = night
      change(worlds.b)
      // From every world to every other
      const switches: Switch[] = [[3, 'c'], [6, 'b'], [9, 'a'], [12, 'b'], [15, 'c'], [18, 'a']]
      const { frames, host } = await play(walk(24, switches), { worlds })
      check(frames)
      // Three materials, the colour's, and one for a sky in the light of a and c, one in that of b
      expect(host.info()).toMatchObject({ programs: 6, postReadyRises: 0 })
    }
  })

  it('need every asset of every world', async () => {
    const missing: RenderAsset = {
      kind: 'skybox', url: '/sky.exr', pointer: '/worlds/b/environment/skybox/image', loaded: false,
      status: 'failed', sha256: null, error: 'HTTP 404'
    }
    const { host, fake } = hostFor()
    host.setWorlds({ a: room('a'), b: room('b', { assets: [missing] }) }, 'a')
    await expect(host.warmUp()).rejects.toThrow(AssetLoadError)
    expect(fake.callsOf('compileAsync')).toEqual([])
  })

  it('stay on the GPU if they are given again with others; at the end all are freed, and the context', async () => {
    const { host, fake, worlds } = await readyHost()
    const freed: string[] = []
    const watch = ({ scene }: RenderContent) => {
      const { geometry, material } = scene.children[0] as THREE.Mesh<THREE.BoxGeometry, THREE.MeshBasicMaterial>
      const noted = () => freed.push(scene.name)
      geometry.addEventListener('dispose', noted)
      material.addEventListener('dispose', noted)
      material.map!.addEventListener('dispose', noted)
    }
    Object.values(worlds).forEach(watch)
    const d = room('d')
    watch(d)
    host.setWorlds({ a: worlds.a!, d }, 'd')
    expect(freed.sort()).toEqual(['b', 'b', 'b', 'c', 'c', 'c'])
    expect(host.ready).toBe(false)
    await host.warmUp()
    expect(host.info()).toMatchObject({ worlds: ['a', 'd'], world: 'd', programs: 3, textures: 2 })
    freed.length = 0
    let disposed = 0
    fake.dispose = () => { disposed++; expect([freed.length, fake.contextLost]).toEqual([6, false]) }
    host.dispose()
    expect([freed.sort(), disposed, fake.contextLost]).toEqual([['a', 'a', 'a', 'd', 'd', 'd'], 1, true])
  })

  it('are freed, and the context given back, only when the warm-up under way has ended', async () => {
    let end!: () => void
    const { host, fake } = hostFor({}, new Promise<void>(resolve => { end = resolve }))
    const worlds = rooms()
    let freed = 0
    for (const { scene } of Object.values(worlds)) {
      (scene.children[0] as THREE.Mesh).geometry.addEventListener('dispose', () => { freed++ })
    }
    host.setWorlds(worlds, 'a')
    const warming = host.warmUp()
    host.dispose()
    expect([freed, fake.contextLost]).toEqual([0, false])
    end()
    await expect(warming).rejects.toThrow(/content changed during the warm-up/)
    expect([freed, fake.contextLost, fake.callsOf('dispose').length]).toEqual([3, true, 1])
    // The worlds after the first were not compiled any more
    expect(fake.callsOf('compileAsync')).toHaveLength(1)
  })
})

describe.each(['latest', 'smooth'] as const)('a change of worlds (%s)', (mode) => {
  it.each([
    [20, 60], [250, 60], [20, 144], [100, 30]
  ])('is seen in the first frame with a pose of the new epoch, at %i samples and %i frames/s', async (hz, fps) => {
    const periodUs = 1e6 / hz, made = Math.round(0.4 * hz)
    const messages = walk(hz, [[made, 'b'], [2 * made, 'c']], { periodUs })
    const { frames, host } = await play(messages, { mode, periodUs, frameMs: 1000 / fps })
    check(frames)
    // Never before and never after: the world changes with the epoch, in one frame
    const drawn = frames.filter(f => f.pose)
    expect(drawn.map(f => f.world)).toEqual(drawn.map(f => ['a', 'b', 'c'][f.epoch]))
    for (const [epoch, world] of [[1, 'b'], [2, 'c']] as const) {
      const first = drawn.find(f => f.epoch === epoch)!
      expect([first.world, first.outcome, first.color]).toEqual([world, 'scene', null])
      expect(first.seq).toBeGreaterThan(epoch * made)
    }
    expect(host.info()).toMatchObject({ world: 'c', postReadyRises: 0, presentation: { late: 0, pending: 0 } })
    expect(host.counts()).toEqual({ programs: 4, textures: 3 })
  })

  it('shows the cues of the new world, and hides them there', async () => {
    const worlds = rooms()
    const cueOf = (world: World) => worlds[world].scene.children[0]!
    for (const world of ['a', 'b'] as const) {
      worlds[world].cues = new Map([[`cue_${world}`, cueOf(world)], ['both', cueOf(world)]])
    }
    // The same cue in both worlds; one change comes with the change of worlds
    const more = { 2: [{ cues: { both: false } }], 4: [{ cues: { cue_b: false } }], 7: [{ cues: { both: true } }] }
    const { host, frames } = await play(walk(12, [[4, 'b']], { more }), { mode, worlds })
    check(frames)
    expect([cueOf('a').visible, cueOf('b').visible, host.info().cueMisses]).toEqual([false, true, 0])
    expect(() => host.setRenderState({ cues: { cue_a: true } })).toThrow(/no cue cue_a/)
    const back = { seq: 11, epoch: 2, world: 'a', cues: { cue_b: true } }
    expect(() => host.setRenderState(back)).toThrow(/no cue cue_b/)
  })

  it('is one colour for a blank, from its sample to the one at which its time is over', async () => {
    for (const [duration, ends] of [[0.3, 6], [0.31, 7], [0.01, 1]] as const) {
      const { frames } = await play(walk(24, [[10, 'b', blank(duration, BLUE)]]), { mode })
      check(frames)
      for (const f of frames.filter(({ pose }) => pose)) {
        const hidden = f.seq! >= 10 && f.seq! < 10 + ends
        expect([f.seq, f.outcome, f.color]).toEqual([f.seq, hidden ? 'color' : 'scene', hidden ? BLUE : null])
        expect(f.world).toBe(f.seq! > 10 ? 'b' : 'a')
        // The task has not blanked the display
        expect([f.blank, f.frozen]).toEqual([false, false])
      }
    }
  })

  it('is the old world going under and the new one coming out for a fade, in device time', async () => {
    const { frames } = await play(walk(40, [[10, 'b', fade(1, BLUE)]]), { mode })
    check(frames)
    const passed = frames.filter(({ pose }) => pose).map(f => [f, at(f) - 500] as const)
    for (const [f, ms] of passed) {
      expect(f.colorShare).toBeCloseTo(ms < 0 || ms > 1000 ? 0 : 1 - Math.abs(ms / 500 - 1), 9)
      expect(f.world).toBe(ms < 500 ? 'a' : 'b')
      // What is seen of the old world is its last pose, and the frames say so
      if (ms >= 0 && ms < 500) expect([f.seq, f.seqNext, f.epoch, f.pose!.z]).toEqual([10, null, 0, -10])
      if (ms >= 500) expect(f.seq).toBeGreaterThanOrEqual(20)
    }
    // Between two epochs the pose history stands still; the fade does not
    const early = new Set(passed.filter(([, ms]) => ms > 0 && ms < 50).map(([f]) => f.colorShare))
    expect(early.size).toBe(mode === 'smooth' ? 3 : 0)
    expect(Math.max(...passed.map(([f]) => f.colorShare))).toBeGreaterThan(0.95)
  })

  it('waits under the colour if there is no pose of the new world at half time', async () => {
    // Half of the first is over before the next sample; of the second while samples 6 to 13 are missing
    for (const [transition, missing] of [[fade(0.04, BLUE), 0], [fade(0.6, BLUE), 8]] as const) {
      const messages = walk(30, [[5, 'b', transition]])
      for (let seq = 6; seq <= 5 + missing; seq++) messages[seq] = []
      const { frames } = await play(messages, { mode })
      check(frames)
      const under = frames.filter(f => f.world === 'a' && f.pose).map(f => f.colorShare)
      expect(under).toEqual([...under].sort((x, y) => x - y))
      expect(under.at(-1)).toBe(mode === 'smooth' ? 1 : 0)
      const first = frames.find(f => f.world === 'b')!
      expect([first.seq, first.colorShare]).toEqual([6 + missing, missing ? expect.closeTo(0.5, 1) : 0])
    }
  })

  it('leaves black black and the flags to the task: they hold from their own sample on', async () => {
    const more: More = {
      5: [{ freeze: true }], 8: [{ display: 'blank' }], 11: [{ display: 'on' }], 25: [{ freeze: false }]
    }
    const { frames } = await play(walk(40, [[5, 'b', fade(1, WHITE)]], { more }), { mode })
    check(frames)
    for (const f of frames.filter(({ pose }) => pose)) {
      // The moment the frame stands at, though the pose is held back
      const seq = Math.floor(at(f) / 50 + 1e-6)
      expect([seq, f.blank, f.frozen]).toEqual([seq, seq >= 8 && seq < 11, seq > 5 && seq < 25])
      if (!f.blank) continue
      expect([f.outcome, f.drew, f.color, f.colorShare, f.world]).toEqual(['blank', [BLACK], null, 0, 'a'])
    }
  })
})

describe('a change before a transition has ended', () => {
  /** What is seen at a device time, ms, in steps of 5: the world, from where, the colour and its share */
  async function seen(switches: Switch[]) {
    const { frames, host } = await play(walk(40, switches), { mode: 'smooth', delayMs: 0, frameMs: 5 })
    check(frames)
    expect(host.info().postReadyRises).toBe(0)
    return (ms: number) => {
      const { world, color, colorShare, pose, outcome } = frames[ms / 5 + 10]!
      return { world, color, share: Number(colorShare.toFixed(3)), z: pose!.z, outcome }
    }
  }

  it('leaves the old colour until the new epoch, so that the world in between is never seen', async () => {
    // Grey for 2 s from sample 10; at sample 20 a cut, or black, to the third world
    for (const [second, color, share] of [[CUT, null, 0], [blank(0.5), BLACK, 1]] as const) {
      const shown = await seen([[10, 'b', blank(2, '#808080')], [20, 'c', second]])
      expect(shown(495)).toMatchObject({ world: 'a', color: null })
      expect(shown(500)).toMatchObject({ world: 'a', color: '#808080', share: 1 })
      expect(shown(995)).toMatchObject({ world: 'b', color: '#808080', share: 1 })
      // The change was made at 1000 ms, and the first pose in the third world is that of 1050 ms
      expect(shown(1045)).toMatchObject({ world: 'b', color: '#808080', share: 1, outcome: 'color' })
      expect(shown(1050)).toMatchObject({ world: 'c', color, share })
      expect(shown(1500)).toMatchObject({ world: 'c', color: null, share: 0 })
    }
  })

  it('leaves it also if the change comes at the very sample at which the transition ends', async () => {
    // As when the task goes on at world:switched: with the end of the first said, and without
    const ended: More = { 16: [{ epoch: 1, world: 'b', transition: null }] }
    for (const more of [{}, ended]) {
      const messages = walk(40, [[10, 'b', blank(0.3, BLUE)], [16, 'c']], { more })
      const pose = messages[16]!.pop()!
      messages[16]!.reverse().push(pose) // the end, then the change
      const { frames } = await play(messages, { mode: 'smooth', delayMs: 0, frameMs: 5 })
      check(frames)
      const world = (ms: number) => [frames[ms / 5 + 10]!.world, frames[ms / 5 + 10]!.color]
      expect([world(795), world(845), world(850)]).toEqual([['b', BLUE], ['b', BLUE], ['c', null]])
      expect(frames.filter(f => f.world === 'b' && f.outcome === 'scene')).toEqual([])
    }
  })

  it('holds a fade where it is for a cut, and covers it with the new colour for a blank', async () => {
    // Going under for 200 of 500 ms: the old world is seen, and nothing yet of the second
    for (const [second, color, share] of [[CUT, null, 0], [blank(0.2, WHITE), WHITE, 1]] as const) {
      const shown = await seen([[10, 'b', fade(1, BLUE)], [14, 'c', second]])
      expect(shown(690)).toMatchObject({ world: 'a', color: BLUE, share: 0.38, z: -10 })
      expect(shown(745)).toMatchObject({ world: 'a', color: BLUE, share: 0.4, z: -10 })
      expect(shown(750)).toMatchObject({ world: 'c', color, share, z: -15 })
    }
    // Coming out: the second world is seen, and stays as it is
    const shown = await seen([[10, 'b', fade(1, BLUE)], [26, 'c']])
    expect(shown(1300)).toMatchObject({ world: 'b', color: BLUE, share: 0.4 })
    expect(shown(1345)).toMatchObject({ world: 'b', color: BLUE, share: 0.4, z: -26 })
    expect(shown(1350)).toMatchObject({ world: 'c', color: null, z: -27 })
  })

  it('goes on under a new fade from what is seen, the old colour with it', async () => {
    const shown = await seen([[10, 'b', fade(1, BLACK)], [14, 'c', fade(1, BLACK)]])
    // 40 % black already; what is left of the old world goes under in the half of the second fade
    expect(shown(700)).toMatchObject({ world: 'a', share: 0.4, z: -10 })
    expect(shown(950)).toMatchObject({ world: 'a', share: 0.7, z: -10 })
    expect(shown(1195)).toMatchObject({ world: 'a', share: 0.994, z: -10 })
    expect(shown(1200)).toMatchObject({ world: 'c', color: BLACK, share: 1, z: -24, outcome: 'color' })
    expect(shown(1450)).toMatchObject({ world: 'c', share: 0.5 })
    expect(shown(1700)).toMatchObject({ world: 'c', color: null, share: 0 })
    // Two colours: a blank in white goes over into the blue of the fade, and never lets a world through
    const mixed = await seen([[10, 'b', blank(5, WHITE)], [20, 'c', fade(1, BLUE)]])
    expect(mixed(1000)).toMatchObject({ world: 'b', color: WHITE, share: 1 })
    expect(mixed(1250)).toMatchObject({ world: 'b', color: '#90a0b0', share: 1 }) // half white, half blue
    expect(mixed(1500)).toMatchObject({ world: 'c', color: BLUE, share: 1 })
    expect(mixed(1750)).toMatchObject({ world: 'c', color: BLUE, share: 0.5 })
    // Half black, and a quarter white over it: what is left of the world is 0.5 * 0.75
    const both = await seen([[10, 'b', fade(1, BLACK)], [15, 'c', fade(1, WHITE)]])
    expect(both(875)).toMatchObject({ world: 'a', color: '#666666', share: 0.625 })
  })

  it('counts only the last of several changes at one sample', async () => {
    const shown = await seen([[10, 'b', blank(2, WHITE)], [10, 'c']])
    expect(shown(545)).toMatchObject({ world: 'a', color: null })
    expect(shown(550)).toMatchObject({ world: 'c', color: null })
    const back = await seen([[10, 'b'], [10, 'a', blank(0.2, WHITE)]])
    expect(back(520)).toMatchObject({ world: 'a', color: WHITE })
    expect(back(700)).toMatchObject({ world: 'a', color: null, z: -14 })
  })

  it('takes a chain of changes, each before the last has ended', async () => {
    const shown = await seen([[10, 'b', fade(1)], [12, 'c', fade(1)], [14, 'a', fade(1)], [16, 'b', fade(0.4)]])
    const shares = [500, 550, 600, 650, 700, 750, 800, 900, 995].map(ms => shown(ms))
    expect(shares.every(({ world, z }) => world === 'a' && z === -10)).toBe(true)
    expect(shares.map(({ share }) => share)).toEqual([...shares.map(({ share }) => share)].sort((x, y) => x - y))
    expect(shown(1000)).toMatchObject({ world: 'b', share: 1, z: -20 })
    expect(shown(1200)).toMatchObject({ world: 'b', share: 0 })
  })
})

describe('a change that keeps the agent\'s place', () => {
  /**
   * What is seen at a device time, ms, of a walk along z, 1 cm in every sample of 50 ms; `kept`: whether each of the
   * changes keeps the place. One that does not puts the agent 100 cm to the side, and so does a teleport, after the
   * changes of the sample `teleportAt`.
   */
  async function seen(changes: Array<[...Switch, kept: boolean]>, mode: DisplayMode = 'smooth', teleportAt = -1) {
    let x = 0, epoch = 0
    const messages = Array.from({ length: 40 }, (_, seq): HostMessage[] => {
      const t_dev_us = seq * PERIOD_US, pose = { ...poseAt(seq, epoch, 'a'), x }
      const made = changes.filter(([at]) => at === seq).map(([, world, transition = CUT, kept]): HostMessage => {
        if (!kept) x += 100
        return { type: 'render_state', change: { seq, epoch: ++epoch, t_dev_us, world, transition, ...(kept ? { kept } : {}) } }
      })
      if (seq === teleportAt) {
        x += 100
        epoch++
      }
      return [...made, { type: 'pose', pose }]
    })
    const { frames, host } = await play(messages, { mode, delayMs: 0, frameMs: 5 })
    expect(host.info()).toMatchObject({ postReadyRises: 0, presentation: { late: 0, pending: 0 } })
    return (ms: number) => {
      const { world, color, colorShare, pose, seq, seqNext, epoch, drew } = frames[ms / 5 + (mode === 'smooth' ? 10 : 0)]!
      return {
        world, color, share: Number(colorShare.toFixed(3)), x: pose!.x, z: Number(pose!.z.toFixed(3)), seq, seqNext, epoch,
        drew: drew[0]
      }
    }
  }

  it('is seen from its own sample on, and drawn from that to the next: nothing stands still', async () => {
    const shown = await seen([[10, 'b', CUT, true]])
    expect(shown(495)).toMatchObject({ world: 'a', z: -9.9, seq: 9, seqNext: 10, epoch: 0 })
    expect(shown(500)).toMatchObject({ world: 'b', z: -10, seq: 10, epoch: 1, drew: 'b' })
    expect(shown(525)).toMatchObject({ world: 'b', z: -10.5, seq: 10, seqNext: 11, epoch: 1 })
    expect(shown(550)).toMatchObject({ world: 'b', z: -11, seq: 11, epoch: 1 })
    // The newest pose moves by a whole sample, as always: the first of the new epoch is the first in the new world
    const latest = await seen([[10, 'b', CUT, true]], 'latest')
    expect([545, 550].map(latest)).toMatchObject([{ world: 'a', z: -10, seq: 10 }, { world: 'b', z: -11, seq: 11 }])
    // One that puts the agent on a spawn still waits for its first pose there
    const put = await seen([[10, 'b', CUT, false]])
    expect(put(545)).toMatchObject({ world: 'a', x: 0, z: -10, seq: 10, seqNext: null, epoch: 0 })
    expect(put(550)).toMatchObject({ world: 'b', x: 100, z: -11, epoch: 1 })
  })

  it('lets a fade cover the old world while the agent runs on in it', async () => {
    const shown = await seen([[10, 'b', fade(1, BLUE), true]])
    expect([625, 750, 995].map(shown)).toMatchObject([
      { world: 'a', drew: 'a', color: BLUE, share: 0.25, z: -12.5, epoch: 1 }, { world: 'a', share: 0.5, z: -15 },
      { world: 'a', share: 0.99, z: -19.9 },
    ])
    expect([1000, 1250, 1500].map(shown)).toMatchObject([
      { world: 'b', share: 1, z: -20 }, { world: 'b', drew: 'b', share: 0.5, z: -25 }, { world: 'b', share: 0, z: -30 },
    ])
  })

  it('goes on under the next change if that keeps the place too, and stands where that does not', async () => {
    // At 700 ms, 40 % under, a second fade: to c, whose own half is over at 1200
    const on = await seen([[10, 'b', fade(1), true], [14, 'c', fade(1), true]])
    expect([725, 950, 1200].map(on)).toMatchObject([
      { world: 'a', z: -14.5 }, { world: 'a', z: -19, share: 0.7 }, { world: 'c', z: -24, share: 1 },
    ])
    const away = await seen([[10, 'b', fade(1), true], [14, 'c', fade(1), false]])
    expect([675, 950, 1200].map(away)).toMatchObject([
      { world: 'a', x: 0, z: -13.5 }, { world: 'a', x: 0, z: -14, share: 0.7 }, { world: 'c', x: 100, z: -24 },
    ])
    // The first has put the agent elsewhere: what is left of the old world stands, whatever comes then
    const held = await seen([[10, 'b', fade(1), false], [14, 'c', fade(1), true]])
    expect([675, 950, 1200].map(held)).toMatchObject([
      { world: 'a', x: 0, z: -10 }, { world: 'a', x: 0, z: -10, share: 0.7 }, { world: 'c', x: 100, z: -24 },
    ])
  })

  it.each(['latest', 'smooth'] as const)('holds the old world where the agent was before it was put somewhere in the new one, %s', async (mode) => {
    const shown = await seen([[10, 'b', fade(1), true]], mode, 14)
    expect([650, 750, 950, 1250].map(shown)).toMatchObject([
      { world: 'a', x: 0, z: -13 }, { world: 'a', x: 0, z: -14, share: 0.5 }, { world: 'a', x: 0, z: -14, share: 0.9 }, { world: 'b', x: 100, z: -25 },
    ])
    // At the sample of the change itself it has not been in the new world at all
    const atOnce = await seen([[10, 'b', fade(1), true]], mode, 10)
    expect([750, 950, 1250].map(atOnce)).toMatchObject([{ world: 'a', x: 0, z: -10 }, { world: 'a', x: 0, z: -10 }, { world: 'b', x: 100, z: -25 }])
    // Nor does another change bring it back into sight there
    const again = await seen([[10, 'b', fade(1), true], [16, 'c', fade(1), true]], mode, 14)
    expect([950, 1250].map(again)).toMatchObject([{ world: 'a', x: 0, z: -14 }, { world: 'a', x: 0, z: -14 }])
  })

  it('says so with the world it leads to, and with nothing else', () => {
    const change = { seq: 4, epoch: 2, t_dev_us: 200_000, world: 'b', kept: true as const }
    expect(checkRenderStateChange(change)).toEqual(change)
    expect(() => checkRenderStateChange({ seq: 4, epoch: 2, display: 'on', kept: true })).toThrow(/comes with the world/)
    expect(() => checkRenderStateChange({ ...change, kept: false as never })).toThrow(/kept is true, or not there/)
  })
})

describe('changes of worlds as messages', () => {
  it('are checked and copied; what they need of their sample is asked for', () => {
    const transition = { type: 'fade', duration: 1.5, color: '#AABBCC', motion: 'continue' } as const
    const change = { seq: 4, epoch: 2, t_dev_us: 200_000, world: 'b', transition }
    const copy = checkRenderStateChange(change)
    expect(copy).toEqual({ ...change, transition: { ...transition, color: '#aabbcc' } })
    expect(copy.transition).not.toBe(transition)
    for (const less of [{ epoch: 1, world: 'b' }, { seq: 1, epoch: 1, transition: null }]) {
      expect(checkRenderStateChange(less)).toEqual(less)
    }
    const stamped = { seq: 4, epoch: 2, t_dev_us: 200_000, world: 'b' }
    const bad: Array<[object, RegExp]> = [
      [{ world: 'b' }, /carries the epoch that begins/],
      [{ epoch: 1, world: 'a/b' }, /is not an id/],
      [{ epoch: 1, world: 7 }, /is not an id/],
      [{ ...stamped, world: undefined, transition }, /comes with the world/],
      [{ epoch: 2, world: 'b', transition }, /carries the seq and t_dev_us/],
      [{ ...stamped, t_dev_us: undefined, transition }, /carries the seq and t_dev_us/],
      [{ ...stamped, t_dev_us: 0.5 }, /t_dev_us must be/],
      [{ ...stamped, transition: { ...transition, type: 'crossfade' } }, /type must be 'cut', 'blank' or 'fade'/],
      [{ ...stamped, transition: { ...transition, duration: 0 } }, /duration must be/],
      [{ ...stamped, transition: { ...transition, color: 'red' } }, /color must be/],
      [{ ...stamped, transition: 'cut' }, /transition must be an object/],
      [{ ...stamped, transition: '' }, /transition must be an object/]
    ]
    for (const [value, reason] of bad) {
      expect(() => checkRenderStateChange(value as RenderStateChange)).toThrow(reason)
    }
  })

  it('may come before the pose of their sample, and are counted if they come too late', () => {
    const pose = (seq: number, epoch: number) => poseAt(seq, epoch, epoch ? 'b' : 'a')
    const change = (transition: CompiledWorldTransition) =>
      ({ seq: 1, epoch: 1, t_dev_us: PERIOD_US, world: 'b', transition })
    const start = () => {
      const p = createPresentation({ mode: 'latest', samplePeriodUs: PERIOD_US })
      p.startIn('a')
      p.push(pose(0, 0), 0)
      const shown = (t: number) => {
        const { world, colorShare, pose: at } = p.frame(t)
        return [world, colorShare, at!.z]
      }
      return { p, shown }
    }
    const early = start()
    early.p.change(change(fade(0.2)))
    expect(early.shown(1)).toEqual(['a', 0, -0])
    const expected = [['a', 0, -1], ['a', 0.5, -1], ['b', 1, -3], ['b', 0.5, -4], ['b', 0, -5]]
    for (const [i, picture] of expected.entries()) {
      early.p.push(pose(i + 1, i > 0 ? 1 : 0), (i + 1) * 50)
      expect(early.shown((i + 1) * 50 + 1)).toEqual(picture)
    }
    expect(early.p.late).toBe(0)

    // A frame between the pose and its change shows the old world once more without the colour
    const between = start()
    between.p.push(pose(1, 0), 50)
    expect(between.shown(51)).toEqual(['a', 0, -1])
    between.p.change(change(blank(0.1)))
    expect([between.p.late, between.shown(52)]).toEqual([1, ['a', 1, -1]])
    // A cut has nothing to show at its own sample
    const cutBetween = start()
    cutBetween.p.push(pose(1, 0), 50)
    cutBetween.shown(51)
    cutBetween.p.change(change(CUT))
    expect(cutBetween.p.late).toBe(0)

    // Later than the first pose of its epoch: the old world was drawn from it. The rest is as it should be
    const late = start()
    late.p.push(pose(1, 0), 50)
    late.p.push(pose(2, 1), 100)
    expect(late.shown(101)).toEqual(['a', 0, -2])
    late.p.change(change(fade(0.2)))
    expect([late.p.late, late.shown(102)]).toEqual([1, ['a', 0.5, -1]])
    late.p.push(pose(3, 1), 150)
    expect(late.shown(151)).toEqual(['b', 1, -3])
  })

  it('may end a transition before its time, from their own sample on or at once', () => {
    const atThree = { seq: 3, epoch: 1, transition: null }
    for (const [end, colours] of [
      [atThree, [1, 1, 0]], [{ ...atThree, world: 'b' }, [1, 1, 0]], [{ transition: null }, [1, 0, 0]]
    ] as const) {
      const p = createPresentation({ mode: 'latest', samplePeriodUs: PERIOD_US })
      p.startIn('a')
      p.push(poseAt(1, 0, 'a'), 50)
      p.change({ seq: 1, epoch: 1, t_dev_us: PERIOD_US, world: 'b', transition: blank(60) })
      const shares = [p.frame(51).colorShare]
      p.change(end)
      for (const seq of [2, 3]) {
        p.push(poseAt(seq, 1, 'b'), seq * 50)
        shares.push(p.frame(seq * 50 + 1).colorShare)
      }
      expect(shares).toEqual(colours)
      // Said of another world, it is a change to that one
      p.change({ seq: 3, epoch: 2, world: 'c', transition: null })
      p.push(poseAt(4, 2, 'c'), 200)
      expect(p.frame(201)).toMatchObject({ world: 'c', color: null })
    }
  })

  it('may begin without a pose of the old world: the colour hides what is not there', () => {
    const p = createPresentation({ mode: 'latest', samplePeriodUs: PERIOD_US })
    p.startIn('a')
    p.change({ seq: 1, epoch: 1, t_dev_us: PERIOD_US, world: 'b', transition: fade(0.2) })
    p.push(poseAt(2, 1, 'b'), 100)
    expect(p.frame(101)).toMatchObject({ world: 'b', colorShare: 1 })
  })

  it('may be told without a sample, by who puts the agent somewhere between two', () => {
    const { host, frame } = hostFor()
    host.setWorlds(rooms(), 'a')
    host.setPose(poseAt(0, 0, 'a'))
    host.setRenderState({ epoch: 1, world: 'b' })
    expect(frame(0).world).toBe('a')
    host.setPose(poseAt(1, 0, 'a'))
    expect(frame(1).world).toBe('a')
    host.setPose(poseAt(2, 1, 'b'))
    expect(frame(2)).toMatchObject({ world: 'b', epoch: 1 })
    // Worlds given anew begin at the beginning, and a change that had not been seen yet leads nowhere
    host.setRenderState({ seq: 4, epoch: 2, world: 'a' })
    const worlds = rooms(), cue = worlds.c.scene.children[0]!
    host.setWorlds({ ...worlds, c: { ...worlds.c, cues: new Map([['cue', cue]]) } }, 'c')
    host.setRenderState({ seq: 4, epoch: 2, cues: { cue: false } })
    for (const seq of [3, 4]) {
      host.setPose(poseAt(seq, seq - 2, 'c'))
      expect(frame(seq)).toMatchObject({ world: 'c', epoch: seq - 2 })
    }
    expect([cue.visible, host.info().cueMisses]).toEqual([false, 0])
  })

  it('may be told so before the first pose of a world that the task has just led to', () => {
    // The task leads to c, under white for a minute, and an author puts the agent into b, or back into a
    for (const mode of ['latest', 'smooth'] as const) for (const to of ['b', 'a'] as const) {
      const p = createPresentation({ mode, samplePeriodUs: PERIOD_US, delayUs: 0 })
      p.startIn('a')
      p.push(poseAt(1, 0, 'a'), 50)
      p.change({ seq: 1, epoch: 1, t_dev_us: PERIOD_US, world: 'c', transition: blank(60, WHITE) })
      p.change({ epoch: 1, world: to })
      expect(p.frame(50)).toMatchObject({ world: 'a', color: WHITE, colorShare: 1 })
      p.push(poseAt(2, 1, to), 100)
      expect(p.frame(100)).toMatchObject({ world: to, color: null, colorShare: 0, pose: { x: PLACE[to] } })
    }
  })

  it('may blank the display without a sample, in the middle of a fade: the old world does not come back', () => {
    const p = createPresentation({ mode: 'latest', samplePeriodUs: PERIOD_US })
    p.startIn('a')
    p.push(poseAt(1, 0, 'a'), 50)
    p.change({ seq: 1, epoch: 1, t_dev_us: PERIOD_US, world: 'b', transition: fade(1, BLUE) })
    p.push(poseAt(2, 1, 'b'), 100)
    expect(p.frame(100)).toMatchObject({ world: 'a', display: 'on', color: BLUE, colorShare: expect.closeTo(0.1, 9) })
    p.change({ display: 'blank' })
    expect(p.frame(101)).toMatchObject({ world: 'a', display: 'blank' })
    p.change({ display: 'on' })
    expect(p.frame(102)).toMatchObject({ world: 'a', display: 'on', colorShare: 1 })
  })
})

describe('a replay', () => {
  it('shows the same at the same device time, however often and when else frames are drawn', async () => {
    const switches: Switch[] = [
      [6, 'b', fade(0.45, BLUE)], [9, 'c', blank(0.33)], [20, 'a', fade(0.7)], [40, 'b'],
      [41, 'c', fade(0.3, WHITE)]
    ]
    const more = { 24: [{ display: 'blank' as const }], 26: [{ display: 'on' as const }] }
    const run = async (frameMs: number, delayMs: number) => {
      const { frames } = await play(walk(60, switches, { more }), { mode: 'smooth', frameMs, delayMs })
      check(frames)
      return new Map(frames.filter(f => f.pose).map((f) => {
        const { tDevUs, world, color, colorShare, outcome, seq, epoch, drew } = f
        return [Math.round(tDevUs!), { world, color, share: colorShare.toFixed(9), outcome, seq, epoch, drew }]
      }))
    }
    const [all, some, others] = [await run(5, 0), await run(35, 0), await run(15, 5)]
    for (const run of [some, others]) {
      const same = [...run].filter(([us]) => all.has(us))
      expect(same.length).toBeGreaterThan(80)
      for (const [us, picture] of same) expect([us, picture]).toEqual([us, all.get(us)])
    }
  })

  it('finds the share of a fade in the time of its frames, also where the pose is held', () => {
    // Half out of the colour an author puts the agent away: until its first pose there only the fade goes on
    const p = createPresentation({ mode: 'smooth', samplePeriodUs: PERIOD_US, delayUs: PERIOD_US })
    p.startIn('a')
    p.push(poseAt(10, 0, 'a'), 500)
    p.change({ seq: 10, epoch: 1, t_dev_us: 500_000, world: 'b', transition: fade(0.4) })
    for (const seq of [11, 12, 13, 14, 15]) p.push(poseAt(seq, 1, 'b'), seq * 50)
    p.change({ epoch: 2, world: 'c' })
    p.push(poseAt(16, 2, 'c'), 800)
    const shown = (ms: number) => {
      const { world, pose, colorShare } = p.frame(ms + 50)
      return [world, pose!.z, pose!.t_dev_us / 1000, Number(colorShare.toFixed(6))]
    }
    expect([600, 650, 725, 750, 760, 790, 800].map(shown)).toEqual([
      ['a', -10, 600, 0.5], ['a', -10, 650, 0.75], ['b', -14.5, 725, 0.875], ['b', -15, 750, 0.75],
      ['b', -15, 760, 0.7], ['b', -15, 790, 0.55], ['c', -16, 800, 0]
    ])
  })
})

describe('walks at random', () => {
  interface Arrival { at: number, pose?: HostPose, change?: RenderStateChange }

  /**
   * What a task and an author do on 60 samples, as it arrives, and the world of every epoch. What is done at a
   * sample comes before its pose, as from a task, or after it, as from an operator who steps in. `kept`: the
   * agent stays where it is with every change, and no author puts it elsewhere
   */
  function stroll({ fraction, below }: Random, kept = false) {
    const one = <T>(list: readonly T[]): T => list[below(list.length)]!
    const periodUs = one([4000, 20_000, 50_000]), jitterMs = one([0, 3, 20])
    const often = one([0.02, 0.1, 0.4]), longest = one([0.02, 0.2, 1])
    const arrivals: Arrival[] = [], worlds: World[] = ['a']
    let at = 0, epoch = 0, ends = Infinity
    for (let seq = 0; seq < 60; seq++) {
      const t_dev_us = seq * periodUs
      at = Math.max(at, t_dev_us / 1000 + fraction() * jitterMs)
      if (seq > 0 && !kept && fraction() < often / 4) {
        // An author puts the agent somewhere, sometimes in the very epoch that a switch has just begun
        const world = one(['a', 'b', 'c'] as const), next = Math.max(epoch + 1, worlds.length - 1)
        worlds[next] = world
        arrivals.push({ at, change: { epoch: next, world } })
        ends = Infinity
      }
      epoch = worlds.length - 1
      const { length } = arrivals, pose = { ...poseAt(seq, epoch, kept ? 'a' : worlds[epoch]!), t_dev_us }
      if (t_dev_us >= ends) {
        arrivals.push({ at, change: { seq, epoch, t_dev_us, world: worlds[epoch], transition: null } })
        ends = Infinity
      }
      /** The task blanks the display, or shows the world again, before or after it goes to another one */
      const turn = () => {
        if (fraction() >= often) return
        const display = one(['blank', 'on'] as const)
        arrivals.push({ at, change: { seq, epoch: worlds.length - 1, t_dev_us, display } })
      }
      turn()
      for (let i = 0; i < 2 && fraction() < often; i++) {
        const world = one(['a', 'b', 'c'] as const), duration = 0.001 + fraction() * longest
        const transition = one([CUT, blank(duration, WHITE), fade(duration, BLUE), fade(duration)])
        const change = { seq, epoch: worlds.push(world) - 1, t_dev_us, world, transition }
        arrivals.push({ at, change: kept ? { ...change, kept } : change })
        ends = transition === CUT ? Infinity : t_dev_us + Math.round(duration * 1e6)
      }
      turn()
      arrivals.splice(fraction() < 0.5 ? length : arrivals.length, 0, { at, pose })
    }
    return { arrivals, worlds, periodUs, endMs: at + periodUs / 500 }
  }

  it.each(['latest', 'smooth'] as const)('keep the rules, whatever comes when, in %s presentation', (mode) => {
    const wrong: string[] = []
    let coloured = 0
    for (let seed = 0; seed < 300; seed++) {
      const random = createRandom(seed), { arrivals, worlds, periodUs, endMs } = stroll(random)
      const delayUs = [undefined, 0, 3 * periodUs][seed % 3]
      const run = (times: number[]) => {
        const p = createPresentation({ mode, samplePeriodUs: periodUs, delayUs }), waiting = [...arrivals]
        p.startIn('a')
        let us = -1
        return new Map(times.sort((s, t) => s - t).map((t) => {
          while (waiting.length && waiting[0]!.at <= t) {
            const { at, pose, change } = waiting.shift()!
            if (pose) p.push(pose, at)
            if (change) p.change(change)
          }
          const { pose, epoch, world, color, colorShare, display } = p.frame(t)
          const picture = JSON.stringify({ pose, world, color, colorShare, display }), place = pose && worldAt(pose.x)
          // One world and its own pose; the time, which gives the share, never goes back; and a true share
          const isRight = (!pose || (world === worlds[epoch] && place === world && pose.t_dev_us >= us))
            && colorShare >= 0 && colorShare <= 1 && (color === null) === (colorShare === 0)
          if (!isRight) wrong.push(`seed ${seed}, ${t} ms, after ${us} µs: ${picture}`)
          us = pose?.t_dev_us ?? us
          if (color !== null) coloured++
          return [t, picture]
        }))
      }
      // The same is seen at the same time, whatever other frames there are
      const times = (n: number) => Array.from({ length: n }, () => random.fraction() * endMs)
      const some = times(40), few = run([...some]), many = run([...some, ...times(80)])
      for (const [t, picture] of few) {
        if (picture !== many.get(t)) wrong.push(`seed ${seed}, ${t} ms: ${picture} or ${many.get(t)}`)
      }
    }
    expect(wrong).toEqual([])
    expect(coloured).toBeGreaterThan(5000)
  })

  it.each(['latest', 'smooth'] as const)('go on as if nothing had changed if every change keeps the place, in %s presentation', (mode) => {
    const wrong: string[] = []
    let changed = 0
    for (let seed = 0; seed < 300; seed++) {
      const random = createRandom(seed), { arrivals, periodUs, endMs } = stroll(random, true)
      const [p, plain] = [0, 1].map(() => createPresentation({ mode, samplePeriodUs: periodUs, delayUs: [undefined, 3 * periodUs][seed % 2] }))
      p!.startIn('a')
      plain!.startIn('a')
      const waiting = [...arrivals], times = Array.from({ length: 80 }, () => random.fraction() * endMs)
      let before: string | null = 'a'
      for (const t of times.sort((s, u) => s - u)) {
        for (; waiting.length && waiting[0]!.at <= t; waiting.shift()) {
          const { at, pose, change } = waiting[0]!
          if (pose) p!.push(pose, at)
          if (pose) plain!.push({ ...pose, epoch: 0 }, at)
          if (change) p!.change(change)
        }
        const { pose, world } = p!.frame(t), { pose: other } = plain!.frame(t)
        const place = (at: typeof pose) => at && [at.x, at.z, at.seq_shown, at.seq_after, at.alpha].join()
        if (place(pose) !== place(other)) wrong.push(`seed ${seed}, ${t} ms: ${place(pose)} instead of ${place(other)}`)
        if (world !== before) changed++
        before = world
      }
    }
    expect(wrong).toEqual([])
    expect(changed).toBeGreaterThan(500)
  })
})

describe('the frame log of several worlds', () => {
  it('names the world of every frame, one per batch, in valid reports, also when a send has failed', async () => {
    const reports: Array<Extract<RenderReportData, { kind: 'frames' }>> = []
    let broken = 0
    const frameLog = createFrameLog({
      world: 'a',
      send(report) {
        if (broken-- > 0) throw new Error('the port is gone')
        expect(linkErrors({ type: 'render.report', t: 0, data: report })).toEqual([])
        if (report.kind === 'frames') reports.push(structuredClone(report))
      }
    })
    const switches: Switch[] = [[10, 'b', fade(0.4)], [30, 'c'], [31, 'a']]
    const { frames, host } = await play(walk(60, switches), { mode: 'smooth', frameLog })
    broken = 1
    host.stop() // the last batches: one fails, the rest goes out with the end
    host.dispose()
    const logged = reports.flatMap(({ world, frames }) => frames.map(f => ({ ...f, world })))
    expect(logged.map(f => f.frame)).toEqual(frames.map((_, i) => i))
    expect(logged.map(f => f.world)).toEqual(frames.map(f => f.world))
    expect(new Set(logged.map(f => f.world))).toEqual(new Set(['a', 'b', 'c']))
    for (const { frames } of reports) expect(frames.length).toBeGreaterThan(0)
    // While the old world goes under, the frames name its last sample, and their device time goes on: with
    // the task's record of the change it says how much of the colour there was
    const under = logged.filter(f => f.seq === 10 && f.world === 'a').map(f => f.t_dev_us!)
    expect(under.length).toBeGreaterThan(8)
    expect(new Set(under).size).toBe(under.length)
  })

  it.each(['latest', 'smooth'] as const)('says of every frame what of the world was seen (%s)', async (mode) => {
    const reports: RenderReportData[] = []
    const frameLog = createFrameLog({ world: 'a', send: report => { reports.push(structuredClone(report)) } })
    // A blank, a fade that the task blanks for a moment, and one in the dark that ends after it
    const switches: Switch[] = [[10, 'b', blank(0.3, BLUE)], [20, 'c', fade(1)], [50, 'a', fade(1, BLUE)]]
    const more: More = {
      22: [{ display: 'blank' }], 25: [{ display: 'on' }], 45: [{ display: 'blank' }], 56: [{ display: 'on' }]
    }
    const { frames, host } = await play(walk(80, switches, { more }), { mode, frameLog })
    host.dispose()
    check(frames)
    const flags = reports.flatMap(report => (report.kind === 'frames' ? report.frames.map(f => f.flags) : []))
    const { blank: black, veiled, covered } = FRAME_FLAGS
    expect(flags).toEqual(frames.map(({ outcome, color, blank }) =>
      (blank ? black : 0) + (color === null ? 0 : veiled) + (outcome === 'color' ? covered : 0)))
    for (const kind of [0, black, veiled, veiled + covered]) expect(flags.filter(f => f === kind).length).toBeGreaterThan(5)
  })
})

describe('worlds of an experiment file', () => {
  beforeEach(() => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('share what they have in common: every image and sky is fetched and on the GPU once', async () => {
    const { readFileSync } = await import('node:fs')
    const folder = 'experiments/context-random/'
    const file = JSON.parse(readFileSync(`${REPO_ROOT}/public/${folder}context-random.experiment.json`, 'utf8'))
    const fetched: string[] = []
    vi.stubGlobal('fetch', (url: string) => {
      fetched.push(url)
      return fetchFromPublic(url)
    })
    const { ir } = compileExperiment(file, { rapierVersion: '0.14.0' })
    const loaders = createAssetLoaders({ manager: servedManager }), worlds: Record<string, RenderContent> = {}
    for (const id of Object.keys(ir!.worlds)) {
      worlds[id] = await loadSceneContent(sceneOf(ir!, id), loaders, path => `/${folder}${path}`)
    }
    const [dots, bars] = [worlds.dots!, worlds.bars!]
    // Both have the sky, the floor's shade and two images of their own
    expect([dots.assets.length, bars.assets.length, fetched.length, new Set(fetched).size]).toEqual([4, 4, 6, 6])
    expect(dots.scene.background).toBe(bars.scene.background)
    const { host, fake } = hostFor({ settings: ir!.renderer })
    host.setWorlds(worlds, 'dots')
    const report = await host.warmUp()
    expect(report.textures).toBe(6)
    expect(report.assets).toHaveLength(6)
    // The sky is one texture, not two with one image: three makes a cube map for each
    expect(new Set(fake.callsOf('initTexture').map(([, texture]) => texture)).size).toBe(8 - 1)
    host.dispose()
    expect(host.counts()).toEqual({ programs: 0, textures: 0 })
  })

  it('change as the task engine says, with the poses of the motion core', async () => {
    const world = (background: string) => ({
      fall: 'none', environment: { background }, spawns: { start: { position: [0, 0, 0] } },
      objects: [{ type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0] }]
    })
    const to = (id: string, type: string, duration: number, color: string) =>
      [{ switchWorld: { world: id, transition: { type, duration, color } } }]
    const file = {
      format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'a',
      worlds: { a: world('#111111'), b: world('#222222'), c: world('#333333') },
      task: {
        stateMachine: {
          initial: 'first',
          states: {
            first: { entry: [{ timer: { start: 'go', duration: 0.5 } }], on: { 'timer:go': [{ goto: 'fading' }] } },
            fading: { entry: to('b', 'fade', 0.6, BLUE), on: { 'world:switched': [{ goto: 'blank' }] } },
            // At the sample at which the fade has ended, and then at the one at which the blank has
            blank: { entry: to('c', 'blank', 0.2, WHITE), on: { 'world:switched': [{ goto: 'back' }] } },
            back: { entry: [{ switchWorld: 'a' }], on: { 'world:switched': [{ do: [{ display: 'blank' }] }] } }
          }
        }
      }
    }
    const { ir, diagnostics } = compileExperiment(file, { rapierVersion: '0.14.0' })
    expect(diagnostics.filter(d => d.severity === 'error')).toEqual([])
    const { host, frame } = hostFor()
    host.setWorlds(rooms(), 'a')
    await host.warmUp()
    const changes: TaskRenderChange[] = []
    const place = (x: number): TaskWorld =>
      ({ mover: createFreeMover({ x }), spawns: { start: { position: [x, 0, 0], yaw: 0 } } })
    const core = createCoreTask({
      task: ir!.task!, log() {}, renderState: made => changes.push(made), initialWorld: 'a',
      worlds: Object.fromEntries(Object.entries(PLACE).map(([id, x]) => [id, place(x)]))
    })
    const frames: Shown[] = []
    for (let seq = 0; seq < 40; seq++) {
      const t_dev_us = seq * PERIOD_US
      const pose = core.apply({ seq, seq_source: 'device', t_dev_us, dt_us: PERIOD_US, d: [1, 0, 0] })!
      // What the task side makes is what the host takes
      for (const made of changes.splice(0)) host.handleMessage({ type: 'render_state', change: made })
      host.handleMessage({ type: 'pose', pose })
      frames.push(frame(seq * 50))
    }
    check(frames)
    const isPlain = ({ outcome, color }: Shown) => outcome === 'scene' && color === null
    const runs = frames.map(f => (isPlain(f) ? f.world : `${f.world} ${f.outcome}`))
      .filter((run, i, all) => run !== all[i - 1])
    // World b is seen coming out of the colour, and c, which the task leaves when its blank ends, not at all
    expect(runs).toEqual(['a', 'a scene', 'b color', 'b scene', 'b color', 'c color', 'a blank'])
    expect(host.info()).toMatchObject({ postReadyRises: 0, presentation: { late: 0 } })
  })
})

describe('the host as a whole', () => {
  it('draws the colour over the scene without clearing it, and counts the scene\'s draw calls', async () => {
    const { host, fake, frame } = await readyHost()
    const renderer = fake as FakeRenderer & { autoClear?: boolean }
    renderer.autoClear = true
    const cleared: Array<[string, boolean | undefined, boolean | undefined]> = []
    const { render } = fake
    fake.render = function (scene, camera) {
      cleared.push([scene.name, renderer.autoClear, (this.info as { autoReset?: boolean }).autoReset])
      render.call(this, scene, camera)
    }
    ;(fake.info as { autoReset?: boolean }).autoReset = true
    host.setPose({ seq: 0, epoch: 0, t_dev_us: 0, x: 0, feetY: 0, z: 0, yaw: 0 })
    host.setRenderState({ seq: 0, epoch: 1, t_dev_us: 0, world: 'b', transition: fade(0.2) })
    host.setPose({ seq: 1, epoch: 1, t_dev_us: PERIOD_US, x: 1000, feetY: 0, z: 0, yaw: 0 })
    expect(frame(0)).toMatchObject({ outcome: 'scene', colorShare: 0.5, drew: ['a', COVER] })
    expect(cleared).toEqual([['a', true, true], [COVER, false, false]])
    expect([renderer.autoClear, (fake.info as { autoReset?: boolean }).autoReset]).toEqual([true, true])
    // The colour of a covered frame is not what the settings call the clear colour
    host.setPose({ seq: 2, epoch: 1, t_dev_us: 2 * PERIOD_US, x: 1000, feetY: 0, z: 0, yaw: 0 })
    host.setRenderState({ seq: 2, epoch: 2, t_dev_us: 2 * PERIOD_US, world: 'c', transition: blank(1, WHITE) })
    host.setPose({ seq: 3, epoch: 2, t_dev_us: 3 * PERIOD_US, x: 2000, feetY: 0, z: 0, yaw: 0 })
    expect(frame(1)).toMatchObject({ outcome: 'color', drew: [WHITE] })
    expect(host.info().settings.clearColor).toBe(0)
  })

})

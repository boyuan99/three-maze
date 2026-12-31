// The render host (src/render, plan items REN-9, REN-8 and REN-10) on a stand-in renderer: its
// settings, its camera, the warm-up before ready and the post-ready monitor, what each frame draws,
// its inputs as calls and messages, and its frame loop. What the GPU draws is checked in Electron
// (test/render/); the presentation of poses and render-state changes in presentation.test.ts.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { eyePose } from '../../../src/motion/core.ts'
import type { PoseRecord } from '../../../src/motion/core.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import {
  AssetLoadError, createRenderHost, DEFAULT_EYE_HEIGHT, DEFAULT_STIMULUS_SETTINGS
} from '../../../src/render/index.ts'
import type { FrameScheduler, HostPose, RenderAsset, RenderContent, RenderHost, RenderHostOptions } from '../../../src/render/index.ts'
import { fakeRendererClass } from './fakeRenderer.ts'

const canvas = () => ({ width: 300, height: 150 }) as unknown as OffscreenCanvas

function host(options: Partial<RenderHostOptions> = {}, renderer: Parameters<typeof fakeRendererClass>[0] = {}) {
  const { FakeWebGLRenderer, instances } = fakeRendererClass(renderer)
  // The newest pose each frame (REN-10's 'latest' mode), at the v0.3 device's 20 samples/s
  const h = createRenderHost({
    canvas: canvas(), width: 800, height: 600, pixelRatio: 1, WebGLRenderer: FakeWebGLRenderer,
    presentation: { mode: 'latest', samplePeriodUs: 50_000 }, ...options
  })
  return { host: h, fake: instances[0]! }
}

function content(scene = new THREE.Scene(), projection = { fov: 75, near: 0.1, far: 1000 }): RenderContent {
  return { scene, projection, start: { x: 0, feetY: 0, z: 0, yaw: 0 }, assets: [], diagnostics: [], source: 'test' }
}

/** Gives the host content and warms it up: the scene is drawn from then on */
async function ready(h: RenderHost, c: RenderContent = content()) {
  h.setContent(c)
  return h.warmUp()
}

const asset = (overrides: Partial<RenderAsset> = {}): RenderAsset => ({
  kind: 'texture', url: '/mazes/Hallway04/assets/Chess_Pattern.jpg', pointer: '/objects/0/material/map', loaded: true,
  status: 'loaded', sha256: 'ab'.repeat(32), error: null, ...overrides
})

const pose = (overrides: Partial<HostPose> = {}): HostPose =>
  ({ seq: 1, epoch: 0, t_dev_us: 50_000, x: 0, feetY: 0, z: 0, yaw: 0, ...overrides })

describe('stimulus renderer (D7 a)', () => {
  it('creates the renderer with every context attribute written out and the high-performance GPU', () => {
    const { fake } = host()
    expect(fake.callsOf('construct')).toHaveLength(1)
    const { canvas: _canvas, ...parameters } = fake.parameters
    expect(parameters).toEqual({
      alpha: false, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false,
      failIfMajorPerformanceCaveat: false, antialias: true, powerPreference: 'high-performance'
    })
  })

  it('sets no tone mapping, sRGB output, black clear colour and no shadows as properties', () => {
    const { host: h, fake } = host()
    expect(fake.writes).toEqual([
      ['toneMapping', THREE.NoToneMapping],
      ['toneMappingExposure', 1],
      ['outputColorSpace', THREE.SRGBColorSpace],
      ['shadowMap.enabled', false],
      ['shadowMap.type', THREE.PCFShadowMap]
    ])
    expect(fake.callsOf('setClearColor')).toEqual([['setClearColor', 0x000000, 1]])
    expect(h.info().settings).toMatchObject({
      shadows: false, shadowMapType: 'PCFShadowMap', pointLightShadows: false, toneMapping: 'NoToneMapping',
      toneMappingExposure: 1, outputColorSpace: 'srgb', colorManagement: true, colorTextures: 'srgb', anisotropy: 1,
      pixelRatio: 1, clearColor: 0, clearAlpha: 1, requestedAntialias: true, requestedPowerPreference: 'high-performance',
      'context.alpha': false, 'context.antialias': true, 'context.powerPreference': 'high-performance'
    })
  })

  it('uses the pixel ratio it is given, never the window, and never writes the canvas style', () => {
    const { host: h, fake } = host({ width: 960, height: 540, pixelRatio: 2 })
    expect(fake.calls.filter(call => call[0] === 'setPixelRatio' || call[0] === 'setSize'))
      .toEqual([['setPixelRatio', 2], ['setSize', 960, 540, false]])
    expect(h.info()).toMatchObject({ size: [960, 540], drawingBuffer: [1920, 1080], pixelRatio: 2 })
    h.resize(1280, 720, 1.5)
    h.resize(640, 360)
    expect(fake.callsOf('setSize').map(call => call[3])).toEqual([false, false, false])
    expect(h.info()).toMatchObject({ size: [640, 360], drawingBuffer: [960, 540], pixelRatio: 1.5 })
  })

  it('turns shadow maps on only when the settings ask for them', () => {
    expect(host().fake.shadowMap.enabled).toBe(false)
    expect(host({ settings: { shadows: true } }).fake.shadowMap.enabled).toBe(true)
    expect(DEFAULT_STIMULUS_SETTINGS).toEqual({ shadows: false, anisotropy: 1, antialias: true, powerPreference: 'high-performance' })
  })

  it('rejects settings, sizes and eye heights it cannot use', () => {
    expect(() => host({ settings: { anisotropy: 0 } })).toThrow(/anisotropy/)
    expect(() => host({ settings: { powerPreference: 'fast' as 'default' } })).toThrow(/powerPreference/)
    expect(() => host({ width: 0 })).toThrow(/width and height/)
    expect(() => host({ pixelRatio: Number.NaN })).toThrow(/pixelRatio/)
    expect(() => host({ eyeHeight: 0 })).toThrow(/eyeHeight/)
    expect(() => host().host.setContent(content(new THREE.Scene(), { fov: 0, near: 0.1, far: 1000 }))).toThrow(/fov/)
    expect(() => host().host.setContent(content(new THREE.Scene(), { fov: 75, near: 10, far: 1 }))).toThrow(/near/)
  })
})

describe('stimulus policy (D7 a)', () => {
  function policyScene() {
    const scene = new THREE.Scene()
    const map = new THREE.Texture()
    const emissiveMap = new THREE.Texture()
    const normalMap = new THREE.Texture()
    const material = new THREE.MeshStandardMaterial({ map, emissiveMap, normalMap })
    const shared = new THREE.MeshBasicMaterial({ map })
    scene.add(new THREE.Mesh(new THREE.BoxGeometry(), material), new THREE.Mesh(new THREE.BoxGeometry(), shared))
    const point = new THREE.PointLight(0xffffff, 1, 50, 2)
    point.castShadow = true
    const directional = new THREE.DirectionalLight(0xffffff, 1)
    directional.castShadow = true
    scene.add(point, directional)
    return { scene, map, emissiveMap, normalMap, point, directional }
  }

  it('makes colour textures sRGB with the anisotropy asked for, capped at the GPU maximum', () => {
    for (const [asked, max, expected] of [[1, 16, 1], [8, 16, 8], [16, 4, 4]]) {
      const s = policyScene()
      const { host: h } = host({ settings: { anisotropy: asked } }, { maxAnisotropy: max })
      const result = h.setContent(content(s.scene))
      expect(result.colorMaps).toBe(2)
      for (const texture of [s.map, s.emissiveMap]) {
        expect(texture.colorSpace).toBe(THREE.SRGBColorSpace)
        expect(texture.anisotropy).toBe(expected)
        expect(texture.version).toBeGreaterThan(0) // needsUpdate
      }
      // Data textures stay linear and unfiltered
      expect(s.normalMap.colorSpace).toBe(THREE.NoColorSpace)
      expect(s.normalMap.anisotropy).toBe(1)
      expect(h.info().settings.anisotropy).toBe(expected)
    }
  })

  it('switches off point-light shadows and leaves other lights as the content has them', () => {
    const s = policyScene()
    const { host: h } = host({ settings: { shadows: true } })
    expect(h.setContent(content(s.scene))).toEqual({ colorMaps: 2, pointLightShadowsOff: 1 })
    expect(s.point.castShadow).toBe(false)
    expect(s.directional.castShadow).toBe(true)
  })
})

describe('camera', () => {
  const records: PoseRecord[] = [
    { seq: 1, epoch: 0, t_dev_us: 50_000, x: 0, feetY: 0, z: 0, yaw: 0, contact: false, airborne: false },
    { seq: 2, epoch: 0, t_dev_us: 100_000, x: 1.25, feetY: 0, z: -30, yaw: 0.7, contact: false, airborne: false },
    { seq: 3, epoch: 1, t_dev_us: 150_000, x: -19, feetY: 7.25, z: 69.9, yaw: -2.5, contact: true, airborne: false },
    { seq: 4, epoch: 1, t_dev_us: 200_000, x: 3, feetY: -4, z: 1, yaw: 40, contact: false, airborne: true }
  ]

  it('stands at the pose feet plus the eye height, turned by the yaw, with no other offset (eyePose)', async () => {
    for (const eyeHeight of [DEFAULT_EYE_HEIGHT, 2.5]) {
      const { host: h } = host({ eyeHeight })
      await ready(h)
      for (const record of records) {
        h.setPose(record)
        h.renderFrame()
        const eye = eyePose(record, eyeHeight)
        const position = h.camera.getWorldPosition(new THREE.Vector3())
        expect(position.x).toBe(eye.x)
        expect(position.y).toBeCloseTo(eye.y, 12)
        expect(position.z).toBe(eye.z)
        // yaw 0 looks down -Z, positive yaw turns counter-clockwise seen from above (ADR-0001 R1)
        const direction = h.camera.getWorldDirection(new THREE.Vector3())
        expect(direction.x).toBeCloseTo(-Math.sin(eye.yaw), 12)
        expect(direction.y).toBeCloseTo(0, 12)
        expect(direction.z).toBeCloseTo(-Math.cos(eye.yaw), 12)
        expect(h.camera.parent).toBeNull()
      }
    }
    expect(DEFAULT_EYE_HEIGHT).toBe(3.7)
  })

  it('turns ahead of the pose only if whoever made the host says how, and then stands where the pose does', async () => {
    const record = records.at(-1)!, asked: unknown[] = []
    const { host: h } = host({ heading: (pose) => { asked.push({ ...pose }); return pose.yaw + (asked.length > 1 ? 0.5 : 0) } })
    await ready(h)
    h.renderFrame()
    h.setPose(record)
    const seen = [0, 1].map(() => ({ looked: h.renderFrame().looked, yaw: h.camera.rotation.y, x: h.camera.position.x }))
    expect(seen).toEqual([{ looked: false, yaw: record.yaw, x: record.x }, { looked: true, yaw: record.yaw + 0.5, x: record.x }])
    expect(asked).toEqual(Array(2).fill(expect.objectContaining({ yaw: record.yaw, seq_before: record.seq, alpha: 0 })))
    const { host: plain } = host()
    await ready(plain)
    plain.setPose(record)
    expect([plain.renderFrame().looked, plain.camera.rotation.y]).toEqual([false, record.yaw])
  })

  it("takes the content's projection and the drawing area's aspect, also after a resize", () => {
    const { host: h } = host({ width: 1920, height: 1080 })
    h.setContent(content(new THREE.Scene(), { fov: 60, near: 0.5, far: 500 }))
    expect([h.camera.fov, h.camera.near, h.camera.far, h.camera.aspect]).toEqual([60, 0.5, 500, 1920 / 1080])
    const before = h.camera.projectionMatrix.clone()
    h.handleMessage({ type: 'resize', width: 5760, height: 1080, pixelRatio: 1 })
    expect(h.camera.aspect).toBe(5760 / 1080)
    expect(h.camera.projectionMatrix.equals(before)).toBe(false)
    const expected = new THREE.PerspectiveCamera(60, 5760 / 1080, 0.5, 500)
    expect(h.camera.projectionMatrix.elements).toEqual(expected.projectionMatrix.elements)
  })
})

describe('frames', () => {
  it('draws black until it has warmed-up content and a pose, then the scene; blanking draws black again', async () => {
    const { host: h, fake } = host()
    const scene = new THREE.Scene()
    const outcomes: string[] = []
    const draw = () => {
      const before = fake.calls.length
      const frame = h.renderFrame()
      outcomes.push(frame.outcome)
      return fake.calls.slice(before)
    }
    const black = [['setClearColor', 0, 1], ['clear', true, true, true]]
    expect(draw()).toEqual(black)
    h.setContent(content(scene))
    h.setPose(pose())
    expect(draw()).toEqual(black)
    await h.warmUp()
    expect(draw()).toEqual([['render', scene, h.camera]])
    h.setRenderState({ seq: 1, epoch: 0, display: 'blank' })
    expect(draw()).toEqual(black)
    // A change stamped with a later sample waits for that sample's pose (REN-10)
    h.setRenderState({ seq: 2, epoch: 0, display: 'on' })
    expect(draw()).toEqual(black)
    h.setPose(pose({ seq: 2, t_dev_us: 100_000 }))
    expect(draw()).toEqual([['render', scene, h.camera]])
    // New content is not ready until it is warmed up in its turn
    h.setContent(content())
    expect(h.ready).toBe(false)
    expect(draw()).toEqual(black)
    expect(outcomes).toEqual(['no_content', 'not_ready', 'scene', 'blank', 'blank', 'scene', 'not_ready'])
  })

  it('numbers its frames and stamps each with the pose presented and the blank and freeze flags', async () => {
    const { host: h } = host()
    await ready(h)
    const frames = []
    frames.push({ ...h.renderFrame(16.7) })
    h.setPose(pose({ seq: 7, epoch: 2, t_dev_us: 350_000 }))
    frames.push({ ...h.renderFrame(33.4) })
    h.setRenderState({ freeze: true })
    frames.push({ ...h.renderFrame() })
    h.setRenderState({ display: 'blank' })
    frames.push({ ...h.renderFrame() })
    expect(frames.map(({ frame, tRafMs, outcome, seq, seqNext, epoch, tDevUs, blank, frozen, changes }) =>
      ({ frame, tRafMs, outcome, seq, seqNext, epoch, tDevUs, blank, frozen, changes }))).toEqual([
      { frame: 0, tRafMs: 16.7, outcome: 'no_pose', seq: null, seqNext: null, epoch: 0, tDevUs: null, blank: false, frozen: false, changes: 0 },
      { frame: 1, tRafMs: 33.4, outcome: 'scene', seq: 7, seqNext: null, epoch: 2, tDevUs: 350_000, blank: false, frozen: false, changes: 0 },
      { frame: 2, tRafMs: null, outcome: 'scene', seq: 7, seqNext: null, epoch: 2, tDevUs: 350_000, blank: false, frozen: true, changes: 1 },
      // While blanked nothing is drawn; the frame keeps the stamp of the pose presented
      { frame: 3, tRafMs: null, outcome: 'blank', seq: 7, seqNext: null, epoch: 2, tDevUs: 350_000, blank: true, frozen: true, changes: 1 }
    ])
    for (const frame of frames) expect(frame.tEndMs).toBeGreaterThanOrEqual(frame.tStartMs)
    expect(h.info().frames).toBe(4)
  })

  it('draws the newest pose it was given', async () => {
    const { host: h } = host()
    await ready(h)
    h.setPose(pose({ seq: 1, z: -1 }))
    h.setPose(pose({ seq: 2, z: -2 }))
    expect(h.renderFrame().seq).toBe(2)
    expect(h.camera.position.z).toBe(-2)
  })
})

describe('warm-up before ready (REN-8, ADR-0003 1b)', () => {
  function cueScene() {
    const scene = new THREE.Scene()
    const wallMap = new THREE.Texture()
    const cueMap = new THREE.Texture()
    const sky = new THREE.DataTexture()
    scene.background = sky
    const wall = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({ map: wallMap }))
    const cue = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial({ map: cueMap, color: 0xff0000 }))
    cue.visible = false
    scene.add(wall, cue)
    return { scene, wall, cue, textures: [sky, wallMap, cueMap] }
  }

  it('uploads every texture, compiles every program, draws one 1 x 1 frame with the cues visible, then black', async () => {
    const { host: h, fake } = host()
    const s = cueScene()
    h.setContent({ ...content(s.scene), cues: new Map([['cue', s.cue]]) })
    const seen: Array<{ cueVisible: boolean, culled: boolean[], viewport: number[], scissor: number[], scissorTest: boolean }> = []
    fake.onRender = (scene) => {
      const culled: boolean[] = []
      scene.traverse(object => culled.push(object.frustumCulled))
      seen.push({
        cueVisible: s.cue.visible, culled, viewport: fake.getViewport(new THREE.Vector4()).toArray(),
        scissor: fake.getScissor(new THREE.Vector4()).toArray(), scissorTest: fake.getScissorTest()
      })
    }
    const before = fake.calls.length
    await h.warmUp()
    const calls = fake.calls.slice(before)
    expect(calls.filter(call => call[0] === 'initTexture').map(call => call[1])).toEqual(expect.arrayContaining(s.textures))
    expect(calls.filter(call => call[0] === 'initTexture')).toHaveLength(3)
    expect(calls.map(call => call[0])).toEqual([
      'initTexture', 'initTexture', 'initTexture', 'compileAsync', 'setViewport', 'setScissor', 'setScissorTest', 'render',
      'setViewport', 'setScissor', 'setScissorTest', 'setClearColor', 'clear'
    ])
    // The warm-up frame: the cue visible, frustum culling off, a 1 x 1 scissored viewport
    expect(seen).toEqual([{ cueVisible: true, culled: [false, false, false], viewport: [0, 0, 1, 1], scissor: [0, 0, 1, 1], scissorTest: true }])
    // ... and everything put back afterwards
    expect(s.cue.visible).toBe(false)
    expect([s.scene, s.wall, s.cue].every(object => object.frustumCulled)).toBe(true)
    expect(fake.getViewport(new THREE.Vector4()).toArray()).toEqual([0, 0, 800, 600])
    expect(fake.getScissorTest()).toBe(false)
    expect(calls.slice(-2)).toEqual([['setClearColor', 0, 1], ['clear', true, true, true]])
    expect(h.ready).toBe(true)
  })

  it('reports ready with the counts, the canvas, the settings and each asset hash once: a valid render.report', async () => {
    const { host: h } = host({ width: 960, height: 540, pixelRatio: 2 })
    const s = cueScene()
    const assets = [
      asset(),
      asset({ pointer: '/objects/1/material/map' }), // the same file again: listed once
      asset({ kind: 'skybox', url: '/mazes/Hallway02/assets/evening_road_01_puresky_1k.exr', pointer: '/skybox', sha256: 'cd'.repeat(32) }),
      asset({ url: '/mazes/other/Chess_Pattern.jpg', pointer: '/objects/2/material/map', sha256: 'ef'.repeat(32) }),
      asset({ url: '/mazes/x/1 wall.png', pointer: '/objects/3/material/map', sha256: '01'.repeat(32) })
    ]
    h.setContent({ ...content(s.scene), assets, cues: new Map([['cue', s.cue]]) })
    const t0 = performance.now() - 250
    const report = await h.warmUp({ refreshHz: 60, loadStartedMs: t0 })
    expect(report).toMatchObject({
      kind: 'ready', host: 'main', programs: 3, textures: 3, geometries: 0, canvas_width: 1920, canvas_height: 1080, pixel_ratio: 2,
      refresh_hz: 60,
      assets: [
        { id: 'Chess_Pattern', sha256: 'ab'.repeat(32) },
        { id: 'evening_road_01_puresky_1k', sha256: 'cd'.repeat(32) },
        { id: 'Chess_Pattern:2', sha256: 'ef'.repeat(32) },
        { id: 'a_1_wall', sha256: '01'.repeat(32) }
      ]
    })
    expect(report.warmup_us).toBeGreaterThanOrEqual(250_000)
    expect(report.time_origin_us).toBe(Math.round(performance.timeOrigin * 1000))
    expect(report.settings).toEqual(h.info().settings)
    expect('fallback_reason' in report).toBe(false)
    expect(linkErrors({ type: 'render.report', t: 1, data: report })).toEqual([])
    const worker = await (async () => { const w = host().host; w.setContent(content()); return w.warmUp({ host: 'worker', fallbackReason: 'probe' }) })()
    expect([worker.host, worker.fallback_reason]).toEqual(['worker', 'probe'])
  })

  it('reports the camera and how poses are presented among the settings; only the smooth mode has a delay', async () => {
    const drawnWith = async (options: Partial<RenderHostOptions>) => {
      const report = await ready(host(options).host)
      expect(linkErrors({ type: 'render.report', t: 1, data: report })).toEqual([])
      return Object.fromEntries(Object.entries(report.settings!).filter(([name]) => /^(eye|fov|near|far|display|sample)/.test(name)))
    }
    const { projection } = content()
    expect(await drawnWith({})).toEqual({ eyeHeight: 3.7, ...projection, displayMode: 'latest', samplePeriodUs: 50_000 })
    expect(await drawnWith({ eyeHeight: 2.5, presentation: { mode: 'smooth', samplePeriodUs: 4000 } }))
      .toEqual({ eyeHeight: 2.5, ...projection, displayMode: 'smooth', samplePeriodUs: 4000, displayDelayUs: 5000 })
    expect(await drawnWith({ presentation: { mode: 'smooth', samplePeriodUs: 4000, delayUs: 9000 } }))
      .toMatchObject({ displayDelayUs: 9000 })
  })

  it('refuses content with an asset that did not load or timed out, naming each by its pointer', async () => {
    const { host: h, fake } = host()
    const assets = [
      asset(),
      asset({ url: '/mazes/missing.jpg', pointer: '/objects/4/material/map', loaded: false, status: 'failed', sha256: null, error: 'HTTP 404 Not Found' }),
      asset({ kind: 'skybox', url: '/sky.exr', pointer: '/skybox', loaded: false, status: 'timeout', sha256: null, error: 'no answer within 10000 ms' })
    ]
    h.setContent({ ...content(), assets })
    const error = await h.warmUp().catch(e => e)
    expect(error).toBeInstanceOf(AssetLoadError)
    expect(error.message).toBe('2 assets did not load: texture /mazes/missing.jpg (/objects/4/material/map): failed, HTTP 404 Not Found; ' +
      'skybox /sky.exr (/skybox): timeout, no answer within 10000 ms')
    expect((error as AssetLoadError).assets.map(a => a.pointer)).toEqual(['/objects/4/material/map', '/skybox'])
    expect(fake.callsOf('compileAsync')).toEqual([])
    expect(h.ready).toBe(false)
    h.setPose(pose())
    expect(h.renderFrame().outcome).toBe('not_ready')
  })

  it('gives an error, not a hang, when the compile never finishes', async () => {
    const { host: h } = host({}, { compiling: new Promise(() => {}) })
    h.setContent(content())
    await expect(h.warmUp({ compileTimeoutMs: 30 })).rejects.toThrow('shader compile: no answer within 30 ms')
    expect(h.ready).toBe(false)
  })

  it('is not ready when the content changes during the warm-up', async () => {
    const { host: h } = host()
    h.setContent(content())
    const warming = h.warmUp()
    h.setContent(content())
    await expect(warming).rejects.toThrow(/content changed during the warm-up/)
    expect(h.ready).toBe(false)
    await expect(createRenderHost({
      canvas: canvas(), width: 1, height: 1, pixelRatio: 1, WebGLRenderer: fakeRendererClass().FakeWebGLRenderer,
      presentation: { mode: 'latest', samplePeriodUs: 50_000 }
    }).warmUp())
      .rejects.toThrow(/needs content/)
  })

  describe('content that is replaced or disposed of during a warm-up', () => {
    /** Lets the next warm-up compile until the function it returns is called */
    function compiling(fake: { compiling: Promise<unknown> }): () => void {
      let end!: () => void
      fake.compiling = new Promise<void>(resolve => { end = resolve })
      return end
    }

    it('is freed when that warm-up has ended, before the renderer, and not drawn again', async () => {
      const { host: h, fake } = host()
      const freed: string[] = []
      fake.dispose = () => { freed.push('renderer') }
      const watched = (name: string) => {
        const material = new THREE.MeshBasicMaterial()
        material.addEventListener('dispose', () => freed.push(name))
        return content(new THREE.Scene().add(new THREE.Mesh(new THREE.BoxGeometry(), material)))
      }
      // Replaced, then disposed of, while three polls the programs of the first's materials
      const end = compiling(fake)
      h.setContent(watched('replaced'))
      const first = h.warmUp()
      h.setContent(watched('disposed of'))
      const second = h.warmUp()
      h.dispose()
      expect(() => h.renderFrame()).toThrow(/after dispose/)
      expect(freed).toEqual([])
      const before = fake.calls.length
      end()
      for (const warming of [first, second]) await expect(warming).rejects.toThrow(/content changed during the warm-up/)
      expect(freed).toEqual(['replaced', 'disposed of', 'renderer'])
      expect(fake.calls).toHaveLength(before)
    })

    it('stays if it is given back before the warm-up ends', async () => {
      const { host: h, fake } = host()
      const [first, other] = [content(cueScene().scene), content(cueScene().scene)]
      const end = compiling(fake)
      h.setContent(first)
      const warming = h.warmUp()
      h.setContent(other)
      h.setContent(first)
      end()
      const { programs, textures } = await warming
      expect([programs, textures]).toEqual([3, 3])
      expect(h.counts()).toEqual({ programs, textures })
      await h.warmUp()
      expect(h.counts()).toEqual({ programs, textures })
    })

    it('is not counted in the ready report of what replaced it, nor in the baseline for the frames after', async () => {
      const { host: h, fake } = host()
      const end = compiling(fake)
      h.setContent(content(cueScene().scene))
      const replaced = expect(h.warmUp()).rejects.toThrow(/content changed during the warm-up/)
      const mesh = () => new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial())
      const scene = new THREE.Scene().add(mesh())
      h.setContent(content(scene))
      fake.compiling = Promise.resolve() // what is new compiles faster than what it replaced
      setTimeout(end, 5)
      expect(await h.warmUp()).toMatchObject({ programs: 1, textures: 0 })
      await replaced
      scene.add(mesh()) // compiled by the first frame after ready
      h.setPose(pose())
      expect(h.renderFrame().postReadyRise).toBe(true)
    })

    it('is freed with the scene it had when it was let go, also if it is a view of what its owner switches', async () => {
      const { host: h, fake } = host()
      const shown = cueScene()
      const freed: string[] = []
      shown.wall.material.addEventListener('dispose', () => freed.push('scene'))
      fake.dispose = () => { freed.push('renderer') }
      let scene: THREE.Scene | null = shown.scene
      const view: RenderContent = { ...content(), get scene() { if (!scene) throw new Error('nothing is shown'); return scene } }
      const end = compiling(fake)
      h.setContent(view)
      const warming = h.warmUp()
      h.dispose()
      scene = null
      end()
      await expect(warming).rejects.toThrow(/content changed during the warm-up/)
      expect(freed).toEqual(['scene', 'renderer'])
    })
  })

  it('flags each frame after ready whose program or texture count rose, and counts them', async () => {
    const { host: h, fake } = host()
    const s = cueScene()
    await ready(h, { ...content(s.scene), cues: new Map([['cue', s.cue]]) })
    h.setPose(pose())
    const flags = () => {
      const frame = h.renderFrame()
      return frame.postReadyRise
    }
    expect([flags(), flags()]).toEqual([false, false])
    // A cue shown after ready was warmed up: nothing new to compile or upload
    s.cue.visible = true
    expect(flags()).toBe(false)
    // A mesh with a material and a texture the warm-up never saw: compiled and uploaded at its first draw
    s.scene.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ map: new THREE.Texture() })))
    expect([flags(), flags()]).toEqual([true, false])
    // A texture uploaded by something else, without a new program
    fake.initTexture(new THREE.Texture())
    expect(flags()).toBe(true)
    // While blanked too: the count is compared every frame
    h.setRenderState({ display: 'blank' })
    fake.initTexture(new THREE.Texture())
    expect(flags()).toBe(true)
    expect(h.info()).toMatchObject({
      ready: true, postReadyRises: 3,
      rises: [{ frame: 3, programs: 4, textures: 4 }, { frame: 5, programs: 4, textures: 5 }, { frame: 6, programs: 4, textures: 6 }]
    })
  })
})

describe('inputs', () => {
  it('takes poses, render-state changes and sizes as messages', async () => {
    const { host: h } = host()
    await ready(h)
    h.handleMessage({ type: 'pose', pose: pose({ seq: 9, x: 4 }) })
    h.handleMessage({ type: 'render_state', change: { seq: 9, epoch: 0, freeze: true } })
    h.handleMessage({ type: 'resize', width: 400, height: 200, pixelRatio: 2 })
    const frame = h.renderFrame()
    expect([frame.seq, frame.frozen, h.camera.position.x]).toEqual([9, true, 4])
    expect(h.info().drawingBuffer).toEqual([800, 400])
    expect(() => h.handleMessage({ type: 'teleport' } as never)).toThrow(/unknown message type "teleport"/)
    expect(() => h.handleMessage(null as never)).toThrow(/unknown message type/)
  })

  it('rejects poses and render-state changes that would draw a wrong frame', () => {
    const { host: h } = host()
    expect(() => h.setPose(pose({ x: Number.NaN }))).toThrow(/pose x/)
    expect(() => h.setPose(pose({ yaw: Number.POSITIVE_INFINITY }))).toThrow(/pose yaw/)
    expect(() => h.setPose(pose({ seq: -1 }))).toThrow(/pose seq/)
    expect(() => h.setPose(pose({ epoch: 0.5 }))).toThrow(/pose epoch/)
    // Every frame drawn from the pose carries its device time
    expect(() => h.setPose(pose({ t_dev_us: 1.5 }))).toThrow(/pose t_dev_us/)
    expect(() => h.setPose({ ...pose(), t_dev_us: undefined } as unknown as HostPose)).toThrow(/pose t_dev_us/)
    expect(() => h.setRenderState({ display: 'grey' as 'on' })).toThrow(/display/)
    expect(() => h.setRenderState({ freeze: 1 as unknown as boolean })).toThrow(/freeze/)
    expect(() => h.setRenderState({ seq: 3, display: 'on' })).toThrow(/carries its epoch too/)
  })

  it('keeps a copy of the pose it checked, whatever the caller does with its object later', async () => {
    const { host: h } = host()
    await ready(h)
    const reused = pose({ seq: 3, t_dev_us: 150_000, x: 2, z: -5 })
    h.setPose(reused)
    Object.assign(reused, { seq: 4, t_dev_us: Number.NaN, x: Number.NaN, z: Number.POSITIVE_INFINITY })
    const frame = h.renderFrame()
    expect([frame.outcome, frame.seq, frame.tDevUs]).toEqual(['scene', 3, 150_000])
    expect([h.camera.position.x, h.camera.position.z]).toEqual([2, -5])
  })
})

describe('frame loop', () => {
  function scheduler() {
    const queue = new Map<number, (time: number) => void>()
    let next = 1
    const cancelled: number[] = []
    const s: FrameScheduler = {
      request(callback) { queue.set(next, callback); return next++ },
      cancel(handle) { cancelled.push(handle); queue.delete(handle) }
    }
    const tick = (time: number) => {
      const callbacks = [...queue.values()]
      queue.clear()
      for (const callback of callbacks) callback(time)
    }
    return { s, tick, queue, cancelled }
  }

  it('draws one frame per callback of the scheduler it is given, until stopped', async () => {
    const { host: h } = host()
    await ready(h)
    h.setPose(pose())
    const { s, tick, queue, cancelled } = scheduler()
    h.start(s)
    expect(h.running).toBe(true)
    expect(() => h.start(s)).toThrow(/already running/)
    for (const time of [16, 33, 50]) tick(time)
    expect(h.info().frames).toBe(3)
    expect(queue.size).toBe(1)
    h.stop()
    expect(h.running).toBe(false)
    expect(cancelled).toHaveLength(1)
    expect(queue.size).toBe(0)
    tick(66)
    expect(h.info().frames).toBe(3)
  })

  it('stops when a frame throws, and gives the error to its caller, or to the scheduler without one', async () => {
    const { host: h, fake } = host()
    await ready(h)
    h.setPose(pose())
    const failure = new Error('context lost')
    fake.render = () => { throw failure }
    const { s, tick, queue } = scheduler()
    h.start(s)
    expect(() => tick(16)).toThrow(failure)
    expect([h.running, queue.size]).toEqual([false, 0])
    const errors: unknown[] = []
    h.start(s, error => errors.push([error, h.running]))
    tick(33)
    expect(errors).toEqual([[failure, false]])
    expect(queue.size).toBe(0)
  })
})

describe('dispose', () => {
  it('frees the content and the renderer, and refuses to be used again', () => {
    const { host: h, fake } = host()
    const geometry = new THREE.BoxGeometry()
    const material = new THREE.MeshBasicMaterial({ map: new THREE.Texture() })
    const scene = new THREE.Scene()
    scene.add(new THREE.Mesh(geometry, material))
    const disposed: string[] = []
    geometry.addEventListener('dispose', () => disposed.push('geometry'))
    material.addEventListener('dispose', () => disposed.push('material'))
    material.map!.addEventListener('dispose', () => disposed.push('texture'))
    h.setContent(content(scene))
    h.dispose()
    expect(disposed.sort()).toEqual(['geometry', 'material', 'texture'])
    expect(fake.callsOf('dispose')).toHaveLength(1)
    expect(() => h.renderFrame()).toThrow(/after dispose/)
    h.dispose() // a second dispose does nothing
    expect(fake.callsOf('dispose')).toHaveLength(1)
  })

  it('frees earlier content when it is given new content', () => {
    const { host: h } = host()
    const first = new THREE.Scene()
    const geometry = new THREE.BoxGeometry()
    first.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()))
    let freed = false
    geometry.addEventListener('dispose', () => { freed = true })
    h.setContent(content(first))
    h.setContent(content(first))
    expect(freed).toBe(false)
    h.setContent(content(new THREE.Scene()))
    expect(freed).toBe(true)
  })
})

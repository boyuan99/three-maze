// The stimulus window (src/scenes/serial/PythonCustomScene.vue), mounted in Node (host.ts) through the app's
// own routes: what it shows the animal and what it answers the backend, when it is black, and that being black
// changes nothing else. The frames, the backend's messages and the WebGL that three.js draws with are the test's;
// the page, three.js and the physics are real. What a GPU makes of it, the end-to-end bench shows (test/e2e).
import { readFileSync } from 'node:fs'
import path from 'node:path'
import RAPIER from '@dimforge/rapier3d-compat'
import { DefaultLoadingManager, Euler, PerspectiveCamera, Vector3 } from 'three'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { socketStandIn } from '../fakeBackend.ts'
import { NodeImage, REPO_ROOT } from '../v0Reference/harness.ts'
import { buildPages, PageElement, pageRenderer } from './host.ts'

let built: Awaited<ReturnType<typeof buildPages>>
beforeAll(async () => { built = await buildPages() })
afterAll(() => built.remove())
beforeEach(() => {
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const MAZE = {
  name: 'Room',
  description: 'A floor',
  lights: [{ type: 'ambient', color: 0xffffff, intensity: 1 }],
  objects: [{ name: 'floor', geometry: { type: 'box', width: 2000, height: 1, depth: 2000 }, position: { x: 0, y: -0.5, z: 0 }, physics: { enabled: true } }]
}

/** With an image, which takes its time to load */
const WITH_AN_IMAGE = { ...MAZE, objects: [{ ...MAZE.objects[0], material: { map: '/assets/Chess_Pattern.jpg' } }] }

/** The same under a sky, and with shadows: three.js draws both before the maze, and changes the state of WebGL for it */
const UNDER_A_SKY = {
  ...MAZE,
  _basePath: 'mazes/Hallway02/',
  skybox: 'assets/evening_road_01_puresky_1k.exr',
  lights: [{ type: 'directional', color: 0xffffff, intensity: 1, position: { x: 5, y: 9, z: 5 }, castShadow: true }]
}

/** Serves the folder public/ to the page */
function servePublic() {
  DefaultLoadingManager.setURLModifier(url => `http://127.0.0.1${url}`)
  vi.stubGlobal('fetch', async ({ url }: Request) => {
    const bytes = readFileSync(path.join(REPO_ROOT, 'public', new URL(url).pathname))
    return { status: 200, url, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }
  })
}

/**
 * A WebGL 2 context that draws nothing, and what a person would see of it: `picture` is 'maze', or the colour that the
 * canvas was cleared to. `draws` counts the drawing; `isGivenBack`: three.js has let the context go
 */
function canvasStandIn() {
  const numbers = new Map<string, number>()
  const seen = { picture: 'nothing', draws: 0, color: '', framebuffer: null as unknown, isGivenBack: false }
  const draw = () => {
    seen.draws++
    if (!seen.framebuffer) seen.picture = 'maze'
  }
  const functions: Record<string, (...args: any[]) => unknown> = {
    bindFramebuffer: (_target, framebuffer) => { seen.framebuffer = framebuffer },
    clearColor: (...rgba) => { seen.color = rgba.join() },
    clear: (bits) => { if (!seen.framebuffer && bits & gl.COLOR_BUFFER_BIT) seen.picture = seen.color },
    drawArrays: draw,
    drawElements: draw,
    getContextAttributes: () => ({ alpha: true, antialias: true }),
    getExtension: (name) => name === 'WEBGL_lose_context' ? { loseContext: () => { seen.isGivenBack = true } } : null,
    getParameter: (name) => name === gl.VERSION ? 'WebGL 2.0' : name === gl.VIEWPORT || name === gl.SCISSOR_BOX ? [0, 0, 1, 1] : 4096,
    getProgramParameter: (_program, name) => name === gl.LINK_STATUS ? true : 0,
    getProgramInfoLog: () => '',
    getShaderInfoLog: () => '',
    getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
    isContextLost: () => false
  }
  const gl: any = new Proxy(functions, {
    get(_, name: string) {
      if (functions[name]) return functions[name]
      if (/^create/.test(name)) return () => ({})
      if (!/^[A-Z]/.test(name)) return () => {}
      if (!numbers.has(name)) numbers.set(name, 2 ** 14 + numbers.size) // apart from each other is all that counts
      return numbers.get(name)
    }
  })
  return { gl, seen }
}

/**
 * The window of a scene with an experiment, after its first frame or with an error; the backend has not answered yet.
 * `settings`, `rig`, `animal`: what the main process has for the experiment besides. While the page is loading an image of
 * the maze, the window gets another `size`, or the page is left
 */
async function openWindow(
  maze: object | null = MAZE, address = 'serial_custom_1',
  { settings, rig, animal, size, isLeft }: { settings?: object | null, rig?: object, animal?: object, size?: [number, number], isLeft?: boolean } = {}
) {
  const sockets = socketStandIn()
  const { gl, seen } = canvasStandIn()
  Object.assign(PageElement.prototype, { getContext: () => gl }) // three.js asks the page's <canvas> for it
  let next = (_time: number) => {}
  let time = 1000, begun = 0
  vi.stubGlobal('requestAnimationFrame', (callback: typeof next) => { next = callback })
  const listeners = new Map<string, () => void>()
  const window = {
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener: (type: string, listener: () => void) => { listeners.set(type, listener) },
    removeEventListener: (type: string) => { listeners.delete(type) },
    cancelAnimationFrame() {},
    electron: {
      getSceneConfig: async () => ({ sceneName: address, config: structuredClone(maze), experimentFile: 'room_experiment.py', settings, rig, animal }),
      sessionBegan: () => { begun++ },
      getWindowDisplayInfo: async () => ({ displayFrequency: 60, isPrimary: true, primaryDisplayFrequency: 60 }),
      getWsPort: async () => 8765
    }
  }
  for (const name of ['window', 'self']) vi.stubGlobal(name, window)
  vi.stubGlobal('document', {
    createElementNS: () => {
      if (size) [window.innerWidth, window.innerHeight] = size
      if (isLeft) app.unmount()
      return new NodeImage()
    }
  })
  const { createMemoryHistory, createPinia, createRouter, generateRoutes, h, RouterView } = built.pages
  const router = createRouter({ history: createMemoryHistory(), routes: generateRoutes() })
  await router.push(`/scene/custom/${address}`)
  const page = new PageElement('main')
  const app = pageRenderer(built.pages).createApp({ render: () => h(RouterView) }).use(createPinia()).use(router)
  let camera: PerspectiveCamera | null = null
  const update = PerspectiveCamera.prototype.updateMatrixWorld
  vi.spyOn(PerspectiveCamera.prototype, 'updateMatrixWorld').mockImplementation(function (this: PerspectiveCamera, force) {
    camera = this
    update.call(this, force)
  })
  app.mount(page)
  if (!isLeft) await vi.waitFor(() => expect(sockets.length || page.textContent).toBeTruthy(), { interval: 1, timeout: 10_000 })
  const socket = sockets[0]!
  const settled = () => new Promise(resolve => setImmediate(resolve))

  return {
    /** Whether it turns to the backend, where a session begins */
    isConnecting: () => sockets.length > 0,
    /** Everything in the page, by element and class */
    elements: () => page.all(e => !e.tag.startsWith('#')).map(e => [e.tag, e.props.class].filter(Boolean).join('.')),
    text: () => page.textContent,
    /** What the window has sent */
    sent: () => socket.sent.map(({ type, data }) => ({ type, data })),
    connect: async () => { socket.onopen(); await settled() },
    /** The backend takes the window and its experiment */
    begin: async () => {
      socket.onopen()
      await settled()
      for (const [type, isReply] of [['connected', false], ['experiment_registered', true]] as const) {
        const requestId = isReply ? socket.sent.at(-1)!.requestId : undefined
        socket.onmessage({ data: JSON.stringify({ type, data: { state: {} }, requestId }) })
        await settled()
      }
    },
    /** Nobody answers at the backend's port */
    refuse: async () => { socket.onerror(new Error('ECONNREFUSED')); await settled() },
    /** A message of the backend, by itself or as the reply to the window's newest request */
    receive: async (type: string, data: object = {}, isReply = false) => {
      const requestId = isReply ? socket.sent.filter(message => message.requestId).at(-1)!.requestId : undefined
      socket.onmessage({ data: JSON.stringify({ type, data, requestId }) })
      await settled()
    },
    /** Draws the next frame: what is on the canvas after it */
    frame: () => { next(time += 1000 / 60); return seen.picture },
    picture: () => seen.picture,
    /** How often three.js has drawn something */
    draws: () => seen.draws,
    /** From where the last picture shows the maze, and its shape */
    eye: () => ({
      at: camera!.getWorldPosition(new Vector3()).toArray(), turn: new Euler().setFromRotationMatrix(camera!.matrixWorld, 'YXZ').y, aspect: camera!.aspect
    }),
    /** The window gets another size; the pixels of its canvas then */
    resize: (width: number, height: number) => {
      Object.assign(window, { innerWidth: width, innerHeight: height })
      listeners.get('resize')!()
      const [canvas] = page.byTag('canvas') as unknown as HTMLCanvasElement[]
      return [canvas!.width, canvas!.height]
    },
    /** How often it has told the main process that its session has begun */
    begun: () => begun,
    /** What it still has of the browser */
    held: () => ({ listeners: [...listeners.keys()], context: !seen.isGivenBack }),
    close: async () => { app.unmount(); await settled() }
  }
}

const BLACK = '0,0,0,1'

describe('the stimulus window', () => {
  it('shows the canvas and nothing else in a session', async () => {
    const window = await openWindow()
    expect(window.elements()).toEqual(['div.scene-container', 'canvas'])
    await window.connect()
    await window.receive('connected')
    await window.receive('experiment_registered', { state: {} }, true)
    await window.receive('experiment_started')
    for (let seq = 1; seq <= 5; seq++) {
      await window.receive('serial_data', { seq, velocity: { x: 0, y: null, z: -10 }, deltaTheta: 0.1 })
      expect(window.frame()).toBe('maze')
    }
    expect(window.sent().map(message => message.type)).toEqual(
      ['connect', 'experiment_register', 'experiment_start', ...Array(5).fill('position_update')])
    expect(window.elements()).toEqual(['div.scene-container', 'canvas'])
    expect(window.text()).toBe('')
    await window.close()
  })

  it('hands on what was said of the animal, writes nothing of it into the log, and tells when it has run', async () => {
    const animal = { id: 'm12', weight_g: 23.4 }, window = await openWindow(MAZE, undefined, { animal })
    await window.connect()
    expect(window.sent().at(-1)).toMatchObject({ type: 'experiment_register', data: { config: { animal } } })
    expect(window.begun()).toBe(0)
    await window.receive('experiment_registered', { state: {} }, true)
    expect(window.begun()).toBe(1)
    const logged = (['log', 'info', 'warn', 'error'] as const).flatMap(level => vi.mocked(console[level]).mock?.calls ?? [])
    expect(logged.length).toBeGreaterThan(3)
    expect(JSON.stringify(logged)).not.toMatch(/m12|23\.4/)

    const refused = await openWindow(MAZE, undefined, { animal })
    await refused.connect()
    await refused.receive('experiment_error', { error: 'Another experiment is already active' }, true)
    expect(refused.begun()).toBe(0)
  })

  it.each([
    [{ settings: { WATER_DURATION_MS: 40 } }, { settings: { WATER_DURATION_MS: 40 } }], [{ settings: {} }, {}], [{ settings: null }, {}], [{}, {}],
    [{ settings: null, rig: { PORT: 'COM12' } }, { rig: { PORT: 'COM12' } }]
  ])('asks for its experiment with the settings that it was given, and with what is chosen for this computer: %j', async (given, config) => {
    const window = await openWindow(MAZE, undefined, given)
    await window.connect()
    expect(window.sent().at(-1)).toEqual({ type: 'experiment_register', data: { filename: 'room_experiment.py', config, rehearsal: false } })
    const why = 'Reward: from 50 to 300 ms, not 40'
    await window.receive('experiment_error', { error: why }, true)
    expect(window.text()).toBe(`ErrorFailed to load experiment: ${why}`)
    await window.close()
  })

  it('answers each sample once, with the next frame, but none from before a reset', async () => {
    const window = await openWindow()
    await window.begin()
    const sample = (seq: number) => window.receive('serial_data', { seq, velocity: { x: 0, y: null, z: -60 }, deltaTheta: 0.1 })
    const drawFrames = () => { for (let n = 0; n < 3; n++) window.frame() } // as many as there are for a sample at 20 Hz
    const answers = () => window.sent().filter(({ type }) => type === 'position_update').map(({ data }) => data)
    // One frame away from the start: about 1 cm at 60 cm/s, since the player is a ball that rubs on the floor and rolls
    const aFrameOn = { x: expect.closeTo(0), y: expect.closeTo(0.5, 1), z: expect.closeTo(-1, 0), theta: expect.closeTo(0.1) }
    await sample(1)
    drawFrames()
    expect(answers()).toEqual([{ seq: 1, ...aFrameOn }])

    await sample(2)
    await window.receive('position_confirm', { action: 'set', x: 0, y: 0.5, z: 0, theta: 0 })
    drawFrames()
    expect(answers()).toHaveLength(1)
    await sample(3) // the player has stood at the start since, with neither the speed nor the heading of before
    drawFrames()
    expect(answers().slice(1)).toEqual([{ seq: 3, ...aFrameOn }])
    await window.close()
  })

  it('shows the maze from where the animal is, turned as it is, and in the shape of the window', async () => {
    const window = await openWindow()
    await window.begin()
    for (let seq = 1; seq <= 3; seq++) {
      await window.receive('serial_data', { seq, velocity: { x: 20, y: null, z: -40 }, deltaTheta: 0.2 })
      window.frame()
    }
    const { x, y, z, theta } = window.sent().at(-1)!.data as { x: number, y: number, z: number, theta: number }
    expect([x > 0.5, z < -1, theta]).toEqual([true, true, expect.closeTo(0.6)])
    expect(window.eye()).toEqual({ at: [x, y + 3.2, z].map(v => expect.closeTo(v)), turn: expect.closeTo(theta), aspect: 1920 / 1080 })
    expect(window.resize(900, 600)).toEqual([900, 600])
    window.frame()
    expect(window.eye().aspect).toBe(1.5)
    await window.close()
  })

  it('has the shape of the window also if that has changed while the maze was loading', async () => {
    const window = await openWindow(WITH_AN_IMAGE, 'serial_custom_1', { size: [1500, 1000] })
    window.frame()
    expect(window.eye().aspect).toBe(1.5)
    await window.close()
  })

  it('ends the experiment, draws no more and gives everything back when its page is left', async () => {
    const freed = vi.spyOn(RAPIER.World.prototype, 'free')
    const window = await openWindow()
    await window.begin()
    expect(window.held()).toEqual({ listeners: ['resize'], context: true })
    await window.close()
    expect(window.sent().slice(2).map(({ type }) => type)).toEqual(['experiment_start', 'experiment_unregister', 'disconnect'])
    const before = window.draws()
    window.frame()
    expect(window.draws()).toBe(before)
    expect(window.held()).toEqual({ listeners: [], context: false })
    expect(freed).toHaveBeenCalledTimes(1)
  })

  it('begins nothing if its page is left while it is loading the maze', async () => {
    const freed = vi.spyOn(RAPIER.World.prototype, 'free')
    const window = await openWindow(WITH_AN_IMAGE, 'serial_custom_1', { isLeft: true })
    await vi.waitFor(() => expect(freed).toHaveBeenCalledTimes(1), { interval: 1, timeout: 10_000 })
    await new Promise(resolve => setImmediate(resolve))
    expect([window.isConnecting(), window.held().listeners, vi.mocked(console.error).mock.calls]).toEqual([false, [], []])
  })

  describe('has nothing to do with the experiment of another window', () => {
    /** Another one's samples for so many frames, more than the frame clock needs for a report: what the window sends */
    async function hear(window: Awaited<ReturnType<typeof openWindow>>, from: number) {
      const before = window.sent().length
      for (let n = 0; n < 400; n++) {
        if (n % 3 === 0) await window.receive('serial_data', { seq: from + n / 3, velocity: { x: 0, y: null, z: -20 }, deltaTheta: 0.01 })
        window.frame()
      }
      return window.sent().slice(before)
    }

    it('if its own was refused: it answers no sample, reports no frame, and ends nothing when it is left', async () => {
      const window = await openWindow()
      await window.connect()
      await window.receive('connected')
      expect(await hear(window, 5000)).toEqual([]) // the answer of the backend is still on its way
      await window.receive('experiment_error', { error: 'Another experiment is already active' }, true)
      expect(await hear(window, 5200)).toEqual([])
      await window.close()
      expect(window.sent().map(({ type }) => type)).toEqual(['connect', 'experiment_register', 'disconnect'])
    })

    it('once its own has ended and the next one has begun, which numbers its samples from 1 again', async () => {
      const window = await openWindow()
      await window.begin()
      expect((await hear(window, 1)).filter(({ type }) => type === 'position_update')).toHaveLength(134)
      expect(await hear(window, 1)).toEqual([])
      await window.close()
      expect(window.sent().at(-1)).toMatchObject({ type: 'disconnect' })
      expect(window.sent().filter(({ type }) => /unregister|stop/.test(type))).toEqual([])
    })
  })

  it.each([
    ['before the backend has registered it', 3], ['only after that', 0]
  ])('leaves alone the samples of the experiment that ran before: its own begin %s', async (_what, early) => {
    const window = await openWindow()
    await window.connect()
    const hear = async (from: number, to: number, deltaTheta: number) => {
      for (let seq = from; seq <= to; seq++) {
        await window.receive('serial_data', { seq, velocity: { x: 0, y: null, z: -10 }, deltaTheta })
        window.frame()
      }
    }
    // The window of that one is gone, and the backend ends it when it is asked for the next
    await hear(5000, 5002, 1)
    // The next one says where its trials begin, before its first sample
    await window.receive('position_confirm', { action: 'set', x: 5, y: 0.5, z: 30, theta: 2 })
    window.frame()
    await hear(1, early, 0.1)
    await window.receive('experiment_registered', { state: {} }, true)
    await hear(early + 1, early + 5, 0.1)
    const answers = window.sent().filter(({ type }) => type === 'position_update').map(({ data }) => data as { seq: number, x: number, z: number, theta: number })
    expect(answers.map(({ seq }) => seq)).toEqual([1, 2, 3, 4, 5].map(n => early + n))
    // From there, and turned by its own samples alone, as at the backend
    expect(answers.map(({ theta }) => theta)).toEqual([1, 2, 3, 4, 5].map(n => expect.closeTo(2 + (early + n) / 10)))
    expect([answers[0]!.x, answers[0]!.z]).toEqual([expect.closeTo(5), expect.closeTo(30 - (early + 1) / 6, 0)])
    await window.close()
  })

  it('turns with the samples that come while its experiment is loading, and answers the newest once it runs', async () => {
    const window = await openWindow()
    await window.connect()
    for (let seq = 1; seq <= 9; seq++) {
      await window.receive('serial_data', { seq, velocity: { x: 0, y: null, z: -10 }, deltaTheta: 0.1 })
      for (let n = 0; n < 3; n++) window.frame()
    }
    expect(window.sent().map(({ type }) => type)).toEqual(['connect', 'experiment_register'])
    await window.receive('experiment_registered', { state: {} }, true)
    window.frame()
    const [answer, ...more] = window.sent().filter(({ type }) => type === 'position_update')
    // The backend turns the velocities by all of them: without the first ones the animal would run askew
    expect(answer!.data).toEqual({ seq: 9, x: expect.closeTo(0), y: expect.closeTo(0.45, 1), z: expect.closeTo(-4.2, 0), theta: expect.closeTo(0.9) })
    expect(more).toEqual([])
    await window.close()
  })

  it.each([
    ['a wall', 0, [0, -5.5]], ['a wall that is turned', 0.5, [-0.6, -5.5]]
  ] as const)('holds the animal at %s, however fast it runs, and draws the wall there', async (_what, turn, [x, z]) => {
    const wall = { geometry: { type: 'box', width: 90, height: 10, depth: 1 }, position: { x, y: 5, z }, rotation: { x: 0, y: turn, z: 0 }, physics: { enabled: true } }
    const window = await openWindow({ ...MAZE, objects: [...MAZE.objects, wall] })
    await window.begin()
    for (let seq = 1; seq <= 12; seq++) {
      await window.receive('serial_data', { seq, velocity: { x: 0, y: null, z: -90 }, deltaTheta: 0 })
      for (let n = 0; n < 3; n++) window.frame()
    }
    const places = window.sent().filter(({ type }) => type === 'position_update').map(({ data }) => data as { x: number, z: number })
    expect(places).toHaveLength(12)
    // In front of the plane in the middle of the wall
    for (const place of places) expect((place.x - x) * Math.sin(turn) + (place.z - z) * Math.cos(turn)).toBeGreaterThan(0)
    expect(places.at(-1)!.z).toBeLessThan(-4)
    await window.close()
  })

  it('shows the mouse pointer in a rehearsal, where a person moves the animal, and in no session', async () => {
    const [session, rehearsal] = [await openWindow(), await openWindow(MAZE, 'serial_custom_1?rehearsal')]
    expect([session, rehearsal].map(window => window.elements()[0])).toEqual(['div.scene-container', 'div.scene-container rehearsal'])
    const page = readFileSync(path.join(REPO_ROOT, 'src', 'scenes', 'serial', 'PythonCustomScene.vue'), 'utf8')
    expect(page).toMatch(/^\.scene-container \{[^}]*\bcursor: none;/m)
    expect(page).toMatch(/^\.scene-container\.rehearsal \{\s*cursor: default;/m)
    for (const window of [session, rehearsal]) await window.close()
  })

  it('begins the session without an image or a shape that there is not, and says so in the log', async () => {
    const plain = { ...MAZE.objects[0], material: { map: 'assets/gone.jpg' } }
    const window = await openWindow({ ...MAZE, _basePath: 'mazes/Room/', objects: [plain, { name: 'sign', geometry: { type: 'plane' } }] })
    await window.begin()
    expect([window.frame(), window.text()]).toEqual(['maze', ''])
    expect(vi.mocked(console.warn).mock.calls).toEqual([
      ['object 0 (floor): texture assets/gone.jpg failed to load, flat colour used: the browser cannot read it'],
      ["object 1 (sign): geometry type 'plane' is not supported, skipped"]
    ])
    await window.close()
  })

  it('says that the backend cannot be reached, instead of only staying black', async () => {
    const window = await openWindow()
    await window.refuse()
    expect(window.text()).toMatch(/^Error.*Failed to connect to Python backend/)
    await window.close()
  })

  it.each([
    ['says after 5 s that the backend does not answer, until it does', false, ['', 'ErrorThe Python backend does not answer', '']],
    ['says nothing of the kind once it has been answered', true, ['', '', '']]
  ])('%s', async (_what, isAnsweredAtOnce, said) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const window = await openWindow()
    if (isAnsweredAtOnce) await window.connect()
    const texts: string[] = []
    const wait = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); texts.push(window.text()) }
    await wait(4900)
    await wait(100)
    if (!isAnsweredAtOnce) await window.connect()
    await wait(5000)
    expect(texts).toEqual(said)
    expect(window.sent().map(({ type }) => type)).toEqual(['connect', 'experiment_register']) // the session begins as ever
    await window.close()
  })

  it('says that it was given no maze, and begins no session without one', async () => {
    const window = await openWindow(null)
    expect(window.text()).toBe('ErrorScene configuration not found')
    expect(window.isConnecting()).toBe(false)
    await window.close()
  })

  it.each([
    ['the experiment cannot be loaded', 'experiment_error', { error: "could not open port 'COM3'" }, true, "Failed to load experiment: could not open port 'COM3'"],
    ['the backend reports an error', 'error', { message: 'division by zero' }, false, 'Backend error: division by zero']
  ])('says so over the picture when %s', async (_what, type, data, isReply, text) => {
    const window = await openWindow()
    await window.connect()
    await window.receive('connected')
    await window.receive(type, data, isReply)
    expect(window.text()).toBe(`Error${text}`)
    await window.close()
  })

  it('says that the image of the sky is not there, and begins no session without it', async () => {
    DefaultLoadingManager.setURLModifier(url => `http://127.0.0.1${url}`)
    vi.stubGlobal('fetch', async ({ url }: Request) => ({ status: 404, statusText: 'Not Found', url }))
    const window = await openWindow({ ...MAZE, skybox: 'assets/sky.exr', _basePath: 'mazes/Room/' })
    expect(window.text()).toMatch(/^ErrorThe image of the sky, assets\/sky\.exr, cannot be loaded: .*\/mazes\/Room\/assets\/sky\.exr.* 404/)
    expect(window.isConnecting()).toBe(false)
    await window.close()
  })

  it('is black until the backend has answered it, and stays so if the stimulus is blanked then', async () => {
    for (const { messages, shows } of [
      { messages: [['connected', {}]], shows: 'maze' },
      { messages: [['connected', { blank: false }]], shows: 'maze' },
      { messages: [['connected', { blank: true }]], shows: BLACK },
      { messages: [['connected', { blank: true }], ['display', { blank: false }]], shows: 'maze' },
      // Pushed by the backend, a message can be there before the answer
      { messages: [['display', { blank: true }], ['connected', {}]], shows: BLACK },
      { messages: [['display', { blank: false }], ['connected', { blank: true }]], shows: 'maze' }
    ] as Array<{ messages: Array<[string, object]>, shows: string }>) {
      const window = await openWindow()
      const pictures = [window.picture(), window.frame()]
      await window.connect()
      pictures.push(window.frame())
      expect(pictures).toEqual([BLACK, BLACK, BLACK])
      for (const [type, data] of messages) await window.receive(type, data)
      expect(window.frame(), JSON.stringify(messages)).toBe(shows)
      await window.close()
    }
  })

  it.each([
    ['a maze', MAZE],
    ['a maze under a sky', UNDER_A_SKY]
  ])('is black with the frame after `display {blank: true}` until the one after `{blank: false}`, and all else goes on: %s', async (_what, maze) => {
    const [FROM, TO, FRAMES] = [100, 700, 800]
    servePublic()
    /** A session that turns and runs, with a reset after 400 frames: its pictures, and what it has sent */
    async function session(blanked: boolean) {
      const window = await openWindow(maze)
      await window.connect()
      await window.receive('connected')
      await window.receive('experiment_registered', { state: {} }, true)
      const pictures: string[] = []
      for (let n = 0; n < FRAMES; n++) {
        if (n % 3 === 0) await window.receive('serial_data', { seq: 1 + n / 3, velocity: { x: 3, y: null, z: -20 }, deltaTheta: 0.01 })
        if (n === 400) await window.receive('position_confirm', { action: 'set', x: 0, y: 0.5, z: 0, theta: 0 })
        if (blanked && n === FROM) await window.receive('display', { blank: true })
        if (blanked && n === TO) await window.receive('display', { blank: false })
        pictures.push(window.frame())
      }
      await window.close()
      return { pictures, sent: window.sent(), draws: window.draws() }
    }
    const [plain, blanked] = [await session(false), await session(true)]
    expect(new Set(plain.pictures)).toEqual(new Set(['maze']))
    expect(blanked.pictures).toEqual(plain.pictures.map((_, n) => n >= FROM && n < TO ? BLACK : 'maze'))
    // The positions of every sample and the reports of the frame clock
    expect(plain.sent.filter(message => message.type === 'renderer_status')).toHaveLength(2)
    expect(blanked.sent).toEqual(plain.sent)
    // A frame costs the same, and the maze is ready to be shown again
    expect(blanked.draws).toBe(plain.draws)
  })

  it('is black around the canvas too, and shows the mouse pointer only over an error', () => {
    // Before its first picture the canvas is transparent. Whether the pointer is really hidden, the bench looks at
    const page = readFileSync(path.join(REPO_ROOT, 'src', 'scenes', 'serial', 'PythonCustomScene.vue'), 'utf8')
    const styleOf = (name: string) => new RegExp(`^\\.${name} \\{([^}]*)\\}`, 'm').exec(page)?.[1]
    expect(styleOf('scene-container')).toMatch(/\bbackground: black;\s+cursor: none;/)
    expect(styleOf('error-overlay')).toMatch(/\bcursor: default;/)
  })
})

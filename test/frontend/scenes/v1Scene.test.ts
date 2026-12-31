// The v1 experiment scene (plan item MOT-12): its main thread runs no physics and no task. A source scan
// follows every module the scene's main thread loads, from src/scenes/v1/ExperimentScene.vue through its
// value imports (the motion worker is loaded with new Worker(new URL(...)), not imported), and finds
// neither the motion core nor the task engine, no Rapier, no world.step or other .step() call, no
// setLinvel, no serialData slot and no position_update, comments aside. The same scan finds them in the
// v0.3 scene, so it would see them.
// Also: the scene's settings from the route, and the scene started on stand-ins for the renderer and
// the worker, which receives the manifest and the render port and whose poses reach the host once the
// worker is welcomed (the host's presentation takes the welcome's sample period), and whose end of
// the port receives the host's reports: the ready report once, then the frame log, the long tasks
// and the frame-clock check; and behind the last of them, when the scene goes, that it does, and why.
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import type {
  FromRenderHost, ToMotionWorker, ToRenderHost, WorkerInit, WorkerStatus,
} from '../../../src/motion/port.ts'
import type { MotionDevice, RenderReportData } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { FRAME_FLAGS, loadPublicMaze } from '../../../src/render/index.ts'
import type { ObserverClass } from '../../../src/render/index.ts'
import { sceneConfigFromQuery, startExperimentScene } from '../../../src/scenes/v1/experimentScene.ts'
import type { MotionWorkerHandle, StartOptions } from '../../../src/scenes/v1/experimentScene.ts'
import { fakeRendererClass } from '../render/fakeRenderer.ts'
import { fetchFromPublic, nodeLoaders, REPO_ROOT } from '../v0Reference/harness.ts'

const relative = (file: string) => path.relative(REPO_ROOT, file).split(path.sep).join('/')
const SCENE = path.join(REPO_ROOT, 'src', 'scenes', 'v1', 'ExperimentScene.vue')
const RAPIER_PACKAGE = '@dimforge/rapier3d-compat'

/** The script of a .vue file, or the whole file */
function scriptOf(file: string): string {
  const text = readFileSync(file, 'utf8')
  if (!file.endsWith('.vue')) return text
  return [...text.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]).join('\n')
}

function resolveLocal(from: string, specifier: string): string | null {
  let base: string
  if (specifier.startsWith('@/')) base = path.join(REPO_ROOT, 'src', specifier.slice(2))
  else if (specifier.startsWith('.')) base = path.resolve(path.dirname(from), specifier)
  else return null
  for (const candidate of [base, `${base}.ts`, `${base}.js`, `${base}.vue`, path.join(base, 'index.ts'),
    path.join(base, 'index.js')]) {
    try {
      readFileSync(candidate)
      if (!candidate.endsWith(path.sep) && path.extname(candidate)) return candidate
    } catch {
      // try the next
    }
  }
  throw new Error(`${relative(from)}: cannot resolve ${specifier}`)
}

interface ModuleScan {
  file: string
  /** Packages imported, by value or for types */
  packages: Array<{ specifier: string, typeOnly: boolean }>
  /** Local modules imported by value (followed), and of these those that are loaded when they are needed, if ever */
  local: string[]
  later: string[]
  /** What the scan found: banned names, calls and strings */
  found: string[]
  /** new Worker(new URL('<specifier>', import.meta.url)) */
  workers: string[]
}

const BANNED_NAMES = new Set(['setLinvel', 'serialData', 'position_update', 'RAPIER'])
const BANNED_STRINGS = new Set(['position_update', 'position_confirm', 'serial_data'])

function scanModule(file: string): ModuleScan {
  // A JSON module (the app's package.json, for the pinned versions) is data: nothing to follow
  if (file.endsWith('.json')) return { file, packages: [], local: [], later: [], found: [], workers: [] }
  const source = ts.createSourceFile(file, scriptOf(file), ts.ScriptTarget.Latest, true,
    file.endsWith('.js') || file.endsWith('.vue') ? ts.ScriptKind.JS : ts.ScriptKind.TS)
  const scan: ModuleScan = { file, packages: [], local: [], later: [], found: [], workers: [] }
  const addImport = (specifier: string, typeOnly: boolean) => {
    const local = resolveLocal(file, specifier)
    if (local === null) scan.packages.push({ specifier, typeOnly })
    else if (!typeOnly) scan.local.push(local)
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause
      const typeOnly = !!clause && (clause.isTypeOnly || (!clause.name && !!clause.namedBindings
        && ts.isNamedImports(clause.namedBindings)
        && clause.namedBindings.elements.every((e) => e.isTypeOnly)))
      addImport(node.moduleSpecifier.text, typeOnly)
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier
      && ts.isStringLiteral(node.moduleSpecifier)) {
      addImport(node.moduleSpecifier.text, node.isTypeOnly)
    } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      const [argument] = node.arguments
      if (argument && ts.isStringLiteral(argument)) {
        addImport(argument.text, false)
        scan.later.push(relative(resolveLocal(file, argument.text)!))
      }
    } else if (ts.isNewExpression(node) && ts.isIdentifier(node.expression)
      && node.expression.text === 'Worker') {
      const [url] = node.arguments ?? []
      if (url && ts.isNewExpression(url) && url.arguments?.[0] && ts.isStringLiteral(url.arguments[0])) {
        scan.workers.push(url.arguments[0].text)
      }
    }
    if (ts.isIdentifier(node) && BANNED_NAMES.has(node.text)) scan.found.push(node.text)
    if (ts.isPropertyAccessExpression(node) && node.name.text === 'step') {
      scan.found.push(`${node.getText(source)}`)
    }
    if (ts.isStringLiteralLike(node) && BANNED_STRINGS.has(node.text)) scan.found.push(`'${node.text}'`)
    ts.forEachChild(node, visit)
  }
  visit(source)
  return scan
}

/** Every module the main thread loads from `entry`, following value imports of local modules */
function mainThreadModules(entry: string): ModuleScan[] {
  const seen = new Map<string, ModuleScan>()
  const queue = [entry]
  while (queue.length) {
    const file = queue.shift()!
    if (seen.has(file)) continue
    const scan = scanModule(file)
    seen.set(file, scan)
    queue.push(...scan.local)
  }
  return [...seen.values()]
}

const problems = (modules: ModuleScan[]) => modules.flatMap((m) => [
  ...m.found.map((what) => `${relative(m.file)}: ${what}`),
  ...m.packages.filter((p) => p.specifier === RAPIER_PACKAGE)
    .map((p) => `${relative(m.file)}: imports ${RAPIER_PACKAGE}${p.typeOnly ? ' (types)' : ''}`),
])

describe('no physics on the scene\'s main thread (source scan)', () => {
  const modules = mainThreadModules(SCENE)
  const names = modules.map((m) => relative(m.file))

  it('follows the scene into the render host, the v0 loader and the compiler', () => {
    for (const expected of [
      'src/scenes/v1/ExperimentScene.vue', 'src/scenes/v1/experimentScene.ts', 'src/scenes/v1/sceneInput.ts',
      'src/render/index.ts', 'src/render/RenderHost.ts', 'src/render/v0Content.ts',
      'src/render/sceneContent.ts', 'src/compat/v0/scene.ts', 'src/compiler/compileExperiment.ts',
      'src/compiler/physics/fromV0.ts', 'src/compiler/physics/partition.ts',
    ]) expect(names).toContain(expected)
  })

  it('loads none of the motion worker\'s modules, nor the task\'s; the worker is started, not imported', () => {
    for (const worker of ['src/motion/worker.ts', 'src/motion/experiment.ts', 'src/motion/link.ts',
      'src/motion/core.ts', 'src/motion/mover.ts', 'src/motion/instantiate.ts', 'src/motion/zones.ts',
      'src/motion/rapierCompat.ts', 'src/task/coreTask.ts', 'src/task/engine.ts',
      'src/task/worlds.ts']) expect(names).not.toContain(worker)
    // of their folders, the agent's measures, the manifest's checks, the poses that the host keeps, and how the
    // worker is handed an experiment
    expect(names.filter((name) => /^src\/(motion|task)\//.test(name)).sort()).toEqual([
      'src/motion/agent.ts', 'src/motion/manifest.ts', 'src/motion/poseHistory.ts', 'src/motion/workerExperiment.ts',
    ])
    const workers = modules.flatMap((m) => m.workers.map((w) => [relative(m.file), w]))
    expect(workers).toEqual([['src/scenes/v1/experimentScene.ts', '../../motion/worker.ts'], ['src/scenes/v1/experimentScene.ts', '../../rehearsal/walkerWorker.ts']])
    // The walker of a rehearsal is that of the scene designer. No session loads anything of it, nor what draws the turn of a person's mouse:
    // only a rehearsal asks for that
    expect(modules.flatMap(({ later }) => later)).toEqual(['src/console/drive.js', 'src/rehearsal/mouseLook.ts'])
    expect(modules.filter(({ local }) => local.some(file => /^src\/rehearsal\//.test(relative(file)))).map(({ file }) => relative(file)))
      .toEqual(['src/scenes/v1/experimentScene.ts', 'src/rehearsal/mouseLook.ts'])
    expect(names.filter(name => /^src\/(designer|rehearsal)\//.test(name))).toEqual(['src/rehearsal/mouseLook.ts', 'src/rehearsal/port.ts'])
  })

  it('finds no Rapier, no .step(), no setLinvel, no serialData and no position_update', () => {
    expect(problems(modules)).toEqual([])
  })

  it('finds them in the v0.3 scene, so it would see them here', () => {
    const v03 = problems(mainThreadModules(path.join(REPO_ROOT, 'src', 'scenes', 'serial',
      'PythonCustomScene.vue')))
    for (const what of ['world.step', 'setLinvel', 'serialData', "'position_update'", 'imports @dimforge']) {
      expect(v03.some((line) => line.includes(what)), what).toBe(true)
    }
  })
})

describe('the scene\'s settings from the route', () => {
  const good = { link: 'ws://127.0.0.1:52011', session: 'ses-1_m12', maze: 'Hallway04', displayMode: 'latest' }

  it('takes link, session, maze and displayMode, and optionally world, eyeHeight and displayDelayUs', () => {
    expect(sceneConfigFromQuery(good)).toEqual({ ...good, eyeHeight: 3.7 })
    expect(sceneConfigFromQuery({ ...good, world: 'hallway', eyeHeight: '4.5' }))
      .toEqual({ ...good, world: 'hallway', eyeHeight: 4.5 })
    expect(sceneConfigFromQuery({ ...good, displayMode: 'smooth', displayDelayUs: '5000' }))
      .toEqual({ ...good, displayMode: 'smooth', displayDelayUs: 5000, eyeHeight: 3.7 })
    expect(sceneConfigFromQuery({ ...good, link: ['ws://localhost:1/', 'x'] }).link)
      .toBe('ws://localhost:1/')
    expect(sceneConfigFromQuery({ ...good, maze: 'My track 2' }).maze).toBe('My track 2') // any maze of the folder
  })

  it('has no default display mode (owner decision D17)', () => {
    const { displayMode: _mode, ...noMode } = good
    expect(() => sceneConfigFromQuery(noMode)).toThrow(/displayMode must be latest or smooth \(there is no default\)/)
    expect(() => sceneConfigFromQuery({ ...good, displayMode: 'auto' })).toThrow(/displayMode must be/)
    expect(() => sceneConfigFromQuery({ ...good, displayDelayUs: '-1' })).toThrow(/displayDelayUs must be/)
    expect(() => sceneConfigFromQuery({ ...good, displayDelayUs: '1.5' })).toThrow(/displayDelayUs must be/)
  })

  it('names everything missing or wrong', () => {
    expect(() => sceneConfigFromQuery({})).toThrow(/link must be.*; session must be.*; maze must be the name of a maze.*; displayMode must be/)
    expect(() => sceneConfigFromQuery({ ...good, link: 'ws://example.org:1' })).toThrow(/link must be/)
    expect(() => sceneConfigFromQuery({ ...good, link: 'http://127.0.0.1:1' })).toThrow(/link must be/)
    expect(() => sceneConfigFromQuery({ ...good, session: 'a/b' })).toThrow(/session must be/)
    expect(() => sceneConfigFromQuery({ ...good, maze: '../x' })).toThrow(/maze must be/)
    expect(() => sceneConfigFromQuery({ ...good, world: '1x' })).toThrow(/world must be/)
    expect(() => sceneConfigFromQuery({ ...good, eyeHeight: '-1' })).toThrow(/eyeHeight must be/)
  })
})

describe('the scene on stand-ins for the renderer and the worker', () => {
  const readPublic = async (url: string) => {
    const file = path.join(REPO_ROOT, 'public', url)
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null
  }
  const DEVICE: MotionDevice = {
    profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device', time_source: 'device', period_us: 4000,
  }
  const RUNNING: WorkerStatus = { type: 'status', state: 'running', world: 'hallway04', device: DEVICE }
  const ports: MessagePort[] = []
  let logs: { info: MockInstance, warn: MockInstance }
  beforeAll(() => { vi.stubGlobal('fetch', fetchFromPublic) })
  beforeEach(() => {
    const quiet = (level: 'info' | 'warn') => vi.spyOn(console, level).mockImplementation(() => {})
    logs = { info: quiet('info'), warn: quiet('warn') }
  })
  afterEach(() => {
    vi.restoreAllMocks()
    for (const port of ports.splice(0)) port.close()
  })
  afterAll(() => { vi.unstubAllGlobals() })

  /** The page's document or canvas, counting the listeners it holds */
  class Target extends EventTarget {
    hidden = false
    listeners = 0
    override addEventListener(...args: Parameters<EventTarget['addEventListener']>) {
      this.listeners++
      super.addEventListener(...args)
    }
    override removeEventListener(...args: Parameters<EventTarget['removeEventListener']>) {
      this.listeners--
      super.removeEventListener(...args)
    }
  }

  /**
   * The scene opened on stand-ins: what it posts to the worker, the statuses it gives its shell, the
   * renderers it makes, and what reaches the worker's end of the render port, with the reports in it
   */
  async function open(extra: Partial<StartOptions> = {}, renderer: Parameters<typeof fakeRendererClass>[0] = {}) {
    const { FakeWebGLRenderer, instances } = fakeRendererClass(renderer)
    const posted: Array<{ message: ToMotionWorker, transfer: Transferable[] }> = []
    const state = { terminated: false }
    const worker: MotionWorkerHandle = {
      postMessage: (message, transfer) => posted.push({ message, transfer }),
      onmessage: null,
      onerror: null,
      terminate: () => { state.terminated = true },
    }
    const statuses: WorkerStatus[] = []
    const frames: Array<(time: number) => void> = []
    const page = new Target()
    const canvas = new Target()
    const scene = await startExperimentScene({
      canvas: canvas as unknown as HTMLCanvasElement,
      config: { link: 'ws://127.0.0.1:52011', session: 'ses-1', maze: 'Hallway04', eyeHeight: 3.7, displayMode: 'smooth' },
      width: 800, height: 600, pixelRatio: 1,
      scheduler: { request: (callback) => frames.push(callback), cancel: () => {} },
      display: { displayFrequency: 60, isPrimary: true, primaryDisplayFrequency: 60 },
      document: page,
      onStatus: (status) => statuses.push(status),
      createWorker: () => worker,
      fetchJson: readPublic,
      loaders: nodeLoaders,
      WebGLRenderer: FakeWebGLRenderer,
      ...extra,
    })
    const { port } = posted[0].message as WorkerInit
    ports.push(port)
    const arrived: FromRenderHost[] = [], reports: RenderReportData[] = []
    port.onmessage = ({ data }: MessageEvent<FromRenderHost>) => {
      arrived.push(data)
      if (data.type === 'render_report') reports.push(data.report)
    }
    return {
      scene, worker, posted, state, statuses, frames, page, canvas, instances, port, arrived, reports,
      /** The worker reports where it is */
      tell: (status: WorkerStatus) => worker.onmessage?.({ data: status } as MessageEvent),
      /** Runs the frame loop's next callback at rAF time t */
      frame: (t: number) => frames.shift()!(t),
    }
  }

  /** The scene opened, welcomed and warmed up */
  async function welcomed(extra: Partial<StartOptions> = {}) {
    const opened = await open(extra)
    opened.tell(RUNNING)
    return { ...opened, ready: await opened.scene.ready }
  }

  /** Gives messages on their way through the render port the time to arrive */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

  it('gives the worker the manifest, the start, the link and the render port, and the host draws '
    + 'the poses the worker posts once the worker is welcomed', async () => {
    const { scene, posted, state, statuses, frames, instances, port, arrived, tell } = await open({
      config: { link: 'ws://127.0.0.1:52011', session: 'ses-1', maze: 'Hallway04', world: 'hallway',
        eyeHeight: 3.7, displayMode: 'latest' },
    })
    expect(posted).toHaveLength(1)
    const init = posted[0].message as WorkerInit
    const maze = await loadPublicMaze('Hallway04', readPublic)
    expect(init).toMatchObject({
      type: 'init', url: 'ws://127.0.0.1:52011', session: 'ses-1', world: 'hallway',
      motion: { eyeHeight: 3.7 }, start: { x: 0, feetY: 0, z: 0, yaw: 0 },
      versions: { three: '0.169.0' },
    })
    expect(init.manifest).toEqual(v0Manifest(maze, { rapierVersion: '0.14.0' }).manifest)
    expect(posted[0].transfer).toEqual([port])

    // The worker's end of the render port: what it posts before the welcome waits for the host
    const pose = { seq: 7, epoch: 0, t_dev_us: 400_000, x: 0, feetY: 0, z: -12, yaw: 0.1 }
    const toHost = (message: ToRenderHost) => port.postMessage(message)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    toHost({ type: 'pose', pose })
    toHost({ type: 'pose', pose: { ...pose, x: Number.NaN } })
    expect(scene.host).toBeNull()
    expect(instances).toHaveLength(0)

    // Welcomed: the host, with the welcome's sample period and the scene's display mode, warms up
    const running = { ...RUNNING, world: 'hallway' }
    tell(running)
    expect(statuses).toEqual([running])
    const report = await scene.ready
    expect(report).toMatchObject({ kind: 'ready', host: 'main' })
    const host = scene.host!
    expect(host.ready).toBe(true)
    expect(host.info().presentation).toEqual({ mode: 'latest', sample_period_us: 4000, delay_us: 5000, pending: 0, late: 0 })
    await settle()
    // The pose drawn at the next frame, the bad one refused
    const frame = host.renderFrame(16)
    expect(frame).toMatchObject({ outcome: 'scene', seq: 7, epoch: 0, tDevUs: 400_000 })
    expect(host.camera.position.toArray()).toEqual([0, 3.7, -12])
    expect(scene.refused).toBe(1)
    expect(errors).toHaveBeenCalledTimes(1)
    expect(frames).toHaveLength(1) // the frame loop asked for its first frame

    scene.stop('its window has gone')
    expect(instances[0].calls.at(-1)).toEqual(['dispose'])
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect([posted.length, arrived.at(-1)]).toEqual([1, { type: 'stop', reason: 'its window has gone' }])
    expect(state.terminated).toBe(true)
  })

  it('draws the turn of a person\'s mouse in a rehearsal, and in a session the poses alone, whatever comes over the port', async () => {
    const given = { base: 'maze://m1/', bytes: new TextEncoder().encode(JSON.stringify({
      format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, initialWorld: 'room',
      worlds: { room: { fall: 'none', objects: [{ type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0] }], spawns: { start: { position: [0, 0, 5] } } } },
    })) }
    const drawn: Array<[boolean, number, boolean]> = []
    for (const rehearsal of [true, false]) {
      const { scene, port, posted } = await welcomed({
        config: { link: 'ws://127.0.0.1:52011', session: 'ses-1', experiment: 'room.experiment.json', given, eyeHeight: 3.7, displayMode: 'latest', ...rehearsal && { rehearsal } },
        createWalker: () => ({ postMessage() {}, terminate() {} }),
      })
      const init = posted[0]!.message as WorkerInit
      if (init.walker) ports.push(init.walker)
      const pose = { seq: 7, epoch: 0, t_dev_us: 400_000, x: 0, feetY: 0, z: -12, yaw: 0.1 }
      port.postMessage({ type: 'pose', pose, turned: { seq: 7, turned: 0, rolled: 0, gain: 1 } } satisfies ToRenderHost)
      await settle()
      scene.look?.turn(0.5)
      const { looked } = scene.host!.renderFrame(16)
      drawn.push([scene.look !== null, scene.host!.camera.rotation.y, looked])
      scene.stop()
    }
    expect(drawn).toEqual([[true, 0.6, true], [false, 0.1, false]])
  })

  describe('a failure ends the session with its reason on the error screen and in the worker\'s stop', () => {
    let logged: MockInstance
    beforeEach(() => { logged = vi.spyOn(console, 'error').mockImplementation(() => {}) })

    /**
     * The worker hears it on the render port, once the host is there to send reports on it: the last of them
     * go before, which they would not if it came on the worker itself
     */
    async function expectFault(
      { statuses, posted, arrived }: Awaited<ReturnType<typeof open>>, reason: string, isOnPort = true,
    ) {
      expect(statuses.at(-1)).toEqual({ type: 'status', state: 'fault', reason })
      expect(logged).toHaveBeenCalledTimes(1)
      await settle()
      const stop = { type: 'stop', reason }, [, ...toWorker] = posted.map(({ message }) => message)
      expect([toWorker, arrived.at(-1)]).toEqual(isOnPort ? [[], stop] : [[stop], undefined])
    }

    it('a render host that cannot start: no sample period in the welcome, or no WebGL', async () => {
      const periodless = await open()
      periodless.tell({ type: 'status', state: 'running', world: 'hallway' })
      await expect(periodless.scene.ready).rejects.toThrow(/no sample period/)
      await expectFault(periodless, 'the render host could not start: the welcome named no sample period for the motion device', false)
      expect(periodless.scene.host).toBeNull()
      expect(periodless.instances).toHaveLength(0)
      periodless.scene.stop()

      logged.mockClear()
      class NoWebGL { constructor() { throw new Error('Error creating WebGL context.') } }
      const blind = await open({ WebGLRenderer: NoWebGL as never })
      blind.tell(RUNNING)
      await expect(blind.scene.ready).rejects.toThrow(/WebGL/)
      await expectFault(blind, 'the render host could not start: Error creating WebGL context.', false)
      blind.scene.stop()
    })

    it('a frame that throws: the loop stops, and the frames drawn so far reach the worker', async () => {
      const opened = await welcomed()
      for (let i = 0; i < 5; i++) opened.frame(1000 + i * 16.7)
      const failure = new Error('a draw call failed')
      opened.instances[0].clear = () => { throw failure }
      opened.frame(1100)
      await expectFault(opened, 'a frame could not be drawn: a draw call failed')
      expect(logged.mock.calls[0]).toContain(failure) // with its stack
      expect(opened.frames).toEqual([])
      expect(opened.reports.flatMap((r) => (r.kind === 'frames' ? r.frames : []))).toHaveLength(5)
      opened.scene.stop()
    })

    it('an uncaught error of the worker, or a worker whose script does not load', async () => {
      const opened = await welcomed()
      opened.worker.onerror?.({ message: 'Uncaught TypeError: x' } as ErrorEvent)
      await expectFault(opened, 'the motion worker failed: Uncaught TypeError: x')
      expect(opened.scene.host!.running).toBe(false)
      opened.scene.stop()

      logged.mockClear()
      const unloaded = await open()
      unloaded.worker.onerror?.(new Event('error') as ErrorEvent)
      await expectFault(unloaded, 'the motion worker failed: its script could not be loaded', false)
      unloaded.scene.stop()
    })

    it('a failure during the warm-up: no frame is drawn once it has ended', async () => {
      const opened = await open()
      opened.tell(RUNNING)
      opened.worker.onerror?.({ message: 'x' } as ErrorEvent)
      await expectFault(opened, 'the motion worker failed: x')
      await expect(opened.scene.ready).rejects.toThrow(/over before the scene was ready/)
      expect(opened.scene.host!.running).toBe(false)
      expect(opened.frames).toEqual([])
      expect(opened.statuses).toHaveLength(2)
      opened.scene.stop()
    })

    it('a graphics context that is lost, also if it comes back: nothing is seen meanwhile, though no frame fails', async () => {
      const opened = await welcomed(), closed = await welcomed()
      for (const type of ['webglcontextlost', 'webglcontextrestored']) opened.canvas.dispatchEvent(new Event(type))
      await expectFault(opened, 'the picture was lost: the graphics card stopped drawing for this window')
      expect(opened.scene.host!.running).toBe(false)
      opened.scene.stop()
      closed.scene.stop()
      closed.canvas.dispatchEvent(new Event('webglcontextlost'))
      expect(closed.statuses).toEqual([RUNNING])
    })

    it('a failure before the welcome: the welcome starts no render host behind the error screen', async () => {
      const opened = await open()
      opened.worker.onerror?.({ message: 'x' } as ErrorEvent)
      opened.tell(RUNNING)
      expect(opened.instances).toHaveLength(0)
      expect(opened.scene.host).toBeNull()
      opened.scene.stop()
    })

    it('but only the first of them, and none once the session is over or the scene is closed', async () => {
      const failed = await welcomed()
      failed.worker.onerror?.({ message: 'first' } as ErrorEvent)
      failed.worker.onerror?.({ message: 'second' } as ErrorEvent)
      // The worker may have lost its link, or seen the session end, before it gets the stop
      const end: WorkerStatus = { type: 'status', state: 'ended', reason: 'the session ended (complete)', code: 4004 }
      failed.tell({ type: 'status', state: 'fault', reason: 'no heartbeat from the rig runtime for 300 ms', code: 4008 })
      failed.tell(end)
      expect(failed.statuses.map((s) => s.reason)).toEqual([undefined, 'the motion worker failed: first'])
      failed.scene.stop()

      const ended = await welcomed()
      ended.tell(end)
      ended.instances[0].clear = () => { throw new Error('a draw call failed') }
      ended.frame(1000)
      expect(ended.statuses.at(-1)).toEqual(end)
      ended.scene.stop()
      ended.worker.onerror?.({ message: 'too late' } as ErrorEvent)
      expect(ended.statuses.at(-1)).toEqual(end)
    })
  })

  it('opens a maze no list names, and logs what differs from how it is written; names one that is not there', async () => {
    const box = { type: 'box', width: 10, height: 1, depth: 10 }
    const track = {
      lights: [{ type: 'hemisphere' }],
      objects: [{ name: 'floor', geometry: box, physics: { enabled: true } }, { name: 'decal', geometry: { type: 'plane' } }],
    }
    const config = { link: 'ws://127.0.0.1:52011', session: 'ses-1', eyeHeight: 3.7, displayMode: 'latest' as const }
    const { scene, posted } = await open({
      config: { ...config, maze: 'MyTrack' }, fetchJson: async (url) => (url === '/mazes/MyTrack/MyTrack.json' ? track : null),
    })
    expect((posted[0].message as WorkerInit).manifest.colliders.map((c) => c.id)).toEqual(['floor'])
    expect(logs.warn.mock.calls).toEqual([
      ["experiment scene: MyTrack: light type 'hemisphere' is not supported, skipped"],
      ["experiment scene: MyTrack: object 1 (decal): geometry type 'plane' is not supported, skipped"],
    ])
    expect(logs.info.mock.calls).toEqual([[expect.stringMatching(/^experiment scene: the colliders of MyTrack:\n {2}gravity -981/)]])
    scene.stop()
    await expect(open({ config: { ...config, maze: 'MyTrak' } })).rejects.toThrow("there is no maze 'MyTrak' in public/mazes")
  })

  it('refuses a maze with an image that did not load before it starts a worker', async () => {
    const createWorker = vi.fn()
    const missing = { ...nodeLoaders, texture: async () => { throw new Error('HTTP 404') } }
    // Three things show it
    await expect(open({ loaders: missing, createWorker })).rejects
      .toThrow('An image could not be loaded:\n/mazes/Hallway04/assets/Chess_Pattern.jpg: ')
    expect(createWorker).not.toHaveBeenCalled()
  })

  it('stopped, sends the last long tasks and frames, then the stop, and leaves no listener, observer or port behind', async () => {
    let observing = 0, observed!: (list: { getEntries(): readonly PerformanceEntry[] }) => void
    class Observer {
      static readonly supportedEntryTypes = ['longtask']
      constructor(callback: typeof observed) { observed = callback }
      observe() { observing++ }
      disconnect() { observing-- }
    }
    const { scene, worker, port, page, canvas, frame } = await welcomed({ longTasks: { PerformanceObserver: Observer as unknown as ObserverClass } })
    const closed = new Promise((resolve) => port.addEventListener('close', resolve))
    expect([page.listeners, canvas.listeners, observing]).toEqual([1, 1, 1])
    for (let i = 0; i < 3; i++) frame(1000 + i * 16.7)
    observed({ getEntries: () => [{ entryType: 'longtask', name: 'self', startTime: 1000, duration: 75 } as PerformanceEntry] })
    const order: string[] = []
    const posted = vi.spyOn(MessagePort.prototype, 'postMessage').mockImplementation((message: FromRenderHost) => {
      order.push(message.type === 'stop' ? 'stop' : message.report.kind)
    })
    worker.postMessage = (message) => { order.push(`${message.type}, on the worker itself`) }
    scene.stop()
    posted.mockRestore()
    expect(order).toEqual(['frames', 'long_tasks', 'stop'])
    expect([page.listeners, canvas.listeners, observing]).toEqual([0, 0, 0])
    await closed
  })

  it('stopped during the warm-up, frees its renderer once the shaders are compiled and draws nothing after', async () => {
    let compiled!: () => void
    const { scene, statuses, instances, tell } = await open({}, { compiling: new Promise<void>((resolve) => { compiled = resolve }) })
    tell(RUNNING)
    expect(instances[0].calls.at(-1)?.[0]).toBe('compileAsync')
    const before = instances[0].calls.length
    scene.stop()
    expect(instances[0].calls).toHaveLength(before)
    compiled()
    await expect(scene.ready).rejects.toThrow()
    expect(instances[0].calls.slice(before)).toEqual([['dispose']])
    expect(statuses).toEqual([RUNNING]) // a scene that was closed shows no error
  })

  it('sends the ready report once, then the frame log from frame 0 in the welcome\'s world, all valid '
    + 'render reports, with the page\'s visibility', async () => {
    const { scene, port, reports, ready, frame, page } = await welcomed()
    // The first report is the warm-up's ready report, with the display's refresh rate (REN-8, REN-11)
    await settle()
    expect(reports).toEqual([ready])
    expect(ready).toMatchObject({
      kind: 'ready', host: 'main', refresh_hz: 60, canvas_width: 800, canvas_height: 600, pixel_ratio: 1,
      time_origin_us: Math.round(performance.timeOrigin * 1000),
    })
    expect(ready.warmup_us).toBeGreaterThan(0)
    for (let seq = 1; seq <= 3; seq++) {
      port.postMessage({ type: 'pose', pose: { seq, epoch: 0, t_dev_us: seq * 4000, x: 0, feetY: 0, z: -seq, yaw: 0 } })
    }
    await settle()
    for (let i = 0; i < 5; i++) {
      if (i === 3) {
        page.hidden = true
        page.dispatchEvent(new Event('visibilitychange'))
      }
      frame(1000 + i * 16.7)
    }
    scene.stop()
    await settle()

    expect(reports.filter((r) => r.kind === 'ready')).toHaveLength(1)
    for (const report of reports) expect(linkErrors({ type: 'render.report', t: 0, data: report })).toEqual([])
    const batches = reports.filter((r) => r.kind === 'frames')
    // A page turning hidden sends what the log holds; the stop sends the rest
    expect(batches).toHaveLength(2)
    expect(batches.every((r) => r.world === 'hallway04' && r.time_origin_us === ready.time_origin_us)).toBe(true)
    const logged = batches.flatMap((r) => r.frames)
    expect(logged.map((f) => f.frame)).toEqual([0, 1, 2, 3, 4])
    expect(logged.map((f) => f.flags & FRAME_FLAGS.hidden)).toEqual([0, 0, 0, FRAME_FLAGS.hidden, FRAME_FLAGS.hidden])
    // Every frame names the sample it presents, and none compiled or uploaded after ready
    expect(logged.every((f) => f.seq !== undefined && Number.isInteger(f.t_dev_us))).toBe(true)
    expect(logged.some((f) => f.flags & FRAME_FLAGS.postReadyRise)).toBe(false)
  })

  it('observes long tasks and times its port handling from ready on, and checks the frame clock: '
    + 'all reach the worker\'s end of the port', async () => {
    // A PerformanceObserver stand-in (Node has no long tasks), and a clock on which every handling
    // of a port message takes 5 ms, above the 3 ms threshold of a timed handler
    const observers: Array<(list: { getEntries(): readonly PerformanceEntry[] }) => void> = []
    class Observer {
      static readonly supportedEntryTypes = ['longtask', 'long-animation-frame']
      constructor(callback: (list: { getEntries(): readonly PerformanceEntry[] }) => void) { observers.push(callback) }
      observe() {}
      disconnect() {}
    }
    let clock = 0
    const { scene, port, reports, frame } = await welcomed({
      longTasks: { PerformanceObserver: Observer as unknown as ObserverClass, now: () => (clock += 5) },
    })
    expect(observers).toHaveLength(1) // observing from ready on
    port.postMessage({ type: 'pose', pose: { seq: 1, epoch: 0, t_dev_us: 4000, x: 0, feetY: 0, z: 0, yaw: 0 } })
    await settle()
    observers[0]({ getEntries: () => [{ entryType: 'longtask', name: 'self', startTime: 1200, duration: 75 } as PerformanceEntry] })
    // 5.5 s of frames at 60 Hz: the self-test's result after the first 5 s (REN-4)
    for (let i = 0; i <= 330; i++) frame(1000 + i * (1000 / 60))
    scene.stop()
    await settle()

    for (const report of reports) expect(linkErrors({ type: 'render.report', t: 0, data: report })).toEqual([])
    const entries = reports.flatMap((r) => (r.kind === 'long_tasks' ? r.entries : []))
    expect(entries).toEqual([
      { entry: 'handler', name: 'render_port', t_start_us: 5000, duration_us: 5000 },
      { entry: 'longtask', name: 'self', t_start_us: 1_200_000, duration_us: 75_000 },
    ])
    const clocks = reports.filter((r) => r.kind === 'clock')
    expect(clocks).toHaveLength(1)
    expect(clocks[0]).toMatchObject({ phase: 'self_test', pass: true, display_hz: 60 })
    expect(reports.flatMap((r) => (r.kind === 'frames' ? r.frames : []))).toHaveLength(331)
  })
})

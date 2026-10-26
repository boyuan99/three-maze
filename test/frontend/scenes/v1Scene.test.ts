// The v1 experiment scene (plan item MOT-12): its main thread runs no physics. A source scan follows
// every module the scene's main thread loads, from src/scenes/v1/ExperimentScene.vue through its
// value imports (the motion worker is loaded with new Worker(new URL(...)), not imported), and finds
// no Rapier, no world.step or other .step() call, no setLinvel, no serialData slot and no
// position_update, comments aside. The same scan finds them in the v0.3 scene, so it would see them.
// Also: the scene's settings from the route, and the scene started on stand-ins for the renderer and
// the worker, which receives the manifest and the render port and whose poses reach the host once the
// worker is welcomed (the host's presentation takes the welcome's sample period), and whose end of
// the port receives the host's reports: the ready report once, then the frame log, the long tasks
// and the frame-clock check.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import type { ToMotionWorker, ToRenderHost, WorkerInit, WorkerStatus } from '../../../src/motion/port.ts'
import type { MotionDevice, RenderReportData } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { FRAME_FLAGS } from '../../../src/render/index.ts'
import type { ObserverClass } from '../../../src/render/index.ts'
import {
  loadMaze, sceneConfigFromQuery, SHIPPED_MAZES, startExperimentScene,
} from '../../../src/scenes/v1/experimentScene.ts'
import type { MotionWorkerHandle } from '../../../src/scenes/v1/experimentScene.ts'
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
  /** Local modules imported by value (followed) */
  local: string[]
  /** What the scan found: banned names, calls and strings */
  found: string[]
  /** new Worker(new URL('<specifier>', import.meta.url)) */
  workers: string[]
}

const BANNED_NAMES = new Set(['setLinvel', 'serialData', 'position_update', 'RAPIER'])
const BANNED_STRINGS = new Set(['position_update', 'position_confirm', 'serial_data'])

function scanModule(file: string): ModuleScan {
  // A JSON module (the app's package.json, for the pinned versions) is data: nothing to follow
  if (file.endsWith('.json')) return { file, packages: [], local: [], found: [], workers: [] }
  const source = ts.createSourceFile(file, scriptOf(file), ts.ScriptTarget.Latest, true,
    file.endsWith('.js') || file.endsWith('.vue') ? ts.ScriptKind.JS : ts.ScriptKind.TS)
  const scan: ModuleScan = { file, packages: [], local: [], found: [], workers: [] }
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
      if (argument && ts.isStringLiteral(argument)) addImport(argument.text, false)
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
      'src/scenes/v1/ExperimentScene.vue', 'src/scenes/v1/experimentScene.ts', 'src/render/index.ts',
      'src/render/RenderHost.ts', 'src/render/v0Content.ts', 'src/compat/v0/scene.ts',
      'src/compiler/physics/fromV0.ts', 'src/compiler/physics/partition.ts', 'src/motion/agent.ts',
      'src/motion/manifest.ts',
    ]) expect(names).toContain(expected)
  })

  it('loads none of the motion worker\'s modules; the worker is started, not imported', () => {
    for (const worker of ['src/motion/worker.ts', 'src/motion/link.ts', 'src/motion/core.ts',
      'src/motion/mover.ts', 'src/motion/instantiate.ts', 'src/motion/zones.ts',
      'src/motion/rapierCompat.ts']) expect(names).not.toContain(worker)
    const workers = modules.flatMap((m) => m.workers.map((w) => [relative(m.file), w]))
    expect(workers).toEqual([['src/scenes/v1/experimentScene.ts', '../../motion/worker.ts']])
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
  })

  it('has no default display mode (owner decision D17)', () => {
    const { displayMode: _mode, ...noMode } = good
    expect(() => sceneConfigFromQuery(noMode)).toThrow(/displayMode must be latest or smooth \(it has no default: owner decision D17\)/)
    expect(() => sceneConfigFromQuery({ ...good, displayMode: 'auto' })).toThrow(/displayMode must be/)
    expect(() => sceneConfigFromQuery({ ...good, displayDelayUs: '-1' })).toThrow(/displayDelayUs must be/)
    expect(() => sceneConfigFromQuery({ ...good, displayDelayUs: '1.5' })).toThrow(/displayDelayUs must be/)
  })

  it('names everything missing or wrong', () => {
    expect(() => sceneConfigFromQuery({})).toThrow(/link must be.*; session must be.*; maze must be one of Example01.*; displayMode must be/)
    expect(() => sceneConfigFromQuery({ ...good, link: 'ws://example.org:1' })).toThrow(/link must be/)
    expect(() => sceneConfigFromQuery({ ...good, link: 'http://127.0.0.1:1' })).toThrow(/link must be/)
    expect(() => sceneConfigFromQuery({ ...good, session: 'a/b' })).toThrow(/session must be/)
    expect(() => sceneConfigFromQuery({ ...good, maze: '../x' })).toThrow(/maze must be/)
    expect(() => sceneConfigFromQuery({ ...good, world: '1x' })).toThrow(/world must be/)
    expect(() => sceneConfigFromQuery({ ...good, eyeHeight: '-1' })).toThrow(/eyeHeight must be/)
  })
})

describe('the scene on stand-ins for the renderer and the worker', () => {
  const readPublic = async (url: string) => JSON.parse(readFileSync(path.join(REPO_ROOT, 'public', url), 'utf8'))
  beforeAll(() => { vi.stubGlobal('fetch', fetchFromPublic) })
  afterAll(() => { vi.unstubAllGlobals() })

  it('loads every shipped maze with its base path', async () => {
    for (const maze of SHIPPED_MAZES) {
      const config = await loadMaze(maze, readPublic)
      expect(config._basePath).toBe(maze === 'Example01' ? 'mazes/' : `mazes/${maze}/`)
      expect(config.objects?.length).toBeGreaterThan(0)
    }
  })

  const DEVICE: MotionDevice = {
    profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device', time_source: 'device', period_us: 4000,
  }

  function standIns() {
    const posted: Array<{ message: ToMotionWorker, transfer: Transferable[] }> = []
    const state = { terminated: false }
    const worker: MotionWorkerHandle = {
      postMessage: (message, transfer) => posted.push({ message, transfer }),
      onmessage: null,
      onerror: null,
      terminate: () => { state.terminated = true },
    }
    return { posted, state, worker }
  }

  it('gives the worker the manifest, the start, the link and the render port, and the host draws '
    + 'the poses the worker posts once the worker is welcomed', async () => {
    const { FakeWebGLRenderer, instances } = fakeRendererClass()
    const posted: Array<{ message: ToMotionWorker, transfer: Transferable[] }> = []
    let terminated = false
    const worker: MotionWorkerHandle = {
      postMessage: (message, transfer) => posted.push({ message, transfer }),
      onmessage: null,
      onerror: null,
      terminate: () => { terminated = true },
    }
    const statuses: WorkerStatus[] = []
    const frames: Array<(time: number) => void> = []
    const scene = await startExperimentScene({
      canvas: { width: 300, height: 150 } as unknown as HTMLCanvasElement,
      config: { link: 'ws://127.0.0.1:52011', session: 'ses-1', maze: 'Hallway04', world: 'hallway',
        eyeHeight: 3.7, displayMode: 'latest' },
      width: 800, height: 600, pixelRatio: 1,
      scheduler: { request: (callback) => frames.push(callback), cancel: () => {} },
      onStatus: (status) => statuses.push(status),
      createWorker: () => worker,
      fetchJson: readPublic,
      loaders: nodeLoaders,
      WebGLRenderer: FakeWebGLRenderer,
    })
    expect(posted).toHaveLength(1)
    const init = posted[0].message as WorkerInit
    const maze = await loadMaze('Hallway04', readPublic)
    expect(init).toMatchObject({
      type: 'init', url: 'ws://127.0.0.1:52011', session: 'ses-1', world: 'hallway',
      motion: { eyeHeight: 3.7 }, start: { x: 0, feetY: 0, z: 0, yaw: 0 },
      versions: { three: '0.169.0' },
    })
    expect(init.manifest).toEqual(v0Manifest(maze, { rapierVersion: '0.14.0' }).manifest)
    expect(posted[0].transfer).toEqual([init.port])

    // The worker's end of the render port: what it posts before the welcome waits for the host
    const pose = { seq: 7, epoch: 0, t_dev_us: 400_000, x: 0, feetY: 0, z: -12, yaw: 0.1 }
    const toHost = (message: ToRenderHost) => init.port.postMessage(message)
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {})
    toHost({ type: 'pose', pose })
    toHost({ type: 'pose', pose: { ...pose, x: Number.NaN } })
    expect(scene.host).toBeNull()
    expect(instances).toHaveLength(0)

    // Welcomed: the host, with the welcome's sample period and the scene's display mode, warms up
    const running: WorkerStatus = { type: 'status', state: 'running', world: 'hallway', device: DEVICE }
    worker.onmessage?.({ data: running } as MessageEvent)
    expect(statuses).toEqual([running])
    const report = await scene.ready
    expect(report).toMatchObject({ kind: 'ready', host: 'main' })
    const host = scene.host!
    expect(host.ready).toBe(true)
    expect(host.info().presentation).toEqual({ mode: 'latest', sample_period_us: 4000, delay_us: 5000, pending: 0, late: 0 })
    await new Promise((resolve) => setTimeout(resolve, 20))
    // The pose drawn at the next frame, the bad one refused
    const frame = host.renderFrame(16)
    expect(frame).toMatchObject({ outcome: 'scene', seq: 7, epoch: 0, tDevUs: 400_000 })
    expect(host.camera.position.toArray()).toEqual([0, 3.7, -12])
    expect(scene.refused).toBe(1)
    expect(errors).toHaveBeenCalledTimes(1)
    errors.mockRestore()
    expect(frames).toHaveLength(1) // the frame loop asked for its first frame

    scene.stop()
    expect(posted.at(-1)?.message).toEqual({ type: 'stop' })
    expect(instances[0].calls.at(-1)).toEqual(['dispose'])
    await new Promise((resolve) => setTimeout(resolve, 250))
    expect(terminated).toBe(true)
    init.port.close()
  })

  it('shows a fault and stops the worker when the welcome names no sample period', async () => {
    const { FakeWebGLRenderer, instances } = fakeRendererClass()
    const { posted, worker } = standIns()
    const statuses: WorkerStatus[] = []
    const scene = await startExperimentScene({
      canvas: { width: 300, height: 150 } as unknown as HTMLCanvasElement,
      config: { link: 'ws://127.0.0.1:52011', session: 'ses-1', maze: 'Hallway04', eyeHeight: 3.7, displayMode: 'smooth' },
      width: 800, height: 600, pixelRatio: 1,
      scheduler: { request: () => 1, cancel: () => {} },
      onStatus: (status) => statuses.push(status),
      createWorker: () => worker,
      fetchJson: readPublic,
      loaders: nodeLoaders,
      WebGLRenderer: FakeWebGLRenderer,
    })
    worker.onmessage?.({ data: { type: 'status', state: 'running', world: 'hallway' } } as MessageEvent)
    await expect(scene.ready).rejects.toThrow(/no sample period/)
    expect(statuses.at(-1)).toMatchObject({ state: 'fault', reason: expect.stringMatching(/render host could not start/) })
    expect(posted.at(-1)?.message).toEqual({ type: 'stop' })
    expect(scene.host).toBeNull()
    expect(instances).toHaveLength(0)
    scene.stop()
    ;(posted[0].message as WorkerInit).port.close()
  })

  /** The scene started on stand-ins, welcomed and warmed up; the worker's end of the port collects the reports */
  async function welcomed(extra: Partial<Parameters<typeof startExperimentScene>[0]> = {}) {
    const { FakeWebGLRenderer } = fakeRendererClass()
    const { posted, worker } = standIns()
    const frames: Array<(time: number) => void> = []
    const page = Object.assign(new EventTarget(), { hidden: false })
    const scene = await startExperimentScene({
      canvas: Object.assign(new EventTarget(), { width: 300, height: 150 }) as unknown as HTMLCanvasElement,
      config: { link: 'ws://127.0.0.1:52011', session: 'ses-1', maze: 'Hallway04', eyeHeight: 3.7, displayMode: 'smooth' },
      width: 800, height: 600, pixelRatio: 1,
      scheduler: { request: (callback) => frames.push(callback), cancel: () => {} },
      display: { displayFrequency: 60, isPrimary: true, primaryDisplayFrequency: 60 },
      document: page,
      onStatus: () => {},
      createWorker: () => worker,
      fetchJson: readPublic,
      loaders: nodeLoaders,
      WebGLRenderer: FakeWebGLRenderer,
      ...extra,
    })
    const port = (posted[0].message as WorkerInit).port
    const reports: RenderReportData[] = []
    port.onmessage = (event: MessageEvent) => reports.push(event.data.report)
    worker.onmessage?.({ data: { type: 'status', state: 'running', world: 'hallway04', device: DEVICE } } as MessageEvent)
    const ready = await scene.ready
    /** Runs the frame loop's next callback at rAF time t */
    const frame = (t: number) => frames.shift()!(t)
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
    return { scene, port, reports, ready, frame, settle, page }
  }

  it('sends the ready report once, then the frame log from frame 0 in the welcome\'s world, all valid '
    + 'render reports, with the page\'s visibility', async () => {
    const { scene, port, reports, ready, frame, settle, page } = await welcomed()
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
    port.close()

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
    const { scene, port, reports, frame, settle } = await welcomed({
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
    port.close()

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

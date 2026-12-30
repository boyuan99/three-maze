// The v1 experiment scene opened with an experiment file (src/scenes/v1/sceneInput.ts, experimentScene.ts)
// on stand-ins for the renderer and the motion worker: the worker gets the task and every world of the
// compiled file, as its own tests give them to it (test/frontend/motion/experimentHarness.ts), the render
// host the pictures and the renderer settings; the host goes from one world to another as the worker says;
// the ready report says by a hash which version of the file it was; and an error in the file is the scene's
// error, in the compiler's words. The rest of the scene, and the way of a v0 maze, is in
// test/frontend/scenes/v1Scene.test.ts.
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import { expandTrials } from '../../../src/compiler/trials.ts'
import type { ExperimentFile } from '../../../src/experiment/types.ts'
import type { FromRenderHost, ToRenderHost, WorkerExperimentInit, WorkerStatus } from '../../../src/motion/port.ts'
import type { RenderReportData } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { createAssetLoaders } from '../../../src/render/index.ts'
import { sceneConfigFromQuery, startExperimentScene } from '../../../src/scenes/v1/experimentScene.ts'
import type {
  ExperimentSceneConfig, MotionWorkerHandle, StartOptions
} from '../../../src/scenes/v1/experimentScene.ts'
import { isExperimentPath, openExperiment } from '../../../src/scenes/v1/sceneInput.ts'
import { initOf } from '../motion/experimentHarness.ts'
import type { ExperimentInit } from '../motion/experimentHarness.ts'
import { fetchFromPublic, REPO_ROOT, servedManager } from '../v0Reference/harness.ts'
import { fakeRendererClass } from './fakeRenderer.ts'

const PUBLIC = path.join(REPO_ROOT, 'public')
const TRACK = 'experiments/linear-track/linear-track.experiment.json'
/** Two worlds, contextA and contextB, with a sky each and no image in common but one */
const CONTEXTS = 'experiments/context-a-b-a/context-a-b-a.experiment.json'
/** Two worlds, of which each trial draws one */
const DRAWN = 'experiments/context-random/context-random.experiment.json'
const rapierVersion = '0.14.0'

/** Every experiment file that comes with the app, by its path */
const shipped = ['experiments', 'mazes'].flatMap((folder) => {
  const files = readdirSync(path.join(PUBLIC, folder), { recursive: true }) as string[]
  return files.filter(file => file.endsWith('.experiment.json'))
    .map(file => `${folder}/${file.split(path.sep).join('/')}`)
})
const readFile = (file: string) => readFileSync(path.join(PUBLIC, file), 'utf8')
/** What the worker gets of a file, but for its end of the port */
function forWorker(file: string): ExperimentInit {
  const source: ExperimentFile = JSON.parse(readFile(file))
  const init = initOf(source, { url: query.link, session: 'ses-1' }, path.basename(file, '.experiment.json'))
  const { ir, hashes } = compileExperiment(source, { rapierVersion })
  // What the compiler says of it, for the session record
  const compiled = { format_version: source.version, compiler: ir!.compiler, source_sha256: hashes!.source, sha256: hashes!.compiled }
  return { ...init, experiment: { ...init.experiment, compiled, settings: {} } }
}

const files = () => ({
  fetchBytes: async (url: string) => {
    const file = path.join(PUBLIC, decodeURIComponent(url))
    return existsSync(file) ? readFileSync(file) : null
  },
  loaders: createAssetLoaders({ manager: servedManager }), rapierVersion
})

beforeAll(async () => { await RAPIER.init() })
beforeEach(() => {
  vi.stubGlobal('fetch', fetchFromPublic)
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1, height: 1, close() {} }))
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const query = { link: 'ws://127.0.0.1:52011', session: 'ses-1', displayMode: 'latest' as const }
const settings = { ...query, eyeHeight: 3.7 }

/** The scene, with what it gives its worker, and what the worker can do with it */
async function open(config: Partial<ExperimentSceneConfig>, extra: Partial<StartOptions> = {}) {
  const { FakeWebGLRenderer, instances } = fakeRendererClass()
  const posted: unknown[] = []
  const worker: MotionWorkerHandle = {
    postMessage: message => posted.push(message), onmessage: null, onerror: null, terminate: () => {}
  }
  const scene = await startExperimentScene({
    canvas: new EventTarget() as unknown as HTMLCanvasElement,
    config: { ...settings, ...config } as ExperimentSceneConfig,
    width: 800, height: 600, pixelRatio: 1, scheduler: { request: () => 1, cancel: () => {} },
    document: Object.assign(new EventTarget(), { hidden: false }), onStatus: () => {},
    createWorker: () => worker, WebGLRenderer: FakeWebGLRenderer, ...files(), ...extra
  })
  const { port, ...init } = posted[0] as WorkerExperimentInit
  const reports: RenderReportData[] = []
  port.onmessage = ({ data }: MessageEvent<FromRenderHost>) => { if (data.type === 'render_report') reports.push(data.report) }
  const settle = () => new Promise(resolve => setTimeout(resolve, 20))
  return {
    scene, init, reports,
    /** The rig runtime has welcomed the worker in this world; resolves when the scene draws */
    async welcome(world: string) {
      const status: WorkerStatus = {
        type: 'status', state: 'running', world,
        device: {
          profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device', time_source: 'device',
          period_us: 4000
        }
      }
      worker.onmessage!({ data: status } as MessageEvent)
      return { ready: await scene.ready, renderer: instances[0] }
    },
    /** What the worker posts, and the frame after it */
    async frame(...messages: ToRenderHost[]) {
      for (const message of messages) port.postMessage(message)
      await settle()
      return { ...scene.host!.renderFrame() }
    },
    /** The scene closes, and its last reports have come */
    async close() {
      scene.stop()
      await settle()
      port.close()
    }
  }
}

describe('the address', () => {
  it('takes an experiment file instead of a maze', () => {
    expect(sceneConfigFromQuery({ ...query, experiment: TRACK })).toEqual({ ...settings, experiment: TRACK })
    expect(sceneConfigFromQuery({ ...query, experiment: DRAWN, seed: '0' })).toEqual({ ...settings, experiment: DRAWN, seed: 0 })
    expect(sceneConfigFromQuery({ ...query, experiment: TRACK, settings: '{"rewardMs": 50}' }))
      .toEqual({ ...settings, experiment: TRACK, settings: { rewardMs: 50 } })
    const noNumbers = /settings must be JSON such as \{"rewardMs": 50\}, and are those of an experiment/
    const refused: Array<[object, RegExp]> = [
      ...['{"rewardMs": "50"}', '[50]', '50', 'null', '{rewardMs: 50}'].map((text): [object, RegExp] => [{ experiment: TRACK, settings: text }, noNumbers]),
      [{ maze: 'Hallway04', settings: '{"rewardMs": 50}' }, noNumbers],
      [{ experiment: TRACK, maze: 'Hallway04' }, /maze and experiment exclude each other/],
      [{ experiment: 'experiments/x.json' }, /experiment must be the path of an \.experiment\.json file/],
      [{}, /maze must be .*, or experiment the path of an \.experiment\.json file/],
      [{ experiment: TRACK, seed: '-1' }, /seed must be a whole number, and is that of an experiment/],
      [{ maze: 'Hallway04', seed: '7' }, /seed must be a whole number, and is that of an experiment/]
    ]
    for (const [opens, reason] of refused) {
      expect(() => sceneConfigFromQuery({ ...query, ...opens })).toThrow(reason)
    }
  })

  it('takes any name of a folder and a file, and nothing outside of the app', () => {
    const good = [TRACK, `/${TRACK}`, 'x.experiment.json', 'Track #2 50%/线性跑道 v1.2.experiment.json']
    expect(good.filter(file => !isExperimentPath(file))).toEqual([])
    const bad = [
      '', '.experiment.json', '../x.experiment.json', 'a/../x.experiment.json', 'a//x.experiment.json',
      '//host/x.experiment.json', 'http://host/x.experiment.json', 'a\\x.experiment.json', '.git/x.experiment.json',
      'a/x.experiment.json/', 'a/x.json'
    ]
    expect(bad.filter(isExperimentPath)).toEqual([])
  })
})

describe('the scene of an experiment file', () => {
  it.each([TRACK, CONTEXTS])('gives the worker its task and every world, once: %s', async (file) => {
    const { init, close } = await open({ experiment: file })
    expect(init).toEqual(forWorker(file))
    expect(init.experiment.task).not.toBeNull()
    await close()
  })

  it('gives the host all of its worlds, and has them on the GPU before it says that it is ready', async () => {
    const { scene, reports, welcome, frame, close } = await open({ experiment: CONTEXTS })
    const { ready, renderer } = await welcome('contextA')
    const { ir } = compileExperiment(JSON.parse(readFile(CONTEXTS)), { rapierVersion })
    // The file's own renderer settings, not the host's defaults
    const { anisotropy, shadows, antialias } = ir!.renderer
    expect(anisotropy).toBe(8)
    expect(ready.settings).toMatchObject({ anisotropy, shadows, requestedAntialias: antialias })
    const images = Object.values(ir!.worlds).flatMap(({ textures, environment }) =>
      [...Object.values(textures).map(({ image }) => image), environment.skybox!.image])
    // The one that both worlds have is read once and is on the GPU once. The file itself is one more asset
    const once = new Set(images).size
    expect([images.length - once, ready.assets!.length - 1, ready.textures]).toEqual([1, once, once])
    expect(scene.host!.info()).toMatchObject({ worlds: ['contextA', 'contextB'], world: 'contextA' })

    // The task takes the agent to the other world at sample 1, and back at sample 2
    const pose = (seq: number, epoch: number): ToRenderHost =>
      ({ type: 'pose', pose: { seq, epoch, t_dev_us: seq * 4000, x: 0, feetY: 0, z: 84 - seq, yaw: 0 } })
    const cut = (seq: number, epoch: number, world: string): ToRenderHost =>
      ({ type: 'render_state', change: { seq, epoch, t_dev_us: seq * 4000, world, transition: { type: 'cut' } } })
    const drawn = () => (renderer.callsOf('render').at(-1)![1] as { name: string }).name
    expect(await frame(pose(1, 0), cut(1, 1, 'contextB'))).toMatchObject({ outcome: 'scene', seq: 1, world: 'contextA' })
    expect(drawn()).toBe('contextA')
    expect(await frame(pose(2, 1), cut(2, 2, 'contextA'))).toMatchObject({ outcome: 'scene', seq: 2, world: 'contextB' })
    expect(drawn()).toBe('contextB')
    expect(await frame(pose(3, 2))).toMatchObject({ outcome: 'scene', seq: 3, world: 'contextA' })
    expect([scene.refused, scene.host!.info().postReadyRises]).toEqual([0, 0])
    await close()
    const batches = reports.flatMap(report => (report.kind === 'frames' ? [report] : []))
    expect(batches.map(({ world, frames }) => [world, frames.map(({ seq }) => seq)]))
      .toEqual([['contextA', [1]], ['contextB', [2]], ['contextA', [3]]])
  })

  it.each(shipped)('opens %s', async (file) => {
    const { experiment, contents, warnings } = await openExperiment(file, files())
    expect(experiment).toEqual(forWorker(file).experiment)
    expect(Object.keys(contents)).toEqual(Object.keys(experiment.worlds))
    for (const [id, { source, scene, assets }] of Object.entries(contents)) {
      expect([source, scene.name]).toEqual(['experiment', id])
      expect(scene.children.length).toBeGreaterThan(0)
      expect(assets.filter(asset => !asset.loaded)).toEqual([])
    }
    expect(warnings).toEqual([])
  })

  it('says in its ready report which version of the file that was, by the hash that any tool gives for it', async () => {
    const written = readFileSync(path.join(PUBLIC, CONTEXTS)), hashOf = (bytes: Buffer) =>
      createHash('sha256').update(bytes).digest('hex')
    // An editor may put a mark in front or end the lines in another way: the text is the same, the file is not
    const saved = [
      written, Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), written]),
      Buffer.from(String(written).replaceAll('\n', '\r\n')), Buffer.from(String(written).replaceAll('shade.png', 'experiment.png'))
    ]
    expect(new Set(saved.map(hashOf)).size).toBe(4)
    vi.stubGlobal('fetch', (url: string) => fetchFromPublic(url.replace('experiment.png', 'shade.png')))
    for (const bytes of saved) {
      const { init, reports, welcome, close } = await open({ experiment: CONTEXTS }, { fetchBytes: async () => bytes })
      expect(init.experiment.id).toBe('context-a-b-a')
      const { ready } = await welcome('contextA')
      await close()
      expect(reports.filter(({ kind }) => kind === 'ready')).toEqual([ready])
      expect(ready.assets![0]).toEqual({ id: 'experiment', sha256: hashOf(bytes) })
      // An image may be called so too
      expect(new Set(ready.assets!.map(({ id }) => id)).size).toBe(ready.assets!.length)
      expect(linkErrors({ type: 'render.report', t: 0, data: ready })).toEqual([])
    }
  })

  it('draws the planned trials from the seed in the file', async () => {
    const text = readFile(DRAWN), written = Number(/"seed": (\d+)/.exec(text)![1])
    const trials = async (seed: number) => {
      const fetchBytes = async () => Buffer.from(text.replace(`"seed": ${written}`, `"seed": ${seed}`))
      return (await openExperiment(DRAWN, { ...files(), fetchBytes })).experiment.task!.trials!
    }
    const shuffled = await trials(written)
    expect([shuffled.seed, shuffled.trials.length]).toEqual([written, 100])
    expect(await trials(written)).toEqual(shuffled)
    expect((await trials(written + 1)).trials).not.toEqual(shuffled.trials)
  })

  it('draws them from the seed of the session, if it has one of its own, and the worker gets these', async () => {
    const { trials } = JSON.parse(readFile(DRAWN)).task
    const { init, close } = await open({ experiment: DRAWN, seed: trials.seed + 1 })
    await close()
    expect(init.experiment.task!.trials).toEqual(expandTrials(trials, trials.seed + 1))
  })

  it('starts with the settings that the operator has chosen, and the worker is told which these are', async () => {
    const { init, close } = await open({ experiment: TRACK, settings: { rewardMs: 55 } })
    await close()
    const { task, settings: chosen, compiled } = init.experiment, asWritten = forWorker(TRACK).experiment
    expect([task!.variables.rewardMs!.initial, chosen]).toEqual([55, { rewardMs: 55 }])
    // The same file, compiled to something else; all but this one value is as in the file
    expect(compiled!.source_sha256).toBe(asWritten.compiled!.source_sha256)
    expect(compiled!.sha256).not.toBe(asWritten.compiled!.sha256)
    task!.variables.rewardMs!.initial = asWritten.task!.variables.rewardMs!.initial
    expect(task).toEqual(asWritten.task)
    await expect(open({ experiment: TRACK, settings: { rewardMs: 5 } })).rejects
      .toThrow(`${TRACK} cannot run:\nTM304 /task/variables/rewardMs: The setting "Reward" can only be 20 to 300 ms, not 5.`)
  })

  it('checks the world that the session is to begin in against the file', async () => {
    await expect(open({ experiment: CONTEXTS, world: 'contextB' })).rejects
      .toThrow(`${CONTEXTS} begins in the world contextA, not in contextB`)
    const { init, close } = await open({ experiment: CONTEXTS, world: 'contextA' })
    expect(init.experiment.initialWorld).toBe('contextA')
    await close()
  })

  it('takes a file that is given with its bytes, and its images from the address of its folder', async () => {
    const asked: string[] = [], base = 'maze://m0123456789abcdef/', fetchBytes = vi.fn()
    vi.stubGlobal('fetch', (url: string) => {
      asked.push(url)
      return fetchFromPublic(url.replace(base, 'http://v0-reference.test/experiments/context-a-b-a/'))
    })
    const given = { bytes: readFileSync(path.join(PUBLIC, CONTEXTS)), base }
    const { experiment, file } = await openExperiment('context-a-b-a.experiment.json', { ...files(), fetchBytes }, { given })
    expect(experiment).toEqual(forWorker(CONTEXTS).experiment)
    expect([file.sha256, fetchBytes.mock.calls]).toEqual([createHash('sha256').update(given.bytes).digest('hex'), []])
    expect([asked.length > 3, asked.filter(url => !url.startsWith(`${base}assets/`))]).toEqual([true, []])
  })

  it('asks for a file by its name, whatever is in it, and says when it is not there', async () => {
    const fetchBytes = vi.fn(async () => null), name = 'Track #2 50%/a b.experiment.json'
    await expect(openExperiment(name, { ...files(), fetchBytes })).rejects
      .toThrow(`there is no experiment file ${name} in the app`)
    expect(fetchBytes.mock.calls).toEqual([['/Track%20%232%2050%25/a%20b.experiment.json']])
  })
})

describe('a file that cannot run', () => {
  /** What the scene says about a text of this file */
  async function refused(change: (text: string) => string, file = TRACK) {
    const createWorker = vi.fn(), fetchBytes = async () => Buffer.from(change(readFile(file)))
    const error = await open({ experiment: file }, { fetchBytes, createWorker }).catch((reason: unknown) => reason)
    expect(createWorker).not.toHaveBeenCalled()
    expect(error).toBeInstanceOf(Error)
    return (error as Error).message.split('\n')
  }

  it('is refused in the words of the compiler, each error with its code and place', async () => {
    const misspelt = (text: string) => text.replace('"spawns"', '"spawn"')
    const [head, ...lines] = await refused(misspelt)
    expect(head).toBe(`${TRACK} cannot run:`)
    const errors = compileExperiment(JSON.parse(misspelt(readFile(TRACK))), { rapierVersion }).diagnostics
      .filter(({ severity }) => severity === 'error')
    expect(lines).toEqual(errors.map(({ code, pointer, message }) => `${code} ${pointer}: ${message}`))
    expect(lines[0]).toMatch(/^TM\d{3} \/worlds\/track\/spawn: .*"spawn"/)
  })

  it('is refused also for what JSON.parse lets through or says in its own words', async () => {
    const twice = await refused(text => text.replace('"worlds"', '"units": { "length": "cm" },\n  "worlds"'))
    expect(twice).toEqual([`${TRACK} cannot run:`, expect.stringMatching(/^TM102 \/units: /)])
    const cutOff = await refused(text => text.slice(0, text.lastIndexOf('}')))
    expect(cutOff).toEqual([`${TRACK} cannot run:`, expect.stringMatching(/^TM101: /)])
  })

  it('is refused without a page of errors', async () => {
    let n = 0
    const lines = await refused(text => text.replace(/"material": "\w+"/g, () => `"material": "none${++n}"`))
    expect(lines).toHaveLength(10)
    expect(lines.at(-1)).toMatch(/^and \d+ more$/)
  })

  it('names an image that is not there once, in however many worlds it is, and not a page of them', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const gone = await refused(text => text.replaceAll('assets/shade.png', 'assets/Schatten 50%.png'), CONTEXTS)
    expect(gone).toEqual([
      'An image could not be loaded:', expect.stringMatching(/^\/experiments\/context-a-b-a\/assets\/Schatten 50%\.png: HTTP 404/)
    ])
    const all = await refused(text => text.replaceAll('"assets/', '"'), CONTEXTS)
    expect(all).toHaveLength(10)
    expect([all[0], all[9]]).toEqual(['13 images could not be loaded:', 'and 5 more'])
  })
})

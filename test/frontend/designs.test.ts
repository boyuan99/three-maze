// The experiments of v1 in the list (electron/designs.cjs): those that ship and those that a person has added, each as
// its file is now, with what the scene's own parser and compiler say of it, in words.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadChecks, startMain } from './mainProcess.ts'

interface Design {
  file: string, path: string, isShipped: boolean, name: string, about: string, worlds: string[], initialWorld: string | null, hash: string, look: string, content: string | null, basePath: string, problem: string
}
type Opened = Design & { id: string, hasOwnSeed: boolean, bytes: Buffer | null, settings: object }
const { createDesigns } = createRequire(import.meta.url)('../../electron/designs.cjs') as {
  createDesigns(options: object): { open(file: string, settings?: object): Promise<Opened>, read(): Promise<Design[]> }
}
const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')

let root: string
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-designs-')) })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fs.rmSync(root, { recursive: true, force: true })
})

const at = (file: string) => path.join(root, ...file.split('/'))
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(at(file)), { recursive: true })
  fs.writeFileSync(at(file), text)
  return at(file)
}
const room = { fall: 'none', objects: [{ type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0] }], spawns: { start: { position: [0, 0, 0] } } }
/** An experiment with these worlds, in the order in which they are given */
const experiment = (title: string, worlds: string[] = ['room'], more: object = {}) => JSON.stringify({
  format: 'three-maze-experiment', version: worlds.length > 1 ? '1.1' : '1.0', meta: { title, description: `${title} in\n e.g. a room. More of it.` },
  units: { length: 'cm' }, worlds: Object.fromEntries(worlds.map(id => [id, room])), initialWorld: worlds.at(-1), ...more
})
const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')

/** The list of a checkout, and the two calls of its pages; `asks`: whose page they come from */
function list({ checkout = root, load = loadChecks }: { checkout?: string, load?: () => Promise<object> } = {}) {
  let kept: unknown[] = [], isFull = false
  const handlers = new Map<string, (event: string, file: unknown) => Promise<{ isDone: boolean, why: string } | null>>()
  const store = {
    read: async () => structuredClone(kept),
    change: async (edit: (all: unknown[]) => unknown[]) => { if (!isFull) kept = edit(structuredClone(kept)); return !isFull }
  }
  const dialogs: Array<{ defaultPath?: string }> = [], chosen: string[][] = []
  const designs = createDesigns({
    ipcMain: { handle: (channel: string, handler: never) => { handlers.set(channel, handler) } }, store, checkout, load, controlWindow: () => null,
    dialog: { showOpenDialog: async (_: null, options: object) => { dialogs.push(options); const filePaths = chosen.shift() ?? []; return { canceled: !filePaths.length, filePaths } } },
    baseFor: (folder: string) => `maze://${path.relative(checkout, folder).replaceAll('\\', '/')}/`,
    isControlPage: (event: string) => event === 'control', isDesigner: (event: string) => event === 'designer'
  })
  return {
    ...designs,
    add: (file: unknown, asks = 'control') => handlers.get('add-design')!(asks, file),
    remove: (file: unknown, asks = 'control') => handlers.get('remove-design')!(asks, file),
    choose: (asks = 'control') => handlers.get('choose-designs')!(asks, undefined) as Promise<unknown>, dialogs, chosen,
    names: async () => (await designs.read()).map(({ name }) => name),
    kept: () => kept, keep: (all: unknown[]) => { kept = all }, fill: () => { isFull = true }
  }
}

describe('the list', () => {
  it('has the files of public/experiments and the added ones, each with what it says of itself', async () => {
    const text = experiment('Two rooms', ['red', 'blue'])
    write('public/experiments/two-rooms/two-rooms.experiment.json', text)
    // What lies beside an experiment is none
    for (const other of ['two-rooms/two-rooms.designer.json', 'two-rooms/plan.svg', 'index.json']) write(`public/experiments/${other}`, '{}')
    const own = write('elsewhere/实验 1.experiment.json', experiment('', ['room']))
    const { add, read } = list()
    expect(await add(own)).toEqual({ isDone: true, why: '' })
    expect(await read()).toEqual([
      {
        file: 'two-rooms.experiment.json', path: at('public/experiments/two-rooms/two-rooms.experiment.json'), isShipped: true, name: 'Two rooms',
        about: 'Two rooms in e.g. a room', worlds: ['red', 'blue'], initialWorld: 'blue', hash: sha256(text), look: expect.any(String), content: text, basePath: 'maze://public/experiments/two-rooms/', problem: ''
      },
      expect.objectContaining({ file: '实验 1.experiment.json', path: own, isShipped: false, name: '实验 1', worlds: ['room'], problem: '' })
    ])
  })

  it('reads every file anew, and has no copy of any', async () => {
    const own = write('a/a.experiment.json', experiment('First'))
    const { add, read, kept } = list()
    await add(own)
    expect(kept()).toEqual([own])
    fs.writeFileSync(own, experiment('Second', ['red', 'blue']))
    expect((await read()).map(({ name, worlds, content }) => [name, worlds, JSON.parse(content!).meta.title])).toEqual([['Second', ['red', 'blue'], 'Second']])
    fs.rmSync(own)
    const [gone] = await read()
    expect(gone).toMatchObject({ name: 'a', worlds: [], hash: '', content: null, problem: `Its file is not there: ${own}` })
  })

  it('does not wait for a drive that does not answer: the list has the experiments of v0.3, too', async () => {
    const far = '\\\\server\\lab\\a.experiment.json', near = write('b/b.experiment.json', experiment('B')), { read, keep } = list()
    keep([far, near])
    const { readFile } = fs.promises
    vi.spyOn(fs.promises, 'readFile').mockImplementation(((file: string, ...how: []) => file === far ? new Promise(() => {}) : readFile(file, ...how)) as typeof readFile)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const answer = read()
    await vi.advanceTimersByTimeAsync(3000)
    vi.useRealTimers()
    expect((await answer).map(({ name, problem }) => [name, problem])).toEqual([['a', `Its file cannot be read, its drive does not answer: ${far}`], ['B', '']])
  })

  it('checks a file once, as long as it says the same', async () => {
    const load = vi.fn(loadChecks), { add, read } = list({ load })
    await add(write('a/a.experiment.json', experiment('A')))
    await read()
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('has every experiment that ships, and each can run', async () => {
    const designs = await list({ checkout: REPO_ROOT }).read()
    expect(designs.length).toBeGreaterThan(20)
    expect(designs.filter(({ problem, isShipped }) => problem || !isShipped)).toEqual([])
    expect(designs.find(({ file }) => file === 'three-rooms.experiment.json')).toMatchObject({
      name: 'Three rooms', about: expect.stringMatching(/^The mouse walks .*[^.]$/), worlds: ['greyRoom', 'blueRoom', 'redRoom']
    })
  })

  it('is empty in a packaged app, which has neither them nor the checks', async () => {
    const { add, read, names } = list({ load: async () => { throw new Error('Cannot find module') } })
    expect(await read()).toEqual([])
    expect(await add(write('a/a.experiment.json', experiment('A')))).toEqual({ isDone: false, why: 'It could not be checked: Cannot find module' })
    expect(await names()).toEqual([])
  })
})

describe('what is wrong with a file', () => {
  const problemOf = async (text: string) => {
    const { open } = list()
    return (await open(write('a/a.experiment.json', text))).problem
  }

  it.each([
    ['{ "format": "three-maze-experiment", }', /^Line 1, column 36: there is a comma too many/],
    [JSON.stringify({ name: 'Hallway', objects: [] }), /^This is a maze of v0\.3, not an experiment file/],
    [experiment('A', ['room'], { initialWorld: 'rom' }), /rom/],
    [experiment('A', ['room'], { initialWorld: 'rom', wrlds: 1, unitz: 2 }), /There (is one more mistake|are \d more mistakes)\.$/]
  ])('is said in the words of the scene, for %j', async (text, words) => {
    expect(await problemOf(text)).toMatch(words)
  })

  it('an image that is missing keeps it from running, until it is there', async () => {
    const pictured = { ...room, textures: { wall: { image: 'assets/wall.png' } }, materials: { wall: { texture: 'wall' } }, objects: [{ ...room.objects[0], material: 'wall' }] }
    const file = write('a/a.experiment.json', experiment('A', ['room'], { worlds: { room: pictured } })), { open } = list()
    expect((await open(file)).problem).toBe('Its image assets/wall.png is missing in the folder of the file.')
    write('a/assets/wall.png', '')
    const { problem, look, hash } = await open(file)
    expect(problem).toBe('')
    // Another picture under the same name: who keeps a picture of the experiment has to draw it anew
    write('a/assets/wall.png', 'another')
    expect(await open(file)).toMatchObject({ problem: '', hash, look: expect.not.stringMatching(look) })
    expect((await open(file)).look).toBe((await open(file)).look)
    const outside = { ...pictured, environment: { background: '#b4b0a6', skybox: { image: 'assets/noon.exr' } } }
    write('a/a.experiment.json', experiment('A', ['room'], { worlds: { room: outside } }))
    expect((await open(file)).problem).toBe('Its image assets/noon.exr is missing in the folder of the file.')
  })
})

it('a start gets the bytes that were checked, the world in which it begins, and its name for the rig runtime', async () => {
  const text = experiment('Two rooms', ['red', 'blue'])
  expect(await list().open(write('a/two.v2.experiment.json', text))).toMatchObject({
    id: 'two.v2', bytes: Buffer.from(text), initialWorld: 'blue', hash: sha256(text), basePath: 'maze://a/', problem: ''
  })
})

it('a start learns whether every session is to draw a seed of its own: if the file wants it, and draws anything', async () => {
  const { open } = list(), states = { run: { entry: [{ trial: 'start' }], on: {} } }
  const hasOwnSeed = async (trials: object, more: object = {}) => {
    const task = { trials: { blocks: [{ id: 'all', trials: 9 }], ...trials }, stateMachine: { initial: 'run', states } }
    return (await open(write('a/a.experiment.json', experiment('A', ['room'], { version: '1.1', task, ...more })))).hasOwnSeed
  }
  const factors = { side: { balancedShuffle: ['left', 'right'] } }
  expect(await hasOwnSeed({ seed: 1, seedPerSession: true, factors })).toBe(true)
  expect(await hasOwnSeed({ seed: 1, factors })).toBe(false)
  expect(await hasOwnSeed({ seedPerSession: true })).toBe(false)
  expect(await hasOwnSeed({ seedPerSession: true, factors: 7 })).toBe(false)
  expect((await open(write('b/b.experiment.json', experiment('B')))).hasOwnSeed).toBe(false)
})

it('a start is checked with the settings that the operator has chosen for it', async () => {
  const task = {
    variables: { rewardMs: { initial: 70, setting: { label: 'Reward', unit: 'ms', min: 40, max: 300 } } },
    stateMachine: { initial: 'run', states: { run: { entry: [{ reward: { durationMs: { var: 'rewardMs' } } }] } } }
  }
  const file = write('a/a.experiment.json', experiment('A', ['room'], { version: '1.1', task })), { open } = list()
  expect(await open(file, { rewardMs: 50 })).toMatchObject({ settings: { rewardMs: 50 }, problem: '' })
  expect((await open(file, { rewardMs: 500 })).problem).toBe('The setting "Reward" can only be 40 to 300 ms, not 500.')
  // What was said of one start is not said of the next
  expect(await open(file)).toMatchObject({ settings: {}, problem: '' })
  expect((await open(file, { rewardMs: 60 })).problem).toBe('')
})

describe('adding and removing', () => {
  it('takes a file once, and off again, and leaves the file alone', async () => {
    const { add, remove, kept } = list(), own = write('a/a.experiment.json', experiment('A'))
    await add(own)
    await add(process.platform === 'win32' ? own.toUpperCase().replaceAll('\\', '/') : own)
    expect(kept()).toHaveLength(1)
    expect(await remove(own)).toEqual({ isDone: true, why: '' })
    expect([kept(), fs.existsSync(own)]).toEqual([[], true])
  })

  it('does not add what ships a second time', async () => {
    const { add, names } = list()
    expect(await add(write('public/experiments/a/a.experiment.json', experiment('A')))).toEqual({ isDone: true, why: '' })
    expect(await names()).toEqual(['A'])
  })

  it.each([
    [() => 'a.experiment.json', 'An experiment is a file whose name ends in .experiment.json.'],
    [() => write('a/a.json', experiment('A')), 'An experiment is a file whose name ends in .experiment.json.'],
    [() => 7, 'An experiment is a file whose name ends in .experiment.json.'],
    [() => at('gone.experiment.json'), expect.stringMatching(/^Its file is not there: .*gone\.experiment\.json$/)],
    [() => write('a/a.experiment.json', '{}'), expect.stringMatching(/^This is not an experiment file/)]
  ])('refuses what is no experiment', async (file, why) => {
    const { add, kept } = list()
    expect(await add(file())).toEqual({ isDone: false, why })
    expect(kept()).toEqual([])
  })

  it('takes one with a mistake: it is on the list, and says so there', async () => {
    const { add, read } = list()
    expect(await add(write('a/a.experiment.json', experiment('A', ['room'], { initialWorld: 'rom' })))).toEqual({ isDone: true, why: '' })
    expect(await read()).toMatchObject([{ name: 'A', worlds: ['room'], problem: expect.stringContaining('rom') }])
  })

  it('a person can choose several files at once, and finds the dialog where the last one was', async () => {
    const { choose, chosen, dialogs, add } = list(), own = write('a/a.experiment.json', experiment('A'))
    chosen.push(['one', 'two'])
    expect([await choose(), await choose(), await choose('stimulus')]).toEqual([['one', 'two'], [], null])
    await add(own)
    await choose()
    expect(dialogs.map(({ defaultPath }) => defaultPath)).toEqual([undefined, undefined, path.dirname(own)])
  })

  it('is for the control window; the scene designer can add the file that it has saved', async () => {
    const { add, remove, kept } = list(), own = write('a/a.experiment.json', experiment('A'))
    expect([await add(own, 'stimulus'), kept()]).toEqual([null, []])
    expect([await add(own, 'designer'), kept()]).toEqual([{ isDone: true, why: '' }, [own]])
    expect([await remove(own, 'designer'), await remove(own, 'stimulus'), kept()]).toEqual([null, null, [own]])
  })

  it('says so if the disk does not take the change', async () => {
    const { add, fill } = list(), own = write('a/a.experiment.json', experiment('A'))
    fill()
    expect(await add(own)).toEqual({ isDone: false, why: 'The list could not be changed: the disk did not take it.' })
  })

  it('a damaged list loses only what is no path', async () => {
    const { keep, names, add, kept } = list(), own = write('a/a.experiment.json', experiment('A')), other = write('b/b.experiment.json', experiment('B'))
    keep([null, own, 7])
    expect(await names()).toEqual(['A'])
    await add(other)
    expect(kept()).toEqual([own, other])
  })
})

it('those of v0.3 are on the list also if nobody can tell which there are of v1', async () => {
  fs.mkdirSync(path.join(root, 'user data', 'designs.json'), { recursive: true }) // no file, and not to be read
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const main = await startMain(path.join(root, 'user data')), { experiments, mazes, designs } = await main.page().getLibrary!()
  expect([experiments.length > 0, mazes.length > 0, designs]).toEqual([true, true, []])
  await main.settled()
})

it('the pages of the program have them beside the experiments and mazes of v0.3', async () => {
  const main = await startMain(path.join(root, 'user data')), page = main.page(), own = write('a/a.experiment.json', experiment('Mine'))
  expect(await page.addDesign!(own)).toEqual({ isDone: true, why: '' })
  main.answers.push(own)
  expect(await page.chooseDesigns!()).toEqual([own])
  const saved: string[] = []
  const end = page.onDesignSaved!((file: string) => { saved.push(file) })
  main.saveInDesigner(own)
  end()
  main.saveInDesigner('another')
  expect(saved).toEqual([own])
  const { experiments, mazes, designs } = await page.getLibrary!()
  expect([experiments.length > 0, mazes.length > 0, designs.length > 20, designs.at(-1).name]).toEqual([true, true, true, 'Mine'])
  expect(await page.removeDesign!(own)).toEqual({ isDone: true, why: '' })
  expect((await page.getLibrary!()).designs.at(-1).isShipped).toBe(true)
  await main.settled()
})

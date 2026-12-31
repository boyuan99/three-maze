// The rig file that a person chooses (electron/rig.cjs): kept from one start to the next, judged by the rig runtime's own
// checker, which runs here in the Python of this checkout, and told to the page of the control window in words.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startMain } from './mainProcess.ts'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const SIM = path.join(REPO_ROOT, 'rigs', 'sim.json')

let dir: string
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-rig-')) })
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

/** A rig file with these changes to the simulated one */
function write(name: string, changes: object = {}) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(SIM, 'utf8')), ...changes }))
  return file
}

/** The program, the page of its control window, and what that is told of the rig */
async function start() {
  const main = await startMain(path.join(dir, 'user data')), page = main.page()
  const told: unknown[] = []
  page.onRigChanged!((rig: unknown) => { told.push(rig) })
  return { ...main, page, pageOf: main.page, told }
}
type Program = Awaited<ReturnType<typeof start>>
const choose = ({ answers, page }: Pick<Program, 'answers' | 'page'>, file: string | null) => {
  answers.push(file)
  return page.chooseRig!()
}

it('is none until somebody has chosen it, and then the same at the next start', async () => {
  const first = await start()
  expect([await first.page.getRig!(), await choose(first, null)]).toEqual([null, null])
  const rig = {
    path: SIM, name: 'sim', isSimulated: true, dataRoot: path.join(REPO_ROOT, 'data'), problems: [],
    devices: [{ name: 'ball', role: 'motion', what: 'simulated' }, { name: 'valve', role: 'reward', what: 'simulated' }],
    water: { limits: { maxPulseMs: 300, minIntervalMs: 250, maxTotalMsPerSession: 60000 }, flushMs: null, points: null, date: null }, roomNeeded: expect.any(Number)
  }
  expect(await choose(first, SIM)).toMatchObject(rig)
  expect(first.told).toEqual([expect.objectContaining(rig)])
  expect(await choose(first, null)).toMatchObject(rig) // a choice that is cancelled changes nothing
  await first.settled()
  const second = await start()
  expect(await second.page.getRig!()).toMatchObject(rig)
  expect(second.told).toEqual([]) // it is no news
})

it('those that were chosen before can be chosen again without a dialog, and the simulated one always', async () => {
  const program = await start(), { page, answers } = program, a = write('a.json', { name: 'a' }), b = write('b.json', { name: 'b' })
  expect(await page.getRigFiles!()).toEqual([SIM])
  await choose(program, a)
  await choose(program, b)
  expect(await page.getRigFiles!()).toEqual([b, a, SIM])
  expect(await page.chooseRig!(a)).toMatchObject({ path: a, name: 'a' })
  expect([await page.getRigFiles!(), answers]).toEqual([[a, b, SIM], []])
  // A page cannot make the program read any other file, and one that has gone is not offered
  expect(await page.chooseRig!(write('c.json', { name: 'c' }))).toMatchObject({ path: a })
  fs.rmSync(b)
  expect(await page.getRigFiles!()).toEqual([a, SIM])
  await program.settled()
  const next = await start()
  expect(await next.page.getRigFiles!()).toEqual([a, SIM])
  expect(await next.page.chooseRig!(SIM)).toMatchObject({ path: SIM })
  expect(await next.page.getRigFiles!()).toEqual([SIM, a])
  await next.settled()
})

describe('the folder of the data', () => {
  it('is looked at anew each time, and leaves nothing behind there', async () => {
    const program = await start(), { page, told } = program, data = path.join(dir, 'data')
    expect((await choose(program, write('mine.json', { dataRoot: 'data' }))).folder).toEqual({ isThere: false, canWrite: null, freeBytes: expect.any(Number) })
    fs.mkdirSync(data)
    const { mtimeMs } = fs.statSync(data), before = told.length
    expect((await page.getRig!()).folder).toEqual({ isThere: true, canWrite: true, freeBytes: expect.any(Number) })
    expect([fs.readdirSync(data), told.length]).toEqual([[], before + 1])
    expect(Math.abs(fs.statSync(data).mtimeMs - mtimeMs)).toBeLessThan(0.1)
    await page.getRig!()
    expect(told.length).toBe(before + 1) // that a disk has some bytes more or less is no news
  })

  it('cannot take the data on a disk that is not there, that is full, or where Windows lets nobody write', async () => {
    const program = await start(), folderOf = async () => (await program.page.getRig!()).folder
    await choose(program, write('mine.json', { dataRoot: path.join(dir, 'data') }))
    fs.writeFileSync(path.join(dir, 'data'), 'a file of this name')
    expect(await folderOf()).toMatchObject({ isThere: false, canWrite: false })
    const statfs = vi.spyOn(fs.promises, 'statfs').mockRejectedValue(new Error('ENOENT'))
    fs.rmSync(path.join(dir, 'data'))
    expect(await folderOf()).toEqual({ isThere: false, canWrite: false, freeBytes: null })
    fs.mkdirSync(path.join(dir, 'data'))
    statfs.mockResolvedValue({ bavail: 0, bsize: 4096 } as never)
    expect(await folderOf()).toEqual({ isThere: true, canWrite: false, freeBytes: 0 })
    statfs.mockResolvedValue({ bavail: 10, bsize: 4096 } as never)
    vi.spyOn(fs.promises, 'open').mockRejectedValue(new Error('EPERM'))
    expect(await folderOf()).toEqual({ isThere: true, canWrite: false, freeBytes: 40960 })
  })

  it('says how much room there is although nobody knows in time whether it can be written, and tells that later', async () => {
    const program = await start()
    fs.mkdirSync(path.join(dir, 'data'))
    await choose(program, write('mine.json', { dataRoot: 'data' }))
    const { open } = fs.promises, before = program.told.length
    let answers = () => {}
    vi.spyOn(fs.promises, 'open').mockImplementation(async (...given) => { await new Promise<void>(resolve => { answers = resolve }); return open(...given) })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const asked = program.page.getRig!()
    while (!vi.getTimerCount()) await new Promise(resolve => setImmediate(resolve))
    vi.mocked(fs.promises.open).mock.calls.length || await vi.waitFor(() => { expect(fs.promises.open).toHaveBeenCalled() })
    await vi.advanceTimersByTimeAsync(3000)
    expect((await asked).folder).toEqual({ isThere: true, canWrite: null, freeBytes: expect.any(Number) })
    vi.useRealTimers()
    vi.mocked(fs.promises.open).mockRestore()
    answers()
    await vi.waitFor(() => { expect(program.told.length).toBe(before + 2) })
    expect(program.told.at(-1)).toMatchObject({ folder: { isThere: true, canWrite: true, freeBytes: expect.any(Number) } })
  })

  it('on a drive that does not answer is not waited for, nor asked about a second time meanwhile', async () => {
    const program = await start()
    await choose(program, write('mine.json', { dataRoot: 'data' }))
    let answers = () => {}
    const stat = vi.spyOn(fs.promises, 'statfs').mockReturnValue(new Promise(resolve => { answers = () => resolve({ bavail: 1, bsize: 1 } as never) }))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    for (const _ of [1, 2]) {
      const asked = program.page.getRig!()
      while (!vi.getTimerCount()) await new Promise(resolve => setImmediate(resolve))
      await vi.advanceTimersByTimeAsync(3000)
      expect((await asked).folder).toEqual({ isThere: null, canWrite: null, freeBytes: null })
    }
    expect(stat).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
    answers()
  })
})

it.each([
  ['has no path in it', (note: string) => fs.writeFileSync(note, '{ "path": 7 }')], ['cannot be read', (note: string) => fs.mkdirSync(note)]
])('can be chosen when the note of the last choice %s', async (_, spoil) => {
  fs.mkdirSync(path.join(dir, 'user data'))
  spoil(path.join(dir, 'user data', 'rigFile.json'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const program = await start()
  expect(await choose(program, SIM)).toMatchObject({ path: SIM, name: 'sim', problems: [] })
  await program.settled()
})

describe('a file that cannot be used', () => {
  it('is kept all the same, and says what is wrong and where, until it is mended', async () => {
    const program = await start(), { page, told } = program
    const file = write('mine.json', { name: 'my rig', dataRoot: '' })
    const broken = { path: file, name: 'mine.json', problems: [expect.stringMatching(/^\/dataRoot: /), expect.stringMatching(/^\/name: 'my rig' does not match/)] }
    expect(await choose(program, file)).toMatchObject(broken)
    write('mine.json', { name: 'my-rig', dataRoot: 'data' })
    expect(await page.getRig!()).toMatchObject({ name: 'my-rig', dataRoot: path.join(dir, 'data'), problems: [] })
    fs.rmSync(file)
    expect(await page.getRig!()).toMatchObject({ path: file, name: 'mine.json', problems: ['The file is not there'] })
    expect(told).toHaveLength(3)
  })

  it('is looked at again each time, because its mistake may be in another file', async () => {
    const program = await start()
    const { devices } = JSON.parse(fs.readFileSync(SIM, 'utf8'))
    devices.ball.trajectory = { kind: 'samples', file: 'path.csv' }
    expect((await choose(program, write('mine.json', { devices }))).problems).toEqual([expect.stringMatching(/^\/devices\/ball\/trajectory\/file: /)])
    fs.writeFileSync(path.join(dir, 'path.csv'), 'forward_cm,left_cm,dyaw_rad\n1,0,0\n')
    expect((await program.page.getRig!()).problems).toEqual([])
  })
})

describe('the checker', () => {
  interface Rig { look(): Promise<{ name: string }> }
  const { createRig } = createRequire(import.meta.url)('../../electron/rig.cjs') as { createRig(options: object): Rig }
  /** The rig file alone; `python` is asked for at every check */
  function rigOf(file: string, checkout = REPO_ROOT) {
    const interpreter = path.join(REPO_ROOT, '.venv', ...process.platform === 'win32' ? ['Scripts', 'python.exe'] : ['bin', 'python3'])
    const at = { isBusy: false }, python = vi.fn(() => ({ interpreter }))
    const { look } = createRig({
      ipcMain: { handle() {} }, dialog: {}, store: { read: async () => ({ path: file }) }, checkout, python, options: () => [],
      controlWindow: () => null, isControlPage: () => true, isBusy: () => at.isBusy
    })
    return { at, python, look }
  }

  it('runs once as long as the file stays the same, also if two ask at once', async () => {
    const { python, look } = rigOf(write('mine.json'))
    await Promise.all([look(), look()])
    await look()
    expect(python).toHaveBeenCalledTimes(1)
    write('mine.json', { name: 'another' })
    expect((await look()).name).toBe('another')
    expect(python).toHaveBeenCalledTimes(2)
  })

  it('is not asked about the last choice any more once there is a new one', async () => {
    const old = write('old.json', { name: 'old' }), file = write('new.json', { name: 'new' }), handlers = new Map<string, (event: object) => Promise<{ name: string }>>()
    const rig: Rig = createRig({
      ipcMain: { handle: (channel: string, handler: never) => handlers.set(channel, handler) }, store: { read: async () => ({ path: old }), change: async () => true },
      dialog: {
        // The window gets the focus back and looks at the rig, whose file somebody has changed meanwhile
        async showOpenDialog() {
          write('old.json', { name: 'older' })
          void rig.look()
          return { canceled: false, filePaths: [file] }
        }
      },
      checkout: REPO_ROOT, python: rigOf(old).python, options: () => [], controlWindow: () => null, isControlPage: () => true, isBusy: () => false
    })
    expect((await handlers.get('choose-rig')!({})).name).toBe('new')
  })

  it('does not run while a stimulus is shown', async () => {
    const { at, python, look } = rigOf(write('mine.json'))
    await look()
    at.isBusy = true
    write('mine.json', { name: 'another' })
    expect((await look()).name).toBe('sim')
    at.isBusy = false
    expect((await look()).name).toBe('another')
    expect(python).toHaveBeenCalledTimes(2)
  })

  it('that does not answer is no reason to take a file for right', async () => {
    const { python, look } = rigOf(write('mine.json')), interpreter = path.join(dir, 'no-python.exe')
    python.mockReturnValue({ interpreter })
    expect(await look()).toMatchObject({
      name: 'mine.json', problems: [`The file could not be checked: there is no Python environment (${interpreter}). "node setup/setup-python.js" creates it`]
    })
    const [problem] = (await rigOf(write('mine.json'), dir).look() as { problems?: string[] }).problems!
    expect(problem).toMatch(/^The file could not be checked: .*ModuleNotFoundError.* "node setup\/setup-python\.js" completes the Python environment$/)
  })
})

it('is for the page of the control window only', async () => {
  const program = await start()
  await choose(program, SIM)
  await program.page.openScene!('hallway', { config: null })
  for (const page of [program.pageOf(program.scenes()[0]!), program.pageOf(program.control, { url: 'http://localhost:51730/' })]) {
    program.answers.push(write('other.json'))
    expect([await page.getRig!(), await page.chooseRig!(), await page.getRigFiles!()]).toEqual([null, null, null])
  }
  expect((await program.page.getRig!()).path).toBe(SIM)
  await program.settled()
})

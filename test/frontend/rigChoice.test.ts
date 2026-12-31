// What a person has chosen for this computer in the place of the port, the folder and the output that the experiments and
// the rig files name (electron/rigChoice.cjs): how it is typed and kept, that it does not change while something of the
// rig is at work, and that whatever opens something gets it from the main process, and not from a page.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screenAt } from './electronStandIn.ts'
import { startMain } from './mainProcess.ts'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3')
const ID = 'serial_custom_experiment_hallway04_experiment.py'
const SESSION = { config: { name: 'Hallway04', objects: [] }, basePath: 'maze://m0123456789abcdef/', experimentFile: 'hallway04_experiment.py' }
const ROOMS = path.join(REPO_ROOT, 'public', 'experiments', 'three-rooms', 'three-rooms.experiment.json')
const NONE = { dataFolder: null, ballPort: null, waterOutput: null, constants: {} }

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-choice-'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true })
})

async function start(options: Parameters<typeof startMain>[1] = {}) {
  const main = await startMain(path.join(dir, 'user data'), { screens: [screenAt(1, 0), screenAt(2, 1920)], ...options })
  main.control.painted()
  return { ...main, page: main.page(), pageOf: main.page }
}
/** A rig as v0.3 has it, whose port and drive are not those of this computer */
function writeRig() {
  const { $schema: _, ...rig } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'example-v03-rig.json'), 'utf8')), file = path.join(dir, 'rig.json')
  fs.writeFileSync(file, JSON.stringify({ ...rig, name: 'my-rig', safety: { reward: { maxPulseMs: 100, minIntervalMs: 0, maxTotalMsPerSession: 10_000 }, prime: { maxPulseMs: 1000 } } }))
  return file
}

it('is as in the file until somebody has chosen something, and then the same at the next start', async () => {
  const first = await start(), folder = path.join(dir, 'mice')
  expect(await first.page.getRigChoice!()).toEqual(NONE)
  expect(await first.page.chooseForRig!('ballPort', ' com12 ')).toEqual({ isDone: true, why: '', choice: { ...NONE, ballPort: 'COM12', constants: { PORT: 'COM12' } } })
  first.answers.push(folder)
  await first.page.chooseDataFolder!()
  await first.page.chooseForRig!('waterOutput', 'Dev2/AO1')
  const all = { dataFolder: folder, ballPort: 'COM12', waterOutput: 'Dev2/ao1', constants: { PORT: 'COM12', DATA_DIR: folder, DAQ_DEVICE: 'Dev2', DAQ_CHANNEL: 'ao1' } }
  const next = await start()
  expect(await next.page.getRigChoice!()).toEqual(all)
  // One of them goes back to the file, and the others stay
  expect((await next.page.chooseForRig!('ballPort', null)).choice).toEqual({ ...all, ballPort: null, constants: { DATA_DIR: folder, DAQ_DEVICE: 'Dev2', DAQ_CHANNEL: 'ao1' } })
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'user data', 'rigChoice.json'), 'utf8'))).toEqual({ dataFolder: folder, ballPort: null, waterOutput: 'Dev2/ao1' })
})

describe('what somebody types', () => {
  it.each([
    ['ballPort', 'COM3', 'COM3'], ['ballPort', '\\\\.\\com12', 'COM12'], ['ballPort', '\\\\.\\CNCA0', '\\\\.\\CNCA0'], ['ballPort', '/dev/ttyUSB0', '/dev/ttyUSB0'],
    ['ballPort', '/dev/serial/by-id/usb-Teensy_1.0-if00', '/dev/serial/by-id/usb-Teensy_1.0-if00'], ['waterOutput', '/Dev1/ao0', 'Dev1/ao0'], ['waterOutput', 'cDAQ1Mod2/ao3', 'cDAQ1Mod2/ao3']
  ])('%s %s is taken as %s', async (what, text, as) => {
    const { page } = await start()
    expect((await page.chooseForRig!(what, text)).choice[what]).toBe(as)
  })

  it.each([
    ...['', 'COM', 'COM0', 'COM1234', 'COM 3', '12', 'ball', '\\\\.\\a b', '\\\\.\\..\\x', '\\\\server\\share', '/dev/', '/dev/../etc/passwd', '/dev/a b', '/etc/passwd', 'C:\\com3', 'loop://', 'COM3\0', 7, {}].map(text => ['ballPort', text] as const),
    ...['', 'Dev1', 'ao0', 'Dev1/port0', 'Dev1/ao0:1', 'Dev1/ao0, Dev1/ao1', 'Dev 1/ao0', 'Dev1\\ao0', '../ao0'].map(text => ['waterOutput', text] as const),
    ...['', 'mice', '..\\mice', path.join(os.tmpdir(), 'rehearsals'), ...process.platform === 'win32' ? ['\\mice', 'D:mice', 'D:'] : []].map(text => ['dataFolder', text] as const)
  ])('%s %j is refused in words, and nothing changes', async (what, text) => {
    const { page } = await start()
    expect(await page.chooseForRig!(what, text)).toEqual({ isDone: false, why: expect.stringMatching(/^(This is|An output has|The folder of the data|The data of rehearsals) .*\.$/), choice: NONE })
  })

  it('is one of the three things that can be chosen', async () => {
    const { page } = await start()
    expect([await page.chooseForRig!('baudRate', '9600'), await page.chooseForRig!('constructor', 'x')]).toEqual([null, null])
  })
})

it('a folder keeps its drive and loses its last stroke; without one nothing changes', async () => {
  const { page, answers, over, control } = await start(), { root } = path.parse(dir)
  for (const [folder, as] of [[`${path.join(dir, 'mice')}${path.sep}`, path.join(dir, 'mice')], [root, root]] as const) {
    answers.push(folder)
    expect((await page.chooseDataFolder!()).choice.dataFolder).toBe(as)
  }
  answers.push(null)
  expect(await page.chooseDataFolder!()).toMatchObject({ isDone: false, why: '', choice: { dataFolder: root } })
  expect(over).toEqual([control, control, control])
})

it('what is kept and is none is as in the file, and the others hold', async () => {
  fs.mkdirSync(path.join(dir, 'user data'))
  fs.writeFileSync(path.join(dir, 'user data', 'rigChoice.json'), JSON.stringify({ dataFolder: 'mice', ballPort: 'COM12', waterOutput: 5, more: 1 }))
  expect(await (await start()).page.getRigChoice!()).toEqual({ ...NONE, ballPort: 'COM12', constants: { PORT: 'COM12' } })
})

it('a note that could not be read at the start is not taken for an empty one: what somebody chooses next leaves the rest of it', async () => {
  const note = path.join(dir, 'user data', 'rigChoice.json'), { readFile } = fs.promises
  fs.mkdirSync(path.dirname(note))
  fs.writeFileSync(note, JSON.stringify({ dataFolder: dir, ballPort: 'COM5', waterOutput: null, more: 1 }))
  const reads = vi.spyOn(fs.promises, 'readFile').mockImplementation((async (...given: Parameters<typeof readFile>) => {
    if (given[0] === note) throw Object.assign(new Error('EIO'), { code: 'EIO' })
    return readFile(...given)
  }) as typeof readFile)
  const { page } = await start()
  expect(await page.getRigChoice!()).toEqual(NONE)
  reads.mockRestore()
  await page.chooseForRig!('ballPort', 'COM12')
  expect(JSON.parse(fs.readFileSync(note, 'utf8'))).toEqual({ dataFolder: dir, ballPort: 'COM12', waterOutput: null, more: 1 })
})

it('one that the disk does not take holds until the program ends, and that is said', async () => {
  const { page } = await start()
  vi.spyOn(fs.promises, 'writeFile').mockRejectedValue(new Error('ENOSPC'))
  expect(await page.chooseForRig!('ballPort', 'COM12')).toMatchObject({ isDone: true, why: 'It holds until three-maze is closed: the disk did not take it.', choice: { ballPort: 'COM12' } })
})

it('is for the page of the control window only', async () => {
  const { page, pageOf, scenes, control, answers } = await start()
  await page.openScene!('hallway', { config: null })
  for (const other of [pageOf(scenes()[0]!), pageOf(control, { url: 'http://localhost:51730/' })]) {
    answers.push(dir)
    expect([await other.getRigChoice!(), await other.chooseForRig!('ballPort', 'COM12'), await other.chooseDataFolder!()]).toEqual([null, null, null])
  }
  expect(await page.getRigChoice!()).toEqual(NONE)
})

describe('a session of v0.3', () => {
  it('gets what is chosen when its window opens, and not what a page says', async () => {
    const { page, pageOf, scenes } = await start(), given = async () => (await pageOf(scenes().at(-1)!).getSceneConfig!()).rig
    await page.openScene!(ID, { ...SESSION, rig: { PORT: 'COM66' } })
    expect(await given()).toBeUndefined()
    await page.closeStimulusWindow!(SESSION.experimentFile)
    await page.chooseForRig!('ballPort', 'COM12')
    for (const rehearsal of [false, true]) {
      await page.openScene!(ID, { ...SESSION, rehearsal, rig: { PORT: 'COM66' } })
      expect(await given()).toEqual({ PORT: 'COM12' })
      await page.closeStimulusWindow!(SESSION.experimentFile)
    }
  })

  it('keeps it: nothing changes while its window or that of a rehearsal is open', async () => {
    const { page, answers } = await start(), busy = { isDone: false, why: 'This cannot be changed while a session, a rehearsal, a flush or a test of the valve is on.', choice: NONE }
    for (const rehearsal of [false, true]) {
      await page.openScene!(ID, { ...SESSION, rehearsal })
      answers.push(dir)
      expect([await page.chooseForRig!('ballPort', 'COM12'), await page.chooseForRig!('ballPort', null), await page.chooseDataFolder!()]).toEqual([busy, busy, busy])
      expect(answers.splice(0)).toEqual([dir]) // nobody was asked
      await page.closeStimulusWindow!(SESSION.experimentFile)
    }
    expect((await page.chooseForRig!('ballPort', 'COM12')).isDone).toBe(true)
  })

  it('nor behind a dialog that was open when it began', async () => {
    const { page, answers } = await start()
    const asked = page.chooseDataFolder!()
    void page.openScene!(ID, SESSION)
    answers.push(dir)
    expect(await asked).toMatchObject({ isDone: false, choice: NONE })
  })
})

describe.runIf(fs.existsSync(PYTHON))('v1', () => {
  async function withRig(options = {}) {
    const program = await start(options)
    program.answers.push(writeRig())
    return { ...program, rig: await program.page.chooseRig!() }
  }

  it('its rig is told as it holds, with what the file has, as soon as something is chosen', async () => {
    const { page, rig, answers } = await withRig(), told: Array<{ inFile: object }> = []
    page.onRigChanged!((now: { inFile: object }) => { told.push(now) })
    expect(rig).toMatchObject({ inFile: {}, canChoose: { dataFolder: true, ballPort: true, waterOutput: true }, devices: [{ what: 'port COM3, profile legacy-v0.3' }, { what: 'device Dev1, channel ao0' }, {}] })
    // Also for whoever has asked a moment before, as a window does that gets the focus back from the dialog: the page would show the last port again
    const [first, , next] = await Promise.all([page.getRig!(), page.chooseForRig!('ballPort', 'COM12'), page.getRig!()]), its = { inFile: { ballPort: 'COM3' }, devices: [{ what: 'port COM12, profile legacy-v0.3' }, {}, {}] }
    expect([first, next, ...told]).toEqual([1, 2, 3].map(() => expect.objectContaining({ inFile: its.inFile })))
    expect(first).toMatchObject(its)
    answers.push(dir)
    await page.chooseDataFolder!()
    expect(await page.getRig!()).toMatchObject({ dataRoot: dir, folder: { isThere: true, canWrite: true }, inFile: { ballPort: 'COM3' } })
    await page.chooseForRig!('ballPort', null)
    expect((await page.getRig!()).devices[0].what).toBe('port COM3, profile legacy-v0.3')
    expect(told.length).toBeGreaterThan(1)
  })

  it('its runtime opens what is chosen', async () => {
    const started: Array<{ rigOptions: string[] }> = []
    const { page } = await withRig({ startRuntime: (options: { rigOptions: string[] }) => { started.push(options); throw new Error('it would start') } })
    await page.openScene!('design:three-rooms.experiment.json', { design: ROOMS })
    await page.chooseForRig!('ballPort', 'COM12')
    await page.chooseForRig!('waterOutput', 'Dev2/ao1')
    expect((await page.openScene!('design:three-rooms.experiment.json', { design: ROOMS })).why).toBe('It would start.')
    expect(started.map(({ rigOptions }) => rigOptions)).toEqual([[], ['--ball-port=COM12', '--water-output=Dev2/ao1']])
  })
})

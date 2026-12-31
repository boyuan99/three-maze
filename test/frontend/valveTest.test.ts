// Testing the valve while no session is on (electron/valveTest.cjs), in the program without Electron (mainProcess.ts), which runs the real
// threemaze/runtime/valve_test.py with a simulated valve. The card of a real one has the stand-in of the end-to-end bench, in
// test/backend/runtime/test_valve_by_hand.py and in test/e2e/valve. What becomes of a program that dies is in valve.test.ts.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screenAt } from './electronStandIn.ts'
import { startMain } from './mainProcess.ts'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3')
if (!fs.existsSync(PYTHON) && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)
const ROOMS = path.join(REPO_ROOT, 'public', 'experiments', 'three-rooms', 'three-rooms.experiment.json')
const ID = 'design:three-rooms.experiment.json'
const SIMULATED = { valve: 'simulated', output: 'Dev1/ao0', volts: 5, ms: 20, pulses: 3, everyMs: 80 }, LONG = { ...SIMULATED, ms: 10_000, pulses: 1 }

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-valve-test-'))
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 })
})

describe.runIf(fs.existsSync(PYTHON))('a test of the valve', () => {
  async function start(more: object = {}) {
    const main = await startMain(path.join(dir, 'user data'), { screens: [screenAt(1, 0), screenAt(2, 1920)], ...more }), page = main.page(), news: any[] = []
    main.control.painted()
    page.onValve!((one: object) => { news.push(one) })
    /** Until the valve is open */
    const opened = () => vi.waitFor(() => { expect(news.at(-1)?.isOpen).toBe(true) }, { timeout: 20_000 })
    return { ...main, bridge: page, news, opened }
  }
  const session = { startRuntime: () => { throw new Error('no session is to start') } }

  it('gives the pulses, tells of each, leaves no folder, and is in no record', async () => {
    const { bridge, news } = await start()
    expect(await bridge.testValve!(SIMULATED)).toEqual({ outcome: 'done', why: '', mayBeOpen: false, given: 3, isCut: false, openMs: expect.closeTo(60, -1), leastMs: expect.closeTo(20, -1), meanMs: expect.closeTo(20, -1), mostMs: expect.closeTo(20, -1), timing: 'hardware' })
    expect(news.map(({ what, pulse, isOpen, given }) => [what, pulse, isOpen, given])).toEqual([1, 2, 3].flatMap(n => [['test', n, true, n - 1], ['test', n, false, n]]))
    expect([await bridge.getSessionRecords!(), (await bridge.getAnimals!()).animals]).toEqual([[], []])
    expect(fs.readdirSync(dir)).toEqual(fs.existsSync(path.join(dir, 'user data')) ? ['user data'] : [])
  })

  it('takes the valve of the rig file with its limits, and says which one is in the way', async () => {
    const sim = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8')), file = path.join(dir, 'rig.json')
    fs.writeFileSync(file, JSON.stringify({ ...sim, name: 'test-rig', dataRoot: 'data' }))
    const { bridge, answers } = await start()
    expect((await bridge.testValve!({ ...SIMULATED, valve: 'rig' })).why).toBe('No rig file is chosen.')
    answers.push(file)
    await bridge.chooseRig!()
    expect(await bridge.testValve!({ ...SIMULATED, valve: 'rig', pulses: 1 })).toMatchObject({ outcome: 'done', given: 1 })
    expect(await bridge.testValve!({ ...SIMULATED, valve: 'rig' })).toMatchObject({ outcome: 'refused', given: 0, why: expect.stringContaining('safety.reward.minIntervalMs') })
    expect(fs.existsSync(path.join(dir, 'data'))).toBe(false)
  })

  it('ends at once when somebody stops it, and nothing else begins meanwhile', async () => {
    const { bridge, opened, scenes } = await start(session), came = bridge.testValve!(LONG)
    await opened()
    expect(await bridge.openScene!(ID, { design: ROOMS })).toEqual({ isOpen: false, why: 'The valve is being tested. Start the session when that is over.' })
    expect((await bridge.openScene!('serial_custom_experiment_a.py', { config: {}, experimentFile: 'a.py' })).why).toBe('The valve is being tested. Start the session when that is over.')
    expect((await bridge.openScene!('serial_custom_experiment_a.py', { config: {}, experimentFile: 'a.py', rehearsal: true })).why).toBe('The valve is being tested. Start the rehearsal when that is over.')
    expect((await bridge.openScene!(ID, { design: ROOMS, rehearsal: true })).isOpen).toBe(false)
    expect((await bridge.flushLine!(30)).why).toBe('The valve is being tested. Stop the test first.')
    expect(await bridge.chooseForRig!('waterOutput', 'Dev2/ao1')).toMatchObject({ isDone: false, why: expect.stringContaining('a test of the valve is on') })
    expect(scenes()).toEqual([])
    await bridge.stopValveTest!()
    expect(await came).toMatchObject({ outcome: 'stopped', given: 0, isCut: true, mayBeOpen: false })
    expect((await bridge.chooseForRig!('waterOutput', 'Dev2/ao1')).isDone).toBe(true)
  })

  it('does not begin while a session or a rehearsal is on', async () => {
    const { bridge } = await start()
    await bridge.openScene!('serial_custom_experiment_a.py', { config: {}, experimentFile: 'a.py', rehearsal: true })
    expect(await bridge.testValve!(SIMULATED)).toMatchObject({ outcome: 'refused', why: 'A session or a rehearsal is on. End it first.' })
  })

  it.each([
    ['its window closes', ({ control }: any) => control.close()],
    ['its page dies', ({ control }: any) => control.webContents.forcefullyCrashRenderer()],
    ['its page is loaded again', ({ control }: any) => control.webContents.emit('did-navigate', {})],
    ['the program is quit', ({ app }: any) => app.emit('before-quit', { preventDefault: () => {} })],
  ])('closes the valve when %s', async (_, happens) => {
    const main = await start(), { bridge, opened } = main, came = bridge.testValve!(LONG)
    await opened()
    happens(main)
    expect(await came).toMatchObject({ outcome: 'stopped', isCut: true, mayBeOpen: false })
  })

  it('keeps the fields of the page and what was weighed from one start to the next, in a file of its own', async () => {
    const { bridge, settled } = await start(), kept = { ms: 40, points: [{ of: 'Dev1/ao0', ms: 40, ul: 3.1 }] }
    expect(await bridge.getValveTest!()).toEqual({})
    expect(await bridge.keepValveTest!(kept)).toBe(true)
    await settled()
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'user data', 'valveTest.json'), 'utf8'))).toEqual(kept)
    const { bridge: next } = await start()
    expect(await next.getValveTest!()).toEqual(kept)
  })
})

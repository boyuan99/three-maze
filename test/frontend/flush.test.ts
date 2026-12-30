// Flushing the line of the valve while no session is on (electron/flush.cjs). The program without Electron (mainProcess.ts) runs the real
// threemaze/runtime/flush.py with the simulated valve, and what a test writes stands in its place where it does not do what it should.
import fs from 'node:fs'
import { createRequire } from 'node:module'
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
const { createFlush } = createRequire(import.meta.url)('../../electron/flush.cjs') as { createFlush(options: object, limits?: object): { isOn(): boolean } }

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-flush-'))
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 })
})

describe.runIf(fs.existsSync(PYTHON))('a flush of the simulated rig', () => {
  /** The program with a rig whose line may be flushed for so long, ms */
  async function startWith(prime: number, more: object = {}) {
    const sim = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8')), file = path.join(dir, 'rig.json')
    fs.writeFileSync(file, JSON.stringify({ ...sim, name: 'test-rig', dataRoot: 'data', safety: { ...sim.safety, prime: { maxPulseMs: prime } } }))
    const main = await startMain(path.join(dir, 'user data'), { screens: [screenAt(1, 0), screenAt(2, 1920)], ...more })
    main.control.painted()
    const page = main.page()
    main.answers.push(file)
    await page.chooseRig!()
    return { ...main, page, pageOf: main.page }
  }

  it('opens the valve once and says for how long it was, leaves no folder, and keeps the limit of the rig file', async () => {
    const { page } = await startWith(2000)
    expect(await page.flushLine!(30)).toEqual({ outcome: 'done', ms: expect.any(Number), why: '', mayBeOpen: false })
    expect(await page.flushLine!(2001)).toEqual({ outcome: 'refused', ms: null, why: expect.stringContaining('safety.prime.maxPulseMs'), mayBeOpen: false })
    expect(fs.existsSync(path.join(dir, 'data'))).toBe(false)
  })

  it('ends at once when somebody stops it', async () => {
    const { page } = await startWith(600_000), came = page.flushLine!(600_000)
    expect((await page.flushLine!(30)).why).toBe('The line is being flushed already.')
    await page.stopFlush!()
    expect(await came).toMatchObject({ outcome: expect.stringMatching(/^(truncated|refused)$/), mayBeOpen: false })
  })

  it('and a session never are at the same time: whichever was first keeps the valve', async () => {
    let began = 0
    let end = (_: string): void => {}
    const never = new Promise(() => {}), ended = new Promise<string>((resolve) => { end = resolve })
    const { page } = await startWith(600_000, {
      startRuntime: () => { began++; return { token: '', listening: ended.then(() => { throw new Error('ended') }), over: ended, gone: ended, reaches: () => never, end: () => end('ended') } }
    })
    const came = page.flushLine!(600_000)
    expect(await page.openScene!(ID, { design: ROOMS })).toEqual({ isOpen: false, why: 'The line of the valve is being flushed. Start the session when that is over.' })
    expect((await page.openScene!('serial_custom_experiment_a.py', { config: {}, experimentFile: 'a.py' })).why).toMatch(/is being flushed/)
    // It opens no valve
    expect(await page.openScene!(ID, { design: ROOMS, rehearsal: true })).toEqual({ isOpen: true, why: '' })
    await page.stopFlush!()
    await came
    const start = page.openScene!(ID, { design: ROOMS })
    await vi.waitFor(() => { expect(began).toBe(1) }, { timeout: 20_000 })
    expect(await page.flushLine!(30)).toEqual({ outcome: 'refused', ms: null, why: 'A session or a rehearsal is on. End it first.', mayBeOpen: false })
    await page.closeStimulusWindow!('three-rooms.experiment.json')
    expect((await start).isOpen).toBe(false)
  })

  it('is for the control window only, and needs a time', async () => {
    const { page, pageOf, scenes } = await startWith(2000)
    for (const ms of [0, -5, NaN, Infinity, '30', undefined]) expect(await page.flushLine!(ms)).toMatchObject({ outcome: 'refused', why: 'Nobody has said for how long.' })
    await page.openScene!('scene1', { config: null })
    expect(await pageOf(scenes()[0]).flushLine!(30)).toBeNull()
  })
})

describe.runIf(fs.existsSync(PYTHON))('the program that opens the valve', () => {
  /** This one stands in its place. Gives what a page can ask */
  function flushing(program: string, { limits = {}, interpreter = PYTHON, chosen = { path: 'a rig.json' } as object | null } = {}) {
    const folder = path.join(dir, 'threemaze', 'runtime'), handlers = new Map<string, (event: object, ms?: number) => Promise<any>>()
    fs.mkdirSync(folder, { recursive: true })
    for (const file of [path.join(folder, '..', '__init__.py'), path.join(folder, '__init__.py')]) fs.writeFileSync(file, '')
    fs.writeFileSync(path.join(folder, 'flush.py'), program)
    const flush = createFlush({
      ipcMain: { handle: (name: string, handler: (event: object, ms?: number) => Promise<any>) => handlers.set(name, handler) },
      rig: { look: async () => chosen }, python: () => ({ interpreter, detached: false }), checkout: dir, isBusy: () => false, isControlPage: ({ isIt }: { isIt: boolean }) => isIt
    }, limits)
    return { flush, ask: (ms = 30, isIt = true) => handlers.get('flush-line')!({ isIt }, ms), stop: (isIt = true) => handlers.get('stop-flush')!({ isIt }) }
  }
  const OPENS = 'import sys, time\nprint("open", flush=True)\n'

  it('that is gone without a word after it has opened the valve may have left it open', async () => {
    const { ask, flush } = flushing(`${OPENS}sys.exit(3)`), came = ask()
    expect(flush.isOn()).toBe(true)
    expect(await came).toEqual({ outcome: 'unresolved', ms: null, why: 'The program that has opened the valve did not say that it is closed.', mayBeOpen: true })
    expect(flush.isOn()).toBe(false)
  })

  it('that never got so far has not, and says why', async () => {
    expect(await flushing('import nothing_of_this_name').ask()).toEqual({
      outcome: 'failed', ms: null, why: 'ModuleNotFoundError: No module named \'nothing_of_this_name\'. "node setup/setup-python.js" completes the Python environment', mayBeOpen: false
    })
    expect(await flushing('', { interpreter: path.join(dir, 'no python') }).ask()).toMatchObject({ outcome: 'failed', why: expect.stringMatching(/^there is no Python environment/), mayBeOpen: false })
  })

  it('that hangs is killed, when somebody stops it and when its time is long over, and nobody trusts the valve', async () => {
    const HANGS = `${OPENS}open("it is open", "w").close()\ntime.sleep(300)`, hangs = flushing(HANGS, { limits: { closeS: 0.2, killedS: 5 } }), came = hangs.ask(300_000)
    await vi.waitFor(() => { expect(fs.existsSync(path.join(dir, 'it is open'))).toBe(true) }, { timeout: 20_000 })
    await hangs.stop()
    expect(await came).toMatchObject({ outcome: 'unresolved', mayBeOpen: true })
    // On a PC that is busy Python has perhaps not begun yet
    expect((await flushing(HANGS, { limits: { restS: 1, closeS: 0.2, killedS: 5 } }).ask()).outcome).toMatch(/^(unresolved|failed)$/)
  })

  it('is told the rig file and the time, by the control window alone', async () => {
    const says = 'import json, sys\nprint(json.dumps({"outcome": "done", "ms": 1, "why": " ".join(sys.argv[1:]), "mayBeOpen": False}))', { ask, stop, flush } = flushing(says)
    expect((await ask(1500)).why).toBe('--rig=a rig.json --ms=1500')
    expect([await ask(1500, false), flush.isOn()]).toEqual([null, false])
    await stop(false)
    expect((await flushing(says, { chosen: null }).ask()).why).toBe('No rig file is chosen.')
  })
})

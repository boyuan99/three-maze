// Flushing the line of the valve while no session is on (electron/flush.cjs). The program without Electron (mainProcess.ts) runs the real
// threemaze/runtime/flush.py with the simulated valve. What becomes of a program that does not do what it should is in valve.test.ts.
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
    expect((await page.chooseForRig!('ballPort', 'COM12')).isDone).toBe(false)
    await page.stopFlush!()
    expect(await came).toMatchObject({ outcome: expect.stringMatching(/^(truncated|refused)$/), mayBeOpen: false })
  })

  it('and a session never are at the same time: whichever was first keeps the valve', async () => {
    let began = 0
    const { page } = await startWith(600_000, {
      startRuntime() {
        began++
        let end = (_: string): void => {}
        const never = new Promise(() => {}), ended = new Promise<string>((resolve) => { end = resolve })
        return { token: '', listening: ended.then(() => { throw new Error('ended') }), over: ended, gone: ended, reaches: () => never, end: () => end('ended') }
      }
    })
    const came = page.flushLine!(600_000)
    expect(await page.openScene!(ID, { design: ROOMS })).toEqual({ isOpen: false, why: 'The line of the valve is being flushed. Start the session when that is over.' })
    expect((await page.openScene!('serial_custom_experiment_a.py', { config: {}, experimentFile: 'a.py' })).why).toMatch(/is being flushed/)
    // A rehearsal opens no valve
    const rehearsal = page.openScene!(ID, { design: ROOMS, rehearsal: true })
    await vi.waitFor(() => { expect(began).toBe(1) }, { timeout: 20_000 })
    await page.stopFlush!()
    await came
    expect((await page.flushLine!(30)).why).toBe('A session or a rehearsal is on. End it first.')
    await page.closeStimulusWindow!('three-rooms.experiment.json')
    expect((await rehearsal).isOpen).toBe(false)
    const start = page.openScene!(ID, { design: ROOMS })
    await vi.waitFor(() => { expect(began).toBe(2) }, { timeout: 20_000 })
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

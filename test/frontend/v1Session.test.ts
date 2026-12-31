// A session of v1 from the control window (electron/v1Session.cjs, runtime.cjs): the program without Electron
// (mainProcess.ts) starts the real rig runtime on a simulated rig, and a stand-in for the page of the stimulus window
// joins the session over its link, as src/scenes/v1 does. What each start and each end leaves behind is read from the
// folder of the session. The first part needs no runtime: what keeps a session from starting at all.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { screenAt } from './electronStandIn.ts'
import type { StandInWindow } from './electronStandIn.ts'
import { startMain } from './mainProcess.ts'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3')
if (!fs.existsSync(PYTHON) && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)
const ROOMS = path.join(REPO_ROOT, 'public', 'experiments', 'three-rooms', 'three-rooms.experiment.json')
const ID = 'design:three-rooms.experiment.json'
const TWO = [screenAt(1, 0), screenAt(2, 1920)]
const RAN = { isOpen: true, why: '' }

let dir: string
let logs: string[]
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-v1-'))
  logs = []
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation((...words) => { logs.push(words.join(' ')) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 })
})

/** The simulated rig, with its data in the folder of the test */
function writeRig(changes: object = {}) {
  const file = path.join(dir, 'rig.json')
  fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8')), name: 'test-rig', dataRoot: 'data', ...changes }))
  return file
}
const until = (what: () => unknown) => vi.waitFor(() => { if (!what()) throw new Error(`waited for ${what}`) }, { timeout: 40_000, interval: 10 })

interface Runtime { url: string, token: string, sessionId: string, experiment: string, folder: string, animal: string | null }
/** The program with a chosen rig, the page of its control window, and what that hears of the runtime */
async function start({ rig = writeRig(), ...options }: { rig?: string | null } & Parameters<typeof startMain>[1] = {}) {
  const main = await startMain(path.join(dir, 'user data'), { screens: TWO, ...options })
  main.control.painted()
  const page = main.page(), told: Array<Runtime | null> = []
  page.onRuntime!((runtime: Runtime | null) => { told.push(runtime) })
  if (rig) {
    main.answers.push(rig)
    await page.chooseRig!()
  }
  return { ...main, page, pageOf: main.page, told, run: (more: object = {}) => page.openScene!(ID, { design: ROOMS, ...more }) }
}
type Program = Awaited<ReturnType<typeof start>>

/** What a session has written down */
function recordOf(sessionId: string) {
  const folder = path.join(dir, 'data', sessionId), record = JSON.parse(fs.readFileSync(path.join(folder, 'session.json'), 'utf8'))
  // On a busy PC the motion worker is heard late now and then: that says nothing of the session
  record.alarms = record.alarms.filter(({ data }: { data?: { code?: string } }) => data?.code !== 'worker_late')
  const reasons = record.states.flatMap(({ reason }: { reason?: string }) => reason ?? [])
  // The last one counts: that one ends is said with what the runtime had seen by then
  return { status: record.status as string, reasons: reasons as string[], why: reasons.at(-1) as string, record, samples: fs.readFileSync(path.join(folder, 'samples.tsv'), 'utf8').trimEnd().split('\n').length - 1 }
}

// ---- without a runtime ----

describe('a session does not start, and the page is told why,', () => {
  const none = () => { throw new Error('a runtime was started') }

  it('without a rig file', async () => {
    const { run, scenes, told } = await start({ rig: null, startRuntime: none })
    expect(await run()).toEqual({ isOpen: false, why: expect.stringMatching(/^No rig file is chosen\. .*sim\.json/) })
    expect([scenes(), told]).toEqual([[], []])
  })

  it.runIf(fs.existsSync(PYTHON))('with a rig file that cannot be used, with every place in it', async () => {
    const { run, page } = await start({ rig: writeRig({ name: 'my rig', dataRoot: '' }), startRuntime: none })
    expect(await run()).toEqual({ isOpen: false, why: expect.stringMatching(/^The rig file rig\.json cannot be used\. \/dataRoot: .*\. \/name: 'my rig' does not match .*\.$/) })
    writeRig({ motion: { eyeHeight: 3.7 } })
    expect((await run()).why).toMatch(/^The rig file test-rig cannot be used\. \/motion\/displayMode: missing/)
    fs.rmSync(path.join(dir, 'rig.json'))
    expect((await run()).why).toBe('The rig file rig.json cannot be used. The file is not there.')
    expect((await page.getRig!()).problems).toHaveLength(1)
  })

  it.runIf(fs.existsSync(PYTHON))('with an experiment that cannot run', async () => {
    const { run } = await start({ startRuntime: none }), design = path.join(dir, 'mine.experiment.json')
    expect(await run({ design })).toEqual({ isOpen: false, why: `The experiment mine cannot run. Its file is not there: ${design}.` })
    fs.writeFileSync(design, fs.readFileSync(ROOMS, 'utf8').replace('"initialWorld": "greyRoom"', '"initialWorld": "gryRoom"'))
    expect((await run({ design })).why).toMatch(/^The experiment Three rooms cannot run\. .*gryRoom/)
  })

  it.runIf(fs.existsSync(PYTHON))('with an experiment that somebody has saved since the page has read it: its water could be another', async () => {
    const { run, page } = await start({ startRuntime: () => { throw new Error('it would start') } }), design = path.join(dir, 'mine', path.basename(ROOMS))
    fs.cpSync(path.dirname(ROOMS), path.dirname(design), { recursive: true })
    await page.addDesign!(design)
    const { hash } = (await page.getLibrary!()).designs.find(({ path }: { path: string }) => path === design)
    fs.writeFileSync(design, fs.readFileSync(ROOMS, 'utf8').replace('"initial": 70,', '"initial": 90,'))
    expect(await run({ design, hash })).toEqual({ isOpen: false, why: 'The experiment file was changed a moment ago. This page has it as it is now.' })
    fs.copyFileSync(ROOMS, design)
    expect((await run({ design, hash })).why).toBe('It would start.')
  })

  it.runIf(fs.existsSync(PYTHON))('with settings that the experiment does not offer, or beyond their limits', async () => {
    const { run } = await start({ startRuntime: none })
    const refused = async (settings: object) => (await run({ settings })).why
    expect(await refused({ speed: 2 })).toBe('The experiment Three rooms cannot run. The experiment has no setting "speed"; there is only "rewardMs".')
    expect(await refused({ rewardMs: 500 })).toBe('The experiment Three rooms cannot run. The setting "Reward" can only be 20 to 300 ms, not 500.')
  })
})

it('sessions have a picture also after the graphics process has died three times: Chromium is told not to count', async () => {
  const { switches } = await start({ rig: null })
  expect(switches).toEqual(expect.arrayContaining(['disable-gpu-process-crash-limit', 'disable-domain-blocking-for-3d-apis']))
})

// ---- a start and an end that take their time ----

function promise<T>() {
  let resolve!: (value: T) => void, reject!: (error: Error) => void
  return { promise: new Promise<T>((yes, no) => { resolve = yes; reject = no }), resolve, reject }
}

/** A rig runtime that does what the test says */
function standInRuntime() {
  const runtimes: Array<ReturnType<typeof one>> = []
  function one(options: { sessionId: string, rig: string, subjectFile: string | null, rigInfoFile: string | null, allowFailedClock: boolean, rehearsal: boolean }) {
    const listening = promise<object>(), over = promise<string>(), gone = promise<void>()
    const states = { armed: promise<void>(), running: promise<void>() }
    const all = [listening, ...Object.values(states)]
    for (const { promise } of all) promise.catch(() => {})
    const picture = { eyeHeight: 3.7, displayMode: 'latest', displayDelayUs: null as number | null }
    return {
      options, token: 'a1'.repeat(16), told: [] as Array<[string, string]>,
      listening: listening.promise, over: over.promise, gone: gone.promise,
      reaches: (state: 'armed' | 'running') => states[state].promise,
      end(word: string, why: string) { this.told.push([word, why]) },
      notes: [] as string[], note(text: string) { this.notes.push(text) },
      // ... what it does
      listens: (more: object = {}) => listening.resolve({ url: 'ws://127.0.0.1:52011', rig: { name: 'test-rig', dataRoot: dir, picture, problems: [], ...more } }),
      comesTo: (state: 'armed' | 'running') => states[state].resolve(),
      isOver(why = '') {
        over.resolve(why)
        for (const { reject } of all) reject(new Error(why))
      },
      exits: () => gone.resolve()
    }
  }
  return { runtimes, startRuntime: (options: Parameters<typeof one>[0]) => { runtimes.push(one(options)); return runtimes.at(-1)! } }
}

describe.runIf(fs.existsSync(PYTHON))('the steps of a session', () => {
  /** A session whose window is open. The runtime does nothing by itself */
  async function opened(options: object = {}) {
    const stand = standInRuntime(), program = await start({ startRuntime: stand.startRuntime, ...options })
    const answer = program.run()
    await until(() => stand.runtimes.length)
    const [runtime] = stand.runtimes
    runtime!.listens()
    runtime!.comesTo('armed')
    await until(() => program.scenes().length)
    return { ...program, ...stand, answer, runtime: runtime!, window: program.scenes()[0]! }
  }
  const settled = () => new Promise(resolve => setTimeout(resolve, 30))

  it('its window opens when the rig is armed, and not before; the answer comes when it runs', async () => {
    const { runtimes, startRuntime } = standInRuntime(), { run, scenes, page, told } = await start({ startRuntime })
    let answer: object | null = null
    void run().then((now: object) => { answer = now })
    await until(() => runtimes.length)
    const [runtime] = runtimes
    expect(await page.shownScene!()).toBeNull()
    runtime!.listens()
    await until(() => told.length)
    await settled()
    expect(scenes()).toHaveLength(0)
    runtime!.comesTo('armed')
    await until(() => scenes().length)
    expect(scenes()[0]!.url).toBe('http://localhost:5173/#/v1/experiment')
    await settled()
    expect(answer).toBeNull()
    runtime!.comesTo('running')
    await until(() => answer)
    expect(answer).toEqual(RAN)
  })

  it('no other scene opens beside it, from the first press on', async () => {
    const { runtimes, startRuntime } = standInRuntime(), { run, page, scenes } = await start({ startRuntime })
    void run()
    expect(await run()).toEqual({ isOpen: false, why: 'Another session is still starting or ending.' })
    expect((await page.openScene!('hallway', { config: null })).isOpen).toBe(false)
    await until(() => runtimes.length)
    runtimes[0]!.listens()
    runtimes[0]!.comesTo('armed')
    await until(() => scenes().length)
    expect((await run()).why).toBe('The window of a session is open already (three-rooms.experiment.json). Close it first.')
    expect([runtimes.length, scenes().length]).toEqual([1, 1])
  })

  it('its window goes only when the session is over, and the answer waits until nothing is left', async () => {
    const { runtime, window, answer, page, told, run } = await opened()
    window.minimize()
    expect(runtime.told).toEqual([['abort', 'the stimulus window was minimised']])
    await settled()
    expect(window.isGone).toBe(false)
    let isTold = false
    void answer.then(() => { isTold = true })
    runtime.isOver('the stimulus window was minimised')
    await until(() => window.isGone)
    await settled()
    expect([isTold, told.at(-1)]).toEqual([false, expect.objectContaining({ sessionId: runtime.options.sessionId })])
    expect((await run()).why).toBe('Another session is still starting or ending.')
    runtime.exits()
    expect(await answer).toEqual({ isOpen: false, why: 'The stimulus window was minimised.' })
    expect([told.at(-1), await page.shownScene!()]).toEqual([null, null])
  })

  it.each([
    ['its window is hidden', (window: StandInWindow) => window.emit('hide'), 'the stimulus window was hidden'],
    ['its window is closed', (window: StandInWindow) => window.close(), 'the stimulus window was closed'],
    ['its page dies', (window: StandInWindow) => window.webContents.emit('render-process-gone', {}, { reason: 'oom' }), 'the page of the stimulus window has died (oom)'],
    ['its screen goes', (_: StandInWindow, { screen }: Program) => screen.emit('display-removed', {}, TWO[1]), 'the screen of the stimulus has gone'],
    ['the computer is locked', (_: StandInWindow, { powerMonitor }: Program) => powerMonitor.emit('lock-screen'), 'the computer was locked'],
    ['the computer goes to sleep', (_: StandInWindow, { powerMonitor }: Program) => powerMonitor.emit('suspend'), 'the computer went to sleep']
  ])('the runtime is told when %s, for the record', async (_, happen, why) => {
    const { runtime, window, ...program } = await opened()
    happen(window, program as never)
    expect(runtime.told[0]).toEqual(['abort', why])
  })

  it('no window opens on a computer that was locked after the press on Run', async () => {
    const { runtimes, startRuntime } = standInRuntime(), { run, scenes, page, powerMonitor } = await start({ startRuntime }), answer = run()
    powerMonitor.emit('lock-screen')
    void page.closeStimulusWindow!('three-rooms') // the first reason is the one
    expect([await answer, runtimes, scenes()]).toEqual([{ isOpen: false, why: 'The computer was locked.' }, [], []])
  })

  it('the screens are kept awake until its window is gone', async () => {
    const { runtime, answer, at } = await opened()
    runtime.comesTo('running')
    await answer
    expect(at.awake.size).toBe(1)
    runtime.isOver()
    await until(() => at.awake.size === 0)
  })

  it.runIf(process.platform === 'win32')('its page and the network come before ordinary programs while it runs, and no other', async () => {
    const { runtime, answer, window, priorities } = await opened(), network = 12
    const { PRIORITY_ABOVE_NORMAL, PRIORITY_NORMAL } = os.constants.priority
    expect(priorities).toEqual([])
    runtime.comesTo('running')
    await answer
    expect(priorities.splice(0)).toEqual([[network, PRIORITY_ABOVE_NORMAL], [window.webContents.getOSProcessId(), PRIORITY_ABOVE_NORMAL]])
    runtime.isOver()
    await until(() => priorities.length)
    expect(priorities).toEqual([[network, PRIORITY_NORMAL]]) // the page has gone
  })

  it('on one screen a person hears that the control window lies over it, and it goes on', async () => {
    const { runtime, window, control, page, answer } = await opened({ screens: TWO.slice(0, 1) }), covered: unknown[] = []
    page.onStimulusCovered!((_: boolean, how: string | null) => covered.push(how))
    window.painted()
    control.focus()
    expect([covered, runtime.notes]).toEqual([['covered'], []])
    runtime.comesTo('running') // before that the runtime takes no note
    await answer
    await page.showStimulus!()
    expect([covered, runtime.told]).toEqual([['covered', null], []])
    // The page of the stimulus knows nothing of it, so the record has it from the program
    expect(runtime.notes).toEqual(['three-maze: a window of three-maze covers the stimulus from now on', 'three-maze: the stimulus is not covered any more'])
  })

  it('no page but that of the control window ends it', async () => {
    const { runtime, window, pageOf } = await opened()
    expect(await pageOf(window).closeStimulusWindow!('three-rooms')).toBe(false)
    expect(runtime.told).toEqual([])
  })

  it('another screen may go', async () => {
    const { runtime, screen } = await opened()
    screen.emit('display-removed', {}, TWO[0])
    expect(runtime.told).toEqual([])
  })

  it('the page of its window can say that it cannot show the experiment, and no other page', async () => {
    const { runtime, window, page, pageOf } = await opened()
    page.refuseScene!('nonsense')
    expect(runtime.told).toEqual([])
    pageOf(window).refuseScene!('sky a.exr could not be loaded: HTTP 404')
    expect(runtime.told).toEqual([['abort', 'the stimulus window cannot show the experiment: sky a.exr could not be loaded: HTTP 404']])
  })

  it('a page that does not load ends the start', async () => {
    const stand = standInRuntime(), { run, scenes, at } = await start({ startRuntime: stand.startRuntime })
    at.isHoldingPages = true
    void run()
    await until(() => stand.runtimes.length)
    stand.runtimes[0]!.listens()
    stand.runtimes[0]!.comesTo('armed')
    await until(() => scenes().length)
    scenes()[0]!.failed(Object.assign(new Error('x'), { code: 'ERR_CONNECTION_REFUSED' }))
    await until(() => stand.runtimes[0]!.told.length)
    expect(stand.runtimes[0]!.told[0]).toEqual(['abort', 'the page of the stimulus window could not be loaded (ERR_CONNECTION_REFUSED)'])
  })

  it('a mistake of the program itself is in the record, too, and the window waits for the end', async () => {
    const { runtimes, startRuntime } = standInRuntime(), { run, screen, scenes } = await start({ startRuntime }), answer = run()
    const { getDisplayMatching } = screen
    vi.spyOn(screen, 'getDisplayMatching').mockImplementation((place) => {
      if (place.x === 1920) throw new Error('there is no such screen')
      return getDisplayMatching(place)
    })
    await until(() => runtimes.length)
    runtimes[0]!.listens()
    runtimes[0]!.comesTo('armed')
    await until(() => runtimes[0]!.told.length)
    await settled()
    expect([runtimes[0]!.told, scenes()[0]!.isGone]).toEqual([[['shutdown', 'there is no such screen']], false])
    runtimes[0]!.isOver('there is no such screen')
    runtimes[0]!.exits()
    expect([await answer, scenes()[0]!.isGone]).toEqual([{ isOpen: false, why: 'There is no such screen.' }, true])
  })

  it('a window that never gets ready is not waited for longer than a minute', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { runtimes, startRuntime } = standInRuntime(), { run, scenes } = await start({ startRuntime })
    void run()
    const come = async (what: () => unknown) => { while (!what()) await new Promise(resolve => setImmediate(resolve)) }
    await come(() => runtimes.length)
    runtimes[0]!.listens()
    runtimes[0]!.comesTo('armed')
    await come(() => scenes().length)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(runtimes[0]!.told).toEqual([])
    await vi.advanceTimersByTimeAsync(2000)
    expect(runtimes[0]!.told).toEqual([['abort', 'the stimulus window was not ready within 60 s']])
  })

  it('a session that runs goes on for hours', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { runtimes, startRuntime } = standInRuntime(), { run, scenes } = await start({ startRuntime }), answer = run()
    const come = async (what: () => unknown) => { while (!what()) await new Promise(resolve => setImmediate(resolve)) }
    await come(() => runtimes.length)
    runtimes[0]!.listens()
    runtimes[0]!.comesTo('armed')
    await come(() => scenes().length)
    runtimes[0]!.comesTo('running')
    expect(await answer).toEqual(RAN)
    await vi.advanceTimersByTimeAsync(3 * 3_600_000)
    expect(runtimes[0]!.told).toEqual([])
  })

  it('Windows shuts down: the runtime is told at once, because the program is not asked first', async () => {
    const { runtime, control } = await opened()
    control.emit('session-end')
    expect(runtime.told).toEqual([['shutdown', 'Windows was shut down, or its user has logged off']])
  })

  it('a page that hangs keeps its window no longer than 3 s after the end', async () => {
    const { runtime, window, answer } = await opened()
    window.isKeptByPage = true
    runtime.isOver('the scene has gone')
    runtime.exits()
    await answer
    expect(window.isGone).toBe(true)
  })

  it('an operator can take back a start at any time before its first sample', async () => {
    const stand = standInRuntime(), { run, page, scenes } = await start({ startRuntime: stand.startRuntime })
    // While the files are being read
    const first = run(), ends = page.closeStimulusWindow!('three-rooms')
    expect([await first, await ends, stand.runtimes.length]).toEqual([{ isOpen: false, why: 'The operator ended the session.' }, true, 0])
    // While the runtime starts, before there is a window
    const second = run()
    await until(() => stand.runtimes.length)
    const [runtime] = stand.runtimes, closed = page.closeStimulusWindow!('three-rooms.experiment.json')
    await until(() => runtime!.told.length)
    expect(runtime!.told).toEqual([['shutdown', 'the operator ended the session']])
    runtime!.isOver('the operator ended the session')
    runtime!.exits()
    expect([await second, await closed, scenes()]).toEqual([{ isOpen: false, why: 'The operator ended the session.' }, true, []])
  })

  it('one that is taken back as the rig is being armed opens no window, though the runtime arms it to the end', async () => {
    const stand = standInRuntime(), { run, page, scenes } = await start({ startRuntime: stand.startRuntime }), answer = run()
    await until(() => stand.runtimes.length)
    const [runtime] = stand.runtimes
    runtime!.listens()
    await settled()
    void page.closeStimulusWindow!('three-rooms')
    runtime!.comesTo('armed')
    await settled()
    expect(scenes()).toEqual([])
    runtime!.isOver('the operator ended the session')
    runtime!.exits()
    expect(await answer).toEqual({ isOpen: false, why: 'The operator ended the session.' })
  })

  it('one that is taken back while it waits for the end of the one before does not begin after that', async () => {
    const { runtimes, runtime, answer, run, page, scenes } = await opened()
    runtime.comesTo('running')
    await answer
    runtime.isOver()
    await until(() => scenes()[0]!.isGone)
    const next = run()
    await settled()
    void page.closeStimulusWindow!('three-rooms')
    runtime.exits()
    expect([await next, runtimes.length]).toEqual([{ isOpen: false, why: 'The start was given up.' }, 1])
  })

  it('the control window closes although somebody presses Run once more meanwhile', async () => {
    const { runtimes, runtime, page, control, run } = await opened()
    const closed = page.closeWindow!(), late = run()
    await until(() => runtime.told.length)
    runtime.isOver('the control window was closed')
    runtime.exits()
    expect([await closed, (await late).isOpen, runtimes.length]).toEqual([true, false, 1])
    await until(() => control.isGone)
  })

  it('the program does not quit before nothing of it is left', async () => {
    const { runtime, app, quits } = await opened()
    const isHeld = () => {
      let held = false
      app.emit('before-quit', { preventDefault: () => { held = true } })
      return held
    }
    expect(isHeld()).toBe(true)
    await until(() => quits()) // the backend of v0.3 has stopped, and asks again
    expect(isHeld()).toBe(true)
    expect(runtime.told[0]).toEqual(['shutdown', 'the program was closed'])
    runtime.isOver('the program was closed')
    await settled()
    expect(isHeld()).toBe(true)
    runtime.exits()
    await until(() => !isHeld())
  })

  it('the next one waits until the last one is gone', async () => {
    const { runtimes, runtime, answer, run, scenes } = await opened()
    runtime.comesTo('running')
    await answer
    runtime.isOver()
    await until(() => scenes()[0]!.isGone)
    const next = run()
    await settled()
    expect(runtimes).toHaveLength(1)
    runtime.exits()
    await until(() => runtimes.length === 2)
    runtimes[1]!.isOver('no')
    runtimes[1]!.exits()
    expect((await next).isOpen).toBe(false)
  })

  it('the rig file counts as the runtime has read it', async () => {
    const stand = standInRuntime(), { run, scenes, pageOf } = await start({ startRuntime: stand.startRuntime })
    void run()
    await until(() => stand.runtimes.length)
    stand.runtimes[0]!.listens({ picture: { eyeHeight: 2.5, displayMode: 'smooth', displayDelayUs: 7000 } })
    stand.runtimes[0]!.comesTo('armed')
    await until(() => scenes().length)
    expect((await pageOf(scenes()[0]!).getSceneConfig!()).v1).toMatchObject({ eyeHeight: 2.5, displayMode: 'smooth', displayDelayUs: 7000 })
  })

  it('an experiment that wants it has another order of trials in every session: its window and the control window get the seed', async () => {
    const design = path.join(dir, 'drawn.experiment.json')
    const room = { fall: 'none', objects: [{ type: 'box', id: 'floor', size: [40, 1, 40] }], spawns: { start: { position: [0, 0.5, 0] } } }
    const save = (trials: object) => fs.writeFileSync(design, JSON.stringify({
      format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' }, worlds: { room }, initialWorld: 'room',
      task: { trials, stateMachine: { initial: 'run', states: { run: { entry: [{ trial: 'start' }] } } } }
    }))
    const trials = { seed: 5, factors: { side: { balancedShuffle: ['left', 'right'] } }, blocks: [{ id: 'all', trials: 50 }] }
    const stand = standInRuntime(), { run, scenes, page, pageOf } = await start({ startRuntime: stand.startRuntime })
    /** Of the page that shows it, and what the control window knows */
    async function seeds() {
      const answer = run({ design }), n = stand.runtimes.length
      await until(() => stand.runtimes.length > n)
      const runtime = stand.runtimes.at(-1)!
      runtime.listens()
      runtime.comesTo('armed')
      await until(() => scenes().some(({ isGone }) => !isGone))
      const { v1 } = await pageOf(scenes().find(({ isGone }) => !isGone)!).getSceneConfig!(), shown = await page.shownScene!()
      runtime.isOver('enough')
      runtime.exits()
      await answer
      return [v1.seed, shown.design.seed]
    }
    save({ ...trials, seedPerSession: true })
    const [first, second] = [await seeds(), await seeds()]
    for (const [own, shown] of [first, second]) {
      expect(shown).toBe(own)
      expect(own).toSatisfy((seed: number) => Number.isInteger(seed) && seed > 0 && seed < 1e8)
    }
    expect(first[0]).not.toBe(second[0])
    save(trials)
    expect(await seeds()).toEqual([undefined, undefined])
  })

  it('what the operator has chosen for its start reaches its window and the control window', async () => {
    const stand = standInRuntime(), { run, scenes, page, pageOf } = await start({ startRuntime: stand.startRuntime })
    void run({ settings: { rewardMs: 55 } })
    await until(() => stand.runtimes.length)
    stand.runtimes[0]!.listens()
    stand.runtimes[0]!.comesTo('armed')
    await until(() => scenes().length)
    expect((await pageOf(scenes()[0]!).getSceneConfig!()).v1.settings).toEqual({ rewardMs: 55 })
    expect((await page.shownScene!()).design.settings).toEqual({ rewardMs: 55 })
  })

  it('a mistake that only the runtime has found in it ends the start', async () => {
    const { runtimes, startRuntime } = standInRuntime(), { run, scenes } = await start({ startRuntime }), answer = run()
    await until(() => runtimes.length)
    runtimes[0]!.listens({ problems: ['/motion/displayMode: missing'] })
    await until(() => runtimes[0]!.told.length)
    runtimes[0]!.isOver()
    runtimes[0]!.exits()
    expect([await answer, scenes()]).toEqual([{ isOpen: false, why: 'The rig file test-rig cannot be used. /motion/displayMode: missing.' }, []])
  })

  describe('what is said of the animal', () => {
    const ANIMAL = { id: "m12 'Zoë' 小鼠/a", sex: 'female', weight_g: 24.5 }, HANDED = () => path.join(dir, 'user data', 'handover')
    const read = (file: string | null) => JSON.parse(fs.readFileSync(file!, 'utf8'))
    async function given(subject: object | null) {
      const stand = standInRuntime(), program = await start({ startRuntime: stand.startRuntime }), answer = program.run({ subject })
      await until(() => stand.runtimes.length)
      return { ...program, answer, runtime: stand.runtimes[0]! }
    }

    it('goes to the runtime in a file that is gone once that has read it, and with it what this computer is', async () => {
      const { runtime, told } = await given(ANIMAL), { subjectFile, rigInfoFile } = runtime.options
      expect([read(subjectFile), path.dirname(subjectFile!)]).toEqual([ANIMAL, HANDED()])
      expect(read(rigInfoFile)).toMatchObject({
        schema: 'three-maze/rig-info@1', displays: [{ id: 1, primary: true, refresh_hz: 60 }, { id: 2 }], gpu: { devices: [{ vendor: 'NVIDIA', driver_version: '32.0' }], aux: { glRenderer: 'ANGLE' } },
        versions: { v8: process.versions.v8 }
      })
      // Lists of some kB say nothing of a session
      expect(fs.readFileSync(rigInfoFile!, 'utf8')).not.toContain('GL_A')
      runtime.listens()
      await until(() => told.at(-1))
      expect([fs.existsSync(HANDED()), told.at(-1)!.animal]).toEqual([false, ANIMAL.id])
      expect(logs.join('\n')).not.toMatch(/Zoë|24\.5/)
    })

    it('stays nowhere if the runtime never listens, or if the program has crashed before', async () => {
      const { runtime, answer } = await given(ANIMAL)
      expect(fs.existsSync(runtime.options.subjectFile!)).toBe(true)
      runtime.isOver('the rig runtime was not ready within 30 s')
      runtime.exits()
      expect([(await answer).isOpen, fs.existsSync(HANDED())]).toEqual([false, false])
      fs.mkdirSync(HANDED())
      fs.writeFileSync(path.join(HANDED(), 'subject.json'), '{}')
      await start({ rig: null })
      await until(() => !fs.existsSync(HANDED()))
    })

    it('is kept with those that have run once the session runs, and not before', async () => {
      const { runtime, answer, page } = await given(ANIMAL)
      await page.keepTypedAnimal!({ texts: { id: 'm12' } })
      runtime.listens()
      runtime.comesTo('armed')
      await settled()
      expect((await page.getAnimals!()).animals).toEqual([])
      runtime.comesTo('running')
      expect(await answer).toEqual(RAN)
      expect(await page.getAnimals!()).toEqual({ animals: [{ subject: ANIMAL, ranAt: expect.any(Number) }], typed: null })
    })

    it('stands once among those that have run, as it was described last, and no other page hears or changes it', async () => {
      const stand = standInRuntime(), { run, page, pageOf, scenes, told } = await start({ startRuntime: stand.startRuntime })
      const runs = async (subject: object) => {
        const answer = run({ subject }), n = stand.runtimes.length
        await until(() => stand.runtimes.length > n)
        const runtime = stand.runtimes.at(-1)!
        runtime.listens()
        runtime.comesTo('armed')
        runtime.comesTo('running')
        await answer
        const window = pageOf(scenes().find(({ isGone }) => !isGone)!)
        expect([await window.getAnimals!(), await window.keepTypedAnimal!({ day: 'x' })]).toEqual([null, false])
        runtime.isOver()
        runtime.exits()
        await until(() => told.at(-1) === null)
      }
      for (const subject of [ANIMAL, { id: 'm12' }, { ...ANIMAL, weight_g: 24.9 }]) await runs(subject)
      const { animals, typed } = await page.getAnimals!()
      expect([animals.map(({ subject }: { subject: object }) => subject), typed]).toEqual([[{ ...ANIMAL, weight_g: 24.9 }, { id: 'm12' }], null])
    })

    it('that cannot be handed over keeps the session from starting: its record would lack it', async () => {
      const { run } = await start({ startRuntime: () => { throw new Error('a runtime was started') } })
      vi.spyOn(fs.promises, 'writeFile').mockRejectedValue(Object.assign(new Error('x'), { code: 'ENOSPC' }))
      expect((await run({ subject: ANIMAL })).why).toMatch(/^The rig runtime could not be told which animal it is \(ENOSPC\)\. Is the disk full/)
      // Without an animal nothing of it is lost
      vi.restoreAllMocks()
    })

    it.each([[{ sex: 'female' }], [{ id: 7 }]])('has to say which one it is: %j', async (subject) => {
      const { run } = await start({ startRuntime: () => { throw new Error('a runtime was started') } })
      expect(await run({ subject })).toEqual({ isOpen: false, why: 'What was said of the animal does not say which one it is.' })
    })
  })

  describe('the screen of the animal', () => {
    it('is black before the window of the session goes, and stays so until the next one is seen', async () => {
      const { runtimes, runtime, answer, run, scenes, black, page, window } = await opened(), seen: Array<number | null> = []
      page.onBlackScreen!((id: number | null) => { seen.push(id) })
      window.painted()
      runtime.comesTo('running')
      await answer
      expect(black()).toBeNull()
      window.once('close', () => { logs.push(`black: ${black()?.isShown}`) })
      runtime.isOver()
      await until(() => window.isGone)
      runtime.exits()
      expect(logs).toContain('black: true')
      expect([black()!.getBounds(), black()!.options.focusable, black()!.sent]).toEqual([TWO[1]!.bounds, false, [['always on top', 'screen-saver']]])
      // It is no session, and no window of one
      expect([await page.shownScene!(), await page.getSceneWindowState!(), seen]).toEqual([null, { open: false }, [null, 2]])
      void run()
      await until(() => runtimes.length === 2)
      runtimes[1]!.listens()
      runtimes[1]!.comesTo('armed')
      await until(() => scenes().length === 2)
      expect(black()).not.toBeNull()
      scenes()[1]!.painted()
      await until(() => !black())
      expect(seen).toEqual([null, 2, null])
    })

    it('has nothing beside it: the results of the session wait until nothing of that is left, and come beside the black screen', async () => {
      const { runtime, answer, black, page, window, windows } = await opened(), results = () => windows.filter(({ url }) => url.endsWith('#/results'))
      window.painted()
      runtime.comesTo('running')
      await answer
      expect(await page.openResults!('given', { record: null, waterShutAt: null }, false)).toBe(true)
      runtime.isOver()
      await until(() => window.isGone)
      expect(results()).toEqual([])
      runtime.exits()
      await until(() => results().length)
      results()[0]!.painted()
      expect([results().length, results()[0]!.isVisible(), black() !== null]).toEqual([1, true, true])
      results()[0]!.setBounds(TWO[1]!.bounds) // somebody takes it there, where it would lie under the black
      await until(() => !black())
    })

    it.each([
      ['the operator gives it free', ({ page }: Program) => { void page.freeScreen!() }],
      ['the control window closes: nobody could, and the program would not end', ({ control }: Program) => { control.close() }],
      ['somebody brings the window of Look there, which would lie under it', async ({ page, windows }: Program) => {
        await page.openLook!({ name: 'Hallway04', aspect: 1, maze: { name: 'Hallway04', objects: [] } })
        windows.at(-1)!.painted()
        windows.at(-1)!.setBounds(TWO[1]!.bounds)
      }]
    ])('is black at once when its window is minimised, also if the start comes to nothing, until %s', async (_, free) => {
      const { runtime, window, answer, ...program } = await opened()
      window.minimize()
      await until(() => program.black()?.isShown)
      runtime.isOver('the stimulus window was minimised')
      runtime.exits()
      await answer
      expect(program.black()!.isShown).toBe(true)
      free(program as never)
      await until(() => !program.black())
    })
  })

  describe('a rehearsal', () => {
    const SIM = path.join(REPO_ROOT, 'rigs', 'sim.json')
    /** One whose window is open; the runtime does nothing by itself */
    async function rehearsed({ given = {}, ...options }: { given?: object } & Parameters<typeof start>[0] = {}) {
      const stand = standInRuntime(), program = await start({ startRuntime: stand.startRuntime, ...options }), answer = program.run({ rehearsal: true, ...given })
      await until(() => stand.runtimes.length)
      const runtime = stand.runtimes[0]!
      runtime.listens()
      runtime.comesTo('armed')
      await until(() => program.scenes().length)
      return { ...program, runtime, answer, window: program.scenes()[0]! }
    }

    it('has a runtime that is told that it is one, and the window of the stimulus, whose page knows it', async () => {
      const { runtime, answer, window, page, pageOf, told } = await rehearsed({ given: { settings: { rewardMs: 50 }, subject: { id: 'm12' } } })
      runtime.comesTo('running')
      expect(await answer).toEqual(RAN)
      expect(runtime.options).toMatchObject({ rehearsal: true, rig: path.join(dir, 'rig.json'), subjectFile: null, sessionId: expect.stringMatching(/_rig-test-rig(-\d+)?$/) })
      expect(await pageOf(window).getSceneConfig!()).toMatchObject({ v1: { rehearsal: true, settings: { rewardMs: 50 } } })
      expect(await page.shownScene!()).toMatchObject({ rehearsal: true, experimentFile: 'three-rooms.experiment.json', design: { settings: { rewardMs: 50 } } })
      expect(window.isFullScreen()).toBe(true)
      // Whatever somebody has said of an animal: there is none, and none has run
      expect([told.at(-1)!.animal, (await page.getAnimals!()).animals]).toEqual([null, []])
      // Another one does not begin beside it
      expect((await page.openScene!(ID, { design: ROOMS })).why).toBe('The window of a rehearsal is open already (three-rooms.experiment.json). Close it first.')
    })

    it('needs no rig file: without one, and with one that cannot be used, it has the simulated rig that ships, and the record says so', async () => {
      const none = await rehearsed({ rig: null })
      none.runtime.comesTo('running')
      expect([await none.answer, none.runtime.options.rig, none.runtime.notes]).toEqual([RAN, SIM, []])
      const rig = writeRig({ name: 'my rig' }), wrong = await rehearsed({ rig })
      wrong.runtime.comesTo('running')
      expect([await wrong.answer, wrong.runtime.options.rig, wrong.runtime.options.sessionId]).toEqual([RAN, SIM, expect.stringMatching(/_rig-sim(-\d+)?$/)])
      expect(wrong.runtime.notes).toEqual([`three-maze: ${rig} cannot be used, so this rehearsal has the simulated rig that comes with the program`])
    })

    it('leaves no black screen, whether it has run or not, and has nothing to do with one that is there', async () => {
      const { runtime, window, black, answer, run } = await rehearsed()
      window.painted()
      runtime.comesTo('running')
      await answer
      runtime.isOver()
      await until(() => window.isGone)
      runtime.exits()
      await settled()
      expect(black()).toBeNull()
      expect((await run({ rehearsal: true, design: path.join(dir, 'gone.experiment.json') })).why).toMatch(/^The experiment gone cannot run\. Its file is not there/)
    })

    it('opens beside the control window on a PC with one screen; that the two lie over each other is no news of it', async () => {
      const { window, control, page, runtime, answer } = await rehearsed({ screens: TWO.slice(0, 1) }), covered: unknown[] = []
      page.onStimulusCovered!((_: boolean, how: string | null) => covered.push(how))
      window.painted()
      runtime.comesTo('running')
      await answer
      control.setBounds({ x: 0, y: 0, width: 1920, height: 1040 })
      control.focus()
      expect([window.isFullScreen(), covered, runtime.notes]).toEqual([false, ['covered'], []])
    })

    it('ends with its window, as a session does', async () => {
      const { window, runtime, answer } = await rehearsed()
      window.close()
      expect(runtime.told[0]).toEqual(['abort', 'the stimulus window was closed'])
      runtime.isOver('the stimulus window was closed')
      runtime.exits()
      expect(await answer).toEqual({ isOpen: false, why: 'The stimulus window was closed.' })
    })
  })

  describe('a frame clock that has failed its self-test', () => {
    const WHY = 'the frame clock did not pass its self-test: 56.5 frames per second on a display of 60 Hz'
    /** A start whose session the runtime has ended because of the clock */
    async function failed(more: object = {}) {
      const stand = standInRuntime(), program = await start({ startRuntime: stand.startRuntime }), answer = program.run(more)
      const fail = async (n: number, why = WHY) => {
        await until(() => stand.runtimes.length === n)
        stand.runtimes[n - 1]!.isOver(why)
        stand.runtimes[n - 1]!.exits()
      }
      await fail(1)
      return { ...program, ...stand, answer, fail }
    }

    it('is asked about, and Enter does not run it', async () => {
      const { answer, asked, runtimes } = await failed()
      expect(await answer).toEqual({ isOpen: false, why: `${WHY.replace('the', 'The')}.` })
      expect(asked).toEqual([{
        title: 'three-maze', message: 'The frames of the stimulus do not keep time.', onEnter: 'Do not run',
        detail: expect.stringMatching(/^The frame clock did not pass .* 60 Hz\. The session has ended before its first sample\./)
      }])
      expect(runtimes.map(({ options }) => options.allowFailedClock)).toEqual([false])
    })

    it('runs all the same if the person says so, as a session of its own', async () => {
      const stand = standInRuntime(), { run, buttons, scenes } = await start({ startRuntime: stand.startRuntime })
      buttons.push('Run all the same')
      const answer = run()
      await until(() => stand.runtimes.length)
      stand.runtimes[0]!.isOver(WHY)
      stand.runtimes[0]!.exits()
      await until(() => stand.runtimes.length === 2)
      expect(stand.runtimes[1]!.options.allowFailedClock).toBe(true)
      stand.runtimes[1]!.listens()
      stand.runtimes[1]!.comesTo('armed')
      await until(() => scenes().length)
      stand.runtimes[1]!.comesTo('running')
      expect(await answer).toEqual(RAN)
    })

    it('is not asked about twice, nor if a person has said so before', async () => {
      const { answer, asked, runtimes } = await failed({ allowFailedClock: true })
      expect([(await answer).isOpen, asked, runtimes[0]!.options.allowFailedClock]).toEqual([false, [], true])
    })

    it('is not asked about if the page wants to say it itself', async () => {
      const { answer, asked, runtimes } = await failed({ allowFailedClock: false })
      expect(await answer).toEqual({ isOpen: false, why: `${WHY.replace('the', 'The')}.` })
      expect([asked, runtimes[0]!.options.allowFailedClock]).toEqual([[], false])
    })

    it.each([
      ['the self-test of the frame clock has given no result within 15 s: the window hardly draws any frames', 1],
      ['the scene has gone (1000: its window was closed or reloaded)', 0], ['arming failed: the device ball is silent', 0]
    ])('is told from other ends by the words of the runtime: %s', async (why, questions) => {
      // ... which are those: with others nobody would be asked any more
      if (questions) expect(fs.readFileSync(path.join(REPO_ROOT, 'threemaze', 'runtime', 'process.py'), 'utf8')).toContain(why.split(' 15 s')[0])
      const stand = standInRuntime(), { run, asked } = await start({ startRuntime: stand.startRuntime }), answer = run()
      await until(() => stand.runtimes.length)
      stand.runtimes[0]!.isOver(why)
      stand.runtimes[0]!.exits()
      expect([(await answer).isOpen, asked.length]).toEqual([false, questions])
    })

    it('the question goes with the program', async () => {
      const stand = standInRuntime(), { run, buttons, app, asked, quits } = await start({ startRuntime: stand.startRuntime })
      buttons.push(new Promise(() => {}))
      const answer = run()
      await until(() => stand.runtimes.length)
      stand.runtimes[0]!.isOver(WHY)
      stand.runtimes[0]!.exits()
      await until(() => asked.length)
      app.emit('before-quit', { preventDefault() {} })
      expect(await answer).toEqual({ isOpen: false, why: 'The program was closed.' })
      await until(() => quits())
    })
  })
})

// ---- with the rig runtime itself ----

const example = (name: string) => JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'protocol', 'v1', 'examples', `${name}.json`), 'utf8'))
const message = (type: string, data: object, id?: string) => JSON.stringify({ type, t: Math.round(performance.now() * 1000), ...(id && { id }), data })
const hello = (role: string, more: object) => message('hello', { protocol: 'three-maze/link', version: '1.0', role, client: { impl: 'three-maze-test', version: '0' }, ...more }, 'h1')

/**
 * The page of the stimulus window, as the rig runtime sees it (src/scenes/v1, src/motion): it joins the session, says that
 * its stimulus is ready and what became of its frame clock, and answers every sample with a pose. A window that closes tells why
 */
async function joinsAsScene(program: Program, clock: object = {}, shows?: string) {
  const shown = () => program.scenes().find(({ isGone }) => !isGone)
  await until(shown)
  const window = shown()!, { v1 } = await program.pageOf(window).getSceneConfig!(), link = new WebSocket(v1.link)
  const world = 'greyRoom', at = { epoch: 0, flags: 0 }, got = { samples: 0 }
  let frame = 0
  const drawn = () => message('render.report', { kind: 'frames', time_origin_us: 1, world, frames: Array.from({ length: 6 }, () => {
    const t_raf_us = 1_000_000 + ++frame * 16_667
    return { frame, t_raf_us, t_start_us: t_raf_us + 200, t_end_us: t_raf_us + 1400, seq: 0, t_dev_us: 0, ...at }
  }) })
  link.onopen = () => {
    link.send(hello('motion', { session: v1.session, versions: { electron: '44.7.0' } }))
    // It names the file that it shows by its hash, as the runtime names the copy in the folder
    const { data: ready } = example('render.report--ready'), sha256 = createHash('sha256').update(shows ?? v1.given.bytes).digest('hex')
    link.send(message('render.report', { ...ready, assets: [{ id: 'experiment', sha256 }, ...ready.assets] }))
    link.send(message('render.report', { ...example('render.report--clock').data, ...clock }))
  }
  link.onmessage = ({ data }) => {
    const { type, data: { samples, state } } = JSON.parse(String(data))
    const poses = samples?.map(({ seq, t_dev_us }: { seq: number, t_dev_us: number }) => ({ seq, epoch: 0, t_dev_us, x: 0, feet_y: 0, z: 0, yaw: 0, contact: false, airborne: false }))
    if (type === 'sample.batch') {
      link.send(message('pose.batch', { world, poses }))
      got.samples += samples.length
    }
    if (state === 'stopping') link.send(drawn())
  }
  let n = 0
  const beats = setInterval(() => {
    if (link.readyState !== WebSocket.OPEN) return
    link.send(message('heartbeat', { n: n++, epoch: 0 }))
    if (n % 5 === 0) link.send(drawn())
  }, 20)
  link.onclose = () => clearInterval(beats)
  window.once('close', () => { link.close(1000, 'its window was closed or reloaded') })
  return { window, v1, got }
}

describe.runIf(fs.existsSync(PYTHON))('with the rig runtime itself', () => {
  /** A session that runs */
  async function running(options: Parameters<typeof start>[0] = {}) {
    const program = await start(options), answer = program.run(), scene = await joinsAsScene(program)
    expect(await answer).toEqual(RAN)
    const runtime = program.told.at(-1)!
    return { ...program, ...scene, runtime, ended: () => until(() => program.told.at(-1) === null) }
  }
  const FAILED = { pass: false, median_hz: 56.5, warnings: ['rate_differs_from_display'] }

  it('the page of the window gets what runs, and the control window what it needs to watch it', async () => {
    const { page, v1, runtime, window, pageOf, ended } = await running(), text = fs.readFileSync(ROOMS)
    const design = { path: ROOMS, name: 'Three rooms', worlds: ['greyRoom', 'blueRoom', 'redRoom'], content: text.toString('utf8') }
    expect(v1).toEqual({
      link: runtime.url, session: runtime.sessionId, experiment: 'three-rooms.experiment.json', eyeHeight: 3.7, displayMode: 'smooth',
      given: { bytes: new Uint8Array(text), base: expect.stringMatching(/^maze:\/\/m[0-9a-f]{16}\/$/) }
    })
    expect(runtime).toEqual({
      url: expect.stringMatching(/^ws:\/\/127\.0\.0\.1:\d+$/), token: expect.stringMatching(/^[0-9a-f]{32}$/), experiment: 'three-rooms',
      sessionId: expect.stringMatching(/^ses-\d{8}T\d{6}_rig-test-rig(-\d+)?$/), folder: path.join(dir, 'data', runtime.sessionId), animal: null
    })
    expect(await page.shownScene!()).toEqual({
      id: ID, experimentFile: 'three-rooms.experiment.json', rehearsal: false, config: null, settings: null, basePath: v1.given.base,
      design: { ...design, basePath: v1.given.base, hash: expect.stringMatching(/^[0-9a-f]{64}$/), eyeHeight: 3.7 }, size: { width: 1920, height: 1080 }
    })
    expect([window.isFullScreen(), window.getBounds().x]).toEqual([true, 1920])
    // Nobody else hears of the runtime, whose token opens the valve
    const others: unknown[] = []
    for (const other of [pageOf(window), pageOf(undefined, { url: 'http://localhost:51730/' })]) other.onRuntime!((one: unknown) => { others.push(one) })
    page.closeStimulusWindow!('three-rooms')
    await ended()
    expect(others.filter(Boolean)).toEqual([])
    // What ran is in the folder of the session, byte for byte, so that it can be run again from there
    expect(fs.readFileSync(path.join(runtime.folder, 'experiment.json')).equals(text)).toBe(true)
    expect(logs.join('\n')).toContain(runtime.sessionId)
    expect(logs.join('\n')).not.toContain(runtime.token)
    expect(fs.readdirSync(runtime.folder, { recursive: true, encoding: 'utf8' }).filter((file) => {
      const full = path.join(runtime.folder, file)
      return fs.statSync(full).isFile() && fs.readFileSync(full, 'utf8').includes(runtime.token)
    })).toEqual([])
  })

  it('a rehearsal opens none of the devices that the rig file names, and says in its record that it was one', async () => {
    // The ball of v0.3 on a port that no computer has, and a valve on a card without its driver
    const real = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'example-v03-rig.json'), 'utf8'))
    const rig = writeRig({ ...real, name: 'test-rig', dataRoot: 'data', devices: { ...real.devices, ball: { ...real.devices.ball, port: 'COM250' } }, safety: { reward: { maxPulseMs: 200, minIntervalMs: 50, maxTotalMsPerSession: 60_000 } } })
    const program = await start({ rig }), answer = program.run({ rehearsal: true }), { got } = await joinsAsScene(program, { pass: false, median_hz: 56.5 })
    // The frame clock has failed: that is told, and stops no rehearsal
    expect(await answer).toEqual(RAN)
    await until(() => got.samples > 2)
    const { sessionId, folder } = program.told.at(-1)!
    expect(folder).toBe(path.join(dir, 'data', 'rehearsals', sessionId))
    await program.page.closeStimulusWindow!('three-rooms')
    const record = JSON.parse(fs.readFileSync(path.join(folder, 'session.json'), 'utf8'))
    expect(record).toMatchObject({
      rehearsal: true, status: 'complete', subject: null, rig: { name: 'test-rig', data_root: path.join(dir, 'data', 'rehearsals') },
      devices: { ball: { driver: 'simulated', profile: 'legacy-v0.3' }, valve: { driver: 'simulated' } }
    })
    expect(record.alarms.map(({ data }: { data: { code: string } }) => data.code)).toContain('frame_clock')
    expect(fs.readFileSync(path.join(folder, 'rig.json')).equals(fs.readFileSync(rig))).toBe(true)
    expect(program.black()).toBeNull()
  })

  it('the record has the animal as it was described, and what the program knows of this computer', async () => {
    const subject = { id: "m12 'Zoë' 小鼠/a", sex: 'female', birth: '2026-08-31', weight_g: 24.5, notes: 'left eye closed' }
    const program = await start(), answer = program.run({ subject }), { got } = await joinsAsScene(program)
    expect(await answer).toEqual(RAN)
    await until(() => got.samples > 2)
    const { sessionId, animal } = program.told.at(-1)!
    await program.page.closeStimulusWindow!('three-rooms')
    const { record } = recordOf(sessionId)
    expect([record.subject, animal]).toEqual([subject, subject.id])
    expect(record.rig_info).toMatchObject({ schema: 'three-maze/rig-info@1', displays: [{ id: 1 }, { id: 2 }], gpu: { devices: [{ vendor: 'NVIDIA' }] } })
    // What the page of this test does not say, and a dist hash only the rig mode has. All else is known, in a checkout
    expect(Object.keys(record.unknown).filter(name => !name.includes('git'))).toEqual(['motion', 'compiled', 'settings', 'build.kind', 'build.dist_sha256'])
    // Beside the record nothing of the animal is anywhere
    const written = fs.readdirSync(path.join(dir, 'data', sessionId), { recursive: true, withFileTypes: true }).filter(file => file.isFile() && file.name !== 'session.json')
    expect(written.length).toBeGreaterThan(8)
    expect(written.filter(({ parentPath, name }) => /Zoë|left eye/.test(fs.readFileSync(path.join(parentPath, name), 'utf8')))).toEqual([])
    expect(logs.join('\n')).not.toMatch(/Zoë|left eye|2026-08-31/)
  })

  it('a page of the control window that is loaded again finds the session', async () => {
    const { page, pageOf, runtime, ended } = await running(), again: unknown[] = []
    pageOf().onRuntime!((one: unknown) => { again.push(one) })
    await until(() => again.length)
    expect(again).toEqual([runtime])
    void page.closeStimulusWindow!('three-rooms')
    await ended()
  })

  it('an operator ends it over the link: the session is complete, and its window and its runtime go by themselves', async () => {
    const { runtime, window, ended, got } = await running(), answers: Array<{ type: string, data: { state?: string, reason?: string } }> = []
    await until(() => got.samples > 2)
    const link = new WebSocket(runtime.url)
    link.onopen = () => {
      link.send(hello('monitor', { operator_token: runtime.token }))
      link.send(message('command', { action: { endSession: {} } }, 'c1'))
    }
    link.onmessage = ({ data }) => { answers.push(JSON.parse(String(data))) }
    await ended()
    expect(window.isGone).toBe(true)
    expect(answers.map(({ type }) => type)).toContain('ack')
    expect(answers.filter(({ type }) => type === 'session.state').at(-1)!.data.state).toBe('complete')
    const { status, reasons, record, samples } = recordOf(runtime.sessionId)
    expect([status, reasons, record.alarms]).toEqual(['complete', [expect.stringMatching(/^an operator ended the session/)], []])
    expect(record.task.ref).toBe('three-rooms') // a scene that has opened another one would leave (protocol/v1/SPEC.md, C4)
    expect(samples).toBeGreaterThan(2)
  })

  it.each([
    ['closes its window from the page', ({ page }: Program) => page.closeStimulusWindow!('three-rooms'), 'the operator ended the session'],
    ['closes the control window', ({ page }: Program) => page.closeWindow!(), 'the control window was closed']
  ])('a person %s: it is complete, and the record says who it was', async (_, end, why) => {
    const program = await running()
    expect(await end(program)).toBe(true)
    expect([program.told.at(-1), program.window.isGone]).toEqual([null, true])
    const { status, reasons, record } = recordOf(program.runtime.sessionId)
    expect([status, reasons, record.alarms]).toEqual(['complete', [why], []])
  })

  it('the program quits: that waits until the session is complete', async () => {
    const { app, runtime, window, quits, ended } = await running()
    let isHeld = false
    app.emit('before-quit', { preventDefault: () => { isHeld = true } })
    expect([isHeld, quits()]).toEqual([true, 0])
    await ended()
    await until(() => quits())
    expect(window.isGone).toBe(true)
    expect(recordOf(runtime.sessionId)).toMatchObject({ status: 'complete', reasons: ['the program was closed'] })
    isHeld = false
    app.emit('before-quit', { preventDefault: () => { isHeld = true } }) // the backend of v0.3 has stopped by now, too
    await until(() => !isHeld)
  })

  it.each([
    ['minimised', ({ window }: { window: StandInWindow }) => window.minimize(), 'the stimulus window was minimised'],
    ['on a screen that goes', ({ screen }: Program) => screen.emit('display-removed', {}, TWO[1]), 'the screen of the stimulus has gone']
  ])('its window is %s: it is aborted, with that as the reason, and the window goes', async (_, lose, why) => {
    const program = await running()
    lose(program)
    await program.ended()
    expect(program.window.isGone).toBe(true)
    expect(recordOf(program.runtime.sessionId)).toMatchObject({ status: 'aborted', why })
  })

  it('its window is closed by hand: it is aborted, and nothing is left', async () => {
    const { window, runtime, ended, page } = await running()
    window.close()
    await ended()
    expect(recordOf(runtime.sessionId)).toMatchObject({ status: 'aborted', why: 'the stimulus window was closed' })
    expect(await page.getSceneWindowState!()).toEqual({ open: false })
  })

  it('its runtime is killed: the window goes, the page hears of it, and the next session marks the record', async () => {
    const program = await running(), { runtime, window, ended } = program
    process.kill(recordOf(runtime.sessionId).record.runtime.pid, 'SIGKILL')
    await ended()
    expect(window.isGone).toBe(true)
    expect(recordOf(runtime.sessionId).status).toBe('running')
    const answer = program.run()
    await joinsAsScene(program)
    expect(await answer).toEqual(RAN)
    const next = program.told.at(-1)!
    await program.page.closeStimulusWindow!('three-rooms')
    expect([recordOf(runtime.sessionId).status, recordOf(next.sessionId).record.crashed_sessions]).toEqual(['crashed', [runtime.sessionId]])
  })

  it('the frame clock fails: no sample is taken before a person says that it is to run all the same, and the record has it', async () => {
    const program = await start()
    program.buttons.push('Do not run', 'Run all the same')
    const first = program.run()
    await joinsAsScene(program, FAILED)
    expect(await first).toEqual({ isOpen: false, why: expect.stringMatching(/^The frame clock did not pass its self-test: 56\.5 frames per second on a display of 60 Hz/) })
    const second = program.run()
    const { window } = await joinsAsScene(program, FAILED)
    await until(() => window.isGone)
    await joinsAsScene(program, FAILED)
    expect(await second).toEqual(RAN)
    const [one, two, three] = program.told.filter(Boolean).map(runtime => recordOf(runtime!.sessionId))
    expect([one!.status, one!.samples, two!.status, two!.samples, three!.status]).toEqual(['aborted', 0, 'aborted', 0, 'running'])
    await program.page.closeStimulusWindow!('three-rooms')
    const { status, record } = recordOf(program.told.filter(Boolean).at(-1)!.sessionId)
    expect([status, record.alarms.map(({ reason }: { reason: string }) => reason)]).toEqual(['complete', [expect.stringMatching(/the launcher has allowed that/)]])
  })

  it('the window shows another version of the experiment than the folder has: no session, and the reason', async () => {
    const program = await start(), answer = program.run()
    await joinsAsScene(program, {}, 'another version')
    expect(await answer).toEqual({ isOpen: false, why: expect.stringMatching(/^The experiment file was changed while the session was being started/) })
    const { status, samples } = recordOf(program.told.find(Boolean)!.sessionId)
    expect([status, samples, program.told.at(-1)]).toEqual(['aborted', 0, null])
  })

  it('its page says at length what it cannot show: the beginning is in the record, and in the answer', async () => {
    const program = await start(), answer = program.run()
    await until(() => program.scenes().length)
    program.pageOf(program.scenes()[0]!).refuseScene!(`${'图片/'.repeat(1000)}wall.png could not be loaded`)
    const why = expect.stringMatching(/^the stimulus window cannot show the experiment: (图片\/){100}/i)
    expect(await answer).toEqual({ isOpen: false, why })
    expect(recordOf(program.told.find(Boolean)!.sessionId)).toMatchObject({ status: 'aborted', reasons: [why] })
  })

  it('the rig cannot be armed: no window opens, and the page has the reason', async () => {
    const taken = path.join(dir, 'a file')
    fs.writeFileSync(taken, '')
    const { run, scenes, told } = await start({ rig: writeRig({ dataRoot: 'a file/data' }) })
    const { isOpen, why } = await run()
    expect([isOpen, why.startsWith(`The data folder ${path.join(taken, 'data')} cannot be written: `), /Another one can be chosen on the page of the experiment, beside Data\.$/.test(why)], why).toEqual([false, true, true])
    expect([scenes(), told.at(-1)]).toEqual([[], null])
  })

  it('its data go into the folder that is chosen for this computer, and the record has that of the file, too', async () => {
    const taken = path.join(dir, 'a file')
    fs.writeFileSync(taken, '')
    const program = await start({ rig: writeRig({ dataRoot: 'a file/data' }) })
    program.answers.push(path.join(dir, 'data'))
    expect((await program.page.chooseDataFolder!()).isDone).toBe(true)
    await program.page.chooseForRig!('ballPort', 'COM12') // which a simulated ball has not
    const answer = program.run()
    await joinsAsScene(program)
    expect(await answer).toEqual(RAN)
    const { sessionId, folder } = program.told.at(-1)!
    await program.page.closeStimulusWindow!('three-rooms')
    expect(folder).toBe(path.join(dir, 'data', sessionId))
    const { record } = recordOf(sessionId)
    expect(record.rig).toMatchObject({ data_root: path.join(dir, 'data'), replaced: [{ pointer: '/dataRoot', file: 'a file/data', value: path.join(dir, 'data') }] })
  })

  it('a rig file that was changed since somebody looked at it is judged by the runtime', async () => {
    const program = await start(), rig = path.join(dir, 'rig.json'), { size, mtime } = fs.statSync(rig)
    const text = fs.readFileSync(rig, 'utf8').replace('"version":1', '"version":2')
    fs.writeFileSync(rig, text)
    fs.utimesSync(rig, mtime, mtime)
    expect(fs.statSync(rig).size).toBe(size)
    expect((await program.run()).why).toMatch(/\/version: 1 was expected/)
    expect(program.scenes()).toEqual([])
  })
})

// The control window (src/control/) against the backend (backend/src/main.py) with the simulated rig of the end-to-end bench (test/e2e/sim) in
// place of the ball, the valve and the data disk. The other tests of the window, and its states in test/control, use stand-ins for the
// backend, which cannot tell when the two ends no longer agree: so the one of the states is held to the backend here, too.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SessionEvent, SessionStatus } from '../../../src/console/sessionLink.js'
import { createControl } from '../../../src/control/control.ts'
import { MinimalBackendClient } from '../../../src/services/MinimalBackendClient.js'
import { useSessionStore } from '../../../src/stores/session.js'
import { experiments } from '../../control/standIn/experiments.ts'
import { createSession } from '../../control/standIn/session.ts'
import type { SessionOptions } from '../../control/standIn/session.ts'
import { REPO_ROOT } from '../repositoryFiles.ts'

const PYTHON = path.join(REPO_ROOT, '.venv', 'Scripts', 'python.exe') // which npm ci creates, on Windows only
const BACKEND = `import asyncio, sys
from backend.src.main import BackendServer
asyncio.run(BackendServer("localhost", int(sys.argv[1])).start())`
const TOKEN = 'the token of this test', FILE = 'hallway04_experiment.py'

const freePort = () => new Promise<number>((resolve) => {
  const server = createServer().listen(0, 'localhost', () => {
    const { port } = server.address() as AddressInfo
    server.close(() => resolve(port))
  })
})
const until = (condition: () => unknown) => vi.waitFor(() => { if (!condition()) throw new Error('not yet') }, { timeout: 30_000, interval: 10 })

describe.skipIf(!existsSync(PYTHON))('the control window and the backend', () => {
  let folder: string, port: number, stopped: Promise<void>, backend: ReturnType<typeof spawn>, stimulus: MinimalBackendClient | null = null
  /** What the stimulus window was told to show */
  const blanks: boolean[] = []

  /** In the place of the stimulus window: it moves the player with each sample, as PythonCustomScene.vue does */
  async function openStimulus(experiment: { filename: string, rehearsal?: boolean } = { filename: FILE }): Promise<{ isOpen: boolean, why: string }> {
    const window = stimulus = new MinimalBackendClient(`ws://localhost:${port}`), player = { x: 0, y: 0.5, z: 0, theta: 0 }
    window.on('serial_data', ({ seq, velocity }: { seq: number, velocity: { x: number, z: number } }) => {
      player.x += velocity.x * 0.05
      player.z += velocity.z * 0.05
      window.send('position_update', { seq, ...player })
    })
    window.on('position_confirm', ({ action, x, y, z, theta }: typeof player & { action: string }) => { if (action === 'set') Object.assign(player, { x, y, z, theta }) })
    window.on('display', ({ blank }: { blank: boolean }) => { blanks.push(blank) })
    await window.connect()
    window.request('experiment_register', { ...experiment, config: {} }, 30_000).catch(() => {}) // the start may be cancelled
    return { isOpen: true, why: '' }
  }
  async function closeStimulus(): Promise<boolean> {
    const window = stimulus
    stimulus = null
    await window?.disconnect()
    return window !== null
  }

  beforeAll(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'three-maze-control-'))
    port = await freePort()
    backend = spawn(PYTHON, ['-c', BACKEND, String(port)], {
      cwd: REPO_ROOT, windowsHide: true,
      env: {
        ...process.env, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: path.join(REPO_ROOT, 'test', 'e2e', 'sim'), THREEMAZE_PARENT_PIPE: '1', THREEMAZE_OPERATOR_TOKEN: TOKEN,
        THREEMAZE_SIM: '1', THREEMAZE_SIM_DIR: folder, THREEMAZE_SIM_SPEED: '1',
      },
    })
    let log = ''
    for (const stream of [backend.stdout!, backend.stderr!]) stream.on('data', (chunk) => { log += chunk })
    stopped = new Promise(resolve => backend.on('exit', () => resolve()))
    await until(() => log.includes('WebSocket server ready') || backend.exitCode !== null)
    expect(log).toContain('WebSocket server ready')
  }, 60_000)
  afterAll(async () => {
    vi.unstubAllGlobals()
    backend.stdin!.end('shutdown')
    await stopped
    rmSync(folder, { recursive: true, force: true })
  }, 60_000)
  beforeEach(() => {
    vi.stubGlobal('window', Object.assign(new EventTarget(), { electron: { getWsPort: async () => port, getOperatorToken: async () => TOKEN, closeStimulusWindow: closeStimulus } }))
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    vi.stubGlobal('document', { querySelector: () => null })
    vi.stubGlobal('CSS', { escape: (text: string) => text })
    vi.stubGlobal('HTMLInputElement', class {})
    setActivePinia(createPinia())
    blanks.length = 0
  })

  it('go through a session together, from Run to its record', async () => {
    const scope = effectScope(), control = scope.run(createControl)!, { session, store, voice, view, steps, rest } = control, file = vi.spyOn(rest, 'file')
    const run = () => void control.start({ entry: 'hallway04', experiment: FILE, maze: 'Hallway04', rehearsal: false, settings: [], open: () => openStimulus() })
    const runs = () => until(() => session.value?.state === 'running' && session.value.status.samples.ageMs !== null)
    store.connect()
    await until(() => control.isConnected.value)
    run()
    expect(voice.value.text).toBe('Starting')
    await runs()
    expect([voice.value.text, session.value!.askedAt !== null, session.value!.knowsAll]).toEqual(['Running', true, true])

    await steps.water()
    expect(view.outcomes.water).toMatchObject({ tone: 'good', text: '70 ms given' })
    // P, and S at once; then P again: the animal sees the maze before it goes on
    void steps.pause()
    await steps.black()
    await until(() => session.value!.status.blank)
    expect(voice.value.text).toMatch(/^Paused/)
    await steps.pause()
    await until(() => !session.value!.status.frozen)
    expect([session.value!.status.blank, blanks, voice.value.text]).toEqual([false, [true, false], 'Running'])

    view.note = 'Went well'
    control.askEnd()
    await control.end()
    expect([voice.value.text, control.isOn.value, session.value!.endedBy, stimulus]).toEqual(['Ended', false, 'operator', null])
    expect([session.value!.pauses.length, session.value!.events.find(({ kind }) => kind === 'note')?.text]).toEqual([1, 'Went well'])
    expect(file).toHaveBeenLastCalledWith(session.value!.status.sessionId, null)

    // One that is cancelled while it starts stays off the page, and the next one begins
    run()
    await until(() => store.state === 'starting')
    const cancelled = store.status!.sessionId
    await control.cancel()
    expect([session.value, voice.value.text]).toEqual([null, 'Start cancelled'])
    run()
    await until(() => session.value?.status.sessionId && session.value.status.sessionId !== cancelled)
    await runs()
    expect([session.value!.askedAt !== null, file.mock.calls.length]).toEqual([true, 1])

    // Somebody closes the stimulus
    await closeStimulus()
    await until(() => session.value?.state === 'ended')
    expect([voice.value.tone, voice.value.text]).toEqual(['bad', expect.stringMatching(/^Ended by itself at/)])
    expect(file).toHaveBeenLastCalledWith(session.value!.status.sessionId, { tone: 'bad', text: 'ended by itself' })
    scope.stop()
    await store.disconnect()
  }, 90_000)

  const maze = { objects: [{ geometry: { type: 'box', width: 60, height: 1, depth: 300 }, position: { x: 0, y: -0.5, z: 0 }, physics: { enabled: true } }] }
  const pretend = (more: Partial<SessionOptions> = {}) => createSession({ experiment: { ...experiments()[0]!, actions: [] }, maze, askedAt: Date.now(), ...more })

  it('leave a session as its stand-in does, after every step', async () => {
    const SCRIPT: Array<[action: string, args?: Record<string, unknown>]> = [
      ['freeze', { on: true }], ['display', { blank: true }], ['freeze', { on: false }], ['display', { blank: false }], ['reward'], ['teleport', { to: 'start' }], ['set', { name: 'TRIAL_END_Y', value: 60 }], ['note', { text: 'Spout' }], ['mark'],
    ]
    const looks = ({ state, maze, port, frozen, blank, manualRewards, settings, steps }: SessionStatus) => ({ state, maze, port, frozen, blank, manualRewards, waits: settings.map(({ waiting }) => waiting), steps })
    const tells = ({ kind, action, on, blank, to, text, name, value, manual, cause }: SessionEvent) => ({ kind, action, on, blank, to, text, name, value, manual, cause })

    const store = useSessionStore(), real: unknown[] = []
    store.connect()
    await until(() => store.link.state === 'observing')
    await openStimulus()
    await until(() => store.state === 'starting')
    real.push(looks(store.status!))
    await until(() => store.state === 'running' && store.status!.samples.ageMs !== null)
    for (const [action, args] of SCRIPT) {
      const before = store.status
      expect((await store.step(action, args)).outcome).toBe('done')
      await until(() => store.status !== before)
      real.push(looks(store.status!))
    }
    // What it does not do, and why. The page would not even ask for most of it
    const REFUSED: Array<[action: string, args?: Record<string, unknown>]> = [
      ['teleport', { to: 'start', trial: 99 }], ['set', { name: 'TRIAL_END_Y', value: 500 }], ['set', { name: 'NOTHING', value: 1 }], ['run', { name: 'nothing' }], ['nothing'], ['note', { text: ' ' }], ['note', { text: 'x'.repeat(1001) }],
    ], other = pretend({ askedAt: Date.now() - 4000 }), observer = new MinimalBackendClient(`ws://localhost:${port}`)
    await observer.connect()
    await observer.request('observe', { token: TOKEN })
    other.advanceTo(Date.now())
    for (const [action, args = {}] of REFUSED) {
      const words = await observer.request('operator', { ...args, action }).then(() => 'done', ({ message }) => message)
      expect(other.step(action, args, Date.now()).words).toBe(words)
    }
    await observer.disconnect()
    await store.step('endSession')
    await store.disconnect()

    // Before the first trial has ended
    const askedAt = Date.now(), at = (step: number) => 3.5 + 0.6 * step
    const standIn = pretend({ askedAt, endsAt: at(SCRIPT.length), script: SCRIPT.map(([action, args], i) => [at(i), action, args] as const) })
    const events: SessionEvent[] = [], pretended = [0.5, ...SCRIPT.map((_, i) => at(i) + 0.3)].map((seconds) => {
      const now = askedAt + 1000 * seconds
      events.push(...standIn.advanceTo(now).events)
      return looks(standIn.statusAt(now))
    })
    events.push(...standIn.advanceTo(askedAt + 1000 * (at(SCRIPT.length) + 1)).events)
    expect(pretended).toEqual(real)
    const byHand = (all: readonly SessionEvent[]) => all.filter(({ kind, manual, cause }) => ['operator', 'note', 'mark'].includes(kind) || manual || cause === 'operator').map(tells)
    expect(byHand(events)).toEqual(byHand([...store.events].reverse()))
  }, 60_000)

  it('begin a session as its stand-in does, one that fails and one whose window is closed too soon among them', async () => {
    const looks = ({ state, maze, rehearsal, driver, endedBy, window: { connected } }: SessionStatus) => ({ state, maze, rehearsal, driver, endedBy, connected })
    const store = useSessionStore(), real: unknown[] = [], known = () => until(() => store.status?.maze)
    store.connect()
    await until(() => store.link.state === 'observing')
    // A rehearsal, which is known for one only once its file has been loaded. Before that the backend tells nothing
    await openStimulus({ filename: FILE, rehearsal: true })
    await until(() => store.state === 'starting')
    real.push(looks(store.status!))
    await known()
    real.push(looks(store.status!))
    await closeStimulus()
    await until(() => store.state === 'ended' && !store.status!.window.connected)
    real.push(looks(store.status!), store.events.map(({ kind }) => kind))
    await openStimulus({ filename: 'nothing.py', rehearsal: true })
    await until(() => store.state === 'failed')
    real.push(looks(store.status!))
    await closeStimulus()
    await store.disconnect()

    const askedAt = Date.now() - 1500, closes = pretend({ askedAt, rehearsal: 'keys' }), fails = pretend({ askedAt, rehearsal: 'keys', faults: { fails: { after: 0.5, error: 'Experiment file not found: nothing.py', isUnread: true } } })
    const look = (one: typeof closes, ms: number) => { const { events } = one.advanceTo(askedAt + ms); return [looks(one.statusAt(askedAt + ms)), events.map(({ kind }) => kind)] }
    const [asked] = look(closes, 400), [loaded] = look(closes, 1200)
    closes.close()
    expect([asked, loaded, ...look(closes, 1500), look(fails, 1500)[0]]).toEqual(real)
  }, 60_000)
})

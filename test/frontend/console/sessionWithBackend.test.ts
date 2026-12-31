// The control window's store of a session (src/stores/session.js) against the backend (backend/src/main.py)
// with the simulated rig of the end-to-end bench (test/e2e/sim) in place of the ball, the valve and the
// data disk. The other tests of the store use a stand-in for the backend, which cannot tell when the two ends
// of the link no longer agree.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MinimalBackendClient } from '../../../src/services/MinimalBackendClient.js'
import { useSessionStore } from '../../../src/stores/session.js'
import { analyzeFrameClock } from '../../../src/utils/frameClock.js'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
// The simulated rig models a Windows PC, and the backend needs the Python environment that npm ci creates
const PYTHON = path.join(REPO_ROOT, '.venv', 'Scripts', 'python.exe')
const START = `import asyncio, sys
from backend.src.main import BackendServer
asyncio.run(BackendServer("localhost", int(sys.argv[1])).start())`
const TOKEN = 'the token of this test'

const freePort = () => new Promise<number>((resolve) => {
  const server = createServer().listen(0, 'localhost', () => {
    const { port } = server.address() as AddressInfo
    server.close(() => resolve(port))
  })
})
const until = (condition: () => unknown) =>
  vi.waitFor(() => { if (!condition()) throw new Error('not yet') }, { timeout: 30_000, interval: 10 })

/** A stand-in for the stimulus window: it moves the player with each sample, as PythonCustomScene.vue does */
async function openStimulus(port: number, filename: string, { rehearsal = false, settings = {} } = {}) {
  const window = new MinimalBackendClient(`ws://localhost:${port}`)
  const player = { x: 0, y: 0.5, z: 0, theta: 0 }
  const blanks: boolean[] = []
  window.on('serial_data', ({ seq, velocity, deltaTheta }: { seq: number, velocity: { x: number, z: number }, deltaTheta: number }) => {
    player.x += velocity.x * 0.05
    player.z += velocity.z * 0.05
    player.theta += deltaTheta
    window.send('position_update', { seq, ...player })
  })
  window.on('position_confirm', ({ action, x, y, z, theta }: typeof player & { action: string }) => {
    if (action === 'set') Object.assign(player, { x, y, z, theta })
  })
  window.on('display', ({ blank }: { blank: boolean }) => { blanks.push(blank) })
  await window.connect()
  await window.request('experiment_register', { filename, config: { settings }, rehearsal }, 30_000).catch(() => {})
  /** What it reports of 300 frames, each so many refreshes of its display after the last */
  function reportFrames(refreshes: number) {
    const { issues, ...details } = analyzeFrameClock(Array(300).fill(refreshes * 1000 / 60)) as { issues: Array<{ kind: string, text: string }> }
    window.send('renderer_status', {
      level: 'warning', kinds: issues.map(({ kind }) => kind), message: issues.map(({ text }) => text).join(' | '), details: { ...details, displayHz: 60 }
    })
  }
  const reportPicture = (picture: 'lost' | 'shown') => window.send('renderer_status', { picture })
  return { blanks, reportFrames, reportPicture, close: () => window.disconnect() }
}

describe.skipIf(!existsSync(PYTHON))('the store of a session and the backend', () => {
  let folder: string, port: number, stopped: Promise<void>, backend: ReturnType<typeof spawn>
  beforeAll(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'three-maze-session-'))
    port = await freePort()
    backend = spawn(PYTHON, ['-c', START, String(port)], {
      cwd: REPO_ROOT,
      windowsHide: true,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: '1',
        PYTHONDONTWRITEBYTECODE: '1',
        PYTHONPATH: path.join(REPO_ROOT, 'test', 'e2e', 'sim'),
        THREEMAZE_PARENT_PIPE: '1',
        THREEMAZE_SIM: '1',
        THREEMAZE_SIM_DIR: folder,
        THREEMAZE_SIM_SPEED: '3', // a trial takes 2 s
        THREEMAZE_OPERATOR_TOKEN: TOKEN
      }
    })
    let log = ''
    for (const stream of [backend.stdout!, backend.stderr!]) stream.on('data', (chunk) => { log += chunk })
    stopped = new Promise(resolve => backend.on('exit', () => resolve()))
    await until(() => log.includes('WebSocket server ready') || backend.exitCode !== null)
    expect(log).toContain('WebSocket server ready')
  }, 60_000)
  afterAll(async () => {
    backend.stdin!.end('shutdown')
    await stopped
    rmSync(folder, { recursive: true, force: true })
  }, 60_000)

  const closed = vi.fn(async (_: string) => true)
  const sockets: WebSocket[] = []
  const Socket = WebSocket
  beforeEach(() => {
    vi.stubGlobal('WebSocket', class extends Socket {
      constructor(url: string) {
        super(url)
        sockets.push(this)
      }
    })
    vi.stubGlobal('window', { electron: { getWsPort: async () => port, getOperatorToken: async () => TOKEN, closeStimulusWindow: closed } })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  /** The store of a control window of its own */
  function openConsole() {
    setActivePinia(createPinia())
    const session = useSessionStore()
    session.connect()
    return session
  }

  it('show a session with its trials, and do every step', async () => {
    const session = openConsole()
    await until(() => session.link.state === 'observing')
    const [socket] = sockets
    const { description: rig } = await session.describe()
    expect([rig!.experiment, Array.isArray(rig!.ports), rig!.warnings]).toEqual([null, true, []])
    // What a start will give
    const { description, words } = await session.describe('hallway04_experiment.py')
    expect([words, description]).toMatchObject(['', {
      experiment: 'hallway04_experiment.py', maze: 'Hallway04', start: { x: 0, z: 0, heading: 0 }, port: 'COM3', output: 'Dev1/ao0',
      reward: { ms: 70, variable: false }, actions: [], folder: { path: 'D:\\three-maze-data' }, rehearsal: { available: true }, warnings: []
    }])
    const states: string[] = []
    const stimulus = openStimulus(port, 'hallway04_experiment.py')
    await until(() => { if (states.at(-1) !== session.state) states.push(session.state); return session.state === 'running' })
    expect(states.slice(-2)).toEqual(['starting', 'running'])
    expect(session.status).toMatchObject({ experiment: 'hallway04_experiment.py', maze: 'Hallway04', trials: 0, port: 'COM3', valve: { available: true } })
    expect(session.status!.settings).toEqual(description!.settings)
    expect(await session.describe('hallway04_experiment.py')).toEqual({ description: null, words: expect.stringMatching(/^A session or a rehearsal is running/) })

    // The first trial: 70 cm ahead, water, and back to the start
    await until(() => session.track.position?.[5] === 2)
    expect(session.trials).toMatchObject([{ number: 1, rewarded: true, waterMs: 70, manualMs: 0, returns: 0 }])
    const { path: way, durationS } = session.trials[0]!
    expect([way.length < 10, Math.abs(way[0]![2]) < 10, Math.abs(way.at(-1)![2]) >= 70, durationS! > 1]).toEqual([true, true, true, true])
    expect([session.trial!.number, session.track.rewards.length]).toEqual([2, 1])
    expect(session.track.speed.at(-1)!.speed).toBeGreaterThan(10)

    // Half of the frames are late: the clock of the stimulus window does not count them, the backend does
    const { blanks, reportFrames, reportPicture } = await stimulus
    reportFrames(2)
    await until(() => session.status!.window.lateFrames === 300)
    expect(session.status!.window).toMatchObject({ fps: 30, warnings: [expect.stringContaining('Frames run at 30.0 Hz')] })

    // Its picture is gone for a while
    reportPicture('lost')
    await until(() => session.status!.window.picture === 'lost')
    expect(session.events[0]).toMatchObject({ kind: 'warning', code: 'PICTURE_LOST', text: expect.stringMatching(/^The stimulus has lost its picture/) })
    reportPicture('shown')
    await until(() => session.status!.window.picture === 'shown')

    // Every step that this experiment offers, and what it says to one that it refuses
    expect(session.whyNot).toMatchObject({ reward: '', teleport: '', freeze: '', display: '', set: '', note: '', mark: '', endSession: '', run: 'This experiment does not offer it' })
    const outcome = async (action: string, args?: object) => { const { outcome, words } = await session.step(action, args); return words || outcome }
    expect(await outcome('freeze', { on: true })).toBe('done')
    expect(await outcome('teleport', { to: 'start' })).toBe('done')
    await until(() => session.status!.frozen && session.trial!.returns === 1)
    expect(await outcome('reward', { ms: 40 })).toBe('done')
    expect(await outcome('reward')).toMatch(/At most two rewards a second/)
    expect(session.trial).toMatchObject({ number: 2, waterMs: 0, manualMs: 40 })
    expect(await outcome('set', { name: 'WATER_DURATION_MS', value: 100 })).toBe('done')
    expect(await outcome('set', { name: 'WATER_DURATION_MS', value: 100_000 })).toMatch(/from \d+ to \d+ ms, not 100000/)
    for (const blank of [true, false]) expect(await outcome('display', { blank })).toBe('done')
    expect([await outcome('note', { text: '\u8d70\u5f97\u5f88\u597d' }), await outcome('mark')]).toEqual(['done', 'done'])
    await until(() => session.status!.settings.some(({ name, waiting }) => name === 'WATER_DURATION_MS' && waiting === 100))
    expect([blanks, session.status!.manualRewards]).toEqual([[true, false], 1])

    // A second control window, opened now, knows the same
    const other = openConsole()
    await until(() => other.state === 'running')
    expect(other.events).toEqual(session.events)
    expect(other.trials).toMatchObject([{ number: 1, rewarded: true, waterMs: 70 }])
    await other.disconnect()

    // The connection breaks before the answer to a reward has come. Its event tells it on the next one
    await new Promise(resolve => setTimeout(resolve, 500)) // since the last reward
    const cut = session.step('reward', { ms: 300 })
    socket!.close()
    expect(await cut).toMatchObject({ outcome: 'unknown', words: expect.stringMatching(/^The connection broke/) })
    expect(session.steps[0]).toMatchObject({ action: 'reward', outcome: 'unknown' })
    await until(() => session.steps[0]!.outcome !== 'unknown')
    expect(session.steps[0]).toMatchObject({ outcome: 'done', words: '', result: { ms: 300, n: 2 } })

    // The end
    const { outcome: ended, result } = await session.step('endSession')
    expect([ended, result.summary.numRewards, session.state, session.events[0]!.kind]).toEqual(['done', 1, 'ended', 'end'])
    expect(session.status).toMatchObject({ rewards: 1, manualRewards: 2, waterMs: 410, endedBy: 'operator' })
    expect(closed.mock.calls).toEqual([['hallway04_experiment.py']])
    expect(session.whyNot.reward).toBe('The session is over')
    const files = readdirSync(path.join(folder, 'three-maze-data'))
    expect(files).toContain(path.win32.basename(session.status!.dataFile!))
    const steps = readFileSync(path.join(folder, 'three-maze-data', path.win32.basename(session.status!.operatorFile!)), 'utf8')
    expect(steps.split('\n').slice(0, -1).map(line => JSON.parse(line).action)).toEqual(
      ['freeze', 'teleport', 'reward', 'reward', 'set', 'set', 'display', 'display', 'note', 'mark', 'reward', 'endSession'])
    await (await stimulus).close()
    await session.disconnect()
  }, 60_000)

  it('rehearse an experiment, moved by the walker and by keys', async () => {
    const session = openConsole()
    const stimulus = await openStimulus(port, 'hallway04_experiment.py', { rehearsal: true, settings: { WATER_DURATION_MS: 120 } })
    await until(() => session.state === 'running')
    expect(session.status).toMatchObject({ rehearsal: true, driver: null })
    expect(session.status!.settings.map(({ value }) => value)).toEqual([120, 70]) // the first by the operator, the other by the file
    expect(await session.walk(true)).toEqual({ outcome: 'done', words: '' })
    await until(() => session.status!.driver === 'walker' && session.trials.length) // which it has run to its end
    // Again and again, as keys do that are held: a message counts for half a second, and a status can come after that
    await until(() => { session.drive({ turn: 1 }); return session.status!.driver === 'keys' })
    expect(await session.walk(false)).toEqual({ outcome: 'done', words: '' })
    await stimulus.close()
    await until(() => session.state === 'ended')
    expect(session.status!.endedBy).toBe('window')
    expect(await session.walk(true)).toEqual({ outcome: 'refused', words: 'No rehearsal is running, and in a session only the animal rolls the ball' })
    await session.disconnect()
  }, 60_000)

  it('say why a session does not start, and that a wrong token is refused', async () => {
    const session = openConsole()
    const stimulus = await openStimulus(port, 'no_such_experiment.py')
    await until(() => session.state === 'failed')
    expect(session.status!.error).toBe('Experiment file not found: no_such_experiment.py')
    expect(await session.describe('no_such_experiment.py')).toEqual({ description: null, words: session.status!.error })
    expect(session.events[0]).toMatchObject({ kind: 'failed', error: session.status!.error })
    await stimulus.close()
    const refused = await openStimulus(port, 'hallway04_experiment.py', { settings: { WATER_DURATION_MS: 5000 } })
    await until(() => session.status!.experiment === 'hallway04_experiment.py' && session.state === 'failed')
    expect(session.status!.error).toBe('It cannot begin with these settings. Reward: from 40 to 300 ms, not 5000')
    await refused.close()
    await session.disconnect()

    vi.stubGlobal('window', { electron: { getWsPort: async () => port, getOperatorToken: async () => 'another' } })
    const stranger = openConsole()
    await until(() => stranger.link.state === 'refused')
    expect([stranger.link.words, stranger.state]).toEqual(['The token is wrong', 'none'])
    await stranger.disconnect()
  }, 60_000)
})

// The port of the serial monitor (src/control/serial/port.ts) against the backend (backend/src/main.py), with the simulated rig of the
// end-to-end bench (test/e2e/sim) in the place of the device: the stand-ins of the other tests cannot tell when the two ends no longer agree.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, shallowRef } from 'vue'
import { createControl } from '../../../src/control/control.ts'
import { USUAL, useSerialPort } from '../../../src/control/serial/port.ts'
import { MinimalBackendClient } from '../../../src/services/MinimalBackendClient.js'
import { REPO_ROOT } from '../repositoryFiles.ts'

vi.mock('../../../src/control/rest/rest.ts', () => ({ createRest: () => ({ chosen: shallowRef(null), look: shallowRef(null), entryOf: () => null, file: async () => {}, animal: { typed: { isNobody: false, values: {} } }, sessions: { recordOf: () => null }, startOf: () => null, nameOf: () => '', mazeOf: () => null, drawingOf: () => null, worldOf: () => '', rig: { now: shallowRef(null) } }) }))

// The simulated rig models a Windows PC, and the backend needs the Python environment that npm ci creates
const PYTHON = path.join(REPO_ROOT, '.venv', 'Scripts', 'python.exe'), TOKEN = 'the token of this test'
const BACKEND = `import asyncio, sys
from threemaze_sim import runtime
runtime.settings.sim_dir  # an error without the simulated rig, so that no test opens a real port
from backend.src.main import BackendServer
asyncio.run(BackendServer("localhost", int(sys.argv[1])).start())`

const freePort = () => new Promise<number>((resolve) => {
  const server = createServer().listen(0, 'localhost', () => {
    const { port } = server.address() as AddressInfo
    server.close(() => resolve(port))
  })
})
const until = (condition: () => unknown) => vi.waitFor(() => { if (!condition()) throw new Error('not yet') }, { timeout: 30_000, interval: 10 })
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

/** The connections of the pages */
const sockets: WebSocket[] = []
/** Node's, but as in a browser `close` follows when a connection fails */
class BrowserSocket extends WebSocket {
  constructor(url: string) {
    super(url)
    sockets.push(this)
    this.addEventListener('error', () => { if (this.readyState === WebSocket.CONNECTING) this.dispatchEvent(new Event('close')) })
  }
}

describe.skipIf(!existsSync(PYTHON))('the serial monitor and the backend', () => {
  let folder: string, address: number
  const running: Array<{ stop(): Promise<void> }> = []
  beforeEach(async () => {
    folder = mkdtempSync(path.join(tmpdir(), 'three-maze-serial-'))
    address = await freePort()
    vi.stubGlobal('window', { electron: { getWsPort: async () => address, getOperatorToken: async () => TOKEN } })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    vi.stubGlobal('document', { querySelector: () => null })
    vi.stubGlobal('CSS', { escape: (text: string) => text })
    vi.stubGlobal('HTMLInputElement', class {})
    vi.stubGlobal('WebSocket', BrowserSocket)
    vi.spyOn(console, 'error').mockImplementation(() => {}) // the client says when it finds no backend
  })
  afterEach(async () => {
    for (const socket of sockets.splice(0)) socket.close()
    for (const backend of running.splice(0)) await backend.stop()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    rmSync(folder, { recursive: true, force: true })
  })

  async function startBackend(more: Record<string, string> = {}) {
    const child = spawn(PYTHON, ['-c', BACKEND, String(address)], {
      cwd: REPO_ROOT, windowsHide: true,
      env: {
        ...process.env, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1', PYTHONPATH: path.join(REPO_ROOT, 'test', 'e2e', 'sim'), THREEMAZE_PARENT_PIPE: '1', THREEMAZE_OPERATOR_TOKEN: TOKEN,
        THREEMAZE_SIM: '1', THREEMAZE_SIM_DIR: folder, THREEMAZE_SIM_SPEED: '1', ...more,
      },
    })
    let log = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { log += chunk })
    const exited = new Promise<void>(resolve => child.on('exit', () => resolve()))
    const backend = { stop: () => { child.stdin.end('shutdown'); return exited } }
    running.push(backend)
    await until(() => log.includes('WebSocket server ready') || child.exitCode !== null)
    expect(log).toContain('WebSocket server ready')
    return backend
  }
  /** The monitor of a window of its own */
  function monitor() {
    setActivePinia(createPinia())
    return useSerialPort()
  }
  /** What the simulated device has logged, in order */
  const logged = () => readFileSync(path.join(folder, 'serial.jsonl'), 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line))
  const device = (event: string) => logged().filter(record => record.event === event)

  it('open the port, start the device, read its lines and give the port back', async () => {
    await startBackend()
    const port = monitor(), other = monitor()
    expect([await port.open(), port.trouble]).toEqual([true, null])
    await wait(200)
    expect([device('received'), port.read().count]).toEqual([[], 0]) // nothing goes to it by itself
    await port.send()
    await until(() => port.read().rate !== null)
    expect(device('received').map(({ data }) => data)).toEqual([`${USUAL.line}\n`])
    const first = port.read().lines.at(-3)!
    expect([first.text, first.at - port.openedAt! > 0, Math.round(port.read().rate! / 5)]).toEqual(['50000,0,16,50000,0,16,50000,0,16,0,0,0,1', true, 4])

    // Another window cannot have it meanwhile, and is told who has it
    expect(await other.open()).toBe(false)
    expect(other.trouble!.error).toMatch(/^could not open port 'COM3': PermissionError\(13, .*\)\. A Serial Monitor window has this port open: close it there first$/)
    expect([await port.close(), device('close').length, await other.open()]).toEqual([true, 1, true])
  }, 60_000)

  it('give it back when the page has gone, and open it again with a backend that has come back', async () => {
    const first = await startBackend(), port = monitor()
    await port.open()
    sockets.at(-1)!.close()
    await until(() => device('close').length === 1 && !port.isOpen)
    expect(port.trouble!.wasOpen).toBe(true)
    await port.open()
    await first.stop()
    await until(() => !port.isOpen)
    expect(await port.open()).toBe(false)
    await startBackend({ THREEMAZE_SIM_SERIAL: 'missing' })
    expect(await port.open()).toBe(false)
    expect(port.trouble!.error).toMatch(/^could not open port 'COM3': FileNotFoundError\(2, /)
  }, 60_000)

  it('give it to a session before that needs it', async () => {
    await startBackend()
    const port = monitor(), scope = effectScope(), control = scope.run(createControl)!, { session, store, message } = control
    store.connect()
    await until(() => control.isConnected.value)
    await port.open()
    await port.send()
    await until(() => port.read().count > 0)
    let stimulus: MinimalBackendClient | undefined, said = ''
    const open = async () => {
      said = message.value // it stands for four seconds, and the start may take longer
      stimulus = new MinimalBackendClient()
      await stimulus.connect()
      stimulus.request('experiment_register', { filename: 'hallway04_experiment.py', config: {} }, 30_000).catch(() => {})
      return { isOpen: true, why: '' }
    }
    void control.start({ entry: 'hallway04', experiment: 'hallway04_experiment.py', maze: 'Hallway04', rehearsal: false, settings: [], open })
    await until(() => session.value?.state === 'running' || session.value?.state === 'failed')
    expect([session.value!.state, session.value!.status.port, port.isOpen, said]).toEqual(['running', 'COM3', false, 'The serial monitor has closed COM3 for the session.'])
    expect(logged().map(({ event }) => event).filter(event => event === 'open' || event === 'close')).toEqual(['open', 'close', 'open'])
    await store.step('endSession')
    await stimulus!.disconnect()
    await store.disconnect()
    scope.stop()
  }, 60_000)
})

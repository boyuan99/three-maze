// The process of a rig runtime as Electron's main process starts, follows and ends it (electron/runtime.cjs), when it
// does not do what it should: programs that a test writes stand here in the place of threemaze/runtime/process.py. A
// whole session with the real one is in v1Session.test.ts.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface Runtime {
  token: string, listening: Promise<{ url: string, rig: object }>, over: Promise<string>, gone: Promise<void>
  end(word: string, why: string): void, reaches(state: string): Promise<void>
}
const { startRuntime } = createRequire(import.meta.url)('../../electron/runtime.cjs') as { startRuntime(options: object, limits?: object): Runtime }
const PYTHON = path.resolve(import.meta.dirname, '..', '..', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3')
if (!fs.existsSync(PYTHON) && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)

let checkout: string
let started: Runtime[]
beforeEach(() => {
  checkout = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-runtime-'))
  started = []
  for (const level of ['log', 'warn'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(async () => {
  vi.useRealTimers()
  await Promise.all(started.map(({ gone }) => gone))
  vi.restoreAllMocks()
  fs.rmSync(checkout, { recursive: true, force: true, maxRetries: 20 })
})

/** Starts this program in the place of the rig runtime */
function start(program: string, limits: object = {}, more: object = {}) {
  const folder = path.join(checkout, 'threemaze', 'runtime')
  fs.mkdirSync(folder, { recursive: true })
  for (const file of [path.join(folder, '..', '__init__.py'), path.join(folder, '__init__.py')]) fs.writeFileSync(file, '')
  fs.writeFileSync(path.join(folder, 'process.py'), program)
  const runtime = startRuntime({
    python: { interpreter: PYTHON, detached: false }, checkout, rig: 'a rig.json', experiment: '实验 1', experimentFile: 'D:/my files/实验 1.experiment.json', world: 'room', sessionId: 'ses-1', allowFailedClock: false, ...more
  }, { readyS: 30, silentS: 5, lastResortS: 12, ...limits })
  started.push(runtime)
  return runtime
}
const said = (promise: Promise<unknown>) => promise.then(() => 'came', ({ message }) => message)

/** Listens as the runtime does, says that the session is in this state, and goes on with what `then` has */
const LISTENS = (state: string, then: string) => `
import json, os, sys, threading, time
from websockets.sync.server import serve
def session(link):
    link.recv()
    link.send(json.dumps({"type": "welcome", "t": 1, "re": "hello", "data": {}}))
    link.send(json.dumps({"type": "session.state", "t": 2, "data": {"state": "${state}"}}))
${then.split('\n').map(line => `    ${line}`).join('\n')}
server = serve(session, "127.0.0.1", 0)
print('Rig: {"name": "x", "problems": []}', flush=True)
print("WebSocket server ready on port", server.socket.getsockname()[1], flush=True)
server.serve_forever()
`

/** For `then`: says something every 0.1 s, and ends the session as aborted, with the reason that it is told */
const BEATS_UNTIL_TOLD = `
told = []
threading.Thread(target=lambda: told.append(sys.stdin.readline()), daemon=True).start()
while not told:
    time.sleep(0.1)
    link.send(json.dumps({"type": "heartbeat", "t": 3, "data": {"n": 0}}))
link.send(json.dumps({"type": "session.state", "t": 4, "data": {"state": "aborted", "reason": told[0].split(": ")[1].strip()}}))
threading.Thread(target=server.shutdown).start()`

describe.runIf(fs.existsSync(PYTHON))('a rig runtime', () => {
  it('gets what it is to run on its command line, and the token in its environment only', async () => {
    const runtime = start('import json, os, sys\nprint(json.dumps([sys.argv[1:], os.environ["THREEMAZE_OPERATOR_TOKEN"], os.environ["THREEMAZE_PARENT_PIPE"], os.getcwd()]))\nsys.exit(4)', {}, { allowFailedClock: true, rigOptions: ['--data-root=E:\\my mice', '--ball-port=COM12'] })
    const [, words] = /exit code 4\): (.*)$/.exec(await runtime.over)!
    const [args, token, pipe, folder] = JSON.parse(words!)
    expect(args).toEqual(['--rig=a rig.json', '--data-root=E:\\my mice', '--ball-port=COM12', '--experiment=实验 1', '--experiment-file=D:/my files/实验 1.experiment.json', '--world=room', '--session-id=ses-1', '--port=0', '--allow-failed-clock'])
    expect([token, pipe, fs.realpathSync(folder)]).toEqual([runtime.token, '1', fs.realpathSync(checkout)])
    expect(token).toMatch(/^[0-9a-f]{32}$/)
    expect(start('').token).not.toBe(token)
  })

  it('gets the names of the files that say which animal it is and what this computer is, and not what is in them', async () => {
    const runtime = start('import json, sys\nprint(json.dumps(sys.argv[1:]))\nsys.exit(4)', {}, { subjectFile: 'C:/a b/subject.json', rigInfoFile: 'C:/a b/rig-info.json' })
    expect(JSON.parse(/exit code 4\): (.*)$/.exec(await runtime.over)![1]!)).toEqual(expect.arrayContaining(['--subject-file=C:/a b/subject.json', '--rig-info-file=C:/a b/rig-info.json']))
  })

  it('that ends before it is ready says why with its last words', async () => {
    const runtime = start('import nothing_of_this_name')
    const why = 'the rig runtime did not start (exit code 1): ModuleNotFoundError: No module named \'nothing_of_this_name\'. "node setup/setup-python.js" completes the Python environment'
    expect(await Promise.all([runtime.over, said(runtime.listening), said(runtime.reaches('armed'))])).toEqual([why, why, why])
  })

  it('that cannot use the rig file says what is wrong with it', async () => {
    const runtime = start(`print('Rig: {"problems": ["/name: missing", "/dataRoot: missing"]}'); print("a line of its log"); raise SystemExit(2)`)
    expect(await runtime.over).toBe('the rig file cannot be used: /name: missing; /dataRoot: missing')
  })

  it('that never gets ready is ended, and killed if it does not go', async () => {
    const runtime = start('import time\ntime.sleep(60)', { readyS: 0.5, lastResortS: 0.5 })
    expect(await said(runtime.listening)).toBe('the rig runtime was not ready within 0.5 s')
    await runtime.gone
  })

  it('that got ready in time may run as long as it likes', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const runtime = start(LISTENS('running', BEATS_UNTIL_TOLD), { silentS: 30 })
    await runtime.reaches('running')
    await vi.advanceTimersByTimeAsync(3_600_000)
    runtime.end('shutdown', 'that is enough')
    expect(await runtime.over).toBe('that is enough')
  })

  it('that stays although it was killed is not waited for', async () => {
    // Another program goes on with its output, which so does not close, as that of one that hangs in a driver
    const note = path.join(checkout, 'other.txt')
    const other = `import os, pathlib, time; pathlib.Path(${JSON.stringify(note)}).write_text(str(os.getpid())); time.sleep(60)`
    const holds = `import os, subprocess, sys, time
subprocess.Popen([sys.executable, "-c", ${JSON.stringify(other)}], stdout=sys.stdout, cwd=sys.prefix)
while not os.path.exists(${JSON.stringify(note)}): time.sleep(0.05)`
    const runtime = start(`${holds}\n${LISTENS('running', 'time.sleep(60)')}`, { silentS: 30, lastResortS: 0.5, killedS: 0.5 })
    await runtime.reaches('running')
    runtime.end('shutdown', 'the operator ended the session')
    expect(await runtime.over).toBe('the operator ended the session')
    await runtime.gone
    process.kill(Number(fs.readFileSync(note, 'utf8'))) // which fails if it has gone as well
  })

  it('that says nothing any more is ended, and killed if it does not go', async () => {
    const runtime = start(LISTENS('running', 'time.sleep(60)'), { silentS: 3, lastResortS: 0.5 })
    await runtime.reaches('running')
    expect(await runtime.over).toBe('the rig runtime did not answer for 3 s')
    await runtime.gone
  })

  it('that says something now and then is left alone', async () => {
    const beat = 'threading.Thread(target=lambda: (sys.stdin.read(), os._exit(9)), daemon=True).start()\nfor n in range(50):\n    time.sleep(0.1)\n    link.send(json.dumps({"type": "heartbeat", "t": 3, "data": {"n": n}}))\nlink.send(json.dumps({"type": "session.state", "t": 4, "data": {"state": "complete"}}))\nthreading.Thread(target=server.shutdown).start()'
    const runtime = start(LISTENS('running', beat), { silentS: 4 })
    await runtime.reaches('running')
    expect(await runtime.over).toBe('')
    expect(await said(runtime.reaches('running'))).toBe('came') // it has been there
    await runtime.gone
  })

  it('is asked again when the connection breaks: the session goes on without it', async () => {
    const later = 'session.n = getattr(session, "n", 0) + 1\nif session.n == 1: return\nlink.send(json.dumps({"type": "session.state", "t": 4, "data": {"state": "complete"}}))\nthreading.Thread(target=server.shutdown).start()'
    const runtime = start(LISTENS('running', later), { silentS: 4 })
    expect(await runtime.over).toBe('')
  })

  it('that stops in the middle of a session', async () => {
    const runtime = start(LISTENS('running', 'time.sleep(0.3)\nos._exit(5)'))
    await runtime.reaches('running')
    expect(await runtime.over).toBe('the rig runtime has stopped (exit code 5)')
  })

  it('hears once that it is to end, in one line, and why', async () => {
    const told = path.join(checkout, 'told.txt')
    const runtime = start(LISTENS('armed', `open(${JSON.stringify(told)}, "wb").write(sys.stdin.buffer.read())\nlink.send(json.dumps({"type": "session.state", "t": 4, "data": {"state": "aborted", "reason": "its own words"}}))\nthreading.Thread(target=server.shutdown).start()`))
    await runtime.reaches('armed')
    runtime.end('abort', 'the window\nwas closed (窗口)')
    runtime.end('shutdown', 'later')
    expect(await said(runtime.reaches('running'))).toBe('its own words')
    await runtime.gone
    expect(fs.readFileSync(told, 'utf8')).toBe('abort: the window was closed (窗口)\n')
  })

  it('that cannot be run at all', async () => {
    const interpreter = path.join(checkout, 'no-python.exe')
    const runtime = startRuntime({ python: { interpreter, detached: false }, checkout, rig: '', experiment: '', world: '', sessionId: '', allowFailedClock: false })
    expect(await runtime.over).toBe(`the rig runtime cannot be run: there is no Python environment (${interpreter}). "node setup/setup-python.js" creates it`)
    await runtime.gone
  })
})

// The start of the backend (electron/main.js): the control window comes once the backend is ready; if it
// cannot start, an error box says why and the app quits. main.js's own code runs here from its source
// text, as in the e2e harness, with a Node process in place of Python.
import { spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { createRequire } from 'node:module'
import path from 'node:path'
import { expect, it } from 'vitest'

const mainJs = createRequire(import.meta.url)('../e2e/harness/mainjs.cjs')
const src = mainJs.readMainJs(path.resolve(import.meta.dirname, '..', '..'))

interface Options { script?: string, program?: string, standIn?: object, installed?: boolean, waitsUntil?: string }

/**
 * Starts the app with a backend that runs `script`, or with a stand-in for the process: what happened, what
 * the backend wrote, the backend if it still counts as running, and how long the app waits for it. That time
 * is over when the backend writes `waitsUntil`. startAgain() starts another; `env` is the environment of the app
 */
async function start({ script = '', program = process.execPath, standIn, installed = true, waitsUntil }: Options) {
  const happened: Array<string | [string, string]> = []
  const written: string[] = []
  const env: NodeJS.ProcessEnv = { ...process.env }
  let timeIsUp = () => {}
  let waitsMs = 0
  const free = {
    app: { whenReady: async () => {}, on() {}, quit: () => { happened.push('quit') } },
    dialog: { showErrorBox: (title: string, content: string) => { happened.push([title, content]) } },
    fs: { existsSync: () => installed }, path, join: path.join, __dirname: path.resolve('electron'), process: { platform: process.platform, env },
    spawn: (_: string, __: string[], options: object) => standIn ?? spawn(program, ['-e', script], { ...options, cwd: undefined }),
    setTimeout: (fn: () => void, ms: number) => { timeIsUp = fn; waitsMs = ms },
    screens: { async start() {} }, rigChoice: { async start() {} }, mazeFiles: { serve() {} }, protocol: {}, runMode: 'packaged', isDevelopment: false, gateMode: null,
    control: { open: async () => { happened.push('control window') } }, console: { log: (_: string, text: string) => { written.push(text); if (text === waitsUntil) setImmediate(timeIsUp) }, error() {} }
  }
  const code = `let pythonProcess = null, detectedWsPort = null
    ${['const getPythonConfig = ', 'const getBackendLaunch = ', 'const startPythonBackend = '].map(start => mainJs.grab(src, start)).join('\n')}
    const running = () => ({ backend: pythonProcess, port: detectedWsPort })
    const startAgain = () => startPythonBackend().then(running)
    return ${mainJs.grab(src, 'app.whenReady()')}.then(() => ({ ...running(), startAgain }))`
  return { happened, written, env, ...await new Function(...Object.keys(free), code)(...Object.values(free)), waitsMs }
}

it('shows the control window once the backend says that it is ready', async () => {
  const { happened, port, backend } = await start({ script: 'console.log("INFO - WebSocket server ready on port 8767"); process.stdin.resume()' })
  expect([happened, port]).toEqual([['control window'], '8767'])
  backend.stdin.end()
})

it('gives each backend a token of its own, in no other environment, and finds the port of each', async () => {
  const { written, env, backend, port, startAgain } = await start({
    script: `console.log(process.env.THREEMAZE_OPERATOR_TOKEN); console.log("WebSocket server ready on port " + (process.env.PORT || 8765)); process.stdin.resume()`
  })
  env.PORT = '8766'
  const next = await startAgain()
  expect([port, next.port]).toEqual(['8765', '8766'])
  const tokens = [backend, next.backend].map(({ operatorToken }) => operatorToken)
  expect(written.join('\n').match(/^[\w-]{36}$/gm)).toEqual(tokens)
  expect(new Set(tokens).size).toBe(2)
  expect(Object.values(env).filter(value => tokens.includes(value))).toEqual([])
  for (const { stdin } of [backend, next.backend]) stdin.end()
})

it('lets Python write its lines as UTF-8, whatever script they are in and wherever Windows is set to', async () => {
  const { written, backend } = await start({ script: 'console.log(process.env.PYTHONIOENCODING); console.log("WebSocket server ready on port 8765"); process.stdin.resume()' })
  expect(written.join('\n')).toMatch(/^utf-8$/m)
  backend.stdin.end()
})

it('says why the backend ended, with the last lines it wrote, and quits', async () => {
  const script = 'console.log("the first line"); for (let i = 1; i <= 40; i++) console.error(`line ${i}`); console.error("ImportError: no websockets"); process.exitCode = 3'
  const { happened } = await start({ script })
  expect(happened).toHaveLength(2)
  const [title, content] = happened[0] as [string, string]
  expect(title).toBe('three-maze cannot start')
  expect(content).toMatch(/exited with code 3[^]*line 39\nline 40\nImportError: no websockets$/)
  expect(content).not.toMatch(/the first line|line 20\n/)
  expect(happened[1]).toBe('quit')
})

it('waits for the last lines of a backend that has ended', async () => {
  const [stdin, stdout, stderr] = [new EventEmitter(), new EventEmitter(), new EventEmitter()]
  const standIn = Object.assign(new EventEmitter(), { stdin, stdout, stderr })
  const started = start({ standIn })
  await new Promise(setImmediate)
  // The end of a process and of its output come in any order; close comes after both
  standIn.emit('exit', 1)
  stderr.emit('data', 'ImportError: no websockets')
  standIn.emit('close', 1)
  expect((await started).happened).toEqual([['three-maze cannot start', expect.stringMatching(/code 1[^]*no websockets$/)], 'quit'])
})

it('says that the Python environment is missing, where, and what makes it', async () => {
  const { happened } = await start({ installed: false })
  expect(happened).toEqual([['three-maze cannot start', expect.stringMatching(/\.venv.*node setup\/setup-python\.js/)], 'quit'])
})

it('says at once that the program cannot be run', async () => {
  const { happened } = await start({ program: path.resolve('no-such-program.exe') })
  expect(happened).toEqual([['three-maze cannot start', expect.stringContaining('ENOENT')], 'quit'])
})

it('gives up on a backend that never gets ready, which the quit then stops', async () => {
  const { happened, backend, waitsMs } = await start({ script: 'console.log("still importing"); process.stdin.resume()', waitsUntil: 'still importing' })
  expect(waitsMs).toBe(30_000)
  expect(happened).toEqual([['three-maze cannot start', expect.stringMatching(/30 s[^]*still importing$/)], 'quit'])
  expect(backend?.exitCode).toBeNull() // still known, so before-quit asks it to stop
  backend.stdin.end()
})

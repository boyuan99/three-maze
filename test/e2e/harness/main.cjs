'use strict'
// three-maze offscreen e2e harness (Electron main process). Started by test/e2e/run.mjs.
//
// Runs this repository's real renderer scene (a vite build, served in rig mode as electron/main.js
// serves it, or at APP_URL) and its real Python backend, with no visible window. The code that
// decides behaviour is the program's own. The scene window is that of electron/sceneWindows.cjs, on the screen that
// electron/screens.cjs chooses, but hidden and offscreen (SceneWindow below: frames are painted at a fixed 60 Hz), and
// its page is answered by the handlers of these two and of electron/stores.cjs. From electron/main.js, whose first line
// already starts the program, blocks are taken at run time by source text and evaluated here (see mainjs.cjs):
// startRigRenderer (rig mode, plan item REN-26), startGateMode (gate mode, plan item REN-14), getPythonConfig,
// getBackendLaunch, startPythonBackend, stopPythonBackend, the handler of the backend's port, and the before-quit and
// window-all-closed handlers. The exact code that was taken is saved to OUT_DIR/main-js.extracted.js.
//
// Parameters (environment):
//   RENDERER_DIR            a vite build of the renderer, served in rig mode: main.js's
//                           startRigRenderer reads it into memory, hashes it and serves it on
//                           127.0.0.1 from this (Electron's main) process, on rig mode's port, as
//                           `npm run rig` does with the checkout's dist/ (summary.build: kind,
//                           sha256, files, url, port_taken)
//   APP_URL                 instead of RENDERER_DIR: a base URL serving the renderer, for example a
//                           dev server (summary.build.kind 'url'); one of the two is required
//   GATE_DIR                gate mode (plan item REN-14): main.js's startGateMode records the gate
//                           bundle into this folder (electron/gateMode.cjs: a Chromium trace of the
//                           scene window from its load to the end, process events, GPU information,
//                           the rig information); summary.gate is the bundle's gate.json
//   OUT_DIR                 output folder (required)
//   THREEMAZE_APPDATA_DIR   folder with customScenes.json, read like the app's user-data folder
//                           (required; run.mjs writes a fixture, the owner's profile is never read)
//   SCENE_ID                key in customScenes.json; opened as the scene window's id (required).
//                           It begins with serial_custom_, as the mazes that somebody has imported
//   DURATION_S              seconds the scene runs before the quit (default 20)
//   MIN_REWARDS, MAX_DURATION_S  keep the scene running after DURATION_S, up to MAX_DURATION_S, until
//                           the backend has logged MIN_REWARDS rewards (default 0: no extension).
//                           Trials take longer when frames are slow (software rendering).
//   EXPERIMENT_FILE         file in experiments/ (default hallway04_experiment.py; empty = none)
//   BACKEND_EXTRA_ENV       JSON object merged into the environment the backend inherits (default {})
//   QUIT_PATH               app-quit (default; app.quit -> before-quit) |
//                           close-window (closing the scene window: window-all-closed -> app.quit)
//   BLANK_S                 two times "from,to" in seconds of the scene between which the stimulus is blanked
//                           (default: never)
//   WAIT_FOR_FILE           wait (up to 15 s) for this file before starting the backend (run.mjs
//                           passes the monitor's ready file, so the monitor sees every child process)
//   E2E_SOFTWARE_GL=1       render with SwiftShader (app.disableHardwareAcceleration())
//   REHEARSAL=1             open the scene as a rehearsal, and do in it what a person does (rehearse)
//
// Outputs in OUT_DIR: summary.json, main.log (main-process console, incl. main.js's own messages),
// backend.log (backend stdout/stderr, timestamped), renderer.log (console messages with level),
// network.log, ipc.log, ws.jsonl (the page's WebSocket frames), shot-*.png, electron.pid,
// backend.pid, main-js.extracted.js, electron-userdata/ (this run's own Chromium profile).

const { app, BrowserWindow, contentTracing, ipcMain: realIpcMain, screen, session, powerSaveBlocker } = require('electron')
const childProcess = require('child_process')
const fs = require('fs')
const path = require('path')
const util = require('util')
const mainJs = require('./mainjs.cjs')
const { imageStats, brightest } = require('./picture.cjs')
// main.js imports these by name; startRigRenderer and startGateMode, evaluated below, find them here
const { loadRendererDir, rigRendererPort, serveRendererDir } = require('../../../electron/rigRenderer.cjs')
const { createGateRecorder, gateOptions } = require('../../../electron/gateMode.cjs')
const { createSceneWindows } = require('../../../electron/sceneWindows.cjs')
const { createScreens } = require('../../../electron/screens.cjs')
const { createStores, registerStoresIpc } = require('../../../electron/stores.cjs')

const T0 = Date.now()
const ms = () => Date.now() - T0
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..')

// Until the summary exists, an error ends the harness at once. Without any listener, Electron would
// show an error dialog, i.e. a visible window.
function earlyError (error) {
  process.stderr.write(`harness: ${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
}
process.on('uncaughtException', earlyError)

// ---------------------------------------------------------------- parameters
const E = process.env
function required (name) {
  if (!E[name]) earlyError(`${name} is required`)
  return E[name]
}
const RENDERER_DIR = E.RENDERER_DIR ? path.resolve(E.RENDERER_DIR) : null
// Rig mode: the URL of the served build, known once startRigRenderer has run (app ready)
let APP_URL = RENDERER_DIR ? null : required('APP_URL').replace(/\/+$/, '')
const OUT_DIR = path.resolve(required('OUT_DIR'))
const GATE_DIR = E.GATE_DIR ? path.resolve(E.GATE_DIR) : null
const APPDATA_DIR = path.resolve(required('THREEMAZE_APPDATA_DIR'))
const SCENE_ID = required('SCENE_ID')
const DURATION_S = Number(E.DURATION_S || '20')
// Gate mode holds the quit until the trace is on disk. Writing it takes seconds on a quiet machine,
// minutes on a loaded one (docs/gate-mode.md), and grows with the session: the quit may take
// 300 s and 1 s more per second of scene then
const QUIT_DEADLINE_S = GATE_DIR ? 300 + DURATION_S : 30
const MIN_REWARDS = Number(E.MIN_REWARDS || '0')
const MAX_DURATION_S = Math.max(DURATION_S, Number(E.MAX_DURATION_S || '0'))
const EXPERIMENT_FILE = E.EXPERIMENT_FILE === undefined ? 'hallway04_experiment.py' : E.EXPERIMENT_FILE
const BACKEND_EXTRA_ENV = E.BACKEND_EXTRA_ENV ? JSON.parse(E.BACKEND_EXTRA_ENV) : {}
const QUIT_PATH = E.QUIT_PATH || 'app-quit'
const BLANK_S = E.BLANK_S ? E.BLANK_S.split(',').map(Number) : null
const WAIT_FOR_FILE = E.WAIT_FOR_FILE || null
const SOFTWARE_GL = E.E2E_SOFTWARE_GL === '1'
const REHEARSAL = E.REHEARSAL === '1'
// What somebody has said of the animal before the start; a rehearsal has none
const ANIMAL = REHEARSAL ? null : { id: 'M0417-\u5c0f\u767d', sex: 'female', weight_g: 23.4, notes: 'left ear marked' }
const WINDOW_WIDTH = 1440
const WINDOW_HEIGHT = 900

// Lets WebGL fall back to SwiftShader on machines without a usable GPU (CI runners); it changes
// nothing where a GPU is used. Without this switch Chromium no longer falls back to SwiftShader
// (on Windows, Electron 44 uses WARP instead), so the real app, which does not pass it, can differ.
app.commandLine.appendSwitch('enable-unsafe-swiftshader')
if (SOFTWARE_GL) app.disableHardwareAcceleration()

// This run's own Chromium profile, so nothing is written to the owner's three-maze profile
// (which a running three-maze would also have locked)
fs.mkdirSync(OUT_DIR, { recursive: true })
app.setPath('userData', path.join(OUT_DIR, 'electron-userdata'))
app.setPath('crashDumps', path.join(OUT_DIR, 'electron-userdata', 'Crashpad'))
fs.writeFileSync(path.join(OUT_DIR, 'electron.pid'), String(process.pid))

// ---------------------------------------------------------------- logging (buffered, flushed twice a second)
class Sink {
  constructor (name) { this.file = path.join(OUT_DIR, name); this.buf = []; fs.writeFileSync(this.file, '') }
  line (s) { this.buf.push(s) }
  flush () {
    if (!this.buf.length) return
    const text = this.buf.join('\n') + '\n'
    this.buf = []
    try { fs.appendFileSync(this.file, text) } catch (e) { process.stderr.write(`harness: log write failed: ${e}\n`) }
  }
}
const sinks = {
  main: new Sink('main.log'),
  backend: new Sink('backend.log'),
  renderer: new Sink('renderer.log'),
  network: new Sink('network.log'),
  ipc: new Sink('ipc.log'),
  ws: new Sink('ws.jsonl') // the page's WebSocket frames (see startWsCapture)
}
const flushAll = () => Object.values(sinks).forEach(s => s.flush())
setInterval(flushAll, 500).unref()
const stamp = () => `${new Date().toISOString()} +${String(ms()).padStart(6)}ms`
const fmt = a => typeof a === 'string' ? a : (a instanceof Error ? (a.stack || String(a)) : util.inspect(a, { depth: 3, breakLength: Infinity }))
const log = (s) => sinks.main.line(`${stamp()} [harness] ${s}`)

// ---------------------------------------------------------------- summary
const summary = {
  harness: {
    file: __filename, started_at: new Date(T0).toISOString(), electron_pid: process.pid,
    electron: process.versions.electron, chrome: process.versions.chrome, node: process.versions.node,
    software_gl: SOFTWARE_GL, monitor_ready_ms: null
  },
  params: {
    REPO_ROOT, RENDERER_DIR, APP_URL, OUT_DIR, GATE_DIR, DURATION_S, MIN_REWARDS, MAX_DURATION_S, SCENE_ID, EXPERIMENT_FILE, BACKEND_EXTRA_ENV,
    QUIT_PATH, BLANK_S, APPDATA_DIR, WAIT_FOR_FILE
  },
  main_js: {},
  // How the renderer was served (plan item REN-26): rig (RENDERER_DIR, by main.js's startRigRenderer:
  // its dist hash, file count and the requests it served) or url (APP_URL)
  build: RENDERER_DIR ? { kind: 'rig', dir: RENDERER_DIR, sha256: null, files: null, bytes: null, url: null, port_taken: null, requests: null, error: null } : { kind: 'url', url: APP_URL },
  ports: { app_url: APP_URL ? Number(new URL(APP_URL).port) || null : null, ws: null },
  backend: {
    spawn: null, launcher_pid: null, ready: false, ready_ms: null, start_error: null, exit: null,
    stdout_lines: 0, stderr_lines: 0, renderer_status_lines: 0, renderer_status: [], markers: {}, rewards: 0
  },
  window: {},
  renderer: {
    console_counts: { verbose: 0, info: 0, warning: 0, error: 0 }, error_count: 0, errors: [], warnings: [],
    component: null, frame_clock_warnings: 0, gone: null, failed_loads: [], network_errors: [], preload_errors: []
  },
  ipc: { calls: {} },
  animal: ANIMAL && { said: ANIMAL, ran: [] }, // and as the program was told that it has run
  rehearsal: REHEARSAL ? { steps: [], title: null, error: null } : null, // what was done in it, and when
  // The page's WebSocket traffic as the renderer saw it (Chrome DevTools Protocol, read only)
  ws: { attached: false, error: null, detached: null, sockets: [], sent: {}, received: {}, first_ms: {}, last_ms: {} },
  shots: [],
  dom: [],
  blank: [], // the stimulus blanked (true) and shown again (false): when, and after how long the first such picture was painted
  operator: [], // the backend's answers to the harness as an operator
  main_process: { console_errors: [], uncaught: [] },
  quit: { path: QUIT_PATH, requested_ms: null, events: [], duration_ms: null, stop_timeout_fired: false, backend_exited_before_quit: null },
  result: { finished: false, exit_code: null, harness_timeout: false, fatal: null }
}
function writeSummary () {
  try {
    fs.writeFileSync(path.join(OUT_DIR, 'summary.json'), JSON.stringify(summary, null, 2))
  } catch (e) { process.stderr.write(`harness: summary write failed: ${e}\n`) }
}
const quitEvent = (event, extra = {}) => {
  summary.quit.events.push({ event, t_ms: ms(), ...extra })
  log(`event ${event} ${JSON.stringify(extra)}`)
}

// main.js's own console output (e.g. "Python backend did not exit in time; killing it") goes to main.log
for (const level of ['log', 'info', 'warn', 'error', 'debug']) {
  console[level] = (...args) => {
    const text = args.map(fmt).join(' ')
    sinks.main.line(`${stamp()} [${level}] ${text}`)
    if (/did not exit in time/.test(text)) summary.quit.stop_timeout_fired = true
    if (level === 'error') summary.main_process.console_errors.push({ t_ms: ms(), text: text.slice(0, 1000) })
  }
}

process.removeListener('uncaughtException', earlyError)
process.on('uncaughtException', (error) => {
  summary.main_process.uncaught.push({ t_ms: ms(), error: fmt(error).slice(0, 2000) })
  sinks.main.line(`${stamp()} [uncaughtException] ${fmt(error)}`)
})
process.on('unhandledRejection', (error) => {
  summary.main_process.uncaught.push({ t_ms: ms(), rejection: fmt(error).slice(0, 2000) })
  sinks.main.line(`${stamp()} [unhandledRejection] ${fmt(error)}`)
})
process.on('exit', () => { flushAll(); if (!summary.result.finished) writeSummary() })

// ---------------------------------------------------------------- state shared with main.js's code
// Same names as the module-level variables of electron/main.js: the evaluated code reads and writes
// these. There is no control window: no X, no session-end offscreen.
let pythonProcess = null
let backendStopping = null
let detectedWsPort = null

// ---------------------------------------------------------------- backend spawn (wraps the real spawn)
// First time each of these appears in the backend's output (summary.backend.markers, ms since start)
const BACKEND_MARKERS = [
  ['ws_ready', /WebSocket server ready on port (\d+)/],
  ['renderer_connected', /Client connected: /],
  ['experiment_loading', /Loading experiment from file: (\S+)/],
  ['experiment_initialized', /Experiment initialized successfully/],
  ['experiment_register_error', /Error registering experiment: (.*)/],
  ['experiment_init_error', /Failed to initialize (.*)/],
  ['data_file_opened', /Data file opened: (.*)/],
  ['experiment_started_msg', /Experiment started: (.*)/],
  ['shutdown_requested', /Shutdown requested/],
  ['experiment_cleanup_begin', /Cleaning up active experiment due to (.*)/],
  ['cleanup_complete', /CLEANUP COMPLETE/],
  ['data_file_closed', /Data file closed: (.*)/],
  ['watchdog_exit', /Shutdown did not finish in time/],
  ['traceback', /Traceback \(most recent call last\)/]
]
function spawnLogged (command, args, options) {
  const child = childProcess.spawn(command, args, options)
  const addedEnv = Object.keys(options.env || {}).filter(k => process.env[k] !== options.env[k])
  summary.backend.spawn = {
    command, args, cwd: options.cwd, stdio: options.stdio, detached: options.detached ?? false,
    windowsHide: options.windowsHide ?? false, env_set_by_main_js: Object.fromEntries(addedEnv.map(k => [k, options.env[k]])),
    // BACKEND_EXTRA_ENV reaches the backend through main.js's {...process.env}: true per key if it did
    extra_env_in_spawn: Object.fromEntries(Object.keys(BACKEND_EXTRA_ENV).map(k => [k, options.env?.[k] === String(BACKEND_EXTRA_ENV[k])])),
    at_ms: ms()
  }
  summary.backend.launcher_pid = child.pid
  log(`backend spawned: pid ${child.pid} ${command} ${args.join(' ')} ${JSON.stringify(summary.backend.spawn)}`)
  if (child.pid) fs.writeFileSync(path.join(OUT_DIR, 'backend.pid'), String(child.pid))
  for (const [name, stream] of [['out', child.stdout], ['err', child.stderr]]) {
    if (!stream) continue
    let partial = ''
    const emit = (line) => {
      if (!line) return
      sinks.backend.line(`${stamp()} [${name}] ${line}`)
      summary.backend[name === 'out' ? 'stdout_lines' : 'stderr_lines']++
      if (summary.backend.ready_ms === null && /WebSocket server ready on port (\d+)/i.test(line)) summary.backend.ready_ms = ms()
      if (/Reward #\d+ delivered/.test(line)) summary.backend.rewards++
      for (const [marker, re] of BACKEND_MARKERS) {
        const m = re.exec(line)
        if (m && !(marker in summary.backend.markers)) {
          summary.backend.markers[marker] = m[1] ? { t_ms: ms(), value: m[1] } : ms()
        }
      }
      // Frame-clock reports from the renderer, logged by the backend when the warning kinds change
      const status = /- (\w+) - \[renderer\] (.*?)\s*(\{.*\})?\s*$/.exec(line)
      if (status) {
        summary.backend.renderer_status_lines++
        if (summary.backend.renderer_status.length < 50) {
          let details = null
          try { details = status[3] ? JSON.parse(status[3]) : null } catch { details = status[3] }
          summary.backend.renderer_status.push({ t_ms: ms(), level: status[1], message: status[2], details })
        }
      }
    }
    stream.on('data', (d) => {
      const parts = (partial + d.toString()).split(/\r?\n/)
      partial = parts.pop()
      parts.forEach(emit)
    })
    stream.on('end', () => { emit(partial); partial = '' })
  }
  child.once('exit', (code, signal) => {
    summary.backend.exit = { code, signal, t_ms: ms() }
    quitEvent('backend-exit', { code, signal })
  })
  child.once('error', (e) => log(`backend spawn error: ${e.message}`))
  return child
}

// ---------------------------------------------------------------- IPC wrapper (logs every call)
const brief = (v) => {
  if (v && typeof v === 'object' && v.config && typeof v.config === 'object') {
    v = { ...v, config: { name: v.config.name, objects: v.config.objects?.length, _basePath: v.config._basePath, _mazeDir: v.config._mazeDir } }
  }
  let s
  try { s = JSON.stringify(v) } catch { s = String(v) }
  return s === undefined ? 'undefined' : (s.length > 600 ? s.slice(0, 600) + '...' : s)
}
const ipcCall = (channel, args, outcome) => {
  summary.ipc.calls[channel] = (summary.ipc.calls[channel] || 0) + 1
  sinks.ipc.line(`${stamp()} ${channel} args=${brief(args)} -> ${outcome}`)
}
const loggingIpcMain = {
  handle (channel, fn) {
    realIpcMain.handle(channel, async (event, ...args) => {
      try {
        const result = await fn(event, ...args)
        ipcCall(channel, args, brief(result))
        return result
      } catch (e) {
        ipcCall(channel, args, `THREW ${e.message}`)
        throw e
      }
    })
  },
  on (channel, fn) {
    realIpcMain.on(channel, (event, ...args) => { ipcCall(channel, args, '(on)'); return fn(event, ...args) })
  }
}

// ---------------------------------------------------------------- main.js's own code
// eval in a function with no other locals, so nothing here shadows main.js's free variables
// eslint-disable-next-line no-eval
function evalMainJsCode (__mainJsSrc) { return eval(__mainJsSrc) }

function loadMainJsCode () {
  const src = mainJs.readMainJs(REPO_ROOT)
  const parts = {
    startRigRenderer: mainJs.grab(src, 'async function startRigRenderer('),
    startGateMode: mainJs.grab(src, 'async function startGateMode('),
    getPythonConfig: mainJs.grab(src, 'const getPythonConfig = '),
    getBackendLaunch: mainJs.grab(src, 'const getBackendLaunch = '),
    stopPythonBackend: mainJs.grab(src, 'function stopPythonBackend('),
    startPythonBackend: mainJs.grab(src, 'const startPythonBackend = '),
    wsPort: mainJs.grab(src, "ipcMain.handle('get-ws-port',"),
    beforeQuit: mainJs.grab(src, "app.on('before-quit',"),
    windowAllClosed: mainJs.grab(src, "app.on('window-all-closed',")
  }
  const runModeSrc = mainJs.grab(src, 'const runMode = ')
  const whenReadySrc = mainJs.grab(src, 'app.whenReady()')

  const factorySrc = `// Taken from ${src.file} at ${new Date().toISOString()} by the e2e harness
(function mainJs (__dirname, ipcMain, spawn) {
${Object.values(parts).join('\n\n')}

return { startRigRenderer, startGateMode, startPythonBackend }
})`
  fs.writeFileSync(path.join(OUT_DIR, 'main-js.extracted.js'), factorySrc)
  const factory = evalMainJsCode(factorySrc)
  const M = factory(path.join(REPO_ROOT, 'electron'), loggingIpcMain, spawnLogged)

  // The order in which main.js starts, which this harness repeats: every flag must be true
  // (checks.mjs, harness_matches_main_js)
  summary.main_js = {
    file: src.file,
    extracted: Object.keys(parts),
    // Rig mode as main.js runs it (plan item REN-26): an unpackaged checkout without NODE_ENV=development
    // serves the checkout's dist/ through startRigRenderer (run here on RENDERER_DIR) before the backend starts
    rig_mode: {
      run_mode_matches: runModeSrc.includes("isDevelopment ? 'development' : app.isPackaged ? 'packaged' : 'rig'"),
      serves_checkout_dist: whenReadySrc.includes("rigRenderer = await startRigRenderer(join(__dirname, '..', 'dist'))"),
      before_backend: whenReadySrc.indexOf('startRigRenderer(') >= 0 &&
        whenReadySrc.indexOf('startRigRenderer(') < whenReadySrc.indexOf('await startPythonBackend()')
    },
    // Gate mode as main.js runs it (plan item REN-14): startGateMode (run here on GATE_DIR) after the
    // rig renderer and before the backend
    gate_mode: {
      started_before_backend: whenReadySrc.includes('gate = await startGateMode(gateMode)') &&
        whenReadySrc.indexOf('startGateMode(') > whenReadySrc.indexOf('startRigRenderer(') &&
        whenReadySrc.indexOf('startGateMode(') < whenReadySrc.indexOf('await startPythonBackend()')
    }
  }
  return M
}

// Instrumentation listeners, registered before main.js's own handlers (they only record)
app.on('before-quit', () => quitEvent('before-quit', { pythonProcess: !!pythonProcess, backendStopping: !!backendStopping }))
app.on('window-all-closed', () => quitEvent('window-all-closed', { pythonProcess: !!pythonProcess }))
app.on('will-quit', () => { quitEvent('will-quit'); flushAll() })
app.on('quit', (event, exitCode) => {
  quitEvent('quit', { exitCode })
  summary.result.exit_code = exitCode
  summary.result.finished = true
  if (summary.quit.requested_ms !== null) summary.quit.duration_ms = ms() - summary.quit.requested_ms
  summary.quit.backend_exited_before_quit = summary.backend.exit !== null
  flushAll()
  writeSummary()
})

let M
try {
  M = loadMainJsCode()
  log(`main.js code loaded: ${JSON.stringify(summary.main_js)}`)
} catch (e) {
  summary.result.fatal = `cannot load ${REPO_ROOT}/electron/main.js: ${e.message}`
  log(summary.result.fatal)
  flushAll()
  writeSummary()
  app.exit(2)
}

// ---------------------------------------------------------------- WebSocket capture (renderer side of the loop)
// Records every WebSocket frame the page sends or receives through the DevTools protocol's Network
// domain, without touching the page's code: OUT_DIR/ws.jsonl (one line per frame; the frequent
// types keep only their key fields) and summary.ws (counts per direction and type, first/last time).
function startWsCapture (wc) {
  const w = summary.ws
  try {
    wc.debugger.attach('1.3')
  } catch (e) {
    w.error = `attach failed: ${e.message}`
    log(`ws capture: ${w.error}`)
    return
  }
  w.attached = true
  wc.debugger.on('detach', (event, reason) => { w.detached = { t_ms: ms(), reason } })
  wc.debugger.on('message', (event, method, params) => {
    try {
      if (method === 'Network.webSocketCreated') {
        w.sockets.push({ t_ms: ms(), url: params.url })
        sinks.ws.line(JSON.stringify({ t_ms: ms(), dir: 'created', url: params.url }))
        return
      }
      if (method === 'Network.webSocketClosed') {
        sinks.ws.line(JSON.stringify({ t_ms: ms(), dir: 'closed' }))
        return
      }
      if (method !== 'Network.webSocketFrameSent' && method !== 'Network.webSocketFrameReceived') return
      const dir = method === 'Network.webSocketFrameSent' ? 'out' : 'in'
      const payload = String(params.response?.payloadData ?? '')
      let msg = null
      try { msg = JSON.parse(payload) } catch {}
      const type = (msg && typeof msg.type === 'string') ? msg.type : '(not json)'
      const counts = dir === 'out' ? w.sent : w.received
      counts[type] = (counts[type] || 0) + 1
      const key = `${dir}:${type}`
      const t = ms()
      if (!(key in w.first_ms)) w.first_ms[key] = t
      w.last_ms[key] = t
      const d = msg?.data
      const rec = { t_ms: t, dir, type }
      if (type === 'serial_data') {
        Object.assign(rec, { seq: d?.seq, vz: d?.velocity?.z, vx: d?.velocity?.x, dth: d?.deltaTheta, ts: d?.timestamp })
      } else if (type === 'position_update') {
        Object.assign(rec, { seq: d?.seq, x: d?.x, z: d?.z, theta: d?.theta })
      } else if (type === 'position_confirm') {
        Object.assign(rec, { action: d?.action, z: d?.z, seq: d?.seq })
      } else {
        rec.msg = payload.length > 4000 ? payload.slice(0, 4000) + '...' : msg ?? payload
      }
      sinks.ws.line(JSON.stringify(rec))
    } catch (e) {
      w.error = w.error || `frame handling: ${e.message}`
    }
  })
  // Not awaited: before the window has navigated there is no page to answer; the command completes
  // once loadURL has started, long before the page opens its WebSocket (summary.ws.sockets shows it)
  w.enable_sent_ms = ms()
  wc.debugger.sendCommand('Network.enable').then(() => {
    w.enabled_ms = ms()
  }, (e) => {
    w.error = `Network.enable failed: ${e.message}`
    log(`ws capture: ${w.error}`)
  })
}

// ---------------------------------------------------------------- scene window (offscreen)
let sceneWindow = null
let gate = null // gate mode's recorder (GATE_DIR)
let sceneOpenMs = null
let lastPaint = null
const paintsPerSecond = []

// Without a control window: a stimulus then opens on a screen that is not the main one
const stores = createStores(APPDATA_DIR)
const isControlPage = () => false
const screens = createScreens({ screen, BrowserWindow, ipcMain: loggingIpcMain, store: stores.display, controlWindow: () => null, isControlPage })
registerStoresIpc({ ipcMain: loggingIpcMain, stores, folder: APPDATA_DIR, isControlPage })

/**
 * A hidden window of the same address as the control window's, zoomed in as with Ctrl and +. Chromium
 * keeps one zoom for all pages of an address, also for the next start. The scene window must not have it.
 */
async function zoomedControlWindow () {
  const control = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, nodeIntegration: false } })
  await control.loadURL(`${APP_URL}/assets/Chess_Pattern.jpg`) // an image instead of the list of scenes
  control.webContents.setZoomLevel(1)
  return control
}

/**
 * The window that electron/sceneWindows.cjs opens, but hidden, painted offscreen and of one size on every PC: the page
 * (and the WebGL canvas) is 1440x900. What it is told of the screen is noted instead of done
 */
class SceneWindow extends BrowserWindow {
  constructor (options) {
    // Electron 42+ paints offscreen pages at a scale factor of 1 unless told otherwise; before, it used
    // the primary display's. Kept, so the canvas has as many device pixels as with Electron 33
    const deviceScaleFactor = screen.getPrimaryDisplay().scaleFactor
    super({
      ...options,
      width: WINDOW_WIDTH,
      height: WINDOW_HEIGHT,
      useContentSize: true,
      fullscreen: false,
      fullscreenable: false,
      webPreferences: { ...options.webPreferences, offscreen: { deviceScaleFactor } }
    })
    // Chromium fits a new window into the display's work area; setting the size afterwards gives the
    // page the full 1440x900
    this.setContentSize(WINDOW_WIDTH, WINDOW_HEIGHT)
    this.webContents.setFrameRate(60)
    summary.window.offscreen_device_scale_factor = deviceScaleFactor
    summary.window.asked_for = { bounds: [options.x, options.y, options.width, options.height], fullscreen: options.fullscreen, web_preferences: options.webPreferences }
    summary.window.content_bounds = this.getContentBounds()
    watchSceneWindow(this)
  }

  show () { summary.window.told_to_show_ms = ms() }
  setFullScreen (on) { summary.window.told_full_screen = on }
  setContentBounds () {} // of a rehearsal on a PC with one screen
}

/** Notes all that happens in the scene window, from before its page loads */
function watchSceneWindow (win) {
  sceneWindow = win
  win.on('close', () => quitEvent('scene-window-close'))
  win.on('closed', () => quitEvent('scene-window-closed'))
  // Never let it on screen: hide again at once if anything shows it
  win.on('show', () => { log('VIOLATION: scene window was shown; hiding it'); summary.window.shown = true; win.hide() })

  const wc = win.webContents
  summary.window.offscreen = wc.isOffscreen()
  summary.window.frame_rate = wc.getFrameRate()
  wc.on('paint', (event, dirty, image) => {
    lastPaint = image
    if (sceneOpenMs === null) return
    const s = Math.floor((ms() - sceneOpenMs) / 1000)
    paintsPerSecond[s] = (paintsPerSecond[s] || 0) + 1
    const step = summary.blank[summary.blank.length - 1]
    if (step && step.painted_after_ms === null && step.blank === (brightest(image.toBitmap(), 97) === 0)) {
      step.painted_after_ms = ms() - step.t_ms
    }
  })
  // Electron 35+ puts the details on the event (level 'debug' | 'info' | 'warning' | 'error') and
  // logs a deprecation warning when a listener declares the old positional arguments, so this one
  // declares only the event and reads those arguments only from older Electron (level 0-3)
  wc.on('console-message', function (event) {
    let level, message, line, sourceId
    if (event && typeof event.level === 'string') ({ level, message, lineNumber: line, sourceId } = event)
    else [, level, message, line, sourceId] = arguments
    // The same names as before: Chromium's level 0 ('verbose') is Electron 35's 'debug'
    const lv = typeof level === 'number' ? (['verbose', 'info', 'warning', 'error'][level] || String(level)) : (level === 'debug' ? 'verbose' : String(level))
    const r = summary.renderer
    r.console_counts[lv] = (r.console_counts[lv] || 0) + 1
    const src = sourceId ? String(sourceId).replace(APP_URL, '') : ''
    sinks.renderer.line(`${stamp()} [${lv}] ${message} (${src}:${line})`)
    if (lv === 'error') {
      r.error_count++
      if (r.errors.length < 50) r.errors.push({ t_ms: ms(), message: String(message).slice(0, 2000), source: `${src}:${line}` })
    } else if (lv === 'warning' && r.warnings.length < 50) {
      r.warnings.push({ t_ms: ms(), message: String(message).slice(0, 1000), source: `${src}:${line}` })
    }
    if (/PythonCustomScene: Component mounting/.test(message)) r.component = 'PythonCustomScene'
    if (/^\[Frame clock\]/.test(message)) r.frame_clock_warnings++
  })
  wc.on('render-process-gone', (event, details) => { summary.renderer.gone = { t_ms: ms(), ...details }; log(`render-process-gone ${JSON.stringify(details)}`) })
  wc.on('did-fail-load', (event, errorCode, errorDescription, validatedURL, isMainFrame) => {
    summary.renderer.failed_loads.push({ t_ms: ms(), errorCode, errorDescription, validatedURL, isMainFrame })
  })
  wc.on('preload-error', (event, preloadPath, error) => {
    summary.renderer.preload_errors.push({ t_ms: ms(), preloadPath, error: fmt(error).slice(0, 1000) })
  })
  wc.on('unresponsive', () => log('renderer unresponsive'))
  wc.on('dom-ready', () => { summary.window.dom_ready_ms = ms() })
  wc.on('did-finish-load', () => { summary.window.did_finish_load_ms = ms(); summary.window.url = wc.getURL() })
  const ses = wc.session
  ses.webRequest.onCompleted({ urls: ['<all_urls>'] }, (d) => {
    sinks.network.line(`${stamp()} ${d.statusCode} ${d.method} ${d.resourceType} ${d.url}${d.fromCache ? ' (cache)' : ''}`)
    if (d.statusCode >= 400) summary.renderer.network_errors.push({ t_ms: ms(), status: d.statusCode, url: d.url })
  })
  ses.webRequest.onErrorOccurred({ urls: ['<all_urls>'] }, (d) => {
    sinks.network.line(`${stamp()} ERROR ${d.error} ${d.method} ${d.resourceType} ${d.url}`)
    summary.renderer.network_errors.push({ t_ms: ms(), error: d.error, url: d.url })
  })

  startWsCapture(wc)
  sceneOpenMs = ms()
  summary.window.load_started_ms = sceneOpenMs
}

/** Opens the scene as the control window does. Whether its page has loaded */
async function openScene (id, given) {
  const describe = d => ({ id: d.id, label: d.label, bounds: d.bounds, scaleFactor: d.scaleFactor, displayFrequency: d.displayFrequency })
  summary.window.target_display = describe(screens.forStimulus())
  summary.window.primary_display_id = screen.getPrimaryDisplay().id
  summary.window.displays = screen.getAllDisplays().map(describe)
  summary.window.scene_id = id

  const control = await zoomedControlWindow()
  session.defaultSession.registerPreloadScript({ type: 'frame', filePath: path.join(__dirname, 'watchPage.cjs') })
  const scenes = createSceneWindows({
    BrowserWindow: SceneWindow, ipcMain: loggingIpcMain, screen, powerSaveBlocker, screens, controlWindow: () => null, isControlPage,
    pageUrl: (route) => `${APP_URL}/#/${route}`, preload: path.join(REPO_ROOT, 'electron', 'preload.cjs'), isDevelopment: false,
    gate: () => gate,
    keepScene: async () => {}, // the fixture has it
    onSubject: (subject) => { summary.animal.ran.push(subject) }
  })
  const { isOpen, why } = await scenes.openScene(id, given)
  if (!isOpen) {
    log(`Failed to load scene: ${why}`)
    summary.window.load_error = why
    control.destroy()
    return false
  }
  // The zoom that the scene window opened with, and the one after the control window is zoomed again
  const zoom = summary.window.zoom = { control: [control.webContents.getZoomLevel()], scene: [sceneWindow.webContents.getZoomLevel()] }
  control.webContents.setZoomLevel(2)
  zoom.control.push(control.webContents.getZoomLevel())
  zoom.scene.push(sceneWindow.webContents.getZoomLevel())
  control.destroy()
  return true
}

// ---------------------------------------------------------------- rehearsal
/**
 * W down until the first reward, nothing for 1.5 s, the arrow to the left for a moment, then the walker, which the control
 * window switches on
 */
async function rehearse () {
  const step = (what) => { summary.rehearsal.steps.push({ what, t_ms: ms() }); log(`rehearsal: ${what}`) }
  const wait = (milliseconds) => new Promise(resolve => setTimeout(resolve, milliseconds))
  const until = async (happened) => { while (!happened()) await wait(20) }
  const W = { code: 'KeyW', key: 'w', windowsVirtualKeyCode: 87 }
  const LEFT = { code: 'ArrowLeft', key: 'ArrowLeft', windowsVirtualKeyCode: 37 }
  const key = (type, which) => sceneWindow.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, ...which })
  await until(() => summary.backend.markers.experiment_started_msg)
  summary.rehearsal.title = sceneWindow.getTitle()
  await key('rawKeyDown', W)
  step('key down')
  await until(() => summary.backend.rewards >= 1)
  await key('keyUp', W)
  step('key up')
  await wait(1500)
  await key('rawKeyDown', LEFT)
  step('arrow down')
  await wait(200)
  await key('keyUp', LEFT)
  step('arrow up')
  await wait(300)
  const control = new WebSocket(`ws://localhost:${detectedWsPort}`)
  control.onmessage = ({ data }) => {
    const { type } = JSON.parse(data)
    if (!type.startsWith('walker_')) return
    step(type)
    control.close()
  }
  await new Promise((resolve, reject) => { control.onopen = resolve; control.onerror = () => reject(new Error('no connection to the backend')) })
  step('walker asked') // the answer can take a while, and the animal runs by then
  control.send(JSON.stringify({ type: 'walker', data: { on: true } }))
}

// ---------------------------------------------------------------- screenshots and page state
async function pageState () {
  try {
    return await sceneWindow.webContents.executeJavaScript(`(() => {
      const q = s => document.querySelector(s)
      const txt = el => el ? el.innerText.trim().replace(/\\s+/g, ' ').slice(0, 1500) : null
      const c = q('canvas')
      const name = el => [el.localName, ...el.classList].join('.')
      // What can be seen of the page besides the canvas and the elements that the canvas is in
      const others = [...document.body.querySelectorAll('*')]
        .filter(el => !el.contains(c) && el.checkVisibility({ opacityProperty: true, visibilityProperty: true })).map(name)
      // What lies on top, and the mouse pointer there, at 9 x 9 places of the window
      const top = [...Array(81).keys()].map(i =>
        document.elementFromPoint((i % 9 + 0.5) / 9 * innerWidth, (Math.floor(i / 9) + 0.5) / 9 * innerHeight))
      return { href: location.href, errorOverlay: txt(q('.error-overlay')), text: txt(document.body), others,
        on_top: [...new Set(top.map(name))], pointer: [...new Set(top.map(el => getComputedStyle(el).cursor))],
        canvas: c ? { width: c.width, height: c.height } : null, device_pixel_ratio: devicePixelRatio,
        visibility: document.visibilityState, ...window.bench }
    })()`)
  } catch (e) {
    return { error: e.message }
  }
}

async function webglInfo () {
  try {
    return await sceneWindow.webContents.executeJavaScript(`(() => {
      const c = document.createElement('canvas')
      const gl = c.getContext('webgl2') || c.getContext('webgl')
      if (!gl) return { available: false }
      const ext = gl.getExtension('WEBGL_debug_renderer_info')
      const info = { available: true, version: gl.getParameter(gl.VERSION),
        vendor: ext ? gl.getParameter(ext.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
        renderer: ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) }
      const lose = gl.getExtension('WEBGL_lose_context')
      if (lose) lose.loseContext()
      return info
    })()`)
  } catch (e) {
    return { error: e.message }
  }
}

async function takeShot (name) {
  if (!sceneWindow || sceneWindow.isDestroyed()) return
  const t = ms()
  const rec = { name, t_ms: t, t_scene_s: +((t - sceneOpenMs) / 1000).toFixed(2), file: `shot-${name}.png` }
  try {
    let img = await sceneWindow.webContents.capturePage()
    rec.source = 'capturePage'
    if (img.isEmpty() && lastPaint && !lastPaint.isEmpty()) { img = lastPaint; rec.source = 'last paint event' }
    fs.writeFileSync(path.join(OUT_DIR, rec.file), img.toPNG())
    Object.assign(rec, imageStats(img))
  } catch (e) {
    rec.error = e.message
    rec.blank = true
  }
  rec.paints_total = paintsPerSecond.reduce((a, b) => a + (b || 0), 0)
  rec.processing_ms = ms() - t
  summary.shots.push(rec)
  const state = await pageState()
  summary.dom.push({ name, t_ms: ms(), ...state })
  if (name === 'final') {
    // Which GL implementation actually rendered. The feature status read at app ready comes before
    // the GPU process is up, so read it again here
    try { summary.gpu.feature_status_at_end = app.getGPUFeatureStatus() } catch (e) { summary.gpu.feature_status_at_end = { error: e.message } }
    summary.gpu.webgl = await webglInfo()
  }
  log(`shot ${name}: ${JSON.stringify(rec)} page ${JSON.stringify(state)}`)
  flushAll()
  writeSummary()
}

// ---------------------------------------------------------------- blanking
/** Connects to the backend as the control window does: ask(type, data) gives the answer, as { type, ...data } */
async function connectToBackend () {
  const socket = new WebSocket(`ws://localhost:${detectedWsPort}`)
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('no connection to the backend')) })
  const waiting = new Map() // requestId -> resolve
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data)
    waiting.get(message.requestId)?.({ type: message.type, ...message.data })
  }
  return (type, data) => new Promise(resolve => {
    const requestId = waiting.size + 1
    waiting.set(requestId, resolve)
    socket.send(JSON.stringify({ type, data, requestId, timestamp: Date.now() }))
  })
}

/** Blanks the stimulus or shows it again, with the step `display` of an operator (docs/operator-console.md) */
let ask = null
async function blankStimulus (blank) {
  if (!ask) {
    ask = await connectToBackend()
    const token = summary.backend.spawn.env_set_by_main_js.THREEMAZE_OPERATOR_TOKEN
    summary.operator.push(await ask('observe', { token }))
  }
  summary.blank.push({ blank, t_ms: ms(), painted_after_ms: null })
  summary.operator.push(await ask('operator', { action: 'display', blank }))
}

// ---------------------------------------------------------------- run
function finishAndQuit () {
  summary.window.paints_per_second = paintsPerSecond.map(v => v || 0)
  try {
    summary.electron_processes = app.getAppMetrics().map(m => ({ pid: m.pid, type: m.type, name: m.name || null, serviceName: m.serviceName || null }))
  } catch (e) { summary.electron_processes = { error: e.message } }
  summary.quit.requested_ms = ms()
  summary.quit.backend_alive_at_request = !!(pythonProcess && pythonProcess.exitCode === null)
  quitEvent('quit-requested', { via: QUIT_PATH })
  writeSummary()
  if (QUIT_PATH === 'close-window' && sceneWindow && !sceneWindow.isDestroyed()) {
    sceneWindow.close() // window-all-closed -> app.quit() -> before-quit
  } else {
    app.quit() // before-quit -> stopPythonBackend (graceful), then quits
  }
  // Hard stop if the quit path never finishes
  setTimeout(() => {
    summary.result.harness_timeout = true
    log(`quit did not finish within ${QUIT_DEADLINE_S} s; exiting`)
    flushAll()
    writeSummary()
    app.exit(3)
  }, QUIT_DEADLINE_S * 1000).unref()
}

async function waitForFile (file, timeoutMs) {
  const t = Date.now()
  while (Date.now() - t < timeoutMs) {
    if (fs.existsSync(file)) return true
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  return false
}

app.whenReady().then(async () => {
  if (!M) return
  summary.harness.ready_ms = ms()
  try {
    summary.gpu = { feature_status: app.getGPUFeatureStatus() }
    const info = await app.getGPUInfo('basic')
    summary.gpu.devices = info.gpuDevice
  } catch (e) { summary.gpu = { error: e.message } }

  // Absolute safety net: never run much longer than asked
  setTimeout(() => {
    summary.result.harness_timeout = true
    log('harness deadline reached; exiting')
    flushAll()
    writeSummary()
    app.exit(3)
  }, (MAX_DURATION_S + 60 + QUIT_DEADLINE_S) * 1000).unref()

  if (WAIT_FOR_FILE) {
    const ok = await waitForFile(WAIT_FOR_FILE, 15000)
    summary.harness.monitor_ready_ms = ok ? ms() : null
    log(ok ? `found ${WAIT_FOR_FILE}` : `WARNING: ${WAIT_FOR_FILE} did not appear within 15 s; starting anyway`)
  }

  // main.js: app.whenReady -> screens.start(), and what is chosen for the computer, of which there is nothing here; rig mode: startRigRenderer(dist); await startPythonBackend();
  // then the control window
  await screens.start()
  if (RENDERER_DIR) {
    try {
      const rig = await M.startRigRenderer(RENDERER_DIR)
      APP_URL = rig.url
      Object.assign(summary.build, {
        sha256: rig.sha256, files: rig.files, bytes: rig.bytes, url: rig.url, port_taken: rig.port_taken, requests: rig.requests
      })
      summary.params.APP_URL = APP_URL
      summary.ports.app_url = Number(new URL(APP_URL).port)
      log(`rig mode: ${RENDERER_DIR} served at ${APP_URL} (sha256 ${rig.sha256}, ${rig.files} files)`)
    } catch (e) {
      // main.js shows an error box and quits here
      summary.build.error = e.message
      summary.result.fatal = `rig mode: ${e.message}`
      log(summary.result.fatal)
      writeSummary()
      app.quit()
      return
    }
  } else {
    Object.assign(process.env, { NODE_ENV: 'development', VITE_DEV_SERVER_PORT: String(summary.ports.app_url || '') })
  }
  if (GATE_DIR) {
    // As main.js reads them, with GATE_DIR as the bundle's folder (the trace's options from the environment)
    gate = await M.startGateMode(gateOptions(['--gate'], { ...process.env, THREEMAZE_GATE_DIR: GATE_DIR }, REPO_ROOT))
    summary.gate = gate.summary
    log(`gate mode: recording into ${GATE_DIR}`)
  }
  Object.assign(process.env, BACKEND_EXTRA_ENV) // reaches the backend through main.js's {...process.env}
  try {
    await M.startPythonBackend()
    summary.backend.ready = true
    summary.ports.ws = detectedWsPort
    log(`backend ready on port ${detectedWsPort}`)
  } catch (e) {
    summary.backend.start_error = e.message
    log(`backend failed to start: ${e.message}`)
  }
  if (!summary.backend.ready) {
    // Never open the scene without our own backend: get-ws-port would fall back to 8765,
    // which could be someone else's backend
    summary.quit.requested_ms = ms()
    quitEvent('quit-requested', { via: 'backend start failure' })
    writeSummary()
    app.quit()
    return
  }

  // The scene as the control window would open it
  const stored = await stores.scenes.read()
  const entry = stored[SCENE_ID]
  const config = entry ? entry.config : null
  if (!entry) log(`WARNING: ${SCENE_ID} not found in ${APPDATA_DIR}/customScenes.json`)
  summary.window.scene_found = !!entry
  summary.window.scene_config_name = config ? config.name : null
  const sceneData = {
    config,
    basePath: config?._basePath || null,
    experimentFile: EXPERIMENT_FILE || null,
    ...(REHEARSAL ? { rehearsal: true } : { subject: ANIMAL })
  }
  if (!await openScene(SCENE_ID, sceneData)) {
    finishAndQuit()
    return
  }

  if (REHEARSAL) rehearse().catch(e => { summary.rehearsal.error = e.message })

  const atScene = (s) => Math.max(0, sceneOpenMs + s * 1000 - ms())
  const shots = [['05s', 5], ['mid', DURATION_S / 2]].filter(([, s]) => s < DURATION_S).sort((a, b) => a[1] - b[1])
  for (const [name, s] of shots) setTimeout(() => takeShot(name), atScene(s))
  if (BLANK_S) [true, false].forEach((blank, i) => setTimeout(() => blankStimulus(blank), atScene(BLANK_S[i])))
  setTimeout(async () => {
    // Slow frames make slow trials: wait for MIN_REWARDS (quitting right after a reward also keeps
    // the quit away from a trial end)
    while (summary.backend.rewards < MIN_REWARDS && ms() - sceneOpenMs < MAX_DURATION_S * 1000) {
      await new Promise(resolve => setTimeout(resolve, 250))
    }
    summary.window.scene_s = +((ms() - sceneOpenMs) / 1000).toFixed(2)
    await takeShot('final')
    finishAndQuit()
  }, atScene(DURATION_S))
})

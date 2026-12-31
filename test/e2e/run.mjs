#!/usr/bin/env node
// Hardware-free end-to-end bench for three-maze (Windows). See test/e2e/README.md.
//
//   node test/e2e/run.mjs                      default: sim, s1, s2, lifecycle, lifecycle_v1, designer,
//                                              window, look, v1, chosen, valve, mouse (about 395 s
//                                              with a GPU)
//   node test/e2e/run.mjs --only s1,lifecycle  pick scenarios (--only all: every scenario)
//   node test/e2e/run.mjs --list               list the scenarios
//
// Options:
//   --only a,b,...     scenarios to run (see --list); "default" and "all" are accepted too
//   --duration S       seconds the S1 scene, and the gate scenario's, runs at least (default 20; it
//                      runs on, up to 90 s, until two rewards have been given, as trials are slower
//                      with slow frames)
//   --out DIR          output folder (default: a new folder under the system temp folder; not on D:).
//                      It must be new, empty, or the output folder of an earlier run: then each
//                      scenario's folder <DIR>/<scenario> is deleted before the scenario runs
//   --renderer DIR     use this vite build of the renderer instead of building one. Either is served
//                      in rig mode, as `npm run rig` serves dist/ (electron/main.js startRigRenderer)
//   --software-gl      render with SwiftShader (no GPU), as on a CI runner without a GPU
//   --ci               for shared CI runners: the sim self-test reports its tight timing
//                      tolerances instead of asserting them
//   --keep             keep the renderer build and the Electron profiles in the output folder
//   --lock-wait S      seconds to wait at most for the bench lock while another bench run or timing
//                      measurement holds it (default 3600)
//   --no-wait          refuse at once (exit code 2) if the bench lock is held
//
// The bench lock (lib/benchLock.mjs) lets one bench run or timing measurement at a time use this
// PC: a second run waits until the first has finished. results.json records the lock and the
// machine load (tools/timing/machine-load.mjs) at the start, during the run and at the end.
//
// Exit code: 0 every check passed (known failures, reported as KNOWN FAILURE, do not count),
// 1 a check failed, 2 the bench could not run (missing prerequisites, unsupported platform, bad
// arguments, the bench lock not acquired, an unusable --out folder, port 8765 or 8795 taken:
// close three-maze first).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  E2E_DIR, REPO_ROOT, PYTHON, PYTHONW, MONITOR, childEnv, electronPath, started, startLogged, runToEnd, viteBuild,
  isRunning, isSameProcess, stopTree, stopAll, sleep, waitExit, aliveInfo, liveDescendants, probeConsole
} from './lib/proc.mjs'
import { portTaken } from './lib/ports.mjs'
import { acquireBenchLock, BenchBusyError } from './lib/benchLock.mjs'
import { machineLoad, describeLoad, startCpuSampler } from '../../tools/timing/machine-load.mjs'
import {
  readJson, analyzeSession, checkSessionOk, checkSessionBlank, checkSessionGate, checkSessionMissingTeensy, checkSessionCrash,
  checkSessionRegisterTimeout, checkSessionRehearsal, sessionFacts, analyzeLifecycle, checkLifecycle, lifecycleFacts, processFacts
} from './lib/checks.mjs'
import { clearProgram, judgeProgram, PROGRAM_SCENARIOS, programCommand } from './designer/start.mjs'

const SIM_DIR = path.join(E2E_DIR, 'sim')
const HARNESS_MAIN = path.join(E2E_DIR, 'harness', 'main.cjs')
const LIFECYCLE_HARNESS = path.join(E2E_DIR, 'lifecycle', 'harness.cjs')
const SELFTEST = path.join(E2E_DIR, 'sim_selftest', 'selftest_sim.py')
const SCENE_ID = 'serial_custom_e2e_hallway04'
const SKY_SCENE_ID = 'serial_custom_e2e_hallway04_sky'
const OUT_MARKER = '.three-maze-e2e' // marks a folder as a bench output folder, so it may be reused
const APP_PORT = 8765 // the session backend (backend/src/main.py main())
const LIFECYCLE_PORT = 8795 // lifecycle/child_backend.py and lifecycle/child_runtime.py
const MAZE = path.join(REPO_ROOT, 'public', 'mazes', 'Hallway04', 'Hallway04.json')

const SCENARIOS = {
  sim: { kind: 'selftest', default: true, about: 'simulated Teensy / NI-DAQ / D: drive shim self-test (no backend)' },
  s1: { kind: 'session', default: true, duration: 20, minRewards: 2, maxDuration: 90, check: checkSessionOk, about: 'simulated Teensy: hallway04 runs, trials and rewards, outputs at 0 V, data file closed, graceful quit' },
  s2: { kind: 'session', default: true, duration: 10, simEnv: { THREEMAZE_SIM_SERIAL: 'missing' }, check: checkSessionMissingTeensy, about: 'missing Teensy (COM3): error overlay, no experiment_start, graceful quit' },
  lifecycle: { kind: 'lifecycle', default: true, about: 'Electron quit, double quit, crash, crash with hung cleanup (watchdog), quit with hung cleanup (kill path)' },
  lifecycle_v1: { kind: 'lifecycle', runtime: 'v1', default: true, about: 'the five lifecycle cases against the v1 rig runtime (threemaze/runtime/process.py) running a session on the simulated rig' },
  designer: { kind: 'program', default: true, about: 'the scene designer in the real program: a ready-made maze changed, saved under a Chinese name and opened again; its page dies; quitting with unsaved work' },
  window: { kind: 'program', default: true, about: 'the control window and the stimulus window in the real program, really shown on a desktop that nobody sees: screens, keyboard, the X, a page that hangs or dies, two starts' },
  look: { kind: 'program', default: true, about: 'the window of Look in the real program, on a desktop that nobody sees: a maze and two experiments of v1 really drawn, Escape and the X, a session that begins beside it, the end of the program, two starts' },
  v1: { kind: 'program', default: true, about: 'sessions of v1 from the control window, on a desktop that nobody sees: the rig file, an experiment of three rooms to its end, every other end, what each session has written down, two starts' },
  chosen: { kind: 'program', default: true, about: 'a PC with another port, card and drive than the files name: all three are chosen on the page, and sessions of v0.3 and v1, a rehearsal and a flush open them, on the simulated devices; two starts' },
  valve: { kind: 'program', default: true, about: 'a person tests the valve on its page: one pulse, a series, stopped in every way, with its program killed in the middle and the whole program ended; judged by the voltages that the simulated card was given; three starts' },
  mouse: { kind: 'program', default: true, about: 'a person at the stimulus window of a rehearsal, of v0.3 and of v1, turns with the mouse and runs with the keys: the picture has to follow in the next frame, by just the angle, and the records after it' },
  close: { kind: 'session', default: false, duration: 16, minRewards: 1, maxDuration: 60, quitPath: 'close-window', check: checkSessionOk, about: 'S1, but quit by closing the scene window (window-all-closed)' },
  // The screenshot in the middle, at 9 s, is of the blanked stimulus. Under a sky, because three.js then leaves white
  // behind as the colour that it clears to
  blank: { kind: 'session', default: false, sceneId: SKY_SCENE_ID, duration: 18, minRewards: 1, maxDuration: 60, blankS: [7, 14], check: checkSessionBlank, about: 'S1 under a sky, with the stimulus blanked for 7 s: black at once, and all else goes on' },
  crash: { kind: 'session', default: false, duration: 30, crashAtS: 18, check: checkSessionCrash, about: 'Electron killed mid-session: the detached backend zeroes the valve and closes its files by itself' },
  gate: { kind: 'session', default: false, duration: 20, minRewards: 2, maxDuration: 90, gate: true, check: checkSessionGate, about: 'S1 in gate mode (REN-14): the gate bundle (trace, process events, GPU and rig information) is written and the trace holds the scene renderer\'s main-thread tasks' },
  t35: { kind: 'session', default: false, duration: 48, simEnv: { THREEMAZE_SIM_OPEN_DELAY_S: '35' }, check: checkSessionRegisterTimeout, about: 'registration outlasts the 30 s timeout: overlay, and the late experiment is stopped' },
  // Neither Teensy nor DAQ: a rehearsal that asked for one would fail, and the rig would log it
  rehearsal: { kind: 'session', default: false, duration: 12, minRewards: 3, maxDuration: 60, rehearsal: true, simEnv: { THREEMAZE_SIM_SERIAL: 'missing', THREEMAZE_SIM_DAQ: 'missing' }, check: checkSessionRehearsal, about: 'rehearsal of hallway04: a key runs to a reward, the walker to two more; no port, no DAQ, the data in a folder of their own' }
}
const LIFECYCLE_CASES = [
  { name: 'quit', mode: 'quit' },
  { name: 'double', mode: 'double' },
  { name: 'crash', mode: 'crash' },
  { name: 'crash_hang', mode: 'crash', hang: true },
  { name: 'quit_hang', mode: 'quit', hang: true }
]

// ---------------------------------------------------------------- arguments
function usage (code) {
  const lines = fs.readFileSync(new URL(import.meta.url), 'utf8').split(/\r?\n/).slice(1)
  const text = lines.slice(0, lines.findIndex(l => !l.startsWith('//'))).map(l => l.replace(/^\/\/ ?/, '')).join('\n')
  ;(code ? console.error : console.log)(text)
  process.exit(code)
}
function parseArgs (argv) {
  const a = { only: null, duration: null, out: null, renderer: null, softwareGl: false, ci: false, keep: false, list: false, lockWait: 3600, noWait: false }
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]
    const v = () => { if (i + 1 >= argv.length) usage(2); return argv[++i] }
    if (k === '--only') a.only = v()
    else if (k.startsWith('--only=')) a.only = k.slice(7)
    else if (k === '--duration') a.duration = Number(v())
    else if (k === '--out') a.out = v()
    else if (k === '--renderer') a.renderer = v()
    else if (k === '--software-gl') a.softwareGl = true
    else if (k === '--ci') a.ci = true
    else if (k === '--keep') a.keep = true
    else if (k === '--list') a.list = true
    else if (k === '--lock-wait') a.lockWait = Number(v())
    else if (k === '--no-wait') a.noWait = true
    else if (k === '--help' || k === '-h') usage(0)
    else { console.error(`unknown argument: ${k}`); usage(2) }
  }
  if (a.duration !== null && !(a.duration >= 5 && a.duration <= 600)) { console.error('--duration: 5..600 seconds'); process.exit(2) }
  if (!(a.lockWait >= 0)) { console.error('--lock-wait: seconds, 0 or more'); process.exit(2) }
  return a
}
const args = parseArgs(process.argv.slice(2))
if (args.list) {
  for (const [name, s] of Object.entries(SCENARIOS)) console.log(`${name.padEnd(10)} ${s.default ? '(default) ' : '          '}${s.about}`)
  process.exit(0)
}
let selected = Object.keys(SCENARIOS).filter(n => SCENARIOS[n].default)
if (args.only) {
  selected = []
  for (const n of args.only.split(',').map(x => x.trim().toLowerCase()).filter(Boolean)) {
    const names = n === 'all' ? Object.keys(SCENARIOS) : n === 'default' ? Object.keys(SCENARIOS).filter(x => SCENARIOS[x].default) : [n]
    for (const x of names) {
      if (!SCENARIOS[x]) { console.error(`unknown scenario: ${x} (see --list)`); process.exit(2) }
      if (!selected.includes(x)) selected.push(x)
    }
  }
}
if (args.duration !== null) SCENARIOS.s1.duration = SCENARIOS.gate.duration = args.duration

// ---------------------------------------------------------------- prerequisites
function fail (message) {
  console.error(`e2e: ${message}`)
  stopAll() // only processes this run started that are still running
  process.exit(2)
}
if (process.platform !== 'win32') fail('this bench runs on Windows only (pythonw.exe, Windows process and window APIs)')

// The bench lock, before anything else: a second run waits here until the first has finished (or,
// with --no-wait, refuses). It is released when this process exits, however it exits
let benchLock
try {
  benchLock = await acquireBenchLock({
    mode: 'exclusive',
    purpose: `test/e2e/run.mjs --only ${selected.join(',')}`,
    wait: !args.noWait,
    timeoutS: args.lockWait,
    log: (message) => console.error(`e2e: ${message}`)
  })
} catch (e) {
  if (e instanceof BenchBusyError) fail(e.message)
  throw e
}
for (const [what, file] of [['the repo venv python.exe (.venv/Scripts)', PYTHON], ['the repo venv pythonw.exe (.venv/Scripts)', PYTHONW]]) {
  if (!fs.existsSync(file)) fail(`missing ${what}: ${file}. Create the venv and install the backend requirements first (see README).`)
}
let ELECTRON
try { ELECTRON = electronPath() } catch (e) { fail(`Electron is not installed (npm ci): ${e.message}`) }
if (!fs.existsSync(ELECTRON)) fail(`Electron executable not found: ${ELECTRON} (npm ci)`)
if (!fs.existsSync(MAZE)) fail(`maze not found: ${MAZE}`)

// Ports: the session backend binds 8765 and the lifecycle backend 8795. On Windows a second backend
// on a taken port crashes on bind (it does not move to the next port), so stop here instead
{
  const needed = []
  if (selected.some(n => SCENARIOS[n].kind === 'session')) needed.push(APP_PORT)
  if (selected.some(n => SCENARIOS[n].kind === 'lifecycle')) needed.push(LIFECYCLE_PORT)
  for (const port of needed) {
    const taken = await portTaken(port)
    if (taken) fail(`port ${port} is in use (${taken}): close three-maze first (or another e2e run), then run again`)
  }
}

// The output folder: never on D: (checked before anything is created), and never a folder with
// other content, since scenario folders in it are deleted before each scenario runs
const outBase = args.out ? path.resolve(args.out) : os.tmpdir()
if (/^d:/i.test(path.parse(outBase).root)) {
  fail(`the output folder ${outBase} is on D:, which the simulated rig redirects; use --out on another drive`)
}
let runDir
if (args.out) {
  runDir = outBase
  let entries = null
  try { entries = fs.readdirSync(runDir) } catch (e) { if (e.code !== 'ENOENT') fail(`--out ${runDir}: ${e.message}`) }
  if (entries && entries.length && !entries.includes(OUT_MARKER)) {
    fail(`--out ${runDir} is not empty and is not the output folder of an earlier e2e run; use a new or empty folder`)
  }
  fs.mkdirSync(runDir, { recursive: true })
} else {
  runDir = fs.mkdtempSync(path.join(outBase, 'three-maze-e2e-'))
}
fs.writeFileSync(path.join(runDir, OUT_MARKER), 'output folder of test/e2e/run.mjs: the next run into this folder deletes and rewrites its scenario folders\n')
fs.rmSync(path.join(runDir, 'results.json'), { force: true }) // an earlier run's; written again at the end

const PYCACHE = path.join(runDir, 'pycache') // bytecode of every Python child goes here, not into the repo

process.on('SIGINT', () => {
  console.error('\ninterrupted: stopping the processes this run started')
  stopAll()
  process.exit(130)
})

const T0 = Date.now()
const runStartEpoch = T0 / 1000
const secs = (t) => ((Date.now() - t) / 1000).toFixed(1)
console.log(`three-maze e2e: ${selected.join(', ')}`)
console.log(`output: ${runDir}`)
// What else loads this PC (other worktrees' runs, builds and tests), before this run starts anything
const loadAtStart = await machineLoad()
const cpuDuringRun = startCpuSampler()
console.log(`bench lock ${benchLock.id} (waited ${benchLock.record().waited_s} s); machine load: ${describeLoad(loadAtStart)}`)

// ---------------------------------------------------------------- shared setup
async function checkPythonPackages () {
  const r = await runToEnd('python packages', PYTHON, ['-c', 'import websockets, serial, nidaqmx, numpy'], { env: childEnv({ PYTHONPYCACHEPREFIX: PYCACHE }), timeoutMs: 60000 })
  if (r.code !== 0) fail(`the venv lacks backend packages (websockets, pyserial, nidaqmx, numpy):\n${r.stderr.trim()}`)
}

async function buildRenderer () {
  if (args.renderer) {
    const dir = path.resolve(args.renderer)
    if (!fs.existsSync(path.join(dir, 'index.html'))) fail(`--renderer ${dir} has no index.html`)
    return dir
  }
  const t = Date.now()
  const out = path.join(runDir, 'renderer')
  const r = await viteBuild(out, { timeoutMs: 300000, logFile: path.join(runDir, 'build.log') })
  const left = liveDescendants(r.pid).filter(p => p.created === null || p.created >= r.startedAt - 1)
  if (left.length) {
    console.error(`build left processes running: ${JSON.stringify(left)}`)
    leftoverNotes.push(...left.map(p => `build: ${p.exe} ${p.pid}`))
  }
  if (r.code !== 0 || !fs.existsSync(path.join(out, 'index.html'))) fail(`renderer build failed (see ${path.join(runDir, 'build.log')})`)
  console.log(`  renderer built in ${secs(t)} s`)
  return out
}

function writeFixture () {
  // public/mazes/Hallway04/Hallway04.json as the control window keeps an imported maze, and the same under the
  // sky of another maze
  const dir = path.join(runDir, 'appdata')
  fs.mkdirSync(dir, { recursive: true })
  const config = { ...JSON.parse(fs.readFileSync(MAZE, 'utf8')), _basePath: 'mazes/Hallway04/' }
  const underASky = { ...config, skybox: '/mazes/Hallway02/assets/evening_road_01_puresky_1k.exr' }
  fs.writeFileSync(path.join(dir, 'customScenes.json'), JSON.stringify({
    [SCENE_ID]: { id: SCENE_ID, config }, [SKY_SCENE_ID]: { id: SKY_SCENE_ID, config: underASky }
  }, null, 2))
  return dir
}

// ---------------------------------------------------------------- scenario runners
const leftoverNotes = []

async function runSelftest (name) {
  const dir = path.join(runDir, name)
  fs.mkdirSync(dir, { recursive: true })
  const r = await runToEnd('sim self-test', PYTHON, [SELFTEST, '--out', dir, ...(args.ci ? ['--report-timing'] : [])],
    { env: childEnv({ PYTHONPYCACHEPREFIX: PYCACHE }), timeoutMs: 180000, logFile: path.join(dir, 'selftest.log') })
  const results = readJson(path.join(dir, 'summary.json'), [])
  // With --ci the timing tolerances are only reported: list the ones outside their range
  const outside = (c) => (c.timing || []).filter(t => !t.asserted && !t.within).map(t => `${t.name}: ${t.value} (${t.low}..${t.high})`)
  const checks = results.map(c => ({
    name: c.name, ok: !!c.ok,
    detail: (c.ok ? `${c.checks.length} checks` : JSON.stringify(c.checks.filter(x => !x[1]))) +
      (outside(c).length ? `; timing reported, not asserted (--ci), outside range: ${outside(c).join('; ')}` : '')
  }))
  if (!results.length) checks.push({ name: 'selftest_ran', ok: false, detail: `exit ${r.code}${r.timedOut ? ' (timed out)' : ''}: ${r.stderr.slice(-1500)}` })
  const reported = results.flatMap(c => outside(c).map(x => `${c.name} ${x}`))
  const timingFact = args.ci ? `; timing reported only (--ci): ${reported.length ? `${reported.length} outside range: ${reported.join('; ')}` : 'all within range'}` : ''
  return { checks, facts: `${results.filter(c => c.ok).length}/${results.length} cases passed${timingFact}` }
}

async function runSession (name, spec, ctx) {
  const dir = path.join(runDir, name)
  fs.mkdirSync(dir, { recursive: true })
  const duration = spec.duration
  const maxDuration = Math.max(duration, spec.maxDuration || 0)
  // Gate mode: the harness waits up to 300 s and 1 s per second of scene, instead of 30 s, for the
  // trace to be written at the quit (harness/main.cjs, QUIT_DEADLINE_S)
  const quitAllowanceS = spec.gate ? 270 + duration : 0
  const runner = { scenario: name, duration_s: duration, max_duration_s: maxDuration, started: new Date().toISOString() }
  const readyFile = path.join(dir, 'monitor.ready')
  const backendEnv = {
    PYTHONPATH: [SIM_DIR, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter),
    THREEMAZE_SIM: '1',
    THREEMAZE_SIM_DIR: path.join(dir, 'sim'),
    PYTHONPYCACHEPREFIX: PYCACHE,
    ...(spec.simEnv || {})
  }
  const env = childEnv({
    RENDERER_DIR: ctx.rendererDir,
    OUT_DIR: dir,
    THREEMAZE_APPDATA_DIR: ctx.appdata,
    SCENE_ID: spec.sceneId ?? SCENE_ID,
    DURATION_S: String(duration),
    MIN_REWARDS: String(spec.minRewards || 0),
    MAX_DURATION_S: String(maxDuration),
    EXPERIMENT_FILE: 'hallway04_experiment.py',
    ...(spec.rehearsal ? { REHEARSAL: '1' } : {}),
    BACKEND_EXTRA_ENV: JSON.stringify(backendEnv),
    QUIT_PATH: spec.quitPath || 'app-quit',
    ...(spec.gate ? { GATE_DIR: path.join(dir, 'gate') } : {}),
    ...(spec.blankS ? { BLANK_S: spec.blankS.join() } : {}),
    WAIT_FOR_FILE: readyFile,
    ...(args.softwareGl ? { E2E_SOFTWARE_GL: '1' } : {})
  })
  runner.probe_before = await probeConsole(path.join(dir, 'probe_console.before.log'))

  const electron = startLogged(`electron ${name}`, ELECTRON, [HARNESS_MAIN], { logFile: path.join(dir, 'electron.stdio.log'), env })
  if (!electron.pid) fail(`could not start Electron: ${JSON.stringify(await electron.exited)}`)
  runner.electron_pid = electron.pid
  const grace = 15
  const monitor = startLogged(`monitor ${name}`, PYTHONW, [MONITOR, 'watch', '--root-pid', String(electron.pid), '--out', dir,
    '--deadline-s', String(maxDuration + 150 + quitAllowanceS), '--grace-s', String(grace), '--kill-leftovers', '--ready-file', readyFile],
  { logFile: path.join(dir, 'monitor.log'), env: childEnv() })
  runner.monitor_pid = monitor.pid

  const t0 = Date.now()
  const deadline = t0 + (maxDuration + 120 + quitAllowanceS) * 1000
  let probed = false
  while (isRunning(electron)) {
    const elapsed = (Date.now() - t0) / 1000
    if (!probed && elapsed >= duration / 2 + 2 && fs.existsSync(path.join(dir, 'backend.pid'))) {
      probed = true
      runner.probe_during = await probeConsole(path.join(dir, 'probe_console.during.log'))
    }
    if (spec.crashAtS && runner.crashed_at_s === undefined && elapsed >= spec.crashAtS) {
      // Only Electron's main process, without its children (taskkill /F without /T): a crash
      runner.crashed_at_s = +elapsed.toFixed(2)
      electron.child.kill('SIGKILL')
    }
    if (Date.now() > deadline) {
      runner.electron_killed_by_runner = true
      stopTree(electron)
      break
    }
    await sleep(200)
  }
  runner.electron_exit = await electron.exited
  runner.electron_wall_s = +((Date.now() - t0) / 1000).toFixed(2)
  if (!(await waitExit(monitor, (grace + 45) * 1000))) {
    runner.monitor_killed_by_runner = true
    stopTree(monitor)
  }
  runner.monitor_exit = await monitor.exited
  if (!args.keep) fs.rmSync(path.join(dir, 'electron-userdata'), { recursive: true, force: true })
  fs.writeFileSync(path.join(dir, 'runner.json'), JSON.stringify(runner, null, 2))

  const F = analyzeSession(dir)
  fs.writeFileSync(path.join(dir, 'analysis.json'), JSON.stringify({ ...F, summary: undefined, monitor: undefined }, null, 2))
  return { checks: spec.check(F, { minTrials: spec.minRewards ?? 1, softwareGl: args.softwareGl }), facts: sessionFacts(F) }
}

async function runLifecycle (name, spec) {
  const all = []
  const facts = []
  const runtime = spec.runtime || 'v03'
  for (const c of LIFECYCLE_CASES) {
    const dir = path.join(runDir, name, c.name)
    fs.mkdirSync(dir, { recursive: true })
    const readyFile = path.join(dir, 'monitor.ready')
    const runner = { case: c.name, runtime }
    const env = childEnv({
      MODE: c.mode,
      ...(c.hang ? { HANG: '1' } : {}),
      LOG: path.join(dir, 'lifecycle.log'),
      MARKER: path.join(dir, 'marker.txt'),
      WAIT_FOR_FILE: readyFile,
      PYTHONPYCACHEPREFIX: PYCACHE,
      // The v1 runtime records its session under DATA_DIR (lifecycle/child_runtime.py)
      ...(runtime === 'v1' ? { RUNTIME: 'v1', DATA_DIR: path.join(dir, 'data') } : {})
    })
    const electron = startLogged(`electron lifecycle ${c.name}`, ELECTRON, [LIFECYCLE_HARNESS], { logFile: path.join(dir, 'electron.stdio.log'), env })
    if (!electron.pid) fail(`could not start Electron: ${JSON.stringify(await electron.exited)}`)
    const grace = 20 // crash_hang: the watchdog ends the backend 10 s after Electron
    const monitor = startLogged(`monitor lifecycle ${c.name}`, PYTHONW, [MONITOR, 'watch', '--root-pid', String(electron.pid), '--out', dir,
      '--deadline-s', '90', '--grace-s', String(grace), '--kill-leftovers', '--ready-file', readyFile],
    { logFile: path.join(dir, 'monitor.log'), env: childEnv() })
    if (!(await waitExit(electron, 60000))) {
      runner.electron_killed_by_runner = true
      stopTree(electron)
    }
    runner.electron_exit = await electron.exited
    if (!(await waitExit(monitor, (grace + 45) * 1000))) {
      runner.monitor_killed_by_runner = true
      stopTree(monitor)
    }
    // Nothing of this case may still hold the backend's port (the next case binds it again)
    runner.port_taken_after = await portTaken(LIFECYCLE_PORT)
    fs.writeFileSync(path.join(dir, 'runner.json'), JSON.stringify(runner, null, 2))
    const L = analyzeLifecycle(dir, runtime)
    for (const ch of checkLifecycle(c.name, L)) all.push({ ...ch, name: `${c.name}: ${ch.name}` })
    facts.push(`${c.name}: ${lifecycleFacts(L)}`)
  }
  return { checks: all, facts: facts.join('\n             ') }
}

/** A scenario in the real program (designer/start.mjs), which may start it more than once */
async function runProgram (name, ctx) {
  const dir = path.join(runDir, name)
  const all = []
  const told = []
  const { starts, deadlineS } = PROGRAM_SCENARIOS[name]
  for (const start of starts) {
    const { command, args: argv, cwd, env, out } = programCommand(name, start, dir, { rendererDir: ctx.rendererDir, softwareGl: args.softwareGl })
    const electron = startLogged(`electron ${name}`, command, argv, { logFile: path.join(out, 'electron.stdio.log'), cwd, env })
    if (!electron.pid) fail(`could not start Electron: ${JSON.stringify(await electron.exited)}`)
    // The process that draws may take Windows longer than 10 s to clear away once its program was killed, on a busy PC
    const grace = 30
    const monitor = startLogged(`monitor ${name}`, PYTHONW, [MONITOR, 'watch', '--root-pid', String(electron.pid), '--out', out,
      '--deadline-s', String(deadlineS + 60), '--grace-s', String(grace), '--kill-leftovers'], { logFile: path.join(out, 'monitor.log'), env: childEnv() })
    // The scenario gives up by itself at its deadline
    const stopped = !(await waitExit(electron, 1000 * (deadlineS + 30))) && stopTree(electron)
    const exit = await electron.exited
    if (!(await waitExit(monitor, (grace + 45) * 1000))) stopTree(monitor)
    const { checks, facts } = judgeProgram(out, exit)
    const seen = readJson(path.join(out, 'monitor.json'))
    const p = processFacts(seen)
    const add = (check, ok, detail) => checks.push({ name: check, ok, detail: JSON.stringify(detail) })
    add('no_visible_or_console_window', !!seen && seen.visible_windows_of_tree.length === 0 && seen.new_console_windows.length === 0,
      seen ? { visible: seen.visible_windows_of_tree, new_consoles: seen.new_console_windows } : 'no monitor.json')
    add('nothing_left_running', !!seen && !stopped && p.leftovers.length === 0 && p.not_exited.length === 0 && p.killed_by_monitor.length === 0,
      { leftovers: p.leftovers, not_exited: p.not_exited, killed_by_monitor: p.killed_by_monitor, tracked: p.procs.length })
    all.push(...start ? checks.map(check => ({ ...check, name: `${start}: ${check.name}` })) : checks)
    told.push(start ? `${start}: ${facts}` : facts)
  }
  if (!args.keep) await clearProgram(dir)
  return { checks: all, facts: told.join('\n             ') }
}

// ---------------------------------------------------------------- final check: nothing we started still runs
function finalLeftoverCheck () {
  const expect = [] // { pid, exe, created, endedAt }
  for (const rec of started) {
    if (isRunning(rec)) leftoverNotes.push(`${rec.label}: ${rec.image} ${rec.pid} still running`)
  }
  const monitors = []
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name)
      if (e.isDirectory() && !['renderer', 'pycache', 'electron-userdata', 'sim'].includes(e.name)) walk(p)
      else if (e.name === 'monitor.json') monitors.push(readJson(p, {}))
    }
  }
  // Only this run's scenario folders: an earlier run's folders in a reused --out are not this run's
  for (const name of selected) if (fs.existsSync(path.join(runDir, name))) walk(path.join(runDir, name))
  for (const m of monitors) {
    for (const p of m.processes || []) expect.push({ pid: p.pid, exe: p.exe, created: p.created })
    for (const pid of [m.monitor_pid, m.monitor_launcher_pid]) if (pid) expect.push({ pid, exe: 'pythonw.exe', created: null, endedAt: m.ended })
  }
  const alive = aliveInfo([...new Set(expect.map(e => e.pid))])
  for (const e of expect) {
    if (isSameProcess(alive[String(e.pid)], e, runStartEpoch)) leftoverNotes.push(`${e.exe} ${e.pid} still running`)
  }
  return { name: 'no_process_left_by_this_run', ok: leftoverNotes.length === 0, detail: leftoverNotes.join('; ') || `${expect.length} processes checked` }
}

// ---------------------------------------------------------------- main
const results = []
let exitCode = 0
try {
  const needsSession = selected.some(n => SCENARIOS[n].kind === 'session')
  if (needsSession || selected.includes('sim')) await checkPythonPackages()
  const ctx = {}
  // Each session's harness serves the build itself, in rig mode (plan item REN-26), as the real program does
  if (selected.some(n => ['session', 'program'].includes(SCENARIOS[n].kind))) ctx.rendererDir = await buildRenderer()
  if (needsSession) ctx.appdata = writeFixture()
  for (const name of selected) {
    const spec = SCENARIOS[name]
    const t = Date.now()
    console.log(`  ---- ${name}: ${spec.about}`)
    fs.rmSync(path.join(runDir, name), { recursive: true, force: true }) // an earlier run's, in a reused --out
    let res
    if (spec.kind === 'selftest') res = await runSelftest(name)
    else if (spec.kind === 'lifecycle') res = await runLifecycle(name, spec)
    else if (spec.kind === 'program') res = await runProgram(name, ctx)
    else res = await runSession(name, spec, ctx)
    // A known failure (a check that fails on a known product defect where that defect is expected,
    // see checks.mjs) is reported on its own line and in results.json, but does not fail the scenario
    const failed = res.checks.filter(c => !c.ok && !c.known_failure)
    const known = res.checks.filter(c => !c.ok && c.known_failure)
    const passed = res.checks.filter(c => c.ok)
    const r = {
      scenario: name, about: spec.about, ok: failed.length === 0 && res.checks.length > 0, seconds: +secs(t),
      known_failures: known.map(c => c.name), checks: res.checks, facts: res.facts, dir: path.join(runDir, name)
    }
    results.push(r)
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'} ${name.padEnd(10)} ${String(r.seconds).padStart(5)} s  ${passed.length}/${res.checks.length} checks` +
      (known.length ? `, ${known.length} known failure${known.length > 1 ? 's' : ''}` : ''))
    console.log(`             ${res.facts}`)
    for (const c of failed) console.log(`       FAILED ${c.name}: ${c.detail.slice(0, 1500)}`)
    for (const c of known) {
      console.log(`       KNOWN FAILURE ${c.name}: ${c.known_failure}`)
      console.log(`         evidence: ${c.detail.slice(0, 1200)}`)
    }
  }
} catch (e) {
  console.error(`\ne2e: ${e.stack || e}`)
  exitCode = 2
} finally {
  stopAll() // nothing should be running any more; this only acts on processes this run started
  await sleep(500)
}

const final = finalLeftoverCheck()
console.log(`  ${final.ok ? 'PASS' : 'FAIL'} ${final.name}: ${final.detail}`)
if (!args.keep && !args.renderer) fs.rmSync(path.join(runDir, 'renderer'), { recursive: true, force: true })
const ok = exitCode === 0 && final.ok && results.length === selected.length && results.every(r => r.ok)
const knownFailures = results.flatMap(r => r.known_failures.map(c => `${r.scenario}: ${c}`))
// The CPU load during the run includes this run's own processes; the end snapshot is taken after
// they have stopped
const cpuDuring = cpuDuringRun.stop()
const loadAtEnd = await machineLoad()
fs.writeFileSync(path.join(runDir, 'results.json'), JSON.stringify({
  ok, started: new Date(T0).toISOString(), seconds: +secs(T0), repo: REPO_ROOT, selected, software_gl: args.softwareGl,
  ci: args.ci, known_failures: knownFailures, results, final,
  bench_lock: benchLock.record(),
  machine_load: { start: loadAtStart, during_run_cpu: cpuDuring, end: loadAtEnd }
}, null, 2))
benchLock.release()
console.log(`${ok ? 'PASSED' : 'FAILED'}: ${results.filter(r => r.ok).length}/${selected.length} scenarios in ${secs(T0)} s` +
  (knownFailures.length ? `, with ${knownFailures.length} KNOWN FAILURE${knownFailures.length > 1 ? 'S' : ''} (${knownFailures.join(', ')})` : '') +
  `; details in ${path.join(runDir, 'results.json')}`)
process.exit(exitCode || (ok ? 0 : 1))

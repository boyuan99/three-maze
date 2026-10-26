// Smoke test of the v1 experiment scene (plan item MOT-12) in Electron 44.7.0: the scene loads, its
// motion worker connects to the rig runtime and drives the scene from the simulated v1 device, in
// the two ways the app is served:
//   build  the production build (vite build), served over HTTP as rig mode serves the checkout's
//          dist/ (plan item REN-26) and the e2e bench serves its build
//   dev    the Vite dev server (npm run dev, npm run electron:dev)
//
//   node test/scenes/smoke.mjs [--only build,dev] [--seconds 3] [--software-gl] [--out DIR]
//                              [--no-wait] [--lock-wait S]
//
// For each way it starts the rig runtime with a simulated rig at 250 samples/s
// (test/backend/runtime/link_runtime_child.py: link server and session in one process, free
// loopback port, simulated devices only), opens #/v1/experiment?link=...&session=...&maze=Hallway04
// &displayMode=smooth in a hidden offscreen window (test/scenes/smoke-main.cjs), and lets the session
// run until the runtime ends it. It takes the bench lock shared (test/e2e/lib/benchLock.mjs): it uses
// no fixed port, so it may run beside other functional runs, never during a timing measurement.
//
// Checks per way: the session ended complete, with no alarm and nothing undelivered; the runtime's
// link log has exactly one pose per sample the device's reader handed to the session, in seq
// order; the motion client's hello names Electron, Chromium, three and Rapier; the runtime saw no
// missing heartbeat and no gap of 100 ms or more; the scene shows its end screen (the 4004 close);
// no page error, console error or crashed renderer; the worker was loaded as its own script (build:
// assets/worker-*.js; dev: /src/motion/worker.ts), and the build way requested nothing from a dev
// server. Output: results.json, the logs and each way's page record in the output folder.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { acquireBenchLock, BenchBusyError } from '../e2e/lib/benchLock.mjs'
import { freePort } from '../e2e/lib/ports.mjs'
import { childEnv, electronPath, PYTHON, REPO_ROOT, runToEnd, startLogged, stopTree, waitExit } from '../e2e/lib/proc.mjs'
import { serveDir } from '../e2e/lib/static-server.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RUNTIME = path.join(REPO_ROOT, 'test', 'backend', 'runtime', 'link_runtime_child.py')
const WAYS = ['build', 'dev']
const WORLD = 'hallway04'
const PERIOD_US = 4000
const DISPLAY_MODE = 'smooth'
// Forward runs, sideways steps and turns both ways, looped (as test/backend/runtime/test_link.py)
const ALL_AXES = {
  kind: 'segments',
  segments: [
    { durationS: 0.3, forwardCmPerS: 11.168 },
    { durationS: 0.25, yawDegPerS: 45, leftCmPerS: 3.0 },
    { durationS: 0.25, forwardCmPerS: -5.0, yawDegPerS: -90, leftCmPerS: -1.5 }
  ]
}

function parseArgs (argv) {
  const a = { only: WAYS, seconds: 3, softwareGl: false, out: null, noWait: false, lockWait: 3600 }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--only') a.only = argv[++i].split(',').map(s => s.trim()).filter(Boolean)
    else if (arg === '--seconds') a.seconds = Number(argv[++i])
    else if (arg === '--software-gl') a.softwareGl = true
    else if (arg === '--out') a.out = argv[++i]
    else if (arg === '--no-wait') a.noWait = true
    else if (arg === '--lock-wait') a.lockWait = Number(argv[++i])
    else { console.error(`unknown argument ${arg}`); process.exit(2) }
  }
  for (const way of a.only) if (!WAYS.includes(way)) { console.error(`unknown way ${way}: one of ${WAYS.join(', ')}`); process.exit(2) }
  return a
}

/** The rig runtime with a simulated rig; first() resolves with its URL, end() with its report */
function startRuntime (rigFile, dataRoot, sessionId, seconds, logFile) {
  const log = fs.openSync(logFile, 'a')
  const child = spawn(PYTHON, [RUNTIME, rigFile, dataRoot, sessionId, WORLD, String(seconds)], {
    cwd: REPO_ROOT, env: childEnv({ PYTHONIOENCODING: 'utf-8' }), stdio: ['ignore', 'pipe', log], windowsHide: true
  })
  fs.closeSync(log)
  const lines = []
  const waiting = []
  createInterface({ input: child.stdout }).on('line', (line) => {
    const next = waiting.shift()
    if (next) next.resolve(line)
    else lines.push(line)
  })
  const exited = new Promise(resolve => child.once('exit', code => {
    for (const w of waiting.splice(0)) w.reject(new Error(`the rig runtime exited (${code}); see ${logFile}`))
    resolve(code)
  }))
  const next = () => lines.length
    ? Promise.resolve(lines.shift())
    : child.exitCode !== null
      ? Promise.reject(new Error(`the rig runtime exited (${child.exitCode}); see ${logFile}`))
      : new Promise((resolve, reject) => waiting.push({ resolve, reject }))
  return {
    first: () => next().then(JSON.parse),
    end: () => next().then(JSON.parse),
    exited,
    stop: () => { if (child.exitCode === null) child.kill() }
  }
}

async function startDevServer (cacheDir) {
  const { createServer } = await import('vite')
  const exported = (await import(pathToFileURL(path.join(REPO_ROOT, 'vite.config.js')).href)).default
  const config = typeof exported === 'function' ? await exported({ command: 'serve', mode: 'development' }) : exported
  const port = await freePort()
  const server = await createServer({
    ...config, configFile: false, root: REPO_ROOT, cacheDir, clearScreen: false, logLevel: 'warn',
    server: { host: '127.0.0.1', port, strictPort: true }
  })
  await server.listen()
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() }
}

/** The failures of one way's run, as lines; none means it passed */
export function checkWay (way, run) {
  const failures = []
  const { end, page, log } = run
  if (run.error) return [run.error]
  if (end.state !== 'complete') failures.push(`the session ended ${end.state}, not complete`)
  if (end.alarms.length) failures.push(`alarms: ${end.alarms.join('; ')}`)
  if (!end.stream || end.stream.undelivered !== 0) failures.push(`samples undelivered: ${JSON.stringify(end.stream)}`)
  for (const key of ['pose_order_errors', 'client_errors', 'refused', 'stale_events']) {
    if (end.counts[key]) failures.push(`the runtime counted ${end.counts[key]} ${key}`)
  }
  const seqs = end.samples.map(s => s.seq)
  const poses = log.filter(r => r.event === 'pose.batch').flatMap(r => r.message.data.poses.map(p => p.seq))
  if (seqs.length < 100) failures.push(`only ${seqs.length} samples reached the session`)
  if (JSON.stringify(poses) !== JSON.stringify(seqs)) {
    failures.push(`poses (${poses.length}) are not one per sample (${seqs.length}) in seq order`)
  }
  const bad = log.filter(r => ['bad_message', 'bad_json', 'not_permitted', 'ignored'].includes(r.event))
  if (bad.length) failures.push(`the runtime refused ${bad.length} message(s), first: ${JSON.stringify(bad[0]).slice(0, 300)}`)
  const hello = log.find(r => r.event === 'hello')
  const versions = hello ? hello.message.data.versions : {}
  for (const [name, want] of Object.entries({ electron: '44.7.0', three: '0.169.0', 'rapier3d-compat': '0.14.0' })) {
    if (versions[name] !== want) failures.push(`the hello names ${name} ${versions[name]}, not ${want}`)
  }
  if (!versions.chromium) failures.push('the hello names no Chromium version')
  const closed = hello && log.find(r => r.event === 'closed' && r.client === hello.client)
  if (!closed) failures.push('the motion client never closed')
  else {
    if (closed.close_code !== 4004) failures.push(`the motion client closed with ${closed.close_code}, not 4004`)
    if (closed.missing_heartbeats !== 0) failures.push(`${closed.missing_heartbeats} heartbeat(s) missing`)
    if (!(closed.max_heartbeat_gap_us < 100000)) failures.push(`heartbeat gap ${closed.max_heartbeat_gap_us} us`)
  }
  if (page.error) failures.push(`page: ${page.error}`)
  if (page.renderProcessGone) failures.push(`renderer process gone: ${JSON.stringify(page.renderProcessGone)}`)
  const errors = (page.consoleMessages || []).filter(m => m.level === 'error')
  if (errors.length) failures.push(`${errors.length} console error(s), first: ${errors[0].message.split('\n')[0]}`)
  if (!page.scene || !page.scene.screen || page.scene.screen.kind !== 'ended') {
    failures.push(`the scene shows ${JSON.stringify(page.scene && page.scene.screen)}, not its end screen`)
  }
  if (!page.scene || JSON.stringify(page.scene.canvas) !== '[1280,720]') failures.push(`canvas ${JSON.stringify(page.scene && page.scene.canvas)}`)
  const urls = (page.requests || []).map(r => r.url)
  const worker = way === 'build' ? /\/assets\/worker-[^/]+\.js$/ : /\/src\/motion\/worker\.ts\b/
  if (!urls.some(u => worker.test(u))) failures.push(`the worker script was not requested (${worker})`)
  if (way === 'build') {
    const dev = urls.filter(u => /\/@vite\/|\/src\/|localhost:5173/.test(u))
    if (dev.length) failures.push(`the build requested dev-server URLs: ${dev.slice(0, 3).join(', ')}`)
  }
  return failures
}

async function runWay (way, args, outDir) {
  const wayDir = path.join(outDir, way)
  fs.mkdirSync(wayDir, { recursive: true })
  let app
  if (way === 'build') {
    const site = path.join(wayDir, 'site')
    const built = await runToEnd('build renderer', process.execPath, [path.join(REPO_ROOT, 'test', 'e2e', 'lib', 'build-renderer.mjs'), site, path.join(wayDir, 'vite-cache')],
      { timeoutMs: 180000, logFile: path.join(wayDir, 'build.log') })
    if (built.code !== 0) return { error: `building the renderer failed (exit ${built.code}); see ${path.join(wayDir, 'build.log')}` }
    app = await serveDir(site)
  } else {
    app = await startDevServer(path.join(wayDir, 'vite-cache'))
  }
  const rig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8'))
  Object.assign(rig.devices.ball, { periodUs: PERIOD_US, trajectory: ALL_AXES })
  delete rig.$schema
  const rigFile = path.join(wayDir, 'rig.json')
  fs.writeFileSync(rigFile, JSON.stringify(rig, null, 2))
  const runtime = startRuntime(rigFile, path.join(wayDir, 'data'), `ses-scene-smoke-${way}`, args.seconds, path.join(wayDir, 'runtime.log'))
  const pageFile = path.join(wayDir, 'page.json')
  try {
    const { url, session } = await runtime.first()
    // The display mode has no default (owner decision D17): the smoke names one
    const query = new URLSearchParams({ link: url, session, maze: 'Hallway04', world: WORLD, displayMode: DISPLAY_MODE }).toString()
    const electron = startLogged('electron', electronPath(), [path.join(HERE, 'smoke-main.cjs')], {
      logFile: path.join(wayDir, 'electron.log'),
      env: childEnv({ APP_URL: app.url, SCENE_QUERY: query, OUT_FILE: pageFile, SMOKE_SOFTWARE_GL: args.softwareGl ? '1' : '0', SMOKE_TIMEOUT_S: String(args.seconds + 60) })
    })
    const end = await runtime.end()
    if (!(await waitExit(electron, 90000))) {
      stopTree(electron)
      return { error: 'Electron did not finish within 90 s; stopped it' }
    }
    const page = JSON.parse(fs.readFileSync(pageFile, 'utf8'))
    const log = fs.readFileSync(path.join(end.folder, 'link.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
    return { end, page, log }
  } catch (error) {
    return { error: String(error && error.stack ? error.stack : error) }
  } finally {
    runtime.stop()
    await runtime.exited
    await app.close()
  }
}

function summary (run) {
  if (run.error) return ''
  const hello = run.log.find(r => r.event === 'hello')
  const closed = hello && run.log.find(r => r.event === 'closed' && r.client === hello.client)
  const poses = run.log.filter(r => r.event === 'pose.batch').reduce((n, r) => n + r.message.data.poses.length, 0)
  return `${run.end.samples.length} samples, ${poses} poses; heartbeats ${closed ? closed.heartbeats : '?'}, longest gap ` +
    `${closed ? closed.max_heartbeat_gap_us / 1000 : '?'} ms; screen "${run.page.scene && run.page.scene.screen ? run.page.scene.screen.text : ''}"`
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  if (!fs.existsSync(PYTHON)) { console.error(`scene smoke: no Python environment at ${PYTHON} (npm ci creates it)`); process.exit(2) }
  let lock
  try {
    lock = await acquireBenchLock({
      mode: 'shared', purpose: `test/scenes/smoke.mjs ${args.only.join(',')}`, wait: !args.noWait, timeoutS: args.lockWait,
      log: message => console.error(`scene smoke: ${message}`)
    })
  } catch (error) {
    if (error instanceof BenchBusyError) { console.error(`scene smoke: ${error.message}`); process.exit(2) }
    throw error
  }
  const outDir = args.out ? path.resolve(args.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-scene-smoke-'))
  fs.mkdirSync(outDir, { recursive: true })
  console.log(`scene smoke: ${args.only.join(', ')}${args.softwareGl ? ' (SwiftShader)' : ''}; output ${outDir}`)
  const results = {}
  let failed = 0
  try {
    for (const way of args.only) {
      const run = await runWay(way, args, outDir)
      const failures = checkWay(way, run)
      results[way] = { failures, summary: summary(run), end: run.end ? { ...run.end, samples: run.end.samples.length } : null }
      console.log(`  ${failures.length ? 'FAIL' : 'PASS'} ${way.padEnd(6)} ${results[way].summary}`)
      for (const failure of failures) console.log(`       ${failure}`)
      if (failures.length) failed++
    }
  } finally {
    lock.release()
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2))
  console.log(failed ? `FAILED: ${failed} of ${args.only.length}` : `PASSED: ${args.only.length} of ${args.only.length}`)
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()

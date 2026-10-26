// Electron smoke test of the render host (plan items REN-9 and REN-8): the six shipped mazes drawn
// through src/render, in Electron 44.7.0, without a visible window, and three mazes with an asset
// that cannot load.
//
//   npm run test:render                     all six mazes, the three asset-failure cases, then the
//                                           long-task check
//   node test/render/smoke.mjs --only Hallway04,Hallway02,missing-sky [--software-gl] [--out DIR]
//                              [--no-wait] [--lock-wait S] [--skip-long-tasks]
//
// It builds the development page (test/render/host.html) into a fresh folder, serves it on a free
// port and runs test/render/smoke-main.cjs, which loads each maze in a hidden offscreen window and
// records what the host drew. It takes the bench lock (test/e2e/lib/benchLock.mjs) shared: it uses
// no fixed port, so it may run beside other functional runs, never during a timing measurement.
//
// Checks per maze: no page error, console error or crashed renderer; every asset loaded, with its
// hash; the warm-up's ready report (plan item REN-8) and, after 600 frames of a scripted walk that
// shows and hides every mesh as a cue (half of them hidden at the warm-up), the same program and
// texture counts and no post-ready rise; the effective renderer settings (owner decision D7 a: no
// tone mapping, sRGB output, no shadows, the pixel ratio given, the high-performance GPU asked
// for); colour textures sRGB and no point-light shadows; each canonical pose drew the scene (not
// black for want of content, warm-up or pose), and at least one pose made draw calls and drew
// something other than black on a tenth of the frame (from the start, Example01's small room shows
// only a strip of floor); the frame loop ran on the window's requestAnimationFrame.
// Checks per asset-failure case (a missing texture, a missing sky, a texture whose request never
// ends): the page ends in an error that names the asset by its pointer and status, within the
// asset timeout plus ASSET_ERROR_GRACE_MS, not a hang or a silent fallback.
// Output: results.json and <maze>.png (the first canonical pose) in the output folder.
//
// Then, on the first shipped maze listed, the long-task check (plan items REN-11 and REN-12): the
// page warms up and runs the frame loop with the frame log and the long-task observer, and injects
// busy-waits of 60, 120 and 40 ms as tasks of their own and of 10 and 1 ms inside a timed handler.
// The 60 and 120 ms ones must each appear as one longtask entry lasting from the busy-wait's
// measured length minus 2 ms to its nominal length plus LONG_TASK_TOLERANCE_MS, the 40 ms one as
// none; the 10 ms handler as one handler entry within the same bounds, the 1 ms one as none; every
// report the host sent must be valid under the link protocol, and the frame indices contiguous from 0.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquireBenchLock, BenchBusyError } from '../e2e/lib/benchLock.mjs'
import { childEnv, electronPath, REPO_ROOT, runToEnd, startLogged, stopAll, stopTree, waitExit } from '../e2e/lib/proc.mjs'
import { serveDir } from '../e2e/lib/static-server.mjs'
import { linkErrors } from '../../src/protocol/validate.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
export const SHIPPED_MAZES = ['Example01', 'Hallway01', 'Hallway02', 'Hallway04', 'HallwaySerialMigrated', 'Hallway_fog']
/** test/render/hostPage.ts, ASSET_FAILURE_CASES: what each case's error must name, and its timeout */
export const ASSET_FAILURE_CASES = {
  'missing-texture': { pointer: /\/objects\/\d+\/material\/map\): failed, HTTP 404/, timeoutMs: 10000 },
  'missing-sky': { pointer: /\/skybox\): failed, HTTP 404/, timeoutMs: 10000 },
  'hanging-texture': { pointer: /\/objects\/\d+\/material\/map\): timeout, no answer within 1500 ms/, timeoutMs: 1500 }
}
/** The error must come within the asset timeout plus this, ms (the other assets load meanwhile) */
export const ASSET_ERROR_GRACE_MS = 5000
/** The page runs at 1280 x 720 CSS pixels and pixel ratio 1 (smoke-main.cjs) */
export const DRAWING_BUFFER = [1280, 720]
export const EXPECTED_SETTINGS = {
  toneMapping: 'NoToneMapping',
  toneMappingExposure: 1,
  outputColorSpace: 'srgb',
  colorManagement: true,
  shadows: false,
  pixelRatio: 1,
  clearColor: 0,
  clearAlpha: 1,
  'context.powerPreference': 'high-performance'
}
/** At least one canonical pose must draw something other than black on this share of the frame */
export const MIN_LIT_SHARE = 0.1
/** Frames the loop must draw in its second on requestAnimationFrame */
export const MIN_LOOP_FRAMES = 10
/** A long-task entry may last this much longer than the busy-wait it covers, ms (fixed before any result) */
export const LONG_TASK_TOLERANCE_MS = 15
/** The threshold of a long task (PerformanceLongTaskTiming) and of a timed handler (src/render/longTasks.ts), ms */
export const LONG_TASK_MS = 50
export const HANDLER_MS = 3

function parseArgs (argv) {
  const a = { only: null, softwareGl: false, out: null, noWait: false, lockWait: 3600, skipLongTasks: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--only') a.only = argv[++i]
    else if (arg === '--software-gl') a.softwareGl = true
    else if (arg === '--out') a.out = argv[++i]
    else if (arg === '--no-wait') a.noWait = true
    else if (arg === '--lock-wait') a.lockWait = Number(argv[++i])
    else if (arg === '--skip-long-tasks') a.skipLongTasks = true
    else { console.error(`unknown argument ${arg}`); process.exit(2) }
  }
  return a
}

/** The failures of one asset-failure case's result, as lines; none means it passed */
export function checkAssetFailure (result) {
  const failures = []
  const expected = ASSET_FAILURE_CASES[result.maze]
  if (result.error) failures.push(`page error: ${String(result.error).split('\n')[0]}`)
  if (result.renderProcessGone) failures.push(`renderer process gone: ${JSON.stringify(result.renderProcessGone)}`)
  if (result.error) return failures
  if (!result.assetError) failures.push('the maze loaded and warmed up although an asset could not load')
  else if (!/did not load/.test(result.assetError) || !expected.pointer.test(result.assetError)) {
    failures.push(`the error does not name the asset as expected (${expected.pointer}): ${result.assetError}`)
  }
  if (!(result.assetErrorMs <= expected.timeoutMs + ASSET_ERROR_GRACE_MS)) {
    failures.push(`the error came after ${Math.round(result.assetErrorMs)} ms (allowed ${expected.timeoutMs + ASSET_ERROR_GRACE_MS})`)
  }
  return failures
}

/** The failures of one maze's result, as lines; none means it passed */
export function checkMaze (result) {
  if (ASSET_FAILURE_CASES[result.maze]) return checkAssetFailure(result)
  const failures = []
  if (result.error) failures.push(`page error: ${String(result.error).split('\n')[0]}`)
  if (result.renderProcessGone) failures.push(`renderer process gone: ${JSON.stringify(result.renderProcessGone)}`)
  const errors = (result.consoleMessages || []).filter(m => m.level === 'error')
  if (errors.length) failures.push(`${errors.length} console error(s), first: ${errors[0].message.split('\n')[0]} (${errors[0].source})`)
  if (result.error) return failures

  const notLoaded = result.assets.filter(asset => !asset.loaded || asset.status !== 'loaded' || !/^[0-9a-f]{64}$/.test(asset.sha256 || ''))
  if (notLoaded.length) failures.push(`assets not loaded, or without a hash: ${notLoaded.map(asset => asset.url).join(', ')}`)
  // Warm-up before ready and the post-ready monitor (REN-8)
  const ready = result.ready
  const walk = result.trajectory
  if (!ready || ready.kind !== 'ready') failures.push('no ready report')
  else {
    if (!(ready.programs > 0)) failures.push('the ready report counts no shader program')
    if (ready.assets.length !== new Set(result.assets.map(asset => asset.url)).size) failures.push(`the ready report lists ${ready.assets.length} asset hashes`)
    if (!walk || walk.frames !== 600) failures.push('no scripted walk of 600 frames after ready')
    else {
      if (walk.programs !== ready.programs || walk.textures !== ready.textures) {
        failures.push(`counts after the walk (${walk.programs} programs, ${walk.textures} textures) differ from ready (${ready.programs}, ${ready.textures})`)
      }
      if (walk.postReadyRises !== 0) failures.push(`${walk.postReadyRises} post-ready rise(s): ${JSON.stringify(walk.rises.slice(0, 3))}`)
      if (walk.toggles < walk.cues) failures.push(`only ${walk.toggles} cue toggles for ${walk.cues} cues`)
    }
  }
  for (const [name, expected] of Object.entries(EXPECTED_SETTINGS)) {
    if (result.info.settings[name] !== expected) failures.push(`setting ${name} is ${JSON.stringify(result.info.settings[name])}, expected ${JSON.stringify(expected)}`)
  }
  if (result.info.drawingBuffer.join('x') !== DRAWING_BUFFER.join('x')) {
    failures.push(`drawing buffer ${result.info.drawingBuffer.join('x')}, expected ${DRAWING_BUFFER.join('x')}`)
  }
  if (!(result.info.programs > 0)) failures.push('no shader program was compiled')
  const notSrgb = result.colorMapSpaces.filter(space => space !== 'srgb')
  if (notSrgb.length) failures.push(`colour textures not sRGB: ${notSrgb.join(', ')}`)
  if (result.pointLightShadows !== 0) failures.push(`${result.pointLightShadows} point light(s) cast shadows`)
  for (const pose of result.poses) {
    if (pose.outcome !== 'scene') failures.push(`pose seq ${pose.pose.seq} drew ${pose.outcome}, not the scene`)
  }
  if (!result.poses.some(pose => pose.calls > 0)) failures.push('no canonical pose made a draw call')
  const lit = Math.max(...result.poses.map(pose => pose.nonBlack))
  if (!(lit >= MIN_LIT_SHARE)) failures.push(`no canonical pose drew more than ${(100 * lit).toFixed(1)} % of the frame (need ${100 * MIN_LIT_SHARE} %)`)
  if (!(result.loopFrames >= MIN_LOOP_FRAMES)) failures.push(`the frame loop drew ${result.loopFrames} frame(s) in 1 s (need ${MIN_LOOP_FRAMES})`)
  return failures
}

/** The entries of one type that overlap an injected busy-wait */
function covering (entries, injection, type) {
  return entries.filter(e => e.entry === type
    && e.t_start_us / 1000 <= injection.endMs && (e.t_start_us + e.duration_us) / 1000 >= injection.startMs
    && (type !== 'handler' || e.name === 'smoke_handler'))
}

/** The failures of the long-task check, as lines; none means it passed */
export function checkLongTasks (result) {
  const failures = []
  if (result.error) return [`page error: ${String(result.error).split(/\r?\n/)[0]}`]
  if (result.renderProcessGone) failures.push(`renderer process gone: ${JSON.stringify(result.renderProcessGone)}`)
  for (const type of ['longtask', 'long-animation-frame']) {
    if (!(result.observed || []).includes(type)) failures.push(`the page's PerformanceObserver does not observe ${type}`)
  }
  const reports = result.reports || []
  for (const [i, report] of reports.entries()) {
    const errors = linkErrors({ type: 'render.report', t: 0, data: report })
    if (errors.length) failures.push(`report ${i} (${report.kind}) is not valid: ${errors[0].path} ${errors[0].message}`)
  }
  const frames = reports.flatMap(r => r.kind === 'frames' ? r.frames : [])
  if (!frames.length) failures.push('the frame log sent no frame')
  else if (frames.some((f, i) => f.frame !== i)) failures.push('the frame indices are not contiguous from 0')
  const entries = reports.flatMap(r => r.kind === 'long_tasks' ? r.entries : [])
  if (!(result.injected || []).length) failures.push('nothing was injected')
  for (const injection of result.injected || []) {
    const type = injection.kind === 'task' ? 'longtask' : 'handler'
    const found = covering(entries, injection, type)
    const what = `the ${injection.ms} ms busy-wait (${injection.kind})`
    if (injection.ms < (type === 'longtask' ? LONG_TASK_MS : HANDLER_MS)) {
      if (found.length) failures.push(`${what} gave ${found.length} ${type} entry or entries (${found.map(e => e.duration_us / 1000).join(', ')} ms); expected none`)
      continue
    }
    if (found.length !== 1) {
      failures.push(`${what} gave ${found.length} ${type} entries; expected one`)
      continue
    }
    const ms = found[0].duration_us / 1000
    const low = injection.endMs - injection.startMs - 2
    const high = injection.ms + LONG_TASK_TOLERANCE_MS
    if (ms < low || ms > high) failures.push(`${what} gave a ${ms} ms ${type} entry; expected ${low.toFixed(1)} to ${high} ms`)
  }
  return failures
}

function longTaskSummary (result) {
  if (result.error) return ''
  const entries = (result.reports || []).flatMap(r => r.kind === 'long_tasks' ? r.entries : [])
  const parts = (result.injected || []).map(injection => {
    const found = covering(entries, injection, injection.kind === 'task' ? 'longtask' : 'handler')
    return `${injection.kind} ${injection.ms} ms -> ${found.length ? found.map(e => `${e.duration_us / 1000} ms`).join(' + ') : 'none'}`
  })
  const frames = (result.reports || []).reduce((n, r) => n + (r.kind === 'frames' ? r.frames.length : 0), 0)
  const animationFrames = entries.filter(e => e.entry === 'long-animation-frame').length
  return `${parts.join('; ')}; ${frames} frames logged; ${animationFrames} long-animation-frame entries`
}

function summary (result) {
  if (result.error) return ''
  if (ASSET_FAILURE_CASES[result.maze]) return `error after ${Math.round(result.assetErrorMs)} ms: ${result.assetError}`
  const lit = Math.max(...result.poses.map(pose => pose.nonBlack))
  const calls = result.poses.map(pose => pose.calls).join('/')
  return `loaded in ${Math.round(result.loadMs)} ms, warmed up in ${Math.round(result.warmupMs)} ms ` +
    `(ready ${Math.round(result.ready.warmup_us / 1000)} ms after loading began); draw calls ${calls}; ` +
    `${result.ready.programs} programs, ${result.ready.textures} textures, ${result.ready.geometries} geometries at ready; ` +
    `after ${result.trajectory.frames} frames and ${result.trajectory.toggles} cue toggles ${result.trajectory.programs}/` +
    `${result.trajectory.textures}, ${result.trajectory.postReadyRises} rises; up to ${(100 * lit).toFixed(0)} % of the frame drawn; ` +
    `loop ${result.loopFrames} frames/s; assets ${result.assets.filter(a => a.loaded).length}/${result.assets.length}`
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  const all = [...SHIPPED_MAZES, ...Object.keys(ASSET_FAILURE_CASES)]
  const mazes = args.only ? args.only.split(',').map(s => s.trim()).filter(Boolean) : all
  for (const maze of mazes) {
    if (!all.includes(maze)) { console.error(`unknown maze ${maze}: one of ${all.join(', ')}`); process.exit(2) }
  }
  // The long-task check runs on the first shipped maze listed (an asset-failure case has no frames)
  const longTasksMaze = args.skipLongTasks ? '' : (mazes.find(maze => SHIPPED_MAZES.includes(maze)) ?? '')
  let lock
  try {
    lock = await acquireBenchLock({
      mode: 'shared', purpose: `test/render/smoke.mjs ${mazes.join(',')}`, wait: !args.noWait, timeoutS: args.lockWait,
      log: message => console.error(`render smoke: ${message}`)
    })
  } catch (error) {
    if (error instanceof BenchBusyError) { console.error(`render smoke: ${error.message}`); process.exit(2) }
    throw error
  }

  const outDir = args.out ? path.resolve(args.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-render-smoke-'))
  fs.mkdirSync(outDir, { recursive: true })
  fs.rmSync(path.join(outDir, 'results.json'), { force: true })
  const siteDir = path.join(outDir, 'site')
  console.log(`render smoke: ${mazes.join(', ')}${args.softwareGl ? ' (SwiftShader)' : ''}; output ${outDir}`)

  const built = await runToEnd('build page', process.execPath, [path.join(HERE, 'build-page.mjs'), siteDir, path.join(outDir, 'vite-cache')],
    { timeoutMs: 180000, logFile: path.join(outDir, 'build.log') })
  if (built.code !== 0) {
    console.error(`render smoke: building the page failed (exit ${built.code}); see ${path.join(outDir, 'build.log')}`)
    process.exit(1)
  }
  const server = await serveDir(siteDir, { hangPrefix: '/__hang/' })
  let electron
  try {
    electron = startLogged('electron', electronPath(), [path.join(HERE, 'smoke-main.cjs')], {
      logFile: path.join(outDir, 'electron.log'),
      env: childEnv({
        APP_URL: server.url, OUT_DIR: outDir, MAZES: mazes.join(','), SMOKE_SOFTWARE_GL: args.softwareGl ? '1' : '0',
        LONG_TASKS_MAZE: longTasksMaze
      })
    })
    const timeoutMs = (30 + 60 * (mazes.length + (longTasksMaze ? 1 : 0))) * 1000
    if (!(await waitExit(electron, timeoutMs))) {
      stopTree(electron)
      console.error(`render smoke: Electron did not finish within ${timeoutMs / 1000} s; stopped it`)
    }
  } finally {
    await server.close()
    lock.release()
  }

  const resultsFile = path.join(outDir, 'results.json')
  if (!fs.existsSync(resultsFile)) {
    console.error(`render smoke: no results.json; see ${path.join(outDir, 'electron.log')}`)
    process.exit(1)
  }
  const results = JSON.parse(fs.readFileSync(resultsFile, 'utf8'))
  let failed = 0
  console.log(`Electron ${results.electron} (Chrome ${results.chrome}); WebGL ${results.mazes.find(m => m.webgl)?.webgl?.renderer ?? '?'}`)
  for (const result of results.mazes) {
    const failures = checkMaze(result)
    result.failures = failures
    if (failures.length) failed++
    console.log(`  ${failures.length ? 'FAIL' : 'PASS'} ${result.maze.padEnd(22)} ${summary(result)}`)
    for (const line of failures) console.log(`       ${line}`)
    // Electron's warning that the test page sets no Content-Security-Policy is not about the host
    const warnings = (result.consoleMessages || []).filter(m => m.level === 'warning' && !/Electron Security Warning/.test(m.message))
    for (const warning of warnings) console.log(`       warning: ${warning.message.split('\n')[0]} (${warning.source})`)
  }
  let longTasksFailed = false
  if (longTasksMaze) {
    const result = results.longTasks ?? { error: 'the long-task page gave no result' }
    const failures = checkLongTasks(result)
    result.failures = failures
    results.longTasks = result
    longTasksFailed = failures.length > 0
    console.log(`  ${longTasksFailed ? 'FAIL' : 'PASS'} ${'long tasks'.padEnd(22)} ${longTaskSummary(result)}`)
    for (const line of failures) console.log(`       ${line}`)
  }
  results.lock = lock.record()
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2))
  const longTaskLine = longTasksMaze ? `, long-task check ${longTasksFailed ? 'failed' : 'passed'}` : ''
  console.log(`${failed || longTasksFailed ? 'FAILED' : 'PASSED'}: ${results.mazes.length - failed}/${results.mazes.length} mazes${longTaskLine}; details in ${resultsFile}`)
  process.exit(failed || longTasksFailed ? 1 : 0)
}

process.on('SIGINT', () => {
  stopAll()
  process.exit(130)
})
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => {
    stopAll()
    console.error(error)
    process.exit(1)
  })
}

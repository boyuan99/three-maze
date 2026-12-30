// Electron smoke test of the render host (plan items REN-9 and REN-8): every maze of public/mazes
// drawn through src/render, in Electron 44.7.0, without a visible window, and three mazes with an
// asset that cannot load.
//
//   npm run test:render                     every maze, the three asset-failure cases, the long-task
//                                           check, then three experiments with several worlds
//   node test/render/smoke.mjs --only Hallway04,Hallway02,missing-sky,day-to-night [--software-gl]
//                              [--out DIR] [--no-wait] [--lock-wait S] [--skip-long-tasks]
//
// It builds the development page (test/render/host.html) into a fresh folder, serves it on a free
// port and runs test/render/smoke-main.cjs, which loads each maze in a hidden offscreen window and
// records what the host drew. It takes the bench lock (test/e2e/lib/benchLock.mjs) shared: it uses
// no fixed port, so it may run beside other functional runs, never during a timing measurement.
//
// Checks per maze: no page error, console error or crashed renderer; every asset loaded, with its
// hash; the warm-up's ready report, one GPU texture per image and, after 600 frames of a walk that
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
// Then, on the first maze listed, the long-task check (plan items REN-11 and REN-12): the
// page warms up and runs the frame loop with the frame log and the long-task observer, and injects
// busy-waits of 60, 120 and 40 ms as tasks of their own and of 10 and 1 ms inside a timed handler.
// The 60 and 120 ms ones must each appear as one longtask entry lasting from the busy-wait's
// measured length minus 2 ms to its nominal length plus LONG_TASK_TOLERANCE_MS, the 40 ms one as
// none; the 10 ms handler as one handler entry within the same bounds, the 1 ms one as none; every
// report the host sent must be valid under the link protocol, and the frame indices contiguous from 0.
//
// Last, WORLD_CASES: every world of an experiment in one host, and a walk from one to the next by a cut, a
// fade and a blank (hostPage.ts, worldsSmoke). Every frame shows the world its pose is in; nothing is
// compiled or uploaded at a change; an image or sky that several worlds have was uploaded once; every
// picture taken is that of a host with that world alone, under so much of the colour; the frame log names
// the world of every frame; and the graphics context is given back at the end. The pictures are in
// <experiment>/ in the output folder: look at them.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { acquireBenchLock, BenchBusyError } from '../e2e/lib/benchLock.mjs'
import { childEnv, electronPath, REPO_ROOT, runToEnd, startLogged, stopAll, stopTree, waitExit } from '../e2e/lib/proc.mjs'
import { serveDir } from '../e2e/lib/static-server.mjs'
import { linkErrors } from '../../src/protocol/validate.js'
import { listMazes } from './mazes.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
/** test/render/hostPage.ts, ASSET_FAILURE_CASES: what each case's error must name, and its timeout */
export const ASSET_FAILURE_CASES = {
  'missing-texture': { pointer: /\/objects\/\d+\/material\/map\): failed, HTTP 404/, timeoutMs: 10000 },
  'missing-sky': { pointer: /\/skybox\): failed, HTTP 404/, timeoutMs: 10000 },
  'hanging-texture': { pointer: /\/objects\/\d+\/material\/map\): timeout, no answer within 1500 ms/, timeoutMs: 1500 }
}
/**
 * Experiments with several worlds: one of public/experiments whose worlds have skies of their own and
 * shadows, one whose worlds share a sky and an image, and one made up (hostPage.ts, MADE_UP), in which two of
 * three worlds share a sky, but not their lights
 */
export const WORLD_CASES = ['day-to-night', 'context-random', 'lamp-by-day']
/** A pixel may be this far off, of 255, where a colour is laid over the picture: two roundings to 8 bits */
export const COVER_TOLERANCE = 1.6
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
    // A sky adds textures of three's own (its cube map and reflections), so only mazes without one are counted
    if (!result.assets.some(asset => asset.kind === 'skybox') && ready.textures !== result.images) {
      failures.push(`${ready.textures} GPU textures for ${result.images} image(s): an image shown by several objects is uploaded once`)
    }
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

/** The failures of one experiment with several worlds, as lines; none means it passed */
export function checkWorlds (result) {
  const failures = []
  if (result.error) return [`page error: ${String(result.error).split(/\r?\n/)[0]}`]
  if (result.renderProcessGone) failures.push(`renderer process gone: ${JSON.stringify(result.renderProcessGone)}`)
  const errors = (result.consoleMessages || []).filter(m => m.level === 'error')
  if (errors.length) {
    failures.push(`${errors.length} console error(s), first: ${errors[0].message.split('\n')[0]} (${errors[0].source})`)
  }
  const { ready, after, images, changes, frames, pictures } = result

  // Everything is on the GPU at ready, once, and nothing comes at a change
  if (images.textureUploads !== images.textures || images.skyUploads !== images.skies) {
    failures.push(`${images.textureUploads} image and ${images.skyUploads} sky uploads for ${images.textures} images ` +
      `and ${images.skies} skies in ${result.worlds.length} worlds`)
  }
  for (const count of ['programs', 'textures', 'geometries']) {
    if (after[count] !== ready[count]) failures.push(`${after[count]} ${count} after the walk, ${ready[count]} at ready`)
  }
  if (after.uploads || after.postReadyRises) {
    failures.push(`${after.uploads} upload(s) and ${after.postReadyRises} rise(s) after ready: ` +
      JSON.stringify(after.rises))
  }

  // The world changes with the epoch of the pose, by each of the three transitions. Where the agent has kept its place, a
  // fade shows the old world with its poses in the new one, until half time
  const worldOf = ({ epoch, ms }) => {
    const { from, to, seq, kept, transition: { duration = 0 } } = changes[Math.max(0, epoch - 1)]
    return epoch === 0 || (kept && ms < 50 * seq + 500 * duration) ? from : to
  }
  const wrong = frames.find(f => f.world !== worldOf(f))
  if (wrong) {
    failures.push(`a frame shows ${wrong.world} with a pose of epoch ${wrong.epoch}, which is in ${worldOf(wrong)}`)
  }
  const [cut, fade, blank, fadeAround, cutAround] = changes
  /** The frames from a change on, for as long as its transition lasts; of a cut those of one sample */
  const during = ({ seq, transition: { duration = 0.05 } }) => {
    const from = seq * 50 - 0.01
    return frames.filter(({ ms }) => ms >= from && ms < from + 1000 * duration)
  }
  if (![cut, cutAround].flatMap(during).every(f => f.outcome === 'scene' && f.share === 0)) failures.push('something lies over the cut')
  for (const one of [fade, fadeAround]) {
    for (const f of during(one)) {
      const share = 1 - Math.abs((f.ms - one.seq * 50) / 500 - 1)
      if (Math.abs(f.share - share) > 1e-6) {
        failures.push(`the fade has ${f.share} of its colour at ${f.ms} ms, not ${share}`)
      }
    }
    if (during(one).length < 55) failures.push(`only ${during(one).length} frames in the fade of 1 s`)
  }
  // Round the agent the world changes while it goes on: every frame is a little farther than the one before
  for (const one of [fadeAround, cutAround]) {
    const near = frames.filter(({ ms }) => ms > one.seq * 50 - 100 && ms < one.seq * 50 + 100)
    const steps = near.slice(1).map(({ at: [x, z] }, i) => Math.hypot(x - near[i].at[0], z - near[i].at[1]))
    if (near.length < 10 || Math.min(...steps) < 0.9 * Math.max(...steps)) {
      failures.push(`the agent does not go on over the change at sample ${one.seq}: steps of ${steps.map(cm => cm.toFixed(3)).join(', ')} cm`)
    }
  }
  if (!during(blank).every(f => f.outcome === 'color' && f.share === 1)) {
    failures.push('the blank shows something else than its colour')
  }
  const covered = list => list.filter(f => f.share > 0).length
  if (covered(frames) !== [fade, blank, fadeAround].reduce((sum, one) => sum + covered(during(one)), 0)) {
    failures.push('a colour lies over the world outside of a transition')
  }

  // The frame log names the world of every frame, one per batch
  for (const [i, report] of result.reports.entries()) {
    const invalid = linkErrors({ type: 'render.report', t: 0, data: report })
    if (invalid.length) failures.push(`report ${i} is not valid: ${invalid[0].path} ${invalid[0].message}`)
  }
  const place = ({ world, epoch, seq }) => `${world} ${epoch} ${seq}`
  const logged = result.reports.flatMap(r => r.kind === 'frames' ? r.frames.map(f => ({ ...f, world: r.world })) : [])
    .filter(f => f.seq !== undefined)
  if (logged.map(place).join() !== frames.map(place).join()) {
    failures.push('the frame log does not have the worlds of the frames')
  }

  // The pictures: exactly the world, or the world under the colour
  if (pictures.length !== 11) failures.push(`${pictures.length} pictures, not 11`)
  for (const { name, share, most, differing, outcome, nonBlack } of pictures) {
    const tolerance = share > 0 && share < 1 ? COVER_TOLERANCE : 0
    if (most > tolerance) {
      failures.push(`picture ${name} (${outcome}, ${share.toFixed(3)} of the colour) is up to ${most} off, ` +
        `and by more than 1 at ${(100 * differing).toFixed(2)} % of its pixels`)
    }
    if (nonBlack < MIN_LIT_SHARE) failures.push(`picture ${name} is all but black`)
  }
  if (!result.contextLost) failures.push('the graphics context was not given back')
  return failures
}

function worldsSummary (result) {
  if (result.error) return ''
  const { images, ready, frames, changes, pictures } = result
  const took = frames.map(f => f.tookMs).sort((a, b) => a - b)
  // The first frame of each new world, which one that is not warmed up would hold up
  const first = changes.map((_, i) => frames.find(f => f.epoch === i + 1)?.tookMs ?? NaN)
  return `${result.worlds.length} worlds warmed up in ${Math.round(result.warmupMs)} ms: ${ready.programs} programs, ` +
    `${ready.textures} textures; ${images.textures} images and ${images.skies} skies uploaded once; frame callbacks ` +
    `${took[Math.floor(took.length / 2)].toFixed(1)} ms (median), at a change of worlds ` +
    `${first.map(ms => ms.toFixed(1)).join('/')} ms; pictures up to ${Math.max(...pictures.map(p => p.most))} of 255 off`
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
  const all = [...listMazes().map(maze => maze.name), ...Object.keys(ASSET_FAILURE_CASES)]
  const wanted = args.only ? args.only.split(',').map(s => s.trim()).filter(Boolean) : [...all, ...WORLD_CASES]
  const mazes = wanted.filter(name => !WORLD_CASES.includes(name))
  const experiments = wanted.filter(name => WORLD_CASES.includes(name))
  for (const maze of mazes) {
    if (all.includes(maze)) continue
    console.error(`unknown maze ${maze}: one of ${[...all, ...WORLD_CASES].join(', ')}`)
    process.exit(2)
  }
  // The long-task check runs on the first maze listed (an asset-failure case has no frames)
  const longTasksMaze = args.skipLongTasks ? '' : (mazes.find(maze => !ASSET_FAILURE_CASES[maze]) ?? '')
  let lock
  try {
    lock = await acquireBenchLock({
      mode: 'shared', purpose: `test/render/smoke.mjs ${wanted.join(',')}`, wait: !args.noWait, timeoutS: args.lockWait,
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
  console.log(`render smoke: ${wanted.join(', ')}${args.softwareGl ? ' (SwiftShader)' : ''}; output ${outDir}`)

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
        LONG_TASKS_MAZE: longTasksMaze, WORLDS: experiments.join(',')
      })
    })
    const timeoutMs = (30 + 60 * (wanted.length + (longTasksMaze ? 1 : 0))) * 1000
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
  const webgl = results.mazes.find(m => m.webgl)?.webgl.renderer
  console.log(`Electron ${results.electron} (Chrome ${results.chrome})${webgl ? `; WebGL ${webgl}` : ''}`)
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
  let worldsFailed = 0
  for (const result of results.worlds) {
    const failures = checkWorlds(result)
    result.failures = failures
    if (failures.length) worldsFailed++
    console.log(`  ${failures.length ? 'FAIL' : 'PASS'} ${result.maze.padEnd(22)} ${worldsSummary(result)}`)
    for (const line of failures) console.log(`       ${line}`)
  }
  results.lock = lock.record()
  fs.writeFileSync(resultsFile, JSON.stringify(results, null, 2))
  const { mazes: { length: ofMazes }, worlds: { length: ofExperiments } } = results
  const parts = [
    ...(ofMazes ? [`${ofMazes - failed}/${ofMazes} mazes`] : []),
    ...(longTasksMaze ? [`long-task check ${longTasksFailed ? 'failed' : 'passed'}`] : []),
    ...(ofExperiments ? [`${ofExperiments - worldsFailed}/${ofExperiments} experiments with several worlds`] : [])
  ]
  const isBad = failed > 0 || longTasksFailed || worldsFailed > 0
  console.log(`${isBad ? 'FAILED' : 'PASSED'}: ${parts.join(', ')}; details in ${resultsFile}`)
  process.exit(isBad ? 1 : 0)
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

// Smoke test of the v1 experiment scene (plan item MOT-12) in Electron 44.7.0: the scene loads, its
// motion worker connects to the rig runtime and drives the scene from the simulated v1 device, in
// the two ways the app is served, and with every kind of scene:
//   build   the production build (vite build), served over HTTP as rig mode serves the checkout's
//           dist/ (plan item REN-26) and the e2e bench serves its build; the v0 maze Hallway04
//   dev     the Vite dev server (npm run dev, npm run electron:dev); the same maze
//   teensy  the production build and the same maze with today's ball: the device sends what the Teensy of a
//           v0.3 rig sends (profile legacy-v0.3), 20 samples/s
//   file    the production build with an experiment file, the ready-made design linear-track
//   worlds  the production build with an experiment of three worlds (three-tracks.experiment.json): its
//           task takes the ball from one to the next by a cut, a blank and a fade, twice, asks for a
//           reward at the end of each trial, and ends the session. In the second trial an operator holds
//           the agent, puts it back to the start, blanks the screen for a moment, and lets it go. Its trials are
//           drawn from the seed that the scene is given, as in every session of an experiment that asks for that
//   design  the production build with a ready-made design of three worlds as it comes, three-rooms: the
//           ball runs through the doors and back until the launcher ends the session. It starts with another
//           size of the reward than its file says, as an operator chooses it before a session
//   around  the three tracks again, with a task that changes the world twice on every run around the ball, which keeps
//           its place and runs on (inPlace.mjs): by a cut, and by a fade
//   slowly  the same with today's ball and its 20 samples/s, where a picture that stood still for a sample would be seen
//   fault, black, still
//           the experiment of `worlds` again, but as soon as the second world was seen the picture is lost: every
//           draw call fails, or the window loses its graphics context, or its page hangs
//
//   node test/scenes/smoke.mjs [--only build,dev,teensy,file,worlds,design,around,slowly,fault,black,still] [--seconds 8]
//                              [--view] [--software-gl] [--out DIR] [--no-wait] [--lock-wait S]
//
// --view opens the operator's live view of the session beside the scene (viewPage.ts), in the ways that open an
// experiment file from the build. All checks stay the same, so the view disturbs neither the record nor the picture, and
// it has to be live itself, to say nothing else, and to compile no shader once it is.
//
// For each of the first four it starts the rig runtime with a simulated rig, but for `teensy` at 250 samples/s
// (test/backend/runtime/link_runtime_child.py: link server and session in one process, free
// loopback port, simulated devices only), opens #/v1/experiment?link=...&session=...&maze=Hallway04
// (or &experiment=<file>) &displayMode=smooth in a hidden offscreen window (test/scenes/smoke-main.cjs),
// and lets the session run until the runtime ends it. The others run as a session on a rig does, on
// the runtime as its launcher starts it (python -m threemaze.runtime.process), with the same rig: the
// session begins when the scene is ready and its frame clock checked, 5 s later, and the process stays
// until it is told to stop. An offscreen window is on no display whose rate its frames could have, so its
// clock fails the check, which the runtime allows only if it is told to, with an alarm. It takes the
// bench lock shared (test/e2e/lib/benchLock.mjs): it uses no fixed port, so it may run beside other
// functional runs, never during a timing measurement.
//
// Checks per way: the session ended complete, with no alarm and nothing undelivered; the runtime's
// pose.tsv has exactly one pose per sample the device's reader handed to the session, in seq
// order; the motion client's hello names Electron, Chromium, three and Rapier; the runtime saw no
// missing heartbeat and no gap of 100 ms or more; the scene shows its end screen (the 4004 close);
// no page error, console error or crashed renderer; the worker was loaded as its own script (build:
// assets/worker-*.js; dev: /src/motion/worker.ts), and the build way requested nothing from a dev
// server.
// And what the render host sent reached the runtime through the render port, the motion worker and
// the link (plan items REN-8, REN-11, REN-12, REN-4, DPR-07, DPR-20), in the session folder: one
// pose.tsv row per samples.tsv row, with the same seqs in the same order; frames.tsv rows, frame 0
// on without a gap to the last sample, in the session's world, as many as the runtime's telemetry
// counted; a longtask row in longtasks.jsonl for the busy-wait smoke-main.cjs runs in the page; one
// render ready event in events.jsonl, the same report in session.json render (host main); and a
// frame-clock self-test, so that the telemetry's clock_check is no longer pending. The session runs
// 8 s by default, so that the self-test, 5 s after ready, comes before its end.
//
// Of the sessions with several worlds, in the place of the busy-wait (worldChecks.mjs): poses, frames,
// events and trials agree in which world the agent was, and no frame shows one world with a pose of
// another; no shader or texture appears after ready; the first frame of every new world comes within a
// few frames of being due; where the world changes around the ball the picture does not stand still; the
// pictures taken of the stimulus show the worlds and the transitions that
// frames.tsv says; the simulated valve was open for every reward of the task, as long as it asked for, and the
// record says so; what the operator asked for is in the folder, and to be seen in the pictures. These are in
// <way>/pictures: look at them. And each of the sessions on the runtime as its launcher starts it, however it
// ended, comes out bit for bit as it was recorded when it is run again from its folder (tools/replay), in Node:
// another JavaScript engine than the one of the scene.
//
// Of the sessions whose picture is lost (SPEC.md, R5): each ends by itself, as aborted, soon after the last frame
// that was seen; the record, an alarm and the screen say why. If the scene has noticed it, it goes at once, with the
// reason, and every frame is in frames.tsv up to that last one, which waited with those of the world before, in two
// reports, when the scene gave up. If the page hangs, the runtime notices that hardly any frames come any more.
//
// Output: results.json, the logs and each way's page record in the output folder.
import { spawn, spawnSync } from 'node:child_process'
import { createHash, randomBytes, randomInt } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'vite'
import viteConfig from '../../vite.config.js'
import { acquireBenchLock, BenchBusyError } from '../e2e/lib/benchLock.mjs'
import { freePort } from '../e2e/lib/ports.mjs'
import { childEnv, electronPath, PYTHON, REPO_ROOT, sleep, startLogged, stopTree, viteBuild, waitExit } from '../e2e/lib/proc.mjs'
import { serveDir } from '../e2e/lib/static-server.mjs'
import { inPlace, LAPS } from './inPlace.mjs'
import {
  changesOf, checkChanges, checkGoesOn, checkOperator, checkPictures, checkRewards, checkWorlds, choosePictures, OPERATED,
  picturesOf, unseenAtTheEnd
} from './worldChecks.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const RUNTIME = path.join(REPO_ROOT, 'test', 'backend', 'runtime', 'link_runtime_child.py')
const PERIOD_US = 4000
/** The frame log may end so long before the last sample, ms: a few frames */
const MOST_UNSEEN_MS = 100
/** ... and that of a page that hangs: a report not sent, and the 3 s after which the runtime ends the session */
const MOST_STILL_MS = 5000
// Forward runs, sideways steps and turns both ways, looped (as test/backend/runtime/test_link.py)
const ALL_AXES = {
  kind: 'segments',
  segments: [
    { durationS: 0.3, forwardCmPerS: 11.168 },
    { durationS: 0.25, yawDegPerS: 45, leftCmPerS: 3.0 },
    { durationS: 0.25, forwardCmPerS: -5.0, yawDegPerS: -90, leftCmPerS: -1.5 }
  ]
}
// An animal in a hurry that does not run quite straight
const ALONG = {
  kind: 'segments',
  segments: [
    { durationS: 0.4, forwardCmPerS: 50, yawDegPerS: 20, leftCmPerS: 5 },
    { durationS: 0.4, forwardCmPerS: 50, yawDegPerS: -20, leftCmPerS: -5 }
  ]
}
// One that turns round where the way ends, in the first and in the last of three rooms in a row
const THERE_AND_BACK = {
  kind: 'segments',
  segments: [{ durationS: 4, forwardCmPerS: 60 }, { durationS: 1, yawDegPerS: 180 }]
}

/** The experiment of the way `worlds`, beside this file; its images are the app's own (public/assets) */
const THREE_TRACKS = 'three-tracks.experiment.json'
/** The experiment of the ways `around` and `slowly`, made of that one */
const IN_PLACE = 'in-place.experiment.json'
/** A ready-made design as it comes: how it is opened, and what its file says of its worlds, its seed and the renderer */
function shipped (id) {
  const experiment = `experiments/${id}/${id}.experiment.json`
  const file = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'public', experiment), 'utf8'))
  const opens = { experiment, ...file.task.trials?.seedPerSession && { seed: randomInt(1, 100_000_000) } }
  return { scene: { opens, world: file.initialWorld, settings: file.renderer }, worlds: Object.keys(file.worlds).sort() }
}
const LINEAR_TRACK = shipped('linear-track'), THREE_ROOMS = shipped('three-rooms')
/** A copy of that track under the name by which link_runtime_child.py runs every experiment (buildSite) */
const NAMED_AS_RUN = 'experiments/linear-track/motion-worker-test.experiment.json'
/** When an operator steps in there, and how long they wait after each action (OPERATED): for two pictures of it */
const OPERATOR = { trial: 2, z: -30, waitMs: 600 }
/**
 * What each way opens, by the address's parameters, and what the session record must say of it: the world
 * it begins in, the display mode (which has no default, owner decision D17, so the smoke names one) and the
 * renderer settings of an experiment file. With `worlds`, all worlds the ball comes to, it runs as its
 * launcher starts it: either its task ends it, after `trials`, each with its world and the change behind
 * it; or the launcher does, after so many `seconds`; or it ends by itself because its picture `fails`
 * (PICTURE_FAILS of smoke-main.cjs), and then `says` why. `operator`: somebody steps in. `device`: what its
 * ball has other than the one of writeRig(). `shows`: the transitions of which there must be a picture
 */
const MAZE = { opens: { maze: 'Hallway04' }, world: 'hallway04', displayMode: 'smooth', settings: {}, ball: ALL_AXES }
const TRACKS = {
  opens: { experiment: THREE_TRACKS, seed: 20261225 }, world: 'red', displayMode: 'smooth',
  settings: { shadows: true, anisotropy: 4 }, ball: ALONG
}
const LOST = { ...TRACKS, worlds: ['green', 'red'] }
const TEENSY = { profile: 'legacy-v0.3', periodUs: 50000 }
const AROUND = {
  ...TRACKS, opens: { experiment: IN_PLACE }, worlds: ['blue', 'green', 'red'], shows: ['fade-middle'],
  trials: Array.from({ length: LAPS }, (_, i) => i < LAPS - 1 ? 'red, cut' : 'red')
}
const SCENES = {
  build: MAZE,
  dev: MAZE,
  teensy: { ...MAZE, device: TEENSY },
  file: { ...MAZE, ...LINEAR_TRACK.scene, opens: { experiment: NAMED_AS_RUN } },
  worlds: {
    ...TRACKS, worlds: ['blue', 'green', 'red'],
    trials: ['red, cut', 'green, blank', 'blue, fade', 'red, cut', 'green, blank', 'blue'], operator: OPERATOR,
    shows: ['blank', 'fade-middle']
  },
  design: {
    ...THREE_ROOMS.scene, opens: { ...THREE_ROOMS.scene.opens, settings: JSON.stringify({ rewardMs: 50 }) }, displayMode: 'latest',
    ball: THERE_AND_BACK, worlds: THREE_ROOMS.worlds, seconds: 12
  },
  around: AROUND,
  slowly: { ...AROUND, device: TEENSY },
  fault: { ...LOST, fails: 'draw', says: 'a frame could not be drawn: the graphics card is gone' },
  black: { ...LOST, fails: 'context', says: 'the picture was lost: the graphics card stopped drawing for this window' },
  still: { ...LOST, fails: 'still', says: 'the scene has reported fewer than 10 frames in 3 s: its picture stands still, or its window is hidden' }
}
const WAYS = Object.keys(SCENES)

function parseArgs (argv) {
  const a = { only: WAYS, seconds: 8, view: false, softwareGl: false, out: null, noWait: false, lockWait: 3600 }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--only') a.only = argv[++i].split(',').map(s => s.trim()).filter(Boolean)
    else if (arg === '--seconds') a.seconds = Number(argv[++i])
    else if (arg === '--view') a.view = true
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
function startRuntime (rigFile, dataRoot, sessionId, world, seconds, logFile) {
  const log = fs.openSync(logFile, 'a')
  const child = spawn(PYTHON, [RUNTIME, rigFile, dataRoot, sessionId, world, String(seconds)], {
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

/**
 * The rig runtime as its launcher starts it (threemaze/runtime/process.py): it serves on a free port,
 * begins the session once the scene is ready, although its frame clock fails (above), and stays until it
 * is told to stop. told(pattern) resolves with what the pattern finds in its output, once it is there.
 * `token`: who has it may operate
 */
function launchRuntime (rigFile, dataRoot, sessionId, experimentFile, world, token, logFile) {
  const child = spawn(PYTHON, [
    '-m', 'threemaze.runtime.process', '--rig', rigFile, '--data-root', dataRoot, '--session-id', sessionId,
    '--experiment', path.basename(experimentFile, '.experiment.json'), '--experiment-file', experimentFile,
    '--world', world, '--port', '0', '--allow-failed-clock'
  ], {
    cwd: REPO_ROOT, stdio: 'pipe', windowsHide: true,
    env: childEnv({ PYTHONIOENCODING: 'utf-8', THREEMAZE_PARENT_PIPE: '1', THREEMAZE_OPERATOR_TOKEN: token })
  })
  let output = ''
  const waiting = new Set()
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      fs.appendFileSync(logFile, chunk)
      output += chunk
      for (const look of waiting) look()
    })
  }
  child.stdin.on('error', () => { /* it has gone already */ })
  const exited = new Promise(resolve => child.once('exit', resolve))
  return {
    told: pattern => new Promise((resolve, reject) => {
      const look = () => {
        const found = pattern.exec(output)
        if (!found) return
        waiting.delete(look)
        resolve(found)
      }
      waiting.add(look)
      look()
      exited.then(code => reject(new Error(`the rig runtime exited (${code}); see ${logFile}`)))
    }),
    exited,
    shutDown: () => { child.stdin.write('shutdown\n') },
    stop: () => { if (child.exitCode === null) child.kill() }
  }
}

/**
 * An operator, who watches the session as the control window does and acts in it (OPERATED); resolves with the
 * answers. Rejects if the link closes before that
 */
function operate (link, token, { trial, z, waitMs }) {
  const ws = new WebSocket(link)
  const send = message => ws.send(JSON.stringify({ t: Math.round(performance.now() * 1000), ...message }))
  const hears = isIt => new Promise((resolve, reject) => {
    const look = ({ data }) => {
      const message = JSON.parse(data)
      if (!isIt(message)) return
      ws.removeEventListener('message', look)
      resolve(message)
    }
    ws.addEventListener('message', look)
    ws.addEventListener('close', ({ code }) => reject(new Error(`the link closed (${code}) before the operator was done`)))
  })
  const act = async () => {
    await hears(({ data: { telemetry: { task, pose } = {} } }) => task?.trial === trial && pose.z < z)
    const answers = []
    for (const action of OPERATED) {
      const id = `o${answers.length}`, answer = hears(({ re }) => re === id)
      send({ type: 'command', id, data: { action } })
      answers.push(await answer)
      await sleep(waitMs)
    }
    return answers
  }
  const client = { impl: 'scene-smoke', version: '1' }
  ws.addEventListener('open', () => send({
    type: 'hello', id: 'hello', data: { protocol: 'three-maze/link', version: '1.0', role: 'monitor', client, operator_token: token }
  }))
  return act().finally(() => ws.close())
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

/** A table of the session folder (docs/data-format-v1.md): its rows as objects of strings */
function readTable (file) {
  const [header, ...lines] = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean)
  const names = header.split('\t')
  return lines.map(line => Object.fromEntries(line.split('\t').map((cell, i) => [names[i], cell])))
}

/** A log of the session folder: one JSON object per line */
const readLog = (file) => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line))

/** What the session folder holds of the render host's reports, the motion worker's poses and the task */
export function readSession (folder) {
  return {
    samples: readTable(path.join(folder, 'samples.tsv')),
    poses: readTable(path.join(folder, 'pose.tsv')),
    frames: readTable(path.join(folder, 'frames.tsv')),
    trials: readTable(path.join(folder, 'trials.tsv')),
    longTasks: readLog(path.join(folder, 'longtasks.jsonl')),
    events: readLog(path.join(folder, 'events.jsonl')),
    commands: readLog(path.join(folder, 'commands.jsonl')),
    valve: readLog(path.join(folder, 'sim', 'valve.jsonl')),
    record: JSON.parse(fs.readFileSync(path.join(folder, 'session.json'), 'utf8'))
  }
}

/** The failures of the session folder and the telemetry: what the render host sent reached the runtime */
export function checkSession (session, end, page, scene = MAZE) {
  const failures = []
  const { samples, poses, frames, longTasks, events, record } = session
  // One pose row per sample row (link protocol P1, data format section 4)
  const sampleSeqs = samples.map(r => r.seq).join(',')
  if (!samples.length) failures.push('samples.tsv has no rows')
  if (poses.map(r => r.seq).join(',') !== sampleSeqs) {
    failures.push(`pose.tsv (${poses.length} rows) does not have one row per samples.tsv row (${samples.length}), in order`)
  }
  // The frame log (REN-11): from frame 0 on to the end, no record lost, in the session's world
  if (!frames.length) failures.push('frames.tsv has no rows')
  else {
    if (frames.some((r, i) => Number(r.frame) !== i)) failures.push('the frames of frames.tsv do not run from 0 without a gap')
    if (samples.length && unseenAtTheEnd(session) > MOST_UNSEEN_MS) {
      failures.push(`frames.tsv ends ${unseenAtTheEnd(session).toFixed(0)} ms before the last sample`)
    }
    const { worlds = [scene.world] } = scene, seen = [...new Set(frames.map(r => r.world))].sort()
    if (seen.join() !== worlds.join()) failures.push(`frames.tsv has the worlds ${seen.join(', ')}, not ${worlds.join(', ')}`)
    if (!frames.some(r => r.seq !== '')) failures.push('no row of frames.tsv names the sample it drew')
    if (frames.some(r => r.post_ready_rise === '1')) failures.push('frames.tsv flags a post-ready rise')
  }
  if (!scene.worlds) {
    if (end.telemetry?.frames !== frames.length) {
      failures.push(`the runtime's telemetry counted ${end.telemetry?.frames} frames, frames.tsv has ${frames.length} rows`)
    }
    if (!['pass', 'fail'].includes(end.telemetry?.clock_check)) {
      failures.push(`the runtime's telemetry says clock_check ${end.telemetry?.clock_check}`)
    }
    // The long task injected into the page (REN-12)
    if (!page.busyWait) failures.push('the busy-wait never ran in the page')
    else if (!longTasks.some(e => e.type === 'longtask' && e.duration_us >= (page.busyWait.ms - 20) * 1000)) {
      failures.push(`longtasks.jsonl has no longtask of ${page.busyWait.ms} ms (${longTasks.length} rows)`)
    }
  }
  // The one ready report (REN-8), in events.jsonl and session.json
  const readies = events.filter(e => e.src === 'render' && e.kind === 'ready')
  if (readies.length !== 1) failures.push(`events.jsonl has ${readies.length} render ready events, not 1`)
  if (!record.render || record.render.host !== 'main' || !(record.render.programs > 0)) {
    failures.push(`session.json render is ${JSON.stringify(record.render)}`)
  }
  // ... which says what the scene was drawn with: the address's display mode, the device's sample
  // period, the default eye height, the camera's projection and delay, and the renderer settings of an experiment file
  const { displayMode, settings } = scene, samplePeriodUs = scene.device?.periodUs ?? PERIOD_US
  const displayDelayUs = displayMode === 'smooth' ? samplePeriodUs + 1000 : undefined
  const drawnWith = { eyeHeight: 3.7, fov: 75, near: 0.1, far: 1000, displayMode, samplePeriodUs, displayDelayUs, ...settings }
  for (const [name, value] of Object.entries(drawnWith)) {
    const recorded = record.render?.settings?.[name]
    if (recorded !== value) failures.push(`session.json render.settings.${name} is ${recorded}, not ${value}`)
  }
  // The frame-clock check (REN-4): its self-test reached the runtime, and a session that starts as its
  // launcher starts it has waited for that (SPEC.md, R2)
  const checked = events.findIndex(e => e.src === 'render' && e.kind === 'clock' && e.data?.phase === 'self_test')
  const running = events.findIndex(e => e.src === 'runtime' && e.kind === 'state' && e.data?.state === 'running')
  if (checked < 0) failures.push('events.jsonl has no frame-clock self-test')
  else if (scene.worlds && checked > running) failures.push('the session ran before its frame clock was checked')
  return failures
}

/** The alarm that the frame clock has failed its self-test, and that launchRuntime() has allowed that */
const isAboutClock = ({ source, reason }) => source === 'render' && reason.includes('--allow-failed-clock')

/** The failures of a session with several worlds: its task, its worlds, what was seen of them, and its operator */
export function checkTask (session, pictures, { world, worlds, trials: story, shows = [] }, answers) {
  const { events, trials, record } = session, changes = changesOf(session)
  const seen = picturesOf(pictures, session.frames, changes), chosen = choosePictures(seen)
  const alarms = record.alarms.filter(alarm => !isAboutClock(alarm))
  const failures = [
    ...checkWorlds(session, world), ...checkRewards({ ...session, record: { ...record, alarms } }, !story),
    ...checkChanges(changes), ...checkGoesOn(session, changes), ...checkPictures(seen),
    ...(answers ? checkOperator(session, seen, answers) : [])
  ]
  const { pass } = events.find(({ kind, data }) => kind === 'clock' && data.phase === 'self_test')?.data ?? {}
  if (record.alarms.length - alarms.length !== (pass ? 0 : 1)) {
    failures.push(`the frame clock ${pass ? 'passed' : 'failed'} its self-test, and the alarms do not say so once`)
  }
  const missing = [...worlds, ...shows, ...(answers ? ['black'] : [])]
    .filter(name => !chosen[name])
  if (missing.length) failures.push(`no picture was taken of ${missing.join(', ')}`)
  const ends = events.filter(({ kind }) => kind === 'task_end').map(({ data }) => data.reason)
  if (ends.join() !== (story ? 'endSession' : '')) failures.push(`the task ended ${ends.length} times (${ends.join(', ')})`)
  if (!story) return failures
  const said = trials.map(({ world: at, end_seq: end, outcome }) => {
    const change = changes.find(({ seq }) => String(seq) === end)
    return `${at}${change ? `, ${change.type}` : ''}${outcome === 'rewarded' ? '' : ` (${outcome || 'no outcome'})`}`
  })
  if (said.join('; ') !== story.join('; ')) failures.push(`the trials were ${said.join('; ')}, not ${story.join('; ')}`)
  return failures
}

/** The hello of the motion worker in the link log, where a monitor's may come before it */
const workerHello = log => log.find(({ event, message }) => event === 'hello' && message.data.role === 'motion')
/** How its connection closed */
const workerClosed = log => log.find(({ event, client }) => event === 'closed' && client === workerHello(log)?.client)

/** The failures of a session whose picture was lost right after its first change of worlds */
export function checkLoss ({ session, page, log }, { worlds, fails, says }) {
  const { frames, record } = session, failures = [], hangs = fails === 'still'
  const { kind, title, text = '' } = page.scene?.screen ?? {}, wanted = hangs ? 'The session was aborted' : 'The scene has stopped'
  if (kind !== 'error' || title !== wanted || !text.toLowerCase().includes(says.toLowerCase())) {
    failures.push(`the scene shows ${JSON.stringify(page.scene?.screen)}, not "${wanted}" and that ${says}`)
  }
  const { close_code: code, close_reason: said } = workerClosed(log) ?? {}
  if (code !== (hangs ? 4004 : 1000) || !(hangs || said === says)) failures.push(`the motion client closed with ${code} (${said})`)
  // It ended by itself: the launcher, which speaks later, would have made it complete
  const reason = hangs ? says : `the scene has gone (1000: ${says})`
  if (record.status !== 'aborted' || record.abort_reason !== reason) {
    failures.push(`the session is ${record.status} (${record.abort_reason}), not aborted because ${reason}`)
  }
  if (!record.alarms.some(alarm => alarm.reason.includes(says))) failures.push('no alarm says that the picture was lost')
  const unseen = unseenAtTheEnd(session)
  if (!(unseen < (hangs ? MOST_STILL_MS : 1000))) failures.push(`the session went on for ${unseen.toFixed(0)} ms without a picture`)
  if (frames.some(({ frame }, i) => Number(frame) !== i)) failures.push('the frames of frames.tsv do not run from 0 without a gap')
  if (hangs) return failures
  // Nothing of what was seen is missing, neither of the old world nor of the new one
  const last = frames.findLast(({ context_lost: black }) => black === '0'), seen = [...new Set(frames.map(({ world }) => world))].sort()
  if (Number(last?.raf_us) !== page.pictureFailed?.lastRafUs) {
    failures.push(`the last frame of frames.tsv that could be seen is that of ${last?.raf_us} us, and the last one seen was at ${page.pictureFailed?.lastRafUs}`)
  }
  if (seen.join() !== worlds.join()) failures.push(`frames.tsv has the worlds ${seen.join(', ')}, not ${worlds.join(', ')}`)
  return failures
}

/** What the live view of a session may say while its picture is live, and while it is not */
const SAID = {
  live: /^(On the way to the world \w+)?$/,
  not: /^(Loading the maze|No position yet|No position for \d+ s|The stimulus is black|The session is over)$/
}
/** The failures of the live view that was open beside the scene (viewPage.ts) */
export function checkView ({ error, said, opened, now, pictures, worlds }, scene) {
  if (error) return [`the live view: ${error}`]
  const failures = [], odd = said.find(({ isLive, words }) => !SAID[isLive ? 'live' : 'not'].test(words))
  if (odd) failures.push(`the live view said: ${odd.words}`)
  if (!opened || pictures < 20) failures.push(`the live view drew ${pictures} pictures`)
  else if (now.linked !== opened.linked) failures.push(`${now.linked - opened.linked} shaders were compiled for the live view after it was opened`)
  if ([...worlds].sort().join() !== (scene.worlds ?? [scene.world]).join()) failures.push(`the live view was in the worlds ${worlds.join(', ')}`)
  return failures
}

/** The failures of one way's run, as lines; none means it passed */
export function checkWay (way, run) {
  const failures = []
  const { end, page, log } = run, scene = SCENES[way]
  if (run.error) return [run.error]
  // Which version of the experiment file it was, among the assets of the ready report; a maze has none
  const { sha256 } = run.session?.record.render?.assets?.find(({ id }) => id === 'experiment') ?? {}
  if (sha256 !== run.sha256) failures.push(`session.json says that the experiment file has the hash ${sha256}, not ${run.sha256}`)
  // What the session has of its own, by the address of its scene. The replay takes both from the record once more
  const { seed, settings } = scene.opens, drawnFrom = run.session?.record.compiled?.trials?.seed
  if (seed !== undefined && seed !== drawnFrom) failures.push(`session.json has trials of the seed ${drawnFrom}, not of ${seed}`)
  if (settings !== undefined) {
    const chosen = JSON.stringify(run.session?.record.settings)
    if (settings !== chosen) failures.push(`session.json has the settings ${chosen}, not ${settings}`)
    const { width_us: width } = run.session?.commands.find(({ kind }) => kind === 'request') ?? {}
    if (width !== JSON.parse(settings).rewardMs * 1000) failures.push(`the first reward opened the valve for ${width} us, with the settings ${settings}`)
  }
  if (run.replay && run.replay.status !== 0) failures.push(`run again, the session is not the same: ${run.replay.said}`)
  if (scene.fails) return [...failures, ...(run.session ? checkLoss(run, scene) : [`the session folder could not be read: ${run.sessionError}`])]
  if (end.state !== 'complete') failures.push(`the session ended ${end.state}, not complete`)
  if (end.alarms.length) failures.push(`alarms: ${end.alarms.join('; ')}`)
  if (!end.stream || end.stream.undelivered !== 0) failures.push(`samples undelivered: ${JSON.stringify(end.stream)}`)
  for (const key of ['pose_order_errors', 'client_errors', 'refused', 'stale_events']) {
    if (end.counts[key]) failures.push(`the runtime counted ${end.counts[key]} ${key}`)
  }
  const seqs = end.samples.map(s => s.seq)
  const poses = (run.session?.poses ?? []).map(row => Number(row.seq))
  if (seqs.length < 100) failures.push(`only ${seqs.length} samples reached the session`)
  if (JSON.stringify(poses) !== JSON.stringify(seqs)) {
    failures.push(`poses (${poses.length}) are not one per sample (${seqs.length}) in seq order`)
  }
  const bad = log.filter(r => ['bad_message', 'bad_json', 'not_permitted', 'ignored'].includes(r.event))
  if (bad.length) failures.push(`the runtime refused ${bad.length} message(s), first: ${JSON.stringify(bad[0]).slice(0, 300)}`)
  const hello = workerHello(log)
  const versions = hello ? hello.message.data.versions : {}
  for (const [name, want] of Object.entries({ electron: '44.7.0', three: '0.169.0', 'rapier3d-compat': '0.14.0' })) {
    if (versions[name] !== want) failures.push(`the hello names ${name} ${versions[name]}, not ${want}`)
  }
  if (!versions.chromium) failures.push('the hello names no Chromium version')
  const closed = workerClosed(log)
  if (!closed) failures.push('the motion client never closed')
  else {
    if (closed.close_code !== 4004) failures.push(`the motion client closed with ${closed.close_code}, not 4004`)
    if (closed.missing_heartbeats !== 0) failures.push(`${closed.missing_heartbeats} heartbeat(s) missing`)
    if (!(closed.max_heartbeat_gap_us < 100000)) failures.push(`heartbeat gap ${closed.max_heartbeat_gap_us} us`)
  }
  if (page.error) failures.push(`page: ${page.error}`)
  if (page.view) failures.push(...checkView(page.view, scene))
  if (page.renderProcessGone) failures.push(`renderer process gone: ${JSON.stringify(page.renderProcessGone)}`)
  const errors = (page.consoleMessages || []).filter(m => m.level === 'error')
  if (errors.length) failures.push(`${errors.length} console error(s), first: ${errors[0].message.split('\n')[0]}`)
  const { kind, title } = page.scene?.screen ?? {}
  if (kind !== 'ended' || title !== 'The session is complete') {
    failures.push(`the scene shows ${JSON.stringify(page.scene?.screen)}, not that the session is complete`)
  }
  if (!page.scene || JSON.stringify(page.scene.canvas) !== '[1280,720]') failures.push(`canvas ${JSON.stringify(page.scene && page.scene.canvas)}`)
  const urls = (page.requests || []).map(r => r.url)
  const worker = way === 'dev' ? /\/src\/motion\/worker\.ts\b/ : /\/assets\/worker-[^/]+\.js$/
  if (!urls.some(u => worker.test(u))) failures.push(`the worker script was not requested (${worker})`)
  if (way !== 'dev') {
    const dev = urls.filter(u => /\/@vite\/|\/src\/|localhost:5173/.test(u))
    if (dev.length) failures.push(`the build requested dev-server URLs: ${dev.slice(0, 3).join(', ')}`)
  }
  if (run.sessionError) failures.push(`the session folder could not be read: ${run.sessionError}`)
  else failures.push(...checkSession(run.session, end, page, scene))
  if (scene.worlds && run.session) failures.push(...checkTask(run.session, page.pictures ?? [], scene, run.answers))
  return failures
}

/** The production build, made once for all ways that open it, with the smoke test's own experiment in it, and the page of the live view */
let building = null
const buildSite = (outDir, withView) => (building ??= (async () => {
  const site = path.join(outDir, 'site'), logFile = path.join(outDir, 'build.log')
  const built = await viteBuild(site, { timeoutMs: 180000, logFile })
  if (built.code !== 0) throw new Error(`building the renderer failed (exit ${built.code}); see ${logFile}`)
  fs.copyFileSync(path.join(HERE, THREE_TRACKS), path.join(site, THREE_TRACKS))
  fs.writeFileSync(path.join(site, IN_PLACE), JSON.stringify(inPlace(JSON.parse(fs.readFileSync(path.join(HERE, THREE_TRACKS), 'utf8')))))
  fs.copyFileSync(path.join(site, LINEAR_TRACK.scene.opens.experiment), path.join(site, NAMED_AS_RUN))
  if (withView) {
    await build({
      ...viteConfig, configFile: false, root: REPO_ROOT, cacheDir: path.join(outDir, 'vite-cache'), logLevel: 'error',
      build: { outDir: path.join(site, 'view'), copyPublicDir: false, rollupOptions: { input: path.join(HERE, 'view.html') } }
    })
  }
  return site
})())

/** The simulated rig of the repository with a ball that runs like this; a rig with a real device is refused */
function writeRig (file, trajectory, device) {
  const rig = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8'))
  const real = Object.keys(rig.devices).filter(name => rig.devices[name].driver !== 'simulated')
  if (real.length) throw new Error(`refusing to run: rigs/sim.json has devices that are not simulated: ${real.join(', ')}`)
  Object.assign(rig.devices.ball, { periodUs: PERIOD_US, trajectory }, device)
  delete rig.$schema
  fs.writeFileSync(file, JSON.stringify(rig, null, 2))
}

/** Runs the session again from its folder: what tools/replay says of it, and its exit code */
function replay (folder) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [
    '--experimental-strip-types', '--disable-warning=ExperimentalWarning', path.join(REPO_ROOT, 'tools', 'replay', 'replay.ts'), folder
  ], { encoding: 'utf8', windowsHide: true })
  return { status, said: (stdout + stderr).trim() }
}

async function runWay (way, args, outDir) {
  const wayDir = path.join(outDir, way), scene = SCENES[way], sessionId = `ses-scene-smoke-${way}`
  fs.mkdirSync(wayDir, { recursive: true })
  const pageFile = path.join(wayDir, 'page.json'), rigFile = path.join(wayDir, 'rig.json')
  const dataRoot = path.join(wayDir, 'data'), runtimeLog = path.join(wayDir, 'runtime.log')
  let app = null, runtime = null
  /** Opens the scene in Electron, which quits when the scene shows its end or error screen */
  const openScene = (link) => {
    const { opens, world, displayMode } = scene
    const query = new URLSearchParams({ link, session: sessionId, ...opens, world, displayMode }).toString()
    return startLogged('electron', electronPath(), [path.join(HERE, 'smoke-main.cjs')], {
      logFile: path.join(wayDir, 'electron.log'),
      env: childEnv({
        APP_URL: app.url, SCENE_QUERY: query, OUT_FILE: pageFile, SMOKE_SOFTWARE_GL: args.softwareGl ? '1' : '0',
        SMOKE_TIMEOUT_S: String(args.seconds + 60), ...(scene.worlds ? { PICTURES_DIR: path.join(wayDir, 'pictures') } : {}),
        ...(scene.fails ? { PICTURE_FAILS: scene.fails } : {}),
        ...(args.view && way !== 'dev' && opens.experiment ? { VIEW_QUERY: new URLSearchParams({ link, ...opens }).toString() } : {})
      })
    })
  }
  const waitForScene = async (electron) => {
    if (await waitExit(electron, 90000)) return
    stopTree(electron)
    throw new Error('Electron did not finish within 90 s; stopped it')
  }
  try {
    app = way === 'dev' ? await startDevServer(path.join(wayDir, 'vite-cache')) : await serveDir(await buildSite(outDir, args.view))
    writeRig(rigFile, scene.ball, scene.device)
    let end, folder, answers
    if (scene.worlds) {
      const token = randomBytes(16).toString('hex')
      const experimentFile = path.join(outDir, 'site', scene.opens.experiment)
      runtime = launchRuntime(rigFile, dataRoot, sessionId, experimentFile, scene.world, token, runtimeLog)
      const [, port] = await runtime.told(/server ready on port (\d+)/), link = `ws://127.0.0.1:${port}`
      if (scene.operator) answers = operate(link, token, scene.operator)
      answers?.catch(() => {}) // waited for below
      const electron = openScene(link)
      if (scene.seconds) {
        // From when the ball runs, unless the scene has failed before
        const running = await Promise.race([runtime.told(new RegExp(`${sessionId}: running`)), electron.exited.then(() => null)])
        if (running) await sleep(scene.seconds * 1000)
        runtime.shutDown()
      }
      await waitForScene(electron)
      if (!scene.seconds) runtime.shutDown()
      const code = await runtime.exited
      if (code !== 0) throw new Error(`the rig runtime exited with ${code}; see ${runtimeLog}`)
      answers = await answers
      folder = path.join(dataRoot, sessionId)
    } else {
      runtime = startRuntime(rigFile, dataRoot, sessionId, scene.world, args.seconds, runtimeLog)
      const electron = openScene((await runtime.first()).url)
      end = await runtime.end()
      await waitForScene(electron)
      folder = end.folder
    }
    const page = JSON.parse(fs.readFileSync(pageFile, 'utf8')), log = readLog(path.join(folder, 'link.jsonl'))
    const { experiment } = scene.opens
    const sha256 = experiment && createHash('sha256').update(fs.readFileSync(path.join(outDir, 'site', experiment))).digest('hex')
    try {
      const session = readSession(folder)
      // What link_runtime_child.py reports itself, as far as the folder has it. The alarms are checkRewards()'
      end ??= {
        folder, state: session.record.status, alarms: [], counts: {}, stream: log.findLast(r => r.event === 'stream_end'),
        samples: session.samples.map(({ seq }) => ({ seq: Number(seq) }))
      }
      return { end, page, log, session, answers, sha256, replay: scene.worlds && replay(folder) }
    } catch (error) {
      if (!end) throw error
      return { end, page, log, sessionError: String(error && error.message ? error.message : error) }
    }
  } catch (error) {
    return { error: String(error && error.stack ? error.stack : error) }
  } finally {
    runtime?.stop()
    await runtime?.exited
    await app?.close()
  }
}

function summary (way, run) {
  if (run.error) return ''
  const closed = workerClosed(run.log)
  const s = run.session, { telemetry } = run.end
  const folder = s
    ? `; folder: ${s.samples.length} sample rows, ${s.poses.length} pose rows, ${s.frames.length} frame rows, ${s.longTasks.length} long tasks` +
      (telemetry ? `; telemetry ${telemetry.frames} frames, clock ${telemetry.clock_check}` : '')
    : ''
  const task = s && SCENES[way].worlds
    ? `; ${s.trials.length} trials; first frames of the new worlds ` +
      changesOf(s).map(({ type, late, ms }) => `${type} ${late === null ? 'not seen' : `${late} late, ${ms?.toFixed(0)} ms`}`).join('; ')
    : ''
  return `${run.end.samples.length} samples, ${run.end.counts.poses ?? s?.poses.length ?? 0} poses; heartbeats ${closed ? closed.heartbeats : '?'}, longest gap ` +
    `${closed ? closed.max_heartbeat_gap_us / 1000 : '?'} ms; screen "${run.page.scene?.screen?.text ?? ''}"${folder}${task}`
}

/** The pictures of a way that are worth looking at, by what they show */
function lookAt (way, run) {
  if (!SCENES[way].worlds || !run.session) return {}
  const { session, page } = run
  const pictures = choosePictures(picturesOf(page.pictures ?? [], session.frames, changesOf(session)))
  return Object.fromEntries(Object.entries(pictures).map(([name, { file }]) => [name, file]))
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
      const pictures = lookAt(way, run)
      results[way] = {
        failures, summary: summary(way, run), end: run.end ? { ...run.end, samples: run.end.samples.length } : null, pictures
      }
      console.log(`  ${failures.length ? 'FAIL' : 'PASS'} ${way.padEnd(6)} ${results[way].summary}`)
      if (run.replay) console.log(`       ${run.replay.said.replaceAll('\n', '\n     ')}`)
      for (const failure of failures) console.log(`       ${failure}`)
      for (const [name, file] of Object.entries(pictures)) console.log(`       ${name}: ${file}`)
      if (failures.length) failed++
    }
  } finally {
    lock.release()
  }
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2))
  console.log(failed ? `FAILED: ${failed} of ${args.only.length}` : `PASSED: ${args.only.length} of ${args.only.length}`)
  process.exit(failed ? 1 : 0)
}

// For the measurement of what the live view costs (test/perf/view/run.mjs)
export { ALONG, buildSite, launchRuntime, shipped, writeRig }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main()

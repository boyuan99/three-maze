// What the operator's live view costs the stimulus beside it (src/console/liveView.ts, "What it costs"). The same session
// of a ready-made design runs in turns with the view and without it, in hidden windows and with a simulated ball, and an
// operator sends the animal to the next world every few seconds: so the view has to read the images of world after world
// while the stimulus runs. day-to-night is the hardest of the designs, with an image for the sky and shadows in each world.
//
//   node --experimental-strip-types test/perf/view/run.mjs [--design day-to-night] [--pairs 5] [--seconds 30]
//                                                          [--every 4] [--control v1-thousand] [--out DIR]
//
// --control: beside the stimulus runs not the view alone but the whole control window (src/control), in a state of test/control: its page
// of a session with all modules, the live view and the map among them. That session is a pretended one, which goes on by itself, and the
// animal that runs in it is worked out by the same page: so the figures are a little higher than in the program.
//
// It prints for each session the frames of the stimulus that came late (tools/timing/gateCounting.ts), what the process
// that draws both windows has used of the processor and of the graphics card's memory, and what the view drew, compiled
// and held its page up with, or how much of a second the main thread of the control window works and what memory it has; and writes results.json to the output folder. It decides nothing: on a busy PC frames come
// late without the view, too, so it is the turns that have to be compared. Windows only, like the bench: it takes the
// bench lock for each pair of sessions, exclusively.
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { readSession } from '../../../tools/timing/gate.ts'
import { findServer } from '../../control/server.mjs'
import { acquireBenchLock } from '../../e2e/lib/benchLock.mjs'
import { childEnv, electronPath, REPO_ROOT, sleep, startLogged, stopTree, waitExit } from '../../e2e/lib/proc.mjs'
import { serveDir } from '../../e2e/lib/static-server.mjs'
import { ALONG, buildSite, launchRuntime, shipped, writeRig } from '../../scenes/smoke.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const { values: options } = parseArgs({
  options: {
    design: { type: 'string', default: 'day-to-night' }, pairs: { type: 'string', default: '5' },
    seconds: { type: 'string', default: '30' }, every: { type: 'string', default: '4' }, control: { type: 'string' }, out: { type: 'string' }
  }
})

/** An operator who sends the animal from world to world while the session runs; stop() ends that */
function sendRound (link, token, worlds, everyMs) {
  const ws = new WebSocket(link)
  const send = message => ws.send(JSON.stringify({ t: Math.round(performance.now() * 1000), ...message }))
  let timer = null, sent = 0, answered = 0
  ws.onopen = () => send({
    type: 'hello', id: 'hello', data: { protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'view-cost', version: '1' }, operator_token: token }
  })
  ws.onmessage = ({ data }) => {
    const { type, data: { state } = {} } = JSON.parse(data)
    if (type === 'ack') answered++
    if (state === 'running') timer ??= setInterval(() => send({ type: 'command', id: `c${++sent}`, data: { action: { switchWorld: worlds[sent % worlds.length] } } }), everyMs)
  }
  ws.onclose = () => clearInterval(timer)
  return { stop () { clearInterval(timer); ws.close(); return { sent, answered } } }
}

/** What the process that draws has on the graphics card, MB: as the task manager shows it */
function graphicsMemory (electronPid) {
  const script = `$gpu = Get-CimInstance Win32_Process -Filter "ParentProcessId=${electronPid}" | Where-Object { $_.CommandLine -like '*--type=gpu-process*' }
    ((Get-Counter "\\GPU Process Memory(pid_$($gpu.ProcessId)_*)\\Dedicated Usage").CounterSamples | Measure-Object CookedValue -Sum).Sum`
  return Math.round(Number(execFileSync('powershell', ['-NoProfile', '-Command', script], { encoding: 'utf8', windowsHide: true })) / 2 ** 20)
}

async function runSession (name, withView, site, outDir) {
  const dir = path.join(outDir, name), sessionId = `ses-view-cost-${name}`, { scene: { opens, world }, worlds } = shipped(options.design)
  fs.mkdirSync(dir, { recursive: true })
  const rigFile = path.join(dir, 'rig.json'), outFile = path.join(dir, 'page.json'), token = randomBytes(16).toString('hex')
  writeRig(rigFile, ALONG)
  const runtime = launchRuntime(rigFile, path.join(dir, 'data'), sessionId, path.join(REPO_ROOT, 'public', opens.experiment), world, token, path.join(dir, 'runtime.log'))
  try {
    const [, port] = await runtime.told(/server ready on port (\d+)/), link = `ws://127.0.0.1:${port}`
    const operator = worlds.length > 1 ? sendRound(link, token, [world, ...worlds.filter(other => other !== world)], 1000 * Number(options.every)) : null
    const electron = startLogged('electron', electronPath(), [path.join(HERE, 'main.cjs')], {
      logFile: path.join(dir, 'electron.log'),
      env: childEnv({
        APP_URL: site.url, OUT_FILE: outFile, SCENE_QUERY: new URLSearchParams({ link, session: sessionId, ...opens, world, displayMode: 'latest' }).toString(),
        ...(withView && control ? { CONTROL_URL: `${control.url}/test/control/page.html#state=${options.control}&theme=light` } : withView ? { VIEW_QUERY: new URLSearchParams({ link, ...opens }).toString() } : {})
      })
    })
    await runtime.told(new RegExp(`${sessionId}: running`))
    await sleep(1000 * Number(options.seconds) - 3000)
    const memoryMB = graphicsMemory(electron.pid)
    const asked = operator?.stop()
    await sleep(1000)
    runtime.shutDown()
    if (!(await waitExit(electron, 60000))) stopTree(electron)
    await runtime.exited
    const { summary } = readSession(path.join(dir, 'data', sessionId)), { view, control: page, processes, error } = JSON.parse(fs.readFileSync(outFile, 'utf8'))
    if (error) throw new Error(error)
    const { frames, durationS, periodMs, low, high, postReadyRises } = summary, gpu = processes.find(({ type }) => type === 'GPU')
    return {
      name, withView, frames, durationS, periodMs, late: high.late, missed: high.missed, longestMs: high.maxIntervalMs, lateByVsync: low.late, postReadyRises,
      gpuProcessCpuS: gpu.cpuS, memoryMB, asked, ...page && { control: page }, ...view && {
        view: {
          pictures: view.pictures, meanMs: view.mean, longestMs: view.longest, tasksMs: view.tasks.map(Math.round),
          compiled: view.now.linked - view.opened.linked, textures: [view.opened.textures, view.now.textures], worlds: view.worlds
        }
      }
    }
  } finally {
    runtime.stop()
    await runtime.exited
  }
}

const outDir = path.resolve(options.out ?? fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-view-cost-')))
fs.mkdirSync(outDir, { recursive: true })
const site = await serveDir(await buildSite(outDir, true)), control = options.control ? await findServer() : null, results = []
try {
  for (let pair = 1; pair <= Number(options.pairs); pair++) {
    const lock = await acquireBenchLock({ mode: 'exclusive', purpose: 'test/perf/view/run.mjs', wait: true, timeoutS: 3600, log: message => console.error(message) })
    try {
      // Whichever is second finds a warmer PC: so each is second in turn
      for (const withView of pair % 2 ? [false, true] : [true, false]) {
        const one = await runSession(`${pair}-${withView ? 'with' : 'without'}`, withView, site, outDir)
        results.push(one)
        console.log(JSON.stringify(one))
        fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(results, null, 2))
      }
    } finally {
      lock.release()
    }
  }
} finally {
  await site.close()
  await control?.close()
}
console.log(`Written to ${path.join(outDir, 'results.json')}`)
process.exit(0)

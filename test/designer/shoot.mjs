// The scene designer's visual harness: runs scenarios against the real interface in hidden Electron
// windows and saves what they look like, so that whoever changes the interface can look at it.
//
//   node test/designer/shoot.mjs <scenario.mjs> [<scenario.mjs> ...] --out DIR
//        [--size 1600x1000] [--scale 1] [--theme light|dark] [--url http://...] [--files DIR]
//        [--jobs 4] [--timeout 60] [--software-gl] [--keep]
//
// Without --url it starts a Vite dev server of this checkout on a free port and stops it at the end
// (the first start prepares the dependencies in DIR/vite-cache, a few seconds). Several scenarios run
// at the same time, each in its own Electron process and its own folder DIR/<scenario>/, at most
// --jobs at once. --files copies DIR to the scenario's folder and gives the page the designer's file
// handlers on that copy, with the file dialogs answered by the scenario (page.answerDialog).
//
// The browser profile of a scenario (electron-userdata, about 30 MB) is deleted when its process has
// ended, unless --keep is given.
//
// Output per scenario: <shot>.png, results.json (checks, console messages, errors). Exit code 1 if a
// scenario failed: an error, a failed check, a console error or a crashed renderer. The page API is
// in test/designer/README.md. No fixed port and no timing measurement: no bench lock needed.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { freePort } from '../e2e/lib/ports.mjs'
import { childEnv, electronPath, REPO_ROOT } from '../e2e/lib/proc.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

function parseArgs (argv) {
  const a = { scripts: [], out: null, size: '1600x1000', scale: '1', theme: '', url: null, files: null, jobs: 4, timeout: 60, softwareGl: false, keep: false }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--out') a.out = argv[++i]
    else if (arg === '--size') a.size = argv[++i]
    else if (arg === '--scale') a.scale = argv[++i]
    else if (arg === '--theme') a.theme = argv[++i]
    else if (arg === '--url') a.url = argv[++i]
    else if (arg === '--files') a.files = argv[++i]
    else if (arg === '--jobs') a.jobs = Number(argv[++i])
    else if (arg === '--timeout') a.timeout = Number(argv[++i])
    else if (arg === '--software-gl') a.softwareGl = true
    else if (arg === '--keep') a.keep = true
    else if (arg.startsWith('--')) usage(`unknown argument ${arg}`)
    else a.scripts.push(arg)
  }
  if (!a.scripts.length || !a.out) usage('a scenario and --out are required')
  a.given = new Set(argv.filter(arg => arg.startsWith('--')))
  if (!/^\d+x\d+$/.test(a.size)) usage(`--size must be WIDTHxHEIGHT (got ${a.size})`)
  for (const script of a.scripts) if (!fs.existsSync(script)) usage(`no scenario ${script}`)
  return a
}

function usage (message) {
  console.error(`shoot: ${message}\nusage: node test/designer/shoot.mjs <scenario.mjs> ... --out DIR [--size WxH] [--scale N] [--theme light|dark] [--url URL] [--files DIR] [--jobs N] [--timeout S] [--software-gl] [--keep]`)
  process.exit(2)
}

// What the pages load, directly or on a route. A dependency that Vite meets only while a page runs
// makes it reload that page, in the middle of a scenario
const ENTRIES = ['/src/main.js', '/src/designer/DesignerApp.vue', '/src/scenes/v1/ExperimentScene.vue', '/src/motion/worker.ts']

/**
 * A dev server of this checkout on a free port. The dependency cache belongs to this server alone:
 * two servers on one cache make each other's pages reload.
 */
export async function startDevServer (cacheDir) {
  const { createServer } = await import('vite')
  const exported = (await import(pathToFileURL(path.join(REPO_ROOT, 'vite.config.js')).href)).default
  const config = typeof exported === 'function' ? await exported({ command: 'serve', mode: 'development' }) : exported
  const port = await freePort()
  const server = await createServer({
    ...config, configFile: false, root: REPO_ROOT, cacheDir, clearScreen: false, logLevel: 'error',
    // No hot reload: a file saved by someone else must not reload the page during a scenario
    server: { host: '127.0.0.1', port, strictPort: true, hmr: false, watch: null }
  })
  await server.listen()
  await Promise.all(ENTRIES.map(entry => server.warmupRequest(entry)))
  await server.waitForRequestsIdle()
  return { url: `http://127.0.0.1:${port}`, close: () => server.close() }
}

/** The options of a scenario's own (`export const options`), under those of the command line */
async function withOwnOptions (script, args) {
  const { options = {} } = await import(pathToFileURL(path.resolve(script)).href)
  const own = Object.fromEntries(Object.entries(options).filter(([name]) => !args.given.has(`--${name}`)))
  return { ...args, ...own }
}

function runScenario (script, args, url, out) {
  fs.mkdirSync(out, { recursive: true })
  let files = ''
  if (args.files) {
    files = path.join(out, 'files')
    fs.rmSync(files, { recursive: true, force: true })
    fs.cpSync(path.resolve(args.files), files, { recursive: true })
  }
  const [width, height] = args.size.split('x')
  return new Promise((resolve) => {
    const child = spawn(electronPath(), [path.join(HERE, 'shoot-main.cjs')], {
      cwd: REPO_ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: childEnv({
        APP_URL: url, SHOOT_SCRIPT: path.resolve(script), SHOOT_OUT: out, SHOOT_WIDTH: width, SHOOT_HEIGHT: height,
        SHOOT_SCALE: args.scale, SHOOT_THEME: args.theme, SHOOT_SOFTWARE_GL: args.softwareGl ? '1' : '0',
        SHOOT_TIMEOUT_S: String(args.timeout), SHOOT_FILES: files
      })
    })
    let output = ''
    const collect = (chunk) => { output += chunk }
    child.stdout.on('data', collect)
    child.stderr.on('data', collect)
    // The scenario has its own timeout; this one ends a process that hangs before or after it
    const stop = setTimeout(() => child.kill(), (args.timeout + 30) * 1000)
    child.on('exit', (code) => { clearTimeout(stop); resolve({ code, output }) })
  })
}

/** Deletes the browser profile that shoot-main.cjs made. A file that is still held is no reason to fail the scenario. */
function removeProfile (out) {
  try {
    fs.rmSync(path.join(out, 'electron-userdata'), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  } catch (error) {
    console.error(`shoot: the browser profile stays in ${out}: ${error.message}`)
  }
}

/** Why a scenario failed, one line each; none means it passed */
function failuresOf (out, exit) {
  let record
  try {
    record = JSON.parse(fs.readFileSync(path.join(out, 'results.json'), 'utf8'))
  } catch {
    return [`no results.json (Electron exit ${exit.code})`]
  }
  const failures = []
  if (record.error) failures.push(record.error.split('\n')[0])
  for (const c of record.checks) if (!c.ok) failures.push(`check "${c.name}" failed${c.detail ? `: ${c.detail}` : ''}`)
  if (record.gone) failures.push(`the renderer process is gone: ${JSON.stringify(record.gone)}`)
  // Chromium says this when an element observed for its size changes again while that is handled; the
  // next frame has the right size, nothing is lost
  const harmless = /^ResizeObserver loop/
  for (const m of record.console) if (m.level === 'error' && !harmless.test(m.message)) failures.push(`console error: ${m.message.split('\n')[0]} (${m.source})`)
  return failures
}

async function main () {
  const args = parseArgs(process.argv.slice(2))
  const outRoot = path.resolve(args.out)
  fs.mkdirSync(outRoot, { recursive: true })
  const server = args.url ? { url: args.url, close: async () => {} } : await startDevServer(path.join(outRoot, 'vite-cache'))
  const waiting = args.scripts.map(script => ({ script, name: path.basename(script).replace(/(\.scenario)?\.mjs$/, '') }))
  let failed = 0
  const worker = async () => {
    for (let job = waiting.shift(); job; job = waiting.shift()) {
      const out = args.scripts.length === 1 ? outRoot : path.join(outRoot, job.name)
      const started = Date.now()
      let own
      try {
        own = await withOwnOptions(job.script, args)
      } catch (error) {
        failed++
        console.log(`FAIL ${job.name}: it cannot be loaded\n  ${error.stack}`)
        continue
      }
      const exit = await runScenario(job.script, own, server.url, out)
      if (!args.keep) removeProfile(out)
      const failures = failuresOf(out, exit)
      if (failures.length) failed++
      console.log(`${failures.length ? 'FAIL' : 'PASS'} ${job.name} (${((Date.now() - started) / 1000).toFixed(1)} s) -> ${out}`)
      const lines = exit.output.split(/\r?\n/).filter(line => /^(shot |FAIL |PASS |scenario error|log )/.test(line) || (failures.length && line.trim()))
      for (const line of lines) console.log(`  ${line}`)
      for (const failure of failures) console.log(`  ! ${failure}`)
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(args.jobs, args.scripts.length) }, worker))
  } finally {
    await server.close()
  }
  process.exit(failed ? 1 : 0)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}

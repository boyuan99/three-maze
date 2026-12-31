// Runs a scenario in the real program and judges it: that of the scene designer (scenario.mjs), that of the control
// window and the stimulus window (../window/scenario.mjs), that of the window of Look (../look/scenario.mjs), that of the
// sessions of v1 (../v1/scenario.mjs), that of a PC with another port, card and drive (../chosen/scenario.mjs), that of
// a test of the valve (../valve/scenario.mjs), which like the four before it starts the program more than once, or that of
// a person with the mouse (../mouse/scenario.mjs). test/e2e/run.mjs uses it
// (`--only designer,window,look,v1,chosen,valve,mouse`); on its own it needs no bench lock, because it uses no fixed port and
// measures nothing. All but the first need the Python of the venv:
//
//   node test/e2e/designer/start.mjs [--window | --look | --v1 | --chosen | --valve | --mouse] [--out DIR] [--renderer DIR] [--software-gl] [--keep]
//
// The program runs from a throw-away folder, <DIR>/app: this checkout's package.json, electron/, experiments and
// mazes, byte for byte, and `dist` leading to a fresh build of the renderer. So electron/main.js runs in rig
// mode as `npm run rig` runs it, and the checkout's own dist/ is neither used nor touched.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { childEnv, E2E_DIR, electronPath, PYTHON, REPO_ROOT, sleep, viteBuild } from '../lib/proc.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))

/** An experiment of v1, for the list of the control window */
const ROOMS = path.join('public', 'experiments', 'three-rooms')
/** ... and the one whose maze is that of an experiment of v0.3 */
const HALLWAY = path.join('public', 'experiments', 'hallway04')
/**
 * What a session of v1 needs besides: its rig files and experiments, as copies, for the scenario changes some, and a rig
 * file lays the data beside its folder; and the rig runtime with its Python, which nobody changes, as links
 */
const V1 = { copies: ['rigs', ROOMS], links: ['threemaze', '.venv'] }
/** ... and the backend of v0.3, for a scenario that runs the real one */
const BOTH = { ...V1, links: [...V1.links, 'backend'] }

/** The program's folder for one run. The main process checks an experiment with the code in src/. Without the venv of v1 electron/main.js only looks whether there is one; the hook does not start it. */
function writeApp (folder, rendererDir, { copies = [], links = [] } = {}) {
  for (const part of ['electron', 'experiments', path.join('public', 'mazes'), ...copies]) {
    fs.cpSync(path.join(REPO_ROOT, part), path.join(folder, part), { recursive: true })
  }
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(folder, 'package.json'))
  fs.symlinkSync(path.resolve(rendererDir), path.join(folder, 'dist'), 'junction')
  for (const part of ['src', ...links]) fs.symlinkSync(path.join(REPO_ROOT, part), path.join(folder, part), 'junction')
  if (links.includes('.venv')) return
  const scripts = path.join(folder, '.venv', 'Scripts')
  fs.mkdirSync(scripts, { recursive: true })
  for (const name of ['python.exe', 'pythonw.exe']) fs.writeFileSync(path.join(scripts, name), '')
}

/**
 * The scenarios. `starts`: what each start of the program is called, all with the same user-data folder. `deadlineS`: how
 * long one may take. `needs`: what it has to have besides in its folder, as copies and as links. `simEnv`: the backend is
 * the real one, and it and the rig runtime have the simulated devices of ../sim, with these variables
 */
export const PROGRAM_SCENARIOS = {
  designer: { file: path.join(HERE, 'scenario.mjs'), starts: [''], ownDesktop: false, deadlineS: 120 },
  window: { file: path.join(E2E_DIR, 'window', 'scenario.mjs'), starts: ['first', 'second'], ownDesktop: true, deadlineS: 120 },
  look: { file: path.join(E2E_DIR, 'look', 'scenario.mjs'), starts: ['first', 'second'], ownDesktop: true, deadlineS: 120, needs: { copies: [ROOMS] } },
  v1: { file: path.join(E2E_DIR, 'v1', 'scenario.mjs'), starts: ['first', 'second', 'third'], ownDesktop: true, deadlineS: 420, needs: V1 },
  chosen: { file: path.join(E2E_DIR, 'chosen', 'scenario.mjs'), starts: ['first', 'second'], ownDesktop: true, deadlineS: 240, needs: BOTH, simEnv: { THREEMAZE_SIM_DATA: 'missing', THREEMAZE_SIM_SPEED: '3' } },
  valve: { file: path.join(E2E_DIR, 'valve', 'scenario.mjs'), starts: ['first', 'second', 'third'], ownDesktop: true, deadlineS: 180, needs: BOTH, simEnv: { THREEMAZE_SIM_DATA: 'missing' } },
  mouse: { file: path.join(E2E_DIR, 'mouse', 'scenario.mjs'), starts: [''], ownDesktop: true, deadlineS: 180, needs: { ...BOTH, copies: [...BOTH.copies, HALLWAY] }, simEnv: {} }
}

/**
 * What to start for a start of a scenario: the command, its arguments, its folder and its environment, and the
 * folder that it writes to. `dir`: that of the scenario, new or empty at the first start
 */
export function programCommand (name, start, dir, { rendererDir, softwareGl = false }) {
  const { file, ownDesktop, deadlineS, needs, simEnv } = PROGRAM_SCENARIOS[name]
  const folder = path.join(dir, 'app')
  if (!fs.existsSync(folder)) writeApp(folder, rendererDir, needs)
  const out = path.join(dir, start)
  fs.mkdirSync(out, { recursive: true })
  const program = [electronPath(), '-r', path.join(HERE, 'hook.cjs'), folder]
  const [command, ...args] = ownDesktop ? [PYTHON, path.join(E2E_DIR, 'lib', 'own_desktop.py'), ...program] : program
  return {
    command, args, out,
    cwd: folder,
    // Rig mode is what the program does without NODE_ENV=development
    env: {
      ...childEnv({
        SCENARIO: file, START: start, OUT_DIR: out, USER_DATA: path.join(dir, 'userdata'), OWN_DESKTOP: ownDesktop ? '1' : '0',
        DEADLINE_S: String(deadlineS), E2E_SOFTWARE_GL: softwareGl ? '1' : '0',
        ...simEnv && { REAL_BACKEND: '1', THREEMAZE_SIM: '1', THREEMAZE_SIM_DIR: path.join(out, 'sim'), PYTHONPATH: path.join(E2E_DIR, 'sim'), ...simEnv }
      }),
      NODE_ENV: undefined
    }
  }
}

/** Removes a folder of a run that has just ended: Electron's graphics process may hold it for some seconds yet */
async function remove (folder) {
  for (let left = 100; ; left--) {
    try {
      return fs.rmSync(folder, { recursive: true, force: true })
    } catch (error) {
      if (error.code !== 'EBUSY' || left === 0) throw error
    }
    await sleep(100)
  }
}

/** Removes what the starts of a scenario leave behind and nobody needs */
export async function clearProgram (dir) {
  // The links alone: what they lead to is not ours to remove
  for (const name of ['dist', 'src', ...BOTH.links]) {
    const file = path.join(dir, 'app', name)
    if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) fs.rmdirSync(file)
  }
  for (const name of ['app', 'userdata', 'saved']) await remove(path.join(dir, name))
}

/** The checks of a start that has ended, by the folder that it wrote to */
export function judgeProgram (out, exit) {
  let record = null
  try { record = JSON.parse(fs.readFileSync(path.join(out, 'program.json'), 'utf8')) } catch { /* reported below */ }
  const checks = record?.checks ?? []
  const add = (name, ok, detail) => checks.push({ name, ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) })
  // A program that quits before its scenario expects it has cut the scenario short
  const isExpected = !!record?.quit?.awaited?.startsWith('the program to quit')
  add('scenario_ended', !record?.error && isExpected, record ? record.error ?? record.quit ?? 'the program did not quit' : 'no program.json')
  if (!record?.quit?.isKilled) add('electron_ended_by_itself', exit.code === 0, exit)
  add('nothing_is_left_behind', exit.code !== 99, exit) // lib/own_desktop.py
  const errors = (record?.console ?? []).filter(m => m.level === 'error' && !record.expected.some(words => m.message.includes(words)))
  add('no_page_errors', errors.length === 0, errors)
  const facts = [...record?.facts ?? [], `${record?.dialogs.length ?? 0} dialogs answered`, `${((record?.quit?.at_ms ?? 0) / 1000).toFixed(1)} s`]
  return { checks, facts: [...facts, ...record?.shots.length ? [`pictures: ${record.shots.join(', ')}`] : []].join('; ') }
}

async function main () {
  const argv = process.argv.slice(2)
  const option = (name) => argv.includes(name) ? path.resolve(argv[argv.indexOf(name) + 1]) : null
  const scenario = Object.keys(PROGRAM_SCENARIOS).find(name => argv.includes(`--${name}`)) ?? 'designer'
  const out = option('--out') ?? fs.mkdtempSync(path.join(os.tmpdir(), `three-maze-${scenario}-`))
  const dir = path.join(out, scenario)
  fs.rmSync(dir, { recursive: true, force: true })
  fs.mkdirSync(dir, { recursive: true })
  let rendererDir = option('--renderer')
  if (!rendererDir) {
    rendererDir = path.join(out, 'renderer')
    const build = await viteBuild(rendererDir, { timeoutMs: 300000 })
    if (build.code !== 0) throw new Error(`the renderer was not built:\n${(build.stdout + build.stderr).slice(0, 2000)}`)
  }
  const keep = argv.includes('--keep')
  process.exitCode = 0
  for (const start of PROGRAM_SCENARIOS[scenario].starts) {
    const { command, args, cwd, env, out: written } = programCommand(scenario, start, dir, { rendererDir, softwareGl: argv.includes('--software-gl') })
    const child = spawn(command, args, { cwd, env, windowsHide: true, stdio: ['ignore', 'inherit', 'inherit'] })
    const exit = await new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })))
    const { checks, facts } = judgeProgram(written, exit)
    for (const { name, ok, detail } of checks) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : `: ${detail}`}`)
    console.log(`${facts}\n${written}`)
    if (!checks.every(c => c.ok)) process.exitCode = 1
  }
  if (!keep) await clearProgram(dir)
  if (!keep && !option('--renderer')) fs.rmSync(rendererDir, { recursive: true, force: true })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()

// Starts Electron with electron.cjs, without a window that anybody sees, and gives on what it says.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { childEnv, electronPath, REPO_ROOT } from '../e2e/lib/proc.mjs'
import { findServer, OUT } from './server.mjs'

/** What Chromium says of itself */
const NOISE = /^\s*$|DevTools listening|ERROR:|WARNING:|gpu_|viz|GLES/

/** Lets electron.cjs do several tasks at the same time, each in a process of its own. Resolves to whether all went well */
export async function runElectron (...tasks) {
  fs.mkdirSync(OUT, { recursive: true })
  const server = await findServer()
  const codes = await Promise.all(tasks.map((task, i) => runOne(task, server, path.join(OUT, `electron-${process.pid}-${i}`))))
  await server.close()
  return !codes.some(Boolean)
}
async function runOne (task, server, userData) {
  // Whatever the scale of the screen, a pixel of the page is one of the picture, or as many as were asked for
  const child = spawn(electronPath(), [`--force-device-scale-factor=${task.scale ?? 1}`, path.join(REPO_ROOT, 'test', 'control', 'electron.cjs')], {
    cwd: REPO_ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env: childEnv({ CONTROL_TASK: JSON.stringify({ ...task, url: `${server.url}/test/control/page.html`, userData }) })
  })
  for (const stream of [child.stdout, child.stderr]) {
    let rest = ''
    stream.on('data', (data) => {
      const lines = (rest + data).split(/\r?\n/)
      rest = lines.pop()
      for (const line of lines) if (!NOISE.test(line)) console.log(line)
    })
  }
  const code = await new Promise(resolve => child.on('exit', code => resolve(code ?? 1)))
  fs.rmSync(userData, { recursive: true, force: true, maxRetries: 10 })
  return code
}

/** ['running', '--theme', 'dark'] -> { given: ['running'], theme: 'dark' }, for the options that `known` has with what they are at first */
export function readArguments (argv, known) {
  const options = { ...known, given: [] }
  for (let i = 0; i < argv.length; i++) {
    const [, name] = /^--(.*)$/.exec(argv[i]) ?? []
    if (!name) options.given.push(argv[i])
    else if (!(name in known)) throw new Error(`There is no option --${name}; there are ${Object.keys(known).map(one => `--${one}`).join(', ')}`)
    else if (known[name] === false) options[name] = true
    else options[name] = argv[++i]
  }
  return options
}

// The development starter (start-dev.js, npm run electron:dev): it runs in a folder of its own with the
// installed Vite, and a Node script in place of Electron, which starts a backend as electron/main.js
// does: detached, with a pipe whose end tells it that Electron is gone.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterEach, expect, it, vi } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const VITE = pathToFileURL(path.join(REPO_ROOT, 'node_modules', 'vite', 'dist', 'node', 'index.js'))
// The backend takes a moment to close the valve and the data file
const BACKEND = `process.stdin.resume().on('end', () => setTimeout(() => require('fs').writeFileSync('valve-closed', ''), 300)); console.log('up')`
const ELECTRON = `
  import { spawn } from 'node:child_process'
  const backend = spawn(process.execPath, ['-e', ${JSON.stringify(BACKEND)}], { stdio: ['pipe', 'pipe', 'ignore'], detached: true, windowsHide: true })
  backend.stdout.once('data', async () => {
    const { VITE_DEV_SERVER_PORT: port, NODE_ENV: mode } = process.env
    const page = await (await fetch('http://localhost:' + port)).text()
    console.log('ELECTRON ' + JSON.stringify({ port: Number(port), mode, live: page.includes('/@vite/client') }))
    if (process.env.QUITS_WITH) process.exit(Number(process.env.QUITS_WITH))
  })`

// Node, Vite, Electron's stand-in and the backend start one after another: on a busy computer that takes a minute
const LIMIT_MS = 120_000

const cleanUp: Array<() => unknown> = []
afterEach(async () => { for (const step of cleanUp.splice(0)) await step() })

/** Runs the starter with this Vite configuration, and with this program as Electron */
function start(viteConfig: string, env: Record<string, string> = {}, electron = process.execPath) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-start-dev-'))
  const write = (file: string, text: string) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true })
    fs.writeFileSync(path.join(dir, file), text)
  }
  fs.copyFileSync(path.join(REPO_ROOT, 'start-dev.js'), path.join(dir, 'start-dev.js'))
  write('package.json', '{ "type": "module", "main": "electron.js" }')
  write('electron.js', ELECTRON)
  write('index.html', '<!doctype html>')
  write('vite.config.js', viteConfig)
  write('node_modules/electron/index.js', `module.exports = ${JSON.stringify(electron)}`)
  write('node_modules/vite/index.mjs', `export * from '${VITE}'`)
  write('node_modules/vite/package.json', '{ "main": "index.mjs" }')
  // Windows can send Ctrl+C to a whole console only: a message makes the starter raise the signal itself
  const code = `process.once('message', signal => process.emit(signal)); await import('${pathToFileURL(path.join(dir, 'start-dev.js'))}')`
  const starter = spawn(process.execPath, ['--input-type=module', '-e', code], {
    cwd: dir, env: { ...process.env, NO_COLOR: '1', ...env }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true
  })
  let output = ''
  for (const stream of [starter.stdout!, starter.stderr!]) stream.on('data', data => { output += data })
  const ended = new Promise<number | null>(resolve => starter.on('close', resolve))
  // The backend runs in the folder until it has closed its valve
  cleanUp.push(() => starter.kill(), () => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  return {
    ended, ctrlC: () => starter.send('SIGINT'), output: () => output,
    electron: () => vi.waitFor(() => JSON.parse(/ELECTRON (.*)/.exec(output)![1]!), { timeout: LIMIT_MS }),
    valveClosed: () => vi.waitFor(() => fs.statSync(path.join(dir, 'valve-closed')), { timeout: LIMIT_MS })
  }
}

it('gives Electron the port that Vite got, and on Ctrl+C ends Electron but not the backend', async () => {
  const other = net.createServer().listen(0, 'localhost')
  await new Promise(resolve => other.once('listening', resolve))
  cleanUp.push(() => new Promise(resolve => other.close(resolve)))
  const { port: taken } = other.address() as net.AddressInfo
  const { electron, output, ctrlC, ended, valveClosed } = start(`export default { server: { port: ${taken} } }`)
  const { port, mode, live } = await electron()
  expect([port === taken, mode, live]).toEqual([false, 'development', true])
  expect(output()).toContain(`http://localhost:${port}/`)
  ctrlC()
  expect(await ended).toBe(0)
  await valveClosed()
}, LIMIT_MS)

it('ends with Electron, and with its exit code', async () => {
  const { ended } = start('export default {}', { QUITS_WITH: '7' })
  expect(await ended).toBe(7)
}, LIMIT_MS)

it('says why Vite cannot start, and then starts no Electron', async () => {
  const { ended, output } = start('throw new Error("no such plugin")')
  expect(await ended).toBe(1)
  expect(output()).toContain('no such plugin')
  expect(output()).not.toContain('ELECTRON')
}, LIMIT_MS)

it('says why Electron cannot start, and ends Vite', async () => {
  const { ended, output } = start('export default {}', {}, 'no-such-electron')
  expect(await ended).toBe(1)
  expect(output()).toContain('spawn no-such-electron ENOENT')
}, LIMIT_MS)

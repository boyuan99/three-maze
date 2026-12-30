#!/usr/bin/env node
// npm run electron:dev: the Vite dev server, in this process, and Electron on it. Electron starts the
// Python backend (electron/main.js).
import { spawn } from 'child_process'
import { dirname } from 'path'
import { fileURLToPath } from 'url'
import electron from 'electron' // the path of the Electron binary, which this downloads if it is missing
import { createServer } from 'vite'

const root = dirname(fileURLToPath(import.meta.url))

// Vite must not clear the screen: Electron and the backend write there too
const vite = await createServer({ root, clearScreen: false })
await vite.listen() // on the next free port if its port is taken
vite.printUrls()

const app = spawn(electron, ['.'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'development', VITE_DEV_SERVER_PORT: String(vite.httpServer.address().port) }
})

// Ctrl+C ends Electron but none of the processes it started. The backend notices that Electron is gone,
// closes the valve and the data file and exits by itself (backend/src/main.py, _watch_parent_pipe);
// ending the whole process tree would cut that short
let stopped = false
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    stopped = true
    app.kill()
  })
}
app.on('exit', (code) => process.exit(stopped ? 0 : code ?? 1))

'use strict'
// Electron main process of test/render/liveView.mjs: opens liveView.html for each maze and each experiment file in a
// hidden offscreen window of the live view's size, and writes what the page found to OUT_DIR/results.json.
// Environment: APP_URL (the built page's server), OUT_DIR, PAGES (their queries, comma-separated). No window is ever shown.
const { app, BrowserWindow } = require('electron')
const fs = require('fs')
const path = require('path')

const { APP_URL, OUT_DIR, PAGES } = process.env
const TIMEOUT_MS = 90000

// Without a listener, an error would open Electron's error dialog: a visible window
process.on('uncaughtException', (error) => {
  process.stderr.write(`live view: ${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
})
app.commandLine.appendSwitch('enable-unsafe-swiftshader') // on a machine without a usable GPU, as smoke-main.cjs
app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.setPath('userData', path.join(OUT_DIR, 'electron-userdata'))

async function runPage (query) {
  const maze = new URLSearchParams(query).values().next().value
  const win = new BrowserWindow({
    show: false,
    width: 640,
    height: 360,
    useContentSize: true,
    webPreferences: { offscreen: { deviceScaleFactor: 1 }, backgroundThrottling: false, contextIsolation: true, sandbox: true }
  })
  win.on('show', () => win.hide())
  win.setContentSize(640, 360) // Chromium makes a new window at least as wide as its title bar needs
  win.webContents.setFrameRate(60)
  const messages = []
  win.webContents.on('console-message', ({ level, message }) => {
    if (level === 'warning' || level === 'error') messages.push(String(message).split('\n')[0])
  })
  let result
  try {
    await win.loadURL(`${APP_URL}/test/render/liveView.html?${query}`)
    result = await Promise.race([
      win.webContents.executeJavaScript('window.liveViewResult'),
      new Promise(resolve => setTimeout(() => resolve({ maze, error: `no result within ${TIMEOUT_MS / 1000} s` }), TIMEOUT_MS))
    ])
  } catch (error) {
    result = { maze, error: String(error) }
  }
  win.destroy()
  return { ...result, messages }
}

app.on('window-all-closed', () => {}) // the loop below quits when it is done
app.whenReady().then(async () => {
  const results = []
  for (const query of PAGES.split(',')) {
    const start = Date.now()
    results.push(await runPage(query))
    process.stdout.write(`${query}: ${((Date.now() - start) / 1000).toFixed(1)} s\n`)
  }
  fs.writeFileSync(path.join(OUT_DIR, 'results.json'), JSON.stringify(results, null, 2))
  app.quit()
})

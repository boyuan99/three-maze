'use strict'
// Electron main process of the v1 scene's smoke test (test/scenes/smoke.mjs starts it). It opens
// the v1 experiment scene (#/v1/experiment) of the app at APP_URL in a hidden offscreen window,
// with the link, session and maze in the query, and waits until the scene shows its end or error
// screen (the rig runtime ends the session) or the time is up. A second after the render host has
// sized the canvas (it has, once the motion worker is welcomed), it runs a busy-wait of BUSY_WAIT_MS
// in the page, a long task that must reach the session's longtasks.jsonl. It records the page's
// console messages, every URL the window requested, what the scene showed and when the busy-wait
// ran, writes OUT_FILE and quits.
//
// Offscreen, as the e2e bench's scene window: frames are painted at a fixed 60 Hz. No window is
// ever shown.
//
// Environment: APP_URL, SCENE_QUERY (the route's query, without '?'), OUT_FILE,
// SMOKE_SOFTWARE_GL=1 (render with SwiftShader), SMOKE_TIMEOUT_S (default 60).
const { app, BrowserWindow, session } = require('electron')
const fs = require('fs')
const path = require('path')

const APP_URL = String(process.env.APP_URL || '').replace(/\/+$/, '')
const SCENE_QUERY = String(process.env.SCENE_QUERY || '')
const OUT_FILE = path.resolve(process.env.OUT_FILE || 'scene-smoke.json')
const SOFTWARE_GL = process.env.SMOKE_SOFTWARE_GL === '1'
const TIMEOUT_MS = 1000 * Number(process.env.SMOKE_TIMEOUT_S || '60')

// Without a listener, an error would open Electron's error dialog: a visible window
process.on('uncaughtException', (error) => {
  process.stderr.write(`scene smoke: ${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
})
if (!APP_URL || !SCENE_QUERY) throw new Error('APP_URL and SCENE_QUERY are required')

app.commandLine.appendSwitch('enable-unsafe-swiftshader')
if (SOFTWARE_GL) app.disableHardwareAcceleration()
const userData = path.join(path.dirname(OUT_FILE), `electron-userdata-${path.basename(OUT_FILE, '.json')}`)
app.setPath('userData', userData)
app.setPath('crashDumps', path.join(userData, 'Crashpad'))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The long task injected into the page (a PerformanceObserver longtask is 50 ms or more) */
const BUSY_WAIT_MS = 120
const BUSY_WAIT = `(() => {
  const start = performance.now()
  let now = start
  while (now - start < ${BUSY_WAIT_MS}) now = performance.now()
  return { startMs: start, endMs: now }
})()`

// What the scene shows: its screen (end or error) and its canvas
const PROBE = `(() => {
  const screen = document.querySelector('.scene-screen')
  const canvas = document.querySelector('canvas.stimulus')
  return {
    route: location.hash,
    screen: screen ? { kind: [...screen.classList].filter(c => c !== 'scene-screen').join(' '),
      text: screen.innerText.replace(/\\s+/g, ' ').trim() } : null,
    canvas: canvas ? [canvas.width, canvas.height] : null,
    cursor: canvas ? getComputedStyle(canvas).cursor : null
  }
})()`

app.whenReady().then(async () => {
  const requests = []
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    requests.push({ url: details.url, type: details.resourceType })
    callback({})
  })
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 720,
    useContentSize: true,
    backgroundColor: '#000000',
    webPreferences: {
      offscreen: { deviceScaleFactor: 1 }, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true
    }
  })
  win.on('show', () => win.hide())
  win.webContents.setFrameRate(60)
  const consoleMessages = []
  const wc = win.webContents
  wc.on('console-message', (event) => {
    consoleMessages.push({ level: String(event.level), message: String(event.message).slice(0, 2000), source: `${String(event.sourceId || '')}:${event.lineNumber}` })
  })
  let gone = null
  wc.on('render-process-gone', (event, details) => { gone = details })
  const result = { appUrl: APP_URL, electron: process.versions.electron, chrome: process.versions.chrome, softwareGl: SOFTWARE_GL }
  const started = Date.now()
  try {
    await win.loadURL(`${APP_URL}/#/v1/experiment?${SCENE_QUERY}`)
    let seen = null
    let sizedAt = null
    const samples = []
    while (Date.now() - started < TIMEOUT_MS) {
      seen = await wc.executeJavaScript(PROBE, true)
      if (samples.length < 3 || seen.screen) samples.push({ atMs: Date.now() - started, ...seen })
      if (seen.screen) break
      // The host sizes the canvas when it is created; it has warmed up well within a second
      if (sizedAt === null && seen.canvas && seen.canvas[0] === 1280) sizedAt = Date.now()
      if (sizedAt !== null && !result.busyWait && Date.now() - sizedAt >= 1000) {
        result.busyWait = { atMs: Date.now() - started, ms: BUSY_WAIT_MS, ...(await wc.executeJavaScript(BUSY_WAIT, true)) }
      }
      await sleep(200)
    }
    result.scene = seen
    result.probes = samples
    if (!seen || !seen.screen) result.error = `the scene showed no end or error screen within ${TIMEOUT_MS / 1000} s`
  } catch (error) {
    result.error = String(error && error.stack ? error.stack : error)
  }
  result.wallMs = Date.now() - started
  result.consoleMessages = consoleMessages
  result.renderProcessGone = gone
  result.requests = requests
  win.destroy()
  fs.writeFileSync(OUT_FILE, JSON.stringify(result, null, 2))
  app.quit()
}).catch((error) => {
  process.stderr.write(`scene smoke: ${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
})
app.on('window-all-closed', () => { /* the run above quits when it is done */ })

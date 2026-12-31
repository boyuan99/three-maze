'use strict'
// Electron main process of the v1 scene's smoke test (test/scenes/smoke.mjs starts it). It opens
// the v1 experiment scene (#/v1/experiment) of the app at APP_URL in a hidden offscreen window,
// with the link, session and scene in the query, and waits until the scene shows its end or error
// screen (the rig runtime ends the session) or the time is up. It records the page's console
// messages, every URL the window requested and what the scene showed, writes OUT_FILE and quits.
//
// Meanwhile it does one of two things in the page:
// - a second after the render host has sized the canvas (it has, once the motion worker is welcomed),
//   a busy-wait of BUSY_WAIT_MS, a long task that must reach the session's longtasks.jsonl;
// - with PICTURES_DIR, no busy-wait but a picture of the stimulus every PICTURE_EVERY_MS, each with the
//   rAF timestamp of its frame, by which it is found in frames.tsv, and with the colours in it; and one
//   of the whole window at the end.
// With PICTURE_FAILS, the picture is lost after the first frame that has more green than red in it, the second of
// the smoke test's worlds: `draw`: every draw call fails; `context`: the window loses its graphics context; `still`:
// the page hangs for 6 s. The page record then says when that frame was.
//
// With VIEW_QUERY a second window like it has the operator's live view of the session (viewPage.ts), as the control
// window would, and the page record says how that went.
//
// Offscreen, as the e2e bench's scene window: frames are painted at a fixed 60 Hz. No window is
// ever shown.
//
// Environment: APP_URL, SCENE_QUERY (the route's query, without '?'), OUT_FILE, PICTURES_DIR,
// PICTURE_FAILS and VIEW_QUERY (optional), SMOKE_SOFTWARE_GL=1 (render with SwiftShader), SMOKE_TIMEOUT_S (default 60).
const { app, BrowserWindow, session } = require('electron')
const fs = require('fs')
const path = require('path')

const APP_URL = String(process.env.APP_URL || '').replace(/\/+$/, '')
const SCENE_QUERY = String(process.env.SCENE_QUERY || '')
const OUT_FILE = path.resolve(process.env.OUT_FILE || 'scene-smoke.json')
const PICTURES_DIR = process.env.PICTURES_DIR ? path.resolve(process.env.PICTURES_DIR) : null
const PICTURE_FAILS = process.env.PICTURE_FAILS || null
const VIEW_QUERY = process.env.VIEW_QUERY || null
const SOFTWARE_GL = process.env.SMOKE_SOFTWARE_GL === '1'
const TIMEOUT_MS = 1000 * Number(process.env.SMOKE_TIMEOUT_S || '60')

// Without a listener, an error would open Electron's error dialog: a visible window
process.on('uncaughtException', (error) => {
  process.stderr.write(`scene smoke: ${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
})
if (!APP_URL || !SCENE_QUERY) throw new Error('APP_URL and SCENE_QUERY are required')

app.commandLine.appendSwitch('enable-unsafe-swiftshader')
// Window sizes in device pixels whatever the display's scaling: at 175 % a 1280 x 720 content size
// is rounded to a page of 1282 x 722, on an offscreen window too
app.commandLine.appendSwitch('force-device-scale-factor', '1')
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

const PICTURE_EVERY_MS = 200
/**
 * Copies the canvas now and then, right after the scene has drawn a frame: what WebGL has drawn is there until
 * the frame ends. A copy of 64 x 36 says what colours are in it.
 */
const TAKE_PICTURES = `(() => {
  const pictures = window.smokePictures = []
  const size = [64, 36], small = new OffscreenCanvas(...size).getContext('2d', { willReadFrequently: true })
  let last = -Infinity
  const ask = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = draw => ask((t) => { draw(t); take(t) })
  async function take (t) {
    const canvas = document.querySelector('canvas.stimulus')
    if (!canvas || canvas.width < 1000 || t - last < ${PICTURE_EVERY_MS}) return
    last = t
    const copy = new OffscreenCanvas(canvas.width, canvas.height)
    copy.getContext('2d').drawImage(canvas, 0, 0)
    small.drawImage(copy, 0, 0, ...size)
    const { data } = small.getImageData(0, 0, ...size)
    const channel = c => data.filter((_, i) => i % 4 === c)
    const colors = [0, 1, 2].map(channel).map(values =>
      ({ least: Math.min(...values), most: Math.max(...values), mean: values.reduce((sum, v) => sum + v, 0) / values.length }))
    const jpeg = await (await copy.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer()
    pictures.push({ rafUs: Math.round(t * 1000), colors, jpeg: new Uint8Array(jpeg) })
  }
})()`

/** Right after such a frame, so that hardly another report of frames goes out before the scene gives up */
const LET_PICTURE_FAIL = `(() => {
  const failing = {
    draw () {
      for (const call of ['drawElements', 'drawArrays', 'clear']) {
        WebGL2RenderingContext.prototype[call] = () => { throw new Error('the graphics card is gone') }
      }
    },
    context (canvas) { canvas.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext() },
    still () { for (const until = performance.now() + 6000; performance.now() < until;); }
  }
  const small = new OffscreenCanvas(16, 9).getContext('2d', { willReadFrequently: true })
  const ask = window.requestAnimationFrame.bind(window)
  window.requestAnimationFrame = draw => ask((t) => {
    draw(t)
    const canvas = document.querySelector('canvas.stimulus')
    if (!canvas || canvas.width < 1000 || window.smokePictureFailed) return
    small.drawImage(canvas, 0, 0, 16, 9)
    const { data } = small.getImageData(0, 0, 16, 9)
    const sum = c => data.reduce((all, value, i) => (i % 4 === c ? all + value : all), 0)
    if (sum(1) <= sum(0)) return
    window.smokePictureFailed = { lastRafUs: Math.round(t * 1000) }
    failing[${JSON.stringify(PICTURE_FAILS)}](canvas)
  })
})()`

// What the scene shows: its screen (end or error) and its canvas
const PROBE = `(() => {
  const screen = document.querySelector('.scene-screen')
  const canvas = document.querySelector('canvas.stimulus')
  return {
    route: location.hash,
    screen: screen ? { kind: [...screen.classList].filter(c => c !== 'scene-screen').join(' '),
      title: screen.querySelector('h3').innerText, text: screen.innerText.replace(/\\s+/g, ' ').trim() } : null,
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
  const consoleMessages = []
  const openWindow = (width, height) => {
    const win = new BrowserWindow({
      show: false,
      width,
      height,
      useContentSize: true,
      backgroundColor: '#000000',
      webPreferences: {
        offscreen: { deviceScaleFactor: 1 }, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false, sandbox: true
      }
    })
    win.on('show', () => win.hide())
    win.webContents.setFrameRate(60)
    win.webContents.on('console-message', (event) => {
      consoleMessages.push({ level: String(event.level), message: String(event.message).slice(0, 2000), source: `${String(event.sourceId || '')}:${event.lineNumber}` })
    })
    return win
  }
  const win = openWindow(1280, 720)
  const wc = win.webContents
  const view = VIEW_QUERY && openWindow(640, 400)
  let gone = null
  wc.on('render-process-gone', (event, details) => { gone = details })
  const result = { appUrl: APP_URL, electron: process.versions.electron, chrome: process.versions.chrome, softwareGl: SOFTWARE_GL }
  const started = Date.now()
  const pictures = []
  /** Saves the pictures taken since the last call; one that is still being made comes with the next */
  const savePictures = async () => {
    for (const { jpeg, ...picture } of await wc.executeJavaScript('window.smokePictures.splice(0)', true)) {
      const file = path.join(PICTURES_DIR, `${picture.rafUs}.jpg`)
      fs.writeFileSync(file, jpeg)
      pictures.push({ ...picture, file })
    }
  }
  try {
    await win.loadURL(`${APP_URL}/#/v1/experiment?${SCENE_QUERY}`)
    if (view) await view.loadURL(`${APP_URL}/view/test/scenes/view.html?${VIEW_QUERY}`)
    if (PICTURES_DIR) {
      fs.mkdirSync(PICTURES_DIR, { recursive: true })
      await wc.executeJavaScript(TAKE_PICTURES, true)
    }
    if (PICTURE_FAILS) await wc.executeJavaScript(LET_PICTURE_FAIL, true)
    let seen = null
    let sizedAt = null
    const samples = []
    while (Date.now() - started < TIMEOUT_MS) {
      seen = await wc.executeJavaScript(PROBE, true)
      if (samples.length < 3 || seen.screen) samples.push({ atMs: Date.now() - started, ...seen })
      if (PICTURES_DIR) await savePictures()
      if (seen.screen) break
      // The host sizes the canvas when it is created; it has warmed up well within a second
      if (sizedAt === null && seen.canvas && seen.canvas[0] === 1280) sizedAt = Date.now()
      if (!PICTURES_DIR && sizedAt !== null && !result.busyWait && Date.now() - sizedAt >= 1000) {
        result.busyWait = { atMs: Date.now() - started, ms: BUSY_WAIT_MS, ...(await wc.executeJavaScript(BUSY_WAIT, true)) }
      }
      await sleep(200)
    }
    result.scene = seen
    result.probes = samples
    if (view) result.view = await view.webContents.executeJavaScript('window.viewResult()', true)
    if (PICTURE_FAILS) result.pictureFailed = await wc.executeJavaScript('window.smokePictureFailed', true)
    if (PICTURES_DIR) {
      result.pictures = pictures
      fs.writeFileSync(path.join(PICTURES_DIR, 'end.png'), (await wc.capturePage()).toPNG())
    }
    if (!seen || !seen.screen) result.error = `the scene showed no end or error screen within ${TIMEOUT_MS / 1000} s`
  } catch (error) {
    result.error = String(error && error.stack ? error.stack : error)
  }
  result.wallMs = Date.now() - started
  result.consoleMessages = consoleMessages
  result.renderProcessGone = gone
  result.requests = requests
  if (view) view.destroy()
  win.destroy()
  fs.writeFileSync(OUT_FILE, JSON.stringify(result, null, 2))
  app.quit()
}).catch((error) => {
  process.stderr.write(`scene smoke: ${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
})
app.on('window-all-closed', () => { /* the run above quits when it is done */ })

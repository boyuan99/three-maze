'use strict'
// Electron main process of the scene designer's visual harness (test/designer/shoot.mjs starts it).
// It opens the app in a hidden offscreen window and runs a scenario against it: real mouse, wheel
// and keyboard events (webContents.sendInputEvent, so the page sees trusted events, pointer capture
// and focus as with a person at the desk), waits, checks and screenshots.
//
// A scenario is an ES module whose default export is `async ({ page, shot, check, sleep, log, dir })`.
// The page object is documented in test/designer/README.md. No window is ever shown.
//
// Environment (set by shoot.mjs): APP_URL, SHOOT_SCRIPT, SHOOT_OUT, SHOOT_WIDTH, SHOOT_HEIGHT,
// SHOOT_SCALE, SHOOT_THEME (light, dark or empty), SHOOT_SOFTWARE_GL=1, SHOOT_TIMEOUT_S,
// SHOOT_FILES (a folder: registers the designer's file handlers on it, with scripted dialogs).
const { app, BrowserWindow, ipcMain, nativeTheme, protocol } = require('electron')
const fs = require('fs')
const path = require('path')
const { pathToFileURL } = require('url')

const APP_URL = String(process.env.APP_URL || '').replace(/\/+$/, '')
const SCRIPT = path.resolve(process.env.SHOOT_SCRIPT || '')
const OUT = path.resolve(process.env.SHOOT_OUT || '.')
const WIDTH = Number(process.env.SHOOT_WIDTH || '1600')
const HEIGHT = Number(process.env.SHOOT_HEIGHT || '1000')
const SCALE = Number(process.env.SHOOT_SCALE || '1')
const THEME = String(process.env.SHOOT_THEME || '')
const SOFTWARE_GL = process.env.SHOOT_SOFTWARE_GL === '1'
const TIMEOUT_MS = 1000 * Number(process.env.SHOOT_TIMEOUT_S || '60')
const FILES = process.env.SHOOT_FILES ? path.resolve(process.env.SHOOT_FILES) : null

// Without a listener, an error would open Electron's error dialog: a visible window
process.on('uncaughtException', (error) => {
  process.stderr.write(`shoot: ${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
})
if (!APP_URL || !process.env.SHOOT_SCRIPT) throw new Error('APP_URL and SHOOT_SCRIPT are required')

app.commandLine.appendSwitch('enable-unsafe-swiftshader')
if (SOFTWARE_GL) app.disableHardwareAcceleration()
fs.mkdirSync(OUT, { recursive: true })
app.setPath('userData', path.join(OUT, 'electron-userdata'))
app.setPath('crashDumps', path.join(OUT, 'electron-userdata', 'Crashpad'))
if (THEME) nativeTheme.themeSource = THEME
if (FILES) require('../../electron/mazeFiles.cjs').registerMazeScheme(protocol)

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const MODIFIERS = { Control: 'control', Ctrl: 'control', Shift: 'shift', Alt: 'alt', Meta: 'meta' }
// Key names whose Electron accelerator differs from the DOM's
const KEY_CODES = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', ' ': 'Space', Enter: 'Return' }

/** Gives a page a clipboard of its own, with line ends as Windows hands them back: the computer's belongs to whoever works at it. */
const ownClipboard = () => {
  let text = ''
  const value = { writeText: async (next) => { text = String(next) }, readText: async () => text.replace(/\r?\n/g, '\r\n') }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value })
}

function createPage (win, record) {
  const wc = win.webContents
  // Places are the page's own pixels, also where its interface is larger or smaller
  const send = (event) => {
    const zoom = 'x' in event ? wc.getZoomFactor() : 1
    wc.sendInputEvent(zoom === 1 ? event : { ...event, x: Math.round(event.x * zoom), y: Math.round(event.y * zoom) })
  }
  const at = { x: 0, y: 0 }

  const evaluate = (source, ...args) => {
    const code = typeof source === 'function' ? `(${source})(...${JSON.stringify(args)})` : source
    return wc.executeJavaScript(code, true)
  }

  /** A point of the window: {x, y}, or a selector (its centre, or a fraction of its box by `at`) */
  async function point (target, options = {}) {
    if (typeof target !== 'string') return target
    const [fx, fy] = options.at || [0.5, 0.5]
    const box = await waitFor((selector, fx, fy) => {
      const text = /^(.*?)>>text=(.*)$/.exec(selector)
      const found = [...document.querySelectorAll(text ? text[1] : selector)]
        .filter(e => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 })
        .filter(e => !text || e.textContent.replace(/\s+/g, ' ').trim().includes(text[2]))
      // With a text filter several ancestors match: the innermost is what a person would click
      const element = text ? found.at(-1) : found[0]
      if (!element) return null
      element.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      const r = element.getBoundingClientRect()
      return { x: Math.round(r.left + r.width * fx), y: Math.round(r.top + r.height * fy) }
    }, { args: [target, fx, fy], what: `an element for ${target}` })
    return box
  }

  /** Polls a page function until it returns something truthy, which it returns */
  async function waitFor (fn, options = {}) {
    const { args = [], timeout = 5000, what = 'the condition' } = options
    const source = typeof fn === 'string'
      ? `(() => { const e = document.querySelector(${JSON.stringify(fn)}); return !!e && e.getBoundingClientRect().width > 0 })()`
      : null
    const until = Date.now() + timeout
    for (;;) {
      const value = source ? await evaluate(source) : await evaluate(fn, ...args)
      if (value) return value
      if (Date.now() > until) throw new Error(`waited ${timeout} ms for ${typeof fn === 'string' ? fn : what}`)
      await sleep(40)
    }
  }

  async function move (target, options = {}) {
    const to = await point(target, options)
    const steps = options.steps || 1
    const from = { ...at }
    for (let i = 1; i <= steps; i++) {
      at.x = Math.round(from.x + (to.x - from.x) * i / steps)
      at.y = Math.round(from.y + (to.y - from.y) * i / steps)
      send({ type: 'mouseMove', x: at.x, y: at.y, modifiers: options.modifiers || [], ...(options.buttons ? { button: options.buttons } : {}) })
      await sleep(options.delay ?? 12)
    }
    return to
  }

  async function click (target, options = {}) {
    const to = await move(target, options)
    const button = options.button || 'left'
    const modifiers = options.modifiers || []
    const count = options.count || 1
    for (let i = 1; i <= count; i++) {
      send({ type: 'mouseDown', x: to.x, y: to.y, button, clickCount: i, modifiers })
      await sleep(20)
      send({ type: 'mouseUp', x: to.x, y: to.y, button, clickCount: i, modifiers })
      await sleep(20)
    }
    await sleep(options.settle ?? 60)
  }

  /** Press at `from`, move to `to` in steps with the button held, release (unless hold: true) */
  async function drag (from, to, options = {}) {
    const button = options.button || 'left'
    const held = [...(options.modifiers || []), `${button}ButtonDown`]
    const start = await move(from, options)
    send({ type: 'mouseDown', x: start.x, y: start.y, button, clickCount: 1, modifiers: options.modifiers || [] })
    await sleep(30)
    const end = await point(to, options.to ? { at: options.to } : options)
    await move(end, { steps: options.steps || 12, modifiers: held, delay: options.delay })
    if (options.hold) return
    await sleep(30)
    send({ type: 'mouseUp', x: end.x, y: end.y, button, clickCount: 1, modifiers: options.modifiers || [] })
    await sleep(options.settle ?? 80)
  }

  async function release (options = {}) {
    send({ type: 'mouseUp', x: at.x, y: at.y, button: options.button || 'left', clickCount: 1, modifiers: options.modifiers || [] })
    await sleep(options.settle ?? 80)
  }

  /** A key or chord: 'Escape', 'Control+Shift+Z', 'a'; `hold` ms keeps it down (walking) */
  async function press (chord, options = {}) {
    const parts = chord === '+' ? ['+'] : chord.split('+')
    const key = parts.pop()
    const modifiers = parts.map(p => {
      if (!MODIFIERS[p]) throw new Error(`unknown modifier ${p} in ${chord}`)
      return MODIFIERS[p]
    })
    // In a field it is the browser that copies and pastes, with the clipboard of the computer
    if (modifiers.includes('control') && /^[cvx]$/i.test(key) && await evaluate(() => !!document.activeElement?.matches('input, textarea, [contenteditable="true"]'))) {
      throw new Error(`${chord} in a field would use the clipboard of whoever works at this computer`)
    }
    const keyCode = KEY_CODES[key] || key
    send({ type: 'keyDown', keyCode, modifiers })
    // Text input needs a char event; a chord with Control or Alt types nothing
    if (key.length === 1 && !modifiers.includes('control') && !modifiers.includes('alt')) {
      send({ type: 'char', keyCode: key, modifiers })
    }
    // A button is pressed by the character of Enter, not by its key
    if (key === 'Enter' && !modifiers.length) send({ type: 'char', keyCode, modifiers })
    await sleep(options.hold ?? 20)
    send({ type: 'keyUp', keyCode, modifiers })
    await sleep(options.settle ?? 60)
  }

  async function type (text, options = {}) {
    for (const ch of text) {
      send({ type: 'keyDown', keyCode: ch })
      send({ type: 'char', keyCode: ch })
      send({ type: 'keyUp', keyCode: ch })
      await sleep(options.delay ?? 8)
    }
    await sleep(60)
  }

  async function wheel (target, deltaY, options = {}) {
    const to = await move(target, options)
    send({ type: 'mouseWheel', x: to.x, y: to.y, deltaX: options.deltaX || 0, deltaY: -deltaY, canScroll: true, modifiers: options.modifiers || [] })
    await sleep(options.settle ?? 120)
  }

  /** blank: an address without a page, where nothing will ever be seen */
  async function goto (route = '/', { blank = false } = {}) {
    // A page of its own (test/designer/pages/viewport.html?...), or a route of the app. A hash route
    // keeps the document and its state, so a reload follows it
    const page = /\.html(?:\?|$)/.test(route)
    await win.loadURL(page ? `${APP_URL}${route}` : `${APP_URL}/#${route}`)
    if (record.loaded && !page) { wc.reload(); await new Promise(resolve => wc.once('did-finish-load', resolve)) }
    record.loaded = true
    await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
    // Until it has shown something, the browser drops what mouse and keys do. A page of its own may stay blank
    const isShown = () => performance.getEntriesByName('first-contentful-paint').length > 0
    if (!blank) await waitFor(isShown, { timeout: page ? 2000 : 20000, what: 'the first picture of the page' })
      .catch((error) => { if (!page) throw error })
    await sleep(150)
  }

  const resize = async (width, height) => { win.setContentSize(width, height); await sleep(250) }
  const text = (selector) => evaluate((s) => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null }, selector)
  const count = (selector) => evaluate((s) => document.querySelectorAll(s).length, selector)

  return { goto, evaluate, waitFor, point, move, click, drag, release, press, type, wheel, resize, text, count, sleep, webContents: wc }
}

app.whenReady().then(async () => {
  const record = { url: APP_URL, script: SCRIPT, size: [WIDTH, HEIGHT], scale: SCALE, shots: [], checks: [], log: [], console: [], gone: null, error: null, loaded: false }
  const dialogs = [] // scripted answers of the file dialogs, first in first out
  let preload
  let win = null
  if (FILES) {
    // The designer's own handlers, on a scratch folder, with the dialogs answered by the scenario
    const { registerDesignerIpc } = require(path.join(__dirname, '..', '..', 'electron', 'designer.cjs'))
    const answer = async (kind, options) => {
      const next = dialogs.shift()
      record.log.push(`dialog ${kind}: ${JSON.stringify(next ?? null)}`)
      if (next === undefined || next === null) return { canceled: true, filePaths: [], filePath: '' , response: 0 }
      if (typeof next === 'number') return { response: next, canceled: false }
      const file = path.resolve(FILES, next)
      return { canceled: false, filePaths: [file], filePath: file }
    }
    const dialog = {
      showOpenDialog: (...args) => answer('open', args.at(-1)),
      showSaveDialog: (...args) => answer('save', args.at(-1)),
      showMessageBox: (...args) => answer('message', args.at(-1))
    }
    registerDesignerIpc({ ipcMain, app, dialog, BrowserWindow, projectRoot: path.join(__dirname, '..', '..') })
    // Light or dark is one setting for the program's windows (electron/controlWindow.cjs)
    ipcMain.handle('get-theme', () => nativeTheme.themeSource)
    ipcMain.handle('set-theme', (event, theme) => {
      nativeTheme.themeSource = theme
      return true
    })
    // And those of the control window's list, so that a scenario can open what the designer saved
    require('./app-handlers.cjs').registerAppHandlers({
      ipcMain, protocol, dialog, userData: app.getPath('userData'),
      openScene: (id) => { win.loadURL(`${APP_URL}/#/scene/custom/${id}`) }
    })
    preload = path.join(__dirname, '..', '..', 'electron', 'preload.cjs')
  }
  win = new BrowserWindow({
    show: false,
    width: WIDTH,
    height: HEIGHT,
    useContentSize: true,
    backgroundColor: '#ffffff',
    webPreferences: {
      offscreen: { deviceScaleFactor: SCALE }, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false,
      ...(preload ? { preload } : { sandbox: true })
    }
  })
  // A new window is made no larger than the screen, which is small while nobody is logged in at it
  win.setContentSize(WIDTH, HEIGHT)
  win.on('show', () => win.hide())
  const wc = win.webContents
  wc.setFrameRate(60)
  // A hidden window never has the focus, and without it the page gets no focus and blur events and
  // shows no focus rings. goto() emulates it; a scenario that attaches the debugger itself may
  wc.debugger.attach('1.3')
  wc.debugger.attach = () => {}
  wc.on('console-message', (event) => {
    record.console.push({ level: String(event.level), message: String(event.message).slice(0, 2000), source: `${String(event.sourceId || '').replace(APP_URL, '')}:${event.lineNumber}` })
  })
  wc.on('render-process-gone', (event, details) => { record.gone = details })
  wc.on('dom-ready', () => { wc.executeJavaScript(`(${ownClipboard})()`).catch(() => {}) })

  const shot = async (name, options = {}) => {
    await sleep(options.settle ?? 120)
    // The letters have to be there, and drawn; a page that hangs is photographed as it is
    const letters = 'document.fonts.ready.then(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true)))))'
    await Promise.race([wc.executeJavaScript(letters, true).catch(() => {}), sleep(10000)])
    let rect
    if (options.clip) {
      rect = typeof options.clip === 'string'
        ? await wc.executeJavaScript(`(() => { const r = document.querySelector(${JSON.stringify(options.clip)}).getBoundingClientRect(); return { x: Math.floor(r.left), y: Math.floor(r.top), width: Math.ceil(r.width), height: Math.ceil(r.height) } })()`, true)
        : options.clip
    }
    const image = await wc.capturePage(rect)
    const file = path.join(OUT, `${name}.png`)
    fs.writeFileSync(file, image.toPNG())
    record.shots.push({ name, file, size: image.getSize() })
    process.stdout.write(`shot ${file}\n`)
    return file
  }
  const check = (name, ok, detail = '') => {
    record.checks.push({ name, ok: !!ok, detail: detail === '' ? '' : typeof detail === 'string' ? detail : JSON.stringify(detail) })
    process.stdout.write(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' && !ok ? `: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}\n`)
    return !!ok
  }
  const log = (message) => { record.log.push(String(message)); process.stdout.write(`${message}\n`) }

  const [wide, high] = win.getContentSize()
  // Windows rounds the size of a window by a pixel where the display is scaled
  if (wide < WIDTH - 1 || high < HEIGHT - 1) log(`log the window is ${wide}x${high}: the screen has no room for ${WIDTH}x${HEIGHT}`)

  const page = createPage(win, record)
  page.answerDialog = (...answers) => dialogs.push(...answers)
  /** Until every answer has been asked for: a dialog may open only after some work */
  page.answered = async () => {
    for (const until = Date.now() + 10000; dialogs.length; await sleep(20)) if (Date.now() > until) throw new Error(`nobody asked for ${JSON.stringify(dialogs)}`)
  }
  page.filesDir = FILES
  const started = Date.now()
  let timer
  try {
    const scenario = (await import(pathToFileURL(SCRIPT).href)).default
    if (typeof scenario !== 'function') throw new Error(`${SCRIPT} has no default function`)
    await Promise.race([
      scenario({ page, shot, check, sleep, log, dir: OUT }),
      new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(`the scenario did not end within ${TIMEOUT_MS / 1000} s`)), TIMEOUT_MS) })
    ])
  } catch (error) {
    record.error = String(error && error.stack ? error.stack : error)
    process.stderr.write(`scenario error: ${record.error}\n`)
    try { await shot('error') } catch { /* the page may be gone */ }
  }
  clearTimeout(timer)
  record.ms = Date.now() - started
  delete record.loaded
  win.destroy()
  fs.writeFileSync(path.join(OUT, 'results.json'), JSON.stringify(record, null, 2))
  app.quit()
}).catch((error) => {
  process.stderr.write(`shoot: ${error && error.stack ? error.stack : error}\n`)
  process.exit(2)
})
app.on('window-all-closed', () => { /* the run above quits when it is done */ })

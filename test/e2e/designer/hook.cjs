'use strict'
// The real program under a scenario: what the scenarios `designer`, `window`, `look`, `v1` and `chosen` put around electron/main.js.
// Started by start.mjs as `electron -r hook.cjs <app folder>`: Electron loads this first and then the
// program, from its first line on, with its own windows, preload script, file handlers and rig mode.
// Only what would reach out of the test is replaced, before the program loads:
//
// - its windows paint offscreen. show() marks a window as shown instead of showing it, so no window
//   ever appears and none takes the focus. With OWN_DESKTOP=1 the windows are the program's own: it then
//   runs on a desktop that nobody sees (lib/own_desktop.py);
// - its dialogs are answered by the scenario, which names the dialog and the button to press or the
//   file to choose. A dialog that nobody expects is cancelled and fails the scenario;
// - what it would open or show in the Explorer is noted instead;
// - the Python backend is a stand-in that reports a port and stops when it is told to. It holds the port
//   itself, so that no page can reach the backend of a three-maze that somebody is using. With REAL_BACKEND=1 it is the
//   program's own, on a port that is free, and only with the simulated devices of ../sim (THREEMAZE_SIM=1);
// - the user-data folder is the run's own, and rig mode serves on a free port.
//
// The scenario then runs in the program's main process and works with real mouse and keyboard events
// (webContents.sendInputEvent). Its last step quits the program as a person does, or kills it.
//
// Environment: SCENARIO, OUT_DIR, USER_DATA and DEADLINE_S. Written to OUT_DIR: program.json (checks, dialogs, console
// messages, errors), main.log (the main process's console) and shot-*.png.
const childProcess = require('child_process')
const { EventEmitter } = require('events')
const fs = require('fs')
const { registerHooks, syncBuiltinESMExports } = require('module')
const net = require('net')
const path = require('path')
const { PassThrough, Writable } = require('stream')
const { pathToFileURL } = require('url')
const util = require('util')
const electron = require('electron')

const { app } = electron
const OUT_DIR = path.resolve(process.env.OUT_DIR)
const DEADLINE_MS = 1000 * Number(process.env.DEADLINE_S || '120')
const T0 = Date.now()
const record = { checks: [], facts: [], expected: [], dialogs: [], opened: [], console: [], shots: [], backend: [], error: null, quit: null }
const finish = () => fs.writeFileSync(path.join(OUT_DIR, 'program.json'), JSON.stringify(record, null, 2))
const fail = (message) => { record.error ??= message }

const log = fs.createWriteStream(path.join(OUT_DIR, 'main.log'))
for (const level of ['log', 'info', 'warn', 'error']) {
  console[level] = (...args) => log.write(`+${String(Date.now() - T0).padStart(6)}ms [${level}] ${util.format(...args)}\n`)
}
// Without a listener Electron shows an error dialog: a visible window
process.on('uncaughtException', (error) => { console.error(error); fail(`uncaught in the main process: ${error.stack}`) })

// ---------------------------------------------------------------- what is replaced
app.setPath('userData', process.env.USER_DATA)
app.setPath('crashDumps', path.join(process.env.USER_DATA, 'Crashpad'))
app.commandLine.appendSwitch('enable-unsafe-swiftshader') // WebGL on a runner without a GPU
if (process.env.E2E_SOFTWARE_GL === '1') app.disableHardwareAcceleration()
process.env.THREEMAZE_RIG_PORT = '0'

const shown = new WeakSet() // not a field: Electron's constructor asks isVisible() already
/** Named as Electron's own, because getAllWindows() goes by the name */
const BrowserWindow = process.env.OWN_DESKTOP === '1' ? electron.BrowserWindow : class BrowserWindow extends electron.BrowserWindow {
  constructor (options) {
    super({ ...options, show: false, webPreferences: { ...options.webPreferences, offscreen: { deviceScaleFactor: 1 }, backgroundThrottling: false } })
    this.webContents.setFrameRate(60)
  }

  show () {
    shown.add(this)
    this.emit('show')
  }

  isVisible () { return shown.has(this) }
}

const answers = []
/** What the scenario said it would answer; `none` is what a person who cancels leaves behind */
function answered (options, none, take) {
  const next = answers.shift()
  const right = next !== undefined && next.title === options.title
  record.dialogs.push({ title: options.title, message: options.message ?? null, answer: right ? next.answer : null })
  if (right) return take(next.answer)
  fail(`the program opened the dialog "${options.title}"${next ? `, not "${next.title}"` : ', which nobody expected'}`)
  return none
}
const dialog = {
  showMessageBox: async (window, options) => answered(options, { response: options.cancelId ?? 0 }, (button) => {
    if (!options.buttons.includes(button)) fail(`the dialog "${options.title}" has no button "${button}", only ${options.buttons.join(', ')}`)
    return { response: options.buttons.indexOf(button) }
  }),
  showSaveDialog: async (window, options) => answered(options, { canceled: true }, file => ({ canceled: !file, filePath: file })),
  showOpenDialog: async (window, options) => answered(options, { canceled: true, filePaths: [] }, file => ({ canceled: !file, filePaths: [file] })),
  showErrorBox: (title, content) => fail(`the program showed an error: ${title}: ${content}`)
}

const note = async (what) => { record.opened.push(what); return '' }
const shell = { ...electron.shell, openPath: note, openExternal: note, showItemInFolder: note }

/** Speaks as backend/src/main.py does with electron/main.js: its port first, then until its stdin ends */
function standInBackend () {
  const child = Object.assign(new EventEmitter(), { exitCode: null, stdout: new PassThrough(), stderr: new PassThrough(), kill: () => end('killed') })
  const end = (how) => {
    if (child.exitCode !== null) return
    child.exitCode = 0
    record.backend.push(how)
    child.emit('exit', 0)
  }
  let heard = ''
  child.stdin = new Writable({
    write (chunk, encoding, done) { heard += chunk; done() },
    final (done) { done(); setImmediate(end, `told: ${heard}`) }
  })
  // One of the ports that the program takes (electron/main.js), which this process then has for itself: whoever
  // connects is turned away. It takes both addresses of localhost, as a backend does: with '::' Windows would give it
  // a port that a backend has already, and the pages would find that one
  const turnAway = (host, port) => new Promise((resolve, reject) => {
    net.createServer(socket => socket.destroy()).on('error', reject).listen({ port, host }, resolve).unref()
  })
  const listen = (port) => Promise.all([turnAway('::1', port), turnAway('127.0.0.1', port)])
    .then(() => { child.stdout.write(`WebSocket server ready on port ${port}\n`) }, () => listen(port - 1))
  listen(8775)
  return child
}
const { spawn } = childProcess
// The backend looks for a port with a socket that Windows lets onto a port in use, and then fails: another three-maze may be open
const ON_A_FREE_PORT = `
import socket
from backend.src import main
if __import__('serial').Serial.__module__ != 'threemaze_sim.teensy':
    raise SystemExit('pySerial has the real ports of this computer: refusing to run')
def is_free(port):
    try:
        for family, address in ((socket.AF_INET, '127.0.0.1'), (socket.AF_INET6, '::1')):
            with socket.socket(family) as one:
                one.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
                one.bind((address, port))
        return True
    except OSError:
        return False
main.find_available_port = lambda *_: next(filter(is_free, range(8774, 8764, -1)), None)
main.main()`
function realBackend (command, args, options) {
  if (process.env.THREEMAZE_SIM !== '1') throw new Error('the real backend runs with the simulated devices only')
  return spawn(command, ['-c', ON_A_FREE_PORT], options)
}
childProcess.spawn = (command, args, options) => !args.includes('backend.src.main') ? spawn(command, args, options)
  : process.env.REAL_BACKEND === '1' ? realBackend(command, args, options) : standInBackend()
syncBuiltinESMExports()

// `import ... from 'electron'` in the program gives it these
const replaced = { ...electron, BrowserWindow, dialog, shell }
globalThis.__designerScenario = replaced
const REPLACED = 'three-maze-e2e:electron'
registerHooks({
  resolve: (specifier, context, next) => specifier === 'electron' ? { url: REPLACED, format: 'module', shortCircuit: true } : next(specifier, context),
  load: (url, context, next) => url !== REPLACED ? next(url, context) : {
    format: 'module',
    shortCircuit: true,
    source: Object.keys(replaced).map(name => `export const ${name} = globalThis.__designerScenario.${name}`).join('\n')
  }
})

// ---------------------------------------------------------------- the hands and eyes of the scenario
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

const PATIENCE_MS = 15000
let awaited = null // what the scenario is waiting for
/** Asks again and again until there is an answer; a page that has died never gives one */
async function until (what, test, patience = PATIENCE_MS) {
  awaited = what
  let over = false
  const ask = async () => {
    for (;;) {
      const value = await test()
      if (value || over) return value
      await sleep(40)
    }
  }
  const late = sleep(patience).then(() => {
    over = true
    throw new Error(`waited ${patience / 1000} s for ${what}`)
  })
  return Promise.race([ask(), late])
}

/** The page of a window: `text` picks among the elements of a selector the innermost that has the words */
function pageOf (window) {
  const wc = window.webContents
  const send = (event) => { if (!wc.isDestroyed()) wc.sendInputEvent(event) }
  const evaluate = (fn, ...args) => wc.executeJavaScript(`(${fn})(...${JSON.stringify(args)})`, true)
  const find = (selector, text = '') => until(`${selector} ${text}`, () => evaluate((selector, text) => {
    const box = [...document.querySelectorAll(selector)].filter(e => e.textContent.includes(text) && e.getBoundingClientRect().width > 0).at(text ? -1 : 0)
    if (!box) return null
    box.scrollIntoView({ block: 'nearest' })
    const { left, top, width, height } = box.getBoundingClientRect()
    return { x: left + width / 2, y: top + height / 2 }
  }, selector, text))
  const page = {
    window, evaluate, find,
    /** Chromium drops what is pressed before the page has painted something */
    painted: () => until('the first picture', () => evaluate(() => performance.getEntriesByName('first-contentful-paint').length > 0)),
    async click (selector, text) {
      const at = await find(selector, text)
      const zoom = wc.getZoomFactor()
      const x = Math.round(at.x * zoom), y = Math.round(at.y * zoom)
      send({ type: 'mouseMove', x, y })
      await sleep(30)
      for (const type of ['mouseDown', 'mouseUp']) {
        send({ type, x, y, button: 'left', clickCount: 1 })
        await sleep(30)
      }
    },
    /** 'Control+S', 'Enter', 'Escape' */
    async press (chord) {
      if (/^control\+[cvx]$/i.test(chord)) throw new Error(`${chord} would use the clipboard of whoever works at this computer`)
      const keys = chord.split('+'), keyCode = keys.pop(), modifiers = keys.map(key => key.toLowerCase())
      send({ type: 'keyDown', keyCode, modifiers })
      if (keyCode === 'Enter') send({ type: 'char', keyCode: '\r', modifiers })
      await sleep(30)
      send({ type: 'keyUp', keyCode, modifiers })
      await sleep(60)
    },
    async type (text) {
      for (const keyCode of text) {
        for (const type of ['keyDown', 'char', 'keyUp']) send({ type, keyCode })
        await sleep(10)
      }
    },
    /** Does something as in the window at the front: one that nobody sees has no focus, and its fields do not hear that they are left */
    async atTheFront (work) {
      wc.debugger.attach('1.3')
      await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
      try {
        await work()
      } finally {
        if (!wc.isDestroyed()) wc.debugger.detach()
      }
    },
    text: (selector) => evaluate(selector => document.querySelector(selector)?.textContent.trim() ?? null, selector),
    count: (selector) => evaluate(selector => document.querySelectorAll(selector).length, selector)
  }
  return page
}

/** Every request of every window, for what each of them loads */
const requests = []
const api = {
  app, sleep, until, pageOf, requests,
  dir: OUT_DIR,
  /** How the stand-in backend ended */
  backend: record.backend,
  windows: () => BrowserWindow.getAllWindows(),
  /** The next dialog: its title, and the button to press or the file to choose in it */
  answer: (title, answer) => answers.push({ title, answer }),
  dialogs: record.dialogs,
  /** What the program wanted to open or show in the Explorer */
  opened: record.opened,
  /** An error that a page writes to its console has these words, and is no fault */
  expect: (words) => record.expected.push(words),
  /** Something that was measured, for whoever reads the result */
  fact: (text) => { record.facts.push(text); console.log(text) },
  /** Ends the program from one moment to the next, as the Task Manager does */
  kill () {
    record.quit = { isKilled: true, at_ms: Date.now() - T0, awaited: 'the program to quit' }
    finish()
    process.kill(process.pid, 'SIGKILL')
  },
  check (name, ok, detail = '') {
    record.checks.push({ name, ok: !!ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) })
    console.log(`${ok ? 'PASS' : 'FAIL'} ${name}`, detail)
  },
  async shot (window, name) {
    const file = `shot-${name}.png`
    fs.writeFileSync(path.join(OUT_DIR, file), (await window.webContents.capturePage()).toPNG())
    record.shots.push(file)
  }
}

app.on('web-contents-created', (event, contents) => {
  contents.on('console-message', ({ level, message, sourceId, lineNumber }) => {
    if (level === 'error' || level === 'warning') record.console.push({ level, message: message.slice(0, 1000), source: `${sourceId}:${lineNumber}` })
  })
})
app.on('quit', (event, code) => {
  record.quit = { code, at_ms: Date.now() - T0, awaited }
  finish()
})

app.whenReady().then(async () => {
  const { webRequest } = electron.session.defaultSession
  webRequest.onCompleted(({ webContentsId, url, statusCode }) => requests.push({ window: webContentsId, url, status: statusCode }))
  const deadline = setTimeout(() => {
    fail(`the scenario did not end within ${DEADLINE_MS / 1000} s`)
    finish()
    app.exit(3)
  }, DEADLINE_MS)
  try {
    const { default: scenario } = await import(pathToFileURL(process.env.SCENARIO))
    await scenario(api)
  } catch (error) {
    console.error(error)
    fail(String(error.stack))
    for (const window of api.windows()) await api.shot(window, `error-${window.webContents.id}`).catch(() => {})
    clearTimeout(deadline)
    finish()
    app.exit(1)
  }
})

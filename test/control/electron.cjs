'use strict'
// Electron's side of pictures.mjs and hands.mjs: one window that nobody sees, with the page of the states. What to do stands in
// CONTROL_TASK (electron.mjs).
const { app, BrowserWindow } = require('electron')
const task = JSON.parse(process.env.CONTROL_TASK)

// Without a listener, an error would open Electron's error dialog: a visible window
process.on('uncaughtException', (error) => {
  console.log(`broke: ${error?.stack ?? error}`)
  process.exit(2)
})
app.setPath('userData', task.userData)
app.commandLine.appendSwitch('enable-unsafe-swiftshader')
// Letters in greys, as on every screen: with coloured edges each picture would differ from one of another PC
app.commandLine.appendSwitch('disable-lcd-text')
app.on('window-all-closed', () => {}) // what runs here ends the program itself

const wait = (ms) => new Promise(resolve => setTimeout(resolve, ms))
/** Errors of the page, in order */
const errors = []

/** Gives a page a clipboard of its own: that of the computer belongs to whoever works at it. What was copied is in window.copied */
const ownClipboard = () => {
  window.copied = ''
  const value = { writeText: async (words) => { window.copied = String(words) }, readText: async () => window.copied }
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value })
}

async function createPage (width, height, scale = 1) {
  const window = new BrowserWindow({
    show: false, width, height, useContentSize: true, frame: false,
    webPreferences: { offscreen: { deviceScaleFactor: scale }, backgroundThrottling: false, contextIsolation: true, sandbox: true }
  })
  const { webContents } = window
  webContents.setFrameRate(30)
  webContents.on('console-message', ({ level, message, lineNumber, sourceId }) => {
    if (message.includes('ERR_CONNECTION_REFUSED') || (message.includes('status of 404') && sourceId.includes('/mazes/'))) return // states without a backend, or without an image of a maze
    if (level === 'error' || (level === 'warning' && !message.includes('Electron Security Warning'))) errors.push(`${message.slice(0, 600)} (${sourceId.split('/').at(-1).split('?')[0]}:${lineNumber})`)
  })
  webContents.on('dom-ready', () => { webContents.executeJavaScript(`(${ownClipboard})()`).catch(() => {}) })
  webContents.debugger.attach('1.3')
  let pages = 0
  return {
    window,
    run: (code) => webContents.executeJavaScript(code),
    /** Opens a state, always anew. `address`: what stands behind # */
    async open (address) {
      await window.loadURL(`${task.url}?${++pages}#${address}`)
      // A hidden window is never the one in front: without this no focus shows, and a field that is left does not say so
      await webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true })
      const isReady = await webContents.executeJavaScript(`(async () => {
        const from = performance.now()
        while (document.documentElement.dataset.ready !== 'yes' && performance.now() - from < 20000) await new Promise(resolve => setTimeout(resolve, 10))
        return document.documentElement.dataset.ready === 'yes'
      })()`)
      if (!isReady) errors.push(`${address} was not ready within 20 s`)
    }
  }
}

app.whenReady().then(async () => {
  const { [task.what]: work } = { pictures: () => require('./electronPictures.cjs'), hands: () => require('./electronHands.cjs') }
  const isGood = await work()({ task, createPage, wait, errors })
  app.exit(isGood ? 0 : 1)
}).catch((error) => {
  console.log(`broke: ${error?.stack ?? error}`)
  app.exit(2)
})

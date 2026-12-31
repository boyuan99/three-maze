'use strict'
// The screen of the stimulus after a session of v1: black, until the next stimulus is shown or the operator gives the
// screen free. Else the animal would look at the bright desktop of Windows as soon as the window of its session is gone.
//
// It is a window that shows nothing, above all else on its screen. The task bar would lie over it otherwise: Windows puts
// that below a full-screen window only once somebody has activated it, and this one never takes the keyboard. So it must
// never lie where the operator works, nor over a stimulus:
//
// - it covers only a screen into which no window of the program reaches, and goes as soon as one comes there, or when
//   its screen goes. With one screen there is none;
// - it goes as soon as a stimulus is shown, or any other scene, on whichever screen.
//
// It is no session, and no window of a scene: whoever asks whether one is open does not hear of it (sceneWindows.cjs).
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { liesOver } = require('./screens.cjs')

/** Without a word in it, and without the pointer, which may have been left on this screen */
const PAGE = 'data:text/html,<title>three-maze: black</title><style>html{background:%23000;cursor:none}</style>'
/** Its page is painted in some ms. Nobody waits longer for it, ms */
const PAINTED_MS = 1000
/** Until what was shown has reached the screen: two or three of its pictures, ms */
const SEEN_MS = 50

/**
 *   windows()          those in which a person works: the control window, that of the scene designer, that of Look and that of the results
 *   controlWindow()    whose page is told, or null
 */
function createBlackScreen ({ BrowserWindow, ipcMain, screen, windows, controlWindow, isControlPage }) {
  /** { window, id, isSeen }: the id is that of its screen, and isSeen resolves when it is black there */
  let own = null
  function tell () {
    const window = controlWindow()
    if (window && !window.isDestroyed()) window.webContents.send('black-screen', own?.id ?? null) // it may have just closed
  }

  /** Gives the screen free */
  function lift () {
    if (!own) return
    const { window } = own
    own = null
    for (const [change, hear] of heard) screen.removeListener(change, hear)
    if (!window.isDestroyed()) window.destroy()
    tell()
  }
  /** Also if only a part of a window reaches into it: that would be hidden */
  const isTaken = (bounds) => windows().some(window => window.isVisible() && !window.isMinimized() && liesOver(window.getBounds(), bounds))
  const lookAgain = () => { if (own && isTaken(own.window.getBounds())) lift() }
  const heard = [
    ['display-removed', (event, { id }) => { if (own?.id === id) lift() }],
    ['display-metrics-changed', (event, { id, bounds }) => {
      if (own?.id === id) own.window.setBounds(bounds)
      lookAgain()
    }]
  ]
  /** Its page is painted before it is shown, or it would be white for a moment */
  async function appear (window) {
    window.setAlwaysOnTop(true, 'screen-saver') // above the task bar, which itself is above other windows
    await new Promise(resolve => {
      window.once('ready-to-show', resolve)
      setTimeout(resolve, PAINTED_MS)
      window.loadURL(PAGE).catch(() => {}) // without its page it is black all the same
    })
    if (own?.window !== window) return
    window.showInactive()
    tell()
    await new Promise(resolve => setTimeout(resolve, SEEN_MS))
  }

  ipcMain.handle('get-black-screen', (event) => isControlPage(event) ? own?.id ?? null : null)
  ipcMain.handle('free-screen', (event) => {
    if (!isControlPage(event)) return false
    lift()
    return true
  })

  return {
    lift,
    /** Makes a screen black, unless it has gone or a window of the program is on it. Resolves when that is seen */
    async cover ({ id, bounds }) {
      if (own?.id === id) return own.isSeen
      lift()
      if (isTaken(bounds) || !screen.getAllDisplays().some(display => display.id === id)) return
      const window = new BrowserWindow({
        ...bounds, show: false, frame: false, thickFrame: false, focusable: false, skipTaskbar: true, resizable: false, movable: false, minimizable: false,
        backgroundColor: '#000000', webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
      })
      // Windows makes a new one no higher than the place above the task bar, and that would be seen below it
      window.setBounds(bounds)
      window.on('closed', () => { if (own?.window === window) lift() })
      for (const [change, hear] of heard) screen.on(change, hear)
      own = { window, id, isSeen: appear(window) }
      return own.isSeen
    },
    /** Follows a window in which a person works */
    watch (window) {
      for (const change of ['show', 'move', 'restore', 'focus']) window.on(change, lookAgain)
    }
  }
}

module.exports = { createBlackScreen }

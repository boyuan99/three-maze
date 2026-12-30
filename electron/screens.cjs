'use strict'
// The screens of this PC: what the pages are told of them, and the one on which a stimulus opens.
//
// No side effects on require: electron/main.js hands in Electron's parts.

/**
 * How many pixels a length has. Electron gives it in units of the scaling, rounded up: 2195 for 3840 at 175 %.
 * No screen has an odd number of pixels. The hundredth is for the scaling, which is not exact: 1.7999999 for 180 %
 */
const pixels = (length, scaleFactor) => 2 * Math.floor((length * scaleFactor + 0.01) / 2)

/** Beyond its screen, where nothing is drawn, a maximised window goes on for some pixels: no more than this */
const EDGE = 16
/** Whether a window at one place lies over what is at another: { x, y, width, height } each */
function liesOver (a, b) {
  const common = (at, length) => Math.min(a[at] + a[length], b[at] + b[length]) - Math.max(a[at], b[at])
  return common('x', 'width') > EDGE && common('y', 'height') > EDGE
}

/**
 * `store` keeps the choice of a person (electron/stores.cjs), `controlWindow()` gives the control window or null,
 * and `isControlPage(event)` tells whether its page asks
 */
function createScreens ({ screen, BrowserWindow, ipcMain, store, controlWindow, isControlPage }) {
  let preferred = null

  const screenOf = (window) => screen.getDisplayMatching(window.getBounds())

  /** The screens as a page is told of them. `own`: the one that its window is on */
  const describe = (display, own) => ({
    id: display.id,
    name: display.label ?? '',
    isPrimary: display.id === screen.getPrimaryDisplay().id,
    isOwn: display.id === own?.id,
    bounds: display.bounds,
    displayFrequency: display.displayFrequency,
    scaleFactor: display.scaleFactor,
    pixels: {
      width: pixels(display.size.width, display.scaleFactor),
      height: pixels(display.size.height, display.scaleFactor)
    }
  })
  const allFor = (window) => {
    const own = window && screenOf(window)
    return screen.getAllDisplays().map(display => describe(display, own))
  }

  /** The screen of the control window; without one, the main one */
  const ownScreen = () => controlWindow() ? screenOf(controlWindow()) : screen.getPrimaryDisplay()

  /** Where a stimulus opens: on the chosen screen if it is there, else on one that the control window is not on, else on the only one */
  function forStimulus () {
    const displays = screen.getAllDisplays()
    const own = ownScreen()
    return displays.find(({ id }) => id === preferred) ?? displays.find(({ id }) => id !== own.id) ?? own
  }

  const tell = () => {
    const window = controlWindow()
    if (window) window.webContents.send('displays-changed', allFor(window))
  }

  ipcMain.handle('get-displays', (event) => allFor(BrowserWindow.fromWebContents(event.sender)))
  ipcMain.handle('stimulus-display', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    return describe(forStimulus(), window && screenOf(window))
  })
  ipcMain.handle('get-preferred-display', () => preferred)
  ipcMain.on('set-preferred-display', (event, id) => {
    if (!isControlPage(event) || !Number.isFinite(Number(id ?? NaN))) return
    preferred = Number(id)
    store.change(() => ({ displayId: preferred })).catch(error => console.error('The chosen screen is not kept:', error))
  })

  // The display that a window is on, so that its page can check its frame clock against it
  ipcMain.handle('get-window-display-info', (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (!window) return null
    const display = screenOf(window)
    const primary = screen.getPrimaryDisplay()
    return {
      id: display.id,
      label: display.label,
      displayFrequency: display.displayFrequency,
      scaleFactor: display.scaleFactor,
      bounds: display.bounds,
      isPrimary: display.id === primary.id,
      primaryDisplayFrequency: primary.displayFrequency,
      displayCount: screen.getAllDisplays().length
    }
  })

  return {
    screenOf,
    forStimulus,
    /** Reads the choice, and tells the control window from now on when a screen comes, goes or changes */
    async start () {
      const id = await store.read().then(({ displayId }) => displayId, error => console.error('The chosen screen cannot be read:', error))
      if (Number.isFinite(id)) preferred = id
      for (const change of ['display-added', 'display-removed', 'display-metrics-changed']) screen.on(change, tell)
    },
    /** Tells the control window when it has been moved to another screen */
    watch (window) {
      let { id } = screenOf(window)
      window.on('move', () => {
        const now = screenOf(window).id
        if (now === id) return
        id = now
        tell()
      })
    }
  }
}

module.exports = { createScreens, liesOver }

'use strict'
// A window of its own beside the control window, which one closes again without thinking of the program: that of Look
// (lookWindow.cjs) and that of the results of a session (resultsWindow.cjs). It is an ordinary one, and the control window
// goes on being used meanwhile. There is one of each kind.
//
// It is no window of a scene (sceneWindows.cjs), and it never keeps the program alive: whoever makes it closes it with the
// control window. It never comes by itself on the screen of the animal.
//
// No side effects on require: whoever makes one hands in Electron's parts.
const { lastPlace, placeOf, putAt } = require('./windowPlace.cjs')

/** Between it and the edges of the screen at first, CSS pixels */
const EDGE = 16
/** It waits for the first picture of its page, but no longer than this, ms: a page that fails is seen, too */
const SHOW_AFTER_MS = 1500

/**
 *   screens           electron/screens.cjs
 *   store             keeps its place (electron/stores.cjs)
 *   pageUrl(route)    the address of a page of the renderer
 *   controlWindow()   the control window, or null
 *   onCreated(window)
 *
 * and of the one that is made:
 *
 *   route, name       its page, and what it is called in the log
 *   usual, least      how large it opens for the first time, { width, height, share }, but no more than this share of the
 *                     screen; and how small it can be made, CSS pixels
 *   ground()          its colour as long as its page has no picture; css() the same for the page
 *   isWanted()        whether it still is, once it is known where it was
 *   onClosed()        it has gone, whoever has closed it
 */
function createSideWindow (
  { BrowserWindow, screen, screens, store, preload, pageUrl, controlWindow, onCreated },
  { route, name, usual, least, ground, css, isWanted, onClosed }
) {
  let window = null
  /** Resolves when the window that is being made is there */
  let opening = null

  // ---- the place ----

  const isOfAnimal = ({ id }) => screen.getAllDisplays().length > 1 && id === screens.forStimulus().id

  /** At the bottom of a screen, on the side where the control window leaves more room: its title, and what one presses there, stay in view */
  function usualOn ({ workArea: { x, y, width: wide, height: high } }) {
    const width = Math.min(usual.width, Math.round(usual.share * wide)), height = Math.min(usual.height, Math.round(usual.share * high))
    const window = controlWindow(), control = window && !window.isDestroyed() ? window.getBounds() : { x, width: 0 } // which may just have closed
    const left = control.x - x, right = x + wide - control.x - control.width
    return { x: right >= left ? x + wide - width - EDGE : x + EDGE, y: y + high - height - EDGE, width, height }
  }
  /** Where it was last, but never by itself on the screen of the animal; else on that of the control window, or beside the animal's */
  function placeFrom (kept) {
    const last = lastPlace(screen, kept)
    if (last && !isOfAnimal(screen.getDisplayMatching(last))) return last
    const own = screens.screenOf(controlWindow())
    return usualOn(isOfAnimal(own) ? screen.getAllDisplays().find(display => !isOfAnimal(display)) : own)
  }
  function keepPlace (own) {
    const place = placeOf(screen, own, usualOn)
    store.change(() => ({ place })).catch(error => console.error(`The place of the window of ${name} is not kept:`, error))
  }

  // ---- opening and closing ----

  /** Without the keyboard it lies in front all the same, and whoever types goes on typing */
  function toFront (own, takesKeys) {
    if (takesKeys) return own.isVisible() ? own.focus() : own.show()
    if (!own.isVisible()) own.showInactive()
    own.moveTop()
  }

  async function create (takesKeys) {
    const { place: kept } = await store.read().catch(error => {
      console.error(`The place of the window of ${name} cannot be read:`, error)
      return {}
    })
    if (!isWanted() || !controlWindow()) return // meanwhile it was to close, or cannot be there any more
    const place = placeFrom(kept), isWhereItWas = place.x === kept?.x && place.y === kept.y
    const own = window = new BrowserWindow({
      ...place,
      minWidth: least.width,
      minHeight: least.height,
      show: false,
      title: name,
      backgroundColor: ground(),
      // A zoom of its own: Chromium keeps one for all windows that show pages of the same address
      webPreferences: { nodeIntegration: false, contextIsolation: true, preload, zoomMode: 'isolated' }
    })
    own.setMenuBarVisibility(false)
    putAt(own, place)
    onCreated(own)
    const page = own.webContents

    page.on('did-navigate', () => { page.insertCSS(css()).catch(() => {}) })
    const show = () => {
      clearTimeout(late)
      if (own.isDestroyed() || own.isVisible()) return
      if (isWhereItWas && kept.isMaximized) own.maximize()
      toFront(own, takesKeys)
    }
    const late = setTimeout(show, SHOW_AFTER_MS)
    own.once('ready-to-show', show)

    for (const change of ['moved', 'resized', 'maximize', 'unmaximize', 'close']) own.on(change, () => keepPlace(own))
    let hadKeyboard = false
    own.on('close', () => { hadKeyboard = own.isFocused() })
    own.on('closed', () => {
      clearTimeout(late)
      if (window !== own) return
      window = null
      onClosed()
      // Whoever leaves it goes on in the control window. Windows may give the keyboard to another program, or to nobody
      const control = controlWindow()
      if (hadKeyboard && control && !control.isMinimized()) control.focus()
    })

    // Nothing leads out of the program, no link and no window of its own
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    const withoutHash = (address) => address.split('#')[0]
    page.on('will-navigate', (event) => { if (withoutHash(event.url) !== withoutHash(page.getURL())) event.preventDefault() })
    // A page that has died shows nothing any more, and the next press opens the window again
    page.on('render-process-gone', () => own.destroy())

    own.loadURL(pageUrl(route)).catch(error => console.error(`The window of ${name} is not loaded:`, error))
  }

  return {
    window: () => window,
    isPage: (event) => window !== null && event.sender === window.webContents,
    send (channel, what) { window?.webContents.send(channel, what) },
    /** Brings it to the front, or opens it. Without `takesKeys` the keyboard stays where it is. Resolves to whether it is there */
    async open (takesKeys = true) {
      if (window) {
        if (window.isMinimized()) window.restore()
        if (window.isVisible()) toFront(window, takesKeys) // else it comes by itself in a moment
      } else await (opening ??= create(takesKeys).finally(() => { opening = null }))
      return window !== null
    },
    /** At once, whatever its page does */
    close () {
      const own = window
      window = null
      if (!own) return
      if (own.isVisible()) keepPlace(own) // else it has not come to its place yet
      own.destroy()
    }
  }
}

module.exports = { createSideWindow }

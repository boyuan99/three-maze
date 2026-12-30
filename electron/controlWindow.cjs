'use strict'
// The control window: where it opens, its theme, its title bar, and what becomes of its X, its keys and a page that
// hangs or dies while a session runs. A session must never go on without the window from which one can end it.
//
// The title bar is the page's own, as in the scene designer's window (electron/designer.cjs): the system draws its
// three buttons over the right end of it.
//
// No side effects on require: electron/main.js hands in Electron's parts.

/** The page's bar without the line below it, CSS pixels (--bar in src/ui/tokens.css) */
const BAR_HEIGHT = 43
/** The ground of the page and the signs of the system's buttons (--page and --ink in src/ui/tokens.css) */
const COLOURS = { light: { page: '#FBFBFA', sign: '#2F3437' }, dark: { page: '#131211', sign: '#EDEBE6' } }
/** How large it opens for the first time, and how small it can be made, in CSS pixels */
const USUAL = { width: 1440, height: 900 }
const LEAST = { width: 960, height: 600 }
/** The window waits for the first picture of its page, but no longer than this, ms: a page that fails is seen, too */
const SHOW_AFTER_MS = 3000
/** How long the page may take to hear of the X, ms */
const ANSWER_MS = 2000
/** A page that dies again so soon after it was loaded again, ms, has to wait that long: a session has the processor meanwhile */
const AGAIN_MS = 5000

const THEMES = ['system', 'light', 'dark']

/**
 *   store             keeps its place and theme (electron/stores.cjs)
 *   rendererUrl()     the address at which the pages of the program lie
 *   running()         'session' or 'rehearsal' while the window of one is open, else null
 *   closeStimulus()   closes that window, which ends what runs in it
 *   quit()            quits the program, unless work in the scene designer is to be kept
 *   isDesigner(event) whether a call comes from the page of the scene designer, which may choose the theme too
 *   onCreated(window)
 */
function createControlWindow ({
  app, BrowserWindow, dialog, ipcMain, nativeTheme, screen, store, preload, rendererUrl, isDevelopment, running, closeStimulus, quit, isDesigner, onCreated
}) {
  let window = null
  /** The program quits, and all its windows have to close */
  let isQuitting = false

  /** Whether an address is that of a page of the program: these differ only in what stands behind the # */
  const isOwn = (address) => address.split('#')[0] === rendererUrl()
  const isPage = ({ sender, senderFrame }) => Boolean(window && sender === window.webContents && senderFrame && isOwn(senderFrame.url))

  // ---- the theme ----

  const colours = () => COLOURS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light']
  // The page shows through under the system's buttons
  const overlay = () => ({ color: '#00000000', symbolColor: colours().sign })
  nativeTheme.on('updated', () => {
    if (!window) return
    window.setBackgroundColor(colours().page)
    if (process.platform !== 'darwin') window.setTitleBarOverlay(overlay())
  })
  const keep = (what) => store.change(kept => ({ ...kept, ...what }))
    .catch(error => console.error('The place or the theme of the control window is not kept:', error))

  // ---- the place ----

  /** The usual size, in the middle of a screen */
  function inTheMiddleOf ({ workArea: { x, y, width: wide, height: high } }) {
    const width = Math.min(USUAL.width, wide), height = Math.min(USUAL.height, high)
    return { x: x + Math.round((wide - width) / 2), y: y + Math.round((high - height) / 2), width, height }
  }

  /** Where it was last, if that is still on a screen, else in the middle of the main one */
  function placeFrom (kept) {
    if (['x', 'y', 'width', 'height'].every(side => Number.isFinite(kept?.[side]))) {
      const middle = { x: Math.round(kept.x + kept.width / 2), y: Math.round(kept.y + BAR_HEIGHT / 2) } // of its bar
      const { x, y, width, height } = screen.getDisplayNearestPoint(middle).workArea
      if (middle.x >= x && middle.x < x + width && middle.y >= y && middle.y < y + height) {
        return { x: kept.x, y: kept.y, width: Math.min(kept.width, width), height: Math.min(kept.height, height) }
      }
    }
    return inTheMiddleOf(screen.getPrimaryDisplay())
  }

  /**
   * Where the screen is scaled, Windows makes a window some pixels larger than it was asked for, and with every
   * start it would grow: what is too much is taken off again
   */
  function putAt (place) {
    const ask = { ...place }
    for (let i = 0; i < 3; i++) {
      window.setBounds(ask)
      const { width, height } = window.getBounds()
      if (width === place.width && height === place.height) return
      ask.width += place.width - width
      ask.height += place.height - height
    }
  }

  function keepPlace () {
    // One that fills half of the screen, as Windows arranges it, is where it is; its normal place is an earlier one
    const isElsewhere = window.isMaximized() || window.isMinimized() || window.isFullScreen()
    const place = isElsewhere ? window.getNormalBounds() : window.getBounds()
    const isMaximized = window.isMaximized()
    // One that came to another screen as it was, maximised, has its normal place still on the first
    const on = screen.getDisplayMatching(window.getBounds())
    const hasMoved = isMaximized && screen.getDisplayMatching(place).id !== on.id
    keep({ place: { ...(hasMoved ? inTheMiddleOf(on) : place), isMaximized } })
  }

  // ---- closing ----

  /** Runs from the X on, until the page has heard of it */
  let silence = null
  const heard = () => {
    clearTimeout(silence)
    silence = null
  }
  ipcMain.on('close-asked-heard', (event) => { if (isPage(event)) heard() })

  let isAsking = false
  /** The page does not say that it has heard of the X: it hangs, or it has just died */
  async function askInItsPlace () {
    silence = null
    if (!window) return
    const what = running()
    if (!what) return window.close()
    isAsking = true
    // Not showMessageBoxSync: the main process has to go on draining the backend's output
    const { response } = await dialog.showMessageBox(window, {
      type: 'warning',
      title: 'three-maze',
      message: 'This window does not answer.',
      detail: `The ${what} goes on, also if you load the window again. Quitting ends it` +
        (what === 'session' ? ': the valve is closed and the data file is completed first.' : '.'),
      buttons: ['Keep running', 'Load the window again', 'Quit'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    }).finally(() => { isAsking = false })
    if (response === 1) window?.webContents.forcefullyCrashRenderer() // what loads a dead page loads this one
    if (response === 2) quit()
  }

  function onClose (event) {
    if (isQuitting || !running()) return keepPlace()
    event.preventDefault()
    if (isAsking) return
    // The task bar can close a window that nobody sees: the question has to be seen
    if (window.isMinimized()) window.restore()
    window.focus()
    silence ??= setTimeout(askInItsPlace, ANSWER_MS)
    window.webContents.send('close-asked')
  }
  // One that did not close would keep the program from quitting
  app.on('before-quit', () => { isQuitting = true })

  // ---- what its page asks ----

  const handle = (channel, work) => ipcMain.handle(channel, (event, ...args) => isPage(event) && work(...args))
  // The session goes first: without this window nobody could end it, and while it runs this window does not close. So
  // does one that somebody has started while the first was ending
  handle('close-window', async () => {
    do await closeStimulus()
    while (running())
    window?.close()
    return true
  })
  handle('ask-attention', (on) => {
    // One that is minimised can have the focus still, if no other window has taken it
    window.flashFrame(on === true && !(window.isFocused() && window.isVisible()))
    return true
  })
  // One for the whole program: both windows have a switch for it
  ipcMain.handle('set-theme', (event, theme) => {
    if (!(isPage(event) || isDesigner(event)) || !THEMES.includes(theme)) return false
    nativeTheme.themeSource = theme
    keep({ theme })
    return true
  })
  ipcMain.handle('get-theme', () => nativeTheme.themeSource)

  async function open () {
    const { place: kept, theme } = await store.read().catch(error => {
      console.error('The place and the theme of the control window cannot be read:', error)
      return {}
    })
    if (THEMES.includes(theme)) nativeTheme.themeSource = theme
    isQuitting = false
    const place = placeFrom(kept)
    window = new BrowserWindow({
      ...place,
      minWidth: LEAST.width,
      minHeight: LEAST.height,
      show: false,
      title: 'three-maze',
      titleBarStyle: 'hidden',
      ...(process.platform === 'darwin' ? {} : { titleBarOverlay: { ...overlay(), height: BAR_HEIGHT } }),
      backgroundColor: colours().page,
      webPreferences: { nodeIntegration: false, contextIsolation: true, preload }
    })
    window.setMenuBarVisibility(false)
    putAt(place)
    onCreated(window)
    const page = window.webContents

    // The ground of the page is that of the theme from its first picture on. It stays so, whatever its own styles say
    // of html and body: a page with another ground gives it to an element of its own
    page.on('did-navigate', () => {
      page.insertCSS(`html, body { background: ${COLOURS.light.page} !important }
        @media (prefers-color-scheme: dark) { html, body { background: ${COLOURS.dark.page} !important } }`).catch(() => {})
    })
    const show = () => {
      clearTimeout(late)
      if (!window || window.isVisible()) return
      if (kept?.isMaximized) window.maximize()
      window.show()
    }
    const late = setTimeout(show, SHOW_AFTER_MS)
    window.once('ready-to-show', show)

    for (const change of ['moved', 'resized', 'maximize', 'unmaximize']) window.on(change, keepPlace)
    window.on('focus', () => window.flashFrame(false))
    window.on('close', onClose)
    window.on('closed', () => {
      clearTimeout(late)
      heard()
      window = null
    })

    // The keys of the menu that Electron gives every window, Ctrl + W and Ctrl + R among them, do nothing while a
    // session runs. But Alt + F4 is the X, which would do nothing either, and in development the tools for developers stay
    page.on('before-input-event', (event, { control, shift, alt, code }) => {
      const isMeant = (alt && code === 'F4') || (isDevelopment && control && shift && code === 'KeyI')
      page.setIgnoreMenuShortcuts(running() !== null && !isMeant)
    })

    // Nothing leads out of the program, no link and no window of its own: on another page nobody could end the session
    page.setWindowOpenHandler(() => ({ action: 'deny' }))
    page.on('will-navigate', (event) => { if (!isOwn(event.url)) event.preventDefault() })

    let loadedAgainAt = -Infinity
    page.on('render-process-gone', (event, { reason }) => {
      if (!window || isQuitting) return
      console.error(`The page of the control window has died (${reason}); it is loaded again`)
      const address = isOwn(page.getURL()) ? page.getURL() : rendererUrl()
      setTimeout(() => {
        loadedAgainAt = Date.now()
        window?.loadURL(address).catch(error => console.error('The control window is not loaded:', error))
      }, Date.now() - loadedAgainAt < AGAIN_MS ? AGAIN_MS : 0)
    })

    await window.loadURL(rendererUrl()).catch(error => console.error('Failed to load the control window:', error))
  }

  let opening = null
  /** Brings it to the front, or opens it again after somebody has closed it and left the scene designer open */
  async function toFront () {
    if (!window) return opening ??= open().finally(() => { opening = null })
    if (window.isMinimized()) window.restore()
    window.focus()
  }

  return { open, toFront, isPage, window: () => window }
}

module.exports = { createControlWindow }

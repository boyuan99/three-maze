'use strict'
// The window of the results of a session or a rehearsal (sideWindow.cjs, src/control/results/ResultsWindow.vue). It comes by itself
// when one has ended, and with a press on a line of the list of sessions. Another session is shown in the same window.
//
// What it shows it is given by the page of the control window, which has it: the program has one link to the backend and one to the
// rig runtime. What a person writes of the session there goes through that page as well, which alone changes the records.
//
// It is never there beside a stimulus. To paint a thousand paths, when it opens or somebody goes through them, costs the process
// that paints the stimulus frames, and on a PC with one screen it would lie over the stimulus. So it goes when a session or a
// rehearsal begins, and the results of one that has ended wait until its stimulus has gone. The list of sessions opens it again.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { COLOURS } = require('./controlWindow.cjs')
const { createSideWindow } = require('./sideWindow.cjs')

const USUAL = { width: 1240, height: 860, share: 0.82 }
const LEAST = { width: 720, height: 480 }
/** The page of the control window has so long to answer that a note is kept, ms */
const ANSWER_MS = 5000

/**
 *   isControlPage(event)   whether the page of the control window asks
 *   running()              'session' or 'rehearsal' while one is on, else null
 *
 * and what sideWindow.cjs has
 */
function createResultsWindow ({ ipcMain, nativeTheme, isControlPage, running, ...parts }) {
  const { controlWindow } = parts
  /** { given, told } of the session that is shown: a text, which nobody reads here, and what can change of it (src/console/results.ts) */
  let what = null
  /** It is to come once the stimulus has gone */
  let isWaiting = false
  const colour = () => COLOURS[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'].page
  const side = createSideWindow(parts, {
    route: 'results', name: 'Results', usual: USUAL, least: LEAST, ground: colour, css: () => `html, body { background: ${COLOURS.light.page} !important }
      @media (prefers-color-scheme: dark) { html, body { background: ${COLOURS.dark.page} !important } }`,
    isWanted: () => what !== null && !running(),
    onClosed () {
      what = null
      controlWindow()?.webContents.send('results-closed')
    }
  })
  nativeTheme.on('updated', () => side.window()?.setBackgroundColor(colour()))

  /** `isAsked`: a person has pressed something for it, and gets the keyboard there. One that comes by itself takes it from nobody: somebody may be typing
   *  already which animal is next. Resolves to whether it is there, or comes in a moment */
  async function open (given, told, isAsked) {
    what = { given, told }
    isWaiting = running() !== null
    if (isWaiting) return true
    side.send('results-changed', what)
    return await side.open(isAsked)
  }
  function close () {
    what = null
    isWaiting = false
    side.close()
  }

  ipcMain.handle('open-results', (event, given, told, isAsked) => isControlPage(event) && typeof given === 'string' && open(given, told, isAsked === true))
  ipcMain.on('tell-results', (event, told, given) => {
    if (!isControlPage(event) || !what) return
    what = { given: given ?? what.given, told }
    side.send('results-changed', given ? what : { told })
  })
  ipcMain.handle('get-results', (event) => side.isPage(event) ? what : null)
  // By its own page as by its X; by that of the control window at once
  ipcMain.on('close-results', (event) => {
    if (side.isPage(event)) side.window().close()
    else if (isControlPage(event)) close()
  })

  // ---- what is written there ----

  let count = 0
  /** Who waits for an answer, by the numbers of the questions */
  const asked = new Map()
  ipcMain.handle('say-in-results', (event, sessionId, note) => {
    if (!side.isPage(event) || !controlWindow()) return false
    const id = ++count
    controlWindow().webContents.send('results-say', { id, sessionId, note })
    let late
    return new Promise((resolve) => {
      asked.set(id, resolve)
      late = setTimeout(resolve, ANSWER_MS, false)
    }).finally(() => {
      clearTimeout(late)
      asked.delete(id)
    })
  })
  ipcMain.on('results-said', (event, id, why) => { if (isControlPage(event)) asked.get(id)?.(why) })

  return {
    window: side.window,
    isPage: side.isPage,
    close,
    /** Nothing runs any more: now it may come */
    comeNow () {
      if (!isWaiting || running()) return
      isWaiting = false
      void side.open(false)
    }
  }
}

module.exports = { createResultsWindow }

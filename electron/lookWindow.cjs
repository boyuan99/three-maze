'use strict'
// The window of Look (sideWindow.cjs): somebody looks round a maze or a world there (src/control/look/LookWindow.vue). A press on
// Look at something else shows that in the same window, and only the page of the control window can ask for it. It is never there
// beside a stimulus: it goes when a session or a rehearsal begins, and does not open before that is over.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { createSideWindow } = require('./sideWindow.cjs')

const USUAL = { width: 1120, height: 760, share: 0.75 }
const LEAST = { width: 640, height: 440 }
/** Behind the picture, which is most of the page, as long as there is none */
const GROUND = '#000000'
const NOT_NOW = 'A session or a rehearsal is still on. Press Look again when it is over.'

/**
 *   isControlPage(event)   whether the page of the control window asks
 *   running()              'session' or 'rehearsal' while one is on, else null
 *
 * and what sideWindow.cjs has
 */
function createLookWindow ({ ipcMain, isControlPage, running, ...parts }) {
  /** What is looked at (LookedAt in src/electron.d.ts), as the page of the control window has given it */
  let what = null
  const side = createSideWindow(parts, {
    route: 'look', name: 'Look', usual: USUAL, least: LEAST, ground: () => GROUND, css: () => `html, body { background: ${GROUND} !important }`,
    isWanted: () => what !== null && !running(), onClosed: () => { what = null }
  })

  /** Shows it: { isOpen, why }. Also the same once more: its images may be others by now */
  async function open (next) {
    if (running()) return { isOpen: false, why: NOT_NOW }
    what = next
    side.send('look-changed', what)
    return await side.open() ? { isOpen: true, why: '' } : { isOpen: false, why: NOT_NOW }
  }

  ipcMain.handle('open-look', (event, next) => isControlPage(event) ? open(next) : null)
  ipcMain.handle('get-look', (event) => side.isPage(event) ? what : null)
  // As its X does. With close() of its page nothing would be heard of it before it is gone
  ipcMain.on('close-look', (event) => { if (side.isPage(event)) side.window().close() })

  return {
    window: side.window,
    close () {
      what = null
      side.close()
    }
  }
}

module.exports = { createLookWindow }

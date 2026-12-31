'use strict'
// Flushing the line of the valve while no session is on: the tube is empty before the first animal of a day. The valve of
// the rig file is opened once, by the limits of that file (threemaze/runtime/flush.py), in a process of its own (valve.cjs).
//
// Only one of all may open the valve: no flush begins while a session or a rehearsal is on, or a test of the valve
// (valveTest.cjs), and no session or test while a flush is (electron/sceneWindows.cjs).
//
// No side effects on require: electron/main.js hands in Electron's parts.

/**
 *   valve             electron/valve.cjs
 *   rig               electron/rig.cjs
 *   options()         what is chosen for this computer in the place of the rig file's (electron/rigChoice.cjs)
 *   isBusy()          whether a session or a rehearsal is on
 *   tell(news)        to the page of the control window, what there is to say meanwhile
 */
function createFlush ({ ipcMain, valve, rig, options, isBusy, isControlPage, tell }) {
  const NOTHING = { ms: null }

  /** Opens the valve of the chosen rig once for so many ms, and says what came of it: { outcome, ms, why, mayBeOpen }, as threemaze/runtime/flush.py */
  async function flush (ms) {
    const refused = (why) => ({ ...NOTHING, outcome: 'refused', why, mayBeOpen: false })
    if (!Number.isFinite(ms) || ms <= 0) return refused('Nobody has said for how long.')
    if (valve.isOn()) return refused(valve.isOn() === 'flush' ? 'The line is being flushed already.' : 'The valve is being tested. Stop the test first.')
    if (isBusy()) return refused('A session or a rehearsal is on. End it first.')
    return valve.open('flush', {
      nothing: NOTHING,
      stopped: { outcome: 'refused', why: 'It was stopped before the valve was open.' },
      async prepare () {
        const chosen = await rig.look()
        return chosen ? { module: 'flush', which: [`--rig=${chosen.path}`, ...options()], args: [`--ms=${ms}`], ms } : { why: 'No rig file is chosen.' }
      },
      tell: news => tell({ what: 'flush', ...news })
    })
  }

  ipcMain.handle('flush-line', (event, ms) => isControlPage(event) ? flush(ms) : null)
  ipcMain.handle('stop-flush', (event) => { if (isControlPage(event)) valve.stop('flush') })
}

module.exports = { createFlush }

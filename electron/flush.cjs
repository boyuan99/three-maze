'use strict'
// Flushing the line of the valve while no session is on: the tube is empty before the first animal of a day. Each flush is
// a process of its own (threemaze/runtime/flush.py). It opens the valve once, by the limits of the rig file, says what came
// of it, and closes the valve at once when its stdin ends: so somebody stops it, and so it stops when the program is gone.
//
// Only one of the two may open the valve: no flush begins while a session or a rehearsal is on, and no session while a
// flush is (electron/sceneWindows.cjs).
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { spawn } = require('child_process')
const readline = require('readline')
const { whyNoPython } = require('./runtime.cjs')

const LIMITS = {
  /** So much longer than the valve is to be open it may take, s: Python starts, and a device may be slow to answer */
  restS: 60,
  /** A process that is still there so long after its stdin has ended hangs, and is killed, s */
  closeS: 5,
  /** One that hangs in a driver stays although it was killed. Nobody waits for it longer than this, s */
  killedS: 3
}

/**
 *   rig               electron/rig.cjs
 *   python()          { interpreter, detached }
 *   checkout          the folder with threemaze/
 *   isBusy()          whether a session or a rehearsal is on
 */
function createFlush ({ ipcMain, rig, python, checkout, isBusy, isControlPage }, limits) {
  const { restS, closeS, killedS } = { ...LIMITS, ...limits }
  /** Stops the one that is on; null while there is none */
  let own = null

  const run = (file, ms, unwanted) => new Promise(resolve => {
    const { interpreter, detached } = python()
    const child = spawn(interpreter, ['-m', 'threemaze.runtime.flush', `--rig=${file}`, `--ms=${ms}`], {
      cwd: checkout, stdio: ['pipe', 'pipe', 'pipe'], detached, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1' }
    })
    let hasOpened = false, said = null, lastLine = ''
    const timers = [], after = (s, act) => { timers.push(setTimeout(act, 1000 * s)) }

    /** What it has said, or else why it has not. One that has opened the valve and is gone without a word may have left it open */
    function finish (error) {
      timers.forEach(clearTimeout)
      const why = hasOpened ? 'The program that has opened the valve did not say that it is closed.'
        : whyNoPython(interpreter, error, lastLine) || 'The program that opens the valve did not answer.'
      resolve(said ?? { outcome: hasOpened ? 'unresolved' : 'failed', ms: null, why, mayBeOpen: hasOpened })
    }
    function close () {
      child.stdin.end()
      after(closeS, () => child.kill('SIGKILL'))
      after(closeS + killedS, finish)
    }
    child.stdin.on('error', () => {}) // it has gone already
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      if (line === 'open') hasOpened = true
      else if (line.startsWith('{')) said = JSON.parse(line)
    })
    readline.createInterface({ input: child.stderr }).on('line', (line) => {
      console.log('Flush:', line)
      if (line) lastLine = line
    })
    child.on('error', finish)
    child.on('close', () => finish())
    after(ms / 1000 + restS, close)
    unwanted.addEventListener('abort', close)
  })

  /** Opens the valve of the chosen rig once for so many ms, and says what came of it: { outcome, ms, why, mayBeOpen }, as threemaze/runtime/flush.py */
  async function flush (ms) {
    const refused = (why) => ({ outcome: 'refused', ms: null, why, mayBeOpen: false })
    if (!Number.isFinite(ms) || ms <= 0) return refused('Nobody has said for how long.')
    if (own) return refused('The line is being flushed already.')
    if (isBusy()) return refused('A session or a rehearsal is on. End it first.')
    const mine = own = new AbortController()
    try {
      const chosen = await rig.look()
      if (!chosen) return refused('No rig file is chosen.')
      return mine.signal.aborted ? refused('It was stopped before the valve was open.') : await run(chosen.path, ms, mine.signal)
    } finally {
      own = null
    }
  }

  ipcMain.handle('flush-line', (event, ms) => isControlPage(event) ? flush(ms) : null)
  ipcMain.handle('stop-flush', (event) => { if (isControlPage(event)) own?.abort() })

  return {
    /** Whether one is on: from the wish until the valve is closed */
    isOn: () => own !== null
  }
}

module.exports = { createFlush }

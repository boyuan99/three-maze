'use strict'
// The valve while no session is on: a person flushes its line (flush.cjs) or tests it (valveTest.cjs). Each time a process
// of its own opens it, by the limits of threemaze/runtime/by_hand.py, says what came of it, and closes the valve at once
// when its stdin ends: so somebody stops it, and so it stops when the program is gone. One of them has the valve at a time.
//
// If that process is gone without having said that the valve is closed, because it was killed, has crashed or stood still,
// another one is started that does nothing but close it (threemaze/runtime/close_valve.py). Only if that does not succeed
// either may the valve be open: then a person has to shut off the water, and hears it from the page, or in a window of its
// own if that is gone. The program does not end before one of the two is known.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { spawn } = require('child_process')
const readline = require('readline')
const { whyNoPython } = require('./runtime.cjs')

const LIMITS = {
  /** So long it may take until the valve opens for the first time, s: Python starts, and a device may be slow to answer */
  startS: 60,
  /** From then on it may say nothing for so much longer than a pulse lasts, or than it is to the next one, s. Of a device that
   *  hangs it says so itself before that (by_hand.py): one that is silent for longer stands still, and closes no valve */
  silentS: 15,
  /** A process that is still there so long after its stdin has ended hangs, and is killed, s */
  closeS: 5,
  /** One that hangs in a driver stays although it was killed. Nobody waits for it longer than this, s */
  killedS: 3,
  /** The one that only closes the valve has so long, s: whoever stands there may have to run */
  closerS: 15
}

/** `python()`: { interpreter, detached }. `checkout`: the folder with threemaze/ */
function createValve ({ app, dialog, powerMonitor, python, checkout }, limits) {
  const { startS, silentS, closeS, killedS, closerS } = { ...LIMITS, ...limits }
  /** What has it: { what, wish, over, isLeft }, from the wish until the valve is closed; null while nothing has */
  let own = null

  /**
   * Runs a program of threemaze/runtime, whose stdin ends when `wish` is given up or after so many seconds. hear(line)
   * gets what it writes to stdout, and may say how many seconds it has from then on. Resolves once it is gone, to why it
   * may have failed, in words
   */
  const run = (module, args, { seconds, wish, hear }) => new Promise(resolve => {
    const { interpreter, detached } = python()
    const child = spawn(interpreter, ['-m', `threemaze.runtime.${module}`, ...args], {
      cwd: checkout, stdio: ['pipe', 'pipe', 'pipe'], detached, windowsHide: true, env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1' }
    })
    let lastLine = '', isEnding = false, late
    const timers = [], after = (s, act) => { timers.push(setTimeout(act, 1000 * s)) }
    function finish (error) {
      isEnding = true
      clearTimeout(late)
      timers.forEach(clearTimeout)
      resolve(whyNoPython(interpreter, error, lastLine))
    }
    function close () {
      if (isEnding) return
      isEnding = true
      child.stdin.end()
      after(closeS, () => child.kill('SIGKILL'))
      after(closeS + killedS, finish)
    }
    const within = (s) => {
      clearTimeout(late)
      if (!isEnding) late = setTimeout(close, 1000 * s)
    }
    child.stdin.on('error', () => {}) // it has gone already
    readline.createInterface({ input: child.stdout }).on('line', (line) => {
      const s = hear(line)
      if (s) within(s)
    })
    readline.createInterface({ input: child.stderr }).on('line', (line) => {
      console.log('Valve:', line)
      if (line) lastLine = line
    })
    child.on('error', finish)
    child.on('close', () => finish())
    within(seconds)
    wish?.addEventListener('abort', close)
  })

  /** What a line says; null for one that was cut off with its program, or is none of its answers */
  function answerIn (line) {
    try { return line.startsWith('{') ? JSON.parse(line) : null } catch { return null }
  }

  /** Whether another process has closed it, and if not, why nobody knows that it is closed */
  async function shut (which) {
    let said = null
    const why = await run('close_valve', which, { seconds: closerS, hear (line) { said = answerIn(line) ?? said } })
    return said ?? { isClosed: false, why: why || 'The program that was to close it did not answer.' }
  }

  /**
   * module, args: the program that opens the valve; which: those of its arguments that say which valve it is; ms: how long
   * the valve is open each time, and everyMs: from one time to the next; nothing: what is to be said besides where nothing
   * was opened; tell(news): what it says meanwhile
   */
  async function use ({ module, args, which, ms, everyMs = 0, nothing }, wish, tell) {
    let hasOpened = false, said = null, known = nothing
    /** The page may go in this moment: that keeps nobody from closing the valve */
    const say = (news) => { try { tell(news) } catch (error) { console.error('The page hears nothing of the valve:', error) } }
    const failed = await run(module, [...which, ...args], {
      seconds: startS,
      wish,
      hear (line) {
        const answer = answerIn(line)
        if (answer?.outcome) {
          said = answer
          return
        }
        if (!answer && !/^(?:open$|\{)/.test(line)) return
        hasOpened = true
        const { pulse, isOpen, ...more } = answer ?? { isOpen: true }
        if (answer) {
          known = more
          say(answer)
        }
        return (isOpen ? ms : everyMs) / 1000 + silentS
      }
    })
    if (!said && !hasOpened) return { ...known, outcome: 'failed', why: failed || 'The program that opens the valve did not answer.', mayBeOpen: false }
    if (said && !said.mayBeOpen) return said
    say({ isClosing: true })
    const { isClosed, why: whyNot } = await shut(which), { outcome, why } = said ?? { outcome: 'unresolved', why: 'The program that had opened the valve was gone without a word.' }
    return { ...known, ...said, outcome, why: `${why} ${isClosed ? 'Another program has closed the valve.' : `Another program could not close the valve. ${whyNot}`}`.trim(), mayBeOpen: !isClosed }
  }

  /** Closes the valve at once, in the middle too. what: only if that has it */
  function stop (what = own?.what) { if (own?.what === what) own?.wish.abort() }

  /** Closes it at once, too, for whoever hears nothing more of it: the page that has asked is gone, or the program is to end */
  function leave () {
    if (own) own.isLeft = true
    stop()
  }

  // Nobody stands there who could stop it; and a computer that sleeps ends no pulse
  for (const event of ['lock-screen', 'suspend']) powerMonitor.on(event, () => stop())
  // The program goes only when the valve is closed, or nobody can close it any more
  app.on('before-quit', (event) => {
    if (!own) return
    event.preventDefault()
    leave()
    own.over.promise.then(() => app.quit())
  })

  return {
    /**
     * Opens it for `what`, 'flush' or 'test'. prepare() resolves to the program (use()), or to { why } if it cannot be
     * after all. stopped: { outcome, why } of one that is stopped before that. Resolves once it is closed, to what the
     * program says of its work: { outcome, why, mayBeOpen } and more
     */
    async open (what, { nothing, stopped, prepare, tell }) {
      const mine = own = { what, wish: new AbortController(), over: Promise.withResolvers(), isLeft: false }
      try {
        const program = await prepare(), isStopped = mine.wish.signal.aborted
        if (isStopped || program.why) return { ...nothing, mayBeOpen: false, ...isStopped ? stopped : { outcome: 'refused', why: program.why } }
        const came = await use({ ...program, nothing }, mine.wish.signal, tell)
        if (came.mayBeOpen && mine.isLeft) {
          await dialog.showMessageBox(null, {
            type: 'error', title: 'three-maze', message: 'The valve may be open', detail: `Shut off the water by hand now. ${came.why}`, buttons: ['I have shut off the water']
          })
        }
        return came
      } finally {
        own = null
        mine.over.resolve()
      }
    },
    stop, leave,
    /** 'flush' or 'test' from the wish until the valve is closed, else null */
    isOn: () => own?.what ?? null
  }
}

module.exports = { createValve }

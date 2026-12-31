'use strict'
// The rig runtime of one session of v1 (threemaze/runtime/process.py, whose header has its lifecycle): its process, the
// pipe on which it is told to end, and a monitor's link to it (protocol/v1/SPEC.md), over which it says how the session
// stands. Whatever becomes of it, the process ends: by itself, or as the last resort it is killed.
//
// The token makes an operator of whoever has it, one who can open the valve. Each start makes its own. It goes to the
// runtime in its environment and to nobody else from here: it is on no command line, in no address and in no log.
//
// No side effects on require.
const { spawn } = require('child_process')
const { randomBytes } = require('crypto')
const readline = require('readline')
const { version } = require('../package.json')

const LIMITS = {
  /** How long the runtime may take until its link listens, s */
  readyS: 30,
  /** One that says nothing for so long hangs: it sends something every 20 ms */
  silentS: 5,
  /** It exits within 10 s of being told to end, however its cleanup goes. Later than that it is killed */
  lastResortS: 12,
  /** One that hangs in a driver stays although it was killed. Nobody waits for it longer than this */
  killedS: 3
}

/** A connection that has broken is made again after this time */
const AGAIN_MS = 1000

/** A session comes from one to the next, or is 'aborted' */
const STATES = ['configured', 'armed', 'running', 'stopping', 'complete']

/**
 * Why Python has not done its work, with what helps if its environment is the reason: it is not there, or older than the
 * program. error: it could not be run; line: the last that it wrote
 */
function whyNoPython (interpreter, error, line = '') {
  if (error?.code === 'ENOENT') return `there is no Python environment (${interpreter}). "node setup/setup-python.js" creates it`
  if (/(?:ModuleNotFound|Import)Error/.test(line)) return `${line}. "node setup/setup-python.js" completes the Python environment`
  return line || error?.message
}

/**
 * Starts one. `python`: { interpreter, detached }, how the program starts Python (electron/main.js, getBackendLaunch).
 * rigOptions: what is chosen for this computer in the place of the rig file's (electron/rigChoice.cjs). subjectFile,
 * rigInfoFile: what it is told of the animal and of this computer in files (electron/handover.cjs), or null. rehearsal: it
 * opens no device of the rig, and simulates each
 */
function startRuntime (
  { python, checkout, rig, rigOptions = [], experiment, experimentFile, subjectFile, rigInfoFile, world, sessionId, allowFailedClock, rehearsal }, limits
) {
  const { readyS, silentS, lastResortS, killedS } = { ...LIMITS, ...limits }
  const token = randomBytes(16).toString('hex')
  const child = spawn(python.interpreter, [
    '-m', 'threemaze.runtime.process', `--rig=${rig}`, ...rigOptions, `--experiment=${experiment}`, `--experiment-file=${experimentFile}`, `--world=${world}`, `--session-id=${sessionId}`,
    '--port=0', // a free one: that of the v0.3 backend is taken
    ...subjectFile ? [`--subject-file=${subjectFile}`] : [],
    ...rigInfoFile ? [`--rig-info-file=${rigInfoFile}`] : [],
    ...allowFailedClock ? ['--allow-failed-clock'] : [],
    ...rehearsal ? ['--rehearsal'] : []
  ], {
    cwd: checkout,
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: python.detached,
    windowsHide: true,
    env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONUTF8: '1', THREEMAZE_PARENT_PIPE: '1', THREEMAZE_OPERATOR_TOKEN: token }
  })

  let state = '' // as it has told it last
  let why = '' // the session is over, if it did not complete; or why it is to end
  let isOver = false, isAsked = false
  let rigReport = null, lastLine = ''
  const listening = Promise.withResolvers(), over = Promise.withResolvers(), gone = Promise.withResolvers()
  listening.promise.catch(() => {}) // whoever waits for more than this hears of it all the same
  const waiting = new Set()
  const lookAgain = () => { for (const look of [...waiting]) look() }

  function finish (reason) {
    if (isOver) return
    isOver = true
    why = reason
    clearTimeout(late)
    clearInterval(listener)
    over.resolve(why)
    listening.reject(new Error(why))
    lookAgain()
  }

  /**
   * Tells it to end the session, and then to exit. word: 'shutdown', with which a session that runs is complete, or
   * 'abort'. The reason is for the record. Only the first call counts
   */
  function end (word, reason) {
    if (isAsked) return
    isAsked = true
    // In one line, and short enough for the runtime, which would miss the word in front of a longer one (MAX_RECEIVED)
    const said = reason.replace(/\s+/g, ' ').slice(0, 500).trim()
    why ||= said
    child.stdin.end(`${word}: ${said}\n`)
    const lastResort = setTimeout(() => {
      console.warn('The rig runtime did not exit in time; killing it')
      child.kill('SIGKILL')
      // Its window would stay, too, and the program could not be quit
      setTimeout(() => { finish(why); gone.resolve() }, 1000 * killedS)
    }, 1000 * lastResortS)
    gone.promise.then(() => clearTimeout(lastResort))
  }

  // ---- what it says ----

  /** Seconds without a word of it. They are counted, so that a main process that stands still itself does not take it for silent */
  let silence = 0
  let listener

  let link = null, notes = 0
  function follow (url) {
    link = new WebSocket(url)
    link.onopen = () => link.send(JSON.stringify({
      type: 'hello', t: Math.round(performance.now() * 1000), id: 'hello', data: {
        protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'three-maze-launcher', version }, operator_token: token
      }
    }))
    link.onmessage = ({ data: text }) => {
      silence = 0
      const { type, data } = JSON.parse(text)
      if (type !== 'session.state' || isOver) return
      state = data.state
      // No text has a slash on the link (protocol/v1/SPEC.md, E3). What has been said here is known with its paths
      const isOurs = data.reason === why.replace(/[\\/]/g, ' ')
      if (state === 'complete' || state === 'aborted') finish(isOurs ? why : data.reason ?? '')
      else lookAgain()
    }
    link.onerror = () => {} // its process says more
    // With a connection the session has not gone: that says its process, or the silence
    link.onclose = () => setTimeout(() => { if (!isOver) follow(url) }, AGAIN_MS)
  }

  function onLine (line) {
    if (!line) return
    console.log('Rig runtime:', line)
    lastLine = line
    if (line.startsWith('Rig: ')) rigReport = JSON.parse(line.slice('Rig: '.length))
    const [, port] = /WebSocket server ready on port (\d+)$/.exec(line) ?? []
    if (!port || listener) return // it prints the line and logs it, too
    clearTimeout(late)
    const url = `ws://127.0.0.1:${port}`
    follow(url)
    listener = setInterval(() => {
      if (++silence >= silentS) end('abort', `the rig runtime did not answer for ${silentS} s`)
    }, 1000)
    listening.resolve({ url, rig: rigReport })
  }
  for (const input of [child.stdout, child.stderr]) readline.createInterface({ input }).on('line', onLine)

  const late = setTimeout(() => end('abort', `the rig runtime was not ready within ${readyS} s`), 1000 * readyS)
  child.stdin.on('error', () => {}) // it has gone, as its end says
  child.on('error', error => finish(`the rig runtime cannot be run: ${whyNoPython(python.interpreter, error)}`)) // it closes all the same
  child.on('close', (code) => {
    console.log(`The rig runtime exited with code ${code}`)
    // Whatever was asked of it, only what it has said itself is sure
    if (!listener && rigReport?.problems.length) finish(`the rig file cannot be used: ${rigReport.problems.join('; ')}`)
    finish(why || (listener ? `the rig runtime has stopped (exit code ${code})` : `the rig runtime did not start (exit code ${code}): ${whyNoPython(python.interpreter, null, lastLine)}`))
    gone.resolve()
  })

  return {
    token,
    /** Its link listens: { url, rig }, where rig is what it says of the rig file (threemaze/config/describe.py) */
    listening: listening.promise,
    /** The session is over: why it was not completed, in words, or '' */
    over: over.promise,
    /** The process has ended */
    gone: gone.promise,
    end,
    /** Writes a line into the record of the session, with its time. One that does not run any more, or whose link is broken, takes none */
    note (text) {
      if (isOver || link?.readyState !== WebSocket.OPEN) return
      link.send(JSON.stringify({ type: 'command', t: Math.round(performance.now() * 1000), id: `note${++notes}`, data: { action: { note: { text } } } }))
    },
    /** Resolves once the session has come to a state, or beyond it. Fails if it ends before, and says why */
    reaches: (wanted) => new Promise((resolve, reject) => {
      function look () {
        const isThere = STATES.indexOf(state) >= STATES.indexOf(wanted)
        if (!isThere && !isOver) return waiting.add(look)
        waiting.delete(look)
        if (isThere) resolve()
        else reject(new Error(why))
      }
      look()
    })
  }
}

module.exports = { startRuntime, whyNoPython }

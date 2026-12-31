'use strict'
// Gate mode (plan item REN-14; ADR-0003 Decision 2): what a gate session records besides its data,
// so that each late frame can be attributed (REN-15) and the session judged (docs/timing/
// gate-analysis.md). Normal sessions record none of it.
//
// Switched on by --gate on the command line (npm.cmd run rig -- --gate; in PowerShell plain npm keeps
// the option for itself) or THREEMAZE_GATE=1; the bundle goes to --gate-dir=DIR or
// THREEMAZE_GATE_DIR, by default out/gate/gate-<local date-time>/ in the checkout (git ignores
// out/). In the bundle:
//
//   trace.json           a Chromium trace (Electron's contentTracing) of the scene window's renderer
//                        process and the GPU process (TRACE_PROCESSES), categories TRACE_CATEGORIES,
//                        from the scene window's page load (before ready, so it covers ready) to
//                        the session's end: the scene window closing or the app quitting. Recorded
//                        until full into a buffer of DEFAULT_TRACE_BUFFER_KB, never as a ring that
//                        would drop the session's start; gate.json says how full the buffer was.
//                        One trace per run of the app, of its first scene window
//   process-events.jsonl one line per event, with the wall time (UTC) and the main process's
//                        monotonic clock (process.hrtime, us): gate start and end, trace start and
//                        stop, windows opened and closed, child-process-gone, render-process-gone,
//                        unresponsive and responsive windows, GPU information updates
//   gpu.json             app.getGPUFeatureStatus() and app.getGPUInfo('basic') at the start, and the
//                        feature status again when the trace stops (the GPU process is up by then)
//   rig-info.json        the REN-1 rig information, written by the probe itself (scripts/rig-info.cjs,
//                        three-maze/rig-info@1) in a child Electron with a throwaway profile (not in
//                        the app's own process: its hidden window would be the app's only window, and
//                        closing it would quit the app), before the session starts; it is ended if
//                        it has not exited RIG_INFO_EXIT_GRACE_MS after writing the file
//   gate.json            what was recorded: the options, the trace file's size, the buffer usage,
//                        the counts of each event kind, and errors
//
// A folder that already holds one of these files is refused (createGateRecorder throws).
//
// The trace's size and overhead (docs/gate-mode.md): the e2e bench's gate scenario and the stall
// suite (test/perf/stall, --trace) measure them; REN-20 measures them again on the full procedure.
// THREEMAZE_GATE_TRACE_CATEGORIES (comma-separated) and THREEMAZE_GATE_TRACE_PROCESSES (scene,
// scene-gpu or all) change what is traced, THREEMAZE_GATE_TRACE_BUFFER_KB the buffer.
//
// No side effects on require: electron/main.js imports it, and the e2e harness
// (test/e2e/harness/main.cjs) and the stall suite (test/perf/stall/main.cjs) require it.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')

/**
 * Tasks (toplevel: every task of every thread, with its duration), the renderer's frame timeline
 * (devtools.timeline: animation frames, script, style, layout, paint, garbage collection) and V8.
 * The plan proposed 'gpu' as well; in 20 s of the e2e bench's S1 it was a third of the trace's bytes
 * (docs/gate-mode.md), and work in the GPU process shows as the tasks of its threads (toplevel)
 */
const TRACE_CATEGORIES = Object.freeze(['toplevel', 'devtools.timeline', 'v8'])
/** Which processes are traced: the scene window's renderer and the GPU process (scene-gpu) */
const TRACE_PROCESSES = Object.freeze(['scene', 'scene-gpu', 'all'])
/** The trace buffer, KiB: recorded until full, so a session's whole trace must fit */
const DEFAULT_TRACE_BUFFER_KB = 1024 * 1024
/** How long the rig-information probe may take, ms */
const RIG_INFO_TIMEOUT_MS = 60000
/**
 * How long the probe may take to exit once it has written rig-info.json, ms; then it is ended. It
 * runs before the session starts and must not run on into it: it is a second Electron, with a GPU
 * process of its own (once, on the development PC under load, it exited 74 s after writing)
 */
const RIG_INFO_EXIT_GRACE_MS = 5000

function stamp (d) {
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

/**
 * Gate mode's options from the command line and the environment, or null when it is off.
 * repoRoot: the checkout, for the default folder.
 */
function gateOptions (argv, env, repoRoot) {
  const flagDir = argv.find(a => a.startsWith('--gate-dir='))
  const on = argv.includes('--gate') || !!flagDir || env.THREEMAZE_GATE === '1'
  if (!on) return null
  const dir = flagDir ? flagDir.slice('--gate-dir='.length) : env.THREEMAZE_GATE_DIR || path.join(repoRoot, 'out', 'gate', `gate-${stamp(new Date())}`)
  const bufferKb = Number(env.THREEMAZE_GATE_TRACE_BUFFER_KB || DEFAULT_TRACE_BUFFER_KB)
  const categories = (env.THREEMAZE_GATE_TRACE_CATEGORIES || '').split(',').map(c => c.trim()).filter(Boolean)
  const processes = env.THREEMAZE_GATE_TRACE_PROCESSES
  return {
    dir: path.resolve(dir),
    traceBufferKb: Number.isInteger(bufferKb) && bufferKb > 0 ? bufferKb : DEFAULT_TRACE_BUFFER_KB,
    traceCategories: categories.length ? categories : [...TRACE_CATEGORIES],
    traceProcesses: TRACE_PROCESSES.includes(processes) ? processes : 'scene-gpu'
  }
}

/** The main process's monotonic clock, us (process.hrtime) */
const monotonicUs = () => Number(process.hrtime.bigint() / 1000n)

/**
 * The gate recorder. electron: { app, contentTracing } (the harness passes Electron's own).
 * It throws if the folder already holds a file of a gate bundle: an earlier session's bundle is
 * never overwritten, nor mixed with this one's. Every method is safe to call twice; failures are
 * recorded in gate.json, never thrown at the app.
 */
function createGateRecorder (electron, options, { log = () => {} } = {}) {
  const { app, contentTracing } = electron
  const dir = options.dir
  const categories = options.traceCategories || [...TRACE_CATEGORIES]
  const processes = options.traceProcesses || 'scene-gpu'
  const files = {
    trace: path.join(dir, 'trace.json'),
    events: path.join(dir, 'process-events.jsonl'),
    gpu: path.join(dir, 'gpu.json'),
    rigInfo: path.join(dir, 'rig-info.json'),
    summary: path.join(dir, 'gate.json')
  }
  const held = Object.values(files).filter(file => fs.existsSync(file)).map(file => path.basename(file))
  if (held.length) {
    throw new Error(`gate mode: ${dir} already holds a gate bundle (${held.join(', ')}); ` +
      'give a new folder (--gate-dir=DIR or THREEMAZE_GATE_DIR), or move that bundle away')
  }
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(files.events, '')
  const summary = {
    schema: 'three-maze/gate-bundle@1',
    started_utc: new Date().toISOString(),
    options: { trace_categories: [...categories], trace_processes: processes, trace_buffer_kb: options.traceBufferKb, recording_mode: 'record-until-full' },
    versions: { electron: process.versions.electron, chromium: process.versions.chrome, node: process.versions.node, v8: process.versions.v8 },
    trace: {
      state: 'idle', started_utc: null, stopped_utc: null, start_reason: null, stop_reason: null, included_process_ids: null,
      bytes: null, buffer_usage: null, stop_ms: null
    },
    rig_info: { state: 'idle', code: null, ms: null },
    events: {},
    errors: []
  }
  let tracing = false
  let starting = null
  let stopping = null

  const writeSummary = () => {
    try { fs.writeFileSync(files.summary, JSON.stringify(summary, null, 2) + '\n') } catch (e) { log(`gate: gate.json: ${e.message}`) }
  }
  const error = (what, e) => {
    summary.errors.push({ what, error: String(e && e.message ? e.message : e), wall_utc: new Date().toISOString() })
    log(`gate: ${what}: ${e && e.message ? e.message : e}`)
    writeSummary()
  }
  /** One line of process-events.jsonl */
  const event = (kind, fields = {}) => {
    summary.events[kind] = (summary.events[kind] || 0) + 1
    const line = JSON.stringify({ kind, wall_utc: new Date().toISOString(), t_mono_us: monotonicUs(), ...fields })
    try { fs.appendFileSync(files.events, line + '\n') } catch (e) { log(`gate: process-events.jsonl: ${e.message}`) }
  }

  async function writeGpu () {
    const gpu = { feature_status: null, info_basic: null, feature_status_at_trace_stop: null }
    try { gpu.feature_status = app.getGPUFeatureStatus() } catch (e) { error('getGPUFeatureStatus', e) }
    try { gpu.info_basic = await app.getGPUInfo('basic') } catch (e) { error("getGPUInfo('basic')", e) }
    summary.gpu = gpu
    fs.writeFileSync(files.gpu, JSON.stringify(gpu, null, 2) + '\n')
  }

  function watchApp () {
    app.on('child-process-gone', (e, details) => event('child-process-gone', { details }))
    app.on('render-process-gone', (e, webContents, details) => event('render-process-gone', { web_contents_id: webContents && webContents.id, details }))
    app.on('gpu-info-update', () => event('gpu-info-update'))
  }

  /** A window to watch: role 'scene' starts the trace once its page has loaded and stops it when it closes */
  function watchWindow (win, role) {
    const id = win.webContents.id
    event('window-created', { role, web_contents_id: id })
    win.on('unresponsive', () => event('unresponsive', { role, web_contents_id: id }))
    win.on('responsive', () => event('responsive', { role, web_contents_id: id }))
    win.webContents.on('did-finish-load', () => {
      const pid = win.webContents.getOSProcessId()
      event('page-loaded', { role, web_contents_id: id, os_process_id: pid })
      if (role === 'scene') startTrace('scene window loaded', pid)
    })
    win.on('closed', () => {
      event('window-closed', { role, web_contents_id: id })
      if (role === 'scene') stopTrace('scene window closed')
    })
  }

  /** The OS process ids to trace: the scene renderer's (scenePid) and, for scene-gpu, the GPU process's */
  function traceProcessIds (scenePid) {
    if (processes === 'all' || !scenePid) return null
    const ids = [scenePid]
    if (processes === 'scene-gpu') {
      try {
        const gpu = app.getAppMetrics().find(m => m.type === 'GPU')
        if (gpu) ids.push(gpu.pid)
      } catch (e) { error('getAppMetrics', e) }
    }
    return ids
  }

  function startTrace (reason, scenePid = null) {
    if (tracing || starting || stopping || summary.trace.state === 'stopped') return starting || Promise.resolve()
    const ids = traceProcessIds(scenePid)
    starting = contentTracing.startRecording({
      included_categories: [...categories],
      ...(ids ? { included_process_ids: ids } : {}),
      recording_mode: 'record-until-full',
      trace_buffer_size_in_kb: options.traceBufferKb
    }).then(() => {
      tracing = true
      Object.assign(summary.trace, { state: 'recording', started_utc: new Date().toISOString(), start_reason: reason, included_process_ids: ids })
      event('trace-started', { reason, included_process_ids: ids })
      writeSummary()
    }, (e) => {
      summary.trace.state = 'failed'
      error('contentTracing.startRecording', e)
    }).finally(() => { starting = null })
    return starting
  }

  /** Stops the trace and writes trace.json; resolves when it is on disk (or failed) */
  function stopTrace (reason) {
    if (stopping) return stopping
    stopping = (async () => {
      if (starting) await starting
      if (!tracing) return
      try { summary.trace.buffer_usage = await contentTracing.getTraceBufferUsage() } catch (e) { error('getTraceBufferUsage', e) }
      event('trace-stopping', { reason })
      const t0 = Date.now()
      try {
        const file = await contentTracing.stopRecording(files.trace)
        tracing = false
        Object.assign(summary.trace, {
          state: 'stopped', stopped_utc: new Date().toISOString(), stop_reason: reason, bytes: fs.statSync(file).size, stop_ms: Date.now() - t0
        })
        event('trace-stopped', { reason, bytes: summary.trace.bytes })
      } catch (e) {
        tracing = false
        summary.trace.state = 'failed'
        error('contentTracing.stopRecording', e)
      }
      try {
        const gpu = fs.existsSync(files.gpu) ? JSON.parse(fs.readFileSync(files.gpu, 'utf8')) : { feature_status: null, info_basic: null }
        gpu.feature_status_at_trace_stop = app.getGPUFeatureStatus()
        fs.writeFileSync(files.gpu, JSON.stringify(gpu, null, 2) + '\n')
      } catch (e) { error('gpu.json at trace stop', e) }
      writeSummary()
    })().finally(() => { stopping = null })
    return stopping
  }

  let rigInfoChild = null
  /**
   * The REN-1 rig information, by scripts/rig-info.cjs in a child Electron (electronPath: this
   * Electron's executable) with a throwaway profile, removed once the child has exited. Resolves
   * once the child has exited: by itself, or ended exitGraceMs (RIG_INFO_EXIT_GRACE_MS) after it
   * wrote rig-info.json, or ended after RIG_INFO_TIMEOUT_MS without it; so no probe runs on into
   * the session. A child still running when the app quits is ended too.
   */
  function writeRigInfo (electronPath, repoRoot, { exitGraceMs = RIG_INFO_EXIT_GRACE_MS } = {}) {
    summary.rig_info.state = 'running'
    const t0 = Date.now()
    const env = { ...process.env }
    for (const k of Object.keys(env)) if (k.toUpperCase() === 'ELECTRON_RUN_AS_NODE') delete env[k]
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-gate-rig-info-'))
    env.THREEMAZE_RIG_INFO_PROFILE = profile
    const readsAsJson = () => {
      try { return !!JSON.parse(fs.readFileSync(files.rigInfo, 'utf8')).schema } catch { return false }
    }
    return new Promise((resolve) => {
      let settled = false
      let written = false
      let poll = null
      let timer = null
      let grace = null
      let child = null
      const settle = (state, extra = {}) => {
        if (settled) return
        settled = true
        clearInterval(poll)
        clearTimeout(timer)
        clearTimeout(grace)
        Object.assign(summary.rig_info, { state, ms: Date.now() - t0, ...extra })
        event('rig-info', { state, ...extra })
        writeSummary()
        resolve()
      }
      // Ends the child; if not even that gives an exit event within the grace, goes on without one
      const end = (reason) => {
        event('rig-info-ended', { reason })
        summary.rig_info.ended = reason
        try { child.kill() } catch (e) { error('rig-info probe: kill', e) }
        clearTimeout(grace)
        grace = setTimeout(() => {
          error('rig-info probe', new Error(`no exit within ${exitGraceMs} ms of being ended`))
          settle(written ? 'written' : 'failed')
        }, exitGraceMs)
      }
      try {
        child = spawn(electronPath, [path.join(repoRoot, 'scripts', 'rig-info.cjs'), '--out', files.rigInfo], { cwd: repoRoot, env, stdio: 'ignore', windowsHide: true })
      } catch (e) {
        error('rig-info probe', e)
        settle('failed')
        return
      }
      rigInfoChild = child
      poll = setInterval(() => {
        if (!readsAsJson()) return // not written yet, or still being written
        // Written: the probe has nothing left to do but exit
        written = true
        clearInterval(poll)
        summary.rig_info.written_ms = Date.now() - t0
        grace = setTimeout(() => end(`still running ${exitGraceMs} ms after writing rig-info.json`), exitGraceMs)
      }, 100)
      timer = setTimeout(() => {
        if (written) return // its grace ends it
        error('rig-info probe', new Error(`no result after ${RIG_INFO_TIMEOUT_MS} ms`))
        end(`no result after ${RIG_INFO_TIMEOUT_MS} ms`)
      }, RIG_INFO_TIMEOUT_MS)
      child.once('error', (e) => { error('rig-info probe', e); settle('failed') })
      child.once('exit', (code) => {
        rigInfoChild = null
        summary.rig_info.code = code
        summary.rig_info.exit_ms = Date.now() - t0
        try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) } catch { /* left in the temp folder */ }
        event('rig-info-exited', { code })
        if (!settled) settle(written || readsAsJson() ? 'written' : 'failed')
        else writeSummary()
      })
    })
  }

  /** Holds every quit until the trace is on disk, and closes the bundle when the app quits (once) */
  function holdQuit () {
    app.on('before-quit', (e) => {
      if (!tracing && !starting && !stopping) return
      e.preventDefault()
      stopTrace('app quit').finally(() => app.quit())
    })
    app.on('will-quit', () => finish('app quit'))
  }

  /** gate.json's last state, at the end of the session (once; holdQuit calls it when the app quits) */
  let finished = false
  function finish (reason) {
    if (finished) return
    finished = true
    if (rigInfoChild) {
      event('rig-info-ended', { reason })
      rigInfoChild.kill()
    }
    event('gate-finished', { reason })
    summary.finished_utc = new Date().toISOString()
    writeSummary()
  }

  event('gate-started', { dir, pid: process.pid })
  writeSummary()
  return {
    dir,
    files,
    summary,
    event,
    writeGpu,
    watchApp,
    watchWindow,
    startTrace,
    stopTrace,
    writeRigInfo,
    holdQuit,
    finish,
    get tracing () { return tracing }
  }
}

module.exports = {
  TRACE_CATEGORIES, TRACE_PROCESSES, DEFAULT_TRACE_BUFFER_KB, RIG_INFO_EXIT_GRACE_MS, gateOptions, createGateRecorder
}

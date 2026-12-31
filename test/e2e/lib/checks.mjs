// Analysis of one scenario's raw artifacts and the pass/fail checks.
//
// Session scenarios read: summary.json (harness/main.cjs), monitor.json (harness/monitor.py),
// runner.json (run.mjs), ws.jsonl (the page's WebSocket frames), backend.log, and the simulated
// rig's own logs in sim/ (serial.jsonl, daq.jsonl, sim.jsonl, three-maze-data/). The rig's logs are
// written by the backend process itself, so they survive an Electron crash.
import fs from 'node:fs'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { isDeepStrictEqual } from 'node:util'

// ---------------------------------------------------------------- reading
export function readJson (file, fallback = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return fallback }
}
export function readText (file) {
  try { return fs.readFileSync(file, 'utf8') } catch { return '' }
}
export function readJsonl (file) {
  const out = []
  for (const line of readText(file).split(/\r?\n/)) {
    if (!line.trim()) continue
    try { out.push(JSON.parse(line)) } catch { out.push({ _bad: line.slice(0, 200) }) }
  }
  return out
}

const median = (v) => {
  const s = v.filter(x => typeof x === 'number').sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : null
}
const round = (x, n = 1) => x === null || x === undefined ? x : Math.round(x * 10 ** n) / 10 ** n

/**
 * x as Python's f"{x:.3f}" writes it (the experiments' data rows). Both round the exact binary value,
 * but at an exact tie toFixed rounds away from zero and Python to even: 64.5625 is 64.563 in JS and
 * 64.562 in the data file. At 3 decimals only odd multiples of 1/16 are exact ties.
 */
export function pyFixed3 (x) {
  const sixteenths = x * 16
  if (!Number.isInteger(sixteenths) || sixteenths % 2 === 0) return x.toFixed(3)
  const m = Math.floor(Math.abs(x) * 1000) // |x| * 1000 is exactly m + 0.5
  return (Math.sign(x) * (m % 2 === 0 ? m : m + 1) / 1000).toFixed(3)
}

// ---------------------------------------------------------------- processes (monitor.json)
export function processFacts (mon) {
  const procs = mon?.processes || []
  const root = procs.find(p => p.pid === mon?.root_pid) || null
  const py = procs.filter(p => /^pythonw?\.exe$/i.test(p.exe))
  // The venv's python.exe/pythonw.exe is a launcher that starts the base interpreter as its child
  const launcher = py.find(p => root && p.ppid === root.pid) || null
  const interpreter = py.find(p => launcher && p.ppid === launcher.pid) || launcher
  const sinceRoot = (p) => p && root && p.exit_time !== null && root.exit_time !== null
    ? round(p.exit_time - root.exit_time, 3) : null
  return {
    procs, root, launcher, interpreter,
    electron_exit_code: root?.exit_code ?? null,
    backend: py.map(p => ({ pid: p.pid, exe: p.exe, role: p === launcher ? 'launcher' : 'interpreter', exit_code: p.exit_code, exit_after_electron_s: sinceRoot(p), terminated_by_monitor: p.terminated_by_monitor })),
    interpreter_exit_after_electron_s: sinceRoot(interpreter),
    leftovers: mon?.leftovers_at_end || [],
    killed_by_monitor: procs.filter(p => p.terminated_by_monitor).map(p => `${p.exe} ${p.pid}`),
    not_exited: procs.filter(p => p.exit_time === null).map(p => `${p.exe} ${p.pid}`)
  }
}

// ---------------------------------------------------------------- session analysis
const ROW_RE = /^-?\d+\.\d{3}\t-?\d+\.\d{3}\t-?\d+\.\d{3}\t-?\d+(\.\d+)?\t-?\d+(\.\d+)?\t\d+\t\d+\t\S+$/

// A trial-end row: y >= 70 and then the reset (a row near the start) or the end of the file
function isTrialEndRow (rows, i) {
  return rows[i].y >= 69.99 && (i === rows.length - 1 || rows[i + 1].y < 10)
}
// The reset row hallway04 writes after resetting the player: exactly the start position, right after
// a row far down the hallway (normally the trial-end row)
function isResetRow (rows, i) {
  return i > 0 && rows[i].x === 0 && rows[i].y === 0 && rows[i].theta === 0 && rows[i - 1].y >= 10
}
const MAX_PULSE_WINDOW_SAMPLES = 2 // samples read during a 70 ms reward pulse at 20 Hz: 1, at most 2

// Why a sample has no data row. Each row is matched to the position_update it logged (by x, -z and
// theta, in order), so for a sample without a row the bench can tell what happened to its update:
//   logged_with_newer_sample    its update was logged, but with a newer sample's timestamp: the
//                               signature of the v0.3 low-frame-rate defect (KNOWN_V03_LOGGING_DEFECT)
//   skipped_after_late_update   its update was skipped as a duplicate after an older update had been
//                               logged two or more samples late: the low-frame-rate defect's second
//                               signature (sampleCoverage)
//   reset_frame_loss            the renderer sent no update for it, with the signature of the v0.3
//                               reset-frame loss (rendererLosses, KNOWN_V03_RESET_FRAME_LOSS)
//   overwritten_between_frames  the renderer sent no update for it, with the signature of the v0.3
//                               overwrite between frames (rendererLosses, KNOWN_V03_OVERWRITE)
//   no_position_update          the renderer sent no update for it, without either signature
//   update_without_row          its update reached the backend but no row has it
//   logged_with_older_sample    its update was logged with an older sample's timestamp
// The first four can be known failures (the first two in data_rows_one_per_sample, the renderer's
// two each in its own check); every other class is an ordinary failure
export const LOW_FRAME_RATE_CLASSES = ['logged_with_newer_sample', 'skipped_after_late_update']
export const RENDERER_LOSS_CLASSES = ['reset_frame_loss', 'overwritten_between_frames']
export const MISSING_SAMPLE_CLASSES = [...LOW_FRAME_RATE_CLASSES, ...RENDERER_LOSS_CLASSES, 'no_position_update', 'update_without_row', 'logged_with_older_sample']
const EXAMPLES = 12

// The time limits of the renderer losses' signatures (ws.jsonl, t_ms). In every unmodified output on
// the development machine, the serial_data that replaced an overwritten sample arrived 0-1 ms after
// it (both delivered in one burst after a long frame), while samples otherwise arrive about 50 ms
// apart (a renderer that skipped updates on purpose left gaps of 40-63 ms); and the sample a reset
// cleared arrived 0-16 ms after the reset
export const OVERWRITE_BURST_MS = 5
export const RESET_FRAME_MS = 20

/**
 * The renderer's two v0.3 losses (src/scenes/serial/PythonCustomScene.vue), told apart by their
 * signature in ws.jsonl, where every frame is in the page's own order with its time (t_ms). A sample
 * s qualifies only if the page received its serial_data exactly once and in order (after no later
 * sample's), sent no position_update for it, and the first position_update after it is for a newer
 * sample. Its window runs from the last position_update before s's serial_data to that next one.
 *   overwritten_between_frames  the next serial_data after s's is newer, arrived at most
 *                               OVERWRITE_BURST_MS after it (one burst) and before the next
 *                               position_update: handleSerialData (line 300) replaced s before a
 *                               frame took it (its rotation step is lost too)
 *   reset_frame_loss            at most one sample per reset (position_confirm, action 'set'): the
 *                               first sample after the reset that a frame could take, that is the
 *                               first serial_data after it, or, if that one was overwritten in a
 *                               burst, the burst's last sample. It must arrive at most RESET_FRAME_MS
 *                               after the reset, with no position_update in between (the reset is in
 *                               its window): the frame that applied the reset also took s, and the
 *                               reset cleared it (pendingSerialData = null, line 214)
 * Any other sample without a position_update, in a reset's window or not, is not in the result
 * (no_position_update).
 * Returns a Map: sample -> { class, update_before, update_after, replaced_by and replaced_after_ms |
 * set_ms and after_set_ms }
 */
export function rendererLosses (ws) {
  const isUpdate = (r) => r.dir === 'out' && r.type === 'position_update'
  const isSample = (r) => r.dir === 'in' && r.type === 'serial_data'
  const isSet = (r) => r.dir === 'in' && r.type === 'position_confirm' && r.action === 'set'
  const f = ws.filter(r => isUpdate(r) || isSample(r) || isSet(r))
  const updated = new Set(f.filter(isUpdate).map(r => r.seq))
  const received = new Map()
  for (const r of f) if (isSample(r)) received.set(r.seq, (received.get(r.seq) || 0) + 1)
  // Indexes in f of the next serial_data and the next position_update after each frame
  const nextSample = new Array(f.length).fill(-1)
  const nextUpdate = new Array(f.length).fill(-1)
  for (let i = f.length - 1, ns = -1, nu = -1; i >= 0; i--) {
    nextSample[i] = ns
    nextUpdate[i] = nu
    if (isSample(f[i])) ns = i
    if (isUpdate(f[i])) nu = i
  }
  const ms = (a, b) => Number.isFinite(f[a].t_ms) && Number.isFinite(f[b].t_ms) ? f[b].t_ms - f[a].t_ms : NaN

  const qualified = new Map() // index in f -> its window
  let before = -1 // index in f of the last position_update so far
  let newest = -Infinity // the newest sample received so far
  f.forEach((r, i) => {
    if (isUpdate(r)) { before = i; return }
    if (!isSample(r) || !Number.isInteger(r.seq)) return
    const inOrder = r.seq > newest
    newest = Math.max(newest, r.seq)
    if (!inOrder || updated.has(r.seq) || received.get(r.seq) !== 1) return
    const after = nextUpdate[i]
    if (after < 0 || !(f[after].seq > r.seq)) return
    qualified.set(i, { update_before: before >= 0 ? f[before].seq : null, update_after: f[after].seq })
  })

  const out = new Map()
  // The overwrite: the next serial_data is newer and came in the same burst, before any update
  const replacedBy = (i) => {
    const j = nextSample[i]
    if (j < 0 || !(f[j].seq > f[i].seq) || (nextUpdate[i] >= 0 && nextUpdate[i] < j)) return -1
    const gap = ms(i, j)
    return gap >= 0 && gap <= OVERWRITE_BURST_MS ? j : -1
  }
  const overwritten = new Set()
  for (const [i, ev] of qualified) {
    const j = replacedBy(i)
    if (j < 0) continue
    overwritten.add(i)
    out.set(f[i].seq, { class: 'overwritten_between_frames', ...ev, replaced_by: f[j].seq, replaced_after_ms: ms(i, j) })
  }
  // The reset-frame loss: one sample per reset at most
  f.forEach((r, k) => {
    if (!isSet(r)) return
    let i = nextSample[k]
    if (i < 0 || (nextUpdate[k] >= 0 && nextUpdate[k] < i)) return
    while (overwritten.has(i)) i = nextSample[i]
    if (i < 0 || !qualified.has(i) || out.has(f[i].seq)) return
    const after = ms(k, i)
    if (!(after >= 0 && after <= RESET_FRAME_MS)) return
    out.set(f[i].seq, { class: 'reset_frame_loss', ...qualified.get(i), set_ms: r.t_ms, after_set_ms: after })
  })
  return out
}

function newRange (first, last) {
  const r = {
    first_sample: first, last_sample: last, samples: Math.max(0, last - first + 1), samples_with_one_row: 0,
    pulse_window_samples: 0, samples_without_row: 0, without_row: {}, without_row_examples: {},
    samples_with_several_rows: 0, several_rows_examples: [],
    renderer_loss: {}, renderer_loss_samples: 0 // every sample of each RENDERER_LOSS_CLASSES, with its window
  }
  for (const k of MISSING_SAMPLE_CLASSES) { r.without_row[k] = 0; r.without_row_examples[k] = [] }
  for (const k of RENDERER_LOSS_CLASSES) r.renderer_loss[k] = []
  return r
}
function addMissing (r, cls, s, loss = null) {
  r.samples_without_row++
  r.without_row[cls] = (r.without_row[cls] || 0) + 1
  if (!r.without_row_examples[cls]) r.without_row_examples[cls] = []
  if (r.without_row_examples[cls].length < EXAMPLES) r.without_row_examples[cls].push(s)
  if (RENDERER_LOSS_CLASSES.includes(cls)) {
    const { class: _, ...window } = loss || {}
    r.renderer_loss[cls].push({ sample: s, ...window })
    r.renderer_loss_samples++
  }
}
const spans = (list) => { // [1,2,3,7] -> '1-3, 7'
  const out = []
  for (const s of list) {
    const last = out[out.length - 1]
    if (last && s === last[1] + 1) last[1] = s
    else out.push([s, s])
  }
  return out.map(([a, b]) => a === b ? `${a}` : `${a}-${b}`).join(', ')
}

/**
 * One data row per serial sample. The rows carry the Teensy timestamp, which the simulated Teensy
 * sets to seq * period, so each row names the sample it was logged with.
 *
 * - start: the backend reads samples while it is still registering the experiment. The window answers
 *   none of them; once its experiment is registered it answers the newest one that it has, and that
 *   answer makes the first row (data_rows_session_start). By then the backend may have read the next
 *   sample, whose timestamp the row carries then.
 * - session: from the first row's sample to the last row's, or from the first sample read after
 *   experiment_start if that is older than the first row's. Every sample must have exactly one row.
 *   Around a trial end, two things are allowed: the reset row (logged after the reward pulse with the
 *   newest sample) may share the trial-end row's sample, and the samples read during the pulse,
 *   between the trial-end row and the reset row, have no row (the renderer's updates for them are
 *   stale and the backend drops them). Every other sample without a row is classed by what happened to
 *   its update (MISSING_SAMPLE_CLASSES).
 *
 * A sample the renderer lost (RENDERER_LOSS_CLASSES) is listed in renderer_loss with its window;
 * data_rows_reset_frame_loss and data_rows_overwritten_between_frames judge those, and
 * data_rows_one_per_sample judges every other sample (unexplained_without_row and checked_without_row
 * leave them out).
 *
 * skipped_after_late_update, the low-frame-rate defect at a lag of two samples or more (frames longer
 * than a sample period): an older update u was logged with sample s2 >= u + 2, and the update of a
 * sample s between them (u < s < s2) then arrived while s2 was still the newest sample, so the
 * backend skipped it as a duplicate. Exact signature: s has no row, has position_updates and none of
 * them has a row, an update u < s sent before them was logged with a sample s2 > s, and the page sent
 * each of s's updates after u's and before it had received any sample newer than s2
 * (newest_received). A sample with any part missing stays update_without_row.
 *
 * Every row except the reset rows must also match an update (rows_without_update). Of those that do
 * not, rows_after_capture counts the ones after the last row that matched, each logged with a sample
 * newer than the last update in ws.jsonl: their updates can be missing there because its capture
 * ends with Electron, or with the scene window.
 *
 * updates: the renderer's position_updates in send order, each { seq, x, z, theta, before_start,
 * newest_received } (newest_received: the newest serial_data the page had received when it sent
 * the update). losses: rendererLosses(ws).
 */
export function sampleCoverage (rows, periodUs, lastReadSeq, updates = [], firstAfterStart = null, losses = new Map()) {
  const c = {
    rows: rows.length, first_sample_after_start: firstAfterStart, last_sample: null,
    unmapped_timestamps: [], beyond_last_read: false, reset_rows: 0, resets_without_trial_end_row: [],
    pulse_window_samples: [], position_updates: updates.length,
    position_updates_before_start: updates.filter(u => u.before_start).length, rows_matched_to_updates: 0,
    rows_without_update: null, rows_without_update_examples: [], rows_after_capture: null, rows_after_capture_examples: [],
    start: null, session: null
  }
  if (!rows.length || !periodUs) return c
  const seq = rows.map(r => Number.isInteger(r.ts / periodUs) && r.ts > 0 ? r.ts / periodUs : null)
  rows.forEach((r, i) => { if (seq[i] === null && c.unmapped_timestamps.length < EXAMPLES) c.unmapped_timestamps.push(r.ts) })
  if (seq.some(s => s === null)) return c
  const count = new Map()
  const pulseWindow = new Set()
  rows.forEach((r, i) => {
    if (isResetRow(rows, i)) {
      c.reset_rows++
      if (isTrialEndRow(rows, i - 1)) {
        const gap = seq[i] - seq[i - 1] - 1
        if (gap > 0 && gap <= MAX_PULSE_WINDOW_SAMPLES) {
          for (let s = seq[i - 1] + 1; s < seq[i]; s++) { pulseWindow.add(s); c.pulse_window_samples.push(s) }
        }
        if (seq[i] === seq[i - 1]) return // shares the trial-end row's sample
      } else {
        c.resets_without_trial_end_row.push({ row: i + 1, sample: seq[i], previous_row_y: rows[i - 1].y, previous_row_sample: seq[i - 1] })
      }
    }
    count.set(seq[i], (count.get(seq[i]) || 0) + 1)
  })
  c.last_sample = Math.max(...seq)
  c.beyond_last_read = lastReadSeq !== null && c.last_sample > lastReadSeq

  // Match rows to the updates they logged (the row has x, -z and theta of the update), in order. The
  // file has 3 decimals, so -0.0004 is written -0.000: both zeros are the same here
  const fix3 = (v) => { const t = pyFixed3(Number(v)); return t === '-0.000' ? '0.000' : t }
  const key = (x, y, th) => `${fix3(x)}|${fix3(y)}|${fix3(th)}`
  const loggedAs = new Map() // update index -> sample of the row that logged it
  const rowUpdate = new Map() // row index -> update index
  const unmatched = [] // row indexes
  let next = 0
  rows.forEach((r, i) => {
    if (isResetRow(rows, i)) return
    const k = key(r.x, r.y, r.theta)
    let j = next
    while (j < updates.length && key(updates[j].x || 0, -(updates[j].z || 0), updates[j].theta || 0) !== k) j++
    if (j >= updates.length) { unmatched.push(i); return }
    next = j + 1
    c.rows_matched_to_updates++
    loggedAs.set(j, seq[i])
    rowUpdate.set(i, j)
  })
  const example = (i) => ({ row: i + 1, sample: seq[i], x: rows[i].x, y: rows[i].y, theta: rows[i].theta })
  const lastMatched = Math.max(-1, ...rowUpdate.keys())
  const lastUpdateSeq = updates.length ? updates[updates.length - 1].seq : null
  const afterCapture = unmatched.filter(i => lastMatched >= 0 && i > lastMatched && Number.isInteger(lastUpdateSeq) && seq[i] > lastUpdateSeq)
  c.rows_without_update = unmatched.length
  c.rows_without_update_examples = unmatched.slice(0, EXAMPLES).map(example)
  c.rows_after_capture = afterCapture.length
  c.rows_after_capture_examples = afterCapture.slice(0, EXAMPLES).map(example)
  c.last_update_in_ws = lastUpdateSeq
  const updatesOf = new Map() // sample -> indexes of the updates computed from it
  updates.forEach((u, j) => { if (!updatesOf.has(u.seq)) updatesOf.set(u.seq, []); updatesOf.get(u.seq).push(j) })
  // The spans of the updates logged two or more samples late: update index -> { u, s2 }
  const lateSpans = [...loggedAs].filter(([j, s2]) => s2 - updates[j].seq >= 2).map(([j, s2]) => ({ j, u: updates[j].seq, s2 }))
  const skippedAfter = (s, js) => lateSpans.find(({ j: j0, u, s2 }) => u < s && s < s2 &&
    js.every(j => j > j0 && Number.isInteger(updates[j].newest_received) && updates[j].newest_received <= s2)) || null
  const missingClass = (s) => {
    const js = updatesOf.get(s) || []
    if (!js.length) return losses.get(s)?.class ?? 'no_position_update'
    if (js.some(j => loggedAs.has(j) && loggedAs.get(j) > s)) return 'logged_with_newer_sample'
    if (js.some(j => loggedAs.has(j) && loggedAs.get(j) < s)) return 'logged_with_older_sample'
    if (skippedAfter(s, js)) return 'skipped_after_late_update'
    return 'update_without_row'
  }
  const tally = (r, s, missing) => {
    const n = count.get(s) || 0
    if (n === 1) r.samples_with_one_row++
    else if (n > 1) {
      r.samples_with_several_rows++
      if (r.several_rows_examples.length < EXAMPLES) r.several_rows_examples.push({ sample: s, rows: n })
    } else if (pulseWindow.has(s)) r.pulse_window_samples++
    else addMissing(r, missing(s), s, losses.get(s))
  }

  // The start: the first row is the window's first answer
  c.start = { first_row_sample: seq[0], first_answered_sample: updates[0]?.seq ?? null, first_row_is_first_answer: rowUpdate.get(0) === 0 }

  // The session: from the first row on, or from the first sample read after experiment_start if that was before
  const start = Math.min(seq[0], firstAfterStart ?? seq[0])
  const m = newRange(start, c.last_sample)
  for (let s = m.first_sample; s <= m.last_sample; s++) tally(m, s, missingClass)
  m.fraction_without_row = m.samples ? round(m.samples_without_row / m.samples, 3) : null
  m.checked_without_row = m.samples_without_row - m.renderer_loss_samples
  m.low_frame_rate_without_row = LOW_FRAME_RATE_CLASSES.reduce((n, k) => n + m.without_row[k], 0)
  m.unexplained_without_row = m.checked_without_row - m.low_frame_rate_without_row
  // Evidence: the late update behind each skipped_after_late_update sample
  m.skipped_after_late_update_examples = []
  for (let s = m.first_sample; s <= m.last_sample && m.skipped_after_late_update_examples.length < EXAMPLES; s++) {
    if (count.get(s) || pulseWindow.has(s) || missingClass(s) !== 'skipped_after_late_update') continue
    const span = skippedAfter(s, updatesOf.get(s))
    m.skipped_after_late_update_examples.push(`${s}: update ${span.u} logged as sample ${span.s2}`)
  }
  // Evidence: rows logged with a newer sample than their update's own (the defect's other half)
  m.rows_with_newer_sample = 0
  m.newer_sample_examples = []
  for (const [i, j] of rowUpdate) {
    if (updates[j].seq >= start && seq[i] > updates[j].seq) {
      m.rows_with_newer_sample++
      if (m.newer_sample_examples.length < 6) m.newer_sample_examples.push(`update ${updates[j].seq} logged as sample ${seq[i]}`)
    }
  }
  c.session = m
  return c
}

// The parts of the data file every data-row check needs intact
function rowsReadable (c) {
  return !!c && c.rows > 0 && !c.unmapped_timestamps.length && !!c.session
}

export function analyzeSession (dir) {
  const s = readJson(path.join(dir, 'summary.json'), {})
  const mon = readJson(path.join(dir, 'monitor.json'), null)
  const runner = readJson(path.join(dir, 'runner.json'), {})
  const ws = readJsonl(path.join(dir, 'ws.jsonl'))
  const simDir = path.join(dir, 'sim')
  const simLog = readJsonl(path.join(simDir, 'sim.jsonl'))
  const serial = readJsonl(path.join(simDir, 'serial.jsonl'))
  const daq = readJsonl(path.join(simDir, 'daq.jsonl'))
  const F = { dir, summary: s, monitor: mon, runner, proc: processFacts(mon) }

  // ---- backend.log: "<iso> +<ms>ms [out|err] <line>", ms on the harness clock (as quit.requested_ms).
  // line: the position in the log, which orders the backend's own events even if its output is buffered
  const lines = readText(path.join(dir, 'backend.log')).split(/\r?\n/).map(l => {
    const m = /^\S+ \+\s*(\d+)ms \[(?:out|err)\] (.*)$/.exec(l)
    return m ? { ms: Number(m[1]), text: m[2] } : null
  }).filter(Boolean).map((l, i) => ({ ...l, line: i }))
  const grep = (re) => lines.filter(l => re.test(l.text))
  F.log = {
    trial_end: grep(/Trial end detected/).map(l => ({ ms: l.ms, line: l.line, y: Number(/Y=(-?[\d.]+)/.exec(l.text)?.[1]) })),
    rewards: grep(/Reward #\d+ delivered/).map(l => ({ ms: l.ms, line: l.line, trial_time_s: Number(/Trial time: ([\d.]+)/.exec(l.text)?.[1]) })),
    tracebacks: grep(/Traceback \(most recent call last\)/).length,
    errors: grep(/ - ERROR - /).map(l => l.text.replace(/^.* - ERROR - /, '').slice(0, 300)),
    serial_closed: grep(/Serial port closed/).length,
    daq_closed: grep(/DAQ task closed/).length,
    data_closed: grep(/Data file closed/).length,
    shutdown_requested: grep(/Shutdown requested/).map(l => l.ms),
    cleanup_complete: grep(/CLEANUP COMPLETE/).map(l => l.ms),
    watchdog: grep(/Shutdown did not finish in time/).length,
    experiment_started: grep(/Experiment started:/).length,
    register_error: grep(/Error registering experiment: /).map(l => l.text.replace(/^.*Error registering experiment: /, '')),
    experiment_lines: grep(/ - experiments\./).length,
    rehearsal_lines: grep(/ - experiments\.\S+ - \w+ - \[rehearsal_hallway04_experiment\] /).length,
    dry_pulses_ms: grep(/The valve would have been open for \d+ ms/).map(l => Number(/(\d+) ms/.exec(l.text)[1])),
    totals: grep(/Total (trials|rewards): \d+/).map(l => Number(/\d+$/.exec(l.text)[0]))
  }

  // ---- simulated rig
  const activate = simLog.filter(r => r.event === 'activate')
  F.sim = {
    activations: activate.map(a => ({ pid: a.pid, exe: path.basename(a.executable || ''), serial_mode: a.settings?.serial_mode, open_delay_s: a.settings?.open_delay_s, sim_dir: a.settings?.sim_dir })),
    patched: simLog.filter(r => r.event === 'patched').map(r => r.module),
    error_log: fs.existsSync(path.join(simDir, 'sim_error.log'))
  }
  const ev = (name) => serial.filter(r => r.event === name)
  const sent = ev('sent')
  const read = ev('read')
  const streamStart = ev('stream_start')[0]
  F.serial = {
    open: ev('open').length,
    open_failed: ev('open_failed').map(r => ({ mode: r.mode, error: r.error })),
    close: ev('close').length,
    stream_stop: ev('stream_stop').map(r => r.reason),
    received: ev('received').map(r => r.data),
    period_ms: streamStart?.period_ms ?? null,
    sent: sent.length,
    read: read.length,
    dropped: ev('dropped').length,
    sent_contiguous: sent.every((r, i) => r.seq === i + 1),
    read_contiguous: read.every((r, i) => r.seq === i + 1),
    last_read_seq: read.length ? read[read.length - 1].seq : null,
    rate_hz: sent.length > 2 ? round((sent.length - 1) / (sent[sent.length - 1].t - sent[0].t), 2) : null,
    read_latency_ms_median: median(read.map(r => r.latency_ms))
  }

  const tasks = new Map()
  for (const r of daq) {
    if (!r.task) continue
    const key = `${r.pid}:${r.task}`
    if (!tasks.has(key)) tasks.set(key, { key, created: false, writes: [], close: null, errors: [] })
    const t = tasks.get(key)
    if (r.event === 'create') t.created = true
    else if (r.event === 'write') t.writes.push(r)
    else if (r.event === 'close') t.close = r
    else if (r.event === 'write_error') t.errors.push(r.error)
  }
  const pulses = []
  for (const t of tasks.values()) {
    t.writes.forEach((w, i) => {
      if (typeof w.value === 'number' && w.value > 0) {
        const next = t.writes[i + 1]
        pulses.push({ v: w.value, width_ms: next ? round((next.t - w.t) * 1e3, 1) : null, off: next ? next.value : null })
      }
    })
  }
  F.daq = {
    create_failed: daq.filter(r => r.event === 'create_failed').length,
    tasks: [...tasks.values()].map(t => ({ task: t.key, writes: t.writes.length, last: t.writes.length ? t.writes[t.writes.length - 1].value : null, closed: !!t.close, value_at_close: t.close ? t.close.value_at_close : undefined, errors: t.errors })),
    pulses,
    pulse_widths_ms: pulses.map(p => p.width_ms)
  }

  // ---- WebSocket frames as the page saw them
  const of = (dir, type) => ws.filter(r => r.dir === dir && r.type === type)
  const sd = of('in', 'serial_data')
  // position_updates in send order, each marked if the page sent it before experiment_start (the
  // backend was still registering the experiment) and with the newest sample the page had received
  // when it sent it; and the first sample the page received after sending experiment_start: the
  // first sample read after it
  const startAt = ws.findIndex(r => r.dir === 'out' && r.type === 'experiment_start')
  const pu = []
  let newestIn = null
  ws.forEach((r, i) => {
    if (r.dir === 'in' && r.type === 'serial_data' && Number.isInteger(r.seq)) newestIn = Math.max(newestIn ?? r.seq, r.seq)
    if (r.dir === 'out' && r.type === 'position_update') pu.push({ ...r, before_start: startAt >= 0 && i < startAt, newest_received: newestIn })
  })
  const firstAfterStart = startAt < 0 ? null : (ws.slice(startAt).find(r => r.dir === 'in' && r.type === 'serial_data')?.seq ?? null)
  const seqs = sd.map(r => r.seq)
  F.ws = {
    sockets: ws.filter(r => r.dir === 'created').length,
    serial_data_in: sd.length,
    serial_seq_gaps: seqs.slice(1).filter((q, i) => q !== seqs[i] + 1).length,
    position_update_out: pu.length,
    position_confirm_in: of('in', 'position_confirm').length,
    resets_in: of('in', 'position_confirm').filter(r => r.action === 'set').length,
    max_abs_z: round(Math.max(0, ...pu.map(r => Math.abs(r.z || 0))), 2),
    registered_in: of('in', 'experiment_registered').map(r => r.t_ms),
    start_out: of('out', 'experiment_start').map(r => r.t_ms),
    stop_out: of('out', 'experiment_stop').map(r => r.t_ms),
    errors_in: ws.filter(r => r.dir === 'in' && /error/i.test(r.type)).map(r => ({ t_ms: r.t_ms, type: r.type, msg: JSON.stringify(r.msg).slice(0, 300) })),
    renderer_status_out: of('out', 'renderer_status').length
  }

  // ---- a rehearsal: what was done in it, and the messages with which the keys move the animal
  if (s.rehearsal) {
    const at = Object.fromEntries(s.rehearsal.steps.map(({ what, t_ms: t }) => [what, t]))
    const drives = of('out', 'drive')
    // From 0.7 s after the key was let go, since a message holds for 0.5 s, until the walker was asked for
    const atStart = pu.filter(r => r.t_ms > at['key up'] + 700 && r.t_ms < at['walker asked'])
    F.rehearsal = {
      ...s.rehearsal,
      drives: drives.length,
      first_drive_ms: drives[0]?.t_ms ?? null,
      last_drive_ms: drives[drives.length - 1]?.t_ms ?? null,
      driven: [...new Set(drives.map(r => JSON.stringify(r.msg?.data)))],
      stood_at: [...new Set(atStart.map(r => round(r.z, 2)))],
      looked_to: [...new Set(atStart.map(r => Math.round(r.theta * 180 / Math.PI)))], // degrees to the left, in this order
      data_folder: fs.existsSync(path.join(simDir, 'three-maze-data')) ? fs.readdirSync(path.join(simDir, 'three-maze-data')) : []
    }
    F.serial.last_read_seq = seqs[seqs.length - 1] ?? null // the stand-in for the ball keeps no log of its own
  }

  // ---- data file and renderer-status sidecar
  const vd = path.join(simDir, 'three-maze-data', s.rehearsal ? 'rehearsals' : '')
  const listing = fs.existsSync(vd) ? fs.readdirSync(vd) : []
  F.data_files = listing.filter(f => f.endsWith('.txt') && !f.endsWith('.renderer.jsonl'))
  F.sidecars = listing.filter(f => f.endsWith('.renderer.jsonl'))
  if (F.data_files.length) {
    const raw = fs.readFileSync(path.join(vd, F.data_files[0]))
    const text = raw.toString('latin1')
    const parts = text.split('\r\n')
    const partial = parts.pop()
    const rows = parts
    // Columns: x, -y, theta, raw_x, raw_y, water, Teensy timestamp (us), scene name
    const good = rows.filter(r => ROW_RE.test(r)).map(r => {
      const c = r.split('\t')
      return { x: Number(c[0]), y: Number(c[1]), theta: Number(c[2]), ts: Number(c[6]) }
    })
    const ts = good.map(r => r.ts)
    const trialEndRows = good.filter((r, i) => isTrialEndRow(good, i)).length
    const periodUs = (F.serial.period_ms || 50) * 1000
    F.data = {
      file: F.data_files[0],
      bytes: raw.length,
      rows: rows.length,
      bad_rows: rows.length - good.length,
      bad_examples: rows.filter(r => !ROW_RE.test(r)).slice(0, 3),
      ends_with_crlf: partial === '',
      lf_only: (text.match(/\n/g) || []).length - (text.match(/\r\n/g) || []).length,
      ts_non_decreasing: ts.every((t, i) => i === 0 || t >= ts[i - 1]),
      trial_end_rows: trialEndRows,
      last_row_sample: ts.length ? Math.round(ts[ts.length - 1] / periodUs) : null
    }
    F.data.samples_after_last_row = F.serial.last_read_seq !== null && F.data.last_row_sample !== null
      ? F.serial.last_read_seq - F.data.last_row_sample : null
    F.data.coverage = sampleCoverage(good, periodUs, F.serial.last_read_seq, pu, firstAfterStart, rendererLosses(ws))
  }
  if (F.sidecars.length) {
    const recs = readJsonl(path.join(vd, F.sidecars[0]))
    F.sidecar = {
      file: F.sidecars[0],
      lines: recs.length,
      bad_lines: recs.filter(r => r._bad).length,
      messages: [...new Set(recs.map(r => r.message))],
      effective_hz: [...new Set(recs.map(r => r.details?.effectiveHz).filter(x => x !== undefined).map(x => round(x, 2)))],
      dropped_frames: recs.map(r => r.details?.droppedFrames).filter(x => x !== undefined)
    }
  }

  // ---- what was said of the animal: the record beside the data file, and whether a log has any of it
  if (s.animal) {
    const { id, notes } = s.animal.said, files = listing.filter(f => f.endsWith('.operator.jsonl'))
    F.animal = {
      ...s.animal,
      files,
      recorded: files.flatMap(f => readJsonl(path.join(vd, f))).filter(({ action }) => action === 'animal'),
      // What the program writes. The bench itself notes all that goes between its processes (ipc.log, ws.jsonl)
      logs_with_it: ['backend.log', 'renderer.log', 'main.log', 'network.log'].filter(name => [id, notes].some(word => readText(path.join(dir, name)).includes(word)))
    }
  }

  // ---- page, quit, rendering
  // Each time the page was looked at (harness/main.cjs pageState), and what the last one says
  const states = s.dom || []
  const page = states[states.length - 1]
  F.page = { states, error_overlay: page?.errorOverlay ?? null, pointer: page?.pointer ?? null }
  F.quit = {
    requested_ms: s.quit?.requested_ms ?? null,
    duration_ms: s.quit?.duration_ms ?? null,
    events: (s.quit?.events || []).map(e => e.event),
    stop_timeout_fired: !!s.quit?.stop_timeout_fired,
    backend_exited_before_quit: s.quit?.backend_exited_before_quit ?? null
  }
  const pps = (s.window?.paints_per_second || []).slice(1, -1)
  F.render = {
    component: s.renderer?.component ?? null,
    paints_per_s_median: median(pps),
    shots: (s.shots || []).map(x => ({
      name: x.name, std: x.scene_region?.std ?? null, blank: x.blank, error: x.error || x.reason || null,
      brightest: x.brightest ?? null, upper_right: x.upper_right?.max ?? null
    })),
    webgl: s.gpu?.webgl?.renderer ?? null,
    frame_clock_warnings: s.renderer?.frame_clock_warnings ?? null
  }

  // ---- the stimulus blanked: what the page received and sent while it was, and at other times
  if (s.blank?.length === 2) {
    const [from, to] = s.blank.map(step => step.t_ms)
    const during = (test) => ({
      samples: sd.filter(test).length,
      positions: pu.filter(test).length,
      frame_rates: of('out', 'renderer_status').filter(test).map(r => round(r.msg?.data?.details?.effectiveHz, 2))
    })
    F.blank = { steps: s.blank, operator: s.operator.map(answer => answer.error ?? answer.type), blanked: during(r => r.t_ms >= from && r.t_ms < to), else: during(r => r.t_ms < from || r.t_ms >= to) }
  }

  // ---- gate mode's bundle (plan item REN-14), when the session ran in gate mode
  if (fs.existsSync(path.join(dir, 'gate'))) F.gate = analyzeGateBundle(path.join(dir, 'gate'))

  // ---- what the scene window requested (network.log: "<iso> +<ms>ms <status|ERROR ...> <method> <type> <url>[ (cache)]")
  F.requests = readText(path.join(dir, 'network.log')).split(/\r?\n/).filter(Boolean).map(l => {
    const parts = l.replace(/ \(cache\)$/, '').split(' ')
    return parts[parts.length - 1]
  })
  return F
}

/**
 * Rig mode (plan item REN-26): the harness served the build as electron/main.js does in rig mode, and
 * the scene window loaded only that build. Every http(s) request went to the served build's origin,
 * none to a localhost URL (the Vite dev server's), none to a dev-server path (the HMR client
 * /@vite/client, /@id/, /@fs/, node_modules), and every request found its file; the page's only
 * WebSocket is the backend's.
 */
export function rigModeFacts (F) {
  const b = F.summary.build || {}
  let origin = null
  try { origin = new URL(b.url).origin } catch {}
  const parsed = F.requests.map(u => { try { return new URL(u) } catch { return null } })
  const web = parsed.filter(u => u && (u.protocol === 'http:' || u.protocol === 'https:'))
  const devPath = /\/@vite\/|\/@id\/|\/@fs\/|\/node_modules\/|[?&]t=\d/
  const backendPort = String(F.summary.ports?.ws ?? '')
  const sockets = (F.summary.ws?.sockets || []).map(x => x.url)
  return {
    kind: b.kind ?? null,
    sha256: b.sha256 ?? null,
    files: b.files ?? null,
    served: b.requests?.served ?? null,
    not_found: b.requests?.not_found ?? null,
    requests: F.requests.length,
    http_requests: web.length,
    localhost: web.filter(u => u.hostname === 'localhost').map(u => u.href),
    other_origin: web.filter(u => u.origin !== origin).map(u => u.href),
    dev_server_paths: web.filter(u => devPath.test(u.pathname + u.search)).map(u => u.href),
    sockets,
    other_sockets: sockets.filter(u => { try { return new URL(u).port !== backendPort } catch { return true } }),
    unparsed: F.requests.filter((u, i) => !parsed[i]).slice(0, 5)
  }
}

// ---------------------------------------------------------------- checks
// A check result is { name, ok, detail }. A failing check whose failure is expected in this run (a
// known product defect) also carries known_failure: the reason, and the runner reports it on its own
// line as KNOWN FAILURE instead of failing the scenario. A passing check never carries it. A scenario that is
// another one and more adds its checks to that one's `list`.
function makeChecks (list = []) {
  const check = (name, ok, detail = '', { knownFailure = null } = {}) => {
    const rec = { name, ok: !!ok, detail: typeof detail === 'string' ? detail : JSON.stringify(detail) }
    if (!ok && knownFailure) rec.known_failure = knownFailure
    list.push(rec)
    return !!ok
  }
  return { list, check }
}

// The three known v0.3 data-logging defects (test/e2e/README.md, Known limits), each with its own check
// so that a change in any of them shows: one in the backend (the low-frame-rate defect) and two in the
// renderer (the reset-frame loss and the overwrite between frames). Phase 1 removes all three code
// paths; then all three checks must pass.
//
// The low-frame-rate defect shows with software rendering (16-26 frames/s): the run used
// --software-gl, or Chromium fell back to SwiftShader. With a GPU it is an ordinary failure
export const KNOWN_V03_LOGGING_DEFECT = 'v0.3 low-frame-rate defect in experiments/hallway04_experiment.py:447-486, ' +
  'expected with software rendering: a position_update that arrives after the next sample was read is logged with ' +
  "that newer sample's timestamp and the next update is skipped as a duplicate, so the update's own sample gets no " +
  "data row; when it is logged two or more samples late, the skipped update's sample gets none either " +
  '(test/e2e/README.md, Known limits)'
// The renderer's two losses show in every rendering mode: a reset arrives with a sample only now and
// then, and a stalled main thread lets two samples arrive between frames on a GPU too
export const KNOWN_V03_RESET_FRAME_LOSS = 'v0.3 reset-frame loss in src/scenes/serial/PythonCustomScene.vue:214, ' +
  "expected in every rendering mode: when the reset (position_confirm, action 'set') reaches the renderer in the same " +
  'frame as a new serial_data, the reset clears that sample (pendingSerialData = null), so the renderer sends no ' +
  'position_update for it and it gets no data row (test/e2e/README.md, Known limits)'
export const KNOWN_V03_OVERWRITE = 'v0.3 overwrite between frames in src/scenes/serial/PythonCustomScene.vue:300, ' +
  'expected in every rendering mode whenever two serial_data arrive between two frames (a slow or stalled frame): ' +
  'handleSerialData replaces the older sample before a frame takes it, so its rotation step is never applied, the ' +
  'renderer sends no position_update for it and it gets no data row (test/e2e/README.md, Known limits)'

export function softwareRendering (F, { softwareGl = false } = {}) {
  return !!softwareGl || /swiftshader/i.test(F.render?.webgl || '')
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// The note in a data-row check's evidence when the renderer lost samples of its range
const rendererLossNote = (r) => r && r.renderer_loss_samples
  ? { renderer_loss_note: `${plural(r.renderer_loss_samples, 'sample')} without a row ${r.renderer_loss_samples === 1 ? 'was' : 'were'} lost in the renderer (` +
      RENDERER_LOSS_CLASSES.filter(k => r.without_row[k]).map(k => `${r.without_row[k]} ${k}`).join(', ') +
      '); data_rows_reset_frame_loss and data_rows_overwritten_between_frames judge them, this check the other samples' }
  : {}

/**
 * data_rows_one_per_sample: one row per sample from the start of the session on (sampleCoverage),
 * except the samples the renderer lost (RENDERER_LOSS_CLASSES), which their own checks judge. A known
 * failure only with software rendering, and only if every sample it judges without a row has one of
 * the low-frame-rate defect's two signatures (LOW_FRAME_RATE_CLASSES: its update was logged with a
 * newer sample's timestamp, or skipped after an older update was logged two or more samples late):
 * any other sample without a row, any sample with several rows, and any other problem make it an
 * ordinary failure, in every rendering mode
 */
function dataRowsCheck (F, check, opts) {
  const c = F.data?.coverage
  const m = c?.session
  const readable = rowsReadable(c)
  const ok = readable && c.first_sample_after_start !== null && m.samples > 0 && m.checked_without_row === 0 &&
    m.samples_with_several_rows === 0 && !c.resets_without_trial_end_row.length && !c.beyond_last_read
  const signatureOnly = readable && m.checked_without_row > 0 && m.unexplained_without_row === 0 &&
    m.samples_with_several_rows === 0 && !c.resets_without_trial_end_row.length && !c.beyond_last_read
  const known = !ok && signatureOnly && c.first_sample_after_start !== null && softwareRendering(F, opts)
  const detail = !c
    ? { data_files: F.data_files }
    : {
        samples: m?.samples ?? null,
        from_sample: m?.first_sample ?? null,
        to_sample: m?.last_sample ?? null,
        samples_with_one_row: m?.samples_with_one_row ?? null,
        pulse_window_samples: m?.pulse_window_samples ?? null,
        samples_without_row: m?.samples_without_row ?? null,
        judged_here_without_row: m?.checked_without_row ?? null,
        without_row: m?.without_row ?? null,
        ...rendererLossNote(m),
        ...(m && m.skipped_after_late_update_examples.length
          ? { skipped_after_late_update: m.skipped_after_late_update_examples }
          : {}),
        samples_with_several_rows: m?.samples_with_several_rows ?? null,
        ...(m && m.low_frame_rate_without_row && !softwareRendering(F, opts)
          ? { note: 'logged_with_newer_sample and skipped_after_late_update are the signatures of the v0.3 low-frame-rate defect; they are a known failure only with software rendering' }
          : {}),
        without_row_examples: m?.without_row_examples ?? null,
        several_rows_examples: m?.several_rows_examples ?? null,
        resets_without_trial_end_row: c.resets_without_trial_end_row,
        unmapped_timestamps: c.unmapped_timestamps,
        beyond_last_read: c.beyond_last_read,
        first_sample_after_start: c.first_sample_after_start,
        fraction_without_row: m?.fraction_without_row ?? null,
        rows: c.rows,
        rows_with_newer_sample: m?.rows_with_newer_sample ?? null,
        newer_sample_examples: m?.newer_sample_examples ?? null,
        position_update_out: F.ws.position_update_out
      }
  const skipped = m?.without_row.skipped_after_late_update || 0
  const reason = known
    ? `${m.checked_without_row} of ${m.samples} samples from sample ${m.first_sample} on have no row, each with the ` +
      (skipped
        ? `defect's signature: ${m.without_row.logged_with_newer_sample} logged_with_newer_sample (its update was logged with a newer ` +
          `sample's timestamp) and ${skipped} skipped_after_late_update (its update was skipped after an older one was logged two ` +
          `or more samples late: ${m.skipped_after_late_update_examples.slice(0, 3).join(', ')}${skipped > 3 ? ', ...' : ''})`
        : "defect's signature (its update was logged with a newer sample's timestamp)") +
      (m.renderer_loss_samples ? ` (not counting ${plural(m.renderer_loss_samples, 'sample')} lost in the renderer, judged by their own checks)` : '') +
      `: ${KNOWN_V03_LOGGING_DEFECT}`
    : null
  check('data_rows_one_per_sample', ok, detail, { knownFailure: reason })
}

/** Whether the page was gone before the backend stopped: after a crash, or because its window was closed */
const pageGoneFirst = (F, afterCrash) => afterCrash || F.summary.quit?.path === 'close-window'

/**
 * data_rows_match_position_updates: every data row except the reset rows was logged by a
 * position_update the renderer sent (same x, y and theta, matched in order). The v0.3 backend writes
 * rows only for position_updates and the reset row, so a row without one is an ordinary failure in
 * every rendering mode. One exception, after a crash (afterCrash) and after a quit by closing the scene
 * window: the rows after the last row that matched, each logged with a sample newer than the last
 * update in ws.jsonl, are not judged (rows_after_capture). ws.jsonl's capture ends with Electron or with
 * the window, whose page answers samples while it closes, and the backend still logs those updates
 */
export function rowsFromUpdatesCheck (F, check, { afterCrash = false } = {}) {
  const c = F.data?.coverage
  const readable = rowsReadable(c)
  const excused = readable && pageGoneFirst(F, afterCrash) ? c.rows_after_capture : 0
  const judged = readable ? c.rows_without_update - excused : null
  const ok = readable && judged === 0
  check('data_rows_match_position_updates', ok, !c
    ? { data_files: F.data_files }
    : {
        rows: c.rows,
        reset_rows: c.reset_rows,
        rows_matched_to_updates: c.rows_matched_to_updates,
        rows_without_update: c.rows_without_update,
        judged_rows_without_update: judged,
        rows_without_update_examples: c.rows_without_update_examples,
        ...(excused
          ? {
              rows_after_capture: excused,
              rows_after_capture_note: 'not judged: logged after the last row that matched, with a sample newer than the last ' +
                `update in ws.jsonl (${c.last_update_in_ws}), whose capture had ended`,
              rows_after_capture_examples: c.rows_after_capture_examples
            }
          : {}),
        position_updates: c.position_updates,
        unmapped_timestamps: c.unmapped_timestamps
      })
}

/**
 * data_rows_session_start: the window answered no sample before experiment_start, while the backend was
 * still registering its experiment. Then it answered the newest one that it had, or one that came after
 * that, and the first data row is that answer
 */
export function sessionStartCheck (F, check) {
  const c = F.data?.coverage
  const first = c?.start
  const ok = rowsReadable(c) && c.first_sample_after_start !== null && c.position_updates_before_start === 0 &&
    first.first_row_is_first_answer && first.first_answered_sample >= c.first_sample_after_start - 1 &&
    first.first_row_sample >= first.first_answered_sample
  check('data_rows_session_start', ok, !c
    ? { data_files: F.data_files }
    : {
        ...first,
        first_sample_after_start: c.first_sample_after_start,
        position_updates_sent_before_start: c.position_updates_before_start,
        experiment_start_sent: F.ws.start_out.length,
        unmapped_timestamps: c.unmapped_timestamps
      })
}

/**
 * data_rows_reset_frame_loss and data_rows_overwritten_between_frames: the renderer lost no sample
 * of the session with this loss's signature (rendererLosses). Each fails only on such samples, and
 * then as a known failure in every rendering mode; its line gives the count and every sample number.
 * A sample without a position_update but without either signature is no_position_update, an ordinary
 * failure of data_rows_one_per_sample
 */
const RENDERER_LOSS_CHECKS = {
  reset_frame_loss: {
    name: 'data_rows_reset_frame_loss',
    known: KNOWN_V03_RESET_FRAME_LOSS,
    signature: "the first sample a frame could take after a reset (position_confirm, action 'set'), at most " +
      `${RESET_FRAME_MS} ms after it and with no update in between; one sample per reset at most`,
    window: (w) => `${w.sample}: ${w.after_set_ms} ms after a reset, between updates ${w.update_before ?? '-'} and ${w.update_after}`
  },
  overwritten_between_frames: {
    name: 'data_rows_overwritten_between_frames',
    known: KNOWN_V03_OVERWRITE,
    signature: `the next serial_data, a newer sample, arrived at most ${OVERWRITE_BURST_MS} ms later (one burst) and before the next update`,
    window: (w) => `${w.sample}: replaced by ${w.replaced_by} ${w.replaced_after_ms} ms later, before update ${w.update_after}`
  }
}

function rendererLossCheck (F, check, cls) {
  const spec = RENDERER_LOSS_CHECKS[cls]
  const c = F.data?.coverage
  const readable = rowsReadable(c)
  const lost = readable ? c.session.renderer_loss[cls] : []
  const ok = readable && lost.length === 0
  const samples = lost.map(w => w.sample)
  const detail = !c
    ? { data_files: F.data_files }
    : {
        samples_lost: lost.length,
        samples: spans(samples),
        signature: spec.signature,
        windows: lost.slice(0, EXAMPLES),
        resets_received: F.ws.resets_in,
        serial_data_in: F.ws.serial_data_in,
        position_update_out: F.ws.position_update_out,
        counted_from_sample: c.session?.first_sample ?? null,
        counted_to_sample: c.last_sample,
        unmapped_timestamps: c.unmapped_timestamps
      }
  const shown = lost.slice(0, EXAMPLES).map(spec.window).join('; ') + (lost.length > EXAMPLES ? '; ...' : '')
  const reason = !ok && readable && lost.length
    ? `${plural(lost.length, 'sample')} (${spans(samples)}) without a position_update or a row, ` +
      `${lost.length === 1 ? '' : 'each '}with this loss's signature (${shown}): ${spec.known}`
    : null
  check(spec.name, ok, detail, { knownFailure: reason })
}

// The five data-row checks of a session
function dataRowChecks (F, check, opts) {
  sessionStartCheck(F, check)
  dataRowsCheck(F, check, opts)
  for (const cls of RENDERER_LOSS_CLASSES) rendererLossCheck(F, check, cls)
  rowsFromUpdatesCheck(F, check, opts)
}

function harnessChecks (F, check, { expectFinished = true } = {}) {
  const s = F.summary
  if (expectFinished) {
    check('harness_finished', s.result?.finished === true && !s.result?.harness_timeout && !s.result?.fatal &&
      F.runner.electron_exit?.code === 0 && !F.runner.electron_killed_by_runner,
    { result: s.result, electron_exit: F.runner.electron_exit, killed_by_runner: F.runner.electron_killed_by_runner })
  }
  // The harness repeats the order in which electron/main.js starts. These flags record that main.js still has it: a
  // change there must be mirrored in harness/main.cjs
  const rm = s.main_js?.rig_mode
  const gm = s.main_js?.gate_mode
  const prefixed = (name, o) => Object.entries(o || {}).map(([k, v]) => [`${name}.${k}`, v])
  const flags = [...prefixed('rig_mode', rm), ...prefixed('gate_mode', gm)]
  check('harness_matches_main_js', !!rm && !!gm && flags.every(([, v]) => v === true),
    { rig_mode: rm ?? null, gate_mode: gm ?? null, not_matching: flags.filter(([, v]) => v !== true).map(([k]) => k), main_js: s.main_js?.file ?? null })
  // The window that the program asks for (electron/sceneWindows.cjs), which the harness paints offscreen: all of a
  // screen, but for a rehearsal on a PC with one
  const asked = s.window?.asked_for
  const isBeside = !!s.rehearsal && s.window?.displays?.length === 1
  check('stimulus_window_fills_its_screen', !!asked && s.window.told_to_show_ms > 0 && asked.fullscreen === !isBeside && (isBeside ||
    (s.window.told_full_screen === true && asked.bounds.join() === Object.values(s.window.target_display.bounds).join())),
  { asked_for: asked ?? null, told_full_screen: s.window?.told_full_screen, told_to_show_ms: s.window?.told_to_show_ms, screen: s.window?.target_display ?? null })
  const r = rigModeFacts(F)
  check('rig_mode_built_renderer', r.kind === 'rig' && /^[0-9a-f]{64}$/.test(r.sha256 || '') && r.served > 0 && r.not_found === 0 &&
    r.http_requests > 0 && r.localhost.length === 0 && r.other_origin.length === 0 && r.dev_server_paths.length === 0 &&
    r.other_sockets.length === 0 && r.unparsed.length === 0, r)
  // Zooming the control window, before the scene window opens and after, leaves the stimulus as it is
  const zoom = s.window?.zoom
  const ratio = F.page.states[0]?.device_pixel_ratio
  check('zoom_of_the_control_window_stays_there', zoom?.control.join() === '1,2' && zoom.scene.join() === '0,0' &&
    ratio === s.window.offscreen_device_scale_factor,
  { zoom_levels: zoom ?? null, device_pixel_ratio: ratio ?? null, of_the_display: s.window?.offscreen_device_scale_factor })
  const spawn = s.backend?.spawn
  check('backend_started_detached_pythonw', s.backend?.ready === true && /pythonw\.exe$/i.test(spawn?.command || '') &&
    spawn?.detached === true && spawn?.stdio?.[0] === 'pipe' && Object.values(spawn?.extra_env_in_spawn || {}).every(Boolean),
  { ready: s.backend?.ready, start_error: s.backend?.start_error, command: spawn && path.basename(spawn.command), detached: spawn?.detached, stdin: spawn?.stdio?.[0], env: spawn?.extra_env_in_spawn })
}

function simActiveCheck (F, check, serialMode) {
  const interp = F.proc.interpreter
  const act = F.sim.activations
  check('sim_active_in_backend', act.length === 1 && (!interp || act[0].pid === interp.pid) &&
    act[0].serial_mode === serialMode && F.sim.patched.includes('serial') && !F.sim.error_log,
  { activations: act, interpreter_pid: interp?.pid, patched: F.sim.patched, sim_error_log: F.sim.error_log })
}

function windowAndProcessChecks (F, check) {
  const mon = F.monitor
  check('no_visible_window', !!mon && mon.visible_windows_of_tree.length === 0 && !F.summary.window?.shown,
    mon ? { visible_windows_of_tree: mon.visible_windows_of_tree, shown: !!F.summary.window?.shown } : 'no monitor.json')
  const before = new Set(F.runner.probe_before || [])
  const newProbe = (F.runner.probe_during || []).filter(l => !before.has(l))
  check('no_console_window', !!mon && mon.new_console_windows.length === 0 && newProbe.length === 0 && F.runner.probe_during !== undefined,
    { monitor_new_console_windows: mon?.new_console_windows, probe_new: newProbe, probed: F.runner.probe_during !== undefined })
  check('nothing_left_running', !!mon && F.proc.leftovers.length === 0 && F.proc.not_exited.length === 0 &&
    F.proc.killed_by_monitor.length === 0 && !F.runner.monitor_killed_by_runner && !F.runner.electron_killed_by_runner,
  { leftovers: F.proc.leftovers, not_exited: F.proc.not_exited, killed_by_monitor: F.proc.killed_by_monitor, tracked: F.proc.procs.length })
}

function gracefulQuitCheck (F, check) {
  const ev = F.quit.events
  const backendExit = ev.indexOf('backend-exit')
  const willQuit = ev.indexOf('will-quit')
  check('graceful_quit', F.log.shutdown_requested.length > 0 && F.log.cleanup_complete.length > 0 &&
    backendExit >= 0 && willQuit > backendExit && !F.quit.stop_timeout_fired && F.log.watchdog === 0 &&
    F.summary.backend?.exit?.code === 0,
  { quit_ms: F.quit.duration_ms, events: ev, shutdown_requested: F.log.shutdown_requested.length, cleanup_complete: F.log.cleanup_complete.length, stop_timeout_fired: F.quit.stop_timeout_fired, backend_exit: F.summary.backend?.exit, watchdog: F.log.watchdog })
}

// pulses: 'some' (rewards expected), 'none' (no reward may happen) or 'any'
function outputsSafeCheck (F, check, { pulses }) {
  const tasks = F.daq.tasks
  const n = F.daq.pulses.length
  const ok = F.daq.pulses.every(p => p.off === 0) &&
    tasks.every(t => t.closed && (t.writes === 0 || t.last === 0) && (t.value_at_close === 0 || t.value_at_close === null) && !t.errors.length) &&
    (pulses === 'some' ? n > 0 : pulses === 'none' ? n === 0 : true)
  check('pulses_end_at_0V_and_daq_closed', ok, { pulses: n, expected: pulses, widths_ms: F.daq.pulse_widths_ms, offs: [...new Set(F.daq.pulses.map(p => p.off))], tasks })
}

function serialClosedCheck (F, check) {
  check('serial_port_closed', F.serial.open > 0 && F.serial.close === F.serial.open && F.serial.stream_stop.length > 0,
    { open: F.serial.open, close: F.serial.close, stream_stop: F.serial.stream_stop })
}

/**
 * data_file_complete: one data file of whole rows, up to the last samples that the backend read. Rows are
 * written per position_update, so they stop with the page. If it is gone first, the backend still reads
 * samples until it notices that (after a crash by a poll every 0.2 s) and has closed the port
 */
export function dataFileCheck (F, check, { afterCrash = false } = {}) {
  const d = F.data
  const maxSamplesShort = pageGoneFirst(F, afterCrash) ? 10 : 3
  check('data_file_complete', F.data_files.length === 1 && d && d.rows > 0 && d.bad_rows === 0 && d.ends_with_crlf &&
    d.lf_only === 0 && d.ts_non_decreasing && d.samples_after_last_row !== null && d.samples_after_last_row >= 0 &&
    d.samples_after_last_row <= maxSamplesShort,
  d ? { file: d.file, rows: d.rows, bad_rows: d.bad_rows, bad_examples: d.bad_examples, ends_with_crlf: d.ends_with_crlf, lf_only: d.lf_only, samples_after_last_row: d.samples_after_last_row, max: maxSamplesShort } : { data_files: F.data_files })
}

function registrationCheck (F, check) {
  check('registration_ok', F.ws.registered_in.length === 1 && F.ws.start_out.length === 1 &&
    F.ws.start_out[0] >= F.ws.registered_in[0] && F.ws.errors_in.length === 0 && !F.page.error_overlay,
  { registered_ms: F.ws.registered_in, start_ms: F.ws.start_out, errors: F.ws.errors_in, overlay: F.page.error_overlay })
}

function noErrorsCheck (F, check) {
  const r = F.summary.renderer || {}
  check('no_errors_or_tracebacks', F.log.tracebacks === 0 && F.log.errors.length === 0 && r.error_count === 0 &&
    !r.gone && !(r.failed_loads || []).length && !(r.network_errors || []).length && !(r.preload_errors || []).length &&
    !(F.summary.main_process?.console_errors || []).length && !(F.summary.main_process?.uncaught || []).length,
  { tracebacks: F.log.tracebacks, backend_errors: F.log.errors, renderer_errors: r.errors, network_errors: r.network_errors, main_errors: F.summary.main_process })
}

/**
 * Pair rewards with trials in log order: each trial end must be followed by its reward before the
 * next trial end. Only the final trial may lack one, and only if it ended less than 1 s before the
 * quit (the stop cancelled its pulse). A reward with no trial end before it, or a second reward for
 * one trial, is stray.
 */
export function pairTrialsAndRewards (F) {
  const events = [...F.log.trial_end.map(t => ({ kind: 'trial', ...t })), ...F.log.rewards.map(r => ({ kind: 'reward', ...r }))]
    .sort((a, b) => a.line - b.line)
  const trials = []
  const stray = []
  for (const e of events) {
    if (e.kind === 'trial') trials.push({ trial: trials.length + 1, end_ms: e.ms, reward_ms: null })
    else if (trials.length && trials[trials.length - 1].reward_ms === null) trials[trials.length - 1].reward_ms = e.ms
    else stray.push(e.ms)
  }
  const unrewarded = trials.filter(t => t.reward_ms === null)
  const last = trials[trials.length - 1]
  const quitMs = F.quit.requested_ms
  const lastCutByQuit = unrewarded.length === 1 && unrewarded[0] === last && quitMs !== null && last.end_ms >= quitMs - 1000
  return { trials, stray, unrewarded: unrewarded.map(t => t.trial), lastCutByQuit, ok: stray.length === 0 && (unrewarded.length === 0 || lastCutByQuit) }
}

/**
 * The scene window shows the animal the stimulus and nothing else: whenever the bench looked at the page, the canvas
 * was all there was to see and lay on top everywhere, without a mouse pointer; and nothing in the page changed from its
 * first frame to the last look, by an observer that had seen the page being built. In the pictures nothing is brighter
 * than the walls of the hallway, about 115 of 255, as writing would be, and at least one shows a wall in full light in the
 * upper right corner, which a box over it would darken. The pictures are not looked at if the maze has a sky, which is as
 * bright as writing
 */
export function stimulusChecks (F, check, { sky = false } = {}) {
  const states = F.page.states
  const last = states[states.length - 1]
  check('nothing_but_the_stimulus_in_the_page', !!last && last.first_frame_ms > 0 && last.changes_before > 0 && last.changes === 0 &&
    states.every(s => s.others?.length === 0 && s.text === '' && s.on_top.join() === 'canvas' && s.pointer.join() === 'none'),
  states.map(({ name, others, text, on_top: onTop, pointer, first_frame_ms: firstFrame, changes_before: before, changes, examples, error }) =>
    ({ name, others, text, on_top: onTop, pointer, first_frame_ms: firstFrame, changes_before: before, changes, examples, error })))
  if (sky) return
  const shots = F.render.shots
  check('upper_right_corner_shows_the_maze', shots.every(x => x.brightest > 0 && x.brightest <= 130) && shots.some(x => x.upper_right >= 100), shots)
}

/** S1: a session against the simulated Teensy (also used for the close-window quit path) */
export function checkSessionOk (F, { minTrials = 1, softwareGl = false, sky = false } = {}) {
  const { list, check } = makeChecks()
  harnessChecks(F, check)
  simActiveCheck(F, check, 'ok')
  registrationCheck(F, check)
  // A shot taken right at the end of a trial shows little but the plain end wall and looks "blank";
  // so: every shot was captured, and at least one shows the textured hallway
  check('scene_rendered', F.render.component === 'PythonCustomScene' && F.render.shots.length >= 2 &&
    F.render.shots.every(x => !x.error && x.std !== null) && F.render.shots.some(x => x.blank === false) &&
    F.render.paints_per_s_median > 0,
  { component: F.render.component, shots: F.render.shots, paints_per_s_median: F.render.paints_per_s_median, webgl: F.render.webgl })
  stimulusChecks(F, check, { sky })
  // The renderer sends one position_update per frame that consumed a sample (frames drive the data,
  // ADR-0003), so the ratio falls with the frame rate: 0.5 still passes at about 10 frames/s
  const sr = F.serial
  check('closed_loop_runs', sr.sent > 0 && sr.sent_contiguous && sr.read_contiguous && sr.dropped === 0 &&
    sr.rate_hz >= 19 && sr.rate_hz <= 21 && F.ws.serial_data_in >= 50 && F.ws.serial_seq_gaps === 0 &&
    F.ws.position_update_out >= 0.5 * F.ws.serial_data_in && F.ws.max_abs_z > 10,
  { sent: sr.sent, read: sr.read, rate_hz: sr.rate_hz, dropped: sr.dropped, serial_data_in: F.ws.serial_data_in, seq_gaps: F.ws.serial_seq_gaps, position_update_out: F.ws.position_update_out, update_ratio: round(F.ws.position_update_out / Math.max(1, F.ws.serial_data_in), 3), max_abs_z: F.ws.max_abs_z })

  // Trials, rewards (log), pulses (DAQ) and trial-end rows (data file) must agree, each reward after
  // its own trial end. The one allowed difference: the final trial, if it ended less than 1 s before
  // the quit, may have lost its reward to the stop (its pulse, if started, still ends at 0 V)
  const trials = F.log.trial_end.length
  const rewards = F.log.rewards.length
  const pulses = F.daq.pulses.length
  const pairing = pairTrialsAndRewards(F)
  const cutByQuit = pairing.lastCutByQuit
  const trialsOk = trials >= minTrials && pairing.ok &&
    (pulses === rewards || (cutByQuit && pulses === rewards + 1)) && F.data?.trial_end_rows === trials
  const unexplained = pairing.unrewarded.length - (cutByQuit ? 1 : 0)
  check('trials_and_rewards_match', trialsOk,
    {
      trials, rewards, pulses, data_trial_end_rows: F.data?.trial_end_rows, min_trials: minTrials,
      unrewarded_trials: pairing.unrewarded, stray_rewards_ms: pairing.stray, last_trial_cut_by_quit: cutByQuit,
      trial_end_and_reward_ms: pairing.trials.map(t => [t.end_ms, t.reward_ms]), quit_requested_ms: F.quit.requested_ms,
      trial_times_s: F.log.rewards.map(r => r.trial_time_s),
      ...(unexplained > 0 && trials - (F.data?.trial_end_rows ?? trials) === unexplained
        ? { note: 'each unrewarded trial also lacks its trial-end row: the trial-end update was skipped as a duplicate, the known v0.3 defect (README, Known limits)' }
        : {})
    })
  outputsSafeCheck(F, check, { pulses: minTrials > 0 ? 'some' : 'any' })
  serialClosedCheck(F, check)
  dataFileCheck(F, check)
  dataRowChecks(F, check, { softwareGl })
  check('data_file_closed_by_backend', F.log.data_closed === 1 && F.log.serial_closed === 1 && F.log.daq_closed === 1,
    { data_file_closed: F.log.data_closed, serial_port_closed: F.log.serial_closed, daq_task_closed: F.log.daq_closed })
  const sc = F.sidecar
  check('renderer_status_sidecar', !!sc && sc.lines >= 1 && sc.bad_lines === 0 && sc.lines <= F.ws.renderer_status_out,
    sc ? { ...sc, renderer_status_sent: F.ws.renderer_status_out } : { sidecars: F.sidecars, renderer_status_sent: F.ws.renderer_status_out })
  animalCheck(F, check)
  gracefulQuitCheck(F, check)
  noErrorsCheck(F, check)
  windowAndProcessChecks(F, check)
  return list
}

/**
 * All that was said of the animal is once in the record beside the data file, under the name of that, and nothing of it
 * is in a log. The program hears once that it has run: from then on it is one of those that can be chosen.
 */
function animalCheck (F, check) {
  const { said, ran, files, recorded, logs_with_it: logs } = F.animal
  check('animal_is_recorded_beside_the_data_and_in_no_log',
    files.join() === F.data_files.map(file => file.replace(/\.txt$/, '.operator.jsonl')).join() && isDeepStrictEqual(recorded.map(line => line.arguments), [said]) &&
    isDeepStrictEqual(ran, [said]) && !logs.length, F.animal)
}

/**
 * The stimulus blanked for some seconds: the screenshot in the middle, which is taken meanwhile, is black in every
 * pixel, and no other is; and it was black, and the maze again, within half a second. Most of that is the way of the
 * message and of the offscreen picture: on a loaded PC they took 0.2 s. While it is black the page sends positions for as
 * many of the samples as otherwise (the data-row checks look at each), and its frame clock reports the same frame rate.
 * It reports every 300 frames: with software rendering that is too rare to be sure of a report. The backend answers
 * that the operator's two steps are done
 */
export function blankChecks (F, check, { softwareGl = false } = {}) {
  const pictures = F.render.shots.map(({ name, brightest }) => ({ name, brightest }))
  const { steps, operator, blanked, else: otherwise } = F.blank ?? {}
  check('operator_steps_done', operator?.join() === 'observing,operator_done,operator_done', operator ?? 'the stimulus was not blanked')
  check('blanked_picture_is_black', pictures.length > 1 && pictures.every(x => (x.brightest === 0) === (x.name === 'mid')) && !!steps &&
    steps.every(step => step.painted_after_ms !== null && step.painted_after_ms <= 500), { pictures, steps: steps ?? null })
  check('session_goes_on_while_blanked', blanked?.samples > 0 &&
    blanked.positions / blanked.samples >= 0.8 * otherwise.positions / otherwise.samples &&
    (blanked.frame_rates.length > 0 || softwareRendering(F, { softwareGl })) &&
    Math.min(...blanked.frame_rates) >= 0.9 * Math.min(...otherwise.frame_rates),
  F.blank ?? 'the stimulus was not blanked')
}

/** S1 under a sky, with the stimulus blanked for some seconds */
export function checkSessionBlank (F, options = {}) {
  const { list, check } = makeChecks(checkSessionOk(F, { ...options, sky: true }))
  blankChecks(F, check, options)
  return list
}

/**
 * Calls onEvent with each event of a Chromium JSON trace ({"traceEvents": [...], ...} or a bare
 * array), reading the file in chunks of chunkBytes. A gate session's trace outgrows the longest
 * string V8 holds (2^29 - 24 characters, about 512 MiB: some 5 minutes of the S1 scene at about
 * 1.7 MB of trace per second), so it cannot be read as one string with JSON.parse. The scan follows
 * the JSON's strings and brackets and does not depend on the file's lines. Returns the number of
 * events; throws if the file has no events array or ends inside it (a trace cut short).
 */
export function forEachTraceEvent (file, onEvent, { chunkBytes = 4 << 20 } = {}) {
  const fd = fs.openSync(file, 'r')
  const decoder = new StringDecoder('utf8')
  const buffer = Buffer.allocUnsafe(chunkBytes)
  let head = '' // the text before the events array, until its '[' is found
  let inArray = false
  let done = false
  let depth = 0
  let inString = false
  let escaped = false
  let pending = '' // the start of an event that the chunk read before ended inside
  let events = 0
  const scan = (text) => {
    if (!inArray) {
      head += text
      const start = /^\s*\[/.exec(head) || /"traceEvents"\s*:\s*\[/.exec(head)
      if (!start) {
        if (head.length > 1 << 20) throw new Error('no traceEvents array in the first MiB')
        return
      }
      inArray = true
      text = head.slice(start.index + start[0].length)
      head = ''
    }
    let from = depth > 0 ? 0 : -1
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i)
      if (inString) {
        if (escaped) escaped = false
        else if (c === 92) escaped = true // backslash
        else if (c === 34) inString = false // quotation mark
        continue
      }
      if (c === 34) {
        inString = true
      } else if (c === 123 || c === 91) { // '{' or '['
        if (depth === 0) from = i
        depth++
      } else if (c === 125 || c === 93) { // '}' or ']'
        if (depth === 0) { // the events array's own ']'
          done = true
          return
        }
        depth--
        if (depth === 0) {
          const json = pending + text.slice(from, i + 1)
          pending = ''
          from = -1
          onEvent(JSON.parse(json))
          events++
        }
      }
    }
    if (depth > 0) pending += text.slice(Math.max(from, 0))
  }
  try {
    for (;;) {
      const n = fs.readSync(fd, buffer, 0, chunkBytes, null)
      if (n === 0) break
      scan(decoder.write(n === chunkBytes ? buffer : buffer.subarray(0, n)))
      if (done) break
    }
    if (!done) scan(decoder.end())
  } finally {
    fs.closeSync(fd)
  }
  if (!inArray) throw new Error('the trace has no traceEvents array')
  if (!done) throw new Error(`the trace ends inside its events array (after ${events} events)`)
  return events
}

/**
 * The gate bundle of a session in gate mode (plan item REN-14; electron/gateMode.cjs): gate.json, the
 * process events, the GPU information, the rig information and the trace, with the scene renderer's
 * main-thread tasks counted in it (the trace's toplevel and devtools.timeline events of the scene
 * window's renderer process, on its thread CrRendererMain), and what a frame costs that thread and the
 * GPU process, which draws for every window. The trace is read event by event (forEachTraceEvent), so
 * a trace of any length can be checked.
 */
export function analyzeGateBundle (dir) {
  const G = { dir, exists: fs.existsSync(path.join(dir, 'gate.json')) }
  if (!G.exists) return G
  G.summary = readJson(path.join(dir, 'gate.json'), {})
  G.events = readJsonl(path.join(dir, 'process-events.jsonl'))
  G.kinds = G.events.map(e => e.kind)
  G.gpu = readJson(path.join(dir, 'gpu.json'), null)
  G.rigInfo = readJson(path.join(dir, 'rig-info.json'), null)
  const scenePage = G.events.find(e => e.kind === 'page-loaded' && e.role === 'scene')
  G.scenePid = scenePage?.os_process_id ?? null
  const traceFile = path.join(dir, 'trace.json')
  G.trace = { file: fs.existsSync(traceFile), bytes: fs.existsSync(traceFile) ? fs.statSync(traceFile).size : null, parsed: false, error: null }
  if (G.trace.file) {
    try {
      const t0 = Date.now()
      const processes = new Set()
      const categories = new Set()
      const threadNames = new Map() // '<pid>:<tid>' -> name
      const threads = new Map() // '<pid>:<tid>' -> what the thread did
      const none = () => ({ events: 0, tasks: 0, frames: 0, first: Infinity, last: -Infinity, seconds: new Map() })
      G.trace.events = forEachTraceEvent(traceFile, e => {
        if (e.cat) for (const c of e.cat.split(',')) categories.add(c)
        const id = `${e.pid}:${e.tid}`
        if (e.ph === 'M') {
          if (e.name === 'process_name') processes.add(e.args?.name)
          if (e.name === 'thread_name') threadNames.set(id, e.args?.name)
          return
        }
        let t = threads.get(id)
        if (!t) threads.set(id, t = none())
        t.events++
        if (e.ph !== 'X') return
        const task = /^(ThreadControllerImpl::RunTask|RunTask)$/.test(e.name)
        const frame = /^(FireAnimationFrame|AnimationFrame::FireCallback)$/.test(e.name)
        if (task) t.tasks++
        if (frame) t.frames++
        if (typeof e.ts === 'number') {
          t.first = Math.min(t.first, e.ts)
          t.last = Math.max(t.last, e.ts + (e.dur || 0))
          const second = Math.floor(e.ts / 1e6)
          const sums = t.seconds.get(second) ?? { task_ms: 0, frames: 0 }
          t.seconds.set(second, sums)
          if (task) sums.task_ms += (e.dur || 0) / 1000
          if (frame) sums.frames++
        }
      })
      G.trace.parsed = true
      G.trace.read_ms = Date.now() - t0
      const mainId = [...threadNames].find(([id, name]) => name === 'CrRendererMain' && id.startsWith(`${G.scenePid}:`))?.[0]
      const main = mainId === undefined ? null : threads.get(mainId) ?? none()
      const gpu = threads.get([...threadNames].find(([, name]) => name === 'CrGpuMain')?.[0])
      // The time of a thread's tasks per frame of the scene: the median over the seconds with at least 10 frames,
      // for which the loading of the scene and a pause now and then count little
      const perFrame = (thread) => round(median([...main?.seconds ?? []].filter(([, { frames }]) => frames >= 10)
        .map(([second, { frames }]) => (thread?.seconds.get(second)?.task_ms ?? 0) / frames)), 2)
      G.trace.ms_per_frame = { renderer_main_thread: perFrame(main), gpu_main_thread: gpu ? perFrame(gpu) : null }
      G.trace.processes = [...processes].sort()
      G.trace.categories = [...categories].sort().slice(0, 40)
      G.trace.renderer_main_thread = main ? { pid: G.scenePid, tid: Number(mainId.split(':')[1]) } : null
      G.trace.renderer_main_events = main ? main.events : 0
      G.trace.renderer_main_tasks = main ? main.tasks : 0
      G.trace.animation_frames = main ? main.frames : 0
      G.trace.span_s = main && main.last >= main.first ? round((main.last - main.first) / 1e6, 2) : null
    } catch (error) {
      G.trace.error = String(error.message || error).slice(0, 300)
    }
  }
  return G
}

/** S1 in gate mode: S1's checks, and the gate bundle */
export function checkSessionGate (F, options = {}) {
  const { list, check } = makeChecks(checkSessionOk(F, options))
  const G = F.gate || {}
  const sceneS = F.summary.window?.scene_s ?? 0
  const t = G.trace || {}
  // scene-gpu (the default): the scene window's renderer and the GPU process only
  const onlyTraced = G.summary?.options?.trace_processes !== 'scene-gpu' ||
    (t.processes || []).every(name => name === 'Renderer' || name === 'GPU Process')
  check('gate_trace_written', G.exists && G.summary?.trace?.state === 'stopped' && t.parsed && t.bytes > 0 && onlyTraced &&
    !(G.summary?.errors || []).length && (G.summary?.trace?.buffer_usage?.percentage ?? 1) < 1,
  { exists: G.exists, trace: G.summary?.trace ?? null, options: G.summary?.options ?? null, file: t, errors: G.summary?.errors ?? null })
  // The scene renderer's main thread worked through the session: its tasks and its animation frames
  check('gate_trace_has_renderer_main_thread_tasks', !!t.renderer_main_thread && t.renderer_main_tasks >= 10 * sceneS &&
    t.animation_frames >= 10 * sceneS && t.span_s >= 0.8 * sceneS,
  { scene_pid: G.scenePid, main_thread: t.renderer_main_thread ?? null, tasks: t.renderer_main_tasks ?? null, animation_frames: t.animation_frames ?? null, span_s: t.span_s ?? null, scene_s: sceneS, categories: t.categories ?? null })
  const kinds = G.kinds || []
  const order = ['gate-started', 'rig-info', 'window-created', 'page-loaded', 'trace-started', 'trace-stopped', 'gate-finished']
  const at = order.map(k => kinds.indexOf(k))
  check('gate_process_events', at.every(i => i >= 0) && at.every((i, n) => n === 0 || i > at[n - 1]) &&
    !kinds.includes('render-process-gone') && !kinds.includes('unresponsive'),
  { kinds: Object.fromEntries([...new Set(kinds)].map(k => [k, kinds.filter(x => x === k).length])), expected_order: order })
  check('gate_rig_and_gpu_info', G.rigInfo?.schema === 'three-maze/rig-info@1' && Array.isArray(G.rigInfo?.displays) &&
    !!G.gpu?.feature_status && !!G.gpu?.feature_status_at_trace_stop && G.summary?.build?.kind === 'rig',
  { rig_info_schema: G.rigInfo?.schema ?? null, displays: G.rigInfo?.displays?.length ?? null, gpu: G.gpu ? Object.keys(G.gpu) : null, build: G.summary?.build ?? null })
  return list
}

/** S2: the Teensy's COM port does not exist */
export function checkSessionMissingTeensy (F) {
  const { list, check } = makeChecks()
  const COM = /could not open port 'COM3'/
  harnessChecks(F, check)
  simActiveCheck(F, check, 'missing')
  check('serial_open_failed', F.serial.open === 0 && F.serial.open_failed.length >= 1 && F.serial.open_failed.every(f => f.mode === 'missing'),
    { open: F.serial.open, open_failed: F.serial.open_failed })
  check('registration_failed_with_port_error', F.log.register_error.length >= 1 && F.log.register_error.every(e => COM.test(e)),
    { register_error: F.log.register_error })
  // With a mouse pointer, to close the window with
  check('error_overlay_shown', /Failed to load experiment/.test(F.page.error_overlay || '') && COM.test(F.page.error_overlay || '') &&
    String(F.page.pointer) === 'default',
  { error_overlay: F.page.error_overlay, pointer: F.page.pointer })
  check('no_experiment_start', F.ws.start_out.length === 0 && F.log.experiment_started === 0,
    { experiment_start_sent: F.ws.start_out.length, backend_experiment_started: F.log.experiment_started })
  outputsSafeCheck(F, check, { pulses: 'none' })
  check('no_data_rows', !F.data || F.data.rows === 0, { data_files: F.data_files, rows: F.data?.rows })
  // It can be chosen for the next try as it was typed
  check('animal_counts_as_none_that_has_run', !F.animal.ran.length && !F.animal.files.length && !F.animal.logs_with_it.length, F.animal)
  const r = F.summary.renderer || {}
  check('only_the_expected_errors', (r.errors || []).length >= 1 && (r.errors || []).every(e => /Failed to register experiment/.test(e.message) && COM.test(e.message)) &&
    F.log.errors.every(e => COM.test(e)) && F.log.tracebacks <= 1 && !r.gone && !(r.network_errors || []).length &&
    !(F.summary.main_process?.uncaught || []).length,
  { renderer_errors: (r.errors || []).map(e => e.message), backend_errors: F.log.errors, tracebacks: F.log.tracebacks })
  check('graceful_quit', F.log.shutdown_requested.length > 0 && F.quit.events.indexOf('backend-exit') >= 0 &&
    F.quit.events.indexOf('will-quit') > F.quit.events.indexOf('backend-exit') && !F.quit.stop_timeout_fired &&
    F.summary.backend?.exit?.code === 0,
  { quit_ms: F.quit.duration_ms, events: F.quit.events, backend_exit: F.summary.backend?.exit })
  windowAndProcessChecks(F, check)
  return list
}

/** crash: Electron's main process is killed mid-session; the detached backend must clean up by itself */
export function checkSessionCrash (F, { softwareGl = false } = {}) {
  const { list, check } = makeChecks()
  harnessChecks(F, check, { expectFinished: false })
  simActiveCheck(F, check, 'ok')
  check('electron_was_killed', F.runner.crashed_at_s !== undefined && F.proc.root && F.proc.root.exit_time !== null && F.summary.result?.finished !== true,
    { crashed_at_s: F.runner.crashed_at_s, electron_exit: F.runner.electron_exit })
  stimulusChecks(F, check)
  const interp = F.proc.interpreter
  check('backend_cleaned_up_by_itself', !!interp && interp.exit_code === 0 && !interp.terminated_by_monitor &&
    F.proc.interpreter_exit_after_electron_s !== null && F.proc.interpreter_exit_after_electron_s >= 0 &&
    F.proc.interpreter_exit_after_electron_s <= 3,
  { backend: F.proc.backend, interpreter_exit_after_electron_s: F.proc.interpreter_exit_after_electron_s })
  outputsSafeCheck(F, check, { pulses: 'any' })
  serialClosedCheck(F, check)
  dataFileCheck(F, check, { afterCrash: true })
  dataRowChecks(F, check, { softwareGl, afterCrash: true })
  windowAndProcessChecks(F, check)
  return list
}

/** t35: opening the port blocks 35 s, so registration outlasts the renderer's 30 s timeout */
export function checkSessionRegisterTimeout (F) {
  const { list, check } = makeChecks()
  harnessChecks(F, check)
  simActiveCheck(F, check, 'ok')
  check('timeout_overlay_shown', /Request timeout: experiment_register/.test(F.page.error_overlay || '') && String(F.page.pointer) === 'default',
    { error_overlay: F.page.error_overlay, pointer: F.page.pointer })
  const reg = F.ws.registered_in[0]
  const stop = F.ws.stop_out[0]
  check('late_experiment_stopped', reg !== undefined && reg - (F.summary.window?.load_started_ms || 0) >= 30000 &&
    stop !== undefined && stop >= reg && F.ws.start_out.length === 0,
  { registered_ms: F.ws.registered_in, stop_sent_ms: F.ws.stop_out, start_sent: F.ws.start_out.length, scene_load_ms: F.summary.window?.load_started_ms })
  check('released_before_quit', F.log.cleanup_complete.length > 0 && F.quit.requested_ms !== null &&
    F.log.cleanup_complete[0] < F.quit.requested_ms && F.log.serial_closed === 1 && F.log.daq_closed === 1 && F.log.data_closed === 1,
  { cleanup_complete_ms: F.log.cleanup_complete, quit_requested_ms: F.quit.requested_ms, serial_closed: F.log.serial_closed, daq_closed: F.log.daq_closed, data_closed: F.log.data_closed })
  outputsSafeCheck(F, check, { pulses: 'none' })
  serialClosedCheck(F, check)
  const r = F.summary.renderer || {}
  check('only_the_expected_errors', (r.errors || []).every(e => /Request timeout: experiment_register/.test(e.message)) &&
    F.log.errors.length === 0 && F.log.tracebacks === 0 && !r.gone && !(r.network_errors || []).length,
  { renderer_errors: (r.errors || []).map(e => e.message), backend_errors: F.log.errors, tracebacks: F.log.tracebacks })
  gracefulQuitCheck(F, check)
  windowAndProcessChecks(F, check)
  return list
}

/**
 * rehearsal: the experiment without ball and valve. The rig, where both are missing, was asked for neither. W ran the
 * animal to its first reward; then it stood at the start, where the arrow turned it to the left, until the walker ran
 * it to the others. What was counted is the same in the log, in its totals and in the data file, which lies in the folder of the rehearsals and
 * has the rows of a session
 */
export function checkSessionRehearsal (F, { minTrials = 1, softwareGl = false } = {}) {
  const { list, check } = makeChecks()
  harnessChecks(F, check)
  simActiveCheck(F, check, 'missing')
  check('no_port_and_no_daq_asked_for', F.serial.open === 0 && F.serial.open_failed.length === 0 && F.daq.tasks.length === 0 &&
    F.daq.create_failed === 0 && !F.sim.patched.includes('nidaqmx'),
  { port: F.serial.open_failed, daq: { tasks: F.daq.tasks, create_failed: F.daq.create_failed }, libraries_loaded: F.sim.patched })
  registrationCheck(F, check)
  const R = F.rehearsal || { steps: [], stood_at: [], looked_to: [] }
  check('window_and_every_line_of_the_log_say_rehearsal', R.title === 'Rehearsal: hallway04_experiment.py' &&
    F.log.experiment_lines > 0 && F.log.rehearsal_lines === F.log.experiment_lines,
  { title: R.title, lines_of_the_experiment: F.log.experiment_lines, with_rehearsal: F.log.rehearsal_lines })
  const [down, up, , arrowUp, walker] = R.steps.map(step => step.t_ms)
  const ends = F.log.trial_end.map(t => t.ms)
  check('a_key_ran_to_the_first_reward', !R.error && R.steps.map(step => step.what).join() === 'key down,key up,arrow down,arrow up,walker asked,walker_done' &&
    R.driven.join() === '{"forward":0.6,"left":0,"turn":0,"look":0},{"forward":0,"left":0,"turn":0,"look":0},{"forward":0,"left":0,"turn":1,"look":0}' && R.drives >= 10 &&
    R.first_drive_ms >= down - 100 && R.last_drive_ms <= arrowUp + 500 && ends[0] > down && ends[0] < up, { ...R, trial_ends_ms: ends })
  check('then_stood_at_the_start', R.stood_at.length === 1 && Math.abs(R.stood_at[0]) < 10, { stood_at: R.stood_at, resets: F.ws.resets_in })
  // For 0.2 s at 120 degrees a second, and more if the PC is busy
  const turned = R.looked_to[R.looked_to.length - 1]
  check('the_arrow_turned_it_to_the_left', R.looked_to[0] === 0 && R.looked_to.every((to, i, all) => i === 0 || to > all[i - 1]) &&
    turned >= 10 && turned < 180, { looked_to: R.looked_to })
  check('the_walker_ran_to_the_others', ends.length >= minTrials && ends.slice(1).every(t => t > walker), { walker_ms: walker, trial_ends_ms: ends })

  // A pulse of 70 ms lasts about 50 to 80 ms, as in a session (test/e2e/README.md, Known limits)
  const pairing = pairTrialsAndRewards(F)
  const [trials, rewards, pulses] = [ends.length, F.log.rewards.length, F.log.dry_pulses_ms.length]
  check('trials_and_rewards_match', trials >= minTrials && pairing.ok && (pulses === rewards || (pairing.lastCutByQuit && pulses === rewards + 1)) &&
    F.log.dry_pulses_ms.slice(0, rewards).every(pulse => pulse >= 35) && F.data?.trial_end_rows === trials && F.log.totals.join() === [trials, rewards].join(),
  { trials, rewards, dry_pulses_ms: F.log.dry_pulses_ms, data_trial_end_rows: F.data?.trial_end_rows, totals: F.log.totals, unrewarded_trials: pairing.unrewarded })
  check('data_only_among_the_rehearsals', R.data_folder?.join() === 'rehearsals' && F.data_files.length === 1 && F.sidecars.length === 1 &&
    [F.data_files[0], F.sidecars[0]].every(name => name.startsWith('rehearsal_hallway04_experiment-')),
    { data_folder: R.data_folder, data_files: F.data_files, sidecars: F.sidecars })
  dataFileCheck(F, check, 3)
  dataRowChecks(F, check, { softwareGl })
  gracefulQuitCheck(F, check)
  noErrorsCheck(F, check)
  windowAndProcessChecks(F, check)
  return list
}

/** One-line facts for the console report */
export function sessionFacts (F) {
  const parts = []
  if (F.summary.window?.scene_s) parts.push(`scene ${F.summary.window.scene_s} s`)
  if (F.render.paints_per_s_median !== null) parts.push(`${F.render.paints_per_s_median} frames/s`)
  if (F.render.webgl) parts.push(`WebGL ${F.render.webgl}`)
  const build = F.summary.build
  if (build) parts.push(build.kind === 'rig' ? `rig mode, dist ${String(build.sha256).slice(0, 12)}` : `renderer from ${build.url}`)
  parts.push(`serial ${F.serial.sent} sent/${F.serial.read} read`)
  if (F.ws.registered_in.length) parts.push(`registered at ${(F.ws.registered_in[0] / 1000).toFixed(1)} s`)
  parts.push(`trials ${F.log.trial_end.length}, rewards ${F.log.rewards.length}, pulses ${F.daq.pulses.length}${F.daq.pulses.length ? ` (${F.daq.pulse_widths_ms.join('/')} ms)` : ''}`)
  if (F.rehearsal) parts.push(`rehearsal: ${F.rehearsal.drives} messages of the keys, stood at ${F.rehearsal.stood_at}, dry pulses ${F.log.dry_pulses_ms.join('/')} ms`)
  if (F.data) {
    const c = F.data.coverage
    const m = c?.session
    const classes = m ? MISSING_SAMPLE_CLASSES.filter(k => m.without_row[k]).map(k => `${m.without_row[k]} ${k}`) : []
    const sessionPart = m && m.samples
      ? `; from sample ${m.first_sample} on ${m.samples_without_row} of ${m.samples} samples without a row` +
        (classes.length ? ` (${classes.join(', ')})` : '') +
        (m.samples_with_several_rows ? `, ${m.samples_with_several_rows} with several rows` : '')
      : ''
    const orphanPart = c?.rows_without_update ? `; ${plural(c.rows_without_update, 'row')} without a position_update in ws.jsonl` : ''
    parts.push(`data ${F.data.rows} rows (${F.data.samples_after_last_row} samples short${sessionPart}${orphanPart})`)
  }
  if (F.sidecar) parts.push(`sidecar ${F.sidecar.lines} lines`)
  const cost = F.gate?.trace?.ms_per_frame
  if (cost) parts.push(`a frame takes ${cost.renderer_main_thread} ms of the scene window's main thread and ${cost.gpu_main_thread} ms of the GPU process's`)
  if (F.blank) parts.push(`black after ${F.blank.steps[0].painted_after_ms} ms, the maze again after ${F.blank.steps[1].painted_after_ms} ms`)
  if (F.quit.duration_ms !== null) parts.push(`quit ${F.quit.duration_ms} ms`)
  if (F.proc.interpreter_exit_after_electron_s !== null) parts.push(`backend exit ${F.proc.interpreter_exit_after_electron_s} s after Electron`)
  if (F.page.error_overlay) parts.push(`overlay "${F.page.error_overlay.slice(0, 90)}"`)
  return parts.join('; ')
}

// ---------------------------------------------------------------- lifecycle
// runtime: 'v03' (lifecycle/child_backend.py, the step-0 backend) or 'v1' (lifecycle/child_runtime.py,
// the v1 rig runtime running a session on the simulated rig, plan item DPR-06c)
const V1_SESSION = 'lifecycle' // the session id child_runtime.py gives its session
const V1_TABLES = ['samples.tsv', 'pose.tsv', 'events.jsonl', 'commands.jsonl', 'trials.tsv', 'frames.tsv', 'longtasks.jsonl',
  'link.jsonl', 'raw/ball.tsv', 'raw/valve.tsv', 'sim/ball.jsonl', 'sim/valve.jsonl']

export function analyzeLifecycle (dir, runtime = 'v03') {
  const mon = readJson(path.join(dir, 'monitor.json'), null)
  const runner = readJson(path.join(dir, 'runner.json'), {})
  const log = readText(path.join(dir, 'lifecycle.log')).split(/\r?\n/).filter(Boolean)
  const marker = readText(path.join(dir, 'marker.txt')).split(/\r?\n/).filter(Boolean).map(l => l.replace(/^\S+ pid=\d+ /, ''))
  const at = (re) => log.findIndex(l => re.test(l))
  const msOf = (re) => { const l = log.find(x => re.test(x)); const m = l && /\+(\d+)ms\]/.exec(l); return m ? Number(m[1]) : null }
  const L = {
    dir, runtime, monitor: mon, runner, log, marker, proc: processFacts(mon),
    idx: {
      launch: at(/launch pythonw\.exe detached=true/),
      quit1: at(/app\.quit\(\) #1/),
      quit2: at(/app\.quit\(\) #2/),
      childExit0: at(/child exit 0 /),
      willQuit: at(/will-quit/),
      killTimeout: at(/did not exit in time; killing it/)
    },
    willQuitCount: log.filter(l => /will-quit/.test(l)).length,
    quit1Ms: msOf(/app\.quit\(\) #1/),
    willQuitMs: msOf(/will-quit/),
    startedPythonw: marker.some(l => /^started exe=pythonw\.exe/.test(l))
  }
  if (runtime === 'v1') {
    // The cleanup's begin and end: the end of the session, which closes its files (child_runtime.py)
    L.terminateBegin = marker.filter(l => l.startsWith('shutdown begin ')).length
    L.terminateEnd = marker.filter(l => l.startsWith('shutdown end ')).length
    L.mainReturned = marker.some(l => l.startsWith('main returned '))
    L.v1 = v1Session(dir, marker, log)
  } else {
    L.terminateBegin = marker.filter(l => l === 'terminate begin').length
    L.terminateEnd = marker.filter(l => l === 'terminate end').length
    L.mainReturned = marker.includes('main returned')
  }
  return L
}

// What the v1 runtime left: its port report, how it ended the session, and the session folder
function v1Session (dir, marker, log) {
  const value = (prefix) => { const l = marker.find(x => x.startsWith(prefix)); return l === undefined ? null : l.slice(prefix.length) }
  const folder = path.join(dir, 'data', V1_SESSION)
  const record = readJson(path.join(folder, 'session.json'), null)
  const tables = {}
  for (const name of V1_TABLES) {
    const file = path.join(folder, name)
    const text = readText(file)
    tables[name] = { exists: fs.existsSync(file), bytes: text.length, whole_lines: text === '' || text.endsWith('\n'), lines: text.split('\n').length - 1 }
  }
  const portLine = log.find(l => /port report: \d+/.test(l))
  return {
    folder,
    ready_port: value('ready port='),
    reported_port: portLine ? /port report: (\d+)/.exec(portLine)[1] : null,
    shutdown: value('shutdown begin '),
    end_state: value('shutdown end '),
    main_returned: value('main returned '),
    record: record && {
      status: record.status,
      state: record.state,
      abort_reason: record.abort_reason,
      recording_closed: !!record.recording,
      recording_errors: record.recording ? record.recording.errors : null
    },
    tables
  }
}

export function checkLifecycle (name, L) {
  const { list, check } = makeChecks()
  const i = L.idx
  const p = L.proc
  const interp = p.interpreter
  const launcher = p.launcher
  check('backend_launched_detached_pythonw', i.launch >= 0 && L.startedPythonw, { launch_line: L.log[i.launch], marker: L.marker[0] })
  if (name === 'quit' || name === 'double') {
    check('graceful_stop', L.terminateBegin === 1 && L.terminateEnd === 1 && L.mainReturned && i.killTimeout < 0, { marker: L.marker })
    check('backend_exited_before_electron', i.childExit0 >= 0 && i.willQuit > i.childExit0 && L.willQuitCount === 1 &&
      !!interp && interp.exit_code === 0 && p.interpreter_exit_after_electron_s !== null && p.interpreter_exit_after_electron_s <= 0,
    { log: L.log, backend: p.backend })
    if (name === 'double') {
      check('second_quit_deferred', i.quit2 >= 0 && i.quit2 < i.childExit0 && i.willQuit > i.childExit0 && L.willQuitCount === 1 && L.terminateBegin === 1,
        { log: L.log, terminate_begin: L.terminateBegin })
    }
  } else if (name === 'crash') {
    check('backend_cleaned_up_after_crash', L.terminateBegin === 1 && L.terminateEnd === 1 && L.mainReturned &&
      !!interp && interp.exit_code === 0 && !interp.terminated_by_monitor &&
      p.interpreter_exit_after_electron_s !== null && p.interpreter_exit_after_electron_s >= 0 && p.interpreter_exit_after_electron_s <= 3,
    { marker: L.marker, backend: p.backend })
  } else if (name === 'crash_hang') {
    // The pipe breaks with Electron; the watchdog ends the process SHUTDOWN_DEADLINE_S (10 s) later
    check('watchdog_ended_backend', L.terminateBegin === 1 && L.terminateEnd === 0 && !L.mainReturned &&
      !!interp && interp.exit_code === 1 && !interp.terminated_by_monitor &&
      p.interpreter_exit_after_electron_s !== null && p.interpreter_exit_after_electron_s >= 9 && p.interpreter_exit_after_electron_s <= 13,
    { marker: L.marker, backend: p.backend })
  } else if (name === 'quit_hang') {
    // stopPythonBackend's 4 s timeout kills the backend (the venv launcher; the interpreter dies with it)
    const quitToWillQuit = L.quit1Ms !== null && L.willQuitMs !== null ? L.willQuitMs - L.quit1Ms : null
    check('kill_path', i.killTimeout >= 0 && i.willQuit > i.killTimeout && quitToWillQuit >= 3900 && quitToWillQuit <= 6000 &&
      L.terminateBegin === 1 && L.terminateEnd === 0 && !!launcher && launcher.exit_code === 1 && !launcher.terminated_by_monitor &&
      !!interp && !interp.terminated_by_monitor && p.interpreter_exit_after_electron_s !== null && p.interpreter_exit_after_electron_s <= 1,
    { quit_to_will_quit_ms: quitToWillQuit, marker: L.marker, backend: p.backend, log: L.log })
  }
  if (L.runtime === 'v1') checkV1Session(name, L, check)
  const mon = L.monitor
  check('no_visible_or_console_window', !!mon && mon.visible_windows_of_tree.length === 0 && mon.new_console_windows.length === 0,
    mon ? { visible: mon.visible_windows_of_tree, new_consoles: mon.new_console_windows } : 'no monitor.json')
  check('nothing_left_running', !!mon && p.leftovers.length === 0 && p.not_exited.length === 0 && p.killed_by_monitor.length === 0 &&
    !L.runner.electron_killed_by_runner && !L.runner.monitor_killed_by_runner,
  { leftovers: p.leftovers, not_exited: p.not_exited, killed_by_monitor: p.killed_by_monitor, tracked: p.procs.length })
  // Nothing of the case holds the backend's port once it is over (run.mjs checks after each case)
  check('port_released', L.runner.port_taken_after === null, { port_taken_after: L.runner.port_taken_after })
  return list
}

// The v1 runtime's own checks (plan item DPR-06c): its port report, how the session ended, and the
// session's files. After a graceful quit the session is complete, after a crash aborted; either way
// the recorder's files and the session record are closed. When the cleanup hangs the record stays
// running (the next session on the data root marks it crashed), and every table still ends with a
// whole line: the writer flushes about every second, and at the self-deadline the runtime closes
// the files itself.
function checkV1Session (name, L, check) {
  const v = L.v1
  const r = v.record
  check('port_report', v.ready_port === '8795' && v.reported_port === '8795', { ready_port: v.ready_port, reported_port: v.reported_port })
  check('session_files_whole', Object.values(v.tables).every(t => t.exists && t.whole_lines) && v.tables['samples.tsv'].lines > 1,
    { folder: v.folder, tables: v.tables })
  const closed = !!r && r.recording_closed && Array.isArray(r.recording_errors) && r.recording_errors.length === 0
  if (name === 'quit' || name === 'double') {
    check('session_complete', v.shutdown === 'graceful' && v.end_state === 'complete' && v.main_returned === '0' &&
      !!r && r.status === 'complete' && r.state === 'complete' && closed, { marker: L.marker, record: r })
  } else if (name === 'crash') {
    check('session_aborted_and_closed', v.shutdown === 'abort' && v.end_state === 'aborted' && v.main_returned === '0' &&
      !!r && r.status === 'aborted' && /pipe to the runtime broke/.test(r.abort_reason || '') && closed, { marker: L.marker, record: r })
  } else {
    check('session_left_running', v.end_state === null && !!r && r.status === 'running', { marker: L.marker, record: r })
  }
}

export function lifecycleFacts (L) {
  const b = L.proc.backend.map(x => `${x.role} exit ${x.exit_code} at ${x.exit_after_electron_s ?? '?'} s`).join(', ')
  const session = L.v1 ? `; session.json ${L.v1.record ? L.v1.record.status : 'missing'}, ${L.v1.tables['samples.tsv'].lines - 1} samples.tsv rows` : ''
  return `electron exit ${L.proc.electron_exit_code}; backend ${b || 'not seen'}${session}; marker: ${L.marker.join(' | ')}`
}

// Gate mode's recorder (electron/gateMode.cjs, plan item REN-14) with stand-ins for Electron's app,
// contentTracing and windows: the switch, the trace from the scene window's load to the session's
// end, the quit held until the trace is on disk, the process events, the GPU and rig information.
// The Electron run is test/e2e's gate scenario; its check reads the trace event by event
// (test/e2e/lib/checks.mjs, forEachTraceEvent), tested here too.
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { forEachTraceEvent } from '../e2e/lib/checks.mjs'

const require = createRequire(import.meta.url)
const { createGateRecorder, DEFAULT_TRACE_BUFFER_KB, gateOptions, TRACE_CATEGORIES } = require('../../electron/gateMode.cjs')

const temp: string[] = []
const tempDir = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-gate-'))
  temp.push(dir)
  return dir
}
afterAll(() => {
  for (const dir of temp) fs.rmSync(dir, { recursive: true, force: true })
})

/** app and contentTracing stand-ins that record what the recorder asks of them */
function electron({ startFails = false } = {}) {
  const emitter = new EventEmitter()
  const app = Object.assign(emitter, {
    quits: 0,
    /** Like app.quit(): emits before-quit; says whether a listener prevented the quit */
    quit() {
      app.quits++
      const e = { defaultPrevented: false, preventDefault() { e.defaultPrevented = true } }
      emitter.emit('before-quit', e)
      return e.defaultPrevented
    },
    getGPUFeatureStatus: () => ({ webgl2: 'enabled', gpu_compositing: 'enabled' }),
    getGPUInfo: async () => ({ gpuDevice: [{ vendorId: 0x10de, deviceId: 0x2f04, active: true }] }),
    getAppMetrics: () => [{ type: 'Browser', pid: 100 }, { type: 'GPU', pid: 7000 }, { type: 'Tab', pid: 5150 }]
  })
  const calls: Array<[string, unknown]> = []
  const contentTracing = {
    async startRecording(options: unknown) {
      calls.push(['startRecording', options])
      if (startFails) throw new Error('tracing is busy')
    },
    async getTraceBufferUsage() { return { value: 0.01, percentage: 0.01 } },
    async stopRecording(file: string) {
      calls.push(['stopRecording', file])
      await new Promise(resolve => setTimeout(resolve, 20)) // writing the file takes a moment
      fs.writeFileSync(file, JSON.stringify({ traceEvents: [] }))
      return file
    }
  }
  return { app, contentTracing, calls }
}

/** A BrowserWindow stand-in: its events and its web contents' */
function windowOf(id: number, pid = 4242) {
  const webContents = Object.assign(new EventEmitter(), { id, getOSProcessId: () => pid })
  return Object.assign(new EventEmitter(), { webContents })
}

const events = (dir: string) => fs.readFileSync(path.join(dir, 'process-events.jsonl'), 'utf8').trim().split('\n').map(line => JSON.parse(line))
const settle = () => new Promise(resolve => setTimeout(resolve, 0))

describe('the switch', () => {
  it('is off unless --gate, --gate-dir= or THREEMAZE_GATE=1 asks for it', () => {
    expect(gateOptions(['electron', '.'], {}, '/repo')).toBeNull()
    expect(gateOptions(['electron', '.'], { THREEMAZE_GATE: '0' }, '/repo')).toBeNull()
    const on = gateOptions(['electron', '.', '--gate'], {}, '/repo')
    expect(on.dir).toMatch(/[\\/]out[\\/]gate[\\/]gate-\d{8}-\d{6}$/)
    expect(on.traceBufferKb).toBe(DEFAULT_TRACE_BUFFER_KB)
    expect(on.traceCategories).toEqual(['toplevel', 'devtools.timeline', 'v8'])
    expect(on.traceProcesses).toBe('scene-gpu')
    const custom = gateOptions(['--gate'], { THREEMAZE_GATE_TRACE_CATEGORIES: 'toplevel, gpu ,', THREEMAZE_GATE_TRACE_PROCESSES: 'all' }, '/repo')
    expect([custom.traceCategories, custom.traceProcesses]).toEqual([['toplevel', 'gpu'], 'all'])
    expect(gateOptions(['--gate'], { THREEMAZE_GATE_TRACE_PROCESSES: 'every' }, '/repo').traceProcesses).toBe('scene-gpu')
    expect(gateOptions([], { THREEMAZE_GATE: '1', THREEMAZE_GATE_DIR: '/data/gate-1' }, '/repo').dir).toBe(path.resolve('/data/gate-1'))
    expect(gateOptions(['--gate-dir=/data/g2'], {}, '/repo').dir).toBe(path.resolve('/data/g2'))
    expect(gateOptions(['--gate'], { THREEMAZE_GATE_TRACE_BUFFER_KB: '2048' }, '/repo').traceBufferKb).toBe(2048)
    expect(gateOptions(['--gate'], { THREEMAZE_GATE_TRACE_BUFFER_KB: 'lots' }, '/repo').traceBufferKb).toBe(DEFAULT_TRACE_BUFFER_KB)
  })
})

describe('the recorder', () => {
  it("traces the scene window from its page's load until it closes, with ADR-0003's categories, until full", async () => {
    const dir = tempDir()
    const { app, contentTracing, calls } = electron()
    const gate = createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 4096, traceCategories: [...TRACE_CATEGORIES], traceProcesses: 'scene-gpu' })
    const control = windowOf(1)
    const scene = windowOf(2, 5150)
    gate.watchWindow(control, 'control')
    gate.watchWindow(scene, 'scene')
    control.webContents.emit('did-finish-load')
    await settle()
    expect(calls).toEqual([]) // the control window does not start the trace
    scene.webContents.emit('did-finish-load')
    await settle()
    // The scene's renderer and the GPU process only
    expect(calls).toEqual([['startRecording', {
      included_categories: ['toplevel', 'devtools.timeline', 'v8'], included_process_ids: [5150, 7000], recording_mode: 'record-until-full', trace_buffer_size_in_kb: 4096
    }]])
    expect(gate.tracing).toBe(true)
    scene.emit('closed')
    await gate.stopTrace('again') // the same stop
    expect(calls.filter(c => c[0] === 'stopRecording')).toEqual([['stopRecording', path.join(dir, 'trace.json')]])
    const summary = JSON.parse(fs.readFileSync(path.join(dir, 'gate.json'), 'utf8'))
    expect(summary.trace).toMatchObject({
      state: 'stopped', start_reason: 'scene window loaded', stop_reason: 'scene window closed', bytes: 18, buffer_usage: { percentage: 0.01 },
      included_process_ids: [5150, 7000], stop_ms: expect.any(Number)
    })
    expect(summary.options).toEqual({ trace_categories: [...TRACE_CATEGORIES], trace_processes: 'scene-gpu', trace_buffer_kb: 4096, recording_mode: 'record-until-full' })
    expect(summary.errors).toEqual([])
    const kinds = events(dir).map(e => e.kind)
    expect(kinds).toEqual(['gate-started', 'window-created', 'window-created', 'page-loaded', 'page-loaded', 'trace-started', 'window-closed', 'trace-stopping', 'trace-stopped'])
    const loaded = events(dir).find(e => e.kind === 'page-loaded' && e.role === 'scene')
    expect(loaded).toMatchObject({ web_contents_id: 2, os_process_id: 5150 })
    for (const e of events(dir)) {
      expect(e.wall_utc).toMatch(/^\d{4}-\d\d-\d\dT/)
      expect(Number.isInteger(e.t_mono_us)).toBe(true)
    }
  })

  it('traces only the scene renderer, or every process, when asked', async () => {
    for (const [processes, ids] of [['scene', [5150]], ['all', undefined]] as const) {
      const { app, contentTracing, calls } = electron()
      const gate = createGateRecorder({ app, contentTracing }, { dir: tempDir(), traceBufferKb: 1024, traceProcesses: processes })
      await gate.startTrace('test', 5150)
      expect((calls[0]![1] as { included_process_ids?: number[] }).included_process_ids).toEqual(ids)
    }
  })

  it('holds the quit until the trace is on disk, then lets it go', async () => {
    const dir = tempDir()
    const { app, contentTracing } = electron()
    const gate = createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 1024 })
    gate.holdQuit()
    expect(app.quit()).toBe(false) // nothing to wait for
    const scene = windowOf(3)
    gate.watchWindow(scene, 'scene')
    scene.webContents.emit('did-finish-load')
    await settle()
    expect(app.quit()).toBe(true) // held: the trace is being written
    await new Promise(resolve => setTimeout(resolve, 60))
    expect(fs.existsSync(path.join(dir, 'trace.json'))).toBe(true)
    expect(app.quits).toBe(3) // the recorder quit again once the trace was written ...
    expect(app.quit()).toBe(false) // ... and that quit, like any later one, goes through
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'gate.json'), 'utf8')).trace.stop_reason).toBe('app quit')
  })

  it('logs the process events of the app and the windows, with their details', async () => {
    const dir = tempDir()
    const { app, contentTracing } = electron()
    const gate = createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 1024 })
    gate.watchApp()
    const scene = windowOf(4)
    gate.watchWindow(scene, 'scene')
    app.emit('child-process-gone', {}, { type: 'GPU', reason: 'crashed', exitCode: -1 })
    app.emit('render-process-gone', {}, { id: 4 }, { reason: 'oom', exitCode: 3 })
    app.emit('gpu-info-update')
    scene.emit('unresponsive')
    scene.emit('responsive')
    gate.finish('test over')
    const got = events(dir).slice(2).map(({ kind, details, role, web_contents_id: id, reason }) => ({ kind, details, role, id, reason }))
    expect(got).toEqual([
      { kind: 'child-process-gone', details: { type: 'GPU', reason: 'crashed', exitCode: -1 }, role: undefined, id: undefined, reason: undefined },
      { kind: 'render-process-gone', details: { reason: 'oom', exitCode: 3 }, role: undefined, id: 4, reason: undefined },
      { kind: 'gpu-info-update', details: undefined, role: undefined, id: undefined, reason: undefined },
      { kind: 'unresponsive', details: undefined, role: 'scene', id: 4, reason: undefined },
      { kind: 'responsive', details: undefined, role: 'scene', id: 4, reason: undefined },
      { kind: 'gate-finished', details: undefined, role: undefined, id: undefined, reason: 'test over' }
    ])
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'gate.json'), 'utf8')).events).toMatchObject({ 'child-process-gone': 1, unresponsive: 1, 'gate-finished': 1 })
  })

  it('writes the GPU information, and the feature status again when the trace stops', async () => {
    const dir = tempDir()
    const { app, contentTracing } = electron()
    const gate = createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 1024 })
    await gate.writeGpu()
    await gate.startTrace('test')
    await gate.stopTrace('test')
    const gpu = JSON.parse(fs.readFileSync(path.join(dir, 'gpu.json'), 'utf8'))
    expect(gpu).toEqual({
      feature_status: { webgl2: 'enabled', gpu_compositing: 'enabled' },
      info_basic: { gpuDevice: [{ vendorId: 0x10de, deviceId: 0x2f04, active: true }] },
      feature_status_at_trace_stop: { webgl2: 'enabled', gpu_compositing: 'enabled' }
    })
  })

  it('records a trace that cannot start as an error, without throwing at the app', async () => {
    const dir = tempDir()
    const { app, contentTracing } = electron({ startFails: true })
    const gate = createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 1024 })
    await gate.startTrace('test')
    await gate.stopTrace('test')
    const summary = JSON.parse(fs.readFileSync(path.join(dir, 'gate.json'), 'utf8'))
    expect(summary.trace.state).toBe('failed')
    expect(summary.errors).toEqual([expect.objectContaining({ what: 'contentTracing.startRecording', error: 'tracing is busy' })])
  })

  it('runs the rig-information probe as a child with a throwaway profile, removed afterwards', async () => {
    const dir = tempDir()
    const repo = tempDir()
    fs.mkdirSync(path.join(repo, 'scripts'))
    // A stand-in for scripts/rig-info.cjs: writes its --out file and where its profile was
    fs.writeFileSync(path.join(repo, 'scripts', 'rig-info.cjs'), `
      const fs = require('fs')
      const out = process.argv[process.argv.indexOf('--out') + 1]
      fs.writeFileSync(out, JSON.stringify({ schema: 'three-maze/rig-info@1', profile: process.env.THREEMAZE_RIG_INFO_PROFILE,
        profileExisted: fs.existsSync(process.env.THREEMAZE_RIG_INFO_PROFILE), asNode: process.env.ELECTRON_RUN_AS_NODE ?? null }))
    `)
    const { app, contentTracing } = electron()
    const gate = createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 1024 })
    await gate.writeRigInfo(process.execPath, repo)
    const info = JSON.parse(fs.readFileSync(path.join(dir, 'rig-info.json'), 'utf8'))
    expect(info).toMatchObject({ schema: 'three-maze/rig-info@1', profileExisted: true, asNode: null })
    expect(fs.existsSync(info.profile)).toBe(false)
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'gate.json'), 'utf8')).rig_info).toMatchObject({ state: 'written', code: 0 })
  })

  it('ends a probe that does not exit after writing its file, before the session starts', async () => {
    const dir = tempDir()
    const repo = tempDir()
    fs.mkdirSync(path.join(repo, 'scripts'))
    // Writes its file, then stays (as the probe's Electron once did for 74 s under load)
    fs.writeFileSync(path.join(repo, 'scripts', 'rig-info.cjs'), `
      const fs = require('fs')
      const out = process.argv[process.argv.indexOf('--out') + 1]
      fs.writeFileSync(out, JSON.stringify({ schema: 'three-maze/rig-info@1' }))
      setInterval(() => {}, 1000)
    `)
    const { app, contentTracing } = electron()
    const gate = createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 1024 })
    // The ended child gets the same time again to exit, which takes it half a second on a busy computer
    const exitGraceMs = 2000
    const t0 = Date.now()
    await gate.writeRigInfo(process.execPath, repo, { exitGraceMs })
    // Resolved only once the child had exited: it was ended after the grace
    expect(Date.now() - t0).toBeGreaterThanOrEqual(exitGraceMs)
    const kinds = events(dir).map(e => e.kind)
    expect(kinds.indexOf('rig-info-ended')).toBeGreaterThan(-1)
    expect(kinds.indexOf('rig-info-ended')).toBeLessThan(kinds.indexOf('rig-info-exited'))
    expect(kinds.indexOf('rig-info-exited')).toBeLessThan(kinds.indexOf('rig-info'))
    const summary = JSON.parse(fs.readFileSync(path.join(dir, 'gate.json'), 'utf8'))
    expect(summary.rig_info).toMatchObject({ state: 'written', ended: `still running ${exitGraceMs} ms after writing rig-info.json` })
    expect(summary.rig_info.written_ms).toBeLessThanOrEqual(summary.rig_info.exit_ms)
  })

  it('refuses a folder that already holds a gate bundle, so that none is overwritten', () => {
    const dir = tempDir()
    const { app, contentTracing } = electron()
    createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 1024 }).finish('first session over')
    const before = fs.readFileSync(path.join(dir, 'gate.json'), 'utf8')
    expect(() => createGateRecorder({ app, contentTracing }, { dir, traceBufferKb: 1024 }))
      .toThrow(/already holds a gate bundle \(process-events\.jsonl, gate\.json\).*new folder/)
    expect(fs.readFileSync(path.join(dir, 'gate.json'), 'utf8')).toBe(before)
    // A folder with other files, or none yet, is used
    const other = tempDir()
    fs.writeFileSync(path.join(other, 'notes.txt'), 'gate visit 1')
    expect(() => createGateRecorder({ app, contentTracing }, { dir: other, traceBufferKb: 1024 })).not.toThrow()
    expect(() => createGateRecorder({ app, contentTracing }, { dir: path.join(tempDir(), 'new', 'gate'), traceBufferKb: 1024 })).not.toThrow()
  })
})

describe("reading a gate trace event by event (the e2e gate scenario's check)", () => {
  // Events with what can trip a scanner: brackets and quotes in strings, escapes, characters of
  // more than one byte that a chunk boundary can split
  const odd = 'wéird "q} ]{[ \\ 中'
  const traceEvents = Array.from({ length: 500 }, (_, i) => ({
    pid: 3652, tid: i % 4, ph: i % 9 ? 'X' : 'M', name: i % 7 ? 'ThreadControllerImpl::RunTask' : odd, ts: i * 16.7, dur: 0.3,
    args: { data: { list: [1, { b: '}' }], text: odd } }
  }))

  it('gives the same events as JSON.parse, whatever the chunk size, for an object or a bare array', () => {
    const dir = tempDir()
    const files = {
      // As Electron 44.7.0 writes it: one event per line, metadata after the array
      wrapped: `{"traceEvents":[\n${traceEvents.map(e => JSON.stringify(e)).join(',\n')}],\n"metadata":{"note":"]}[{"}}`,
      bare: JSON.stringify(traceEvents)
    }
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(dir, `${name}.json`)
      fs.writeFileSync(file, text)
      for (const chunkBytes of [1, 7, 4096, 4 << 20]) {
        const got: unknown[] = []
        expect(forEachTraceEvent(file, (e: unknown) => got.push(e), { chunkBytes })).toBe(traceEvents.length)
        expect(got, `${name}, chunks of ${chunkBytes} bytes`).toEqual(JSON.parse(text).traceEvents ?? JSON.parse(text))
      }
    }
  })

  it('says so when the trace ends inside its events, or has none', () => {
    const dir = tempDir()
    const cut = path.join(dir, 'cut.json')
    fs.writeFileSync(cut, JSON.stringify({ traceEvents }).slice(0, -100))
    expect(() => forEachTraceEvent(cut, () => {}, { chunkBytes: 64 })).toThrow(/ends inside its events array/)
    const none = path.join(dir, 'none.json')
    fs.writeFileSync(none, JSON.stringify({ metadata: {} }))
    expect(() => forEachTraceEvent(none, () => {})).toThrow(/has no traceEvents array/)
  })
})

// The render host's frame log (src/render/frameLog.ts, plan item REN-11): one record per frame from
// renderer ready on, sent as render.report frames batches at most 1 s apart, each naming its clock
// domain; every record kept across a 2 s stall; a crash or a killed port loses at most one flush
// interval; the hidden flag set by synthetic page events; and every report valid
// under the link protocol (protocol/v1, src/protocol/validate.js), the format the rig runtime
// writes to frames.tsv for the gate analysis (docs/timing/gate-analysis.md).
import { MessageChannel } from 'node:worker_threads'
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { FrameRecord, RenderReportData } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import {
  createFrameLog, createHostLink, createRenderHost, FRAME_FLAGS, MAX_BATCH, sessionHeader
} from '../../../src/render/index.ts'
import type { FrameLogInput, FrameLogOptions, FrameScheduler, HostPose, RenderContent, ReportMessage } from '../../../src/render/index.ts'
import { connectRenderPort, watchStimulusPage } from '../../../src/scenes/v1/renderWiring.ts'
import type { PageDocument, RenderPort } from '../../../src/scenes/v1/renderWiring.ts'
import { fakeRendererClass } from './fakeRenderer.ts'

const FRAME_MS = 1000 / 60
const ORIGIN_MS = 1792765391123.456 // a performance.timeOrigin (ms since the epoch, fractional)

type FramesReport = Extract<RenderReportData, { kind: 'frames' }>

/** Every report, with the frames in the order sent */
function collector() {
  const reports: RenderReportData[] = []
  const frames = () => reports.flatMap(r => r.kind === 'frames' ? r.frames : [])
  return { reports, frames, send: (report: RenderReportData) => { reports.push(structuredClone(report)) } }
}

const frameAt = (tMs: number, over: Partial<FrameLogInput> = {}): FrameLogInput => ({
  tRafMs: tMs, tStartMs: tMs + 0.25, tEndMs: tMs + 1.5, epoch: 0, seq: null, seqNext: null, tDevUs: null,
  blank: false, frozen: false, colorShare: 0, ...over
})

const counts = { programs: 6, textures: 2 }

function log(options: Partial<FrameLogOptions> = {}) {
  const c = collector()
  const l = createFrameLog({ send: c.send, world: 'hallway', timeOriginMs: ORIGIN_MS, ...options })
  return { log: l, ...c }
}

/** The message the motion worker forwards: valid under the link protocol */
const asMessage = (data: RenderReportData) => ({ type: 'render.report', t: 1, data })

describe('batches', () => {
  it('sends every frame once, in order, in batches at most 1 s apart that name their clock domain', () => {
    const { log: l, reports, frames } = log()
    l.start(counts)
    const sendTimes: number[] = []
    for (let f = 0; f < 60 * 3.5; f++) {
      const t = f * FRAME_MS
      if (l.maybeFlush(t + 0.25)) sendTimes.push(t)
      l.record(frameAt(t), counts)
    }
    l.flush()
    const all = frames()
    expect(all.map(r => r.frame)).toEqual([...Array(210).keys()])
    expect(reports.length).toBe(4)
    for (const report of reports) {
      expect(linkErrors(asMessage(report))).toEqual([])
      const r = report as FramesReport
      expect([r.kind, r.time_origin_us, r.world]).toEqual(['frames', 1792765391123456, 'hallway'])
      // less than 1 s of frames per batch (link protocol rule R3)
      expect(r.frames[r.frames.length - 1]!.t_start_us - r.frames[0]!.t_start_us).toBeLessThan(1_000_000)
    }
    // sent at least every second (link protocol section 11), the first before frame 0 waited 1 s
    expect(sendTimes.length).toBe(3)
    expect(sendTimes[0]!).toBeLessThanOrEqual(1000 + 1e-6)
    for (let i = 1; i < sendTimes.length; i++) expect(sendTimes[i]! - sendTimes[i - 1]!).toBeLessThanOrEqual(1000 + 1e-6)
    expect(l.stats()).toMatchObject({ recorded: 210, sent: 210, pending: 0, dropped: 0, batches: 4, sendErrors: 0 })
  })

  it('writes times as whole µs on the host clock, and the pose presented when there was one', () => {
    const { log: l, frames } = log()
    l.start(counts)
    l.record(frameAt(1000.0004), counts)
    l.record(frameAt(1016.6667, { epoch: 3, seq: 2014, seqNext: 2015, tDevUs: 9050100.4, frozen: true }), counts)
    l.record({ ...frameAt(1033.3333, { epoch: 3, seq: 2022, tDevUs: 9088000, blank: true }), tRafMs: null }, counts)
    l.flush()
    expect(frames()).toEqual([
      { frame: 0, t_raf_us: 1000000, t_start_us: 1000250, t_end_us: 1001500, epoch: 0, flags: 0 },
      { frame: 1, t_raf_us: 1016667, t_start_us: 1016917, t_end_us: 1018167, epoch: 3, seq: 2014, seq_next: 2015, t_dev_us: 9050100, flags: FRAME_FLAGS.frozen },
      // a frame drawn outside the loop has no rAF timestamp: its start stands in
      { frame: 2, t_raf_us: 1033583, t_start_us: 1033583, t_end_us: 1034833, epoch: 3, seq: 2022, t_dev_us: 9088000, flags: FRAME_FLAGS.blank }
    ])
  })

  it('keeps every record across a 2 s stall and sends them with the first frame after it', () => {
    const { log: l, reports, frames } = log()
    l.start(counts)
    let t = 0
    for (let f = 0; f < 50; f++, t += FRAME_MS) { l.maybeFlush(t); l.record(frameAt(t), counts) }
    expect(reports).toHaveLength(0)
    t += 2000 // the main thread stalls: no frame, no flush
    expect(l.maybeFlush(t)).toBe(true)
    expect(frames().map(r => r.frame)).toEqual([...Array(50).keys()])
    for (let f = 0; f < 70; f++, t += FRAME_MS) { l.maybeFlush(t); l.record(frameAt(t), counts) }
    l.flush()
    expect(frames().map(r => r.frame)).toEqual([...Array(120).keys()])
    expect(l.stats().dropped).toBe(0)
  })

  it(`holds at most ${MAX_BATCH} frames per batch`, () => {
    const { log: l, reports } = log()
    l.start(counts)
    for (let f = 0; f < 2500; f++) l.record(frameAt(f * 0.1), counts) // 10 kHz, no flush in between
    l.flush()
    expect(reports.map(r => (r as FramesReport).frames.length)).toEqual([1000, 1000, 500])
    for (const report of reports) expect(linkErrors(asMessage(report))).toEqual([])
    // and maybeFlush sends as soon as a batch is full, before the interval
    const second = log()
    second.log.start(counts)
    for (let f = 0; f < MAX_BATCH; f++) second.log.record(frameAt(f * 0.1), counts)
    expect(second.log.maybeFlush(100)).toBe(true)
  })

  it('holds the frames of one world only', () => {
    const { log: l, reports } = log()
    l.start(counts)
    for (let f = 0; f < 10; f++) l.record(frameAt(f * FRAME_MS), counts)
    l.setWorld('hallway')
    expect(reports).toHaveLength(0)
    l.setWorld('arena')
    for (let f = 10; f < 15; f++) l.record(frameAt(f * FRAME_MS), counts)
    l.flush()
    expect(reports.map(r => [(r as FramesReport).world, (r as FramesReport).frames.map(x => x.frame)])).toEqual([
      ['hallway', [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]], ['arena', [10, 11, 12, 13, 14]]
    ])
    expect(() => l.setWorld('a/b')).toThrow(/not an id/)
  })

  it('records nothing before start (renderer ready) and numbers frames from 0 there', () => {
    const { log: l, frames } = log()
    l.record(frameAt(0), counts)
    expect(l.stats().recorded).toBe(0)
    l.start(counts)
    l.record(frameAt(FRAME_MS), counts)
    l.stop()
    l.record(frameAt(2 * FRAME_MS), counts)
    expect(frames().map(r => r.frame)).toEqual([0])
    expect(() => createFrameLog({ send: () => {}, world: 'w', flushIntervalMs: 1500 })).toThrow(/flushIntervalMs/)
    expect(() => createFrameLog({ send: () => {}, world: '1w' })).toThrow(/not an id/)
  })

  it('keeps the records a failed send held, retries an interval later, and drops the oldest only when full', () => {
    let fail = true
    const sent: FrameRecord[] = []
    const l = createFrameLog({
      world: 'w', timeOriginMs: 0, capacity: MAX_BATCH,
      send: report => { if (fail) throw new Error('port gone'); if (report.kind === 'frames') sent.push(...report.frames) }
    })
    l.start(counts)
    let t = 0
    for (let f = 0; f < 70; f++, t += FRAME_MS) { l.maybeFlush(t); l.record(frameAt(t), counts) }
    expect(l.stats()).toMatchObject({ sendErrors: 1, pending: 70 })
    expect(l.maybeFlush(t)).toBe(false) // not before the retry time
    fail = false
    t += 1000
    expect(l.maybeFlush(t)).toBe(true)
    expect(sent.map(r => r.frame)).toEqual([...Array(70).keys()])
    fail = true
    for (let f = 0; f < MAX_BATCH + 5; f++) l.record(frameAt(t + f), counts)
    expect(l.stats()).toMatchObject({ dropped: 5, pending: MAX_BATCH })
    fail = false
    l.flush()
    // the frame index shows the gap downstream
    expect(sent[70]!.frame).toBe(75)
  })
})

describe('a crash', () => {
  it('loses at most one flush interval: a killed port delivers every batch sent before it died', async () => {
    const { port1, port2 } = new MessageChannel()
    const delivered: FrameRecord[] = []
    port2.on('message', (message: ReportMessage) => {
      if (message.report.kind === 'frames') delivered.push(...message.report.frames)
    })
    const link = createHostLink({ handleMessage: () => {} }, { post: message => port1.postMessage(message) })
    const l = createFrameLog({ send: link.report, world: 'hallway', timeOriginMs: ORIGIN_MS })
    l.start(counts)
    const crashAt = 5432 // ms: the renderer dies here, with what the frame log held
    let t = 0
    const recorded: number[] = []
    for (let f = 0; t < crashAt; f++, t = f * FRAME_MS) {
      l.maybeFlush(t)
      l.record(frameAt(t), counts)
      recorded.push(t)
    }
    await new Promise(resolve => setTimeout(resolve, 20))
    port2.close() // the port is killed with the renderer
    port1.close()
    expect(delivered.map(r => r.frame)).toEqual([...Array(delivered.length).keys()])
    const lost = recorded.slice(delivered.length)
    expect(lost.length).toBeGreaterThan(0)
    // what was lost was recorded within one flush interval before the crash
    expect(crashAt - lost[0]!).toBeLessThanOrEqual(1000)
    expect(lost.length).toBeLessThanOrEqual(60)
  })
})

describe('flags', () => {
  it('flags hidden when it happened at any time since the previous frame, and a frame without a context', () => {
    const { log: l, frames } = log()
    l.start(counts)
    l.record(frameAt(0), counts)
    l.noteHidden(true)
    l.noteHidden(false) // hidden and visible again between two frames
    l.record(frameAt(FRAME_MS), counts)
    l.record(frameAt(2 * FRAME_MS), counts)
    l.record(frameAt(3 * FRAME_MS), counts, true) // the host has asked the context
    l.flush()
    expect(frames().map(r => r.flags)).toEqual([0, FRAME_FLAGS.hidden, 0, FRAME_FLAGS.contextLost])
    expect(l.stats()).toMatchObject({ hiddenFrames: 1, contextLostFrames: 1 })
  })

  it('flags the colour of a transition between worlds, and whether anything else was seen', () => {
    const { log: l, frames, reports } = log()
    l.start(counts)
    for (const [i, colorShare] of [0, 0.004, 0.996, 1].entries()) l.record(frameAt(i * FRAME_MS, { colorShare }), counts)
    l.record(frameAt(4 * FRAME_MS, { colorShare: 1, frozen: true }), counts)
    l.flush()
    const { veiled, covered, frozen } = FRAME_FLAGS
    expect(frames().map(r => r.flags)).toEqual([0, veiled, veiled, veiled + covered, frozen + veiled + covered])
    for (const report of reports) expect(linkErrors(asMessage(report))).toEqual([])
  })

  it('flags the frames of a rehearsal whose heading was that of the mouse, not that of the pose', () => {
    const { log: l, frames, reports } = log()
    l.start(counts)
    for (const [i, looked] of [undefined, true, false].entries()) l.record(frameAt(i * FRAME_MS, { looked }), counts)
    l.flush()
    expect(frames().map(r => r.flags)).toEqual([0, FRAME_FLAGS.looked, 0])
    for (const report of reports) expect(linkErrors(asMessage(report))).toEqual([])
  })

  it('flags a rise in shader programs or textures after ready, at the frame it happened', () => {
    const { log: l, frames } = log()
    l.start({ programs: 6, textures: 2 })
    l.record(frameAt(0), { programs: 6, textures: 2 })
    l.record(frameAt(FRAME_MS), { programs: 7, textures: 2 })
    l.record(frameAt(2 * FRAME_MS), { programs: 7, textures: 2 })
    l.record(frameAt(3 * FRAME_MS), { programs: 7, textures: 1 })
    l.record(frameAt(4 * FRAME_MS), { programs: 7, textures: 2 })
    l.flush()
    expect(frames().map(r => r.flags)).toEqual([0, FRAME_FLAGS.postReadyRise, 0, 0, FRAME_FLAGS.postReadyRise])
    expect(l.stats().postReadyRises).toBe(2)
  })

  it('takes the visibility from synthetic page events, which tell of a lost context as well (watchStimulusPage)', () => {
    const { log: l, frames, reports } = log()
    const doc = Object.assign(new EventTarget(), { hidden: false }) as EventTarget & { hidden: boolean }
    const canvas = new EventTarget()
    let lost = 0
    l.start(counts)
    const unwatch = watchStimulusPage({ document: doc as PageDocument, canvas }, l, () => { lost++ })
    l.record(frameAt(0), counts)
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    // a page turning hidden sends what waits: no frame callback runs while it is hidden
    expect(reports).toHaveLength(1)
    doc.hidden = false
    doc.dispatchEvent(new Event('visibilitychange'))
    l.record(frameAt(500), counts)
    canvas.dispatchEvent(new Event('webglcontextlost'))
    unwatch()
    canvas.dispatchEvent(new Event('webglcontextlost'))
    doc.hidden = true
    doc.dispatchEvent(new Event('visibilitychange'))
    l.record(frameAt(600), counts)
    l.flush()
    expect(frames().map(r => r.flags)).toEqual([0, FRAME_FLAGS.hidden, 0])
    expect(lost).toBe(1)
  })
})

describe('through the render host and the render port', () => {
  const content = (): RenderContent => ({
    scene: new THREE.Scene(), projection: { fov: 75, near: 0.1, far: 1000 }, start: { x: 0, feetY: 0, z: 0, yaw: 0 },
    assets: [], diagnostics: [], source: 'test'
  })

  function scheduler() {
    let pending: ((t: number) => void) | null = null
    const s: FrameScheduler = { request: cb => { pending = cb; return 1 }, cancel: () => { pending = null } }
    return { s, tick: (t: number) => { const cb = pending; pending = null; cb?.(t) } }
  }

  it('sends the frames of the loop over a MessagePort, in order, with their clock domain', async () => {
    const { port1, port2 } = new MessageChannel()
    const received: ReportMessage[] = []
    port2.on('message', (message: ReportMessage) => received.push(message))
    // the worker's end posts poses and render-state changes; the host's end is connected like a scene window's
    const { FakeWebGLRenderer, instances } = fakeRendererClass()
    let link: ReturnType<typeof createHostLink> | null = null
    // A short interval, so that the frames of a fraction of a second on the realm's clock make several batches
    const frameLog = createFrameLog({ send: report => link!.report(report), world: 'hallway', flushIntervalMs: 50 })
    const host = createRenderHost({
      canvas: { width: 300, height: 150 } as unknown as OffscreenCanvas, width: 800, height: 600, pixelRatio: 1,
      WebGLRenderer: FakeWebGLRenderer, presentation: { mode: 'smooth', samplePeriodUs: 50_000 }, frameLog
    })
    const connection = connectRenderPort(port1 as unknown as RenderPort, host)
    link = connection.link
    host.setContent(content())
    host.startFrameLog()
    const { s, tick } = scheduler()
    host.start(s)
    // A sample every third frame, posted on the port as the motion worker posts them; the frames
    // run on the realm's clock, which the poses' arrival times are on too
    const pose = (seq: number): HostPose => ({ seq, epoch: 0, t_dev_us: seq * 50_000, x: 0, feetY: 0, z: -seq, yaw: 0 })
    const settle = async (done: () => boolean) => {
      for (let i = 0; i < 500 && !done(); i++) await new Promise(resolve => setTimeout(resolve, 1))
    }
    let seq = 0
    for (let f = 0; f < 150; f++) {
      if (f % 3 === 0) {
        port2.postMessage({ type: 'pose', pose: pose(++seq) })
        if (seq === 3) port2.postMessage({ type: 'render_state', change: { seq: 3, epoch: 0, freeze: true } })
        const expected = seq + (seq >= 3 ? 1 : 0)
        await settle(() => link!.received >= expected)
      }
      tick(performance.now())
    }
    instances[0]!.info.programs.push({}) // a program compiled after ready
    tick(performance.now())
    host.stop()
    await settle(() => received.reduce((n, m) => n + (m.report.kind === 'frames' ? m.report.frames.length : 0), 0) >= 151)
    connection.disconnect()
    port1.close()

    expect(link.refused).toBe(0)
    expect(received.length).toBeGreaterThanOrEqual(3)
    const records: FrameRecord[] = []
    for (const message of received) {
      expect(message.type).toBe('render_report')
      expect(linkErrors(asMessage(message.report))).toEqual([])
      expect(message.report.time_origin_us).toBe(Math.round(performance.timeOrigin * 1000))
      if (message.report.kind === 'frames') records.push(...message.report.frames)
    }
    expect(records.map(r => r.frame)).toEqual([...Array(151).keys()])
    expect(records.every(r => r.seq !== undefined && Number.isInteger(r.t_dev_us))).toBe(true)
    expect(records.some(r => r.seq_next !== undefined)).toBe(true) // smooth: interpolated frames
    expect(records.filter(r => r.flags & FRAME_FLAGS.frozen).every(r => r.seq! >= 3)).toBe(true)
    expect(records[150]!.flags & FRAME_FLAGS.postReadyRise).toBe(FRAME_FLAGS.postReadyRise)
    expect(records.slice(0, 150).every(r => !(r.flags & FRAME_FLAGS.postReadyRise))).toBe(true)
  })

  it("flags a frame drawn while the host's context check reports a lost context", () => {
    const { FakeWebGLRenderer, instances } = fakeRendererClass()
    const c = collector()
    const frameLog = createFrameLog({ send: c.send, world: 'hallway' })
    const host = createRenderHost({
      canvas: { width: 300, height: 150 } as unknown as OffscreenCanvas, width: 8, height: 8, pixelRatio: 1,
      WebGLRenderer: FakeWebGLRenderer, presentation: { mode: 'latest', samplePeriodUs: 50_000 }, frameLog
    })
    host.renderFrame(0) // before ready: not recorded
    host.startFrameLog()
    host.renderFrame(16)
    instances[0]!.contextLost = true
    host.renderFrame(33)
    host.dispose()
    expect(c.frames().map(r => [r.frame, r.flags])).toEqual([[0, 0], [1, FRAME_FLAGS.contextLost]])
    expect(() => createRenderHost({
      canvas: {} as OffscreenCanvas, width: 8, height: 8, pixelRatio: 1, WebGLRenderer: FakeWebGLRenderer,
      presentation: { mode: 'latest', samplePeriodUs: 50_000 }
    }).startFrameLog()).toThrow(/no frame log/)
  })

  it('sends the frames it holds when the motion worker says that the session is ending', () => {
    const { FakeWebGLRenderer } = fakeRendererClass()
    const c = collector()
    const host = createRenderHost({
      canvas: { width: 300, height: 150 } as unknown as OffscreenCanvas, width: 8, height: 8, pixelRatio: 1,
      WebGLRenderer: FakeWebGLRenderer, presentation: { mode: 'latest', samplePeriodUs: 50_000 },
      frameLog: createFrameLog({ send: c.send, world: 'hallway' })
    })
    host.setContent(content())
    host.startFrameLog()
    for (const ms of [0, 16, 33]) host.renderFrame(ms)
    expect(c.frames()).toEqual([])
    host.handleMessage({ type: 'flush' })
    expect(c.frames().map(r => r.frame)).toEqual([0, 1, 2])
    host.dispose()
  })

  it('names the sample of every frame after the first pose, blanked frames too', () => {
    const { FakeWebGLRenderer } = fakeRendererClass()
    const c = collector()
    const frameLog = createFrameLog({ send: c.send, world: 'hallway' })
    const host = createRenderHost({
      canvas: { width: 300, height: 150 } as unknown as OffscreenCanvas, width: 8, height: 8, pixelRatio: 1,
      WebGLRenderer: FakeWebGLRenderer, presentation: { mode: 'latest', samplePeriodUs: 50_000 }, frameLog
    })
    host.setContent(content())
    host.startFrameLog()
    host.renderFrame(0)
    for (let seq = 1; seq <= 4; seq++) {
      host.setPose({ seq, epoch: 0, t_dev_us: seq * 50_000, x: 0, feetY: 0, z: -seq, yaw: 0 }, seq * 50)
      if (seq === 2) host.setRenderState({ seq: 2, epoch: 0, display: 'blank' })
      if (seq === 4) host.setRenderState({ seq: 4, epoch: 0, display: 'on' })
      host.renderFrame(seq * 50 + 5)
    }
    host.dispose()
    for (const report of c.reports) expect(linkErrors(asMessage(report))).toEqual([])
    // seq and t_dev_us are left out only before the first pose (render.report FrameRecord)
    expect(c.frames().map(r => [r.frame, r.seq, r.t_dev_us, r.flags & FRAME_FLAGS.blank])).toEqual([
      [0, undefined, undefined, 0], [1, 1, 50_000, 0], [2, 2, 100_000, 1], [3, 3, 150_000, 1], [4, 4, 200_000, 0]
    ])
  })

  it('refuses a bad message from the worker without stopping, and counts it', () => {
    const refused: unknown[] = []
    const link = createHostLink({ handleMessage: m => { if ((m as { type?: string }).type !== 'pose') throw new TypeError('unknown') } },
      { post: () => {}, onRefused: (_error, message) => refused.push(message) })
    link.receive({ type: 'pose' })
    link.receive({ type: 'teleport' })
    expect([link.received, link.refused, refused]).toEqual([2, 1, [{ type: 'teleport' }]])
  })

  it('gives the ready report its session header: host kind, drawing buffer, pixel ratio, settings', () => {
    const { FakeWebGLRenderer } = fakeRendererClass()
    const host = createRenderHost({
      canvas: { width: 300, height: 150 } as unknown as OffscreenCanvas, width: 960, height: 540, pixelRatio: 2,
      WebGLRenderer: FakeWebGLRenderer, presentation: { mode: 'latest', samplePeriodUs: 50_000 }
    })
    const header = sessionHeader(host.info(), 'main', { refreshHz: 60 })
    expect(header).toMatchObject({ host: 'main', canvas_width: 1920, canvas_height: 1080, pixel_ratio: 2, refresh_hz: 60 })
    expect(header.settings).toMatchObject({ shadows: false, toneMapping: 'NoToneMapping' })
    // with REN-8's own fields it is a valid ready report
    const ready: RenderReportData = { kind: 'ready', time_origin_us: 1, warmup_us: 812345, programs: 6, textures: 2, ...header }
    expect(linkErrors(asMessage(ready))).toEqual([])
  })
})

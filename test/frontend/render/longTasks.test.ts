// Long-task and long-animation-frame observation and timed handlers (src/render/longTasks.ts, plan
// item REN-12), with a stand-in PerformanceObserver: Node has no longtask entries. The entries go
// out with the frame log as render.report long_tasks, valid under the link protocol, in the form
// the rig runtime writes to longtasks.jsonl. That injected 60 and 120 ms busy-waits appear with
// matching durations and a 40 ms one does not is checked in Electron (test/render, npm run
// test:render).
import { describe, expect, it } from 'vitest'
import type { LongTaskEntry, RenderReportData } from '../../../src/protocol/linkTypes.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import { createFrameLog, createLongTaskObserver, HANDLER_THRESHOLD_MS, toLongTaskEntry } from '../../../src/render/index.ts'
import type { FrameLogInput, ObserverClass } from '../../../src/render/index.ts'

const entry = (fields: Record<string, unknown>) => fields as unknown as PerformanceEntry

/** A PerformanceObserver stand-in: one instance; deliver() hands it entries */
function fakeObserver(supported: string[] = ['longtask', 'long-animation-frame', 'mark']) {
  const calls: unknown[] = []
  let callback: ((list: { getEntries(): readonly PerformanceEntry[] }) => void) | null = null
  class Fake {
    static readonly supportedEntryTypes = supported
    constructor(cb: (list: { getEntries(): readonly PerformanceEntry[] }) => void) { callback = cb }
    observe(options: unknown) { calls.push(['observe', options]) }
    disconnect() { calls.push(['disconnect']) }
  }
  return {
    Observer: Fake as unknown as ObserverClass, calls,
    deliver: (...entries: PerformanceEntry[]) => callback!({ getEntries: () => entries })
  }
}

describe('entries', () => {
  it('converts long tasks and long animation frames to protocol entries, without script attribution', () => {
    expect(toLongTaskEntry(entry({
      entryType: 'longtask', name: 'self', startTime: 9101.2, duration: 61, attribution: [{ containerSrc: 'file:///x.js' }]
    }))).toEqual({ entry: 'longtask', name: 'self', t_start_us: 9101200, duration_us: 61000 })
    expect(toLongTaskEntry(entry({
      entryType: 'long-animation-frame', name: 'long-animation-frame', startTime: 9101.1, duration: 74.8, blockingDuration: 24.8,
      renderStart: 9162.4, styleAndLayoutStart: 9163, scripts: [{ sourceURL: 'file:///C:/three-maze/dist/index.js' }]
    }))).toEqual({
      entry: 'long-animation-frame', name: 'long-animation-frame', t_start_us: 9101100, duration_us: 74800, blocking_us: 24800,
      render_start_us: 9162400, style_layout_start_us: 9163000
    })
    // a frame that did not render has renderStart 0: left out; a name that is not an id: left out
    expect(toLongTaskEntry(entry({ entryType: 'long-animation-frame', name: 'https://x/y', startTime: 1, duration: 55, blockingDuration: 5, renderStart: 0, styleAndLayoutStart: 0 })))
      .toEqual({ entry: 'long-animation-frame', t_start_us: 1000, duration_us: 55000, blocking_us: 5000 })
    expect(toLongTaskEntry(entry({ entryType: 'mark', name: 'm', startTime: 1, duration: 0 }))).toBeNull()
  })

  it('observes both types, buffered, from start to stop, and names the types the realm lacks', () => {
    const fake = fakeObserver()
    const taken: LongTaskEntry[] = []
    const observer = createLongTaskObserver({ sink: e => taken.push(e), PerformanceObserver: fake.Observer })
    expect(observer.start()).toEqual({ observed: ['longtask', 'long-animation-frame'], unsupported: [] })
    expect(observer.observing).toBe(true)
    expect(() => observer.start()).toThrow(/already observing/)
    expect(fake.calls).toEqual([
      ['observe', { type: 'longtask', buffered: true }], ['observe', { type: 'long-animation-frame', buffered: true }]
    ])
    fake.deliver(entry({ entryType: 'longtask', name: 'self', startTime: 100, duration: 60 }),
      entry({ entryType: 'long-animation-frame', name: 'long-animation-frame', startTime: 99, duration: 70, blockingDuration: 20, renderStart: 160, styleAndLayoutStart: 161 }))
    observer.stop()
    expect(fake.calls[fake.calls.length - 1]).toEqual(['disconnect'])
    expect(taken.map(e => [e.entry, e.duration_us])).toEqual([['longtask', 60000], ['long-animation-frame', 70000]])
    expect(observer.counts()).toEqual({ longtask: 1, 'long-animation-frame': 1, handler: 0 })

    const workerLike = fakeObserver(['mark', 'measure', 'resource']) // a worker's PerformanceObserver
    const none = createLongTaskObserver({ sink: () => {}, PerformanceObserver: workerLike.Observer })
    expect(none.start()).toEqual({ observed: [], unsupported: ['longtask', 'long-animation-frame'] })
    expect(none.observing).toBe(false)
    // Node's own PerformanceObserver has neither type
    expect(createLongTaskObserver({ sink: () => {} }).start().observed).toEqual([])
  })
})

describe('timed handlers', () => {
  it(`logs a handler that ran ${HANDLER_THRESHOLD_MS} ms or longer, by name, and passes its argument and errors on`, () => {
    let clock = 1000
    const taken: LongTaskEntry[] = []
    const observer = createLongTaskObserver({ sink: e => taken.push(e), now: () => clock, PerformanceObserver: fakeObserver().Observer })
    const seen: number[] = []
    const handler = observer.timed('render_port', (ms: number) => { seen.push(ms); clock += ms })
    for (const ms of [2.9, 3, 10, 0]) handler(ms)
    const failing = observer.timed('ipc:session', (_: unknown) => { clock += 7; throw new Error('bad message') })
    expect(() => failing(null)).toThrow('bad message')
    expect(seen).toEqual([2.9, 3, 10, 0])
    expect(taken).toEqual([
      { entry: 'handler', name: 'render_port', t_start_us: 1002900, duration_us: 3000 },
      { entry: 'handler', name: 'render_port', t_start_us: 1005900, duration_us: 10000 },
      { entry: 'handler', name: 'ipc:session', t_start_us: 1015900, duration_us: 7000 }
    ])
    expect(() => observer.timed('bad name', () => {})).toThrow(/not an id/)
  })
})

describe('batched with the frame log', () => {
  const frameAt = (t: number): FrameLogInput => ({
    tRafMs: t, tStartMs: t, tEndMs: t + 1, epoch: 0, seq: null, seqNext: null, tDevUs: null, blank: false, frozen: false, colorShare: 0
  })
  const counts = { programs: 1, textures: 1 }

  it('sends the entries as long_tasks reports with the next frames, valid under the link protocol', () => {
    const reports: RenderReportData[] = []
    const log = createFrameLog({ send: r => { reports.push(structuredClone(r)) }, world: 'hallway', timeOriginMs: 5 })
    const fake = fakeObserver()
    const observer = createLongTaskObserver({ sink: e => log.addTask(e, 0), PerformanceObserver: fake.Observer })
    observer.start()
    // a warm-up task before ready is taken too (the gate analysis lists it as outside the session)
    fake.deliver(entry({ entryType: 'longtask', name: 'self', startTime: 10, duration: 300 }))
    log.start(counts)
    for (let f = 0; f < 70; f++) {
      const t = f * 1000 / 60
      if (f === 30) fake.deliver(entry({ entryType: 'longtask', name: 'self', startTime: t - 60, duration: 60 }))
      log.maybeFlush(t)
      log.record(frameAt(t), counts)
    }
    expect(reports.map(r => r.kind)).toEqual(['frames', 'long_tasks'])
    const tasks = reports[1] as Extract<RenderReportData, { kind: 'long_tasks' }>
    expect(tasks.time_origin_us).toBe(5000)
    expect(tasks.entries.map(e => e.duration_us)).toEqual([300000, 60000])
    for (const report of reports) expect(linkErrors({ type: 'render.report', t: 1, data: report })).toEqual([])
    expect(log.stats()).toMatchObject({ tasks: 2, tasksSent: 2, tasksPending: 0 })
  })

  it('sends entries on their own once the oldest waited the interval, and the rest at stop', () => {
    const reports: RenderReportData[] = []
    const log = createFrameLog({ send: r => { reports.push(r) }, world: 'hallway' })
    log.addTask({ entry: 'handler', name: 'render_port', t_start_us: 1, duration_us: 4000 }, 100)
    expect(log.maybeFlush(1099)).toBe(false)
    expect(log.maybeFlush(1100)).toBe(true)
    log.addTask({ entry: 'handler', name: 'render_port', t_start_us: 2, duration_us: 5000 }, 1200)
    log.stop()
    log.addTask({ entry: 'handler', name: 'render_port', t_start_us: 3, duration_us: 6000 }, 1300) // after stop: dropped
    expect(reports.map(r => [r.kind, r.kind === 'long_tasks' ? r.entries.length : 0])).toEqual([['long_tasks', 1], ['long_tasks', 1]])
  })
})

describe('the Electron check (test/render/smoke.mjs, checkLongTasks)', () => {
  const frames = { kind: 'frames', time_origin_us: 1, world: 'smoke', frames: [0, 1].map(frame => ({ frame, t_raf_us: frame, t_start_us: frame, t_end_us: frame, epoch: 0, flags: 0 })) }
  const injected = [
    { kind: 'task', ms: 60, startMs: 1000, endMs: 1060.1 }, { kind: 'task', ms: 120, startMs: 1500, endMs: 1620.05 },
    { kind: 'task', ms: 40, startMs: 2000, endMs: 2040 }, { kind: 'handler', ms: 10, startMs: 2500, endMs: 2510 },
    { kind: 'handler', ms: 1, startMs: 2600, endMs: 2601 }
  ]
  const result = (entries: LongTaskEntry[]) => ({
    observed: ['longtask', 'long-animation-frame'], injected,
    reports: [frames, { kind: 'long_tasks', time_origin_us: 1, entries }]
  })
  const good: LongTaskEntry[] = [
    { entry: 'longtask', name: 'self', t_start_us: 999_500, duration_us: 61_000 },
    { entry: 'long-animation-frame', name: 'long-animation-frame', t_start_us: 999_000, duration_us: 75_000 },
    { entry: 'longtask', name: 'self', t_start_us: 1_499_800, duration_us: 121_000 },
    { entry: 'handler', name: 'smoke_handler', t_start_us: 2_500_000, duration_us: 10_000 }
  ]

  it('passes the entries the probe saw, and fails a 40 ms entry, a missing one or a wrong duration', async () => {
    const { checkLongTasks } = await import('../../render/smoke.mjs')
    expect(checkLongTasks(result(good))).toEqual([])
    expect(checkLongTasks(result([...good, { entry: 'longtask', name: 'self', t_start_us: 2_000_000, duration_us: 50_000 }])))
      .toEqual([expect.stringMatching(/the 40 ms busy-wait \(task\) gave 1 longtask/)])
    expect(checkLongTasks(result(good.filter(e => e.duration_us !== 121_000))))
      .toEqual([expect.stringMatching(/the 120 ms busy-wait \(task\) gave 0 longtask entries/)])
    expect(checkLongTasks(result(good.map(e => e.duration_us === 61_000 ? { ...e, duration_us: 80_000 } : e))))
      .toEqual([expect.stringMatching(/the 60 ms busy-wait \(task\) gave a 80 ms longtask entry/)])
    expect(checkLongTasks({ ...result(good), observed: ['longtask'] }))
      .toEqual([expect.stringMatching(/does not observe long-animation-frame/)])
  })
})

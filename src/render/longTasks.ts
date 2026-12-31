// Long-task and long-animation-frame observation, and timed handlers, on the render host's main
// thread (plan item REN-12; ADR-0003 1d and Decision 2). Two sources of entries, both batched with
// the frame log (./frameLog.ts, addTask) and sent as `render.report` `long_tasks` (link protocol v1,
// section 11), which the rig runtime writes to longtasks.jsonl for the gate analysis
// (docs/timing/gate-analysis.md, sections 2 and 5):
//
// - A PerformanceObserver for 'longtask' and 'long-animation-frame' entries, buffered, from
//   renderer ready to the end of the session. A long task is a task of 50 ms or more; a long
//   animation frame one whose frame took that long. Script attribution is left out: it holds file
//   URLs (link protocol rule E3). Probe on Electron 44.7.0 (Chrome 152, 2026-10-09; the phase-1
//   plan, REN-12): a 60 ms busy task gave a 60 ms entry of each type, a 49 ms task none.
//   PerformanceObserver in a worker has no longtask type, so the main thread observes even after
//   a render-worker promotion (ADR-0003 Decision 3).
// - Handlers the app times itself (timed()): the render port's message handler, IPC handlers. One
//   that ran HANDLER_THRESHOLD_MS or longer becomes a `handler` entry: 3 ms, the threshold the gate
//   analysis fixes (section 5, proposed under D18). The rAF callback is not timed here: the frame
//   log records the entry and exit of every callback (t_start_us, t_end_us), which the gate
//   analysis counts as a task of its own, so a second entry would list it twice.
//
// DOM-free: PerformanceObserver and performance exist in a window and in a worker alike.
import type { LongTaskEntry } from '../protocol/linkTypes.ts'

/** The app logs its own handlers from this duration on, ms (gate analysis, section 5) */
export const HANDLER_THRESHOLD_MS = 3

/** The entry types observed, in the protocol's names (PerformanceEntry.entryType) */
export const OBSERVED_TYPES = Object.freeze(['longtask', 'long-animation-frame'] as const)

const ID = /^[A-Za-z][A-Za-z0-9_.:-]{0,63}$/
const us = (ms: number) => Math.max(0, Math.round(ms * 1000))

/** What the observer needs of a PerformanceObserver class */
export interface ObserverClass {
  new (callback: (list: { getEntries(): readonly PerformanceEntry[] }) => void): {
    observe(options: { type: string, buffered?: boolean }): void
    disconnect(): void
  }
  readonly supportedEntryTypes?: readonly string[]
}

export interface LongTaskObserverOptions {
  /** Takes each entry: the frame log's addTask */
  sink(entry: LongTaskEntry): void
  /** The realm's PerformanceObserver; tests pass a stand-in */
  PerformanceObserver?: ObserverClass
  /** The clock of the timed handlers, ms; default performance.now() */
  now?: () => number
  /** The handlers' threshold, ms; default HANDLER_THRESHOLD_MS */
  handlerThresholdMs?: number
}

export interface LongTaskObserver {
  /** Starts observing (at renderer ready): the entry types observed, and those the realm lacks */
  start(): { observed: string[], unsupported: string[] }
  /** Stops observing; the entries already given to the sink stay there */
  stop(): void
  readonly observing: boolean
  /**
   * The handler, timed: a call that lasts the threshold or longer gives a `handler` entry named
   * `name` (an id, for example render_port or ipc:session). One argument, so that the wrapper
   * allocates nothing per call.
   */
  timed<T>(name: string, handler: (arg: T) => void): (arg: T) => void
  /** Entries given to the sink, by type */
  counts(): Record<'longtask' | 'long-animation-frame' | 'handler', number>
}

/** A PerformanceEntry of an observed type as a protocol entry (no script attribution) */
export function toLongTaskEntry(entry: PerformanceEntry): LongTaskEntry | null {
  const type = entry.entryType
  if (type !== 'longtask' && type !== 'long-animation-frame') return null
  const out: LongTaskEntry = { entry: type, t_start_us: us(entry.startTime), duration_us: us(entry.duration) }
  if (typeof entry.name === 'string' && ID.test(entry.name)) out.name = entry.name
  if (type === 'long-animation-frame') {
    // PerformanceLongAnimationFrameTiming: not in TypeScript's library yet
    const frame = entry as PerformanceEntry & { blockingDuration?: number, renderStart?: number, styleAndLayoutStart?: number }
    if (typeof frame.blockingDuration === 'number') out.blocking_us = us(frame.blockingDuration)
    if (typeof frame.renderStart === 'number' && frame.renderStart > 0) out.render_start_us = us(frame.renderStart)
    if (typeof frame.styleAndLayoutStart === 'number' && frame.styleAndLayoutStart > 0) {
      out.style_layout_start_us = us(frame.styleAndLayoutStart)
    }
  }
  return out
}

export function createLongTaskObserver(options: LongTaskObserverOptions): LongTaskObserver {
  if (typeof options.sink !== 'function') throw new TypeError('long tasks: sink must be a function')
  const Observer = options.PerformanceObserver ?? (typeof PerformanceObserver === 'function' ? PerformanceObserver as ObserverClass : null)
  const now = options.now ?? (() => performance.now())
  const threshold = options.handlerThresholdMs ?? HANDLER_THRESHOLD_MS
  if (!Number.isFinite(threshold) || threshold < 0) throw new RangeError(`long tasks: handlerThresholdMs must be >= 0 (got ${threshold})`)
  const counts = { longtask: 0, 'long-animation-frame': 0, handler: 0 }
  let observer: InstanceType<ObserverClass> | null = null

  const take = (entry: LongTaskEntry) => {
    counts[entry.entry]++
    options.sink(entry)
  }

  function start(): { observed: string[], unsupported: string[] } {
    if (observer) throw new Error('long tasks: already observing')
    const supported = Observer?.supportedEntryTypes ?? []
    const observed = OBSERVED_TYPES.filter(type => supported.includes(type))
    const unsupported = OBSERVED_TYPES.filter(type => !supported.includes(type))
    if (Observer && observed.length) {
      observer = new Observer(list => {
        for (const entry of list.getEntries()) {
          const converted = toLongTaskEntry(entry)
          if (converted) take(converted)
        }
      })
      // One observe() per type: `buffered` needs `type`, and also delivers the entries of before
      for (const type of observed) observer.observe({ type, buffered: true })
    }
    return { observed: [...observed], unsupported: [...unsupported] }
  }

  function stop(): void {
    observer?.disconnect()
    observer = null
  }

  function timed<T>(name: string, handler: (arg: T) => void): (arg: T) => void {
    if (!ID.test(name)) throw new TypeError(`long tasks: handler name ${JSON.stringify(name)} is not an id`)
    return (arg: T) => {
      const t0 = now()
      try {
        handler(arg)
      } finally {
        const duration = now() - t0
        if (duration >= threshold) take({ entry: 'handler', name, t_start_us: us(t0), duration_us: us(duration) })
      }
    }
  }

  return {
    start,
    stop,
    get observing() { return observer !== null },
    timed,
    counts: () => ({ ...counts })
  }
}

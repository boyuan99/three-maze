// A mock rig runtime and a mock clock for the motion worker's link (src/motion/link.ts): the link
// talks to an in-memory socket whose sent messages the test reads, and its timers run on a clock
// the test advances. Also the runtime's messages and sample streams the tests feed it.
import type { LinkEnvironment, SocketHandlers } from '../../../src/motion/link.ts'
import type { Sample } from '../../../src/protocol/linkTypes.ts'

export const SESSION = 'ses-motion-worker'
export const WORLD = 'hallway'

/** A message the link sent, parsed. */
export type Sent = { type: string, t: number, id?: string, re?: string, data: any }

interface MockTimer {
  ms: number
  due: number
  callback: () => void
  live: boolean
}

export interface MockRuntime {
  env: LinkEnvironment
  /** The mock clock, ms. */
  readonly now: number
  /** Moves the clock on by ms, firing every timer that falls due on the way, in time order. */
  advance(ms: number): void
  /** Moves the clock on without firing timers: time the link spends inside one call. */
  spend(ms: number): void
  /** Every message the link sent, in order. */
  sent: Sent[]
  /** The close codes and reasons the link sent. */
  closes: Array<{ code: number, reason: string }>
  /** How often the link opened a socket. */
  readonly connects: number
  /** The socket opens. */
  open(): void
  /** The runtime sends a message (any value; a string is sent as it is). */
  deliver(message: unknown): void
  /** The runtime, or the network, closes the socket. */
  close(code: number, reason?: string): void
  /** Timers that still run. */
  readonly liveTimers: number
}

export function mockRuntime(start = 1000): MockRuntime {
  let now = start
  let handlers: SocketHandlers | null = null
  let connects = 0
  const timers: MockTimer[] = []
  const sent: Sent[] = []
  const closes: Array<{ code: number, reason: string }> = []
  const socket = () => {
    if (!handlers) throw new Error('the link has not connected')
    return handlers
  }
  return {
    env: {
      connect(_url, h) {
        connects++
        handlers = h
        return {
          send: (text) => sent.push(JSON.parse(text)),
          close: (code, reason) => closes.push({ code, reason }),
        }
      },
      now: () => now,
      every(ms, callback) {
        const timer = { ms, due: now + ms, callback, live: true }
        timers.push(timer)
        return () => { timer.live = false }
      },
    },
    get now() { return now },
    advance(ms) {
      const end = now + ms
      for (;;) {
        const next = timers.filter((t) => t.live).sort((a, b) => a.due - b.due)[0]
        if (!next || next.due > end) break
        // a timer that fell behind (the link was busy, spend()) fires once, then keeps its period
        now = Math.max(now, next.due)
        next.due = now + next.ms
        next.callback()
      }
      now = Math.max(now, end)
    },
    spend(ms) { now += ms },
    sent,
    closes,
    get connects() { return connects },
    open: () => socket().open(),
    deliver: (message) => socket().message(typeof message === 'string' ? message : JSON.stringify(message)),
    close: (code, reason = '') => socket().close(code, reason),
    get liveTimers() { return timers.filter((t) => t.live).length },
  }
}

// --- what the runtime sends ---------------------------------------------------------------------

export function welcome(data: Record<string, unknown> = {}, re = 'h1') {
  return {
    type: 'welcome', t: 512334012, re,
    data: {
      protocol: 'three-maze/link', version: '1.0', role: 'motion', client_id: 'motion-1',
      runtime: { impl: 'threemaze', version: '0.3.0' }, heartbeat_ms: 20, watchdog_ms: 100,
      epoch: 0, session: SESSION, world: WORLD,
      device: {
        profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device',
        time_source: 'device', period_us: 4000, n_axes: 4,
      },
      ...data,
    },
  }
}

export const heartbeat = (n: number) => ({ type: 'heartbeat', t: 1000 + n, data: { n } })

export const sessionState = (state: string, more: { experiment?: string, reason?: string } = {}) => ({
  type: 'session.state', t: 1, data: { state, session: SESSION, ...more },
})

export const sampleBatch = (samples: Sample[], seqSource: 'device' | 'host' = 'device') => ({
  type: 'sample.batch', t: 1, data: { seq_source: seqSource, samples },
})

/** An operator's action, for now or for after the sample `applySeq`, for whatever trial or for one of them. */
export const command = (id: string, action: unknown, applySeq?: number, trial?: number) => ({
  type: 'command', t: 1, id, data: { action, apply_seq: applySeq, trial },
})

/** Seeded uniform numbers in [0, 1) (a linear congruential generator, 32 bits). */
export function lcg(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2 ** 32
  }
}

/**
 * count samples at 250 per second from seq `first`, running forward (-z at yaw 0) at up to 150
 * units/s with some sideways motion and turning. Where `gaps` names an index, that many samples
 * are lost before it: seq jumps and the sample's gap says so.
 */
export function makeSamples(count: number, seed = 1, first = 0,
  gaps: Record<number, number> = {}): Sample[] {
  const rnd = lcg(seed)
  const out: Sample[] = []
  let seq = first - 1
  let t = 1_000_000
  for (let i = 0; i < count; i++) {
    const gap = gaps[i] ?? 0
    seq = (seq + 1 + gap) >>> 0
    t += 4000 * (1 + gap)
    out.push({
      seq, t_dev_us: t, dt_us: 4000 * (1 + gap),
      d: [(rnd() - 0.2) * 0.6, (rnd() - 0.5) * 0.1, (rnd() - 0.5) * 0.02],
      raw: [0, 0, 0, 0], flags: 0, gap,
    })
  }
  return out
}

/** Splits samples into batches of seeded random sizes from 1 to max. */
export function batches<T>(items: T[], max: number, seed = 2): T[][] {
  const rnd = lcg(seed)
  const out: T[][] = []
  for (let i = 0; i < items.length;) {
    const n = 1 + Math.floor(rnd() * max)
    out.push(items.slice(i, i + n))
    i += n
  }
  return out
}

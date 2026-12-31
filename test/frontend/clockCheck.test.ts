// Display-based frame-clock check (src/render/clockCheck.ts; ADR-0003 1d, plan item REN-4) on
// synthetic requestAnimationFrame timestamps, clamped to 0.1 ms as Chromium clamps them (the page is
// not cross-origin isolated).
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { linkErrors } from '../../src/protocol/validate.js'
import { analyzeClock, CLOCK_WINDOW_MS, createClockCheck, createRenderHost } from '../../src/render/index.ts'
import type { ClockDisplay, ClockReport, FrameScheduler } from '../../src/render/index.ts'
import { fakeRendererClass } from './render/fakeRenderer.ts'

interface Clock {
  /** Frame period, ms */
  periodMs: number
  /** Each interval is the period plus a uniform jitter in [-jitterMs, +jitterMs] */
  jitterMs?: number
  /** Index of a frame after which the renderer stalls 100 ms */
  stallAt?: number
  /** Every this many frames, one frame is missed (its interval is two periods) */
  lateEvery?: number
  seconds?: number
  seed?: number
}

/** rAF timestamps of a clock, clamped to 0.1 ms */
function timestamps({ periodMs, jitterMs = 0, stallAt = -1, lateEvery = 0, seconds = 15, seed = 7 }: Clock): number[] {
  let state = seed
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647
  const out: number[] = []
  let t = 1000
  while (t < 1000 + seconds * 1000) {
    out.push(Math.floor(t * 10) / 10)
    t += periodMs + (2 * random() - 1) * jitterMs
    if (out.length - 1 === stallAt) t += 100
    if (lateEvery && out.length % lateEvery === 0) t += periodMs
  }
  return out
}

function run(clock: Clock, display: ClockDisplay | null): ClockReport[] {
  const check = createClockCheck({ display, timeOriginMs: 1_792_765_391_123.456 })
  const reports: ClockReport[] = []
  for (const t of timestamps(clock)) {
    const report = check.addFrame(t)
    if (report) reports.push(report)
  }
  return reports
}

const primary = (hz: number): ClockDisplay => ({ displayFrequency: hz, isPrimary: true, primaryDisplayFrequency: hz })

describe('vsync-locked clocks pass, at their display rate', () => {
  // Electron reports whole hertz: a 59.94 Hz display can read as 59 or 60. The fractional rates of
  // real 75, 120 and 144 Hz modes, read with the fraction cut off, would fail if the median were taken
  // of single 0.1 ms-clamped intervals (up to 0.05 ms, 0.7 Hz at 120 Hz, off)
  const cases: Array<[string, number, number]> = [
    ['59.94 Hz read as 59', 59.94, 59], ['59.94 Hz read as 60', 59.94, 60], ['60 Hz', 60, 60], ['75 Hz', 75, 75],
    ['120 Hz', 120, 120], ['144 Hz', 144, 144], ['74.97 Hz read as 74', 74.97, 74], ['119.88 Hz read as 119', 119.88, 119],
    ['119.88 Hz read as 120', 119.88, 120], ['143.98 Hz read as 143', 143.98, 143], ['143.98 Hz read as 144', 143.98, 144]
  ]
  it.each(cases)('%s', (_name, hz, reported) => {
    const reports = run({ periodMs: 1000 / hz }, primary(reported))
    expect(reports.map(r => r.phase)).toEqual(['self_test', 'rolling'])
    for (const report of reports) {
      expect(report.pass).toBe(true)
      expect(report.warnings).toBeUndefined()
      expect(report.display_hz).toBe(reported)
      expect(report.spread_us).toBeLessThanOrEqual(100) // the 0.1 ms clamp
      expect(Math.abs(report.median_hz - hz)).toBeLessThan(0.2) // the clamp shifts it by about 0.005 ms at most
      expect(report.intervals).toBeGreaterThanOrEqual(Math.floor(hz * CLOCK_WINDOW_MS / 1000) - 1)
    }
  })
})

describe('late frames', () => {
  it("leave the median rate at the clock's, and show in the spread", () => {
    // One frame in 8 missed: one interval in 8 is two periods long, so most runs of 10 hold one
    const [report] = run({ periodMs: 1000 / 60, lateEvery: 8 }, primary(60))
    expect(Math.abs(report!.median_hz - 60)).toBeLessThan(0.1)
    expect([report!.pass, report!.warnings]).toEqual([false, ['interval_spread']])
  })
})

describe('what fails', () => {
  it("Chromium's timer fallback (about 17.66 ms, 1.1 ms spread) on a 60 Hz display fails the self-test", () => {
    const [selfTest] = run({ periodMs: 17.66, jitterMs: 0.61 }, primary(60))
    expect(selfTest!.phase).toBe('self_test')
    expect(selfTest!.pass).toBe(false)
    expect(selfTest!.median_hz).toBeGreaterThan(56)
    expect(selfTest!.median_hz).toBeLessThan(57.2)
    expect(selfTest!.spread_us).toBeGreaterThan(1000)
    expect(selfTest!.warnings).toEqual(['rate_differs_from_display', 'interval_spread'])
  })

  it('the fallback rate fails without its spread too', () => {
    const [selfTest] = run({ periodMs: 1000 / 56.5 }, primary(60))
    expect([selfTest!.pass, selfTest!.warnings]).toEqual([false, ['rate_differs_from_display']])
  })

  it('a 1.1 ms spread fails at the right median rate', () => {
    const [selfTest] = run({ periodMs: 1000 / 60, jitterMs: 0.61 }, primary(60))
    expect(Math.abs(selfTest!.median_hz - 60)).toBeLessThan(0.6)
    expect(selfTest!.spread_us).toBeGreaterThan(1000)
    expect([selfTest!.pass, selfTest!.warnings]).toEqual([false, ['interval_spread']])
  })

  it('a stimulus display whose rate differs from the primary display warns (frames follow the primary)', () => {
    const [report] = run({ periodMs: 1000 / 60 }, { displayFrequency: 75, isPrimary: false, primaryDisplayFrequency: 60 })
    expect(report!.warnings).toEqual(['rate_differs_from_display', 'not_primary_display'])
    expect(report!.pass).toBe(false)
    // At the primary's rate (whole hertz apart only) there is nothing to warn of
    const [same] = run({ periodMs: 1000 / 60 }, { displayFrequency: 60, isPrimary: false, primaryDisplayFrequency: 59 })
    expect([same!.pass, same!.warnings]).toEqual([true, undefined])
  })

  it('a display rate that is not known cannot pass', () => {
    for (const display of [null, { displayFrequency: 0 }, { displayFrequency: null }]) {
      const [report] = run({ periodMs: 1000 / 60 }, display)
      expect([report!.pass, report!.warnings, 'display_hz' in report!]).toEqual([false, ['display_rate_unknown'], false])
    }
  })
})

describe('results', () => {
  it('a 5 s self-test, then a result every 5 s, as valid render.report clock data without a gain', () => {
    const reports = run({ periodMs: 1000 / 60, seconds: 21 }, primary(60))
    expect(reports.map(r => r.phase)).toEqual(['self_test', 'rolling', 'rolling', 'rolling'])
    for (const report of reports) {
      expect(report).not.toHaveProperty('gain')
      expect(report.kind).toBe('clock')
      expect(report.time_origin_us).toBe(1_792_765_391_123_456)
      expect(linkErrors({ type: 'render.report', t: 6_201_050, data: report })).toEqual([])
    }
    // The protocol refuses a gain field (protocol/v1/examples/invalid/render-clock-gain.json)
    expect(linkErrors({ type: 'render.report', t: 1, data: { ...reports[0], gain: 1 } })).not.toEqual([])
  })

  it('a single 100 ms stall does not fail a window: late frames are the frame log\'s business', () => {
    const [selfTest] = run({ periodMs: 1000 / 60, stallAt: 100 }, primary(60))
    expect(selfTest!.pass).toBe(true)
  })

  it('checks later windows against the display the window moved to', () => {
    const check = createClockCheck({ display: primary(60) })
    const results: ClockReport[] = []
    for (const [i, t] of timestamps({ periodMs: 1000 / 60, seconds: 11 }).entries()) {
      if (i === 400) check.setDisplay(primary(144))
      const report = check.addFrame(t)
      if (report) results.push(report)
    }
    expect(results.map(r => [r.phase, r.pass, r.display_hz])).toEqual([['self_test', true, 60], ['rolling', false, 144]])
    expect(check.selfTest).toBe(results[0])
  })

  it('too few frames cannot pass', () => {
    expect(analyzeClock([16.7], primary(60), 'self_test')).toMatchObject({ pass: false, intervals: 1, warnings: ['too_few_frames'] })
  })
})

describe('in the render host (REN-4 on the frame loop)', () => {
  it('checks the frames of the loop after ready, and an error in the report callback does not stop it', async () => {
    vi.useFakeTimers()
    try {
      const { FakeWebGLRenderer } = fakeRendererClass()
      const host = createRenderHost({
        canvas: { width: 1, height: 1 } as unknown as OffscreenCanvas, width: 1, height: 1, pixelRatio: 1, WebGLRenderer: FakeWebGLRenderer,
        presentation: { mode: 'latest', samplePeriodUs: 50_000 }
      })
      host.setContent({ scene: new THREE.Scene(), projection: { fov: 75, near: 0.1, far: 1000 }, start: { x: 0, feetY: 0, z: 0, yaw: 0 }, assets: [], diagnostics: [], source: 'test' })
      const reports: ClockReport[] = []
      host.checkClock(primary(60), report => {
        reports.push(report)
        throw new Error('the control window has gone')
      })
      let pending: ((t: number) => void) | null = null
      const scheduler: FrameScheduler = { request: callback => { pending = callback; return 1 }, cancel: () => { pending = null } }
      host.start(scheduler)
      const ts = timestamps({ periodMs: 1000 / 60, seconds: 17 })
      // 10 s before ready: not checked
      for (const t of ts.slice(0, 600)) pending!(t)
      expect(reports).toEqual([])
      await host.warmUp()
      for (const t of ts.slice(600)) pending!(t)
      expect(reports.map(r => [r.phase, r.pass])).toEqual([['self_test', true]])
      expect(host.running).toBe(true)
      expect(() => vi.runAllTimers()).toThrow('the control window has gone')
      host.dispose()
    } finally {
      vi.useRealTimers()
    }
  })
})

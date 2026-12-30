// Display-based frame-clock check (ADR-0003 1d; plan item REN-4). It replaces, for the v1 path, the
// step-0 monitor (src/utils/frameClock.js), which assumed a 60 Hz display (:9) and reported a VR gain
// (:25-27): with the motion core advancing per sample (ADR-0001), the gain no longer depends on frames,
// so no gain is reported. The v0.3 scene keeps the step-0 monitor until it is retired (DPR-19).
//
// What it checks, on the rAF timestamps of the frames drawn after ready:
// - the median frame rate is within 1 % of the display's refresh rate, and at least 1 Hz, because
//   Electron reports whole hertz (a 59.94 Hz display reads as 59 or 60; frameClock.js:48-50). The
//   median interval is taken over CLOCK_RATE_SPAN frames at a time (the median of the means of that
//   many consecutive on-time intervals), not over single intervals: Chromium clamps rAF timestamps
//   to 0.1 ms, so the median of single intervals is the 0.1 ms step nearest the true period, up to
//   0.05 ms off, which is 0.7 Hz at 120 Hz. Added to a whole-hertz reading that cuts the fraction
//   off, that would make locked 74.97, 119.88 and 143.98 Hz clocks fail (read as 74, 119, 143 Hz).
//   Late intervals (over LATE_FACTOR median intervals) are left out of the rate, so a stall moves it
//   no more than it moves a median; they show in the spread;
// - the spread of the intervals, 95th minus 5th percentile, is under 0.5 ms. A vsync-locked clock
//   showed 16.7 ms intervals with at most 0.1 ms spread, Chromium's timer fallback (about 56.5 Hz,
//   when the primary display sleeps or the rendering GPU does not drive it) 17.6 ms with about 1.1 ms
//   (three-maze-notes design/rendering.json, M4);
// - the stimulus display is the primary display, or refreshes at the primary's rate: Chromium paces
//   frames by the primary display (frameClock.js:57-64). This one only warns (not_primary_display).
//
// A 5 s self-test after ready and before the first trial, then a result for every 5 s window.
// Results take the form of the link protocol's render.report clock data (render.report.schema.json,
// clock); they go to the runtime through the motion worker and to the control window, never to an
// overlay on the stimulus. Owner decision D8 a: the rig runtime ends a session whose self-test has failed
// before its first sample, unless whoever started it has allowed that; then an alarm says so.
// The offscreen e2e bench paints at a fixed 60 Hz whatever the display's rate, so there a failed
// check is information, not a failure.
import type { RenderClockCheck, RenderReportDataBase } from '../protocol/linkTypes.ts'

/** The median rate may differ from the display's by this share... */
export const CLOCK_RATE_TOLERANCE = 0.01
/** ...or by this many hertz, whichever is larger */
export const CLOCK_MIN_TOLERANCE_HZ = 1
/** The 95th-minus-5th-percentile interval spread must be under this */
export const CLOCK_MAX_SPREAD_MS = 0.5
/** A stimulus display that is not the primary warns when their rates differ by this much (whole hertz) */
export const PRIMARY_RATE_DIFFERENCE_HZ = 2
/** The self-test after ready, and each rolling window after it */
export const CLOCK_WINDOW_MS = 5000
/**
 * The median frame interval is taken over this many consecutive on-time intervals at a time: the
 * 0.1 ms clamp of rAF timestamps then shifts it by about 0.005 ms at most, instead of 0.05 ms
 */
export const CLOCK_RATE_SPAN = 10
/** An interval longer than this many median intervals is late (as gate counting's 1.5 P): not in the rate */
const LATE_FACTOR = 1.5

/** The display the scene window is on, as electron/main.js's get-window-display-info reports it */
export interface ClockDisplay {
  /** Its id, for the session record */
  id?: number
  /** Its refresh rate in whole hertz; null or 0 if unknown */
  displayFrequency: number | null
  isPrimary?: boolean | null
  /** The primary display's refresh rate */
  primaryDisplayFrequency?: number | null
}

/** A clock-check result as the render report carries it (no gain field) */
export type ClockReport = RenderReportDataBase & { kind: 'clock' } & RenderClockCheck

/** Linear interpolation between order statistics (Hyndman and Fan type 7), of sorted values */
function quantile(sorted: readonly number[], p: number): number {
  const h = (sorted.length - 1) * p
  const lo = Math.floor(h)
  const hi = Math.min(lo + 1, sorted.length - 1)
  return sorted[lo]! + (h - lo) * (sorted[hi]! - sorted[lo]!)
}

const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

/**
 * The median frame interval of intervals in frame order: the median of the means of CLOCK_RATE_SPAN
 * consecutive on-time intervals (the late ones left out), or the median of single intervals when
 * there are fewer on-time ones than that
 */
function medianInterval(ordered: readonly number[], singleMedian: number): number {
  const onTime = ordered.filter(value => value <= LATE_FACTOR * singleMedian)
  if (onTime.length < CLOCK_RATE_SPAN) return singleMedian
  const means: number[] = []
  let sum = 0
  for (let i = 0; i < onTime.length; i++) {
    sum += onTime[i]!
    if (i >= CLOCK_RATE_SPAN) sum -= onTime[i - CLOCK_RATE_SPAN]!
    if (i >= CLOCK_RATE_SPAN - 1) means.push(sum / CLOCK_RATE_SPAN)
  }
  return quantile(means.sort((a, b) => a - b), 0.5)
}

/**
 * The check of one window of frame intervals (ms), in frame order. pass needs at least 2 intervals
 * and a known display rate; without one, the result fails with the warning display_rate_unknown.
 */
export function analyzeClock(intervalsMs: ArrayLike<number>, display: ClockDisplay | null, phase: RenderClockCheck['phase']): RenderClockCheck {
  const ordered = Array.from(intervalsMs).filter(value => Number.isFinite(value) && value > 0)
  const sorted = [...ordered].sort((a, b) => a - b)
  const warnings: string[] = []
  if (sorted.length < 2) {
    return { phase, pass: false, intervals: sorted.length, median_hz: 0, spread_us: 0, warnings: ['too_few_frames'] }
  }
  const medianMs = medianInterval(ordered, quantile(sorted, 0.5))
  const medianHz = 1000 / medianMs
  const spreadMs = quantile(sorted, 0.95) - quantile(sorted, 0.05)
  const displayHz = display?.displayFrequency && display.displayFrequency > 0 ? display.displayFrequency : null

  let rateOk = false
  if (displayHz === null) {
    warnings.push('display_rate_unknown')
  } else {
    rateOk = Math.abs(medianHz - displayHz) <= Math.max(CLOCK_MIN_TOLERANCE_HZ, CLOCK_RATE_TOLERANCE * displayHz)
    if (!rateOk) warnings.push('rate_differs_from_display')
  }
  const spreadOk = spreadMs < CLOCK_MAX_SPREAD_MS
  if (!spreadOk) warnings.push('interval_spread')
  const primaryHz = display?.primaryDisplayFrequency
  if (display && display.isPrimary === false && displayHz !== null && primaryHz && primaryHz > 0 &&
    Math.abs(displayHz - primaryHz) >= PRIMARY_RATE_DIFFERENCE_HZ) {
    warnings.push('not_primary_display')
  }

  return {
    phase,
    pass: rateOk && spreadOk,
    intervals: sorted.length,
    median_hz: round(medianHz, 3),
    ...(displayHz !== null ? { display_hz: displayHz } : {}),
    spread_us: round(spreadMs * 1000, 1),
    ...(warnings.length ? { warnings } : {})
  }
}

export interface ClockCheckOptions {
  display: ClockDisplay | null
  /** The self-test's length and each rolling window's, ms (default CLOCK_WINDOW_MS) */
  windowMs?: number
  /** performance.timeOrigin of the realm, ms, for the report's time_origin_us (default: this realm's) */
  timeOriginMs?: number
}

export interface ClockCheck {
  /** The rAF timestamp of a frame drawn after ready; returns a result when a window completes */
  addFrame(tRafMs: number): ClockReport | null
  /** The scene window moved to another display: later windows are checked against it */
  setDisplay(display: ClockDisplay | null): void
  /** The self-test's result, once it has completed */
  readonly selfTest: ClockReport | null
  readonly results: number
}

/** The self-test over the first windowMs of frames, then a rolling result per windowMs */
export function createClockCheck(options: ClockCheckOptions): ClockCheck {
  const windowMs = options.windowMs ?? CLOCK_WINDOW_MS
  if (!(Number.isFinite(windowMs) && windowMs > 0)) throw new TypeError(`clock check: windowMs must be > 0 (got ${windowMs})`)
  const timeOriginUs = Math.round((options.timeOriginMs ?? performance.timeOrigin) * 1000)
  let display = options.display
  let selfTest: ClockReport | null = null
  let results = 0
  let last: number | null = null
  let windowStart: number | null = null
  const intervals: number[] = []

  function addFrame(tRafMs: number): ClockReport | null {
    if (!Number.isFinite(tRafMs)) return null
    const previous = last
    last = tRafMs
    if (previous === null) {
      windowStart = tRafMs
      return null
    }
    intervals.push(tRafMs - previous)
    if (tRafMs - windowStart! < windowMs) return null
    const report: ClockReport = {
      kind: 'clock',
      time_origin_us: timeOriginUs,
      ...analyzeClock(intervals, display, selfTest ? 'rolling' : 'self_test')
    }
    intervals.length = 0
    windowStart = tRafMs
    if (!selfTest) selfTest = report
    results++
    return report
  }

  return {
    addFrame,
    setDisplay(next) { display = next },
    get selfTest() { return selfTest },
    get results() { return results }
  }
}

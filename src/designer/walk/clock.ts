// The time of a walk. The rig's device gives a sample every period; here a clock asks for one whenever
// a period of the walk's own time is over. That time runs with the wall clock, slower or faster if the
// author wants, stands still in a pause, and goes on by single samples in between. The same time tells
// the picture which moment to show, so slow motion is slow in both, and a pause stops both together.
//
// The picture is behind the samples by the delay of its presentation (src/motion/poseHistory.ts). In a
// pause it catches up with the last one: what one sees is where the animal is.

/** Rates to choose from. */
export const RATES: readonly number[] = [0.25, 0.5, 1, 2, 4]

/** The most wall-clock time one frame may stand for, ms: after a hitch the walk goes on, it does not leap. */
const MOST_MS = 100

export interface WalkClock {
  /** How fast the walk's time runs: one of RATES. */
  rate: number
  paused: boolean
  /** The moment to show, ms: sample n came at n periods. */
  readonly shownMs: number
  /**
   * So much of the wall clock has gone by: calls `sample` for every sample that is due. It may pause the
   * clock instead of giving one.
   */
  advance(wallMs: number, sample: () => void): void
  /** One sample now, in a pause. */
  step(sample: () => void): void
  /** Goes on from the last sample, as after a new beginning. */
  settle(): void
}

export interface ClockOptions {
  periodMs: number
  /** How far the picture is behind the samples. */
  delayMs: number
  /** When the last sample came. The first one is there before the clock starts. */
  latestMs(): number
}

export function createWalkClock({ periodMs, delayMs, latestMs }: ClockOptions): WalkClock {
  /** The walk's time since the last sample. */
  let since = 0
  let shown = 0

  const clock: WalkClock = {
    rate: 1,
    paused: false,
    get shownMs() { return shown },
    advance(wallMs, sample) {
      const ms = Math.min(MOST_MS, Math.max(0, wallMs))
      if (clock.paused) {
        // On to the last sample itself, at the pace of the clock on the wall
        shown = Math.max(shown, Math.min(shown + ms * Math.max(1, clock.rate), latestMs() + delayMs))
        return
      }
      since += ms * clock.rate
      while (since >= periodMs) {
        since -= periodMs
        sample()
        if (clock.paused) since = 0 // a recording has come to its end
      }
      shown = Math.max(shown, latestMs() + since)
    },
    step(sample) {
      since = 0
      sample()
    },
    settle() {
      since = 0
      shown = Math.max(shown, latestMs())
    },
  }
  return clock
}

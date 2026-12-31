// How long a timer runs: so many seconds or, from format 1.1 on, so many ms, and the key of the file that says
// which (./types.ts, TimerStart).
import type { Id, NumberOperand, TimerStart } from './types.ts'

export type LengthKey = 'duration' | 'durationMs'
/** What one of a key's unit is in seconds, and the unit in words and for a figure. */
export const TIMER_UNITS = {
  duration: { seconds: 1, words: 'seconds', unit: 's' },
  durationMs: { seconds: 1e-3, words: 'milliseconds', unit: 'ms' },
} as const satisfies Record<LengthKey, object>

export interface TimerLength { key: LengthKey, value: NumberOperand }
export const lengthOf = (timer: TimerStart): TimerLength =>
  ('durationMs' in timer ? { key: 'durationMs', value: timer.durationMs } : { key: 'duration', value: timer.duration })
/** The action's timer, started for another time in the unit that it has. */
export const startFor = (start: Id, { key, value }: TimerLength): TimerStart =>
  (key === 'durationMs' ? { start, durationMs: value } : { start, duration: value })

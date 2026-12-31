// What a test of the valve may do, while somebody types it: the limits of every test, and those of the rig file if the valve is its. The program that
// opens the valve holds to the same (threemaze/runtime/valve_test.py) and says it in the same words: test/frontend/control/valveCases.json holds the
// two together.
import type { RigWater } from '../../electron.d.ts'
import { long } from '../rest/onRig.ts'

/** How long a pulse is, how many there are, and the time from one to the next, ms */
export interface Pulses { ms: number, pulses: number, everyMs: number }
/** The field that has to be another one, and why, in a sentence */
export interface InTheWay { field: 'ms' | 'pulses' | 'every', why: string }
export type RigLimits = Pick<RigWater, 'limits' | 'flushMs'>

const LONGEST_MS = 10_000, CLOSED_MS = 50, MOST_PULSES = 1000, MOST_OPEN_MS = 120_000
const NONE: RigLimits = { limits: { maxPulseMs: LONGEST_MS, minIntervalMs: CLOSED_MS, maxTotalMsPerSession: MOST_OPEN_MS }, flushMs: null }

/** The program counts whole microseconds, and no sum of them is a little less than it should be */
const usOf = (ms: number): number => Math.round(ms * 1000)

/** One pulse that is longer than a reward may be is a flush of the line, if the rig file allows that. null: nothing is in the way */
export function whyNot({ ms, pulses, everyMs }: Pulses, rig: RigLimits | null): InTheWay | null {
  const { limits: { maxPulseMs, minIntervalMs, maxTotalMsPerSession }, flushMs } = rig ?? NONE
  const isSeries = pulses > 1, isFlush = !isSeries && (flushMs ?? 0) > maxPulseMs, atOnce = isFlush ? flushMs! : maxPulseMs
  if (usOf(ms) > usOf(Math.min(atOnce, LONGEST_MS))) {
    if (atOnce >= LONGEST_MS) return { field: 'ms', why: `A pulse of a test lasts ${long(LONGEST_MS)} at most.` }
    return { field: 'ms', why: `${isSeries && (flushMs ?? 0) > atOnce ? 'In a series the' : 'The'} rig file allows ${long(atOnce)} at a time (safety.${isFlush ? 'prime' : 'reward'}.maxPulseMs).` }
  }
  if (pulses > MOST_PULSES) return { field: 'pulses', why: `A series has ${MOST_PULSES} pulses at most.` }
  const closed = Math.max(minIntervalMs, CLOSED_MS)
  if (isSeries && usOf(everyMs) - usOf(ms) < usOf(closed)) {
    const isRigs = closed > CLOSED_MS, then = `with ${long(ms)} it can open every ${long((usOf(ms) + usOf(closed)) / 1000)}.`
    return { field: 'every', why: `${isRigs ? 'The rig file keeps the valve closed' : 'The valve stays closed'} for ${long(closed)} between two pulses${isRigs ? ' (safety.reward.minIntervalMs)' : ''}: ${then}` }
  }
  const inAll = Math.min(maxTotalMsPerSession, MOST_OPEN_MS)
  if (pulses * usOf(ms) > usOf(inAll)) {
    const what = isSeries ? `${pulses} pulses of ${long(ms)} open` : `A pulse of ${long(ms)} opens`, rule = inAll === MOST_OPEN_MS ? 'a test may do that' : 'the rig file allows that (safety.reward.maxTotalMsPerSession)'
    return { field: isSeries ? 'pulses' : 'ms', why: `${what} the valve for ${long(pulses * usOf(ms) / 1000)} in all, and ${rule} for ${long(inAll)}.` }
  }
  return null
}

/** A number above 0 as somebody types it, '70', '70 ms' or '4,5 V', of which more than a thousandth is no use; or why it is none. `times`: how many of what is
 *  wanted the unit is */
export function readNumber(text: string, unit: string, { isWhole = false, most = Infinity, times = 1 } = {}): { value: number } | { why: string } {
  const [, figure = ''] = new RegExp(`^(\\d+(?:[.,]\\d*)?|[.,]\\d+)\\s*(?:${unit})?$`, 'i').exec(text.trim()) ?? [], value = Math.round(Number(figure.replace(',', '.')) * times * 1000) / 1000
  if (!figure || !(value > 0)) return { why: 'A number above 0 is needed.' }
  if (isWhole && !Number.isInteger(value)) return { why: 'A whole number is needed.' }
  return value > most ? { why: `${most} ${unit} at most.` } : { value }
}

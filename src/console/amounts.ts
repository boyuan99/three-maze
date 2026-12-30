// How much water somebody gives by hand in a session of v1, as they type it. Plain functions; the limits are those that the rig runtime tells
// (status.waterLimits), and nothing is taken that it would refuse.
import type { SessionStatus } from './sessionLink.js'
import { amount } from './words.ts'

export type Unit = 'ms' | 'ul'
type Limits = SessionStatus['waterLimits']

/** Reads '40', '40 ms', '5,5' and '5.5 µl': a unit that stands there counts, whatever was chosen beside the field */
export function readAmount(text: string, chosen: Unit, limits?: Limits): { ms: number } | { ul: number } | { reason: string } {
  const [, figure = '', written = ''] = /^([\d.,]+)\s*(ms|[\u00b5\u03bcu]l)?$/i.exec(text.trim()) ?? [], value = Number(figure.replace(',', '.')), unit: Unit = written ? /ms/i.test(written) ? 'ms' : 'ul' : chosen
  if (!figure || !Number.isFinite(value) || value <= 0) return { reason: 'A number above 0 is needed' }
  if (unit === 'ms') {
    // The valve is no better than that
    const ms = Math.round(10 * value) / 10
    if (!ms) return { reason: 'No valve opens for so short a time' }
    if (limits && ms > limits.longestMs) return { reason: `This rig gives ${amount({ ms: limits.longestMs })} at most at a time` }
    return limits && ms > limits.leftMs ? { reason: `Only ${amount({ ms: limits.leftMs })} are left in this session` } : { ms }
  }
  if (!limits?.ul) return { reason: 'Nobody has measured how much this valve gives: say how many ms' }
  const [least, most] = limits.ul, ul = Math.round(1000 * value) / 1000
  return ul < least || ul > most ? { reason: `The valve was measured from ${amount({ ul: least })} to ${amount({ ul: most })}` } : { ul }
}

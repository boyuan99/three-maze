// How much water somebody gives by hand (src/console/amounts.ts), as it is typed, and that nothing is taken which the rig would refuse.
import { describe, expect, it } from 'vitest'
import { readAmount } from '../../../src/console/amounts.ts'
import { amount, volume } from '../../../src/console/words.ts'

const LIMITS = { longestMs: 300, gapMs: 250, mostMs: 60_000, leftMs: 12_000 }, MEASURED = { ...LIMITS, ul: [1.2, 26.1] as [number, number] }

describe('an amount', () => {
  it.each([
    ['40', 'ms', { ms: 40 }], [' 40 ms ', 'ms', { ms: 40 }], ['12,5', 'ms', { ms: 12.5 }], ['12.34', 'ms', { ms: 12.3 }], ['300', 'ms', { ms: 300 }], ['5,5', 'ul', { ul: 5.5 }],
    ['5.5 \u00b5l', 'ms', { ul: 5.5 }], ['5.5ul', 'ms', { ul: 5.5 }], ['5.5 \u03bcL', 'ms', { ul: 5.5 }], ['40ms', 'ul', { ms: 40 }], // the unit that is written counts
  ] as const)('is read from %s', (text, unit, wanted) => { expect(readAmount(text, unit, MEASURED)).toEqual(wanted) })

  it.each([
    ['', 'ms', 'A number above 0 is needed'], ['much', 'ms', 'A number above 0 is needed'], ['0', 'ms', 'A number above 0 is needed'], ['-5', 'ms', 'A number above 0 is needed'], ['1.2.3', 'ms', 'A number above 0 is needed'],
    ['0.01', 'ms', 'No valve opens for so short a time'], ['301', 'ms', 'This rig gives 300 ms at most at a time'], ['900 ms', 'ul', 'This rig gives 300 ms at most at a time'],
    ['1', 'ul', 'The valve was measured from 1.2\u202f\u00b5l to 26.1\u202f\u00b5l'], ['27', 'ul', 'The valve was measured from 1.2\u202f\u00b5l to 26.1\u202f\u00b5l'],
  ] as const)('is not taken from "%s", and it is said why', (text, unit, reason) => { expect(readAmount(text, unit, MEASURED)).toEqual({ reason }) })

  it('is not more than the session has left, and no volume where nobody has measured the valve', () => {
    expect(readAmount('80', 'ms', { ...LIMITS, leftMs: 60 })).toEqual({ reason: 'Only 60 ms are left in this session' })
    expect(readAmount('5', 'ul', LIMITS)).toEqual({ reason: 'Nobody has measured how much this valve gives: say how many ms' })
    expect(readAmount('5000', 'ms')).toEqual({ ms: 5000 }) // a runtime that tells no limits judges itself
  })

  it('is told in three figures, as a volume if somebody knows it', () => {
    expect([volume(5.575), volume(0.9), volume(50.68), volume(506.7), volume(1239.4)].map(text => text.replace('\u202f', ' '))).toEqual(['5.58 \u00b5l', '0.9 \u00b5l', '50.7 \u00b5l', '507 \u00b5l', '1.24 ml'])
    expect([amount({ ms: 70 }), amount({ ms: 69.96 }), amount({ ms: 70, ul: 5.6 }).replace('\u202f', ' ')]).toEqual(['70 ms', '70 ms', '5.6 \u00b5l'])
  })
})

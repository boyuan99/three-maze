import { describe, expect, it } from 'vitest'
import { formatNumber, numberText, parseNumber, tidy } from '../../../src/ui/numbers.ts'

const LENGTHS = { mm: (value: number) => value / 10, cm: (value: number) => value, m: (value: number) => value * 100 }
const value = (text: string, field = {}) => {
  const parsed = parseNumber(text, field)
  return parsed.ok ? parsed.value : parsed.reason
}

describe('number fields', () => {
  it.each([
    ['12', 12], [' -3.50 ', -3.5], ['.5', 0.5], ['2,5', 2.5], ['1e2', 100], ['100/2+5', 55], ['2*(3+4)', 14], ['-(2-5)', 3],
    ['0.1+0.2', 0.3], ['10-3-2', 5], ['12/4/3', 1], ['\u22124', -4], ['3 \u00d7 4', 12], ['-0', 0],
  ])('reads %j as %d', (text, expected) => expect(value(text)).toBe(expected))

  it('reads the units it is given, and no others', () => {
    expect(value('1.2m', { units: LENGTHS })).toBe(120)
    expect(value('10 cm + 5 mm', { units: LENGTHS })).toBe(10.5)
    expect(value('50 ms', { units: { ms: (v: number) => v / 1000, s: (v: number) => v } })).toBe(0.05)
    expect(value('7 cm')).toMatch(/not a length/)
    expect([value('3 km', { units: LENGTHS }), value('3 toString', { units: LENGTHS })]).toEqual(['Cannot read "km"', 'Cannot read "toString"'])
  })

  it('changes the value that is there', () => {
    expect(value('+=5', { current: 10 })).toBe(15)
    expect(value('*=2', { current: 1.5 })).toBe(3)
    expect(value('/=4', { current: 10 })).toBe(2.5)
    expect(value('-=1+1', { current: 10 })).toBe(8)
    expect(value('+=5', { current: null })).toMatch(/different values/)
  })

  it.each(['', 'abc', '1+', '(1', '1..2', '1/0', '3 apples', '*2'])('says why %j is not a number', (text) => {
    expect(parseNumber(text, { current: 1, units: LENGTHS })).toMatchObject({ ok: false, reason: expect.stringMatching(/\w/) })
  })

  it('shows numbers shortly', () => {
    expect([12, 12.5, 1 / 3, 0.00001, -0, 100, 1e21].map(v => formatNumber(v))).toEqual(['12', '12.5', '0.3333', '0', '0', '100', '1e+21'])
    expect([tidy(0.1 + 0.2), tidy(30.000000000000004), Object.is(tidy(-1e-9), 0)]).toEqual([0.3, 30, true])
    expect([numberText(-2.5), formatNumber(-2.5)]).toEqual(['\u22122.5', '-2.5'])
  })
})

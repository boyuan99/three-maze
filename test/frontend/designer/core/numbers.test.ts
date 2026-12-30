import { describe, expect, it } from 'vitest'
import { decimalsFor, lengthsIn, sizeIn } from '../../../../src/designer/core/numbers.ts'
import { parseNumber } from '../../../../src/ui/numbers.ts'

describe('lengths', () => {
  const value = (text: string, unit: 'mm' | 'cm' | 'm') => {
    const parsed = parseNumber(text, { units: lengthsIn(unit) })
    return parsed.ok ? parsed.value : parsed.reason
  }

  it('are read in other units than the file\'s', () => {
    expect([value('1.2m', 'cm'), value('5 mm', 'cm'), value('10 cm + 5 mm', 'm'), value('7 cm', 'cm'), value('7', 'mm')]).toEqual([120, 0.5, 0.105, 7, 7])
    // The decimal point moves, as when a file is read (src/compiler/units.ts): 1.005 * 100 is 100.49999999999999
    expect(value('1.005 m', 'cm')).toBe(100.5)
    expect(lengthsIn(undefined)).toBeUndefined()
  })

  it('are said to a tenth of a millimetre in every unit', () => {
    expect([10, 1, 0.1, 100].map(decimalsFor)).toEqual([2, 2, 1, 4])
    expect([sizeIn('m', 0.105, 0.2), sizeIn('cm', 10.5, 20), sizeIn('mm', 105, 200), sizeIn('m', 0.0001)]).toEqual(['0.105\u00d70.2', '10.5\u00d720', '105\u00d7200', '0.0001'])
  })
})

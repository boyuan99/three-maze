// Lengths between the experiment file's unit and cm (src/compiler/units.ts; ADR-0005 F3): the decimal
// point moves, nothing is multiplied. The expected values are written as decimal text here, and in the
// random test built from the digits and the exponent the number was made of.
import { describe, expect, it } from 'vitest'
import { densityFromCm, densityToCm, fromCm, toCm } from '../../../src/compiler/units.ts'
import { LENGTH_UNITS } from '../../../src/experiment/types.ts'
import type { LengthUnit } from '../../../src/experiment/types.ts'
import { lcg } from '../motion/coreScript.ts'

/** Places the decimal point moves from a unit to cm. */
const PLACES: Record<LengthUnit, number> = { cm: 0, mm: -1, m: 2 }

describe('toCm', () => {
  it('moves the decimal point of what the file writes, which a multiplication does not', () => {
    expect(1.005 * 100).toBe(100.49999999999999) // what F3 avoids
    expect(toCm(1.005, 'm')).toBe(100.5)
    expect(toCm(-1.005, 'm')).toBe(-100.5)
    expect(toCm(1005, 'mm')).toBe(100.5)
    expect(toCm(0.07, 'm')).toBe(7) // 0.07 * 100 is 7.000000000000001
    expect(toCm(3, 'mm')).toBe(0.3) // 3 * 0.1 is 0.30000000000000004
    expect(toCm(-9.81, 'm')).toBe(-981)
    expect(toCm(4.35, 'm')).toBe(435) // 4.35 * 100 is 434.99999999999994
  })

  it('leaves cm as they are, to the last bit', () => {
    for (const v of [100.5, -0.1, 1e-7, 1.7976931348623157e308, 5e-324, 0.1 + 0.2]) {
      expect(toCm(v, 'cm')).toBe(v)
    }
  })

  it('reads numbers JavaScript writes with an exponent', () => {
    expect(String(1e21)).toBe('1e+21')
    expect(toCm(1e21, 'm')).toBe(1e23)
    expect(toCm(1.5e300, 'm')).toBe(1.5e302)
    expect(toCm(-2.5e-7, 'm')).toBe(-2.5e-5)
    expect(toCm(2.5e-7, 'mm')).toBe(2.5e-8)
    expect(toCm(1e-6, 'mm')).toBe(1e-7) // the text changes form between the two
    expect(toCm(123456789012345680000, 'm')).toBe(1.2345678901234568e22)
  })

  it('makes both zeros 0', () => {
    for (const unit of LENGTH_UNITS) {
      expect(Object.is(toCm(0, unit), 0)).toBe(true)
      expect(Object.is(toCm(-0, unit), 0)).toBe(true)
      expect(Object.is(fromCm(-0, unit), 0)).toBe(true)
      expect(Object.is(densityToCm(-0, unit), 0)).toBe(true)
    }
  })

  it('gives Infinity and 0 beyond the range of doubles, for the caller to reject', () => {
    expect(toCm(1e307, 'm')).toBe(Infinity)
    expect(toCm(-1e307, 'm')).toBe(-Infinity)
    expect(toCm(5e-324, 'mm')).toBe(0)
    expect(toCm(Infinity, 'm')).toBe(Infinity)
    expect(toCm(NaN, 'mm')).toBeNaN()
  })

  it('refuses a unit it does not know', () => {
    expect(() => toCm(1, 'inch' as LengthUnit)).toThrow(/unknown length unit 'inch' \(supported: cm, mm, m\)/)
    expect(() => fromCm(1, 'toString' as LengthUnit)).toThrow(/unknown length unit/)
  })

  it('gives the double nearest to the exact decimal, for any number of up to 15 digits', () => {
    const random = lcg(20261224)
    for (let i = 0; i < 20_000; i++) {
      const digits = String(Math.floor(random() * 10 ** (1 + Math.floor(random() * 15))) + 1).slice(0, 15)
      const exponent = Math.floor(random() * 40) - 25
      const sign = random() < 0.5 ? '-' : ''
      const value = Number(`${sign}${digits}e${exponent}`)
      for (const unit of LENGTH_UNITS) {
        const exact = Number(`${sign}${digits}e${exponent + PLACES[unit]}`)
        if (toCm(value, unit) !== exact) {
          throw new Error(`${value} ${unit}: ${toCm(value, unit)}, the exact decimal is ${exact}`)
        }
      }
    }
  })
})

describe('fromCm', () => {
  it('writes the number a person would', () => {
    expect(fromCm(100.5, 'm')).toBe(1.005)
    expect(fromCm(100.5, 'mm')).toBe(1005)
    expect(fromCm(7, 'm')).toBe(0.07) // 7 / 100 too, but 0.3 / 0.1 is 2.9999999999999996
    expect(fromCm(0.3, 'mm')).toBe(3)
    expect(fromCm(1e-7, 'm')).toBe(1e-9)
  })

  it('takes back what toCm made of a number of up to 15 digits', () => {
    const random = lcg(7)
    for (let i = 0; i < 20_000; i++) {
      const digits = 1 + Math.floor(random() * 15)
      const value = Number(((random() - 0.5) * 10 ** (random() * 12 - 4)).toPrecision(digits))
      for (const unit of LENGTH_UNITS) {
        const back = fromCm(toCm(value, unit), unit)
        if (back !== value) throw new Error(`${value} ${unit} comes back as ${back}`)
      }
    }
  })
})

describe('densities (per length)', () => {
  it('convert the other way round', () => {
    expect(densityToCm(0.5, 'm')).toBe(0.005)
    expect(densityToCm(0.07, 'mm')).toBe(0.7)
    expect(densityToCm(0.03, 'cm')).toBe(0.03)
    expect(densityFromCm(0.005, 'm')).toBe(0.5)
    expect(densityFromCm(0.7, 'mm')).toBe(0.07)
  })

  it('keep the fog the same: density times distance has no unit', () => {
    for (const unit of LENGTH_UNITS) {
      const density = 0.35, distance = 12.5
      expect(densityToCm(density, unit) * toCm(distance, unit)).toBeCloseTo(density * distance, 12)
    }
  })
})

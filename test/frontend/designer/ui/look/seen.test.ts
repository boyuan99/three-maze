// How far an animal resolves a pattern (src/designer/ui/look/seen.ts): the closed forms against the
// same thing counted ray by ray, and the cases a person checks by hand.
import { describe, expect, it } from 'vitest'
import type { PatternSpec } from '../../../../../src/designer/generators/index.ts'
import { axisFor, distance, finenessOf, frequencyAt, placeById, resolvedUpTo, SPECIES, speciesById } from '../../../../../src/designer/ui/look/seen.ts'

const [side, front, floor] = [placeById('side'), placeById('front'), placeById('floor')]
const RAD = Math.PI / 180

/** Cycles per degree on a side wall, counted: how much of the wall a small turn of the eye passes. */
function counted(period: number, orientation: number, ahead: number): number {
  const near = 5, turn = 1e-5
  const wave = [Math.sin(orientation * RAD) / period, -Math.cos(orientation * RAD) / period] as const
  const at = (azimuth: number, elevation: number) => {
    const z = near * Math.tan(azimuth), away = near / Math.cos(azimuth)
    return wave[0] * z + wave[1] * away * Math.tan(elevation)
  }
  const azimuth = Math.atan(ahead / near)
  return Math.hypot(at(azimuth + turn, 0) - at(azimuth - turn, 0), at(azimuth, turn) - at(azimuth, -turn)) / (2 * turn) * RAD
}

describe('spatial frequency', () => {
  it('is what a turn of the eye passes, for bars of any direction at any distance ahead', () => {
    for (const orientation of [0, 20, 45, 90, 135]) {
      const fine = finenessOf({ kind: 'grating', period: 4, orientation })!
      for (const ahead of [0, 5, 23, 80]) expect(frequencyAt(fine, side, ahead)).toBeCloseTo(counted(4, orientation, ahead), 5)
    }
  })

  it('is 0.022 cycles per degree for bars of 4 cm beside the eye, and grows with the slant', () => {
    const bars = finenessOf({ kind: 'grating', period: 4 })!
    expect(frequencyAt(bars, side, 0)).toBeCloseTo(0.0218, 4)
    expect(frequencyAt(bars, side, 5)).toBeCloseTo(2 * 0.0218, 3)
    // Level stripes are seen without a slant: they only shrink with the distance
    const level = finenessOf({ kind: 'grating', period: 4, orientation: 0 })!
    expect(frequencyAt(level, side, 12) / frequencyAt(level, side, 0)).toBeCloseTo(13 / 5, 6)
    expect(frequencyAt(bars, front, 20)).toBeCloseTo(20 / 4 * RAD, 6)
    // On the floor it is the other way round: bars across the way are squeezed, bars along it are not
    expect(frequencyAt(level, floor, 20)).toBeGreaterThan(3 * frequencyAt(bars, floor, 20))
  })
})

describe('the limit of resolution', () => {
  const specs: PatternSpec[] = [
    { kind: 'grating', period: 4 }, { kind: 'grating', period: 4, orientation: 0 }, { kind: 'stripes', period: 3, orientation: 30 },
    { kind: 'checker', period: 10 }, { kind: 'dots', period: 20, diameter: 2.5 }, { kind: 'noise', period: 20, grain: 2 },
    { kind: 'rings', period: 10, rings: 3 }, { kind: 'triangles', period: 10 },
  ]
  it('is where the frequency meets the acuity, for every pattern, place and species', () => {
    for (const spec of specs) {
      const fine = finenessOf(spec)!
      for (const place of [side, front, floor]) {
        for (const { acuity } of SPECIES) {
          const limit = resolvedUpTo(fine, place, acuity)!
          expect(limit).toBeGreaterThan(0)
          expect(frequencyAt(fine, place, limit)).toBeCloseTo(acuity, 6)
        }
      }
    }
  })

  it('gives the numbers of the literature: a mouse sees bars of 4 cm to 1.1 m head-on, 23 cm along a wall', () => {
    const bars = finenessOf({ kind: 'grating', period: 4 })!
    const mouse = speciesById('mouse').acuity
    expect(mouse).toBe(0.5)
    expect(resolvedUpTo(bars, front, mouse)).toBeCloseTo(114.6, 1)
    expect(resolvedUpTo(bars, side, mouse)).toBeCloseTo(23.4, 1)
    // A rat, twice as sharp, sees head-on twice as far
    expect(resolvedUpTo(bars, front, speciesById('rat').acuity)).toBeCloseTo(2 * 114.6, 0)
  })

  it('is nowhere for a pattern too fine even beside the eye, and there is none for a plain colour', () => {
    expect(resolvedUpTo(finenessOf({ kind: 'grating', period: 0.2 })!, side, 0.25)).toBe(null)
    expect(finenessOf({ kind: 'plain', color: '#808080' })).toBe(null)
  })
})

describe('words', () => {
  it('writes distances as people say them and leaves room beyond the limit', () => {
    expect([3.14159, 23.4, 114.6, 1234].map(distance)).toEqual(['3.1\u00a0cm', '23\u00a0cm', '1.1\u00a0m', '12\u00a0m'])
    expect([null, 5, 23.4, 60, 700].map(axisFor)).toEqual([10, 10, 40, 100, 2000])
  })
})

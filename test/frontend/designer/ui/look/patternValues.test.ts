// The values of a pattern's form (src/designer/ui/look/patternValues.ts): contrast keeps the mean
// light, kinds keep what they share, and the size on the wall is what counts.
import { describe, expect, it } from 'vitest'
import { luminance } from '../../../../../src/designer/generators/color.ts'
import { checkPattern, contrastOf, patternColors, patternKind, patternPeriod, PATTERNS } from '../../../../../src/designer/generators/index.ts'
import type { PatternSpec } from '../../../../../src/designer/generators/index.ts'
import {
  atSize, isColoured, percent, swapped, tinted, toRodent, valueOf, withColours, withContrast, withKind, withMeanLight, withValue,
} from '../../../../../src/designer/ui/look/patternValues.ts'

import { lightOfPattern } from '../../../../../src/designer/ui/look/tiles.ts'

const bars: PatternSpec = { kind: 'grating', period: 4 }
const meanOf = (spec: PatternSpec) => { const [a, b] = patternColors(spec).map(luminance); return (a! + b!) / 2 }

describe('contrast', () => {
  it('changes both colours about the same mean light', () => {
    for (const colors of [['#000000', '#ffffff'], ['#ffffff', '#000000'], ['#a2a2a2', '#cfcfcf'], ['#2a62e6', '#e8d9c0']] as Array<[string, string]>) {
      const spec: PatternSpec = { ...bars, colors }
      for (const wanted of [0.1, 0.3, 0.5]) {
        const { spec: next, most } = withContrast(spec, wanted)
        expect(contrastOf(next)).toBeCloseTo(Math.min(wanted, most), 1.6)
        expect(meanOf(next)).toBeCloseTo(meanOf(spec), 2)
        // The brighter one stays the brighter one
        const order = (s: PatternSpec) => { const [a, b] = patternColors(s).map(luminance); return Math.sign(b! - a!) }
        expect(order(next)).toBe(order(spec))
      }
    }
  })

  it('stops where a colour would be brighter than white', () => {
    const { spec, most } = withContrast({ ...bars, colors: ['#e0e0e0', '#f8f8f8'] }, 1)
    expect(most).toBeLessThan(0.3)
    expect(patternColors(spec)[1]).toBe('#ffffff')
    expect(withContrast(bars, 1).most).toBe(1)
  })

  it('comes back from two equal colours', () => {
    const none = withContrast(bars, 0).spec
    expect(patternColors(none)).toEqual(['#bcbcbc', '#bcbcbc'])
    expect(contrastOf(withContrast(none, 0.8).spec)).toBeCloseTo(0.8, 1.5)
  })
})

describe('to a mouse', () => {
  const of = (ground: string, figure: string): PatternSpec => ({ ...bars, colors: [ground, figure] })
  it('red is next to nothing: what a person tells apart at once can be one colour', () => {
    // Clay on hedge green, and a red gate before a hedge
    expect(Math.round(100 * contrastOf(of('#4a5a3b', '#a5583a')))).toBe(25)
    expect(toRodent(of('#4a5a3b', '#a5583a'))!.contrast).toMatch(/^(?:0|[01]\.\d)(?:\u2013[01]\.\d)?$/)
    expect(Math.round(100 * contrastOf(of('#1f3d1f', '#c0392b')))).toBeGreaterThan(50)
    expect(Math.max(...toRodent(of('#1f3d1f', '#c0392b'))!.contrast.split('\u2013').map(Number))).toBeLessThan(20)
  })

  it('greys are what they are to a person, and nothing is said', () => {
    expect([toRodent(bars), toRodent(of('#404040', '#c8c8c8')), toRodent({ kind: 'plain', color: '#777777' })]).toEqual([null, null, null])
    // Under the colour of its material a grey pattern is coloured, too
    expect(toRodent(bars, false, '#ff0000')).toEqual({ contrast: '100', light: '0.5\u20131' })
    expect(toRodent({ kind: 'plain', color: '#ff0000' })!.light).toBe('1\u20132')
  })
})

describe('mean light', () => {
  it('scales both colours and keeps the contrast', () => {
    const specs: PatternSpec[] = [bars, { kind: 'stripes', period: 4, duty: 0.4, colors: ['#ffffff', '#000000'] }, { kind: 'dots', period: 20, diameter: 2.5, colors: ['#a0a0a0', '#404040'] }, { kind: 'plain', color: '#cc6633' }]
    for (const spec of specs) {
      const before = lightOfPattern(spec), { spec: next } = withMeanLight(spec, before * 0.6)
      expect(lightOfPattern(next)).toBeCloseTo(before * 0.6, 2)
      expect(contrastOf(next)).toBeCloseTo(contrastOf(spec), 1.6)
    }
  })

  it('stops when the brighter colour is white, and counts a tint', () => {
    const { spec, most } = withMeanLight({ ...bars, colors: ['#000000', '#808080'] }, 0.9)
    expect(most).toBeCloseTo(0.5, 2)
    expect(patternColors(spec)).toEqual(['#000000', '#ffffff'])
    expect(lightOfPattern(withMeanLight(bars, 0.1, '#808080').spec, false, '#808080')).toBeCloseTo(0.1, 2)
    // Two cues can be made equally bright
    const [a, b] = [{ kind: 'checker', period: 10 }, { kind: 'dots', period: 20, diameter: 3 }].map(s => withMeanLight(s as PatternSpec, 0.3).spec)
    expect(lightOfPattern(a!)).toBeCloseTo(lightOfPattern(b!), 2)
  })

  it('begins with a grey where there was no light at all', () => {
    expect(withMeanLight({ kind: 'plain', color: '#000000' }, 0.5)).toEqual({ spec: { kind: 'plain', color: '#bcbcbc' }, most: 1 })
    expect([bars, { kind: 'plain', color: '#cc0000' }].map(s => isColoured(s as PatternSpec))).toEqual([false, true])
  })
})

describe('kinds and colours', () => {
  it('reads every field of every kind, with its default, and writes it', () => {
    for (const { kind } of PATTERNS) {
      const { spec } = checkPattern({ kind })
      for (const field of patternKind(kind).fields) {
        expect(valueOf(spec, field)).toBe(field.default)
        if (field.type === 'length') expect(valueOf(withValue(spec, field.key, 3), field)).toBe(3)
      }
    }
    expect(valueOf(bars, patternKind('grating').fields[1]!)).toBe(90)
  })

  it('keeps colours and the period from kind to kind', () => {
    const striped = withKind({ ...bars, period: 7, colors: ['#111111', '#eeeeee'] }, 'checker')
    expect(striped).toEqual({ kind: 'checker', period: 7, colors: ['#111111', '#eeeeee'] })
    // How long a scatter takes to repeat is no period of bars
    expect(withKind({ ...bars, period: 7 }, 'dots')).toMatchObject({ kind: 'dots', period: 20 })
    expect(withKind(bars, 'plain')).toEqual({ kind: 'plain', color: '#bcbcbc' })
    expect(withKind({ kind: 'plain', color: '#336699' }, 'rings')).toMatchObject({ kind: 'rings', colors: ['#000000', '#ffffff'] })
    expect(withKind(bars, 'grating')).toBe(bars)
  })

  it('swaps the colours, whichever way the recipe names them', () => {
    expect(patternColors(swapped(bars))).toEqual(['#ffffff', '#000000'])
    const mean: PatternSpec = { ...bars, mean: '#808080', contrast: 0.5 }
    expect(patternColors(swapped(mean))).toEqual([...patternColors(mean)].reverse())
    expect(withColours(mean, ['#010101', '#020202'])).toEqual({ ...bars, colors: ['#010101', '#020202'] })
  })
})

describe('a tint', () => {
  it('multiplies both colours, in light', () => {
    expect(tinted(bars)).toBe(bars)
    expect(patternColors(tinted(bars, '#bcbcbc'))).toEqual(['#000000', '#bcbcbc'])
    expect(contrastOf(tinted({ ...bars, colors: ['#ff0000', '#0000ff'] }, '#ff0000'))).toBe(1)
  })
})

describe('the size on the wall', () => {
  it('scales the recipe to it', () => {
    expect(atSize(bars, [4, 4])).toEqual({ spec: bars, stretched: null })
    expect(atSize(bars, [5, 5]).spec).toEqual({ kind: 'grating', period: 5 })
    expect(atSize({ kind: 'dots', period: 20, diameter: 2.5 }, [30, 30]).spec).toEqual({ kind: 'dots', period: 30, diameter: 3.75 })
    const slanted: PatternSpec = { kind: 'grating', period: 4, orientation: 30 }
    const [x, y] = patternPeriod({ ...slanted, period: 6 })!
    expect(atSize(slanted, [x, y]).spec).toEqual({ ...slanted, period: 6 })
  })

  it('says how the wall stretches it', () => {
    expect(atSize(bars, [4, 8])).toEqual({ spec: bars, stretched: [4, 8] })
    expect(atSize({ kind: 'plain', color: '#111111' }, null).stretched).toBe(null)
  })
})

describe('words', () => {
  it('writes shares of light', () => {
    expect([0, 0.0042, 0.05, 0.2158, 1].map(percent)).toEqual(['0\u2009%', '0.4\u2009%', '5\u2009%', '22\u2009%', '100\u2009%'])
  })
})

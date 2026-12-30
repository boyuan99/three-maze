// The scales of drawings (src/designer/ui/look/scales.ts): round, fitting, and honest about what the
// length over a picture is.
import { describe, expect, it } from 'vitest'
import type { PatternSpec } from '../../../../../src/designer/generators/index.ts'
import type { Look } from '../../../../../src/designer/ui/look/patternEdit.ts'
import { marksOn, scaleOf } from '../../../../../src/designer/ui/look/scales.ts'

const look = (spec: PatternSpec, once = false): Look => ({ kind: 'pattern', spec, image: '', once, stretched: null })

const photograph: Look = { kind: 'image', image: '', period: null, width: 10, height: 10, light: { mean: 0.5, contrast: 1 } }

describe('the scale of a large picture', () => {
  it('shows a period where one lies across, and a round length where none does', () => {
    expect(scaleOf(look({ kind: 'grating', period: 4 }), 272)).toEqual({ perCm: 16, length: 4 })
    expect(scaleOf(look({ kind: 'grating', period: 4, orientation: 0 }), 272)).toEqual({ perCm: 16, length: 10 })
    expect(scaleOf(look({ kind: 'stripes', period: 4 }), 272).length).toBe(10)
    expect(scaleOf(look({ kind: 'dots', period: 20, diameter: 2.5 }), 272)).toEqual({ perCm: 12, length: 20 })
    expect(scaleOf(look({ kind: 'dots', period: 20, diameter: 2.5 }), 200).length).toBe(10)
    expect(scaleOf(look({ kind: 'grating', period: 0.2 }), 272).perCm).toBe(320)
    expect(scaleOf({ ...photograph, period: [30, 15] }, 272)).toEqual({ perCm: 4, length: 30 })
  })

  it('writes no length over a colour, or over a tile that fills a face whatever its size', () => {
    expect(scaleOf({ kind: 'plain', spec: { kind: 'plain', color: '#808080' } }, 272)).toEqual({ perCm: 10, length: 0 })
    expect(scaleOf(look({ kind: 'rings', period: 10 }, true), 272).length).toBe(0)
    expect(scaleOf(photograph, 272).length).toBe(0)
  })
})

describe('marks on an axis', () => {
  it('stand above each other where they would touch, and give up when there is no room', () => {
    expect(marksOn([0.1, 0.5, 0.52, 0.53, 0.9], 200, 17, 2)).toEqual([{ x: 20, row: 0 }, { x: 100, row: 0 }, { x: 104, row: 1 }, { x: 106, row: -1 }, { x: 180, row: 0 }])
    expect(marksOn([0, 1], 200, 20, 1)).toEqual([{ x: 10, row: 0 }, { x: 190, row: 0 }])
  })
})

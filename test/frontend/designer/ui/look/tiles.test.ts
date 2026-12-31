// Pictures of a surface (src/designer/ui/look/tiles.ts, corridor.ts): the right light at any scale, no
// seams, and what lies where.
import { describe, expect, it } from 'vitest'
import { PERSON, weighed } from '../../../../../src/designer/generators/color.ts'
import { checkPattern, MOST_DOTS, patternFile, patternPeriod, PATTERNS, renderPattern } from '../../../../../src/designer/generators/index.ts'
import type { PatternImage, PatternSpec } from '../../../../../src/designer/generators/index.ts'
import { columnOf, drawCorridor, focalLength, horizonAt } from '../../../../../src/designer/ui/look/corridor.ts'
import { displayOf, flatView, lightOfPixels, meanOf, quickPattern, sameTile, tileFor, tileOf, toRgba } from '../../../../../src/designer/ui/look/tiles.ts'

const bars: PatternSpec = { kind: 'grating', period: 4 }
const meanLight = (image: PatternImage) => weighed(meanOf(image), PERSON)
const mean = (light: Float32Array) => light.reduce((a, b) => a + b, 0) / light.length
const at = (light: Float32Array, width: number, x: number, y: number) => light[3 * (y * width + x)]!

describe('a surface from the front', () => {
  it('shows bars where they are, sharp at whole pixels', () => {
    const tile = tileOf(renderPattern(bars))
    // 10 pixels to a cm: a period is 40 pixels, its bright bar in the middle
    const light = flatView(tile, 120, 20, 10)
    for (let x = 0; x < 120; x++) expect(at(light, 120, x, 7)).toBeCloseTo(x % 40 >= 10 && x % 40 < 30 ? 1 : 0, 5)
  })

  it('keeps the mean light when it is far too small to show the bars', () => {
    for (const spec of [bars, { kind: 'dots', period: 20, diameter: 2.5 }, { kind: 'noise', period: 20, grain: 2 }] as PatternSpec[]) {
      const image = renderPattern(spec), period = patternPeriod(spec)![0]
      const light = flatView(tileOf(image), 8, 8, 1 / period)
      for (const v of light) expect(v).toBeCloseTo(meanLight(image), 3)
    }
  })

  it('starts at the lower left corner, and repeats upwards', () => {
    // The checker's lowest row is a whole square high; its columns start with half a square
    const light = flatView(tileOf(renderPattern({ kind: 'checker', period: 10 })), 20, 20, 1)
    expect([0, 3, 9, 13].map(x => at(light, 20, x, 19))).toEqual([0, 1, 0, 1])
    expect([19, 14, 9, 4].map(y => at(light, 20, 5, y))).toEqual([1, 0, 1, 0])
  })

  it('multiplies by the material\'s own colour, in light', () => {
    const light = flatView(tileOf(renderPattern(bars)), 40, 4, 10, [0.5, 0.25, 0])
    expect([...light.subarray(60, 63)]).toEqual([0.5, 0.25, 0])
  })

  it('writes display values as sRGB does', () => {
    expect([-1, 0, 0.2158605, 0.5, 1, 7].map(displayOf)).toEqual([0, 0, 128, 188, 255, 255])
    expect([...toRgba(Float32Array.of(1, 0.5, 0), 1, 1)]).toEqual([255, 188, 0, 255])
  })
})

describe('light of a picture', () => {
  it('is measured from its pixels as from its recipe', () => {
    const image = renderPattern({ kind: 'stripes', period: 4, duty: 0.25, colors: ['#000000', '#ffffff'] })
    expect(meanLight(image)).toBeCloseTo(0.25, 2)
    const rgba = toRgba(tileOf(image).light, image.width, image.height)
    expect(lightOfPixels(rgba).mean).toBeCloseTo(0.25, 2)
    expect(lightOfPixels(rgba).contrast).toBe(1)
    expect(lightOfPixels([128, 128, 128, 255, 128, 128, 128, 255])).toEqual({ mean: expect.closeTo(0.2158, 3), contrast: 0 })
  })
})

describe('patterns in a hurry', () => {
  it('draws every kind small, with its true size and about its light', () => {
    for (const { kind } of PATTERNS) {
      if (kind === 'plain') continue
      const { spec } = checkPattern({ kind })
      const quick = quickPattern(spec), slow = renderPattern(spec)
      expect(Math.max(quick.width, quick.height)).toBeLessThanOrEqual(128)
      if (kind !== 'dots') expect(quick.period).toEqual(slow.period)
      expect(Math.abs(meanLight(quick) - meanLight(slow))).toBeLessThan(0.03)
    }
  })

  it('stands for many dots by fewer of the same size', () => {
    const quick = quickPattern({ kind: 'dots', period: 40, diameter: 1, coverage: 0.3 })
    expect(quick.period[0]).toBeLessThan(20)
    expect(meanLight(quick)).toBeCloseTo(0.3, 1)
  })

  it('gives a picture the tile it needs, and keeps it', () => {
    const wide: PatternSpec = { kind: 'checker', period: 10 }
    expect([5, 20, 60].map(perCm => tileFor(wide, perCm).width)).toEqual([128, 256, 512])
    expect(tileFor(wide, 60, true).width).toBe(256)
    expect(tileFor({ ...wide }, 5)).toBe(tileFor(wide, 7))
    // A scatter at rest is the one of the file, not its stand-in
    const dots: PatternSpec = { kind: 'dots', period: 20, diameter: 1 }
    expect([tileFor(dots, 5).period, tileFor(dots, 5, true).period[0] < 20]).toEqual([[20, 20], true])
  })

  it('knows when only the size of a tile changes', () => {
    expect(sameTile(bars, { kind: 'grating', period: 7 })).toBe(true)
    expect(sameTile(bars, { kind: 'grating', period: 4, orientation: 0 })).toBe(false)
    expect(sameTile({ kind: 'dots', period: 20, diameter: 2 }, { kind: 'dots', period: 30, diameter: 2 })).toBe(false)
  })
})

describe('what a tile can hold', () => {
  it('lets many small dots and fine clouds repeat sooner, and says so', () => {
    const dots = checkPattern({ kind: 'dots', period: 100, diameter: 0.5, coverage: 0.35 })
    expect(dots.messages).toHaveLength(1)
    expect(dots.spec).toMatchObject({ kind: 'dots', diameter: 0.5, period: 23.6 })
    const area = (dots.spec as { period: number }).period ** 2
    expect(0.35 * area / (Math.PI / 4 * 0.25)).toBeLessThanOrEqual(MOST_DOTS)
    expect(checkPattern({ kind: 'noise', period: 100, grain: 0.5 }).spec).toMatchObject({ period: 12, grain: 0.5 })
    expect(checkPattern({ kind: 'dots', period: 20, diameter: 2.5 }).messages).toEqual([])
  })

  it('leaves a pattern that can be written and read again', () => {
    const { spec } = checkPattern({ kind: 'noise', period: 100, grain: 0.1 })
    expect(patternFile(spec).bytes.length).toBeGreaterThan(100)
    expect(checkPattern(spec).messages).toEqual([])
  })
})

describe('the corridor', () => {
  const view = { width: 400, height: 150, halfWidth: 5, wallHeight: 10, length: 100, eye: 3.7, floor: [0.1, 0.1, 0.1], sky: [0.02, 0.02, 0.02] }
  const white = tileOf(renderPattern({ kind: 'plain', color: '#ffffff' }))

  it('puts walls, floor and sky where the experiment\'s camera sees them', () => {
    const light = drawCorridor({ ...view, tile: white })
    const focal = focalLength(400), horizon = horizonAt(150)
    // 20 cm ahead the wall stands 5 cm to the side, from 3.7 below the eye to 6.3 above it
    const x = Math.round(200 - columnOf(20, 400, 5)), top = horizon - 6.3 / 20 * focal, bottom = horizon + 3.7 / 20 * focal
    expect(columnOf(20, 400, 5)).toBeCloseTo(focal / 4, 6)
    expect(at(light, 400, x, Math.round(top) + 2)).toBeCloseTo(1, 5)
    expect(at(light, 400, x, Math.round(bottom) + 3)).toBeCloseTo(0.1, 5)
    // Through the open end, 100 cm away, one sees what is behind it
    expect(at(light, 400, 200, Math.round(horizon) - 2)).toBeCloseTo(0.02, 5)
    expect(at(light, 400, 200, 149)).toBeCloseTo(0.1, 5)
  })

  it('shows the two walls alike when they are whole periods long', () => {
    const light = drawCorridor({ ...view, tile: tileOf(renderPattern(bars)) })
    for (const y of [30, 84, 120]) for (let x = 0; x < 200; x++) expect(at(light, 400, x, y)).toBeCloseTo(at(light, 400, 399 - x, y), 4)
  })

  it('turns bars into their grey where an animal cannot resolve them, and leaves the near ones', () => {
    const tile = tileOf(renderPattern(bars))
    const sharp = drawCorridor({ ...view, tile }), seen = drawCorridor({ ...view, tile, acuity: 0.5 })
    const row = Math.round(horizonAt(150)) - 1
    const range = (light: Float32Array, from: number, to: number) => {
      const values = Array.from({ length: 40 }, (_, i) => at(light, 400, Math.round(200 - columnOf(from + (to - from) * i / 39, 400, 5)), row))
      return Math.max(...values) - Math.min(...values)
    }
    expect(range(sharp, 26, 40)).toBeGreaterThan(0.5)
    expect(range(seen, 26, 40)).toBeLessThan(0.12)
    expect(range(seen, 4, 10)).toBeGreaterThan(0.9)
    expect(mean(seen)).toBeCloseTo(mean(sharp), 1)
  })
})

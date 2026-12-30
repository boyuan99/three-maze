// The skies the designer draws: the EXR files it writes and the cues in them.
import { createHash } from 'node:crypto'
import { DataUtils } from 'three'
import { describe, expect, it } from 'vitest'
import { lightOf as linear } from '../../../../src/designer/generators/color.ts'
import { CUE_SHAPES, CUE_SKIES, cueSkyExr, drawSky, encodeExr } from '../../../../src/designer/skies/index.ts'
import type { CueSky } from '../../../../src/designer/skies/index.ts'
import { halfBits, runLengths } from '../../../../src/designer/skies/exr.ts'
import { panoramaExr } from '../../../../tools/gallery/panorama.ts'
import { decode } from './decode.ts'

const plain = (more: Partial<CueSky> = {}): CueSky => ({ zenith: '#808080', horizon: '#808080', ground: '#808080', nadir: '#808080', cues: [], ...more })

describe('the EXR encoder', () => {
  it('writes what three.js reads: any picture, smooth or noisy', () => {
    const [w, h] = [97, 13]
    let seed = 1
    const next = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return seed / 0x7fffffff }
    for (const pixel of [() => 0.25, () => next(), (i: number) => (i % 291) / 291, () => (next() < 0.9 ? 0 : 7.5)]) {
      const rgb = Float32Array.from({ length: w * h * 3 }, (_, i) => pixel(i))
      const image = decode(encodeExr(w, h, rgb))
      expect([image.width, image.height]).toEqual([w, h])
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) image.at(x, y).forEach((v, c) => expect(Math.abs(v - rgb[3 * (y * w + x) + c]!)).toBeLessThanOrEqual(rgb[3 * (y * w + x) + c]! * 5e-4 + 1e-7))
      }
    }
  })

  it('rounds to the nearest half float, as three.js does within one step', () => {
    for (const v of [0, 1, 0.5, 0.2140411, 1 / 3, 65504, 1e6, 6e-5, 1e-7, 0.99999, 2047.6]) {
      expect(Math.abs(halfBits(v) - DataUtils.toHalfFloat(Math.min(v, 65504)))).toBeLessThanOrEqual(1)
      expect(Math.abs(DataUtils.fromHalfFloat(halfBits(v)) - Math.min(v, 65504))).toBeLessThanOrEqual(Math.min(v, 65504) * 4.9e-4 + 3e-8)
    }
  })

  it('codes runs that decode to the same bytes', () => {
    const back = (code: number[]) => {
      const out: number[] = []
      for (let i = 0; i < code.length;) {
        const count = code[i++]!
        if (count < 128) { out.push(...new Array<number>(count + 1).fill(code[i++]!)) } else { out.push(...code.slice(i, i + 256 - count)); i += 256 - count }
      }
      return out
    }
    for (const bytes of [[], [1], [1, 1], [1, 1, 1], new Array(500).fill(7), Array.from({ length: 700 }, (_, i) => i * 7 % 256), [1, 2, 2, 3, 3, 3, 4, 4, 4, 4, 5, 5]]) {
      expect(back(runLengths(Uint8Array.from(bytes)))).toEqual(bytes)
    }
  })
})

describe('drawn skies', () => {
  const [w, h] = [720, 360] // half a degree per pixel
  const pixel = (rgb: Float32Array, azimuth: number, elevation: number) => {
    const x = Math.floor((((90 - azimuth) / 360 * w) % w + w) % w)
    const y = Math.floor((90 - elevation) / 180 * h)
    return rgb[3 * (y * w + x)]!
  }

  it('put a cue where it was asked for, headings to the left', () => {
    for (const azimuth of [0, 45, 90, 180, -90, -135]) {
      const rgb = drawSky(plain({ cues: [{ shape: 'card', azimuth, elevation: 20, width: 30, height: 20, color: '#ffffff' }] }), w, h)
      expect(pixel(rgb, azimuth, 20)).toBeCloseTo(1, 5)
      for (const [da, de] of [[17, 0], [-17, 0], [0, 14], [0, -14]] as const) expect(pixel(rgb, azimuth + da, 20 + de), `${azimuth} ${da} ${de}`).toBeCloseTo(linear('#808080')[0], 5)
      for (const da of [13, -13]) expect(pixel(rgb, azimuth + da, 20)).toBeCloseTo(1, 5)
    }
  })

  it('draw every shape, none of them empty or full', () => {
    for (const shape of CUE_SHAPES) {
      const rgb = drawSky(plain({ cues: [{ shape, azimuth: 0, elevation: 0, width: 40, height: 40, color: '#ffffff' }] }), w, h)
      let lit = 0
      for (let i = 0; i < rgb.length; i += 3) if (rgb[i]! > 0.9) lit++
      const share = lit / (80 * 80)
      expect(share, shape).toBeGreaterThan(0.3)
      expect(share, shape).toBeLessThan(shape === 'card' ? 1.05 : 0.85)
    }
    // The steps rise to the right, so that the shape differs from its mirror image
    const steps = drawSky(plain({ cues: [{ shape: 'steps', azimuth: 0, elevation: 0, width: 40, height: 40, color: '#ffffff' }] }), w, h)
    expect(pixel(steps, -17, 15)).toBeCloseTo(1, 5)
    expect(pixel(steps, 17, 15)).toBeLessThan(0.3)
  })

  it('put no star on the ground, unless there are to be stars everywhere', () => {
    // So many that some stand right on the horizon
    const stars = { seed: 5, count: 3000, size: 2, color: '#ffffff' }
    /** Pixels that a star has changed, above and below the horizon. */
    const changed = (everywhere: boolean) => {
      const rgb = drawSky(plain({ stars: { ...stars, everywhere } }), w, h), ground = linear('#808080')[0]
      const halves = [rgb.subarray(0, rgb.length / 2), rgb.subarray(rgb.length / 2)]
      return halves.map(half => half.filter(v => Math.abs(v - ground) > 1e-6).length)
    }
    expect(changed(false)).toEqual([expect.any(Number), 0])
    expect(Math.min(changed(false)[0]!, ...changed(true))).toBeGreaterThan(1000)
  })

  it('join at the seam and are the same every time', () => {
    for (const { sky, id } of CUE_SKIES) {
      const rgb = drawSky(sky, w, h)
      expect(rgb.every(v => v >= 0 && v <= 1), id).toBe(true)
      // The skyline is one closed ridge: no jump where the picture begins and ends
      if (sky.skyline) {
        const top = (x: number) => { let y = 0; while (y < h / 2 && Math.abs(rgb[3 * (y * w + x)]! - linear(sky.skyline!.color)[0]) > 0.004) y++; return y }
        expect(Math.abs(top(0) - top(w - 1))).toBeLessThanOrEqual(2)
      }
    }
    // Shipped experiments carry files made by this code, and a session record names a sky by its hash
    const hash = createHash('sha256').update(cueSkyExr(CUE_SKIES[4]!.sky, 256, 128)).digest('hex')
    expect(hash).toBe('6b8cfcfa4e89724903a892794d973e73d641901a1891ac3f9a043145e7115759')
  })

  it('give each preset what its note says', () => {
    const preset = (id: string) => drawSky(CUE_SKIES.find(p => p.id === id)!.sky, w, h)
    expect(new Set(CUE_SKIES.map(p => p.id)).size).toBe(CUE_SKIES.length)
    // The dialog has room for one line
    for (const { id, note } of CUE_SKIES) expect(note.length, id).toBeLessThan(80)

    // A horizon and nothing else: every row has one colour, light over dark
    const horizon = preset('horizon')
    for (let i = 0; i < horizon.length; i++) if (horizon[i] !== horizon[i % 3 + 3 * w * Math.floor(i / (3 * w))]) expect.fail(`pixel ${i}`)
    expect(pixel(horizon, 0, 1) - pixel(horizon, 0, -1)).toBeGreaterThan(0.5)

    // 36 bars and 36 gaps, each 5 degrees wide, so that no direction is another than the next
    const stripes = preset('striped-horizon')
    const dark = Array.from({ length: w }, (_, x) => pixel(stripes, 90 - (x + 0.5) / w * 360, 10) < 0.3)
    const edges = dark.flatMap((d, x) => d === dark.at(x - 1) ? [] : [x])
    expect(edges.length).toBe(72)
    edges.forEach((x, i) => {
      const width = ((edges[(i + 1) % 72]! - x + w) % w) * 360 / w
      expect(Math.abs(width - 5), `at ${x}`).toBeLessThanOrEqual(0.5)
    })

    // Turned by any number of steps of 45 or 90 degrees these look different: they tell every direction
    for (const [id, step] of [['card-and-cross', 90], ['eight-landmarks', 45], ['two-cards', 90]] as const) {
      const rgb = preset(id)
      const ring = [4, 10, 16, 22, 28].map(e => Array.from({ length: 360 }, (_, a) => pixel(rgb, a, e)))
      for (let turn = step; turn < 360; turn += step) {
        const other = ring.flatMap(row => row.filter((v, a) => Math.abs(v - row[(a + turn) % 360]!) > 0.1)).length
        expect(other, `${id} turned by ${turn}`).toBeGreaterThan(50)
      }
    }
  })

  it('stay small files at full size, and quick to draw', () => {
    for (const { sky, id } of CUE_SKIES) {
      const t0 = performance.now()
      const file = cueSkyExr(sky)
      expect(performance.now() - t0, id).toBeLessThan(2500)
      expect(file.length / 1024, id).toBeLessThan(1500)
      expect(decode(file).width).toBe(2048)
    }
  })
})

describe('the landscapes of the ready-made designs', () => {
  const COLUMNS = 720 // half a degree per pixel
  const plainLand = { sky: [[90, '#ffffff'], [0, '#ffffff']], ground: [[0, '#808080'], [-90, '#808080']] } as const
  const black = '#000000'

  it('have mountains that close to a ring: no step anywhere, also not straight ahead, where it begins', () => {
    for (const range of [{ seed: 8, high: 6.5, low: 1, peaks: 9 }, { seed: 11, high: 17, low: 4, peaks: 4 }, { seed: 44, high: 19, low: 3, peaks: 3 }]) {
      const image = decode(panoramaExr({ ...plainLand, ranges: [{ ...range, color: black }] }, COLUMNS))
      /** The height of the mountains in a column, degrees: what is dark of it, above the horizon. */
      const heights = Array.from({ length: COLUMNS }, (_, x) =>
        Array.from({ length: COLUMNS / 4 }, (_, y) => 1 - image.at(x, y)[1]!).reduce((sum, dark) => sum + dark / 2, 0))
      expect(Math.max(...heights)).toBeCloseTo(range.high, 0)
      expect(Math.min(...heights)).toBeCloseTo(range.low, 0)
      const steps = heights.map((up, x) => Math.abs(up - heights.at(x - 1)!)), ahead = steps[COLUMNS / 4]!
      expect(Math.max(...steps), `seed ${range.seed}`).toBeLessThan(0.75)
      expect(ahead, `seed ${range.seed}, ahead`).toBeLessThan(0.75)
    }
  })

  it('have the sun behind the mountains, and the stars behind both', () => {
    const night = { ...plainLand, sky: [[90, black], [0, black]] as const, stars: { seed: 5, count: 2000, size: 2, color: '#ffffff' } }
    const at = (image: ReturnType<typeof decode>, azimuth: number, elevation: number) =>
      image.at(Math.floor(((90 - azimuth + 360) % 360) * (COLUMNS / 360)), Math.floor((90 - elevation) * (COLUMNS / 360)))
    const disc = { azimuth: 60, elevation: 9, radius: 5, color: '#ff0000' }
    const [without, image] = [undefined, [{ seed: 44, high: 10, low: 8, peaks: 3, color: '#0000ff' }]].map(ranges =>
      decode(panoramaExr({ ...night, disc, ...(ranges ? { ranges } : {}) }, COLUMNS))) as [ReturnType<typeof decode>, ReturnType<typeof decode>]
    expect([at(without, 60, 12), at(without, 60, 6)]).toEqual([[1, 0, 0], [1, 0, 0]])
    expect([at(image, 60, 12), at(image, 60, 6)]).toEqual([[1, 0, 0], [0, 0, 1]])
    // Stars are in the sky and nowhere else
    const lit = (from: number, to: number) => Array.from({ length: COLUMNS }, (_, x) => x)
      .filter(x => Array.from({ length: to - from }, (_, k) => image.at(x, from + k)[1]!).some(g => g > 0.5 && g < 1.5)).length
    expect(lit(0, COLUMNS / 4 - 20)).toBeGreaterThan(COLUMNS / 2)
    expect(lit(COLUMNS / 4 - 15, COLUMNS / 4)).toBe(0)
    expect(at(image, 60, -1)[0]).toBeCloseTo(linear('#808080')[0], 3)
  })
})

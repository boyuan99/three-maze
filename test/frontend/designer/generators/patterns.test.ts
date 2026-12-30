// Pattern textures and their PNG files (src/designer/generators/patterns.ts, tiles.ts, png.ts, color.ts): what
// is written decodes with a reader that shares nothing with the encoder (./pngReader.ts), tiles repeat
// without a seam, and contrast, mean and waveform are what was asked for, in linear light.
import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  averageColor, checkPattern, contrastOf, cyclesPerDegree, encodePng, generatedAssets, generatorById,
  GENERATORS, patternColors, patternFile, patternName, patternOfFile, patternPeriod, PATTERNS,
  patternTitle, renderPattern,
} from '../../../../src/designer/generators/index.ts'
import type { PatternImage, PatternSpec } from '../../../../src/designer/generators/index.ts'
import { DOTS, LEVEL_STRIPES } from '../../../../src/designer/generators/looks.ts'
import type { DotsPattern } from '../../../../src/designer/generators/patterns.ts'
import { createRandom } from '../../../../src/designer/generators/random.ts'
import { decodePng } from './pngReader.ts'

const SPECS: PatternSpec[] = [
  { kind: 'plain', color: '#336699' },
  { kind: 'grating', period: 4 },
  { kind: 'grating', period: 4, orientation: 0 },
  { kind: 'grating', period: 4, orientation: 45 },
  { kind: 'grating', period: 2.7, orientation: 160, colors: ['#101010', '#e0c0a0'] },
  { kind: 'grating', period: 4, waveform: 'sine' },
  { kind: 'grating', period: 6, waveform: 'sine', orientation: 30, mean: '#707070', contrast: 0.4 },
  { kind: 'stripes', period: 4, duty: 0.4 },
  { kind: 'stripes', period: 3, duty: 0.37, orientation: 90 },
  { kind: 'checker', period: 10 },
  { kind: 'dots', period: 20, diameter: 2.5, coverage: 0.4 },
  { kind: 'dots', period: 12, diameter: 1.1, coverage: 0.5, seed: 77, colors: ['#ffffff', '#000000'] },
  { kind: 'noise', period: 20, grain: 2 },
  { kind: 'rings', period: 10 },
  { kind: 'rings', period: 8, rings: 5 },
  { kind: 'triangles', period: 10 },
]

/** The first 16 digits of the files' SHA-256: bars, dots and noise. */
const HASHES = ['3a76de9dcb318f40', 'db9b619faa19dec3', 'b5f80d68e934caa3']

const label = (spec: PatternSpec) => patternName(spec).slice('assets/'.length)
const named = SPECS.map(spec => [label(spec), spec] as const)
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.compare(Buffer.from(a), Buffer.from(b)) === 0
const sum = (values: ArrayLike<number>) => Array.from(values).reduce((a, b) => a + b, 0)

/** IEC 61966-2-1, written out again so that the tests do not lean on the code they test. */
const toLight = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
const luminanceOf = ([r, g, b]: readonly number[]) =>
  0.2126 * toLight(r!) + 0.7152 * toLight(g!) + 0.0722 * toLight(b!)

/** Share of the way from the ground's light to the figure's, per pixel, from the picture alone. */
function shares(image: PatternImage): Float64Array {
  const light = image.palette.map(([r]) => toLight(r))
  const low = light[0]!, high = light.at(-1)!
  return Float64Array.from(image.pixels, p => (light[p]! - low) / (high - low))
}

/** Lengths of the runs of figure (true) and ground on a closed ring of pixels. */
function runs(ring: number[]): Array<[boolean, number]> {
  const on = ring.map(v => v >= 0.5)
  const first = on.findIndex((v, i) => v !== on[(i + on.length - 1) % on.length])
  if (first < 0) return [[on[0]!, on.length]]
  const list: Array<[boolean, number]> = []
  for (let i = 0; i < on.length; i++) {
    const v = on[(first + i) % on.length]!
    if (list.at(-1)?.[0] === v) list.at(-1)![1]++
    else list.push([v, 1])
  }
  return list
}

const rowOf = (values: Float64Array, width: number, y: number) =>
  Array.from(values.subarray(y * width, (y + 1) * width))
const columnOf = (values: Float64Array, width: number, x: number) =>
  Array.from({ length: values.length / width }, (_, y) => values[y * width + x]!)

afterEach(() => vi.restoreAllMocks())

describe('PNG files', () => {
  it.each(named)('%s decodes to the picture that was drawn, pixel by pixel', (_, spec) => {
    const image = renderPattern(spec), { path, bytes } = patternFile(spec)
    const png = decodePng(bytes)
    expect([png.width, png.height]).toEqual([image.width, image.height])
    expect(png.palette).toEqual(image.palette)
    expect(sameBytes(png.indices, image.pixels)).toBe(true)
    expect(png.chunks).toEqual(['IHDR', 'sRGB', 'PLTE', 'tEXt', 'IDAT', 'IEND'])
    for (const side of [image.width, image.height]) expect(Math.log2(side) % 1, 'a power of two').toBe(0)
    expect(path).toBe(patternName(spec))
    // The file says which pattern it is, so that the designer can open it again
    expect(patternOfFile(bytes)).toEqual(checkPattern(spec).spec)
  })

  it('are small: bars take under 400 bytes, the looks of the generators under 16 KB', () => {
    expect(patternFile({ kind: 'grating', period: 4 }).bytes.length).toBeLessThan(400)
    for (const { path, bytes } of GENERATORS.flatMap(g => generatedAssets(g.build()))) {
      expect(bytes.length, path).toBeLessThan(16_384)
    }
    const tMaze = generatedAssets(generatorById('tMaze').build())
    expect(sum(tMaze.map(f => f.bytes.length))).toBeLessThan(20_000)
  })

  it('have the same bytes on every machine and in every version: their hash enters session records', () => {
    const specs: PatternSpec[] =
      [{ kind: 'grating', period: 4 }, DOTS, { kind: 'noise', period: 20, grain: 2 }]
    expect(specs.map(spec => sha256(patternFile(spec).bytes).slice(0, 16))).toEqual(HASHES)
  })

  it('do not hang on the last bits of a sine or a root, which engines may round differently', () => {
    const files = () => SPECS.map(spec => sha256(patternFile(spec).bytes))
    const before = files()
    const { sin, cos, hypot } = Math
    for (const off of [1 - 4e-16, 1 + 4e-16]) {
      vi.spyOn(Math, 'sin').mockImplementation(x => off * sin(x))
      vi.spyOn(Math, 'cos').mockImplementation(x => off * cos(x))
      vi.spyOn(Math, 'hypot').mockImplementation((...sides) => off * hypot(...sides))
      expect(files()).toEqual(before)
    }
  })

  it('hold any picture: random ones that do not compress, long runs, and every palette size', () => {
    const random = createRandom(5)
    const paletteOf = (colors: number) =>
      Array.from({ length: colors }, (_, i): [number, number, number] => [i, (7 * i) % 256, 255 - i])
    for (const [width, height, colors] of [
      [1, 1, 1], [3, 5, 2], [17, 9, 3], [64, 64, 16], [33, 70, 17], [255, 40, 256], [300, 300, 1],
      [128, 300, 256],
    ] as const) {
      const pixels = Uint8Array.from({ length: width * height }, () => random.below(colors))
      const png = decodePng(encodePng({ width, height, palette: paletteOf(colors), pixels }))
      expect([png.width, png.height, png.palette.length]).toEqual([width, height, colors])
      expect(sameBytes(png.indices, pixels)).toBe(true)
    }
    // A repeat 30,000 bytes back, and one beyond the 32 K window
    const size = { width: 256, height: 400, palette: paletteOf(256) }
    const pixels = Uint8Array.from({ length: 256 * 400 }, () => 200 * random.below(2) + random.below(3))
    pixels.set(pixels.subarray(0, 5000), 30_000)
    pixels.set(pixels.subarray(0, 5000), 80_000)
    expect(sameBytes(decodePng(encodePng({ ...size, pixels })).indices, pixels)).toBe(true)
    expect(() => encodePng({ ...size, pixels: pixels.subarray(1) })).toThrow(/need 102400 entries/)
    expect(() => encodePng({ ...size, palette: [], pixels })).toThrow(/1 to 256 colours/)
  })

  it('are read back only if the designer wrote them', () => {
    const image = renderPattern({ kind: 'checker', period: 4 })
    const files = [
      encodePng(image), encodePng(image, { 'three-maze pattern': '{broken' }),
      encodePng(image, { 'three-maze pattern': '{"kind":"spiral"}' }), new Uint8Array([1, 2, 3]),
      new Uint8Array(0), patternFile({ kind: 'checker', period: 4 }).bytes.subarray(0, 60),
    ]
    for (const bytes of files) expect(patternOfFile(bytes)).toBeNull()
  })
})

describe('tiles', () => {
  it('of upright and level bars are one bar and one gap around the seam, as wide as asked', () => {
    const cases: Array<[PatternSpec, 'upright' | 'level', number, number]> = [
      [{ kind: 'grating', period: 4 }, 'upright', 4, 0.5],
      [{ kind: 'grating', period: 3.7, orientation: 0 }, 'level', 3.7, 0.5],
      [{ kind: 'stripes', period: 4, orientation: 90, duty: 0.25 }, 'upright', 4, 0.25],
      [{ kind: 'stripes', period: 5, duty: 0.7 }, 'level', 5, 0.7],
    ]
    for (const [spec, direction, period, share] of cases) {
      const image = renderPattern(spec), values = shares(image)
      const [across, lengthwise] = direction === 'upright' ? [rowOf, columnOf] : [columnOf, rowOf]
      for (const at of [0, 31, image.height - 1]) {
        const ring = across(values, image.width, at), bars = runs(ring)
        expect(bars.length).toBe(2)
        expect(Math.abs(bars.find(([figure]) => figure)![1] - share * ring.length)).toBeLessThanOrEqual(1)
        expect(new Set(lengthwise(values, image.width, at)).size, 'nothing changes along a bar').toBe(1)
      }
      // The share of the figure is exact: what does not fill a pixel is mixed in
      expect(sum(values) / values.length).toBeCloseTo(share, 2)
      expect(image.period).toEqual([period, period])
    }
  })

  it('of slanted bars hold exactly one period both ways, so every line across the seam goes on', () => {
    for (const orientation of [15, 30, 45, 60, 110, 135, 160]) {
      const period = 4, angle = (orientation * Math.PI) / 180
      const image = renderPattern({ kind: 'grating', period, orientation }), values = shares(image)
      expect(image.period[0]).toBeCloseTo(period / Math.abs(Math.sin(angle)), 9)
      expect(image.period[1]).toBeCloseTo(period / Math.abs(Math.cos(angle)), 9)
      const rings = [
        ...Array.from({ length: image.height }, (_, y) => rowOf(values, image.width, y)),
        ...Array.from({ length: image.width }, (_, x) => columnOf(values, image.width, x)),
      ]
      for (const ring of rings) {
        const bars = runs(ring)
        expect(bars.length, `${orientation} degrees`).toBe(2)
        expect(Math.abs(bars[0]![1] - ring.length / 2)).toBeLessThanOrEqual(1)
      }
      // The bars run in the direction asked for: from any point, a step along them changes nothing
      const place = (cm: number, period: number, pixels: number) =>
        Math.floor((cm / period - Math.floor(cm / period)) * pixels)
      const at = (x: number, y: number) => values[
        place(-y, image.period[1], image.height) * image.width + place(x, image.period[0], image.width)]!
      let same = 0
      for (let i = 0; i < 400; i++) {
        const x = i * 0.317, y = i * 0.171
        if (Math.abs(at(x, y) - at(x + 1.3 * Math.cos(angle), y + 1.3 * Math.sin(angle))) < 0.5) same++
      }
      expect(same).toBeGreaterThan(390)
    }
  })

  it('of the checker are two squares both ways, mirrored left to right and standing on the floor', () => {
    const image = renderPattern({ kind: 'checker', period: 10 }), values = shares(image), n = image.width
    for (const at of [0, 100, 300, n - 1]) {
      for (const ring of [rowOf(values, n, at), columnOf(values, n, at)]) {
        expect(runs(ring).map(r => r[1])).toEqual([n / 2, n / 2])
      }
      const row = rowOf(values, n, at)
      expect(row).toEqual([...row].reverse())
    }
    const column = columnOf(values, n, 0)
    expect(new Set(column.slice(n / 2))).toEqual(new Set([0])) // a whole square of the ground colour
  })

  it.each<DotsPattern>([
    { kind: 'dots', period: 20, diameter: 2.5, coverage: 0.4 },
    { kind: 'dots', period: 15, diameter: 1, coverage: 0.5, seed: 3 },
    { kind: 'dots', period: 9, diameter: 3, coverage: 0.2, seed: 8 },
  ])('of $diameter cm dots hold whole ones only, none touching another, also across the seam', (spec) => {
    const image = renderPattern(spec), values = shares(image), n = image.width
    // Connected areas of the figure on a tile whose opposite edges are joined
    const seen = new Uint8Array(n * n), areas: number[] = []
    const beside = (k: number) => {
      const x = k % n, y = (k - x) / n
      return [
        y * n + ((x + 1) % n), y * n + ((x + n - 1) % n), ((y + 1) % n) * n + x, ((y + n - 1) % n) * n + x,
      ]
    }
    for (let i = 0; i < n * n; i++) {
      if (seen[i] || values[i]! === 0) continue
      const dot = [i]
      seen[i] = 1
      for (let at = 0; at < dot.length; at++) {
        for (const next of beside(dot[at]!)) {
          if (seen[next] || values[next]! === 0) continue
          seen[next] = 1
          dot.push(next)
        }
      }
      areas.push(sum(dot.map(k => values[k]!)) * (spec.period / n) ** 2)
    }
    const dot = (Math.PI * spec.diameter ** 2) / 4
    for (const area of areas) expect(Math.abs(area / dot - 1)).toBeLessThan(0.02)
    expect(areas.length).toBe(Math.round((spec.coverage! * spec.period ** 2) / dot))
  })

  it('of noise go on across the seam as smoothly as inside, and use the whole range', () => {
    const image = renderPattern({ kind: 'noise', period: 20, grain: 2, seed: 4 })
    const values = shares(image), n = image.width
    for (const line of [rowOf, columnOf]) {
      const steps = Array.from({ length: n }, (_, i) => {
        const here = line(values, n, i), next = line(values, n, (i + 1) % n)
        return sum(here.map((v, k) => Math.abs(v - next[k]!)))
      })
      expect(steps[n - 1]!, 'the step across the seam').toBeLessThan((1.5 * sum(steps)) / n)
    }
    expect([Math.min(...values), Math.max(...values)]).toEqual([0, 1])
  })

  it('of landmarks end in the ground colour all round', () => {
    const landmarks: PatternSpec[] = [
      { kind: 'rings', period: 10 }, { kind: 'rings', period: 5, rings: 6 }, { kind: 'triangles', period: 7 },
    ]
    for (const spec of landmarks) {
      const image = renderPattern(spec), values = shares(image), n = image.width
      const border = [0, n - 1].flatMap(at => [...rowOf(values, n, at), ...columnOf(values, n, at)])
      expect(new Set(border)).toEqual(new Set([0]))
    }
    // Rings: a disc, a gap and a ring, and so on; from the middle outward along any line
    const rings = renderPattern({ kind: 'rings', period: 10, rings: 3 })
    const across = runs(rowOf(shares(rings), rings.width, rings.height / 2))
    expect(across.filter(([figure]) => figure).length).toBe(7)
    // A triangle stands on its foot: wider below than above
    const triangle = renderPattern({ kind: 'triangles', period: 10 }), values = shares(triangle)
    const width = (down: number) =>
      sum(rowOf(values, triangle.width, Math.round(down * triangle.height)).map(v => (v > 0.5 ? 1 : 0)))
    expect(width(0.35)).toBeGreaterThan(0)
    expect(width(0.8)).toBeGreaterThan(2 * width(0.35))
  })
})

describe('light', () => {
  it('has the mean and the Michelson contrast asked for', () => {
    for (const contrast of [0.05, 0.3, 0.7, 1]) {
      for (const mean of ['#404040', '#808080', '#5a7a30'] as const) {
        const spec: PatternSpec = { kind: 'grating', period: 4, mean, contrast }
        const { palette } = decodePng(patternFile(spec).bytes)
        const [low, high] = palette.map(luminanceOf).sort((a, b) => a - b) as [number, number]
        expect(palette.length).toBe(2)
        // Eight bits per channel: a dark mean is known to about a percent
        expect(Math.abs((high - low) / (high + low) - contrast)).toBeLessThan(0.02)
        expect(contrastOf(spec)).toBeCloseTo((high - low) / (high + low), 9)
        const asked = luminanceOf([1, 3, 5].map(i => Number.parseInt(mean.slice(i, i + 2), 16)))
        expect(Math.abs((high + low) / 2 / asked - 1)).toBeLessThan(0.02)
      }
    }
    expect(contrastOf({ kind: 'checker', period: 4 })).toBe(1)
    expect(contrastOf({ kind: 'plain', color: '#777777' })).toBe(0)
  })

  it('of a sine grating is a sine in linear light, to the steps of eight bits', () => {
    const spec: PatternSpec = { kind: 'grating', period: 4, waveform: 'sine', mean: '#808080', contrast: 0.8 }
    const png = decodePng(patternFile(spec).bytes)
    const mean = toLight(0x80)
    for (let x = 0; x < png.width; x++) {
      const light = toLight(png.palette[png.indices[x]!]![0])
      const ideal = mean * (1 - 0.8 * Math.cos((2 * Math.PI * (x + 0.5)) / png.width))
      expect(Math.abs(light - ideal)).toBeLessThan(0.006)
    }
  })

  it('is the same on average in the two patterns that tell a left arm from a right one', () => {
    const light = (spec: PatternSpec) => {
      const { palette, pixels } = renderPattern(spec), byColor = palette.map(luminanceOf)
      return sum(Array.from(pixels, p => byColor[p]!)) / pixels.length
    }
    expect(Math.abs(light(DOTS) / light(LEVEL_STRIPES) - 1)).toBeLessThan(0.01)
    expect(averageColor(DOTS)).toBe(averageColor(LEVEL_STRIPES))
    // Black and white in equal parts is half of white's light, #bcbcbc on an sRGB screen
    expect(averageColor({ kind: 'grating', period: 4 })).toBe('#bcbcbc')
  })

  it('knows spatial frequency: a period of 1 cm at 57.3 cm is one cycle per degree', () => {
    expect(cyclesPerDegree(1, 57.29)).toBeCloseTo(1, 3)
    expect(cyclesPerDegree(4, 115)).toBeCloseTo(0.5, 2) // about where a mouse loses the default bars
    expect(cyclesPerDegree(4, 2)).toBeCloseTo(1 / 90, 9) // 45 degrees to either side
  })
})

describe('names and values', () => {
  it('never gives two different pictures the same file name', () => {
    const random = createRandom(11), pick = <T>(...list: T[]): T => list[random.below(list.length)]!
    const byName = new Map<string, string>()
    const pairs: Array<[string, string]> =
      [['#000000', '#ffffff'], ['#000000', '#fffffe'], ['#ffffff', '#000000']]
    const specs = Array.from({ length: 400 }, (): PatternSpec => {
      const base = { period: pick(4, 4.5, 8, 10), colors: pick(...pairs) }
      const orientation = pick(0, 90, 45, 135), seed = pick(1, 12)
      switch (random.below(7)) {
        case 0: return { kind: 'grating', ...base, orientation, waveform: pick('sine', 'square') }
        case 1: return { kind: 'stripes', ...base, orientation, duty: pick(0.5, 0.25, 0.255) }
        case 2: return { kind: 'checker', ...base }
        case 3: return { kind: 'dots', ...base, diameter: pick(1, 1.5), coverage: pick(0.2, 0.3), seed }
        case 4: return { kind: 'noise', ...base, grain: pick(1, 0.5), seed }
        case 5: return { kind: 'rings', ...base, rings: pick(1, 2) }
        default: return { kind: 'triangles', ...base, mean: pick('#808080', '#818181'), contrast: 0.5 }
      }
    })
    for (const spec of specs) {
      const name = patternName(spec), hash = sha256(patternFile(spec).bytes)
      expect(name).toMatch(/^assets\/[a-z0-9.-]+\.png$/)
      expect(byName.get(name) ?? hash, `${name} stands for two pictures`).toBe(hash)
      byName.set(name, hash)
    }
    expect(new Set(byName.values()).size).toBe(byName.size)
    expect(byName.size).toBeGreaterThan(150)
    expect(patternName({ kind: 'grating', period: 4 })).toBe('assets/grating-v-4cm.png')
    const stripes: PatternSpec = { kind: 'stripes', period: 2.5, duty: 0.4, colors: ['#FFFFFF', '#000000'] }
    expect(patternName(stripes)).toBe('assets/stripes-h-2.5cm-40pct-ffffff-000000.png')
  })

  it('draws every kind from its own defaults, with a title', () => {
    for (const { kind, fields, title } of PATTERNS) {
      const spec = { kind, ...Object.fromEntries(fields.map(f => [f.key, f.default])) } as PatternSpec
      const { spec: checked, messages } = checkPattern(spec)
      expect(messages, kind).toEqual([])
      expect(checkPattern(checked)).toEqual({ spec: checked, messages: [] })
      expect(renderPattern(checked).pixels.length).toBeGreaterThan(0)
      expect(patternPeriod(checked) === null).toBe(kind === 'plain')
      expect(title.length + patternTitle(checked).length).toBeGreaterThan(8)
    }
    expect(patternTitle({ kind: 'grating', period: 4 })).toBe('Vertical grating, 4 cm')
  })

  it('makes something usable of anything, and says what it changed', () => {
    const cases: Array<[unknown, object, RegExp[]]> = [
      [null, { kind: 'plain', color: '#808080' }, [/no pattern/]],
      [
        { kind: 'grating', period: -3, orientation: 270, colors: ['red', '#FFFFFF'] },
        { period: 0.2, orientation: 90, waveform: 'square', colors: ['#000000', '#ffffff'] },
        [/^Period must be 0.2 to 100/, /ground colour/],
      ],
      // Nearly upright bars would need a tile of dozens of periods
      [{ kind: 'grating', orientation: 88 }, { period: 4, orientation: 90 }, [/too large a tile/]],
      [{ kind: 'grating', orientation: 176 }, { orientation: 0 }, [/too large a tile/]],
      [{ kind: 'dots', period: 4, diameter: 9 }, { diameter: 3 }, [/must fit into its tile/]],
      [{ kind: 'noise', period: 4, grain: 3 }, { grain: 1 }, [/quarter of the tile/]],
      [{ kind: 'grating', waveform: 'saw' }, { waveform: 'square' }, [/no choice "saw"/]],
    ]
    for (const [value, spec, texts] of cases) {
      const messages = texts.map(text => expect.stringMatching(text))
      expect(checkPattern(value)).toMatchObject({ spec, messages })
    }
    // White is as bright as a screen gets: a bright mean leaves little contrast
    const { spec, messages } = checkPattern({ kind: 'checker', period: 4, mean: '#e0e0e0', contrast: 0.9 })
    expect(messages).toEqual([expect.stringMatching(/leaves room for a contrast of at most/)])
    expect(contrastOf(spec)).toBeLessThan(0.35)
    expect(patternColors(spec)[1]).toBe('#ffffff')
    for (const odd of [
      undefined, 7, 'x', [], {}, { kind: 'dots' }, { kind: 'noise', grain: 1e9, period: NaN },
      { kind: 'stripes', duty: 7, seed: 'a' },
    ]) {
      const again = checkPattern(odd).spec
      expect(checkPattern(again)).toEqual({ spec: again, messages: [] })
      expect(() => renderPattern(again)).not.toThrow()
    }
  })
})

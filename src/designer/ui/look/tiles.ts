// Pictures of a surface, computed: one tile of a pattern in linear light, and what it looks like at a
// scale, on paper. A swatch is far smaller than the tile it shows, and a browser that shrinks an
// image mixes its display values, which makes black and white bars too dark; here every pixel is the
// mean light of the piece of wall it covers, as on a screen seen from a distance. That also leaves no
// seams between tiles, whatever the scale.
//
// While a field is dragged the tile is drawn small (quickPattern).
import type { Color, Vec2 } from '../../../experiment/types.ts'
import { lightOf, PERSON, toDisplay, toLight, weighed } from '../../generators/color.ts'
import type { Rgb, Weights } from '../../generators/color.ts'
import { checkPattern, dotsOn, patternPeriod, renderPattern, tileHolding } from '../../generators/index.ts'
import type { PatternImage, PatternSpec } from '../../generators/index.ts'

export interface Tile {
  width: number
  height: number
  /** Red, green and blue as shares of full light, rows from the bottom. */
  light: Float32Array
  /** What it covers, cm [across, up]. */
  period: Vec2
}

/** A drawn pattern in linear light. */
export function tileOf(image: Pick<PatternImage, 'width' | 'height' | 'palette' | 'pixels' | 'period'>): Tile {
  const { width, height, pixels, period } = image
  const palette = image.palette.map(rgb => rgb.map(toLight))
  const light = new Float32Array(3 * width * height)
  for (let y = 0; y < height; y++) {
    const from = (height - 1 - y) * width
    for (let x = 0; x < width; x++) {
      const rgb = palette[pixels[from + x]!]!
      const at = 3 * (y * width + x)
      light[at] = rgb[0]!
      light[at + 1] = rgb[1]!
      light[at + 2] = rgb[2]!
    }
  }
  return { width, height, light, period }
}

/** Any picture as a tile, from its RGBA bytes (rows from the top). */
export function tileOfPixels(rgba: ArrayLike<number>, width: number, height: number, period: Vec2): Tile {
  const light = new Float32Array(3 * width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = 4 * ((height - 1 - y) * width + x), to = 3 * (y * width + x)
      for (let c = 0; c < 3; c++) light[to + c] = toLight(rgba[from + c]!)
    }
  }
  return { width, height, light, period }
}

const STEPS = 8192
const DISPLAY = Uint8Array.from({ length: STEPS + 1 }, (_, i) => Math.round(toDisplay(i / STEPS)))
/** The display value, 0 to 255, of a share of full light; brighter than white is white. */
export const displayOf = (light: number): number => DISPLAY[light <= 0 ? 0 : light >= 1 ? STEPS : Math.round(light * STEPS)]!

/** The means of a repeating row over the intervals [edges[i], edges[i + 1]], in pixels of the row. */
function repeatedMeans(
  row: ArrayLike<number>, edges: Float64Array, out: Float32Array, start: number, stride: number,
): void {
  const n = row.length
  const sums = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) sums[i + 1] = sums[i]! + row[i]!
  const upTo = (t: number) => {
    const turns = Math.floor(t / n), rest = t - turns * n, whole = Math.min(n - 1, Math.floor(rest))
    return turns * sums[n]! + sums[whole]! + (rest - whole) * row[whole]!
  }
  let before = upTo(edges[0]!)
  for (let i = 0; i + 1 < edges.length; i++) {
    const after = upTo(edges[i + 1]!)
    out[start + i * stride] = (after - before) / (edges[i + 1]! - edges[i]!) + 0 // edges may run down: no -0
    before = after
  }
}

/** Linear light as RGBA bytes for a canvas, rows from the top. */
export function toRgba(light: Float32Array, width: number, height: number): Uint8ClampedArray<ArrayBuffer> {
  const rgba = new Uint8ClampedArray(4 * width * height)
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) rgba[4 * i + c] = displayOf(light[3 * i + c]!)
    rgba[4 * i + 3] = 255
  }
  return rgba
}

/**
 * Puts linear light on a canvas of the page, which takes its size. It keeps its picture in memory: one that
 * is on the graphics card is blank after a window that is not shown has changed its size, as in the tests.
 */
export function showOn(canvas: HTMLCanvasElement, light: Float32Array, width: number, height: number): void {
  canvas.width = width
  canvas.height = height
  const pen = canvas.getContext('2d', { willReadFrequently: true })!
  pen.putImageData(new ImageData(toRgba(light, width, height), width, height), 0, 0)
}

/**
 * A piece of surface seen from the front, its lower left corner that of a face, `perCm` pixels to a
 * cm: linear light, rows from the top. `tint`: the material's own colour as light, which multiplies.
 */
export function flatView(
  tile: Tile, width: number, height: number, perCm: number, tint: readonly number[] = [1, 1, 1],
): Float32Array {
  const { width: w, height: h, light, period } = tile
  const columns = Float64Array.from({ length: width + 1 }, (_, i) => (i / perCm / period[0]) * w)
  // From the top, so the edges run downwards: means do not mind
  const rows = Float64Array.from({ length: height + 1 }, (_, i) => ((height - i) / perCm / period[1]) * h)
  const across = new Float32Array(3 * width * h)
  const line = new Float32Array(w), column = new Float32Array(h)
  const out = new Float32Array(3 * width * height)
  for (let c = 0; c < 3; c++) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) line[x] = light[3 * (y * w + x) + c]!
      repeatedMeans(line, columns, across, 3 * y * width + c, 3)
    }
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < h; y++) column[y] = across[3 * (y * width + x) + c]! * tint[c]!
      repeatedMeans(column, rows, out, 3 * x + c, 3 * width)
    }
  }
  return out
}

/** Makes a thing when it is first asked for, and keeps the `most` that were asked for last, by their names. */
export function keepLast<T>(most: number): (name: string, make: () => T) => T {
  const kept = new Map<string, T>()
  return (name, make) => {
    const thing = kept.get(name) ?? make()
    kept.delete(name)
    kept.set(name, thing)
    if (kept.size > most) kept.delete(kept.keys().next().value!)
    return thing
  }
}

/** Images drawn in full: a picture of a pattern, its light and its size are asked for together. */
const images = keepLast<PatternImage>(4)
/** The image of a pattern as its file has it. */
export const imageOf = (spec: PatternSpec): PatternImage => images(JSON.stringify(spec), () => renderPattern(spec))

/** The mean red, green and blue of a drawn pattern, as light. */
export function meanOf({ palette, pixels }: Pick<PatternImage, 'palette' | 'pixels'>): Rgb {
  const counts = new Float64Array(palette.length)
  for (const entry of pixels) counts[entry]!++
  return [0, 1, 2].map(c => palette.reduce((sum, rgb, i) => sum + counts[i]! * toLight(rgb[c]!), 0) / pixels.length) as Rgb
}

const means = keepLast<Rgb>(500)
/** Mean light of a pattern under a material's tint, to a person or another eye; of a stand-in while it is being dragged. */
export function lightOfPattern(spec: PatternSpec, quick = false, tint: Color = '#ffffff', weights: Weights = PERSON): number {
  const mean = means(`${quick} ${JSON.stringify(spec)}`, () => meanOf(quick ? quickPattern(spec) : imageOf(spec)))
  const by = lightOf(tint)
  return weighed(mean.map((v, i) => v * by[i]!) as Rgb, weights)
}

export interface ImageLight {
  mean: number
  /** Between the darkest and the brightest twentieth of the picture, as Michelson contrast. */
  contrast: number
}

/** Mean light and contrast of any picture, from its RGBA bytes. */
export function lightOfPixels(rgba: ArrayLike<number>): ImageLight {
  const n = rgba.length / 4, [red, green, blue] = PERSON
  const values = new Float32Array(n)
  let sum = 0
  for (let i = 0; i < n; i++) {
    const v = red * toLight(rgba[4 * i]!) + green * toLight(rgba[4 * i + 1]!) + blue * toLight(rgba[4 * i + 2]!)
    values[i] = v
    sum += v
  }
  values.sort()
  const at = (share: number) => values[Math.min(n - 1, Math.floor(share * n))]!
  const [dark, bright] = [at(0.05), at(0.95)]
  return { mean: sum / n, contrast: dark + bright > 0 ? (bright - dark) / (bright + dark) : 0 }
}

// ---- small ones, for the moment ----

/** Dots that a tile drawn in a hurry holds. */
const QUICK_DOTS = 120
/** patterns.ts draws 48 pixels to a cm, up to the next power of two. */
const PIXELS_PER_CM = 48

/**
 * A tile that looks the same, at most `side` pixels large (a power of two), and is drawn in a
 * millisecond or two: for the time a field is dragged, and for small swatches. Patterns have no size
 * of their own but their lengths, so it is drawn as a small one and said to be large. Many dots are
 * stood for by fewer of the same size, repeating sooner.
 */
export function quickPattern(pattern: PatternSpec, side = 128): PatternImage {
  const spec = { ...pattern }
  if (spec.kind === 'dots') {
    const coverage = spec.coverage ?? 0.35
    if (dotsOn(spec.period, spec.diameter, coverage) > QUICK_DOTS) spec.period = tileHolding(QUICK_DOTS, spec.diameter, coverage)
  }
  const period = patternPeriod(spec)
  if (!period || spec.kind === 'plain') return renderPattern(spec)
  const factor = Math.min(1, 0.98 * side / PIXELS_PER_CM / Math.max(...period))
  const small = { ...spec, period: spec.period * factor }
  if (small.kind === 'dots') small.diameter *= factor
  if (small.kind === 'noise') small.grain *= factor
  // The limits of the fields are for people; a copy that falls below them is drawn as it is
  return { ...renderPattern(checkPattern(small).messages.length ? spec : small), period }
}

const tiles = keepLast<Tile>(48)

/**
 * The tile of a pattern for a picture with `perCm` pixels to a cm: as fine as the picture needs, and
 * kept for the next one that asks. `quick`: it is being dragged, so a scatter may be a stand-in.
 */
export function tileFor(spec: PatternSpec, perCm: number, quick = false): Tile {
  const across = Math.max(...patternPeriod(spec) ?? [1]) * perCm
  /** Of a small one that will do, pixels; null: only the image of its file does. */
  const side = spec.kind === 'dots' && !quick ? null : across <= 128 ? 128 : across <= 256 || quick ? 256 : null
  return tiles(`${side} ${JSON.stringify(spec)}`, () => tileOf(side ? quickPattern(spec, side) : imageOf(spec)))
}

/** Whether two patterns draw the same tile and differ only in how large it is: bars, squares, rings. */
export function sameTile(a: PatternSpec, b: PatternSpec): boolean {
  if (a.kind !== b.kind || a.kind === 'plain' || a.kind === 'dots' || a.kind === 'noise') return false
  const { period: _a, ...restA } = a
  const { period: _b, ...restB } = b as typeof a
  return JSON.stringify(restA) === JSON.stringify(restB)
}

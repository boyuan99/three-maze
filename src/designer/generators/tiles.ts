// How a pattern (./patterns.ts) becomes one tile of an image that repeats without a seam.
//
// - Mixtures at soft edges and in sine gratings are made in linear light (./color.ts), so a blurred or
//   distant pattern keeps its mean luminance.
// - Every tile is its own mirror image from left to right, except dots, noise and slanted bars. A
//   texture starts at the lower left corner of a face, so the two walls of a corridor start it at
//   opposite ends; with a mirrored tile they look alike when the wall is a whole number of periods
//   long, and neither side of a maze is favoured.
// - Sizes are powers of two. Edges along the pixel grid are sharp; others are softened over one pixel.
import type { Color, Vec2 } from '../../experiment/types.ts'
import { colorOf, lightOf, mixDisplay, toLight } from './color.ts'
import type { Rgb } from './color.ts'
import { across, full, patternColors, tileSize } from './patterns.ts'
import type {
  CheckerPattern, DotsPattern, Full, GratingPattern, NoisePattern, PatternSpec, RingsPattern, StripesPattern, TrianglesPattern,
} from './patterns.ts'
import { createRandom } from './random.ts'

/** One tile of a pattern. */
export interface PatternImage {
  width: number
  height: number
  /** The colours the pixels name, sRGB display values. */
  palette: Rgb[]
  /** An index into `palette` per pixel, row by row from the top left. */
  pixels: Uint8Array
  /** What the tile covers in the world, cm [across, up]: the texture's `period`. */
  period: Vec2
}

/** Pixels per cm a tile is drawn with, where its size allows: sharp from a few cm away. */
const DENSITY = 48
/** Largest side of a tile, pixels: with edges along the pixels (they compress to nothing), and else. */
const MAX_SIDE = { straight: 1024, soft: 512 }

const powerOfTwo = (pixels: number, most: number) => {
  let side = 32
  while (side < pixels && side < most) side *= 2
  return side
}

/** Share of the figure colour at a point of the tile, cm from its lower left corner; and how finely. */
interface Drawing {
  width: number
  height: number
  period: Vec2
  /** Steps between the two colours: 15 are plenty for soft edges, sines and clouds need more. */
  steps: number
  at(x: number, y: number): number
}

/** 1 inside a shape, 0 outside, in between within half a pixel of its edge; `inside` in cm. */
const soften = (inside: number, pixel: number) => Math.min(1, Math.max(0, 0.5 + inside / pixel))

function bars(p: Full<GratingPattern> | Full<StripesPattern>): Drawing {
  const { period, orientation } = p, [nx, ny] = across(orientation), size = tileSize(p)
  const sine = p.kind === 'grating' && p.waveform === 'sine'
  const half = ((p.kind === 'stripes' ? p.duty : 0.5) * period) / 2
  const most = orientation % 90 === 0 ? MAX_SIDE.straight : MAX_SIDE.soft
  const [width, height] = size.map(cm => (sine ? 128 : powerOfTwo(cm * DENSITY, most))) as Vec2
  const pixel = Math.abs(nx) * (size[0] / width) + Math.abs(ny) * (size[1] / height)
  return {
    width, height, period: size, steps: sine ? 255 : 15,
    at(x, y) {
      // The figure's bar is centred in the period, so the pattern is its own mirror image
      const s = x * nx + y * ny
      const fromBar = Math.abs(s - period * Math.floor(s / period) - period / 2)
      return sine ? (1 + Math.cos((2 * Math.PI * fromBar) / period)) / 2 : soften(half - fromBar, pixel)
    },
  }
}

function checker({ period }: CheckerPattern): Drawing {
  const side = powerOfTwo(period * DENSITY, MAX_SIDE.straight)
  return {
    width: side, height: side, period: [period, period], steps: 1,
    // The columns start with half a square (mirrored), the rows with a whole one, standing on the floor
    at: (x, y) => ((Math.abs(x - period / 2) < period / 4) === (y < period / 2) ? 1 : 0),
  }
}

/** Centres of n discs on a tile of side 1 whose opposite edges are joined, spread evenly. */
function scatter(n: number, seedValue: number): Vec2[] {
  const random = createRandom(seedValue)
  const points: Vec2[] = []
  const wrap = (d: number) => d - Math.round(d)
  // Each new point is the one of a few candidates that lies farthest from all points so far
  while (points.length < n) {
    let best: Vec2 = [0, 0], room = -1
    for (let tries = 0; tries < 8; tries++) {
      const x = random.fraction(), y = random.fraction()
      let nearest = Infinity
      for (const p of points) nearest = Math.min(nearest, wrap(p[0] - x) ** 2 + wrap(p[1] - y) ** 2)
      if (nearest > room) [best, room] = [[x, y], nearest]
    }
    points.push(best)
  }
  // Then points closer than 0.85 of the distance in the densest arrangement push each other apart
  const wanted = 0.85 * Math.sqrt(2 / (Math.sqrt(3) * n))
  for (let round = 0; round < 100; round++) {
    let moved = false
    for (let i = 0; i < n; i++) {
      const a = points[i]!
      for (let j = i + 1; j < n; j++) {
        const b = points[j]!
        const dx = wrap(b[0] - a[0]), dy = wrap(b[1] - a[1])
        const d2 = dx * dx + dy * dy
        if (d2 >= wanted * wanted) continue
        moved = true
        const d = Math.sqrt(d2) || 1e-6
        const push = (0.5 * (wanted - d)) / d
        a[0] -= dx * push
        a[1] -= dy * push
        b[0] += dx * push
        b[1] += dy * push
      }
    }
    if (!moved) break
  }
  return points.map(([x, y]) => [x - Math.floor(x), y - Math.floor(y)])
}

function dots(p: Full<DotsPattern>): Drawing {
  const { period, diameter } = p
  const side = powerOfTwo(period * DENSITY, MAX_SIDE.soft)
  const pixel = period / side, radius = diameter / 2
  const n = Math.max(1, Math.round((p.coverage * period * period) / (Math.PI * radius * radius)))
  const centres = scatter(n, p.seed)
  // Each dot is painted once, across the tile's edges where it lies on one
  const share = new Float32Array(side * side)
  const reach = Math.ceil(radius / pixel) + 1
  for (const [cx, cy] of centres) {
    const px = cx * side, py = cy * side
    for (let j = Math.floor(py) - reach; j <= py + reach; j++) {
      for (let i = Math.floor(px) - reach; i <= px + reach; i++) {
        const distance = Math.hypot(i + 0.5 - px, j + 0.5 - py) * pixel
        const at = ((j % side) + side) % side * side + ((i % side) + side) % side
        share[at] = Math.max(share[at]!, soften(radius - distance, pixel))
      }
    }
  }
  return {
    width: side, height: side, period: [period, period], steps: 15,
    at: (x, y) => share[Math.floor(y / pixel) * side + Math.floor(x / pixel)]!,
  }
}

function noise(p: Full<NoisePattern>): Drawing {
  const random = createRandom(p.seed)
  // A cloud spans about two cells of the grid of random values
  const cells = Math.max(4, Math.round((2 * p.period) / p.grain))
  const side = powerOfTwo(8 * cells, 128)
  // Two octaves of random values on a grid that wraps round, joined by cubic B-splines
  const octave = (n: number) => {
    const values = Array.from({ length: n * n }, () => random.fraction())
    const weights = (f: number) =>
      [(1 - f) ** 3, 3 * f ** 3 - 6 * f ** 2 + 4, 1 + 3 * f + 3 * f ** 2 - 3 * f ** 3, f ** 3]
    return (u: number, v: number) => {
      const i = Math.floor(u * n), j = Math.floor(v * n)
      const wu = weights(u * n - i), wv = weights(v * n - j)
      let sum = 0
      for (let b = 0; b < 4; b++) {
        for (let a = 0; a < 4; a++) sum += wu[a]! * wv[b]! * values[((j + b) % n) * n + ((i + a) % n)]!
      }
      return sum / 36
    }
  }
  const coarse = octave(cells), fine = octave(2 * cells)
  const level = Array.from({ length: side * side }, (_, k) => {
    const u = ((k % side) + 0.5) / side, v = (Math.floor(k / side) + 0.5) / side
    return coarse(u, v) + fine(u, v) / 2
  })
  let low = Infinity, high = -Infinity
  for (const v of level) {
    low = Math.min(low, v)
    high = Math.max(high, v)
  }
  const pixel = p.period / side
  return {
    width: side, height: side, period: [p.period, p.period], steps: 63,
    at: (x, y) => (level[Math.floor(y / pixel) * side + Math.floor(x / pixel)]! - low) / (high - low),
  }
}

function rings({ period, rings: count }: Full<RingsPattern>): Drawing {
  const side = powerOfTwo(period * DENSITY, MAX_SIDE.soft)
  const pixel = period / side
  // A disc, then gaps and rings as wide as its radius, out to 0.46 of the period
  const outer = 2 * count + 1
  const band = (0.46 * period) / outer
  return {
    width: side, height: side, period: [period, period], steps: 15,
    at(x, y) {
      const r = Math.hypot(x - period / 2, y - period / 2) / band
      const k = Math.min(outer, Math.floor(r))
      const toEdge = Math.min(k > 0 ? r - k : Infinity, k < outer ? k + 1 - r : Infinity)
      return soften((k % 2 === 0 ? toEdge : -toEdge) * band, pixel)
    },
  }
}

function triangles({ period }: TrianglesPattern): Drawing {
  const side = powerOfTwo(period * DENSITY, MAX_SIDE.soft)
  const pixel = period / side
  // An equilateral triangle, 0.8 of the period wide, centred in the tile
  const middle = period / 2, height = 0.4 * period * Math.sqrt(3), foot = middle - height / 2
  return {
    width: side, height: side, period: [period, period], steps: 15,
    at(x, y) {
      // Distance inside the slanted sides, which lean 30 degrees from upright, and above the foot
      const halfWidth = (foot + height - y) / Math.sqrt(3)
      const slanted = (halfWidth - Math.abs(x - middle)) * Math.cos(Math.PI / 6)
      return Math.min(soften(y - foot, pixel), soften(slanted, pixel))
    },
  }
}

function drawingOf(p: Full): Drawing {
  switch (p.kind) {
    case 'plain': return { width: 32, height: 32, period: [1, 1], steps: 1, at: () => 0 }
    case 'grating': case 'stripes': return bars(p)
    case 'checker': return checker(p)
    case 'dots': return dots(p)
    case 'noise': return noise(p)
    case 'rings': return rings(p)
    case 'triangles': return triangles(p)
  }
}

/** One tile of a pattern. The pattern is checked first, so any value from a form can be drawn. */
export function renderPattern(pattern: PatternSpec): PatternImage {
  const p = full(pattern), { width, height, period, steps, at } = drawingOf(p)
  const levels = new Uint8Array(width * height)
  for (let row = 0; row < height; row++) {
    const y = (height - row - 0.5) * (period[1] / height) // the image's first row is the tile's top
    for (let column = 0; column < width; column++) {
      // A pixel right on an edge is halfway between two steps and goes to the upper one, also where a
      // sine's last bit differs between two engines: the file must be the same everywhere
      levels[row * width + column] = Math.round(steps * at((column + 0.5) * (period[0] / width), y) + 1e-9)
    }
  }
  // Only the mixtures that occur enter the palette, from the ground to the figure
  const [ground, figure] = patternColors(p).map(lightOf) as [Rgb, Rgb]
  const index = new Map([...new Set(levels)].sort((a, b) => a - b).map((level, i) => [level, i]))
  const palette = [...index.keys()].map(level => mixDisplay(ground, figure, level / steps))
  return { width, height, palette, pixels: levels.map(level => index.get(level)!), period }
}

/** The colour a pattern has from so far away that nothing of it can be made out. */
export function averageColor(spec: PatternSpec): Color {
  if (spec.kind === 'plain') return patternColors(spec)[0]
  const { palette, pixels } = renderPattern(spec)
  const counts = new Array<number>(palette.length).fill(0)
  for (const entry of pixels) counts[entry]!++
  const mean = [0, 1, 2].map(i =>
    palette.reduce((sum, rgb, k) => sum + toLight(rgb[i]!) * counts[k]!, 0) / pixels.length)
  return colorOf(mean as Rgb)
}

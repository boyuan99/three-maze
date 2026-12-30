// Distant landscapes for the ready-made designs, cut from paper as it were: a sky, ranges of mountains
// one behind the other, and landmarks on the horizon, each in one flat colour. Unlike a photograph such
// a sky holds only what the experiment needs, and one can say what it holds: which landmark stands in
// which direction, how large it is and how much darker than the sky behind it.
//
// The picture is an equirectangular panorama as src/designer/skies draws them, with the same directions:
// 0 is straight ahead at heading 0, positive angles are to the left. A mouse resolves about 0.5 cycles
// per degree (Prusky, West & Douglas 2000, doi:10.1016/S0042-6989(00)00081-X), so no part of a landmark is
// smaller than 2 degrees.
import type { Color } from '../../src/experiment/types.ts'
import { lightOf as linear } from '../../src/designer/generators/color.ts'
import { createRandom } from '../../src/designer/generators/random.ts'
import { encodeExr } from '../../src/designer/skies/index.ts'

type Light = [number, number, number]

/** Colours by the height above the horizon, degrees, the highest first; mixed in linear light in between. */
export type Gradient = ReadonlyArray<readonly [elevation: number, color: Color]>

export interface Range {
  /** Another seed, other mountains. */
  seed: number
  /** Height of the highest peak and of the lowest saddle, degrees. */
  high: number
  low: number
  /** How many peaks there are around the horizon, about. */
  peaks: number
  color: Color
}

/** A shape on the horizon. */
export interface Landmark {
  /** The direction of its middle. */
  azimuth: number
  /** Everything it covers lies within this many degrees to either side, and below this height. */
  reach: number
  height: number
  color: Color
  /** Whether it covers a point, given in degrees from the middle of its foot: to the right, up. */
  at(x: number, y: number): boolean
}

export interface Panorama {
  sky: Gradient
  ground: Gradient
  /** From the farthest to the nearest. */
  ranges?: Range[]
  landmarks?: Landmark[]
  /** A sun or moon: a disc behind the mountains. */
  disc?: { azimuth: number, elevation: number, radius: number, color: Color }
  /** Dots spread evenly over the sky, behind everything else; `size` is their mean width, degrees. */
  stars?: { seed: number, count: number, size: number, color: Color }
}

const RAD = Math.PI / 180

const mix = (a: Readonly<Light>, b: Readonly<Light>, share: number): Light =>
  [0, 1, 2].map(i => a[i]! + (b[i]! - a[i]!) * share) as Light
/** An angle in [-180, 180). */
const wrap = (degrees: number) => degrees - 360 * Math.floor((degrees + 180) / 360)

function colorAt(gradient: ReadonlyArray<readonly [number, Light]>, elevation: number): Light {
  const next = gradient.findIndex(([at]) => at <= elevation)
  if (next === 0) return gradient[0]![1]
  if (next < 0) return gradient.at(-1)![1]
  const [high, from] = gradient[next - 1]!, [low, to] = gradient[next]!
  return mix(from, to, (high - elevation) / (high - low))
}

/** The height of a range by azimuth: peaks with straight flanks, broken by smaller ones. */
function heightOf({ seed, high, low, peaks }: Range): (azimuth: number) => number {
  const random = createRandom(seed)
  const layers = [1, 2, 4, 8].map((finer) => {
    // Saddles and peaks in turn, each a little off its place
    const count = 2 * Math.max(2, Math.round(peaks * finer))
    const points = Array.from({ length: count }, (_, i) => ({
      at: (i + 0.7 * (random.fraction() - 0.5)) * (360 / count),
      up: i % 2 ? 0.45 + 0.55 * random.fraction() : 0.35 * random.fraction(),
    }))
    return { size: finer ** -0.95, points }
  })
  const total = layers.reduce((sum, layer) => sum + layer.size, 0)
  const raw = (azimuth: number) => layers.reduce((sum, { size, points }) => {
    // Once round from the first point, which may stand a little to either side of 0: there the ring closes
    const first = points[0]!, a = first.at + ((((azimuth - first.at) % 360) + 360) % 360)
    const next = points.findIndex(point => point.at > a), p = points.at(next < 0 ? -1 : next - 1)!
    const q = next < 0 ? { ...first, at: first.at + 360 } : points[next]!
    return sum + size * (p.up + (q.up - p.up) * (a - p.at) / (q.at - p.at))
  }, 0) / total
  const samples = Array.from({ length: 720 }, (_, i) => raw(i / 2))
  const least = Math.min(...samples), most = Math.max(...samples)
  return azimuth => low + (high - low) * (raw(azimuth) - least) / (most - least)
}

/** The panorama as an EXR file, twice as wide as high. With fewer `columns` it is smaller, and a little softer. */
export function panoramaExr(
  { sky, ground, ranges = [], landmarks = [], disc, stars }: Panorama, columns = 2048,
): Uint8Array {
  const rows = columns / 2, step = 360 / columns, rgb = new Float32Array(columns * rows * 3)
  /** The part of a pixel that a shape covers whose edge is so far away, degrees; positive inside. */
  const coverOf = (inside: number) => Math.max(0, Math.min(1, inside / step + 0.5))
  const lights = (gradient: Gradient) => gradient.map(([at, color]) => [at, linear(color)] as const)
  const above = lights(sky), below = lights(ground)
  const azimuthOf = (x: number) => wrap(90 - (x + 0.5) * step), elevationOf = (y: number) => 90 - (y + 0.5) * step
  const put = (x: number, y: number, light: Readonly<Light>, cover: number) => {
    const at = 3 * (y * columns + x)
    for (let c = 0; c < 3; c++) rgb[at + c] = rgb[at + c]! * (1 - cover) + light[c]! * cover
  }

  for (let y = 0; y < rows; y++) {
    const elevation = elevationOf(y), color = colorAt(elevation >= 0 ? above : below, elevation)
    for (let x = 0; x < columns; x++) rgb.set(color, 3 * (y * columns + x))
  }
  /** A round patch of the sky, `radius` degrees from its middle to its edge; it ends at the horizon. */
  const patch = (azimuth: number, elevation: number, radius: number, light: Readonly<Light>) => {
    const ce = Math.cos(elevation * RAD), se = Math.sin(elevation * RAD)
    const first = Math.max(0, Math.floor((90 - elevation - radius - 1) / step))
    for (let y = first; y < rows / 2 && elevationOf(y) >= elevation - radius - 1; y++) {
      // Directions lie closer together the higher one looks
      const e = elevationOf(y), reach = (radius + 1) / Math.cos(Math.min(89.9, e + radius) * RAD)
      for (let x = 0; x < columns; x++) {
        const turn = wrap(azimuthOf(x) - azimuth)
        if (Math.abs(turn) > reach) continue
        const cos = Math.sin(e * RAD) * se + Math.cos(e * RAD) * ce * Math.cos(turn * RAD)
        const cover = coverOf(radius - Math.acos(Math.min(1, cos)) / RAD)
        if (cover > 0) put(x, y, light, cover)
      }
    }
  }
  if (stars) {
    const random = createRandom(stars.seed), light = linear(stars.color)
    for (let i = 0; i < stars.count; i++) {
      // Evenly over the half sphere: the sine of the elevation has no preference
      const elevation = Math.asin(random.fraction()) / RAD, azimuth = 360 * random.fraction() - 180
      patch(azimuth, elevation, (stars.size / 2) * (0.6 + 0.8 * random.fraction()), light)
    }
  }
  if (disc) patch(disc.azimuth, disc.elevation, disc.radius, linear(disc.color))
  for (const range of ranges) {
    const height = heightOf(range), light = linear(range.color)
    for (let x = 0; x < columns; x++) {
      const top = height(azimuthOf(x))
      for (let y = Math.max(0, Math.floor((90 - top) / step) - 1); y < rows / 2; y++) {
        const cover = coverOf(top - elevationOf(y))
        if (cover > 0) put(x, y, light, cover)
      }
    }
  }
  // Landmarks stand upright on a plane that faces the middle of the world, so that straight lines are
  // straight. The left of that plane is where the azimuth grows
  const samples = [-0.375, -0.125, 0.125, 0.375], flat = (degrees: number) => Math.tan(degrees * RAD) / RAD
  for (const { azimuth, reach, height, color, at } of landmarks) {
    const light = linear(color)
    for (let x = 0; x < columns; x++) {
      const turn = wrap(azimuthOf(x) - azimuth)
      if (Math.abs(turn) > reach + 1) continue
      for (let y = Math.floor((90 - height - 2) / step); y < rows / 2; y++) {
        let inside = 0
        for (const dx of samples) {
          const a = turn - dx * step
          for (const dy of samples) {
            const e = elevationOf(y) - dy * step
            if (e >= 0 && at(-flat(a), flat(e) / Math.cos(a * RAD))) inside++
          }
        }
        if (inside) put(x, y, light, inside / samples.length ** 2)
      }
    }
  }
  return encodeExr(columns, rows, rgb)
}

// ---- landmarks ----

type Place = Pick<Landmark, 'azimuth' | 'color'>
const within = (value: number, from: number, to: number) => value >= from && value <= to

/** A slender tower with a gallery and a pointed roof. */
export const tower = (place: Place): Landmark => ({
  ...place, reach: 8, height: 40,
  at(x, y) {
    if (y <= 27) return Math.abs(x) <= 3.2
    return y <= 30.5 ? Math.abs(x) <= 5.2 : Math.abs(x) <= (4.4 * (41 - y)) / 10.5
  },
})

/** A round tree on a trunk. */
export const tree = (place: Place): Landmark => ({
  ...place, reach: 15, height: 33,
  at: (x, y) => (Math.abs(x) <= 1.6 && y <= 12) || (x / 12.5) ** 2 + ((y - 21) / 11.5) ** 2 <= 1,
})

/** A pyramid of five steps. */
export const pyramid = (place: Place): Landmark => ({
  ...place, reach: 23, height: 24,
  at: (x, y) => y < 23 && Math.abs(x) <= 21 - 4 * Math.floor(y / 4.6),
})

/** A bridge of three arches. */
export const arches = (place: Place): Landmark => ({
  ...place, reach: 24, height: 19,
  at(x, y) {
    if (!within(x, -22.5, 22.5) || y > 18) return false
    return ![-14, 0, 14].some((middle) => {
      const aside = Math.abs(x - middle)
      return aside <= 5 && (y <= 7.5 || aside ** 2 + (y - 7.5) ** 2 <= 25)
    })
  },
})

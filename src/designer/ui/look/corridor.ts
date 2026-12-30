// What a pattern looks like from inside a corridor: a small picture, computed ray by ray with the
// camera of the experiment (src/render/sceneContent.ts EXPERIMENT_PROJECTION: 75 degrees from top to
// bottom of a 16:9 display) and the textures laid as the renderer lays them, from each face's lower
// left corner as seen by who stands before it. The left wall starts its pattern beside the eye, the
// right wall at its far end.
//
// Every pixel is the mean light of what it covers, so bars that crowd together far ahead turn into
// their true grey instead of a shimmer; close by, where a pixel of the tile covers many of the picture,
// it goes over into its neighbours as the renderer's magnification does. On request the picture is
// blurred until a full-contrast grating at the limit of an animal's acuity is gone: what is left of the
// pattern is what that eye can tell apart. The blur is even in degrees, so it is wider at the picture's
// sides.
import type { Tile } from './tiles.ts'

interface CorridorView {
  tile: Tile
  /** Pixels of the picture. */
  width: number
  height: number
  /** cm */
  halfWidth: number
  wallHeight: number
  length: number
  eye: number
  /** Linear light of the floor and of what is seen over the walls. */
  floor: readonly number[]
  sky: readonly number[]
  /** Cycles per degree beyond which nothing is resolved; 0 for a sharp picture. */
  acuity?: number
}

/** The picture's focal length: half its width is what half a 16:9 display is wide. */
const FOCAL = 9 / 32 / Math.tan(37.5 * Math.PI / 180)
export const focalLength = (width: number): number => width * FOCAL

/** Where the horizon lies, from the top: a little above the middle, since the eye is below the middle of the walls. */
export const horizonAt = (height: number): number => height * 0.56

/** Column, from the middle of the picture, at which a point of a side wall `ahead` cm in front is seen. */
export const columnOf = (ahead: number, width: number, halfWidth: number): number => focalLength(width) * halfWidth / ahead

/** Standard deviation, degrees, of a blur that leaves a twentieth of a grating's contrast at a frequency. */
const blurFor = (cyclesPerDegree: number): number => Math.sqrt(-2 * Math.log(0.05)) / (2 * Math.PI * cyclesPerDegree)

/** The picture in linear light, rows from the top. */
export function drawCorridor(view: CorridorView): Float32Array {
  const { tile, width, height, halfWidth, wallHeight, length, eye, floor, sky } = view
  const out = new Float32Array(3 * width * height)
  const focal = focalLength(width), middle = width / 2, horizon = horizonAt(height)
  const { width: w, height: h, light, period } = tile

  // Sums along the tile's rows and up it, so that the light of any part of a wall is a few lookups
  const line = w + 1
  const sums = [0, 1, 2].map((c) => {
    const table = new Float64Array(line * (h + 1))
    for (let y = 0; y < h; y++) {
      let row = 0
      for (let x = 0; x < w; x++) {
        row += light[3 * (y * w + x) + c]!
        table[(y + 1) * line + x + 1] = table[y * line + x + 1]! + row
      }
    }
    return table
  })
  /** For one column of the picture: the sum over its stretch of the tile, from the foot up to each row. */
  const strip = [0, 1, 2].map(() => new Float64Array(h + 1))
  const takeStrip = (u0: number, u1: number) => {
    const [t0, t1] = [Math.floor(u0 / w), Math.floor(u1 / w)]
    const [x0, x1] = [Math.min(w - 1, Math.floor(u0 - t0 * w)), Math.min(w - 1, Math.floor(u1 - t1 * w))]
    const [f0, f1] = [u0 - t0 * w - x0, u1 - t1 * w - x1]
    for (let c = 0; c < 3; c++) {
      const table = sums[c]!, into = strip[c]!
      for (let y = 0, at = 0; y <= h; y++, at += line) {
        const upTo1 = table[at + x1]! * (1 - f1) + table[at + x1 + 1]! * f1
        const upTo0 = table[at + x0]! * (1 - f0) + table[at + x0 + 1]! * f0
        into[y] = (t1 - t0) * table[at + w]! + upTo1 - upTo0
      }
    }
  }
  const upTo = (into: Float64Array, v: number) => {
    const turns = Math.floor(v / h), rest = v - turns * h, y = Math.min(h - 1, Math.floor(rest))
    return turns * into[h]! + into[y]! + (into[y + 1]! - into[y]!) * (rest - y)
  }

  for (let px = 0; px < width; px++) {
    const from = Math.abs(px - middle), to = Math.abs(px + 1 - middle)
    const [inner, outer] = [Math.max(1e-3, Math.min(from, to)), Math.max(from, to)]
    // What of the walls this column covers, from its outer to its inner edge
    const near = focal * halfWidth / outer, far = Math.min(length, focal * halfWidth / inner)
    const wall = near < length
    const ahead = wall ? 2 / (1 / near + 1 / far) : length
    const left = px + 0.5 < middle
    const perCm = w / period[0]
    let [u0, u1] = left ? [near * perCm, far * perCm] : [(length - far) * perCm, (length - near) * perCm]
    if (u1 - u0 < 1) [u0, u1] = [(u0 + u1 - 1) / 2, (u0 + u1 + 1) / 2]
    if (wall) takeStrip(u0, u1)
    const tall = ahead / focal, rowsPerCm = h / period[1]
    // The height on the wall at a row's upper edge
    let top = eye + horizon * tall
    for (let py = 0; py < height; py++) {
      const at = 3 * (py * width + px)
      const bottom = top - tall
      const [y0, y1] = [Math.max(0, bottom), Math.min(wallHeight, top)]
      const onWall = wall && y1 > y0 ? (y1 - y0) / tall : 0
      if (onWall > 0) {
        let [v0, v1] = [y0 * rowsPerCm, y1 * rowsPerCm]
        if (v1 - v0 < 1) [v0, v1] = [(v0 + v1 - 1) / 2, (v0 + v1 + 1) / 2]
        const area = (u1 - u0) * (v1 - v0)
        for (let c = 0; c < 3; c++) out[at + c] = onWall * (upTo(strip[c]!, v1) - upTo(strip[c]!, v0)) / area
      }
      // Beside the walls: floor below the horizon as far as the corridor goes, else what is over it
      if (onWall < 1) {
        const under = py + 0.5 - horizon
        const plain = under > 0 && focal * eye / under <= length ? floor : sky
        for (let c = 0; c < 3; c++) out[at + c]! += (1 - onWall) * plain[c]!
      }
      top = bottom
    }
  }
  return view.acuity ? blurred(out, width, height, blurFor(view.acuity) * Math.PI / 180 * focal, focal) : out
}

/** Weights of a normal distribution, of a width in pixels, that add up to one. */
function bell(sigma: number): Float32Array {
  const reach = Math.ceil(3 * sigma)
  const weights = Float32Array.from({ length: 2 * reach + 1 }, (_, i) => Math.exp(-((i - reach) ** 2) / (2 * sigma * sigma)))
  const sum = weights.reduce((a, b) => a + b, 0)
  return weights.map(v => v / sum)
}

/** Blurs by the same angle everywhere: `sigma` pixels in the middle, more where a pixel is less of a degree. */
function blurred(light: Float32Array, width: number, height: number, sigma: number, focal: number): Float32Array {
  // A step along the picture is 1 + X^2 times as long as in the middle, a step up it the root of that
  const spread = (x: number) => 1 + ((x + 0.5 - width / 2) / focal) ** 2
  const within = (value: number, size: number) => Math.max(0, Math.min(size - 1, value))
  const pass = (source: Float32Array, widthAt: (x: number) => number, isUp: boolean): Float32Array => {
    const out = new Float32Array(source.length)
    for (let x = 0; x < width; x++) {
      const weights = bell(widthAt(x)), reach = (weights.length - 1) / 2
      for (let y = 0; y < height; y++) {
        const at = 3 * (y * width + x)
        for (let k = -reach; k <= reach; k++) {
          const from = 3 * (isUp ? within(y + k, height) * width + x : y * width + within(x + k, width))
          const weight = weights[k + reach]!
          for (let c = 0; c < 3; c++) out[at + c]! += weight * source[from + c]!
        }
      }
    }
    return out
  }
  return pass(pass(light, x => sigma * spread(x), false), x => sigma * Math.sqrt(spread(x)), true)
}

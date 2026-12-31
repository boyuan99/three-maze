// Skies drawn from a description: a plain gradient with things at chosen directions around the
// horizon, for experiments in which the animal finds its way by distant cues. A photograph gives
// many directions at once; here an author says which there are: one white card, four different
// landmarks, a skyline, or none at all.
//
// The picture is an equirectangular panorama. Directions are given like headings in an experiment
// file (ADR-0005 F3): 0 straight ahead at heading 0 (-z), positive to the left. three.js puts -z at a
// quarter of the picture's width and turns right along it (equirectUv in its shaders).
import type { Color } from '../../experiment/types.ts'
import { lightOf as linear } from '../generators/color.ts'
import { createRandom } from '../generators/random.ts'

export const CUE_SHAPES = ['card', 'disc', 'ring', 'cross', 'triangle', 'bars', 'steps'] as const
export type CueShape = (typeof CUE_SHAPES)[number]

export interface SkyCue {
  shape: CueShape
  /** Direction of its middle, degrees: 0 ahead, 90 to the left. */
  azimuth: number
  /** Height of its middle above the horizon, degrees. */
  elevation: number
  /** Size as seen from the middle of the world, degrees, under 150. */
  width: number
  height: number
  color: Color
}

export interface CueSky {
  /** Colours straight up, just above the horizon, just below it, and straight down. */
  zenith: Color
  horizon: Color
  ground: Color
  nadir: Color
  cues: SkyCue[]
  /** A ridge around the horizon: the same seed always gives the same mountains. */
  skyline?: { seed: number, height: number, color: Color, /** a second, paler ridge behind it */ far?: Color } | null
  /** Dots spread evenly over the sphere: they give flow when the animal turns, but no direction. */
  stars?: { seed: number, count: number, size: number, color: Color, everywhere: boolean } | null
}

const RAD = Math.PI / 180

/** An angle in [-180, 180). */
export const wrapAngle = (degrees: number): number => degrees - 360 * Math.floor((degrees + 180) / 360)

/** Whether a shape covers a point of its plane, both axes from -1 to 1, y up. */
const COVERS: Record<CueShape, (x: number, y: number) => boolean> = {
  card: () => true,
  disc: (x, y) => x * x + y * y <= 1,
  ring: (x, y) => { const r = x * x + y * y; return r <= 1 && r >= 0.36 },
  cross: (x, y) => Math.abs(x) <= 0.34 || Math.abs(y) <= 0.34,
  triangle: (x, y) => Math.abs(x) <= (1 - y) / 2,
  bars: x => Math.floor((x + 1) * 2.5) % 2 === 0,
  steps: (x, y) => y <= -1 + 0.5 * Math.ceil((x + 1) * 2),
}

/** The picture while it is drawn: the directions its columns and rows show, degrees, and paint for its pixels. */
interface Sphere {
  width: number
  height: number
  /** Degrees from one row to the next. */
  step: number
  azimuthOf(x: number): number
  elevationOf(y: number): number
  /** Lays linear light over a share of a pixel. */
  lay(x: number, y: number, light: readonly number[], share: number): void
}

/** The share of a pixel that lies within an edge, by how many pixels its middle does. */
const shareWithin = (pixels: number) => Math.max(0, Math.min(1, pixels + 0.5))

/** The picture's linear RGB, rows from the top. */
export function drawSky(sky: CueSky, width: number, height: number): Float32Array {
  const rgb = new Float32Array(width * height * 3), step = 180 / height
  const sphere: Sphere = {
    width, height, step,
    azimuthOf: x => wrapAngle(90 - (x + 0.5) / width * 360),
    elevationOf: y => 90 - (y + 0.5) * step,
    lay(x, y, light, share) {
      if (!(share > 0)) return
      const at = 3 * (y * width + x)
      for (let c = 0; c < 3; c++) rgb[at + c] = rgb[at + c]! * (1 - share) + light[c]! * share
    },
  }

  for (let y = 0; y < height; y++) {
    const elevation = sphere.elevationOf(y)
    const [from, to] = elevation >= 0 ? [linear(sky.horizon), linear(sky.zenith)] : [linear(sky.ground), linear(sky.nadir)]
    // Steeper near the horizon, as a real sky is
    const t = Math.min(1, Math.abs(elevation) / 90) ** 0.6
    const light = from.map((v, c) => v + (to[c]! - v) * t)
    for (let x = 0; x < width; x++) rgb.set(light, 3 * (y * width + x))
  }
  if (sky.stars) drawStars(sphere, sky.stars)
  if (sky.skyline) {
    const { seed, height: top, color, far } = sky.skyline
    if (far) drawRidge(sphere, seed + 1, top * 1.35, far)
    drawRidge(sphere, seed, top, color)
  }
  for (const cue of sky.cues) drawCue(sphere, cue)
  return rgb
}

function drawStars(sphere: Sphere, { seed, count, size, color, everywhere }: NonNullable<CueSky['stars']>): void {
  const { width, height, step, azimuthOf, elevationOf, lay } = sphere, random = createRandom(seed).fraction, light = linear(color)
  for (let i = 0; i < count; i++) {
    // Even over the sphere: the sine of the elevation is uniform
    const elevation = Math.asin(everywhere ? 2 * random() - 1 : random()) / RAD
    const azimuth = 360 * random() - 180
    const radius = size / 2 * (0.7 + 0.6 * random())
    const row = (90 - elevation) / step, rows = Math.ceil(radius / step) + 1
    const middle = Math.round((90 - azimuth) / 360 * width)
    // One close to the horizon ends there: the ground lies before the stars
    const last = Math.min((everywhere ? height : height / 2) - 1, Math.ceil(row + rows))
    for (let y = Math.max(0, Math.floor(row - rows)); y <= last; y++) {
      const e = elevationOf(y)
      const reach = Math.min(width / 2, Math.ceil(radius / Math.max(0.02, Math.cos(e * RAD)) / step) + 1)
      for (let k = -reach; k <= reach; k++) {
        const x = ((middle + k) % width + width) % width
        const cos = Math.sin(e * RAD) * Math.sin(elevation * RAD)
          + Math.cos(e * RAD) * Math.cos(elevation * RAD) * Math.cos((azimuthOf(x) - azimuth) * RAD)
        const distance = Math.acos(Math.min(1, cos)) / RAD
        lay(x, y, light, shareWithin((radius - distance) / step))
      }
    }
  }
}

/** Mountains from the horizon up to `top` degrees. Their edge is a sum of waves with whole numbers of turns. */
function drawRidge({ width, height, step, azimuthOf, elevationOf, lay }: Sphere, seed: number, top: number, color: Color): void {
  const random = createRandom(seed).fraction, light = linear(color)
  const waves = [2, 3, 5, 7, 11, 17, 29, 47].map((turns, i) => ({ turns, phase: random() * 360, size: 0.75 ** i * (0.6 + 0.8 * random()) }))
  const total = waves.reduce((sum, w) => sum + w.size, 0)
  for (let x = 0; x < width; x++) {
    const azimuth = azimuthOf(x)
    const sum = waves.reduce((all, w) => all + w.size * (1 - Math.abs(Math.sin((azimuth * w.turns / 2 + w.phase) * RAD))), 0)
    const edge = top * (0.12 + 0.88 * (sum / total) ** 1.5)
    for (let y = Math.max(0, Math.floor((90 - edge) / step) - 1); y < height / 2; y++) {
      lay(x, y, light, shareWithin((edge - elevationOf(y)) / step))
    }
  }
}

/** A landmark on an upright plane that faces the middle of the world, so that a square looks square. */
function drawCue({ width, height, step, azimuthOf, elevationOf, lay }: Sphere, cue: SkyCue): void {
  const halfOf = (size: number) => Math.tan(Math.min(150, size) / 2 * RAD)
  const across = halfOf(cue.width), up = halfOf(cue.height), lift = Math.tan(cue.elevation * RAD)
  const light = linear(cue.color), covers = COVERS[cue.shape]
  const samples = [-0.375, -0.125, 0.125, 0.375]
  for (let x = 0; x < width; x++) {
    const turn = wrapAngle(azimuthOf(x) - cue.azimuth)
    if (Math.abs(turn) > cue.width / 2 + 1) continue
    for (let y = 0; y < height; y++) {
      const elevation = elevationOf(y), middle = (Math.tan(elevation * RAD) / Math.cos(turn * RAD) - lift) / up
      if (!(Math.abs(middle) < 1.2)) continue // clear of it
      let inside = 0
      for (const dx of samples) {
        for (const dy of samples) {
          const a = (turn - dx * step) * RAD
          const e = (elevation - dy * step) * RAD
          // The left of the plane is where the azimuth grows
          const px = -Math.tan(a) / across
          const py = (Math.tan(e) / Math.cos(a) - lift) / up
          if (Math.abs(px) <= 1 && Math.abs(py) <= 1 && covers(px, py)) inside++
        }
      }
      lay(x, y, light, inside / samples.length ** 2)
    }
  }
}

interface CueSkyPreset {
  id: string
  title: string
  note: string
  sky: CueSky
}

const GREY = { zenith: '#8a8a88', horizon: '#a9a8a5', ground: '#6b6a67', nadir: '#4a4947' }
const cue = (shape: CueShape, azimuth: number, color: Color, size: [number, number] = [26, 26], elevation = 16): SkyCue =>
  ({ shape, azimuth, elevation, width: size[0], height: size[1], color })

/** Starting points; every value can be changed in the designer. */
export const CUE_SKIES: readonly CueSkyPreset[] = [
  { id: 'even-grey', title: 'Even grey', note: 'No direction cue at all: the control condition.', sky: { ...GREY, cues: [] } },
  { id: 'cue-card', title: 'One cue card', note: 'A white card over 90 degrees ahead: the classic polarising cue.', sky: { ...GREY, cues: [cue('card', 0, '#f4f3ef', [90, 44], 20)] } },
  {
    id: 'four-landmarks', title: 'Four landmarks', note: 'Bars ahead, a disc to the left, a cross behind, a triangle to the right.',
    sky: { ...GREY, cues: [cue('bars', 0, '#141413'), cue('disc', 90, '#141413'), cue('cross', 180, '#141413'), cue('triangle', -90, '#141413')] },
  },
  {
    id: 'two-colours', title: 'Two sides', note: 'A dark disc to the left, light bars to the right: only these sides differ.',
    sky: { ...GREY, cues: [cue('disc', 90, '#1c1c1a', [40, 40], 20), cue('bars', -90, '#f4f3ef', [40, 40], 20)] },
  },
  {
    id: 'skyline-day', title: 'Skyline by day', note: 'Two ridges of mountains, different in every direction.',
    sky: { zenith: '#5d87b0', horizon: '#dfe6e6', ground: '#8d8a7c', nadir: '#5f5c50', cues: [], skyline: { seed: 4, height: 15, color: '#4a5a55', far: '#93a5ab' } },
  },
  {
    id: 'skyline-dusk', title: 'Skyline at dusk', note: 'The same ridges against an evening sky, for a second context.',
    sky: { zenith: '#2b2f55', horizon: '#e0956b', ground: '#3a2f35', nadir: '#211b22', cues: [], skyline: { seed: 4, height: 15, color: '#241f2c', far: '#6b4a57' } },
  },
  {
    id: 'stars', title: 'Star field', note: 'Dots all around on black: strong flow when turning, no landmark.',
    sky: { zenith: '#000000', horizon: '#000000', ground: '#000000', nadir: '#000000', cues: [], stars: { seed: 11, count: 900, size: 1.6, color: '#ffffff', everywhere: true } },
  },
  {
    id: 'night-steps', title: 'Tower at night', note: 'A dim sky with stars and one stepped tower ahead.',
    sky: {
      zenith: '#0b0e16', horizon: '#1d2433', ground: '#0d0f14', nadir: '#050608', cues: [cue('steps', 0, '#8f9bb0', [34, 40], 19)],
      stars: { seed: 5, count: 420, size: 0.7, color: '#cdd6e6', everywhere: false },
    },
  },
  {
    id: 'horizon', title: 'Horizon only', note: 'Light above, dark below: a level line all around, and no direction.',
    sky: { zenith: '#c6c9cb', horizon: '#dbdcda', ground: '#3d3c39', nadir: '#2b2a28', cues: [] },
  },
  {
    id: 'two-cards', title: 'Two cards', note: 'A wide card to the left, a narrow one to the right: only their size differs.',
    sky: { ...GREY, cues: [cue('card', 55, '#f4f3ef', [64, 40], 20), cue('card', -55, '#f4f3ef', [20, 40], 20)] },
  },
  {
    id: 'card-and-cross', title: 'Card and cross', note: 'A white card ahead, a dark cross to the left: any turn of the sky shows.',
    sky: { ...GREY, cues: [cue('card', 0, '#f4f3ef', [50, 40], 20), cue('cross', 90, '#141413', [34, 34], 20)] },
  },
  {
    id: 'eight-landmarks', title: 'Eight landmarks', note: 'A different figure every 45 degrees, dark and light in turn.',
    sky: {
      ...GREY,
      cues: [
        cue('bars', 0, '#141413'), cue('card', 45, '#f4f3ef', [9, 34], 18), cue('disc', 90, '#141413'), cue('steps', 135, '#f4f3ef'),
        cue('cross', 180, '#141413'), cue('ring', -135, '#f4f3ef'), cue('triangle', -90, '#141413'), cue('card', -45, '#f4f3ef', [28, 13], 11),
      ],
    },
  },
  {
    // Three bars and the two gaps between them fill 25 of the 30 degrees that each of the twelve has:
    // with the gap to the next, 36 bars of 5 degrees stand 5 degrees apart
    id: 'striped-horizon', title: 'Striped horizon', note: '36 bars all around: strong flow when turning, the same in every direction.',
    sky: {
      zenith: '#cfcfcc', horizon: '#cfcfcc', ground: '#6b6a67', nadir: '#4a4947',
      cues: Array.from({ length: 12 }, (_, i) => cue('bars', wrapAngle(30 * i), '#141413', [25, 36], 18)),
    },
  },
  {
    id: 'lamp', title: 'One lamp', note: 'A single light ahead in a dark room: one bright cue and nothing else.',
    sky: { zenith: '#060606', horizon: '#0b0a0a', ground: '#141210', nadir: '#0c0b0a', cues: [cue('disc', 0, '#fff0d2', [14, 14], 28)] },
  },
]

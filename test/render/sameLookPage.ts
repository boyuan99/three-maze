// An experiment of v0.3 beside the ready-made design that is made of it (tools/gallery/designs/_v03.ts): the stimulus
// window of the one and the scene of a session of the other, as large as the window, one over the other. The animal is
// put to the same places in both, with its eye at the same height, and the pictures are compared. sameLook.mjs opens
// this page with ?maze=<name of the maze>&id=<id of the design>, and waits for window.result.
import { loadPublicMaze } from '../../src/render/index.ts'
import { openV0Stimulus } from './v0Stimulus.ts'
import { openV1Stimulus } from './v1Stimulus.ts'

/** Of an animal on the ball of v0.3, whose middle is so far above its feet, cm */
const MIDDLE = 0.5
/** The values of two neighbours on a flat surface are not farther apart than this, of 255: what differs more is not the same */
const SAME = 2

export interface Look {
  where: string
  /** Whether the animal is past an open edge, where it sees the sides of the floor */
  isPastEdge: boolean
  /** Of 255, over the three colours of all pixels: the largest difference, and the mean one */
  most: number
  mean: number
  /** Of the pixels, %: those of which a colour is off by more than 2 and by more than 8 of 255 */
  over2: number
  over8: number
  /**
   * Of the pixels, %: those off by more than 2 that are not along an edge. Along one the new picture has a value between
   * those that the old one has there, within 1 pixel, or within 2 past an open edge
   */
  odd: number
  /** Of the pixels, %, those that are not black */
  lit: number
}
export interface SameLookResult {
  maze: string
  error?: string
  size?: number[]
  /** The graphics card that drew them */
  webgl?: string
  looks?: Look[]
  /** With ?pictures, by the places: the old one, the new one, where they differ (8 times as strong), and by how much */
  pictures?: Record<string, string>
}

/** x and z, cm, and the heading, radians to the left; for an animal that falls also how high its middle is, cm */
type Place = [where: string, x: number, z: number, heading: number, height?: number]

const LEFT = Math.PI / 2, BACK = Math.PI
const START: Place[] = [['start', 0, 0, 0], ['start, back', 0, 0, BACK], ['start, left', 0, 0, LEFT], ['start, right', 0, 0, -LEFT]]

/** In a hallway whose walls are `side` cm from its middle */
const walled = (side: number): Place[] => [
  ...START,
  ['wall, close', 0.6 - side, -10, LEFT], ['along the left wall', 0.6 - side, -20, 0.06], ['along the right wall, back', side - 0.6, 12, BACK - 0.1],
  ['askew', side / 2, -30, 0.6], ['askew, back', -side / 2, 40, 2.5], ['the whole length', 0, 69, 0], ['before the line', 0, -66, 0],
  ['at the line', 0, -70.2, 0], ['over the line', side / 3, -72, 1.2], ['behind a lamp', 1, -48, 2.9], ['blue end', 0, -97, 0],
  ['blue end, back', 0, -99, BACK], ['in the corner', 0.7 - side, -99.2, 0.75], ['the other corner', side - 0.7, 99.2, BACK + 0.75], ['the other end', 2, 93, 3]
]

const PLACES: Record<string, Place[]> = {
  Hallway01: walled(10),
  Hallway04: walled(20),
  Hallway02: [
    ...START,
    ['at the edge', -19.6, -10, LEFT], ['along the left edge', -19.6, -20, 0.06], ['along the right edge, back', 19.6, 12, BACK - 0.1],
    ['askew', 10, -30, 0.6], ['askew, back', -10, 40, 2.5], ['against the sun', 0, 30, BACK + 2.36], ['before the line', 0, -66, 0],
    ['over the line', 5, -72, 1.2], ['blue end', 0, -97, 0], ['blue end, back', 0, -99, BACK], ['in the corner', -19.4, -99.2, 0.75],
    ['half over the edge', 20.4, 20, 0.05], ['half over the edge, askew', -20.4, 0, -0.9],
    ['falls, off the floor', 21.5, -20, -LEFT, -3], ['falls, along the edge', 20.6, 30, 0.02, -2], ['falls, askew to the edge', 21, -10, 1, -3.2],
    ['falls, sees the side', 24, 10, LEFT, -4], ['falls, under the floor', -23, -40, 0.3, -12], ['falls, far under it', -20.6, 0, 3, -30], ['falls, deep', 25, 0, 1.2, -60]
  ],
  LCorridor: [
    ...START,
    ['wall, close', -9.4, -10, LEFT], ['along the left wall', -9.4, -20, 0.06], ['along the right wall, back', 9.4, -5, BACK - 0.1],
    ['before the pillar', 4, -26, 0], ['pillar, close', 4, -27.4, 0.5], ['behind the pillar', 4, -33, BACK], ['beside the pillar', 0.5, -30, -LEFT],
    ['before the corner', 0, -52, 0], ['in the corner', -4, -70, -LEFT], ['in the corner, back', -8, -78, BACK - 0.3], ['past the corner', 12, -62, 0.8],
    ['second arm', 30, -70, -LEFT], ['before the water', 50, -66, -1.4], ['at the end', 69, -70, -LEFT], ['at the end, back', 68, -75, LEFT]
  ]
}

const offAt = (a: Uint8Array, b: Uint8Array, i: number) =>
  Math.max(Math.abs(a[i]! - b[i]!), Math.abs(a[i + 1]! - b[i + 1]!), Math.abs(a[i + 2]! - b[i + 2]!))

/** Whether every colour of the new picture is one that the old one has within `reach` pixels, or lies between two of them */
function isAlongEdge(old: Uint8Array, now: Uint8Array, i: number, width: number, reach: number): boolean {
  return [0, 1, 2].every((c) => {
    let least = 255, most = 0
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const value = old[i + 4 * (dy * width + dx) + c]
        if (value === undefined) continue // above or below the picture
        if (value < least) least = value
        if (value > most) most = value
      }
    }
    return now[i + c]! >= least - SAME && now[i + c]! <= most + SAME
  })
}

function compare(old: Uint8Array, now: Uint8Array, width: number, reach: number): Omit<Look, 'where' | 'isPastEdge'> {
  let most = 0, sum = 0, over2 = 0, over8 = 0, odd = 0, lit = 0
  for (let i = 0; i < old.length; i += 4) {
    if (old[i]! + old[i + 1]! + old[i + 2]!) lit++
    const off = offAt(old, now, i)
    if (!off) continue
    sum += Math.abs(old[i]! - now[i]!) + Math.abs(old[i + 1]! - now[i + 1]!) + Math.abs(old[i + 2]! - now[i + 2]!)
    if (off > most) most = off
    if (off > SAME) {
      over2++
      if (!isAlongEdge(old, now, i, width, reach)) odd++
    }
    if (off > 8) over8++
  }
  const pixels = old.length / 4, share = (count: number) => 100 * count / pixels
  return { most, mean: sum / pixels / 3, over2: share(over2), over8: share(over8), odd: share(odd), lit: share(lit) }
}

/** The two pictures and their difference in one, each half as wide and high */
async function sideBySide(old: Uint8Array, now: Uint8Array, width: number, height: number): Promise<string> {
  const all = new OffscreenCanvas(width, height), context = all.getContext('2d')!
  const show = (column: number, row: number, valueAt: (i: number, c: number) => number) => {
    const one = new OffscreenCanvas(width, height), image = new ImageData(width, height)
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const from = 4 * ((height - 1 - y) * width + x), to = 4 * (y * width + x) // WebGL begins at the bottom
        for (let c = 0; c < 3; c++) image.data[to + c] = valueAt(from, c)
        image.data[to + 3] = 255
      }
    }
    one.getContext('2d')!.putImageData(image, 0, 0)
    context.drawImage(one, column * width / 2, row * height / 2, width / 2, height / 2)
  }
  show(0, 0, (i, c) => old[i + c]!)
  show(1, 0, (i, c) => now[i + c]!)
  show(0, 1, (i, c) => 8 * Math.abs(old[i + c]! - now[i + c]!))
  show(1, 1, (i) => {
    const off = offAt(old, now, i)
    return off > 8 ? 255 : off > SAME ? 140 : off ? 50 : 0
  })
  const reader = new FileReader(), blob = await all.convertToBlob({ type: 'image/webp', quality: 0.9 })
  return new Promise((resolve) => {
    reader.onload = () => resolve(reader.result as string)
    reader.readAsDataURL(blob)
  })
}

async function run(maze: string, id: string, wantsPictures: boolean): Promise<SameLookResult> {
  const v0 = await openV0Stimulus(await loadPublicMaze(maze))
  const v1 = await openV1Stimulus(`experiments/${id}/${id}.experiment.json`)
  const { width, height } = v0.canvas, looks: Look[] = [], pictures: Record<string, string> = {}
  let time = 0
  for (const [where, x, z, heading, middle] of PLACES[maze]!) {
    const { position, pixels } = await v0.put([x, z, heading], middle), isPastEdge = maze === 'Hallway02' && Math.abs(x) > 20
    // In v0.3 the ball sinks into the floor a little; here both eyes are as high as that of v0.3 is just then
    const now = await v1.at({ x: position.x, y: position.y - MIDDLE, z: position.z, heading: position.theta }, time += 1000)
    looks.push({ where, isPastEdge, ...compare(pixels, now, width, isPastEdge ? 2 : 1) })
    if (wantsPictures) pictures[where.replaceAll(/\W+/g, '-')] = await sideBySide(pixels, now, width, height)
  }
  const gl = v0.canvas.getContext('webgl2')!, webgl = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info')!.UNMASKED_RENDERER_WEBGL) as string
  return { maze, size: [width, height, v1.canvas.width, v1.canvas.height], webgl, looks, pictures }
}

const address = new URLSearchParams(location.search), maze = address.get('maze')!
Object.assign(window, {
  result: run(maze, address.get('id')!, address.has('pictures')).catch((error): SameLookResult => ({ maze, error: String(error?.stack ?? error) }))
})

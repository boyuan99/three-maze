// What the control window shows of a maze beside the page of the stimulus window itself
// (src/scenes/serial/PythonCustomScene.vue), in a window of the live view's size: the live view
// (src/console/liveView.ts), the look round a maze (src/console/look.ts) and the preview of the lists
// (src/thumbnails.ts). This page plays the backend: it puts the animal somewhere, reads the stimulus's pixels in
// the frame that reports the position, gives the view that position and compares its picture. The stimulus itself
// is compared with a small picture that is kept in the repository (test/render/pictures). test/render/liveView.mjs
// opens it, for each maze with ?maze=<name>, and waits for window.liveViewResult.
import { createPinia } from 'pinia'
import { createApp, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import type { V0Object, V0SceneConfig } from '../../src/compat/v0/index.ts'
import { createLiveView } from '../../src/console/liveView.ts'
import { createLook } from '../../src/console/look.ts'
import { previewMaze } from '../../src/console/preview.ts'
import { loadPublicMaze } from '../../src/render/index.ts'
import PythonCustomScene from '../../src/scenes/serial/PythonCustomScene.vue'
import { generatePreviews } from '../../src/thumbnails.ts'
import { run as runDesign } from './designViewPage.ts'
import type { DesignViewResult } from './designViewPage.ts'
import { compare, frame, pixelsOf, readRenderer, sleep } from './pixels.ts'
import type { Comparison } from './pixels.ts'

/** From a picture that is kept: how far the colour of a cell of CELL x CELL pixels is off at most, and all on average, of 255 */
interface FromKept { most: number, mean: number }
interface LiveViewResult {
  maze: string
  error?: string
  size?: [number, number]
  /** What the view covers of the page, whose element for it is 320 px wide */
  shown?: [number, number]
  /** At each of PLACES */
  places?: Comparison[]
  words?: string
  /** Whether closing the view gave its context back */
  isReleased?: boolean
  /** The stimulus at the start: its cells as a PNG data URL, and how far it, and the preview, are from the kept picture */
  small?: string
  stimulus?: FromKept
  preview?: FromKept
  /** The look at the start beside the stimulus there; and how much of the edge of the look from outside is not black, % */
  look?: Comparison
  edge?: number
  lookIsReleased?: boolean
  /** SHADOWS only: a view of the maze without them; one whose context was lost and restored, and its words meanwhile */
  withoutShadows?: Comparison
  restored?: Comparison
  wordsWhenLost?: string
}
declare global {
  interface Window { liveViewResult?: Promise<LiveViewResult | DesignViewResult> }
}

/** Where the animal is put: x, z and heading. Up and down the corridors, and beside them it falls */
const PLACES = [[0, 0, 0], [3, -30, 0.6], [-4, 25, Math.PI - 0.4], [2, -62, -0.9], [0, 5, Math.PI / 2]] as const

/** The name of a made-up maze with what the shipped ones lack: shadows that one can see, turned and round objects */
const SHADOWS = 'shadows'
function shadowMaze(castShadow = true): V0SceneConfig {
  const object = (geometry: V0Object['geometry'], x: number, y: number, z: number, more: Partial<V0Object> = {}): V0Object =>
    ({ geometry, position: { x, y, z }, castShadow, receiveShadow: true, ...more })
  return {
    name: SHADOWS,
    lights: [
      { type: 'ambient', color: 0xffffff, intensity: 0.4 },
      { type: 'directional', color: 0xffeedd, intensity: 2, position: { x: 3, y: 6, z: 4 }, castShadow },
      { type: 'point', color: 0xffffff, intensity: 400, position: { x: 2, y: 9, z: -25 }, castShadow }
    ],
    objects: [
      object({ type: 'box', width: 60, height: 1, depth: 160 }, 0, -0.5, 0, {
        physics: { enabled: true }, material: { map: '/assets/Chess_Pattern.jpg', repeat: { x: 2, y: 5 } }
      }),
      object({ type: 'box', width: 3, height: 6, depth: 1 }, 5, 3, -20, {
        rotation: { x: 0.2, y: 0.9, z: 0 }, material: { color: 0x3060c0 }
      }),
      object({ type: 'cylinder', radiusTop: 1, radiusBottom: 2, height: 8 }, -5, 4, -32, {
        material: { color: 0xc03030, metalness: 0.3, roughness: 0.4 }
      }),
      object({ type: 'sphere', radius: 1, segments: 24 }, 1, 1.5, -4, { material: { color: 0x30c050 } }),
      object({ type: 'box', width: 1, height: 1, depth: 1 }, -2, 0.5, -3)
    ]
  }
}

interface Message { type: string, data: Record<string, number>, requestId?: string }
interface Position { x: number, y: number, z: number, theta: number }

/** The stimulus window's page, with this page as its backend */
async function openStimulus(maze: V0SceneConfig) {
  const sent: Message[] = []
  let receive = (_message: { type: string, data: object, requestId?: string }) => {}
  window.WebSocket = class {
    readyState = 1
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    constructor() {
      receive = message => this.onmessage?.({ data: JSON.stringify(message) })
      setTimeout(() => this.onopen?.(), 0)
    }
    send(text: string) {
      const message = JSON.parse(text) as Message
      sent.push(message)
      if (message.type === 'connect') setTimeout(() => receive({ type: 'connected', data: { blank: false } }), 0)
      // It answers the backend only while its own experiment runs
      if (message.type === 'experiment_register') {
        setTimeout(() => receive({ type: 'experiment_registered', requestId: message.requestId, data: { state: {} } }), 0)
      }
    }
    close() {}
  } as unknown as typeof WebSocket
  const getSceneConfig = async () => ({ config: structuredClone(maze), experimentFile: 'room_experiment.py' })
  Object.assign(window, { electron: { getSceneConfig, getWsPort: async () => 8765 } })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:id', component: PythonCustomScene }] })
  await router.push('/serial_custom_test')
  createApp({ render: () => h(RouterView) }).use(createPinia()).use(router).mount('#stimulus')
  while (!sent.some(({ type }) => type === 'experiment_start')) await sleep(20)
  const canvas = document.querySelector<HTMLCanvasElement>('#stimulus canvas')!, gl = canvas.getContext('webgl2')!
  let seq = 0
  /** The position that the page reports, and what it shows in that frame */
  async function look() {
    receive({ type: 'serial_data', data: { seq: ++seq, velocity: { x: 0, y: null, z: 0 }, deltaTheta: 0 } })
    for (;;) {
      await frame() // after the page's own callback, before the picture is shown and the buffer cleared
      const report = sent.find(({ type, data }) => type === 'position_update' && data.seq === seq)
      if (report) return { position: report.data as unknown as Position, pixels: pixelsOf(canvas, gl) }
    }
  }
  return {
    canvas,
    look,
    /** Puts the animal somewhere, and looks */
    async put([x, z, theta]: readonly [number, number, number]) {
      receive({ type: 'position_confirm', data: { action: 'set', x, y: 0.5, z, theta } })
      await frame()
      await frame()
      return look()
    }
  }
}

function openView(maze: V0SceneConfig, aspect: number) {
  let last: Uint8Array | null = null
  const Read = readRenderer(pixels => { last = pixels })
  const view = createLiveView(document.getElementById('view')!, { maze, aspect, WebGLRenderer: Read })
  const canvas = document.querySelector<HTMLCanvasElement>('#view .live-view:last-child canvas')!
  return {
    view, canvas,
    /** The picture of a position */
    async show({ x, y, z, theta }: Position): Promise<Uint8Array> {
      last = null
      const t = Date.now()
      view.addPositions([[t, x, z, y, theta, 1]])
      while (!last || Date.now() < t + 300) {
        if (Date.now() > t + 10_000) throw new Error(`the view drew nothing; it says '${view.state.words}'`)
        await sleep(20)
      }
      return last
    }
  }
}

// --- The small pictures that are kept ---

/** Of the picture, px: what other graphics cards make of an edge or of an image evens out in it */
const CELL = 10

/** The colours of the cells, from the top left: a small picture */
function cellsOf(pixels: Uint8Array, width: number, height: number): ImageData {
  const small = new ImageData(width / CELL, height / CELL), sums = new Float64Array(small.data.length)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cell = 4 * (Math.floor((height - 1 - y) / CELL) * small.width + Math.floor(x / CELL)) // WebGL begins at the bottom
      for (let c = 0; c < 4; c++) sums[cell + c]! += pixels[4 * (y * width + x) + c]!
    }
  }
  small.data.set(sums.map(sum => Math.round(sum / CELL ** 2)))
  return small
}

async function imageOf(url: string): Promise<ImageData | null> {
  const answer = await fetch(url)
  if (!answer.ok) return null
  const image = await createImageBitmap(await answer.blob(), { colorSpaceConversion: 'none' })
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')!
  context.drawImage(image, 0, 0)
  return context.getImageData(0, 0, image.width, image.height)
}

function pngOf(image: ImageData): string {
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
  canvas.getContext('2d')!.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}

function fromKept(cells: ImageData, kept: ImageData): FromKept {
  const off = Array.from(cells.data, (value, i) => Math.abs(value - kept.data[i]!))
  return { most: Math.max(...off), mean: 4 / 3 * off.reduce((sum, value) => sum + value, 0) / off.length } // all are opaque
}

/** The preview of the lists, in cells */
async function previewOf(maze: V0SceneConfig): Promise<ImageData> {
  const nothing = { getThumbnails: async () => ({}), storeThumbnail: async () => true, isSceneWindowOpen: async () => false }
  const { previews } = await generatePreviews([{ id: 'maze', config: maze, previewGenerator: (...how) => previewMaze(maze, ...how) }], nothing)
  const { data, width, height } = (await imageOf(previews.maze!))!, rows = new Uint8Array(data.length)
  for (let y = 0; y < height; y++) rows.set(data.subarray(4 * width * y, 4 * width * (y + 1)), 4 * width * (height - 1 - y))
  return cellsOf(rows, width, height)
}

// --- The look ---

/** The look at the start and from outside: the pixels of both, and whether closing it gives its context back */
async function lookRound(maze: V0SceneConfig, aspect: number) {
  let last: Uint8Array | null = null
  const look = createLook(document.getElementById('look')!, { maze, aspect, from: 'start', WebGLRenderer: readRenderer(pixels => { last = pixels }) })
  const picture = async () => {
    const t = Date.now()
    while (!last) {
      if (Date.now() > t + 10_000) throw new Error(`the look drew nothing; it says '${look.state.words}'`)
      await sleep(20)
    }
    const pixels = last
    last = null
    return pixels
  }
  const start = await picture()
  look.begin('outside')
  const outside = await picture(), { width, height } = document.querySelector<HTMLCanvasElement>('#look canvas')!
  const gl = document.querySelector<HTMLCanvasElement>('#look canvas')!.getContext('webgl2')!
  look.close()
  await sleep(100)
  let lit = 0, edge = 0
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x += y % (height - 1) ? width - 1 : 1) {
      edge++
      if (outside.subarray(4 * (y * width + x), 4 * (y * width + x) + 3).some(Boolean)) lit++
    }
  }
  return { start, edge: 100 * lit / edge, isReleased: gl.isContextLost() }
}

async function run(name: string): Promise<LiveViewResult> {
  const maze = name === SHADOWS ? shadowMaze() : await loadPublicMaze(name)
  const stimulus = await openStimulus(maze)
  const { width, height } = stimulus.canvas, aspect = width / height
  for (let n = 0; n < 60; n++) await frame() // until the animal has come to rest
  const { pixels: atStart } = await stimulus.look()
  const small = cellsOf(atStart, width, height), kept = await imageOf(`/pictures/${name}.png`)
  const { start, edge, isReleased: lookIsReleased } = await lookRound(maze, aspect)
  const { view, canvas, show } = openView(maze, aspect)
  const places: Comparison[] = []
  for (const place of PLACES) {
    const { position, pixels } = await stimulus.put(place)
    places.push(compare(pixels, await show(position)))
  }
  const result: LiveViewResult = {
    maze: name, size: [canvas.width, canvas.height], shown: [canvas.clientWidth, canvas.clientHeight], places, words: view.state.words,
    small: pngOf(small),
    ...(kept && { stimulus: fromKept(small, kept), preview: fromKept(await previewOf(maze), kept) }),
    look: compare(atStart, start), edge, lookIsReleased
  }
  const gl = canvas.getContext('webgl2')!
  if (name === SHADOWS) {
    const { position, pixels } = await stimulus.put(PLACES[0])
    const bare = openView(shadowMaze(false), aspect)
    result.withoutShadows = compare(pixels, await bare.show(position))
    bare.view.close()

    const context = gl.getExtension('WEBGL_lose_context')!
    context.loseContext()
    await sleep(200)
    result.wordsWhenLost = view.state.words
    context.restoreContext()
    result.restored = compare(pixels, await show(position))

    // More than the 16 contexts that Chromium keeps: it would take the oldest, the stimulus's, and warn
    for (let i = 0; i < 20; i++) {
      const { view, show } = openView(maze, aspect)
      await show(position)
      view.close()
    }
  }
  view.close()
  await sleep(100)
  return { ...result, isReleased: gl.isContextLost() }
}

const address = new URLSearchParams(location.search), design = address.get('design'), name = design ?? address.get('maze') ?? SHADOWS
window.liveViewResult = (design ? runDesign(design) : run(name)).catch(error => ({ maze: name, error: String(error?.stack ?? error) }))

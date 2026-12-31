// The page on which tools/gallery/pictures.mjs photographs the ready-made designs: it loads a design as
// the start screen would, from public/experiments, and gives its two pictures as WebP files. It runs in
// the hidden window of the designer's visual harness (test/designer/shoot.mjs, ./scenario.mjs).
import * as THREE from 'three'
import { sceneOf } from '../../../src/compiler/ir.ts'
import type { CompiledExperiment } from '../../../src/compiler/ir.ts'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import { DEFAULT_RIG, walkableMap } from '../../../src/designer/analysis/index.ts'
import type { Id } from '../../../src/experiment/types.ts'
import { createAssetLoaders, createRenderHost, loadSceneContent } from '../../../src/render/index.ts'
import type { PictureOptions, ViewOptions } from '../types.ts'
import { takePicture } from './picture.ts'
import type { Format } from './picture.ts'

/** Both pictures: 960 x 600, drawn twice as large and made smaller. */
const FORMAT: Format = { width: 960, height: 600, scale: 2 }
/** The most a picture may weigh, bytes, and how good it is as long as it does not. */
const MOST = 120_000
const QUALITY = 0.82
/** The least it may be made worse to weigh less. */
const WORST = 0.4

interface Taken {
  /** The WebP file, base64. */
  data: string
  bytes: number
  quality: number
}

/** A picture as a file; if it is too heavy, with less and less quality. */
async function encode(canvas: OffscreenCanvas): Promise<Taken> {
  for (let quality = QUALITY; ; quality -= 0.06) {
    const blob = await canvas.convertToBlob({ type: 'image/webp', quality })
    const file = new Uint8Array(await blob.arrayBuffer())
    if (file.length > MOST && quality > WORST) continue
    let text = ''
    for (let i = 0; i < file.length; i += 0x8000) text += String.fromCharCode(...file.subarray(i, i + 0x8000))
    return { data: btoa(text), bytes: file.length, quality }
  }
}

interface Opened { ir: CompiledExperiment, resolve: (path: string) => string }

async function open(id: string): Promise<Opened> {
  const folder = `/experiments/${id}/`, response = await fetch(`${folder}${id}.experiment.json`)
  if (!response.ok) throw new Error(`${id} is not built: HTTP ${response.status}`)
  const { ir, ok, diagnostics } = compileExperiment(await response.json(), { rapierVersion: '0.14.0' })
  if (!ok || !ir) throw new Error(`${id} has errors: ${diagnostics.map(d => d.message).join(' ')}`)
  return { ir, resolve: path => folder + path }
}

/** From outside: the model without its sky, on a transparent ground. */
async function picture(id: string, options: PictureOptions = {}): Promise<Taken> {
  const { ir, resolve } = await open(id), scene = sceneOf(ir, options.world), loaders = createAssetLoaders()
  const images = Object.entries(scene.world.textures).map(async ([name, { image }]): Promise<[Id, THREE.Texture]> =>
    [name, await loaders.texture(resolve(image))])
  const canvas = new OffscreenCanvas(FORMAT.width, FORMAT.height)
  canvas.getContext('2d')!.putImageData(takePicture(scene, new Map(await Promise.all(images)), options, FORMAT), 0, 0)
  return encode(canvas)
}

/** What the animal sees, as the render host of a session draws it: its renderer, projection and eye height. */
async function view(id: string, { world, at, heading }: ViewOptions = {}): Promise<Taken> {
  const { width, height, scale } = FORMAT, { ir, resolve } = await open(id), scene = sceneOf(ir, world)
  const { spawns } = scene.world, start = spawns.start!
  const [x, z] = at ?? [start.position[0], start.position[2]]
  const feetY = at ? walkableMap(scene, DEFAULT_RIG, { from: Object.keys(spawns) }).stateAt(x, z).feet
    : start.position[1]
  if (feetY === null) throw new Error(`${id}: the animal cannot stand at ${x}, ${z}`)
  const yaw = heading === undefined ? start.yaw : (heading * Math.PI) / 180

  const drawn = new OffscreenCanvas(width * scale, height * scale)
  const host = createRenderHost({
    canvas: drawn, width, height, pixelRatio: scale, settings: scene.renderer,
    presentation: { mode: 'latest', samplePeriodUs: 50_000 },
  })
  host.setContent(await loadSceneContent(scene, createAssetLoaders(), resolve))
  await host.warmUp()
  host.setPose({ seq: 0, epoch: 0, t_dev_us: 0, x, feetY, z, yaw })
  const { outcome } = host.renderFrame()
  if (outcome !== 'scene') throw new Error(`${id}: the render host drew ${outcome}`)
  const canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d')!
  context.imageSmoothingQuality = 'high'
  context.drawImage(drawn, 0, 0, width, height) // at once: the next task may find the canvas empty
  host.dispose()
  return encode(canvas)
}

declare global {
  interface Window { studio: { picture: typeof picture, view: typeof view } }
}
/** An error crosses to the harness with its message only: the place goes into it. */
const placed = <A extends unknown[], T>(work: (...args: A) => Promise<T>) => (...args: A): Promise<T> =>
  work(...args).catch((error: unknown) => {
    throw new Error(error instanceof Error ? error.stack : String(error))
  })
window.studio = { picture: placed(picture), view: placed(view) }
document.body.dataset.ready = '1'

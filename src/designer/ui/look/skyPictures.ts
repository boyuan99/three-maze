// Pictures of skies for the page: a library sky's preview, a drawn sky from its description, and the
// EXR file somebody brought along. Each is the whole sphere, 360 x 180 degrees, as a canvas that the
// panorama (./Panorama.vue) lays around the start. The experiment draws skies without tone mapping
// (src/render/renderer.ts), so light beyond white is white here too.
import { DataUtils } from 'three'
import { CUE_SKIES, drawSky } from '../../skies/index.ts'
import type { CueSky } from '../../skies/index.ts'
import { toRgba } from './tiles.ts'

export type SkyPicture = HTMLCanvasElement | HTMLImageElement

function pictureOf(light: Float32Array, width: number, height: number): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement('canvas'), { width, height })
  canvas.getContext('2d')!.putImageData(new ImageData(toRgba(light, width, height), width, height), 0, 0)
  return canvas
}

export const pictureOfDrawn = (sky: CueSky, width: number): HTMLCanvasElement =>
  pictureOf(drawSky(sky, width, width / 2), width, width / 2)

/** The small pictures of the presets, CSS pixels. */
export const THUMB = { width: 128, height: 50 }
let thumbs: string[] | null = null
/** What is ahead in each preset, from 90 degrees left to 90 degrees right and up to 60 degrees; drawn once. */
export function thumbsOfPresets(): string[] {
  return thumbs ??= CUE_SKIES.map(({ sky }) => {
    const sphere = pictureOfDrawn(sky, 512), half = sphere.width / 2
    const canvas = Object.assign(document.createElement('canvas'), { width: 2 * THUMB.width, height: 2 * THUMB.height })
    // Ahead is a quarter into the picture, so that the middle of its left half is ahead
    canvas.getContext('2d')!.drawImage(
      sphere, 0, sphere.height * (90 - 60) / 180, half, half * THUMB.height / THUMB.width, 0, 0, canvas.width, canvas.height,
    )
    return canvas.toDataURL()
  })
}

export async function pictureOfUrl(url: string): Promise<HTMLImageElement> {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

/** An EXR file, looked at with the loader the experiment uses, at most 1024 pixels wide. */
export async function pictureOfExr(bytes: Uint8Array): Promise<HTMLCanvasElement> {
  const { EXRLoader } = await import('three/examples/jsm/loaders/EXRLoader.js')
  const image: unknown = new EXRLoader().parse(bytes.slice().buffer)
  const { width, height, data } = image as { width: number, height: number, data: Uint16Array | Float32Array }
  const channels = data.length / (width * height)
  const value = data instanceof Uint16Array ? (at: number) => DataUtils.fromHalfFloat(data[at]!) : (at: number) => data[at]!
  const w = Math.min(1024, width), h = Math.max(1, Math.round(w * height / width))
  const light = new Float32Array(3 * w * h)
  for (let y = 0; y < h; y++) {
    // The loader's first row is the bottom one
    const from = height - 1 - Math.min(height - 1, Math.floor((y + 0.5) * height / h))
    for (let x = 0; x < w; x++) {
      const at = channels * (from * width + Math.min(width - 1, Math.floor((x + 0.5) * width / w)))
      for (let c = 0; c < 3; c++) light[3 * (y * w + x) + c] = value(at + (channels >= 3 ? c : 0))
    }
  }
  return pictureOf(light, w, h)
}

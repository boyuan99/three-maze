// What is known about the images a world's textures name: the pattern an image was made from, or how
// large and how bright a photograph is. Reading takes a moment (the bytes come from the disk), so the
// answer arrives later and whoever asked in a template is drawn again; what was written here is known
// at once. The book lasts as long as the experiment's images (AssetStore) do.
import { shallowReactive } from 'vue'
import { reasonOf } from '../../core/words.ts'
import type { PatternSpec } from '../../generators/index.ts'
import { patternName, patternOfFile } from '../../generators/index.ts'
import type { AssetStore } from '../../files/assets.ts'
import { imageType } from '../../files/assets.ts'
import { useDesigner } from '../context.ts'
import { lightOfPixels } from './tiles.ts'
import type { ImageLight } from './tiles.ts'

export type Picture =
  | { state: 'reading' }
  | { state: 'missing', reason: string }
  | { state: 'pattern', spec: PatternSpec }
  /** Any other image: its size in pixels, and its light. */
  | { state: 'image', width: number, height: number, light: ImageLight }

const READING: Picture = { state: 'reading' }

interface Book {
  pages: Map<string, Picture>
  asked: Set<string>
}
const books = new WeakMap<AssetStore, Book>()

/** A small copy of an image, to measure and to draw from. */
export interface SmallCopy {
  /** Of the image itself, pixels. */
  width: number
  height: number
  copy: ImageData
}

/** Pixels along the longer side: enough for a true mean and for a corridor, and drawn in a moment. */
const SIDE = 512

export async function smallCopy(bytes: Uint8Array, type: string): Promise<SmallCopy> {
  const bitmap = await createImageBitmap(new Blob([bytes as unknown as BlobPart], { type }))
  try {
    const { width, height } = bitmap
    const scale = Math.min(1, SIDE / Math.max(width, height))
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)))
    const pen = canvas.getContext('2d', { willReadFrequently: true })!
    pen.imageSmoothingQuality = 'high'
    pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return { width, height, copy: pen.getImageData(0, 0, canvas.width, canvas.height) }
  } finally {
    bitmap.close()
  }
}

async function look(store: AssetStore, path: string): Promise<Picture> {
  try {
    const { bytes, type } = await store.bytes(path)
    const spec = patternOfFile(bytes)
    if (spec) return { state: 'pattern', spec }
    const { width, height, copy } = await smallCopy(bytes, imageType(path) ?? type)
    return { state: 'image', width, height, light: lightOfPixels(copy.data) }
  } catch (error) {
    return { state: 'missing', reason: reasonOf(error) }
  }
}

interface Pictures {
  /** What an image is; it is read if nobody has asked yet. */
  of(path: string): Picture
  /** Whether an image is known to be a pattern's file: then it need not be added again. */
  holds(path: string, spec: PatternSpec): boolean
  /** Says what an image is that was just made here. */
  remember(path: string, spec: PatternSpec): void
}

export function usePictures(): Pictures {
  const { model } = useDesigner()
  const book = (): Book => {
    let found = books.get(model.assets)
    if (!found) {
      found = { pages: shallowReactive(new Map()), asked: new Set() }
      books.set(model.assets, found)
      const { pages } = found
      // An image that failed may have been put in its place since
      model.assets.subscribe((path) => {
        if (pages.get(path)?.state === 'missing' && !model.assets.failures.has(path)) read(path)
      })
    }
    return found
  }
  function read(path: string): void {
    const { pages, asked } = book()
    const store = model.assets
    asked.add(path)
    void look(store, path).then((picture) => { pages.set(path, picture) })
  }
  return {
    of(path) {
      const { pages, asked } = book()
      const known = pages.get(path) // read first, so that whoever asks is told when it comes
      if (known) return known
      if (!asked.has(path)) read(path)
      return READING
    },
    holds(path, spec) {
      const known = book().pages.get(path)
      // The name of a pattern's file holds every value its picture depends on
      return known?.state === 'pattern' && patternName(known.spec) === patternName(spec)
    },
    remember(path, spec) {
      const { pages, asked } = book()
      asked.add(path)
      pages.set(path, { state: 'pattern', spec })
    },
  }
}

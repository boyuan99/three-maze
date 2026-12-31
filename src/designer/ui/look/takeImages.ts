// Images from outside, dropped on the page (those chosen in a dialog come from useFiles()). What comes
// back can be put into the experiment's images as it is; what is no image the format knows is told
// apart by name.
import { imageType } from '../../files/assets.ts'
import type { AssetData } from '../../files/assets.ts'

export interface TakenImage extends AssetData {
  /** The file's name, with its ending. */
  name: string
}

/** Pixels along a side that every display's graphics card takes. */
export const MOST_PIXELS = 4096

/** The largest image that can be saved beside an experiment, MB (electron/designer.cjs). */
export const MOST_MB = 128

/** What a person dropped: the images, and the names of files that are none, or too large. */
interface Dropped {
  images: TakenImage[]
  others: string[]
  large: string[]
}

export async function readImages(files: readonly File[], { sky = false } = {}): Promise<Dropped> {
  const wanted = (file: File) => {
    const type = imageType(file.name)
    return type !== null && (type === 'image/x-exr') === sky
  }
  const names = (list: readonly File[]) => list.map(file => file.name)
  const found = files.filter(wanted), isLarge = (file: File) => file.size > MOST_MB * 1024 * 1024
  const images = await Promise.all(found.filter(file => !isLarge(file)).map(async (file): Promise<TakenImage> =>
    ({ name: file.name, type: imageType(file.name)!, bytes: new Uint8Array(await file.arrayBuffer()) })))
  return { images, others: names(files.filter(file => !wanted(file))), large: names(found.filter(isLarge)) }
}

/** Whether something being dragged over the page holds images (their names come only with the drop). */
export const holdsImages = (data: DataTransfer | null): boolean =>
  !!data && data.types.includes('Files') && [...data.items].some(item => item.kind === 'file' && item.type.startsWith('image/'))

/** The same picture, at most MOST_PIXELS along each side, as a PNG or, where it was one, a JPEG. */
export async function shrunk(image: TakenImage): Promise<TakenImage> {
  const bitmap = await createImageBitmap(new Blob([image.bytes as unknown as BlobPart], { type: image.type }))
  const scale = Math.min(1, MOST_PIXELS / Math.max(bitmap.width, bitmap.height))
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
  const pen = canvas.getContext('2d')!
  pen.imageSmoothingQuality = 'high'
  pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const type = image.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'
  const blob = await canvas.convertToBlob({ type, quality: 0.92 })
  const name = image.name.replace(/\.[^.]*$/, type === 'image/jpeg' ? '.jpg' : '.png')
  return { name, type, bytes: new Uint8Array(await blob.arrayBuffer()) }
}

// The sky of a world as a name and a small picture for its data sheet: a photograph of the library by
// its title and preview, any other EXR file by its own picture made small. Reading one takes a tenth of
// a second, so each is read once.
import type { AssetStore } from '../../files/assets.ts'
import { readSkyLibrary } from '../../skies/library.ts'
import type { LibrarySky } from '../../skies/library.ts'
import { pictureName } from './surroundings.ts'

export interface SkyPreview {
  name: string
  /** A URL for an <img>. */
  preview: string | null
}

let library: Promise<LibrarySky[]> | null = null
const known = new WeakMap<AssetStore, Map<string, Promise<SkyPreview>>>()

async function look(assets: AssetStore, path: string): Promise<SkyPreview> {
  // The designer keeps the library's names when it copies a photograph (dialogs/SkyDialog.vue)
  const id = path.split('/').at(-1)!.replace(/(-\d+)?\.exr$/i, '')
  const sky = (await (library ??= readSkyLibrary())).find(entry => entry.id === id)
  if (sky) return { name: sky.title, preview: sky.preview }
  const { bytes } = await assets.bytes(path)
  const { pictureOfExr } = await import('../look/skyPictures.ts')
  const canvas = Object.assign(document.createElement('canvas'), { width: 96, height: 48 })
  canvas.getContext('2d')!.drawImage(await pictureOfExr(bytes), 0, 0, 96, 48)
  return { name: pictureName(path), preview: canvas.toDataURL() }
}

export function skyPreview(assets: AssetStore, path: string): Promise<SkyPreview> {
  let pictures = known.get(assets)
  if (!pictures) known.set(assets, pictures = new Map())
  let picture = pictures.get(path)
  if (!picture) pictures.set(path, picture = look(assets, path))
  return picture
}

// The images of the experiment as textures. The studio look needs each image once, with its values as
// they are in the file, since it prints how dark they are; the stimulus look needs a texture per entry
// of the file, set up by the render content (src/render/sceneContent.ts). Both come through the
// loaders of the render host, so an image is decoded here exactly as it is for the animal.
//
// Images arrive when they arrive: until then, and if they never do, a surface shows its plain colour.
import * as THREE from 'three'
import type { CompiledWorld } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import { createAssetLoaders } from '../../render/loaders.ts'
import type { AssetLoaders } from '../../render/loaders.ts'
import type { AssetStore } from '../files/assets.ts'
import { brightness } from './paper.ts'

/** An image to print from. */
export interface Print {
  texture: THREE.Texture
  /** Brightness of its light parts, 0 to 1 (brightness() in ./paper.ts); what is darker prints as pattern. */
  light: number
}

export interface Images {
  /** The store the images come from; another one (another experiment) starts over. */
  use(store: AssetStore): void
  /** The image at a path to print from; null until it is there. Asking for it loads it. */
  print(path: string): Print | null
  /** The textures of a world by id and its sky, as far as they are there. Asking for them loads them. */
  stimulus(world: CompiledWorld): { textures: ReadonlyMap<Id, THREE.Texture>, sky: THREE.Texture | null }
  /** Tries again what had failed: the image may be there now. */
  retry(): void
  dispose(): void
}

/** Null as long as it is loading, and if that `failed`. */
interface Slot { texture: THREE.Texture | null, failed: boolean }

/** The brightness that nine tenths of an image do not exceed, from a small copy of it. */
function lightOf(image: ImageBitmap): number {
  const size = 48
  const context = new OffscreenCanvas(size, size).getContext('2d', { willReadFrequently: true })
  if (!context) return 1
  context.drawImage(image, 0, 0, size, size)
  const { data } = context.getImageData(0, 0, size, size)
  const values = new Float32Array(size * size)
  for (let i = 0; i < values.length; i++) {
    values[i] = brightness([data[4 * i]! / 255, data[4 * i + 1]! / 255, data[4 * i + 2]! / 255])
  }
  return values.sort()[Math.floor(0.9 * values.length)]!
}

export function createImages(anisotropy: number, arrived: () => void): Images {
  let store: AssetStore | null = null
  let loaders: AssetLoaders = createAssetLoaders()
  const slots = new Map<string, Slot>()
  const prints = new Map<THREE.Texture, Print>()

  function slot(
    key: string, path: string, load: (url: string) => Promise<THREE.Texture>,
  ): THREE.Texture | null {
    const known = slots.get(key)
    if (known) return known.texture
    const from = store
    if (!from) return null
    const made: Slot = { texture: null, failed: false }
    slots.set(key, made)
    from.url(path).then(load).then((texture) => {
      if (slots.get(key) !== made) return texture.dispose() // another experiment by now
      made.texture = texture
      arrived()
    }, () => {
      // The model lists the image among the problems (TM601); here the surface stays plain
      made.failed = true
    })
    return null
  }

  async function printed(url: string): Promise<THREE.Texture> {
    const texture = await loaders.texture(url)
    texture.colorSpace = THREE.NoColorSpace
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping
    texture.minFilter = THREE.LinearMipmapLinearFilter
    texture.magFilter = THREE.LinearFilter
    texture.generateMipmaps = true
    texture.anisotropy = anisotropy
    prints.set(texture, { texture, light: lightOf(texture.image as ImageBitmap) })
    return texture
  }

  function clear(): void {
    for (const { texture } of slots.values()) texture?.dispose()
    slots.clear()
    prints.clear()
    loaders = createAssetLoaders()
  }

  return {
    use(next) {
      if (next === store) return
      clear()
      store = next
    },
    print(path) {
      const texture = slot(`print ${path}`, path, printed)
      return texture && prints.get(texture)!
    },
    stimulus(world) {
      const textures = new Map<Id, THREE.Texture>()
      for (const [id, { image }] of Object.entries(world.textures)) {
        const texture = slot(`${id} ${image}`, image, url => loaders.texture(url))
        if (texture) textures.set(id, texture)
      }
      const sky = world.environment.skybox
      return { textures, sky: sky ? slot(`sky ${sky.image}`, sky.image, url => loaders.skybox(url)) : null }
    },
    retry() {
      for (const [key, { failed }] of slots) if (failed) slots.delete(key)
    },
    dispose: clear,
  }
}

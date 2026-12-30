// The worlds of an experiment file (design.ts) for a picture beside the stimulus. They are built as for the stimulus
// (src/render/sceneContent.ts), so that what a person sees is what the animal gets, but the images of a world wait until
// somebody is to see it.
//
//   const scenes = await buildScenes(design)
//   host.setWorlds(scenes.contents, 'day')                             // the render host, src/render
//   await scenes.fill('day', texture => renderer.initTexture(texture)) // reads its images, once
//
// Why they wait. The stimulus window has every world on the graphics card already, and a world with an image for its sky
// takes 20 to 90 MB there. The shaders cannot wait: while one is compiled, the process that draws both windows may stand
// still. So all worlds are there from the beginning, with a white pixel for each image. A surface has its plain colour
// with it, as one whose image is missing should, and which shader it needs does not depend on what the image shows. Only
// a sky that lights its world comes at once: the shaders of what it lights are written for the size of its image.
import * as THREE from 'three'
import { sceneOf } from '../compiler/ir.ts'
import type { CompiledExperiment, CompiledSwitch } from '../compiler/ir.ts'
import type { Id } from '../experiment/types.ts'
import { createAssetLoaders, loadSceneContent } from '../render/index.ts'
import type { AssetLoaders, RenderContent } from '../render/index.ts'
import { actionsOf } from '../task/actions.ts'
import { resolveAssetPath } from '../utils/resolveAssetPath.js'
import { compiledOf } from './design.ts'
import type { Design } from './design.ts'
import { readSky } from './sky.ts'

export interface DesignScenes {
  ir: CompiledExperiment
  /** For the render host, by the names of the worlds */
  contents: Record<Id, RenderContent>
  /** Reads the images of a world, once. `onImage` gets each that is there, for whoever wants it on the graphics card */
  fill(world: Id, onImage: (texture: THREE.Texture) => void): Promise<void>
  /** Whether that is done */
  isFull(world: Id): boolean
  /** The images of a world that cannot be read, as its file names them */
  missingIn(world: Id): string[]
  /** How the task takes the animal to a world, if that is always the same; null if it is not */
  usualWayTo(world: Id): Pick<CompiledSwitch, 'keep' | 'transition'> | null
}

const white = () => new THREE.Source(new ImageData(new Uint8ClampedArray([255, 255, 255, 255]), 1))
/** In the numbers of a sky: half floats, of which 0x3c00 is 1 */
const whiteSky = () => new THREE.DataTexture(new Uint16Array(4).fill(0x3c00), 1, 1, THREE.RGBAFormat, THREE.HalfFloatType)

export async function buildScenes(design: Design): Promise<DesignScenes> {
  const { ir } = compiledOf(design), urlOf = (image: string) => resolveAssetPath(image, design.basePath)
  // One set for all worlds: what they have in common is read once, and is on the graphics card once
  const loaders = createAssetLoaders(), skies = new Map<string, Promise<THREE.Texture>>()
  const skyAt = (url: string): Promise<THREE.Texture> => {
    if (!skies.has(url)) skies.set(url, readSky(url))
    return skies.get(url)!
  }
  const pixel = white(), contents: Record<Id, RenderContent> = {}, missing = new Set<string>()
  /** The surfaces of all worlds that wait for an image, by its address */
  const waiting = new Map<string, THREE.Texture[]>()
  const standIns: AssetLoaders = {
    async texture(url) {
      const texture = new THREE.Texture()
      texture.source = pixel
      texture.needsUpdate = true
      waiting.set(url, [...waiting.get(url) ?? [], texture])
      return texture
    },
    // One for each world, also where the image is the same: src/render/warmup.ts says how three.js finds the shader of a sky
    skybox: async () => whiteSky(),
    loads: () => []
  }
  for (const [id, { environment: { skybox } }] of Object.entries(ir.worlds)) {
    const content = await loadSceneContent(sceneOf(ir, id), skybox?.lighting ? { ...standIns, skybox: skyAt } : standIns, urlOf)
    if (content.assets.some(({ loaded }) => !loaded)) missing.add(skybox!.image)
    contents[id] = { ...content, assets: [], settings: ir.renderer }
  }

  /** Brings an image to every surface that has it, in whichever world */
  async function bringTexture(image: string): Promise<THREE.Texture> {
    const url = urlOf(image), { source, flipY } = await loaders.texture(url), textures = waiting.get(url)!
    for (const texture of textures) {
      texture.dispose() // the graphics card has a pixel for it, which cannot grow
      Object.assign(texture, { source, flipY, needsUpdate: true })
    }
    return textures[0]!
  }
  async function bringSky(image: string): Promise<THREE.Texture> {
    const under = Object.values(ir.worlds).filter(({ environment: { skybox } }) => skybox?.image === image && !skybox.lighting)
    let sky: THREE.Texture | null = null
    try {
      sky = await skyAt(urlOf(image))
      sky.mapping = THREE.EquirectangularReflectionMapping
      return sky
    } finally {
      for (const { id, environment: { background } } of under) {
        const { scene } = contents[id]!, standIn = scene.background as THREE.Texture
        scene.background = sky ?? new THREE.Color(background)
        standIn.dispose()
      }
    }
  }
  /** The images that have been asked for */
  const asked = new Map<string, Promise<void>>()
  function once(image: string, bring: (image: string) => Promise<THREE.Texture>, onImage: (texture: THREE.Texture) => void): Promise<void> {
    if (!asked.has(image)) asked.set(image, bring(image).then(onImage, () => { missing.add(image) }))
    return asked.get(image)!
  }

  const imagesOf = (id: Id) => {
    const { textures, environment: { skybox } } = ir.worlds[id]!
    return { textures: [...new Set(Object.values(textures).map(({ image }) => image))], sky: skybox?.image, isAtOnce: skybox?.lighting === true }
  }
  const full = new Set<Id>()
  return {
    ir, contents,
    async fill(world, onImage) {
      const { textures, sky, isAtOnce } = imagesOf(world)
      await Promise.all([...textures.map(image => once(image, bringTexture, onImage)), sky && !isAtOnce && once(sky, bringSky, onImage)])
      full.add(world)
    },
    isFull: world => full.has(world),
    missingIn(world) {
      const { textures, sky } = imagesOf(world)
      return [sky, ...textures].filter((image): image is string => image !== undefined && missing.has(image))
    },
    usualWayTo(world) {
      const ways = new Map((ir.task ? actionsOf(ir.task) : []).flatMap((action) => {
        if (!('switchWorld' in action)) return []
        const { world: to, keep, transition } = action.switchWorld, way = { keep, transition }
        return typeof to !== 'string' || to === world ? [[JSON.stringify(way), way]] : []
      }))
      return ways.size === 1 ? [...ways.values()][0]! : null
    }
  }
}

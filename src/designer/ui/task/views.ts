// Pictures of what the animal sees: the world of the compiled experiment, drawn by the same code and
// with the same settings as the stimulus (src/render), from the eye of an animal at a place. All
// pictures of the page share one small renderer off the page; each is drawn once and kept until its
// world changes. They are made one at a time when the page has nothing else to do, so a task with
// thirty states opens at once and fills with pictures.
//
// What is made of a world is kept by its compiled form. The model has one only of the worlds that are
// there now; those of the file live on in the undo history, by the hundred, and with them their
// pictures would.
//
// The camera is that of an experiment (EXPERIMENT_PROJECTION), but the picture is twice as wide as
// high whatever display the rig has: it shows what is there, not how much of it fits the screen.
import * as THREE from 'three'
import type { CompiledExperiment, CompiledWorld } from '../../../compiler/ir.ts'
import { disposeContent } from '../../../render/content.ts'
import type { RenderContent } from '../../../render/content.ts'
import { createAssetLoaders } from '../../../render/loaders.ts'
import { BLANK_COLOR, createStimulusRenderer, DEFAULT_STIMULUS_SETTINGS } from '../../../render/renderer.ts'
import { EXPERIMENT_PROJECTION, loadSceneContent } from '../../../render/sceneContent.ts'
import type { DesignerModel } from '../../app/model.ts'
import { assetPaths } from '../../files/assets.ts'
import type { Situation } from '../../task/situation.ts'
import { floorsOf } from './floors.ts'

/** Drawn at twice the size it is shown at, for sharp displays and for zooming in. */
export const PICTURE = { width: 448, height: 224 } as const
/** So many worlds' scenes are kept on the graphics card at most. */
const KEPT_SCENES = 4
/** An animal that has come into a zone looks along the last stretch of its way there, this long, cm. */
const LAST_STRETCH = 14

export interface AnimalViews {
  /**
   * Draws what the animal sees in a situation, as soon as there is time: null if its world cannot be compiled or the
   * place is gone. Gives a function that calls it off.
   */
  draw(situation: Situation, done: (picture: ImageBitmap | null) => void): () => void
  dispose(): void
}

interface Scene {
  world: CompiledWorld
  /** The settings of the picture it was made with: shadows and sharpness are in its lights and textures. */
  settings: string
  content: Promise<RenderContent | null>
}
const free = (scene: Scene) => void scene.content.then((content) => { if (content) disposeContent(content) })

/** What is seen while the display is black. */
function blankPicture(): ImageBitmap {
  const canvas = new OffscreenCanvas(2, 1), pen = canvas.getContext('2d')!
  pen.fillStyle = `#${BLANK_COLOR.toString(16).padStart(6, '0')}`
  pen.fillRect(0, 0, 2, 1)
  return canvas.transferToImageBitmap()
}

export function createViews(model: DesignerModel): AnimalViews {
  let renderer: THREE.WebGLRenderer | null = null
  let canvas: OffscreenCanvas | null = null
  const camera = new THREE.PerspectiveCamera(
    EXPERIMENT_PROJECTION.fov, PICTURE.width / PICTURE.height, EXPERIMENT_PROJECTION.near, EXPERIMENT_PROJECTION.far
  )
  let scenes: Scene[] = []
  const pictures = new WeakMap<CompiledWorld, Map<string, ImageBitmap>>()
  let blank: ImageBitmap | null = null
  const waiting = new Set<{ situation: Situation, done: (picture: ImageBitmap | null) => void }>()
  let working = false
  let disposed = false

  /** Where the feet of the animal are, cm, and the way it looks. It may have come to the place in another world. */
  function poseOf({ world, place, from, placeIn = world }: Situation) {
    const ir = model.result.worlds[placeIn]?.ir
    if (!ir) return null
    const { spawns, zones } = ir.world
    if (place.kind === 'spawn') {
      const spawn = spawns[place.id]
      return spawn ? { x: spawn.position[0], y: spawn.position[1], z: spawn.position[2], yaw: spawn.yaw } : null
    }
    const zone = zones[place.id]
    if (!zone) return null
    // From where it was put last, or from the zone it was in before
    const start = (from && (from.kind === 'zone' ? zones : spawns)[from.id]) ?? spawns.start
    const [x, , z] = start?.position ?? [0, 0, 0]
    const floors = floorsOf(model, world)
    const route = floorsOf(model, placeIn)?.into({ x, z }, place.id)
    if (floors && route && route.length > 0) {
      const there = route.place(route.length), back = route.place(route.length - LAST_STRETCH)
      return { ...there, y: floors.height(there), yaw: Math.atan2(back.x - there.x, back.z - there.z) }
    }
    return {
      x: zone.position[0], y: zone.position[1] - zone.size[1] / 2, z: zone.position[2],
      yaw: Math.atan2(x - zone.position[0], z - zone.position[2]),
    }
  }

  /** The scene of a world, loaded with its images; made once for every version of the world. */
  function sceneOf(id: string, ir: CompiledExperiment): Promise<RenderContent | null> {
    const { world } = ir, settings = JSON.stringify(ir.renderer)
    const known = scenes.find(scene => scene.world === world && scene.settings === settings)
    if (known) {
      scenes = [known, ...scenes.filter(scene => scene !== known)]
      return known.content
    }
    const load = async (): Promise<RenderContent | null> => {
      const { assets } = model, { file } = model.doc
      const paths = assetPaths({ ...file, worlds: { [id]: file.worlds[id]! } })
      await Promise.all(paths.map(path => assets.url(path).catch(() => null)))
      // An image that is missing leaves the colour behind it, as the checks say
      return loadSceneContent(ir, createAssetLoaders(), path => assets.urlNow(path) ?? path)
    }
    const scene: Scene = { world, settings, content: load().catch(() => null) }
    // One that is out of date is of no use, and would hold on to the pictures that were made of it
    const now = new Set(Object.values(model.result.worlds).map(result => result.ir?.world))
    const kept = [scene, ...scenes].filter(one => now.has(one.world)).slice(0, KEPT_SCENES)
    for (const old of scenes) if (!kept.includes(old)) free(old)
    scenes = kept
    return scene.content
  }

  function setUp(settings: CompiledExperiment['renderer']): THREE.WebGLRenderer {
    canvas ??= new OffscreenCanvas(PICTURE.width, PICTURE.height)
    renderer ??= createStimulusRenderer({
      canvas, ...PICTURE, pixelRatio: 1, settings: { ...DEFAULT_STIMULUS_SETTINGS, ...settings, antialias: true },
    })
    renderer.shadowMap.enabled = settings.shadows
    return renderer
  }

  async function make(situation: Situation): Promise<ImageBitmap | null> {
    const ir = model.result.worlds[situation.world]?.ir
    if (!ir) return null
    if (situation.blank) return blank ??= blankPicture()
    const at = poseOf(situation)
    if (!at) return null
    let known = pictures.get(ir.world)
    if (!known) pictures.set(ir.world, known = new Map())
    const key = JSON.stringify([at, model.rig.eyeHeight, ir.renderer])
    const there = known.get(key)
    if (there) return there
    const content = await sceneOf(situation.world, ir)
    if (!content || disposed) return null
    const drawing = setUp(ir.renderer)
    camera.position.set(at.x, at.y + model.rig.eyeHeight, at.z)
    camera.rotation.set(0, at.yaw, 0)
    drawing.render(content.scene, camera)
    const picture = canvas!.transferToImageBitmap()
    // An image that is still on its way is asked for again when it has come
    if (content.assets.every(asset => asset.loaded)) known.set(key, picture)
    return picture
  }

  async function work(): Promise<void> {
    if (working) return
    working = true
    while (waiting.size && !disposed) {
      await new Promise(resolve => requestIdleCallback(resolve, { timeout: 300 }))
      const [next] = waiting
      if (!next) break
      waiting.delete(next)
      next.done(await make(next.situation).catch((error: unknown) => {
        console.warn('Scene designer: a picture of what the animal sees could not be drawn:', error)
        return null
      }))
    }
    working = false
  }

  return {
    draw(situation, done) {
      const request = { situation, done }
      waiting.add(request)
      void work()
      return () => { waiting.delete(request) }
    },
    dispose() {
      disposed = true
      waiting.clear()
      scenes.forEach(free)
      scenes = []
      // The browser keeps only so many contexts: this one is given back at once, not when it is collected
      renderer?.forceContextLoss()
      renderer?.dispose()
      renderer = null
    },
  }
}

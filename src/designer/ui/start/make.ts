// Turning a filled-in maze form into a change of the experiment: a new experiment, another world, a
// part in the world being edited, or the same maze with other values. The images of its patterns go to
// the experiment's assets, and what a maze was made from is remembered, so that it can be changed
// later (src/designer/app/model.ts).
import type { ExperimentFile, World } from '../../../experiment/types.ts'
import type { DesignerModel, Generated } from '../../app/model.ts'
import { CLIP_FORMAT, convertLengths, paste } from '../../core/clip.ts'
import type { Clip } from '../../core/clip.ts'
import { addWorld } from '../../core/worlds.ts'
import { assetPaths } from '../../files/assets.ts'
import type { AssetData } from '../../files/assets.ts'
import { experimentOf, generatedAssets, generatedWorld } from '../../generators/index.ts'
import type { GeneratedScene, Generator, ParameterValues } from '../../generators/index.ts'
import { taskIsGenerated } from './form.ts'

const imagesOf = (scene: GeneratedScene): Record<string, AssetData> =>
  Object.fromEntries(generatedAssets(scene).map(({ path, bytes }) => [path, { bytes, type: 'image/png' }]))

/** What files.create() needs for a new experiment from a generator. */
export function newExperiment(generator: Generator, values: ParameterValues, scene: GeneratedScene): {
  file: ExperimentFile, options: { generated: Generated, images: Record<string, AssetData> }
} {
  return {
    file: experimentOf(scene, { title: generator.title, description: generator.summary }),
    options: { generated: { generator: generator.id, values }, images: imagesOf(scene) },
  }
}

/**
 * Adds a scene's images to the experiment. A pattern's file name holds everything its image depends on,
 * so one that is there already is the same image; another image that has the name leaves the new one a
 * free name, which the scene's textures then take.
 */
function bringImages(model: DesignerModel, scene: GeneratedScene): GeneratedScene {
  const there = new Set(assetPaths(model.doc.file))
  const names = new Map(Object.entries(imagesOf(scene)).map(([path, data]) =>
    [path, there.has(path) ? path : model.assets.add(path, data)]))
  if ([...names].every(([path, name]) => path === name)) return scene
  const textures = Object.entries(scene.textures)
    .map(([id, texture]) => [id, { ...texture, image: names.get(texture.image) ?? texture.image }])
  return { ...scene, textures: Object.fromEntries(textures) }
}

/** The scene as a world in the experiment's own unit; generators count in cm. */
function worldIn(file: ExperimentFile, scene: GeneratedScene): World {
  const world = structuredClone(generatedWorld(scene))
  convertLengths(world, 'cm', file.units.length)
  return world
}

/** Adds the maze as another world, with its task if the experiment has none; gives the world's name. */
export function addMazeWorld(model: DesignerModel, generator: Generator, values: ParameterValues, made: GeneratedScene): string {
  const scene = bringImages(model, made)
  model.doc.edit(`Add the ${generator.title}`, ({ file }) => {
    if (!file.task && scene.task) file.task = structuredClone(scene.task)
    return addWorld(file, worldIn(file, scene), generator.id)
  }, { whole: true })
  model.rememberGenerated(model.doc.worldId, { generator: generator.id, values })
  return model.doc.worldId
}

/** Puts a part into the world being edited, its middle at a point of the floor (cm); it is selected then. */
export function insertPart(
  model: DesignerModel, generator: Generator, made: GeneratedScene, at: readonly [number, number, number],
): void {
  const { objects, textures, materials, zones } = bringImages(model, made)
  const clip: Clip = { format: CLIP_FORMAT, units: { length: 'cm' }, objects, textures, materials, zones }
  model.doc.edit(`Insert the ${generator.title}`, draft => paste(draft, clip, [at[0], at[1], at[2]]))
}

/**
 * Makes the world being edited anew. The task goes along if it still is the one the generator wrote;
 * one that was changed by hand stays as it is, and so does what it reads in this world.
 */
export function changeMaze(model: DesignerModel, generator: Generator, values: ParameterValues, made: GeneratedScene): void {
  const before = model.regenerable?.values as ParameterValues | undefined
  const own = before !== undefined && taskIsGenerated(model.doc.file, generator, before)
  const scene = bringImages(model, made)
  model.doc.edit('Change the maze', ({ file, worldId }) => {
    const { taskParams } = file.worlds[worldId]!
    file.worlds[worldId] = { ...worldIn(file, scene), ...taskParams ? { taskParams } : {} }
    if (!own) return
    if (scene.task) file.task = structuredClone(scene.task)
    else delete file.task
  })
  model.rememberGenerated(model.doc.worldId, { generator: generator.id, values })
}

// From the designer into the program. An experiment goes on the list of the control window by the path of its file,
// which a session runs as it is then (electron/designs.cjs). For a Python experiment of v0.3 every world becomes a
// maze, as an import into that list makes it (src/services/mazeText.ts): at once, in the list, which another window
// may be showing, or as a file, for a computer whose program knows no experiments yet.
// Loaded when it is used, since few sessions need it.
import { PAIR } from '../../../console/entries.ts'
import type { ExperimentFile } from '../../../experiment/types.ts'
import { mazesFromText } from '../../../services/mazeText.ts'
import type { MazeTextOptions } from '../../../services/mazeText.ts'
import { storageService } from '../../../storage.js'

/** How the images of the experiment are read. */
export type Images = Pick<MazeTextOptions, 'read' | 'decode'>

/** Puts the file of an experiment on the list; throws with the reason if it is not taken. */
export async function addToList(path: string): Promise<void> {
  const done = await window.electron!.addDesign!(path)
  if (!done?.isDone) throw new Error(done?.why ?? 'the list belongs to another window')
  storageService.announceScenes() // a list that is open looks again
}

/** An experiment by its title or, without one, by the name of its file: a list of mazes called 'maze' tells none from another. */
export const titled = (file: ExperimentFile, name: string): ExperimentFile =>
  file.meta?.title ? file : { ...file, meta: { ...file.meta, title: name } }

/** Adds every world to the list as a maze; gives how many they are, and what looks different in a session. */
export async function addAsMazes(text: string, from: Images): Promise<{ scenes: number, notes: string[] }> {
  const { mazes, notes } = await mazesFromText(text, from)
  const now = Date.now()
  for (const [i, config] of mazes.entries()) await storageService.storeScene({ id: `${PAIR}${now + i}`, config })
  storageService.announceScenes()
  return { scenes: mazes.length, notes }
}

const ENDINGS: ReadonlyArray<[ending: string, begins: readonly number[]]> = [
  ['png', [0x89, 0x50]], ['jpg', [0xff, 0xd8]], ['webp', [0x52, 0x49]], ['exr', [0x76, 0x2f]],
]

/**
 * A world as a maze of v0.3 with its images, by the paths the maze names them by. It is made for Serial Control,
 * where an experiment runs; the other two pages of such a program add every light twice.
 */
export async function mazeFile(text: string, from: Images): Promise<{ text: string, images: Record<string, Uint8Array>, notes: string[] }> {
  const { mazes: [maze], notes } = await mazesFromText(text, from)
  const { _basePath: kept, _about, _ccd, ...config } = maze!
  const images: Record<string, Uint8Array> = {}, paths = new Map(Object.entries(kept).map(([name, base64]) => {
    const bytes = Uint8Array.from(atob(base64), sign => sign.charCodeAt(0))
    const ending = ENDINGS.find(([, begins]) => begins.every((byte, i) => bytes[i] === byte))?.[0] ?? 'png'
    const path = `assets/${name.replace(' ', '-')}.${ending}`
    images[path] = bytes
    return [name, path]
  }))
  const pathOf = (name: string | undefined) => name === undefined ? undefined : paths.get(name)
  const objects = config.objects.map(object => ({ ...object, material: { ...object.material, map: pathOf(object.material?.map) } }))
  const turned = objects.filter(({ physics, rotation }) => physics?.enabled && rotation).length
  return {
    text: `${JSON.stringify({ ...config, skybox: pathOf(config.skybox), objects }, null, 2)}\n`, images,
    notes: [
      ...Object.keys(images).length ? ['An older program finds the images only if the maze lies in a folder under its public/mazes.'] : [],
      ...turned ? [`An older program lets the animal collide with ${turned === 1 ? 'the turned wall' : `the ${turned} turned walls`} as if they stood straight.`] : [],
      ...notes,
      ...notes.some(note => note.includes('START')) ? ['An older program does not know START: there the experiment has to put the animal in its place by itself.'] : [],
      'On Observe Gallery and Interactive Mazes it is brighter: there every light counts twice.',
    ],
  }
}

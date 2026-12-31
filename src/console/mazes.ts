// One maze of v0.3, as the list of experiments needs it: read from the text of a file, the size of its floor, what
// is wrong with it, and what tells it from every other maze. Plain functions without a framework or the DOM.
//
// A maze is its JSON as the stimulus window gets it (src/compat/v0/config.ts). Its _basePath is where the paths of
// its images begin, or an object with the images themselves, in base64 by these paths
// (src/utils/resolveAssetPath.js).
//
// Nothing heavy comes with this module. three.js and the compiler, on which src/services/mazeText.ts builds, are
// loaded with the first file that is no plain maze: an experiment of the scene designer, or a file that is no JSON,
// of which it tells the line.
import type { V0SceneConfig } from '../compat/v0/config.ts'
import { checkMaze } from '../scenes/mazeCheck.ts'
import type { MazeProblem } from '../scenes/mazeCheck.ts'
import { resolveAssetPath } from '../utils/resolveAssetPath.js'
import { planOf } from './plan.ts'

export type { MazeProblem }

type Block = Record<string, unknown>
/** Images in base64, by the paths by which the maze names them */
type Images = Record<string, string>

const isBlock = (value: unknown): value is Block => typeof value === 'object' && value !== null && !Array.isArray(value)

/** The images of a maze that has them in it; null if they lie elsewhere */
export const ownImages = ({ _basePath: base }: V0SceneConfig): Images | null => isBlock(base) ? base as Images : null

/** Why something is no maze that a window can show, in words; '' if it is one */
export function whyNoMaze(value: unknown): string {
  const { name, objects } = isBlock(value) ? value : {}
  const missing = [!name && '"name"', !objects && '"objects"'].filter(Boolean)
  if (missing.length) return `This is no maze: it has no ${missing.join(' and no ')}.`
  if (!Array.isArray(objects)) return 'This is no maze: its "objects" are not a list.'
  const odd = objects.findIndex(object => !isBlock(object) || !isBlock(object.geometry))
  return odd < 0 ? '' : `This maze cannot be shown: number ${odd + 1} of its "objects" has no "geometry": { ... }.`
}

// ---- from the text of a file ----

export interface MazeSource {
  /** Where the images beside the file are (electron/mazeFiles.cjs) */
  basePath?: string | null
  /** Instead of that: reads an image beside the file, by the path that the file has for it. The maze then gets its
   *  images into it */
  read?: (path: string) => Promise<ArrayBuffer>
}

export interface MazesOfFile {
  /** Of an experiment one for each of its worlds, the one in which it starts first */
  mazes: V0SceneConfig[]
  /** What a session does not show of an experiment, or shows otherwise: sentences */
  notes: string[]
}

/** The mazes in the text of a file. Throws an error that says what is wrong with it, and where */
export async function mazesOf(text: string, { basePath, read }: MazeSource = {}): Promise<MazesOfFile> {
  const json = text.replace(/^\ufeff/, '') // a byte order mark, which the editors of Windows like to write
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    // Told below, with the line
  }
  if (value !== undefined && !(isBlock(value) && ('format' in value || 'worlds' in value))) {
    const why = whyNoMaze(value)
    if (why) throw new Error(why)
    const maze = value as V0SceneConfig & { basePath?: string }
    if (read && needsFolder(maze)) return { mazes: [await withImages(maze, read)], notes: [] }
    return { mazes: [{ ...maze, _basePath: basePath || maze.basePath || '' }], notes: [] }
  }
  const { mazesFromText } = await import('../services/mazeText.ts')
  const { mazes, notes } = await mazesFromText(json, { basePath, read })
  return { mazes: mazes as V0SceneConfig[], notes }
}

/** One that cannot be read is left out: problemsOf() tells of it */
async function withImages(maze: V0SceneConfig, read: NonNullable<MazeSource['read']>): Promise<V0SceneConfig> {
  const images: Images = {}
  await Promise.all(imagesOf(maze).map(async (path) => {
    try {
      images[path] = base64(new Uint8Array(await (isBeside(path) ? read(path) : fetched(path))))
    } catch (error) {
      console.warn(`The image ${path} of ${maze.name} cannot be read:`, error)
    }
  }))
  return { ...maze, _basePath: images as unknown as string }
}

/** One of the program's own images: a maze that has any image in it has to have all of them */
async function fetched(path: string): Promise<ArrayBuffer> {
  const url = resolveAssetPath(path)
  if (!await isServed(url)) throw new Error('it is not there')
  return (await fetch(url)).arrayBuffer()
}

function base64(bytes: Uint8Array): string {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}

// ---- what a list says of it ----

/** The paths of its images, as it writes them, each once */
function imagesOf({ skybox, objects = [] }: V0SceneConfig): string[] {
  const paths: unknown[] = [skybox, ...objects.map(({ material }) => material?.map)]
  return [...new Set(paths.filter((path): path is string => typeof path === 'string' && path !== ''))]
}

/**
 * How large its floor is, '40 × 200 cm': to the side, and in the direction in which the animal looks at the start.
 * What counts as a floor is what the map draws as one (plan.ts). '' if there is none, or if its place is no number
 */
export function floorOf({ objects = [] }: V0SceneConfig): string {
  const floors = objects.map(object => planOf({ objects: [object] })).filter(plan => plan.floors.length)
  if (!floors.length) return ''
  const { x0, x1, z0, z1 } = floors.map(({ bounds }) => bounds).reduce((a, b) =>
    ({ x0: Math.min(a.x0, b.x0), x1: Math.max(a.x1, b.x1), z0: Math.min(a.z0, b.z0), z1: Math.max(a.z1, b.z1) }))
  const across = Math.round(x1 - x0), along = Math.round(z1 - z0)
  return Number.isFinite(across + along) ? `${across} \u00d7 ${along} cm` : ''
}

/** Which of its images are there, by the paths by which it names them. Nothing is loaded for it */
export async function imagesThere(config: V0SceneConfig): Promise<Set<string>> {
  const own = ownImages(config), images = imagesOf(config)
  const found = await Promise.all(images.map(path =>
    own ? path in own : isServed(resolveAssetPath(path, config._basePath))))
  return new Set(images.filter((_, i) => found[i]))
}

async function isServed(url: string): Promise<boolean> {
  if (/^https?:/i.test(url)) return true // somewhere in the network, which a rig may not have now
  try {
    const { ok, headers } = await fetch(url, { method: 'HEAD' })
    // The development server answers an unknown path with the app's page instead of an error
    return ok && !headers.get('content-type')?.startsWith('text/html')
  } catch {
    return false
  }
}

/** Whether an image is missing. That can change without a change of the maze */
export const lacksImages = (config: V0SceneConfig, there: ReadonlySet<string>): boolean =>
  there.size < imagesOf(config).length

/**
 * What the check of its file says (src/scenes/mazeCheck.ts), as far as it holds for the maze as it is here. `there`:
 * its images that are there. `isImported`: its file may have been anywhere, and its images may be gone from there
 */
export function problemsOf(config: V0SceneConfig, there: ReadonlySet<string>, isImported: boolean): MazeProblem[] {
  const own = ownImages(config), isGone = isImported && !there.size && needsFolder(config)
  const at = (pointer: string) => pointer.split('/').slice(1).reduce<any>((value, key) => value?.[key], config)
  // An image that the maze has in it need not be named like a file
  const problems = checkMaze(config, path => isGone || there.has(path)).filter(({ pointer }) =>
    !own || !(pointer === '/skybox' || pointer.endsWith('/material/map')) || !(at(pointer) in own))
  if (!isGone) return problems
  const { _mazeDir: folder } = config as { _mazeDir?: string } // versions of early 2026 kept it
  return [{
    severity: 'error', pointer: '',
    message: `Its images cannot be found, such as ${imagesOf(config)[0]}. Its folder has been moved, or an older version ` +
      `imported it. Import its file again${folder ? `, which was in ${folder}` : ''}.`
  }, ...problems]
}

// ---- whether two are the same ----

const files = new WeakMap<V0SceneConfig, string>()

/** All that the file of a maze says, without where it was found */
export function fileOf(config: V0SceneConfig): string {
  let text = files.get(config)
  if (text === undefined) {
    const { _basePath, _mazeDir, ...file } = config as V0SceneConfig & { _mazeDir?: string }
    files.set(config, text = JSON.stringify(file))
  }
  return text
}

/** Whether the path of an image starts in the folder of its maze */
const isBeside = (path: string): boolean => resolveAssetPath(path, 'one/') !== resolveAssetPath(path, 'other/')
/** Whether it shows other images if its folder is another */
export const needsFolder = (config: V0SceneConfig): boolean => !ownImages(config) && imagesOf(config).some(isBeside)

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * SHA-256 of all that a maze is: the same for the same file from the same folder, and also from another one if it
 * has no images there. Images that lie beside the file count by their paths only
 */
export async function hashOf(config: V0SceneConfig): Promise<string> {
  const { _basePath: base, _mazeDir: folder, ...file } = config as V0SceneConfig & { _mazeDir?: string }
  const own = ownImages(config)
  if (!own) return sha256(fileOf(config) + (needsFolder(config) ? `\n${base || folder || ''}` : ''))
  // Images that the maze has in it count by what they show. The numbers in their names differ from one import of a
  // file to the next (src/services/mazeText.ts)
  const hashes = new Map<string, string>()
  await Promise.all(Object.entries(own).map(async ([name, image]) => { hashes.set(name, await sha256(image)) }))
  return sha256(JSON.stringify(file, (key, value) => key === 'map' || key === 'skybox' ? hashes.get(value) ?? value : value))
}

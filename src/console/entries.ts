// What stands in the list of experiments: an entry for each experiment file with the maze that it names, one for each
// pair of a maze and an experiment that a person has made, one for each experiment of v1, and the mazes that no entry
// uses. createShelf() sorts what has been read, entriesOf() makes the entries of it. Without a framework:
// src/stores/library.ts does the reading and gives the pages the result.
//
// An experiment of v1 is a file of the scene designer, which has its worlds and its task in it. Nothing of it is kept
// here: electron/designs.cjs reads the file at every look, and says what is wrong with it.
//
// Imported mazes and pairs lie in the two stores of the lists of v0.3 (src/storage.js), in the form that these lists
// read, so that nothing is lost on the way back to them: a scene { id, config } for a maze, and under the same id the
// experiment that was chosen for it. Two fields of a scene are new, and those lists pass over them: `path`, the file
// that was imported, and `shipped`, the name of a maze of public/mazes that somebody has paired. That one is taken
// from its file each time, so that an edit counts; its config here is what those lists show.
//
// - v0.3 had three lists, and an id tells of which one it is: gallery_custom_, physics_custom_ or serial_custom_ and
//   the time of the import; the oldest have custom_ alone. A maze that is in several lists is one maze here.
// - Only what begins with serial_custom_ can be a pair, because the id decides which page the window shows.
// - A scene never changes. A file that is imported once more gets another id.
import type { V0SceneConfig } from '../compat/v0/config.ts'
import type { LibraryDesign } from '../electron.d.ts'
import { fileOf, hashOf, mazesOf, needsFolder, ownImages, whyNoMaze } from './mazes.ts'
import type { MazeProblem } from './mazes.ts'
import { changedDesign, changedSince } from './records.ts'
import type { SessionRecord } from './records.ts'

/** How the id of a pair begins, and that of an experiment in the maze that it names */
export const PAIR = 'serial_custom_'
export const OWN = 'serial_custom_experiment_'
/** ... and that of an experiment of v1 */
export const DESIGN = 'design:'

export interface Maze {
  /** The same at every start */
  id: string
  /** For the list. An imported one that shares its name with another has the time of its import, too */
  name: string
  /** What its file says of it */
  about: string
  isImported: boolean
  /** The file that it was imported from; '' if nobody knows, or if it lies in public/mazes */
  path: string
  /** As the stimulus window, the live view and the map get it, with the place of its images in _basePath. null if it
   *  cannot be read */
  config: V0SceneConfig | null
  /** SHA-256: another one as soon as it is another maze. '' if it cannot be read */
  hash: string
  /** Why it can neither be shown nor run, in words; '' if it can */
  problem: string
  /** The size of its floor, '40 × 200 cm'; '' without a floor, and as long as nobody knows, as `problems` */
  floor: string
  /** What the check of its file says; null until the maze has been looked at, and if it has a `problem` */
  problems: MazeProblem[] | null
}

/** An experiment file */
export interface Experiment {
  file: string
  /** Without its ending, unless another one would have the same name */
  name: string
  /** The first sentence of the file */
  about: string
  /** The maze that it names; null if it names none */
  maze: string | null
  /** SHA-256 of the file; '' if it cannot be read. Then it cannot run in any maze */
  hash: string
  /** Whether it wants open edges, over which the animal can fall */
  isFalling: boolean
  /** What is wrong with it, or with the maze that it names; '' if nothing is */
  problem: string
}

export interface Entry {
  /** The same at every start, and the id of its window (openScene) */
  id: string
  /** Those of the experiment */
  name: string
  file: string
  about: string
  /** An experiment of v1, as its file is now. It has worlds of its own and no maze; null for one of v0.3 */
  design: Omit<LibraryDesign, 'file' | 'name' | 'about' | 'problem'> | null
  /** null if there is none */
  maze: Maze | null
  /** Whether a person has made it: only then can it be paired anew or taken off the list */
  isPair: boolean
  /** Why it cannot run, in words; '' if it can */
  problem: string
  /** Those of its maze that matter to this experiment; null until they are known */
  problems: MazeProblem[] | null
  /** How many of them are errors, with which a session does not show what the file says. The others are warnings */
  errors: number
  lastRun: SessionRecord | null
  lastRehearsal: SessionRecord | null
  /** What has changed since that rehearsal, as in 'The maze has changed'; '' if nothing has, or if there was none */
  changedSince: string
}

// ---- what is read ----

/** What Electron's main process finds in experiments/, public/mazes and public/experiments, with the experiments of v1
 *  that somebody has added (getLibrary, electron/preload.cjs) */
export interface Library {
  experiments: ReadonlyArray<Omit<Experiment, 'name' | 'problem'> & { problem?: string }>
  mazes: ReadonlyArray<{ name: string, content: string | null, basePath: string, hash: string, problem?: string }>
  designs?: readonly LibraryDesign[]
}
export interface StoredScene { id: string, config: V0SceneConfig, path?: string, shipped?: string }
/** The experiment that was chosen for a scene. In versions of 2025 it could be a JavaScript file, which no longer
 *  runs */
export interface StoredFile { name?: string, filename?: string, type?: string, content?: string }
export type Stored<T> = Readonly<Record<string, T>>

/** A pair, and the scenes in which it is stored: one, or several that say the same */
export interface Pair { id: string, file: string, maze: Maze, scenes: string[] }

export interface Shelf {
  experiments: Experiment[]
  /** Those of public/mazes, then the imported ones, each once */
  mazes: Maze[]
  pairs: Pair[]
  /** The experiments of v1, no two with one name */
  designs: LibraryDesign[]
  /** The scenes in which an imported maze is stored, by its id */
  scenesOf: ReadonlyMap<string, readonly string[]>
  /** Of an imported maze that is the same as one of public/mazes the id of that one, by its own */
  copyOf: ReadonlyMap<string, string>
}

const experimentOf = (file?: StoredFile): string => {
  const name: unknown = file?.type === 'python' && (file.filename || file.name)
  return typeof name === 'string' ? name : ''
}

/** When a scene was imported, ms; null if its id does not tell */
const importedAt = (id: string): number | null => Number(/_(\d{12,})$/.exec(id)?.[1]) || null

/** A maze of public/mazes of which nothing is known yet but its name */
const shippedAs = (name: string, more: Partial<Maze>): Maze => ({
  id: name, name, about: '', isImported: false, path: '', config: null, hash: '', problem: '', floor: '', problems: null, ...more
})

/** Sorts what was read. A maze that it has seen before and that has not changed since has the same config as then */
export function createShelf() {
  const shipped = new Map<string, Maze>(), imported = new Map<string, Maze>()

  async function shippedMaze({ name, content, basePath, hash, problem = '' }: Library['mazes'][number]): Promise<Maze> {
    const known = shipped.get(name)
    if (known && hash && known.hash === hash) return known
    const maze = shippedAs(name, { hash, problem })
    try {
      const [config] = content === null ? [] : (await mazesOf(content, { basePath })).mazes
      if (config) Object.assign(maze, { config, about: aboutOf(config) })
      else maze.problem ||= `The file of the maze ${name} cannot be read.`
    } catch (error) {
      maze.problem ||= `The file of the maze ${name} cannot be read. ${error instanceof Error ? error.message : error}`
    }
    shipped.set(name, maze)
    return maze
  }

  async function importedMaze(id: string, { config, path = '' }: Partial<StoredScene>): Promise<Maze> {
    const known = imported.get(id)
    if (known) return known
    let problem = whyNoMaze(config)
    const isMaze = !problem
    if (!isMaze) problem += ' Import its file again.'
    // Each list of v0.3 has a maze of its own of the world of an experiment (src/services/mazeText.ts)
    else if (!id.startsWith(PAIR) && ownImages(config!)) {
      problem = 'It was made for a list of older versions, for which its world was moved and lit otherwise. ' +
        'Import the file of the experiment again.'
    }
    const maze: Maze = {
      id, name: String(config?.name || id), about: isMaze ? aboutOf(config!) : '', isImported: true, path,
      config: isMaze ? config! : null, hash: isMaze ? await hashOf(config!) : '', problem, floor: '', problems: null
    }
    imported.set(id, maze)
    return maze
  }

  return async function sort(
    library: Library, scenes: Stored<Partial<StoredScene> | null>, files: Stored<StoredFile>
  ): Promise<Shelf> {
    const own = new Map<string, Maze>(), distinct = new Map<string, Maze>()
    for (const maze of library.mazes) own.set(maze.name, await shippedMaze(maze))

    const pairs = new Map<string, Pair>(), scenesOf = new Map<string, string[]>()
    const ids = Object.keys(scenes).filter(id => !id.startsWith(OWN))
      .sort((a, b) => (importedAt(a) ?? 0) - (importedAt(b) ?? 0))
    for (const id of ids) {
      const scene = scenes[id] ?? {}
      let maze: Maze
      if (scene.shipped) {
        maze = own.get(scene.shipped) ??
          shippedAs(scene.shipped, { problem: `There is no maze '${scene.shipped}' in public/mazes any more.` })
      } else {
        const found = await importedMaze(id, scene), key = found.hash || id
        maze = distinct.get(key) ?? found
        distinct.set(key, maze)
        scenesOf.set(maze.id, [...scenesOf.get(maze.id) ?? [], id])
      }
      const file = id.startsWith(PAIR) ? experimentOf(files[id]) : '', key = `${maze.id}\n${file}`
      if (!file) continue
      if (pairs.has(key)) pairs.get(key)!.scenes.push(id)
      else pairs.set(key, { id, file, maze, scenes: [id] })
    }

    const originals = new Map([...own.values()].flatMap(maze => maze.config ? [[fileOf(maze.config), maze]] : []))
    const copyOf = new Map([...distinct.values()].flatMap(({ id, config }) => {
      const original = config && originals.get(fileOf(config))
      if (!original) return []
      // Versions of 2026 wrote the folder as the app serves it
      const isThere = [original.config!._basePath, `mazes/${original.name}/`].includes(config._basePath)
      // Nobody has compared the images that a maze has in it with those in the folder: they may be others
      return isThere || !(needsFolder(config) || ownImages(config)) ? [[id, original.id]] : []
    }))

    const mazes = toldApart([...own.values(), ...distinct.values()])
    return {
      experiments: library.experiments.map(({ problem, ...experiment }) => ({
        ...experiment, name: nameOf(experiment.file, library.experiments),
        problem: problem || (experiment.hash ? '' : 'Its file cannot be read.')
      })),
      mazes: [...mazes.values()],
      pairs: [...pairs.values()].map(pair => ({ ...pair, maze: mazes.get(pair.maze.id) ?? pair.maze })),
      designs: named(library.designs ?? []),
      scenesOf,
      copyOf
    }
  }
}

const aboutOf = ({ _about, description }: V0SceneConfig & { _about?: string }): string =>
  String(_about || description || '')

/** hallway04 for hallway04_experiment.py */
function nameOf(file: string, all: ReadonlyArray<{ file: string }> = []): string {
  const short = (name: string) => name.replace(/(_experiment)?\.py$/, '')
  return all.some(other => other.file !== file && short(other.file) === short(file)) ? file : short(file)
}

/**
 * The mazes by their ids, no two of them with one name: an imported one that shares its name also gets the time of
 * its import, which does not change when another one goes, as a number would
 */
function toldApart(mazes: readonly Maze[]): Map<string, Maze> {
  const isShared = (names: readonly string[], i: number) =>
    mazes[i]!.isImported && names.filter(name => name === names[i]).length > 1
  const withTime = ({ id, name }: Maze, more?: Intl.DateTimeFormatOptions) => {
    const time = importedAt(id), at = new Date(time ?? 0), isThisYear = at.getFullYear() === new Date().getFullYear()
    const inWords = at.toLocaleString('en-GB', {
      day: 'numeric', month: 'short', ...(!isThisYear && { year: 'numeric' }), hour: '2-digit', minute: '2-digit', ...more
    })
    return `${name} (${time === null ? id : inWords})`
  }
  const own = mazes.map(({ name }) => name)
  const timed = mazes.map((maze, i) => isShared(own, i) ? withTime(maze) : maze.name)
  return new Map(mazes.map((maze, i) => [maze.id, {
    ...maze, name: isShared(timed, i) ? withTime(maze, { second: '2-digit', fractionalSecondDigits: 3 }) : timed[i]!
  }]))
}

/** Those that share a title, as a copy does with its original, also have the name of their file. If that is the same too, as when the designer has
 *  saved a ready-made one under the name that it proposes, the folder tells them apart, and the path if that does not */
function named(designs: readonly LibraryDesign[]): LibraryDesign[] {
  const isShared = (names: readonly string[], i: number) => names.filter(name => name === names[i]).length > 1
  const titles = designs.map(({ name }) => name)
  const withFile = designs.map(({ name, file }, i) => isShared(titles, i) ? `${name} (${file.replace(/\.experiment\.json$/, '')})` : name)
  const withFolder = designs.map(({ name, isShipped, path }, i) => !isShared(withFile, i) ? withFile[i]!
    : `${name} (${isShipped ? 'ready-made' : `in ${path.split(/[\\/]/).at(-2)}`})`)
  return designs.map((design, i) => ({ ...design, name: isShared(withFolder, i) ? `${design.name} (${design.path})` : withFolder[i]! }))
}

// ---- what the pages get ----

export type Facts = Pick<Maze, 'floor' | 'problems'>

/** For what is known of a maze: it holds as long as this stays the same */
export const keyOf = ({ id, hash }: Maze): string => `${id} ${hash}`

/** The entries, and the mazes that none of them uses. `facts`: what a look at the mazes has shown, by keyOf() */
export function entriesOf(
  { experiments, mazes, pairs, designs, copyOf }: Shelf, facts: ReadonlyMap<string, Facts>, records: readonly SessionRecord[]
): { entries: Entry[], mazes: Maze[] } {
  const all = new Map(mazes.map(maze => [maze.id, { ...maze, ...facts.get(keyOf(maze)) }]))

  function entryOf(id: string, file: string, maze: Maze | null, isPair: boolean, problem: string): Entry {
    const experiment = experiments.find(one => one.file === file)
    const problems = maze?.problems?.filter(({ message }) =>
      // The check offers this class as the way out, and the experiment takes it
      !(experiment?.isFalling && message.includes('FallingHallwayExperiment'))) ?? null
    const own = records.filter(record => record.entry === id && record.experiment === file)
    const lastRehearsal = own.find(({ isRehearsal }) => isRehearsal) ?? null
    return {
      id, name: experiment?.name ?? nameOf(file), file, about: experiment?.about ?? '', design: null, maze, isPair, problem, problems,
      errors: problems?.filter(({ severity }) => severity === 'error').length ?? 0,
      lastRun: own.find(({ isRehearsal }) => !isRehearsal) ?? null, lastRehearsal,
      changedSince: lastRehearsal ? changedSince(lastRehearsal, experiment?.hash ?? '', maze?.hash ?? '') : ''
    }
  }
  const pairOf = ({ id, file, maze }: Pair, problem: string) =>
    entryOf(id, file, all.get(maze.id) ?? maze, true, problem || maze.problem)

  const entries = experiments.flatMap(({ file, maze: name, hash, problem }) => {
    const maze = name === null ? null : all.get(name) ?? null, its = pairs.filter(pair => pair.file === file)
    const without = name === null ? 'It names no maze. Set MAZE in its file, or pair a maze with it.'
      : `There is no maze '${name}' in public/mazes.`
    const own = entryOf(OWN + file, file, maze, false, problem || (maze ? maze.problem : without))
    // The same maze and experiment once more, as the lists of v0.3 needed it. An edit of the file makes them differ
    const others = its.filter(pair => !maze || (pair.maze.id !== maze.id && copyOf.get(pair.maze.id) !== maze.id))
    return [
      // Of one that names no maze there is nothing to say once a person has given it one
      ...name === null && !problem && its.length ? [] : [own],
      ...others.map(pair => pairOf(pair, hash ? '' : problem))
    ]
  })
  const gone = pairs.filter(({ file }) => !experiments.some(experiment => experiment.file === file))
  entries.push(...gone.map(pair => pairOf(pair, `There is no file ${pair.file} in the folder experiments.`)))
  entries.push(...designs.map(({ file, name, about, problem, ...design }): Entry => {
    // The folder of the program may be another one tomorrow, but its files are the same
    const id = DESIGN + (design.isShipped ? file : design.path), own = records.filter(record => record.entry === id)
    const lastRehearsal = own.find(({ isRehearsal }) => isRehearsal) ?? null
    return {
      id, name, file, about, design, maze: null, isPair: false, problem, problems: [], errors: 0,
      lastRun: own.find(({ isRehearsal }) => !isRehearsal) ?? null, lastRehearsal, changedSince: lastRehearsal ? changedDesign(lastRehearsal, design.hash) : ''
    }
  }))

  const used = new Set(entries.map(({ maze }) => maze?.id))
  return { entries, mazes: [...all.values()].filter(({ id }) => !used.has(id) && !copyOf.has(id)) }
}

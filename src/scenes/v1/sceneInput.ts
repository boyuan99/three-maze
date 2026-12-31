// What the v1 experiment scene is opened from: an experiment file (ADR-0005) with its task and all of its
// worlds, or a v0 maze of public/mazes. Either gives the scene its two halves, what the motion worker takes
// the agent through and what the render host draws, from one description, so that the animal runs into what
// it sees.
//
// An experiment file is read and compiled as in the scene designer (src/experiment, src/compiler): what
// is an error there is one here, in the same words, and nothing starts. Its lengths, defaults, planned
// trials and the settings of the renderer are what the compiler says, and its images lie beside it. A
// session can have trials of its own, by the seed that it has drawn, and starts with what the operator has
// chosen for the settings that the experiment offers.
// Whether the agent can move where it is put is for the motion worker to find out
// (src/motion/experiment.ts). The session record gets the hash of the file as it was read here
// (docs/data-format-v1.md, section 10), since a file may be edited after the session.
import { compileExperiment } from '../../compiler/compileExperiment.ts'
import { sha256Hex } from '../../compiler/hash.ts'
import { sceneOf } from '../../compiler/ir.ts'
import type { CompiledExperiment } from '../../compiler/ir.ts'
import { v0Manifest } from '../../compiler/physics/fromV0.ts'
import { sortDiagnostics } from '../../experiment/diagnostics.ts'
import type { Diagnostic } from '../../experiment/diagnostics.ts'
import { parseExperimentText } from '../../experiment/parse.ts'
import type { Id } from '../../experiment/types.ts'
import type { ColliderManifest } from '../../motion/manifest.ts'
import type { WorkerExperiment } from '../../motion/port.ts'
import { workerExperiment } from '../../motion/workerExperiment.ts'
import { failedAssets, loadPublicMaze, loadSceneContent, loadV0Content } from '../../render/index.ts'
import type { AssetLoaders, RenderAsset, RenderContent } from '../../render/index.ts'
import { fetchBytes } from '../../render/publicMaze.ts'

/** How the scene reaches the files of the app; tests pass their own */
export interface SceneFiles {
  /** Reads a JSON file the app serves, null if there is none; default fetch */
  fetchJson?(url: string): Promise<unknown>
  /** Reads the bytes of an experiment file the app serves, null if there is none; default fetch */
  fetchBytes?(url: string): Promise<Uint8Array | null>
  loaders: Pick<AssetLoaders, 'texture' | 'skybox'> & Partial<AssetLoaders>
  /** The build of Rapier that the motion worker runs (ADR-0001 R8); the compiler loads none */
  rapierVersion: string
}

/** What there is to say about either, for the console */
interface Told {
  /** What became of the colliders, one line each */
  notes: string[]
  /** What is not as it is written, or not as it will be */
  warnings: string[]
}

/** A v0 maze: one world without a name of its own, and no task */
export interface MazeInput extends Told {
  experiment?: undefined
  manifest: ColliderManifest
  content: RenderContent
}

/** An experiment with every world that a session of it can come to */
export interface ExperimentInput extends Told {
  /** For the motion worker: the task, and each world's colliders, zones and spawns */
  experiment: WorkerExperiment
  /** All that was compiled, for the walker of a rehearsal, which has to know the floors */
  compiled: CompiledExperiment
  /** What is seen of each world, by its id, with the renderer settings of the file, the same for all */
  contents: Record<Id, RenderContent>
  /** The file, as one more asset that was loaded: its SHA-256 says afterwards which version of it ran */
  file: RenderAsset
}

/** A v0 maze by its name in public/mazes, through the v0 bridge and the v0 reference loader (TS-28) */
export async function openMaze(name: string, files: SceneFiles): Promise<MazeInput> {
  const maze = await loadPublicMaze(name, files.fetchJson)
  const { manifest, notes } = v0Manifest(maze, { rapierVersion: files.rapierVersion })
  const content = await loadV0Content(maze, files.loaders)
  return { manifest, content, notes, warnings: content.diagnostics }
}

/** A part of a path: no way up, out of the app, or into a hidden folder */
const PART = /^[^./\\:][^/\\:]*$/

/** Whether this can be the path of an experiment file from the root of the app: experiments/x/x.experiment.json */
export const isExperimentPath = (path: string): boolean =>
  path.endsWith('.experiment.json') && path.replace(/^\//, '').split('/').every(part => PART.test(part))

const urlOf = (path: string): string => path.split('/').map(encodeURIComponent).join('/')

/** A diagnostic as the scene's screen shows it: its code, its place in the file and the words of the check */
const said = ({ code, pointer, message }: Diagnostic): string => `${code}${pointer && ` ${pointer}`}: ${message}`

/** Lines on the screen at once; the rest can wait until these are repaired */
const MOST_LINES = 8

/** Why nothing can start, for the scene's screen: what it is, then a line for each */
const refusal = (what: string, lines: readonly string[]): Error => {
  const more = lines.length > MOST_LINES ? [`and ${lines.length - MOST_LINES} more`] : []
  return new Error([what, ...lines.slice(0, MOST_LINES), ...more].join('\n'))
}

/** Throws if an image did not load. Each is named once, by its file, in however many worlds it is seen */
export function checkImages(contents: readonly RenderContent[]): void {
  const failed = new Map(contents.flatMap(failedAssets).map(({ url, status, error }) => [url, error ?? status]))
  if (!failed.size) return
  throw refusal(failed.size === 1 ? 'An image could not be loaded:' : `${failed.size} images could not be loaded:`,
    Array.from(failed, ([url, reason]) => `${url.split('/').map(decodeURIComponent).join('/')}: ${reason}`))
}

/** An experiment file that lies outside of the app: what is in it, and the address of its folder, where its images are */
export interface GivenFile { bytes: Uint8Array, base: string }

/** What one session has of its own, and not from the file: the seed of its trials, and values by the ids of the variables that are settings */
export interface OwnOfSession { seed?: number, settings?: Readonly<Record<Id, number>> }

/** An experiment file by its path in the app, or one that is given; an Error with the compiler's words if it cannot run */
export async function openExperiment(
  path: string, files: SceneFiles, { given, seed, settings }: { given?: GivenFile } & OwnOfSession = {},
): Promise<ExperimentInput> {
  const url = given ? given.base + urlOf(path) : `/${urlOf(path.replace(/^\//, ''))}`
  const bytes = given ? given.bytes : await (files.fetchBytes ?? fetchBytes)(url)
  if (bytes === null) throw new Error(`there is no experiment file ${path} in the app`)
  const { value, diagnostics: syntax } = parseExperimentText(new TextDecoder().decode(bytes))
  const compiled = value === undefined ? null : compileExperiment(value, { rapierVersion: files.rapierVersion, seed, variables: settings })
  const found = [...syntax, ...compiled?.diagnostics ?? []]
  const errors = found.filter(({ severity }) => severity === 'error')
  if (errors.length || !compiled?.ir) throw refusal(`${path} cannot run:`, errors.map(said))
  const { ir, worlds } = compiled, ids = Object.keys(ir.worlds)
  const folder = url.slice(0, url.lastIndexOf('/') + 1)
  // One set of loaders for all worlds: what they have in common is read once and is on the GPU once
  const loaders: AssetLoaders = { loads: () => [], ...files.loaders }
  const contents = await Promise.all(ids.map(id =>
    loadSceneContent(sceneOf(ir, id), loaders, image => folder + urlOf(image))))
  return {
    experiment: workerExperiment(path.slice(path.lastIndexOf('/') + 1, -'.experiment.json'.length), compiled, settings),
    compiled: ir,
    contents: Object.fromEntries(ids.map((id, i) => [id, { ...contents[i], settings: ir.renderer }])),
    // Its id in the session record is made of `url` (assetHashes), and its hash of the file as it lies on the
    // disk, so that any other tool gives the same for it
    file: {
      kind: 'experiment', url: 'experiment', pointer: '', loaded: true, status: 'loaded', error: null,
      sha256: sha256Hex(bytes)
    },
    notes: ids.flatMap(id => worlds[id].notes.map(note => (ids.length > 1 ? `${id}: ${note}` : note))),
    warnings: [...sortDiagnostics(found).map(said), ...contents.flatMap(({ diagnostics }) => diagnostics)]
  }
}

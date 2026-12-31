// A stand-in for what Electron's main process does for the list of experiments (src/stores/library.ts): the folders
// experiments/ and public/mazes, the stores in the user-data folder, the dialog and the images, in memory. A test
// changes them as a person or another version would. What goes over the bridge is a copy, as in Electron.
import { vi } from 'vitest'
import type { Library, StoredFile } from '../../../src/console/entries.ts'
import type { Added, SessionRecord } from '../../../src/console/records.ts'
import { maze, sha256 } from './sampleMazes.ts'

interface ExperimentFile { about?: string, maze?: string | null, isFalling?: boolean, version?: number, problem?: string, isUnreadable?: boolean }
interface MazeFile { text: string, images?: Record<string, string>, problem?: string }
/** A file of the scene designer, by its path, or by its name in public/experiments */
interface DesignFile { name: string, worlds?: string[], version?: number, problem?: string, content?: string }

export function libraryRig() {
  const rig = {
    /** experiments/ */
    experiments: {} as Record<string, ExperimentFile>,
    /** public/mazes */
    mazes: {} as Record<string, MazeFile>,
    /** public/experiments, the files that lie elsewhere on the disk, and which of those are on the list */
    shipped: {} as Record<string, DesignFile>,
    disk: {} as Record<string, DesignFile>,
    added: [] as string[],
    /** customScenes.json, controlFiles.json and the records of the sessions */
    scenes: {} as Record<string, any>,
    files: {} as Record<string, StoredFile>,
    sessions: [] as unknown[],
    /** The sessions whose records were deleted, and how many files each had that were there */
    discarded: [] as string[],
    filesOfEach: 1,
    /** The images that are there, by their addresses */
    images: new Set<string>(),
    /** The files beside a file that is dropped, by its path; and what the dialog gives */
    dropped: {} as Record<string, Record<string, Uint8Array>>,
    dialog: null as { name: string, path: string, basePath: string, content: string } | null,
    damages: [] as string[],
    shown: null as object | null,
    /** Functions of window.electron that fail: with an error, or because the disk does not take something */
    fails: new Set<string>(), refuses: new Set<string>(),
    /** What was asked for, in order */
    asked: [] as Array<[what: string, ...args: any[]]>,
    count: (what: string) => rig.asked.filter(([name]) => name === what).length,
    ship: (name: string, config: object = maze(name), images = {}) => { rig.mazes[name] = { text: JSON.stringify(config), images } }
  }

  function library(): Library {
    const mazes = Object.entries(rig.mazes).map(([name, { text, images = {}, problem }]) => ({
      name, content: text, basePath: `maze://${name.toLowerCase()}/`, hash: problem ? '' : sha256(text + JSON.stringify(images)), ...(problem && { problem })
    }))
    const experiments = Object.entries(rig.experiments).sort().map(([file, { about = '', maze = null, isFalling = false, version = 1, problem, isUnreadable }]) => {
      const missing = maze !== null && !rig.mazes[maze] ? `There is no maze '${maze}' in public/mazes` : rig.mazes[maze!]?.problem
      const words = isUnreadable ? 'The file cannot be read: access was denied' : problem ?? missing
      return { file, about, maze, isFalling, hash: isUnreadable ? '' : sha256(`${file} ${maze} ${version}`), ...(words && { problem: words }) }
    })
    const design = (path: string, isShipped: boolean, { name, worlds = ['room'], version = 1, problem = '', content = `{"v": ${version}}` }: DesignFile) => ({
      file: path.split('\\').at(-1)!, path, isShipped, name, about: `About ${name}`, worlds, initialWorld: worlds[0] ?? null, hash: sha256(`${path} ${version}`), look: sha256(`${path} ${version} look`),
      content, basePath: `maze://${name}/`, problem
    })
    const designs = [
      ...Object.entries(rig.shipped).map(([file, one]) => design(`C:\\three-maze\\public\\experiments\\${file}`, true, one)),
      ...rig.added.map(path => design(path, false, rig.disk[path] ?? { name: path, problem: `Its file is not there: ${path}` }))
    ]
    return { experiments, mazes, designs }
  }

  const kept = () => rig.sessions as Array<SessionRecord & { added?: Added }>
  const answers: Record<string, (...args: any[]) => unknown> = {
    getLibrary: library,
    getStoredScenes: () => rig.scenes,
    getStoredControlFiles: () => rig.files,
    storeCustomScene: (scene) => { rig.scenes[scene.id] = scene },
    storeControlFile: (id, file) => { rig.files[id] = file },
    deleteStoredScene: (id) => { delete rig.scenes[id] },
    deleteControlFile: (id) => { delete rig.files[id] },
    getSessionRecords: () => rig.sessions,
    keepSessionRecord: (record: SessionRecord) => {
      if (rig.discarded.includes(record.sessionId)) return null
      const added = kept().find(({ sessionId }) => sessionId === record.sessionId)?.added
      rig.sessions = [{ ...record, ...added && { added } }, ...kept().filter(one => one.sessionId !== record.sessionId)]
      return true
    },
    addToSessionRecords: (ids: string[], what: Added) => {
      rig.sessions = kept().map(one => ids.includes(one.sessionId) ? { ...one, added: { ...one.added, ...what } } : one)
      return true
    },
    discardRehearsals: (ids: string[]) => ids.map((sessionId) => {
      const { isRehearsal, dataFile } = kept().find(one => one.sessionId === sessionId) ?? {}, isGone = isRehearsal === true
      if (isGone) rig.discarded.push(sessionId)
      rig.sessions = kept().filter(one => !rig.discarded.includes(one.sessionId))
      return { sessionId, isGone, files: isGone && dataFile ? rig.filesOfEach : 0, why: isGone ? '' : 'Only a rehearsal can be deleted' }
    }),
    getStoreProblems: () => rig.damages,
    openScene: () => ({ isOpen: true, why: '' }),
    shownScene: () => rig.shown,
    addDesign: (path) => {
      if (!rig.disk[path]) return { isDone: false, why: `Its file is not there: ${path}` }
      rig.added = [...rig.added.filter(one => one !== path), path]
      return { isDone: true, why: '' }
    },
    removeDesign: (path) => {
      rig.added = rig.added.filter(one => one !== path)
      return { isDone: true, why: '' }
    },
    selectMazeFile: () => rig.dialog
  }
  const CHANGES = /^(store|delete)/
  const bridge = Object.fromEntries(Object.entries(answers).map(([name, answer]) => [name, async (...args: unknown[]) => {
    rig.asked.push([name, ...structuredClone(args)])
    if (rig.fails.has(name)) throw new Error(`Error invoking remote method '${name}': Error: EBUSY: resource busy or locked`)
    if (rig.refuses.has(name)) return false
    const given = answer(...structuredClone(args))
    return CHANGES.test(name) ? true : structuredClone(given)
  }]))
  const electron = {
    ...bridge,
    designer: {
      pathOfDropped: (file: File) => Object.keys(rig.dropped).find(path => path.endsWith(file.name)) ?? '',
      readAsset: async (file: string, image: string) => {
        const bytes = rig.dropped[file]?.[image]
        return bytes ? { ok: true, value: { bytes, type: 'image/png' } } : { ok: false, error: 'it is not in the folder of the experiment' }
      }
    }
  }
  vi.stubGlobal('window', Object.assign(new EventTarget(), { electron }))
  vi.stubGlobal('fetch', async (url: string, { method = 'GET' } = {}) => {
    rig.asked.push(['fetch', method, url])
    return new Response(null, { status: rig.images.has(url) ? 200 : 404 })
  })
  return rig
}

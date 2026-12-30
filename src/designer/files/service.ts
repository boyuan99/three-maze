// Where experiments are opened from and saved to. Two services with one interface:
//
// - in Electron, real files through electron/designer.cjs (window.electron.designer);
// - in a browser (the development server without Electron), a file chooser and downloads. A browser
//   gives no access to the images beside a chosen file, so a browser session can edit a saved
//   experiment, but shows its images as missing.
//
// The shipped mazes (public/mazes) open in both, over HTTP, read-only: saving one asks where to.
import type { AssetData, AssetReader } from './assets.ts'
import { imageType, nowhere } from './assets.ts'
import { imageFault } from './imageFault.ts'
import { textOf } from './text.ts'

/** Where the experiment being edited lives. */
export type Origin =
  /** Not saved yet. */
  | { kind: 'new' }
  | { kind: 'file', path: string, name: string, folder: string, sha256: string }
  /** A shipped maze or experiment: read-only. `url`: its address, or its path. */
  | { kind: 'example', url: string, name: string }

export interface Opened {
  origin: Origin
  text: string
  sidecar: string | null
  readAsset: AssetReader
}

export interface SaveContent {
  text: string
  sidecar: string
  /** Images to write, by path. */
  write: Record<string, Uint8Array>
  /** Images that lie in the experiment's folder already: how large each is as it is shown, in bytes; null if none is. */
  copy: Record<string, number | null>
  /** Nothing is unsaved beside it: with the save the backup of the work goes. */
  isAll: boolean
}

export type SaveOutcome =
  /**
   * `readAsset` reads the images where it is now; `missing`: those that are nowhere; `changed`: those that
   * are not what is shown here, because another program has written them since; `renamed`: those that were
   * given another name (NamesTaken); `notBeside`: why the sidecar was not written, if it was not.
   */
  | {
    status: 'saved', origin: Origin, readAsset: AssetReader, missing: string[], changed?: string[],
    renamed?: Readonly<Record<string, string>>, notBeside?: string | null,
  }
  | { status: 'cancelled' }
  /** The file changed on disk since it was read. */
  | { status: 'conflict' }

/**
 * Nothing was written: the folder has other pictures under some of the names, of another experiment
 * perhaps. `names`: a free one for each; `again` saves to the same place once they are used.
 */
export interface NamesTaken {
  status: 'taken'
  names: Readonly<Record<string, string>>
  again: (content: SaveContent) => Promise<SaveOutcome | NamesTaken>
}

export interface RecentFile {
  path: string
  title: string
  openedAt: string
  /** A small plan drawing (SVG text), or null. */
  plan: string | null
  /** No longer where it was; null if its drive has not answered yet. */
  missing: boolean | null
}

export interface DraftRecord {
  id: string
  savedAt: string
  /** The path of the file it belongs to, or null for one never saved. */
  path: string | null
  /** The SHA-256 of that file when it was read or saved last: it may have been changed since. */
  known?: string | null
  title: string
  text: string
  /** What was typed and cannot be read as an experiment yet. */
  typed?: string | null
  sidecar: string
  /** Images not on disk, base64 by path. */
  assets: Record<string, string>
}

export interface FileService {
  open(): Promise<Opened | null>
  openPath(path: string): Promise<Opened>
  /** A file dropped on the window. */
  openDropped(file: File): Promise<Opened>
  save(origin: Origin, content: SaveContent, options?: { force?: boolean }): Promise<SaveOutcome | NamesTaken>
  saveAs(suggested: string, origin: Origin, content: SaveContent): Promise<SaveOutcome | NamesTaken>
  chooseImages(options?: { sky?: boolean }): Promise<Array<AssetData & { name: string }>>
  recent(): Promise<RecentFile[]>
  addRecent(path: string, title: string, plan: string | null): Promise<void>
  removeRecent(path: string): Promise<void>
  exportV0(name: string, text: string, write: Record<string, Uint8Array>): Promise<string | null>
  saveDrawing(name: string, svg: string, png: Uint8Array): Promise<string | null>
  drafts(): Promise<DraftRecord[]>
  writeDraft(draft: DraftRecord): Promise<void>
  removeDraft(id: string): Promise<void>
}

/** The answer of every Electron handler (electron/designer.cjs) */
type Answer<T> = { ok: true, value: T } | { ok: false, error: string }

interface ReadFile {
  path: string, name: string, folder: string, bytes: Uint8Array, sha256: string, sidecar: Uint8Array | null
  /** A design that ships with the program, which others open by its path. */
  isShipped: boolean
}
interface Saved {
  path: string, name: string, folder: string, sha256: string, missing: string[], changed: string[], notBeside: string | null
}
/** Nothing was written: images need other names there. */
interface Taken { path: string, taken: Record<string, string> }

/** window.electron.designer (electron/preload.cjs) */
export interface DesignerBridge {
  open(): Promise<Answer<ReadFile | null>>
  openPath(path: string): Promise<Answer<ReadFile>>
  pathOfDropped(file: File): string
  save(request: unknown): Promise<Answer<Saved | Taken | { conflict: true }>>
  saveAs(request: unknown): Promise<Answer<Saved | Taken | null>>
  readAsset(file: string, relative: string): Promise<Answer<{ bytes: Uint8Array, type: string }>>
  chooseAssets(options?: { sky?: boolean }): Promise<Answer<Array<{ name: string, type: string, bytes: Uint8Array }>>>
  exportV0(request: unknown): Promise<Answer<{ path: string } | null>>
  saveDrawing(request: unknown): Promise<Answer<{ path: string } | null>>
  recent(): Promise<Answer<RecentFile[]>>
  addRecent(entry: { path: string, title: string, plan: string | null }): Promise<Answer<unknown>>
  removeRecent(path: string): Promise<Answer<unknown>>
  writeDraft(id: string, draft: unknown): Promise<Answer<unknown>>
  removeDraft(id: string): Promise<Answer<unknown>>
  drafts(): Promise<Answer<DraftRecord[]>>
  /** The window: what closing it would lose, the signs in its title bar, its size, and what the main process asks of the page. */
  setState(state: { dirty: boolean, title: string, hasFile: boolean }): Promise<unknown>
  setTheme(dark: boolean): void
  setScale(factor: number): Promise<unknown>
  /** walk: it is to be walked through at once. */
  onOpenFile(callback: (path: string, options: { walk: boolean }) => void): void
  /** The window is about to close: what is still being typed in a field is taken before setState() is asked about. */
  onSettle(callback: () => Promise<void>): void
  onSaveForClosing(callback: () => Promise<boolean>): void
}

declare global {
  /** The rest of it is in src/electron.d.ts */
  interface ElectronBridge { designer: DesignerBridge }
}

function valueOf<T>(answer: Answer<T>): T {
  if (answer.ok) return answer.value
  throw new Error(answer.error)
}

/** An image that was read, if it is one and all there. */
function whole(image: AssetData): AssetData {
  const fault = imageFault(image.bytes, image.type)
  if (fault) throw new Error(fault)
  return image
}

/** Reads a shipped maze and its images over HTTP. */
export async function openExample(url: string): Promise<Opened> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`)
  const name = url.split('/').at(-1)!
  return { origin: { kind: 'example', url, name }, text: await response.text(), sidecar: null, readAsset: httpReader(url) }
}

function httpReader(url: string): AssetReader {
  const folder = url.slice(0, url.lastIndexOf('/') + 1)
  return async (path) => {
    const response = await fetch(folder + path.split('/').map(encodeURIComponent).join('/'))
    // The development server answers an unknown path with the app's page instead of an error
    const type = response.headers.get('content-type') ?? ''
    if (!response.ok || type.startsWith('text/html')) throw new Error(`${path} is not there`)
    return whole({ bytes: new Uint8Array(await response.arrayBuffer()), type: imageType(path) ?? type })
  }
}

export function createElectronFiles(bridge: DesignerBridge): FileService {
  const readerFor = (file: string): AssetReader => async (path) => {
    const { bytes, type } = valueOf(await bridge.readAsset(file, path))
    return whole({ bytes: new Uint8Array(bytes), type })
  }
  const originOf = ({ path, name, folder, sha256 }: ReadFile | Saved): Origin => ({ kind: 'file', path, name, folder, sha256 })
  const opened = (file: ReadFile): Opened => ({
    // Saving one that ships with the program asks where to, as if it had been opened from the first page
    origin: file.isShipped ? { kind: 'example', url: file.path, name: file.name } : originOf(file),
    text: textOf(file.bytes), readAsset: readerFor(file.path),
    // Written by this program alone; one that is damaged is left out (src/designer/core/sidecar.ts)
    sidecar: file.sidecar && new TextDecoder().decode(file.sidecar),
  })
  function outcomeOf(result: Saved | Taken, again: NamesTaken['again']): SaveOutcome | NamesTaken {
    if ('taken' in result) return { status: 'taken', names: result.taken, again }
    const { path, missing, changed, notBeside } = result
    return { status: 'saved', origin: originOf(result), readAsset: readerFor(path), missing, changed, notBeside }
  }
  /** `place`: where to, by a dialog or where a person has chosen already. */
  async function saveTo(
    place: { suggested: string } | { path: string }, origin: Origin, { write, copy, ...content }: SaveContent,
  ): Promise<SaveOutcome | NamesTaken> {
    const from = origin.kind === 'file' ? origin.folder : null
    const result = valueOf(await bridge.saveAs({ ...place, folder: from, ...content, assets: { write, copy, from } }))
    return result ? outcomeOf(result, next => saveTo({ path: result.path }, origin, next)) : { status: 'cancelled' }
  }
  const files: FileService = {
    async open() {
      const file = valueOf(await bridge.open())
      return file && opened(file)
    },
    openPath: async path => opened(valueOf(await bridge.openPath(path))),
    openDropped: async file => opened(valueOf(await bridge.openPath(bridge.pathOfDropped(file)))),
    async save(origin, { write, copy, ...content }, options = {}) {
      if (origin.kind !== 'file') throw new Error('the experiment has no file yet')
      const result = valueOf(await bridge.save({
        path: origin.path, known: options.force ? null : origin.sha256, ...content, assets: { write, copy, from: origin.folder },
      }))
      return 'conflict' in result ? { status: 'conflict' } : outcomeOf(result, next => files.save(origin, next, options))
    },
    saveAs: (suggested, origin, content) => saveTo({ suggested }, origin, content),
    async chooseImages(options) {
      return valueOf(await bridge.chooseAssets(options)).map(image => ({ ...image, bytes: new Uint8Array(image.bytes) }))
    },
    recent: async () => valueOf(await bridge.recent()),
    async addRecent(path, title, plan) { valueOf(await bridge.addRecent({ path, title, plan })) },
    async removeRecent(path) { valueOf(await bridge.removeRecent(path)) },
    exportV0: async (name, text, write) => valueOf(await bridge.exportV0({ name, text, assets: { write } }))?.path ?? null,
    saveDrawing: async (name, svg, png) => valueOf(await bridge.saveDrawing({ name, svg, png }))?.path ?? null,
    drafts: async () => valueOf(await bridge.drafts()),
    async writeDraft({ id, ...draft }) { valueOf(await bridge.writeDraft(id, draft)) },
    async removeDraft(id) { valueOf(await bridge.removeDraft(id)) },
  }
  return files
}

/** What the browser service needs of the page, so that Node can test it. */
export interface PageFiles {
  /** Lets a person choose files; empty if they did not. */
  choose(accept: string, multiple: boolean): Promise<File[]>
  download(name: string, data: BlobPart, type: string): void
  storage: Pick<Storage, 'getItem' | 'setItem'>
}

const DRAFTS_KEY = 'three-maze-designer-drafts'

export function createBrowserFiles(page: PageFiles): FileService {
  const read = async (file: File): Promise<Opened> => {
    const text = textOf(new Uint8Array(await file.arrayBuffer()))
    return { origin: { kind: 'new' }, text, sidecar: null, readAsset: nowhere }
  }
  const readDrafts = (): DraftRecord[] => {
    try {
      const list: unknown = JSON.parse(page.storage.getItem(DRAFTS_KEY) ?? '[]')
      return Array.isArray(list) ? list as DraftRecord[] : []
    } catch {
      return []
    }
  }
  /** A text and its images, each as a file of its own. */
  const download = (name: string, text: string, images: Record<string, Uint8Array>): void => {
    page.download(name, text, 'application/json')
    for (const [path, bytes] of Object.entries(images)) {
      page.download(path.split('/').at(-1)!, bytes as unknown as BlobPart, imageType(path) ?? 'application/octet-stream')
    }
  }
  return {
    async open() {
      const [file] = await page.choose('.json,application/json', false)
      return file ? read(file) : null
    },
    openPath: async () => { throw new Error('a browser cannot open a file by its path') },
    openDropped: read,
    save: async () => { throw new Error('a browser cannot write a file in its place') },
    async saveAs(suggested, _origin, { text, write }) {
      download(`${suggested}.experiment.json`, text, write)
      return { status: 'saved', origin: { kind: 'new' }, readAsset: nowhere, missing: [] }
    },
    async chooseImages(options = {}) {
      const files = await page.choose(options.sky ? '.exr' : 'image/png,image/jpeg,image/webp', !options.sky)
      return Promise.all(files.map(async file => ({
        name: file.name, type: imageType(file.name) ?? file.type, bytes: new Uint8Array(await file.arrayBuffer()),
      })))
    },
    recent: async () => [],
    addRecent: async () => {},
    removeRecent: async () => {},
    async exportV0(name, text, write) {
      download(`${name}.json`, text, write)
      return `${name}.json`
    },
    async saveDrawing(name, svg) {
      page.download(`${name}.svg`, svg, 'image/svg+xml')
      return `${name}.svg`
    },
    drafts: async () => readDrafts(),
    async writeDraft(draft) {
      page.storage.setItem(DRAFTS_KEY, JSON.stringify([draft, ...readDrafts().filter(d => d.id !== draft.id)].slice(0, 5)))
    },
    async removeDraft(id) {
      page.storage.setItem(DRAFTS_KEY, JSON.stringify(readDrafts().filter(d => d.id !== id)))
    },
  }
}

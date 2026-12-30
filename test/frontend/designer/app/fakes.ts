// Stand-ins for what surrounds the scene designer's model: files in memory and a clock that the test
// moves.
import type { DraftRecord, FileService, Opened, Origin, SaveContent, SaveOutcome } from '../../../../src/designer/files/service.ts'
import type { AssetReader } from '../../../../src/designer/files/assets.ts'

export interface MemoryFiles extends FileService {
  /** What was written, by path: texts and images. */
  disk: Map<string, string | Uint8Array>
  records: DraftRecord[]
  /** The name the next save dialog gives; null cancels. */
  answer: string | null
  conflict: boolean
}

export function memoryFiles(): MemoryFiles {
  const disk: MemoryFiles['disk'] = new Map()
  const readerOf = (folder: string): AssetReader => async (path) => {
    const bytes = disk.get(`${folder}/${path}`)
    if (!(bytes instanceof Uint8Array)) throw new Error(`${path} is not there`)
    return { bytes, type: 'image/png' }
  }
  const originOf = (path: string): Extract<Origin, { kind: 'file' }> =>
    ({ kind: 'file', path, name: path.split('/').at(-1)!, folder: path.slice(0, path.lastIndexOf('/')), sha256: String(disk.get(path)) })
  const write = (path: string, origin: Origin, content: SaveContent): SaveOutcome => {
    const next = originOf(path)
    const missing: string[] = []
    for (const [name, bytes] of Object.entries(content.write)) disk.set(`${next.folder}/${name}`, bytes)
    for (const name of Object.keys(content.copy)) {
      const from = origin.kind === 'file' ? disk.get(`${origin.folder}/${name}`) : undefined
      if (from) disk.set(`${next.folder}/${name}`, from)
      else missing.push(name)
    }
    disk.set(path, content.text)
    disk.set(path.replace('.experiment.json', '.designer.json'), content.sidecar)
    return { status: 'saved', origin: originOf(path), readAsset: readerOf(next.folder), missing }
  }
  const openPath = async (path: string): Promise<Opened> => ({
    origin: originOf(path), text: String(disk.get(path)),
    sidecar: (disk.get(path.replace('.experiment.json', '.designer.json')) as string | undefined) ?? null, readAsset: readerOf(originOf(path).folder),
  })
  const files: MemoryFiles = {
    disk, records: [], answer: 'lab/maze.experiment.json', conflict: false,
    open: async () => files.answer === null ? null : openPath(files.answer),
    openPath,
    openDropped: async () => { throw new Error('not here') },
    async save(origin, content, options = {}) {
      if (files.conflict && !options.force) return { status: 'conflict' }
      return write((origin as Extract<Origin, { kind: 'file' }>).path, origin, content)
    },
    saveAs: async (_suggested, origin, content) => files.answer === null ? { status: 'cancelled' } : write(files.answer, origin, content),
    chooseImages: async () => [],
    recent: async () => [],
    addRecent: async () => {},
    removeRecent: async () => {},
    exportV0: async () => null,
    saveDrawing: async () => null,
    drafts: async () => files.records,
    async writeDraft(draft) { files.records = [draft, ...files.records.filter(d => d.id !== draft.id)] },
    async removeDraft(id) { files.records = files.records.filter(d => d.id !== id) },
  }
  return files
}

/** A timer that runs when the test says so. */
export function handClock() {
  let now = 0
  let waiting: Array<{ at: number, work: () => void }> = []
  return {
    after(ms: number, work: () => void) {
      const entry = { at: now + ms, work }
      waiting.push(entry)
      return () => { waiting = waiting.filter(w => w !== entry) }
    },
    pass(ms: number) {
      now += ms
      for (;;) {
        const next = waiting.filter(w => w.at <= now).sort((a, b) => a.at - b.at)[0]
        if (!next) return
        waiting = waiting.filter(w => w !== next)
        next.work()
      }
    },
  }
}

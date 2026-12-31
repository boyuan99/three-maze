// A desk to break things on: a real temporary folder, the file handlers of the main process
// (electron/designer.cjs) with scripted dialogs, and as many designers over them as a test needs, each
// with the real model. What a test finds on the disk is what a person would find there.
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { createModel } from '../../../../src/designer/app/model.ts'
import type { DesignerModel, ModelOptions } from '../../../../src/designer/app/model.ts'
import { createElectronFiles } from '../../../../src/designer/files/service.ts'
import type { DesignerBridge, DraftRecord, FileService } from '../../../../src/designer/files/service.ts'
import { encodePng } from '../../../../src/designer/generators/index.ts'
import type { ExperimentFile } from '../../../../src/experiment/types.ts'

const handlersOf = createRequire(import.meta.url)('../../../../electron/designer.cjs').registerDesignerIpc

type Handler = (event: unknown, ...args: unknown[]) => unknown

export interface Desk {
  /** A path in the desk's folder. */
  at(...parts: string[]): string
  write(file: string, data: string | Uint8Array): void
  read(file: string): Buffer
  /** Names in a folder, sorted. */
  list(folder: string): string[]
  /** Answers of the next dialogs: a path in the folder, null for cancelled, a number for a button. */
  answers: Array<string | number | null>
  /** The dialogs that were shown. */
  shown: string[]
  /** The experiments of which the program heard that they were saved. */
  saved: string[]
  files: FileService
  /** The backups on the disk, by title, once there are so many: they are written while a test goes on. */
  drafts(count: number): Promise<DraftRecord[]>
  /** Another designer over the same folder, in a window of its own. */
  designer(options?: Partial<ModelOptions>): DesignerModel
  /** The page of a designer is gone: nothing that it was about to write reaches the disk any more. */
  crash(model: DesignerModel): void
  clear(): void
}

export function createDesk(): Desk {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-desk-'))
  const at = (...parts: string[]) => path.join(root, ...parts)
  const handlers = new Map<string, Handler>()
  const answers: Desk['answers'] = [], shown: string[] = [], saved: string[] = []
  const dialog = (kind: string) => async () => {
    shown.push(kind)
    const next = answers.shift()
    if (next === undefined) throw new Error(`no answer for the ${kind} dialog`)
    if (typeof next === 'number') return { response: next }
    if (next === null) return { canceled: true, filePaths: [] }
    return { canceled: false, filePaths: [at(next)], filePath: at(next) }
  }
  handlersOf({
    ipcMain: { handle: (channel: string, handler: Handler) => handlers.set(channel, handler), on() {}, removeListener() {} },
    app: { getPath: (name: string) => at(name) },
    dialog: { showOpenDialog: dialog('open'), showSaveDialog: dialog('save'), showMessageBox: dialog('question') },
    BrowserWindow: { fromWebContents: () => ({}) }, projectRoot: root, onSaved: (file: string) => { saved.push(file) },
  })
  const gone = new Set<number>()
  /** The files as the page of one window has them: the main process tells the windows apart. */
  function filesOf(window: number): FileService {
    const call = (channel: string) => (...args: unknown[]) =>
      gone.has(window) ? new Promise(() => {}) : handlers.get(channel)!({ sender: { id: window } }, ...args)
    return createElectronFiles({
      open: call('designer:open'), openPath: call('designer:open-path'),
      save: call('designer:save'), saveAs: call('designer:save-as'), exportV0: call('designer:export-v0'),
      readAsset: call('designer:asset-read'), chooseAssets: call('designer:asset-choose'),
      recent: call('designer:recent'), addRecent: call('designer:recent-add'), removeRecent: call('designer:recent-remove'),
      drafts: call('designer:draft-list'), writeDraft: call('designer:draft-write'), removeDraft: call('designer:draft-remove'),
    } as unknown as DesignerBridge)
  }
  const files = filesOf(0), models: DesignerModel[] = []
  return {
    at, answers, shown, saved, files,
    write(file, data) {
      fs.mkdirSync(path.dirname(at(file)), { recursive: true })
      fs.writeFileSync(at(file), data)
    },
    read: file => fs.readFileSync(at(file)),
    list: folder => fs.readdirSync(at(folder)).sort(),
    async drafts(count) {
      for (let tries = 0; ; tries++) {
        const found = await files.drafts()
        if (found.length === count) return found.sort((a, b) => a.title.localeCompare(b.title))
        if (tries > 200) throw new Error(`there are ${found.length} backups, not ${count}`)
        await new Promise(resolve => setTimeout(resolve, 20))
      }
    },
    designer(options) {
      const model = createModel({ files: filesOf(models.length + 1), rapierVersion: '0.14.0', file: floor(), ...options })
      models.push(model)
      return model
    },
    crash(model) {
      gone.add(models.indexOf(model) + 1)
    },
    clear() {
      for (const model of models) model.dispose()
      fs.rmSync(root, { recursive: true, force: true })
    },
  }
}

/** The smallest experiment: a floor to stand on. */
export const floor = (title = 'Floor'): ExperimentFile => ({
  format: 'three-maze-experiment', version: '1.0', meta: { title }, units: { length: 'cm' },
  worlds: {
    room: {
      fall: 'none', objects: [{ type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0] }],
      spawns: { start: { position: [0, 0, 0] } },
    },
  },
  initialWorld: 'room',
})

/** The same, wearing an image, in as many worlds as there are images. */
export function pictured(title: string, ...images: string[]): ExperimentFile {
  const file = floor(title)
  file.worlds = Object.fromEntries(images.map((image, i) => {
    const world = structuredClone(file.worlds.room!)
    world.textures = { wall: { image, period: [10, 10] } }
    world.materials = { wall: { texture: 'wall' } }
    Object.assign(world.objects[0]!, { material: 'wall' })
    return [i ? `room${i + 1}` : 'room', world]
  }))
  if (images.length > 1) file.version = '1.1'
  return file
}

/** A PNG image of one colour: real ones, that differ, in their length too as pictures do. */
export const png = (red: number) => ({
  bytes: encodePng({ width: 1, height: 1, palette: [[red, 0, 0]], pixels: new Uint8Array(1) }, { Comment: 'x'.repeat(red) }),
  type: 'image/png',
})

/** Moves the floor, so that there is something to save. */
export const nudge = (model: DesignerModel, x: number): void => {
  model.doc.edit('Move', ({ world }) => { Object.assign(world.objects[0]!, { position: [x, -0.5, 0] }) })
}

/** Where the floor is in an experiment on the disk. */
export const nudged = (text: Buffer): unknown => {
  const { worlds } = JSON.parse(text.toString('utf8')) as ExperimentFile
  return (Object.values(worlds)[0]!.objects[0] as { position?: number[] }).position?.[0]
}

/** A timer that a test runs by hand, with the backups that wait in it. */
export function handTimer() {
  let waiting: Array<() => void> = []
  return {
    after(_ms: number, work: () => void) {
      waiting.push(work)
      return () => { waiting = waiting.filter(other => other !== work) }
    },
    run() {
      const now = waiting
      waiting = []
      for (const work of now) work()
    },
  }
}

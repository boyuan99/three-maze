// The designer's files in Electron, both ends together: the page's service (src/designer/files) over
// the handlers of the main process (electron/designer.cjs), on real temporary folders, with scripted
// dialogs in place of Electron's.
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createElectronFiles } from '../../../../src/designer/files/service.ts'
import type { DesignerBridge, FileService, Origin, SaveContent } from '../../../../src/designer/files/service.ts'
import { encodePng } from '../../../../src/designer/generators/index.ts'

const designer = createRequire(import.meta.url)('../../../../electron/designer.cjs')

type Handler = (event: unknown, ...args: unknown[]) => unknown
let root: string
let handlers: Map<string, Handler>
let listeners: Map<string, Handler[]>
let answers: Array<string | number | null>
let messages: Array<{ message: string, detail: string }>
/** What the last file dialog was asked to show */
let fileDialog: { filters?: unknown, defaultPath?: string } | null
/** A folder of the person that Windows does not have */
let lacking: string | null
let files: FileService
let main: { mayClose(window: unknown): Promise<boolean>, forget(id: number): string, askAfterCrash(window: unknown, work: string): Promise<boolean> }

/** What the handlers use of Electron's webContents and window. The page leaves the field somebody types in when it is asked to */
const page = Object.assign(new EventEmitter(), {
  id: 7, isDestroyed: () => false, isCrashed: vi.fn(() => false),
  send: vi.fn((channel: string) => { if (channel === 'designer:settle') heard('designer:settled') }),
})
const heard = (channel: string, ...args: unknown[]) => { for (const listener of listeners.get(channel) ?? []) listener({ sender: page }, ...args) }
const window = Object.assign(new EventEmitter(), { isDestroyed: () => false, isMinimized: () => false, focus: vi.fn(), webContents: page })
const inside = (...parts: string[]) => path.join(root, ...parts)
/** An image that is one: any other bytes are refused when they are read */
const PNG = encodePng({ width: 1, height: 1, palette: [[0, 0, 0]], pixels: new Uint8Array(1) })
const content = (more: Partial<SaveContent> = {}): SaveContent => ({ text: '{"a":1}\n', sidecar: '{"s":1}\n', write: {}, copy: {}, isAll: true, ...more })

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-files-'))
  handlers = new Map()
  listeners = new Map()
  answers = []
  messages = []
  fileDialog = null
  lacking = null
  const dialog = async (kind: string, options: { message?: string, detail?: string }) => {
    if (kind === 'message') messages.push({ message: options.message!, detail: options.detail! })
    const next = answers.shift()
    if (next === undefined) throw new Error(`no answer for the ${kind} dialog`)
    if (typeof next === 'number') return { response: next }
    if (next === null) return { canceled: true, filePaths: [] }
    const chosen = [next].flat().map(name => inside(name))
    return { canceled: false, filePaths: chosen, filePath: chosen[0] }
  }
  main = designer.registerDesignerIpc({
    ipcMain: {
      handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
      on: (channel: string, handler: Handler) => listeners.set(channel, [...listeners.get(channel) ?? [], handler]),
      removeListener: (channel: string, handler: Handler) => listeners.set(channel, (listeners.get(channel) ?? []).filter(h => h !== handler)),
    },
    app: {
      getPath (name: string) {
        if (name === lacking) throw new Error(`Failed to get '${name}' path`)
        return inside(name)
      },
    },
    dialog: {
      showOpenDialog: (_w: unknown, o: object) => dialog('open', fileDialog = o), showSaveDialog: (_w: unknown, o: object) => dialog('save', fileDialog = o),
      showMessageBox: (_w: unknown, o: object) => dialog('message', o),
    },
    BrowserWindow: { fromWebContents: () => window }, projectRoot: root,
  })
  const call = (channel: string) => (...args: unknown[]) => handlers.get(channel)!({ sender: page }, ...args)
  files = createElectronFiles({
    open: call('designer:open'), openPath: call('designer:open-path'), save: call('designer:save'), saveAs: call('designer:save-as'),
    readAsset: call('designer:asset-read'), chooseAssets: call('designer:asset-choose'), exportV0: call('designer:export-v0'),
    saveDrawing: call('designer:save-drawing'), recent: call('designer:recent'), addRecent: call('designer:recent-add'),
    removeRecent: call('designer:recent-remove'), writeDraft: call('designer:draft-write'), removeDraft: call('designer:draft-remove'),
    drafts: call('designer:draft-list'), pathOfDropped: () => '',
  } as unknown as DesignerBridge)
  fs.mkdirSync(inside('lab', 'assets'), { recursive: true })
  fs.writeFileSync(inside('lab', 'maze.experiment.json'), '{"b":2}')
  fs.writeFileSync(inside('lab', 'assets', 'a.png'), PNG)
  fs.writeFileSync(inside('secret.png'), 'outside')
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  page.send.mockClear()
  main.forget(page.id)
  fs.rmSync(root, { recursive: true, force: true })
})

describe('opening and saving', () => {
  it('opens a chosen file with its sidecar and reads the images beside it', async () => {
    fs.writeFileSync(inside('lab', 'maze.designer.json'), '{"hidden":[]}')
    answers.push('lab/maze.experiment.json')
    const opened = (await files.open())!
    expect(opened).toMatchObject({ text: '{"b":2}', sidecar: '{"hidden":[]}', origin: { kind: 'file', folder: inside('lab') } })
    expect(await opened.readAsset('assets/a.png')).toEqual({ bytes: PNG, type: 'image/png' })
    await expect(opened.readAsset('assets/none.png')).rejects.toThrow()
    answers.push(null)
    expect(await files.open()).toBe(null)
  })

  it.each(['../secret.png', 'assets/../../secret.png', '/secret.png', 'C:/secret.png', 'assets\\a.png', 'assets//a.png', './assets/a.png', 'maze.experiment.json', '', 'assets/a.png\u0000'])(
    'never reads %j', async (bad) => {
      const opened = await files.openPath(inside('lab', 'maze.experiment.json'))
      await expect(opened.readAsset(bad)).rejects.toThrow(/relative path|leads out|not a PNG|not an asset path/)
    })

  it('writes the text, the sidecar and new images, and leaves no temporary file', async () => {
    const { origin } = await files.openPath(inside('lab', 'maze.experiment.json'))
    const saved = await files.save(origin, content({ write: { 'assets/new.png': new Uint8Array([9]) } }))
    expect(saved).toMatchObject({ status: 'saved', missing: [] })
    expect(fs.readdirSync(inside('lab')).sort()).toEqual(['assets', 'maze.designer.json', 'maze.experiment.json'])
    expect(fs.readFileSync(inside('lab', 'maze.experiment.json'), 'utf8')).toBe('{"a":1}\n')
    expect(fs.readdirSync(inside('lab', 'assets')).sort()).toEqual(['a.png', 'new.png'])
    // The new state is the known one: the next save is no conflict
    expect((await files.save((saved as { origin: Origin }).origin, content({ text: 'x' }))).status).toBe('saved')
  })

  it('does not overwrite a file that changed on disk, unless told to', async () => {
    const { origin } = await files.openPath(inside('lab', 'maze.experiment.json'))
    fs.writeFileSync(inside('lab', 'maze.experiment.json'), 'edited by an agent')
    expect(await files.save(origin, content())).toEqual({ status: 'conflict' })
    expect(fs.readFileSync(inside('lab', 'maze.experiment.json'), 'utf8')).toBe('edited by an agent')
    expect((await files.save(origin, content(), { force: true })).status).toBe('saved')
    // A file that was deleted meanwhile is written again
    fs.rmSync(inside('lab', 'maze.experiment.json'))
    expect((await files.save(origin, content())).status).toBe('saved')
  })

  it('saves under a new name with the images it refers to', async () => {
    const { origin } = await files.openPath(inside('lab', 'maze.experiment.json'))
    answers.push('other/copy')
    const saved = await files.saveAs('copy', origin, content({ copy: { 'assets/a.png': null, 'assets/gone.png': null } }))
    expect(fileDialog!.filters).toEqual([{ name: 'Experiment', extensions: ['experiment.json'] }]) // what is added to a typed name
    expect(saved).toMatchObject({ status: 'saved', missing: ['assets/gone.png'], origin: { name: 'copy.experiment.json' } })
    expect(fs.existsSync(inside('other', 'assets', 'a.png'))).toBe(true)
    answers.push(null)
    expect(await files.saveAs('copy', origin, content())).toEqual({ status: 'cancelled' })
  })

  it('asks where to save also if the Documents folder is not there, such as one on a drive that is away', async () => {
    lacking = 'documents'
    answers.push('lab/new.experiment.json')
    expect(await files.saveAs('new', { kind: 'new' }, content())).toMatchObject({ status: 'saved' })
    expect(fileDialog!.defaultPath).toBe(inside('home', 'new.experiment.json'))
  })

  it('takes a design that ships with the program for a ready-made one: saving it asks where to', async () => {
    const shipped = inside('public', 'experiments', 'maze', 'maze.experiment.json')
    fs.mkdirSync(path.dirname(shipped), { recursive: true })
    fs.writeFileSync(shipped, '{"c":3}')
    fs.writeFileSync(inside('public', 'experiments', 'maze', 'a.png'), PNG)
    const { origin, text, readAsset } = await files.openPath(shipped)
    expect([origin.kind, text, (await readAsset('a.png')).bytes]).toEqual(['example', '{"c":3}', PNG])
    // Whoever chooses its place in the dialog has a file of their own there from then on
    answers.push('public/experiments/maze/maze.experiment.json')
    expect(await files.saveAs('maze', origin, content())).toMatchObject({ status: 'saved', origin: { kind: 'file', path: shipped } })
  })

  it('says which images are gone, also when the file stays where it is', async () => {
    const { origin } = await files.openPath(inside('lab', 'maze.experiment.json'))
    expect(await files.save(origin, content({ copy: { 'assets/a.png': null } }))).toMatchObject({ missing: [] })
    fs.rmSync(inside('lab'), { recursive: true })
    expect(await files.save(origin, content({ copy: { 'assets/a.png': null } }), { force: true })).toMatchObject({ status: 'saved', missing: ['assets/a.png'] })
  })

  it('says that what belongs beside the file was not written, though the experiment was', async () => {
    const { origin } = await files.openPath(inside('lab', 'maze.experiment.json'))
    fs.mkdirSync(inside('lab', 'maze.designer.json')) // a folder has its name
    const saved = await files.save(origin, content())
    expect(saved).toMatchObject({ status: 'saved', notBeside: expect.stringMatching(/^(access was denied|that is a folder)/) })
    expect(fs.readFileSync(inside('lab', 'maze.experiment.json'), 'utf8')).toBe('{"a":1}\n')
    fs.rmdirSync(inside('lab', 'maze.designer.json'))
    expect(await files.save((saved as { origin: Origin }).origin, content())).toMatchObject({ status: 'saved', notBeside: null })
  })

  it('takes no more images at once than it can hold, and says so instead of leaving some out', async () => {
    const { chooseImages } = files
    const choose = (count: number) => {
      const names = Array.from({ length: count }, (_, i) => `many/${i}.png`)
      vi.spyOn(answers, 'shift').mockReturnValueOnce(names as unknown as string)
      return chooseImages()
    }
    fs.mkdirSync(inside('many'))
    for (let i = 0; i < 51; i++) fs.writeFileSync(inside('many', `${i}.png`), PNG)
    expect(await choose(50)).toHaveLength(50)
    await expect(choose(51)).rejects.toThrow('more than 50 images')
  })

  it('refuses paths that are not experiment files', async () => {
    for (const bad of ['maze.json', inside('secret.png'), '']) await expect(files.openPath(bad)).rejects.toThrow(/experiment file/)
    // On Windows also devices and hidden streams of other files, which end in .json but are none
    const strange = process.platform === 'win32' ? ['\\\\.\\pipe\\maze.json', `\\\\?\\${inside('lab', 'maze.experiment.json')}`, `${inside('secret.png')}:maze.json`] : []
    for (const bad of strange) await expect(files.openPath(bad)).rejects.toThrow(/experiment file/)
    await expect(files.openPath(inside('lab', 'none.json'))).rejects.toThrow('the file or its folder is not there')
    const origin: Origin = { kind: 'file', path: inside('lab', 'maze.experiment.json'), name: 'm', folder: inside('lab'), sha256: '' }
    await expect(files.save(origin, content({ write: { '../evil.png': new Uint8Array([1]) } }))).rejects.toThrow(/leads out/)
    expect(fs.readFileSync(inside('lab', 'maze.experiment.json'), 'utf8')).toBe('{"b":2}') // nothing was saved
  })

  it('saves under a name as long as names can be', async () => {
    const name = `${'n'.repeat(255 - '.experiment.json'.length)}.experiment.json`
    fs.writeFileSync(inside('lab', name), '{}')
    const { origin } = await files.openPath(inside('lab', name))
    expect((await files.save(origin, content())).status).toBe('saved')
    expect(fs.readFileSync(inside('lab', name), 'utf8')).toBe('{"a":1}\n')
  })

  it('waits for a program that has the old file open for a moment', async () => {
    const { origin } = await files.openPath(inside('lab', 'maze.experiment.json'))
    const rename = fs.promises.rename
    const held = (times: number) => {
      let left = times
      vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
        if (String(to).endsWith('maze.experiment.json') && left-- > 0) throw Object.assign(new Error(`EPERM: operation not permitted, rename '${String(from)}'`), { code: 'EPERM' })
        return rename(from, to)
      })
    }
    held(3)
    expect((await files.save(origin, content())).status).toBe('saved')
    // One that keeps it open: the old file stays, and the reason is said in words
    held(Infinity)
    const again = await files.openPath(inside('lab', 'maze.experiment.json'))
    await expect(files.save(again.origin, content({ text: 'new' }))).rejects.toThrow(/^access was denied.*in use by another program$/)
    expect(fs.readFileSync(inside('lab', 'maze.experiment.json'), 'utf8')).toBe('{"a":1}\n')
    expect(fs.readdirSync(inside('lab')).filter(name => name.endsWith('.tmp'))).toEqual([])
  })

  it('exports a v0 maze into its own folder and asks before replacing one', async () => {
    answers.push('lab')
    expect(await files.exportV0('T maze: left/right', '{}', { 'assets/a.png': new Uint8Array([4]) })).toBe(inside('lab', 'T_maze_left_right', 'T_maze_left_right.json'))
    answers.push('lab', 0)
    expect(await files.exportV0('T maze: left/right', 'other', {})).toBe(null)
    expect(messages[0]!.message).toContain('T_maze_left_right.json')
    answers.push('lab', 1)
    await files.exportV0('T maze: left/right', 'other', {})
    expect(fs.readFileSync(inside('lab', 'T_maze_left_right', 'T_maze_left_right.json'), 'utf8')).toBe('other')
    // An image that is there already is left alone: it may be open in another program
    const [same, changed] = ['a.png', 'b.png'].map(name => inside('lab', 'T_maze_left_right', 'assets', name)) as [string, string]
    fs.writeFileSync(changed, 'old')
    fs.utimesSync(same, 1, 1)
    answers.push('lab', 1)
    await files.exportV0('T maze: left/right', 'third', { 'assets/a.png': new Uint8Array([4]), 'assets/b.png': new Uint8Array([5]) })
    expect([fs.statSync(same).mtimeMs, [...fs.readFileSync(same)], [...fs.readFileSync(changed)]]).toEqual([1000, [4], [5]])
  })
})

describe('recent files and drafts', () => {
  it('keeps the last files, newest first, and says which are gone', async () => {
    const file = inside('lab', 'maze.experiment.json')
    await files.addRecent(inside('lab', 'gone.json'), 'Gone', null)
    await files.addRecent(file, 'Maze', '<svg/>')
    await files.addRecent(file, 'Maze again', '<svg/>')
    expect((await files.recent()).map(r => [r.title, r.missing, r.plan])).toEqual([['Maze again', false, '<svg/>'], ['Gone', true, null]])
    await files.removeRecent(inside('lab', 'gone.json'))
    expect(await files.recent()).toHaveLength(1)
  })

  it('has both of two files that come at once: one is saved, and another opened', async () => {
    await Promise.all(['Saved', 'Opened'].map(title => files.addRecent(inside('lab', `${title}.json`), title, null)))
    expect((await files.recent()).map(r => r.title)).toEqual(['Opened', 'Saved'])
  })

  it('looks for files where the last one is', async () => {
    const asked = async () => {
      answers.push(null, null)
      await files.open()
      const open = fileDialog!.defaultPath
      await files.saveAs('new', { kind: 'new' }, content())
      return [open, fileDialog!.defaultPath]
    }
    expect(await asked()).toEqual([inside('documents'), inside('documents', 'new.experiment.json')])
    await files.addRecent(inside('lab', 'maze.experiment.json'), 'Maze', null)
    await files.addRecent(inside('gone', 'gone.json'), 'Gone', null)
    expect(await asked()).toEqual([inside('lab'), inside('lab', 'new.experiment.json')])
  })

  it.runIf(process.platform === 'win32')('lists a file once, however its path is written', async () => {
    await files.addRecent(inside('lab', 'maze.experiment.json'), 'Maze', null)
    await files.addRecent(inside('LAB', 'Maze.experiment.json'), 'Maze', null)
    expect(await files.recent()).toHaveLength(1)
  })

  it('brings back a draft until it is removed', async () => {
    const draft = { id: 'abcdef12-3456', savedAt: 'now', path: null, title: 'T', text: 'x', sidecar: '{}', assets: { 'assets/a.png': 'AQI=' } }
    await files.writeDraft(draft)
    expect(await files.drafts()).toEqual([draft])
    await expect(files.writeDraft({ ...draft, id: '../../evil' })).rejects.toThrow(/draft id/)
    await files.removeDraft(draft.id)
    expect(await files.drafts()).toEqual([])
  })
})

describe('the draft of what is being saved', () => {
  const draft = { id: 'abcdef12-3456', savedAt: 'now', path: null, title: 'T', text: 'x', sidecar: '{}', assets: {} }

  it('goes with the save: a page that dies before it takes it away must not offer what is on the disk', async () => {
    await files.writeDraft({ ...draft, id: 'another-1' }) // of another window, or from an earlier crash
    main.forget(page.id)
    const { origin } = await files.openPath(inside('lab', 'maze.experiment.json'))
    await files.writeDraft(draft)
    await files.save(origin, content())
    expect((await files.drafts()).map(({ id }) => id)).toEqual(['another-1'])
    answers.push('other/copy')
    await files.writeDraft(draft)
    await files.saveAs('copy', origin, content())
    expect((await files.drafts()).map(({ id }) => id)).toEqual(['another-1'])
  })

  it('stays while something is unsaved beside the file, and when nothing could be saved', async () => {
    const { origin } = await files.openPath(inside('lab', 'maze.experiment.json'))
    await files.writeDraft(draft)
    await files.save(origin, content({ isAll: false })) // text that cannot be read yet
    expect(await files.drafts()).toHaveLength(1)
    expect(await files.save(origin, content())).toEqual({ status: 'conflict' })
    fs.mkdirSync(inside('lab', 'other.designer.json')) // the places of the states cannot be written
    answers.push('lab/other')
    await files.saveAs('other', origin, content())
    expect(await files.drafts()).toHaveLength(1)
  })

  it('is taken away after it was written, also if another program has held it up', async () => {
    const { rename } = fs.promises
    let refusals = 3
    vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
      if (refusals-- > 0) throw Object.assign(new Error('EPERM: in use'), { code: 'EPERM' })
      return rename(from, to)
    })
    const writing = files.writeDraft(draft) // of a page that dies now
    await files.removeDraft(draft.id) // the page after it has brought the work back, and is done with it
    await writing
    expect(await files.drafts()).toEqual([])
  })
})

describe('closing the window', () => {
  const tell = (state: object) => handlers.get('designer:state')!({ sender: page }, state)

  it('closes without a word when nothing is unsaved', async () => {
    expect(await main.mayClose(window)).toBe(true)
    await tell({ dirty: false, title: 'x' })
    expect(await main.mayClose(window)).toBe(true)
    expect(messages).toEqual([])
  })

  it('takes what is still being typed: the page says what is unsaved when it has left the field', async () => {
    const leaveField = () => {
      void tell({ dirty: true, title: 'maze', hasFile: true })
      heard('designer:settled')
    }
    await tell({ dirty: false, title: 'maze', hasFile: true })
    page.send.mockImplementationOnce(leaveField)
    answers.push(2)
    expect(await main.mayClose(window)).toBe(false)
    expect(messages).toHaveLength(1)
    // One that hangs is taken at its last word
    page.send.mockImplementationOnce(() => {})
    answers.push(2)
    expect(await main.mayClose(window)).toBe(false)
    expect(messages).toHaveLength(2)
    // One that hangs for a moment only is waited for
    await tell({ dirty: false, title: 'maze', hasFile: true })
    page.send.mockImplementationOnce(() => {
      page.emit('unresponsive')
      setTimeout(leaveField, 50)
    })
    answers.push(2)
    expect(await main.mayClose(window)).toBe(false)
    expect(messages).toHaveLength(3)
    expect(listeners.get('designer:settled')).toEqual([])
  })

  it('says what would be lost', async () => {
    for (const [hasFile, words] of [[true, 'changes since the last save'], [false, 'in no file yet']] as const) {
      await tell({ dirty: true, title: 'maze', hasFile })
      answers.push(2)
      await main.mayClose(window)
      expect(messages.pop()!.detail).toContain(words)
    }
  })

  it('knows after a crash whether there is a draft of what was not saved', async () => {
    const draft = { id: 'abcdef12-3456', savedAt: 'now', path: null, title: 'T', text: 'x', sidecar: '{}', assets: {} }
    const afterCrash = async () => {
      answers.push(0)
      expect(await main.askAfterCrash(window, main.forget(page.id))).toBe(true)
      return messages.pop()!.detail
    }
    await tell({ dirty: false, title: 'maze' })
    expect(await afterCrash()).toBe('Everything was saved.')
    await tell({ dirty: true, title: 'maze' })
    expect(await afterCrash()).toContain('are lost')
    await tell({ dirty: true, title: 'maze' })
    await files.writeDraft(draft)
    expect(await afterCrash()).toContain('"Not saved yet"')
    // Written, removed when the work was saved, and changed again: what there was is no copy of that
    await tell({ dirty: true, title: 'maze' })
    await files.writeDraft(draft)
    await files.removeDraft(draft.id)
    expect(await afterCrash()).toContain('are lost')
  })

  it('asks about unsaved changes and does what is answered', async () => {
    await tell({ dirty: true, title: 'maze.experiment.json' })
    answers.push(2)
    expect(await main.mayClose(window)).toBe(false)
    expect(messages[0]!.message).toContain('maze.experiment.json')
    // Save: the page saves and reports; a cancelled save dialog keeps the window open
    for (const saved of [true, false]) {
      answers.push(0)
      const closing = main.mayClose(window)
      await vi.waitFor(() => expect(page.send).toHaveBeenCalledWith('designer:save-for-closing'))
      for (const listener of listeners.get('designer:saved-for-closing')!) listener({ sender: { id: 99 } }, true) // another window's word
      heard('designer:saved-for-closing', saved)
      expect(await closing).toBe(saved)
      page.send.mockClear()
    }
    expect(listeners.get('designer:saved-for-closing')).toEqual([])
    answers.push(1)
    expect(await main.mayClose(window)).toBe(true)
  })

  it('asks once, whoever wants to know meanwhile', async () => {
    await tell({ dirty: true, title: 'maze' })
    answers.push(2)
    expect(await Promise.all([main.mayClose(window), main.mayClose(window)])).toEqual([false, false])
    expect(messages).toHaveLength(1)
    answers.push(1)
    expect(await main.mayClose(window)).toBe(true)
  })

  it.each(['render-process-gone', 'unresponsive', 'did-navigate', 'destroyed'])('waits no longer for a page that gives no answer: %s', async (event) => {
    await tell({ dirty: true, title: 'maze' })
    answers.push(0)
    const closing = main.mayClose(window)
    await vi.waitFor(() => expect(page.send).toHaveBeenCalledWith('designer:save-for-closing'))
    page.emit(event)
    expect(await closing).toBe(false) // it stays, and can be asked again
    expect(listeners.get('designer:saved-for-closing')).toEqual([])
    expect(page.eventNames()).toEqual([])
  })

  it('asks nothing of a page that is already gone', async () => {
    await tell({ dirty: true, title: 'maze' })
    page.isCrashed.mockReturnValueOnce(true).mockReturnValueOnce(true)
    answers.push(0)
    expect(await main.mayClose(window)).toBe(false)
    expect(page.send).not.toHaveBeenCalled()
  })

  it('forgets the draft of changes that are given up, also one that comes late', async () => {
    const draft = { id: 'abcdef12-3456', savedAt: 'now', path: null, title: 'T', text: 'x', sidecar: '{}', assets: {} }
    await files.writeDraft({ ...draft, id: 'another-1' }) // from an earlier crash: not given up
    await files.writeDraft(draft)
    await tell({ dirty: true, title: 'maze' })
    for (const answer of [2, 0]) { // kept, or on its way to being saved: the draft stays until it is
      answers.push(answer)
      const closing = main.mayClose(window)
      if (answer === 0) {
        await vi.waitFor(() => expect(page.send).toHaveBeenCalledWith('designer:save-for-closing'))
        page.emit('unresponsive')
      }
      await closing
      expect(await files.drafts()).toHaveLength(2)
    }
    answers.push(1)
    await main.mayClose(window)
    await files.writeDraft(draft)
    expect((await files.drafts()).map(d => d.id)).toEqual(['another-1'])
  })

  it('keeps the draft of a page that hangs: to close it was the only way out', async () => {
    await files.writeDraft({ id: 'abcdef12-3456', savedAt: 'now', path: null, title: 'T', text: 'x', sidecar: '{}', assets: {} })
    await tell({ dirty: true, title: 'maze' })
    page.send.mockImplementationOnce(() => {}).mockImplementationOnce(() => {})
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    answers.push(1)
    const closing = main.mayClose(window)
    await vi.advanceTimersByTimeAsync(5000)
    expect(await closing).toBe(true)
    expect(await files.drafts()).toHaveLength(1)
  })

  it('leaves no draft of work that was saved for closing, also one that is just being written', async () => {
    await tell({ dirty: true, title: 'maze' })
    answers.push(0)
    const closing = main.mayClose(window)
    await vi.waitFor(() => expect(page.send).toHaveBeenCalledWith('designer:save-for-closing'))
    const writing = files.writeDraft({ id: 'abcdef12-3456', savedAt: 'now', path: null, title: 'T', text: 'x', sidecar: '{}', assets: {} })
    heard('designer:saved-for-closing', true)
    expect(await closing).toBe(true)
    main.forget(page.id) // the window has closed before the draft is on the disk
    await writing
    expect(await files.drafts()).toEqual([])
  })
})

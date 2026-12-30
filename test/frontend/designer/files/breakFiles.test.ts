// Opening and saving when something is wrong with the file, its surroundings or the moment: a file in another
// encoding, a name that is taken, a backup older than its file, text that is not an experiment yet, a drive
// that does not answer. Real folders, the real handlers of the main process and the real model (./desk.ts);
// pictures have a file of their own (./breakImages.test.ts), and what a bad disk does is in ./wholeFiles.test.ts.
import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setOnNodes } from '../../../../src/designer/core/commands.ts'
import { createBrowserFiles } from '../../../../src/designer/files/service.ts'
import { createWriting } from '../../../../src/designer/ui/file/writing.ts'
import { formatExperiment } from '../../../../src/experiment/index.ts'
import { createDesk, floor, handTimer, nudge, nudged, pictured, png } from './desk.ts'
import type { Desk } from './desk.ts'

const MAZE = 'lab/maze.experiment.json'
let desk: Desk
beforeEach(() => {
  desk = createDesk()
  desk.write(MAZE, formatExperiment(floor('Maze')))
})
afterEach(() => {
  vi.restoreAllMocks()
  desk.clear()
})

/** A designer with the maze open. */
async function opened(options?: Parameters<Desk['designer']>[0]) {
  const model = desk.designer(options)
  model.open(await desk.files.openPath(desk.at(MAZE)))
  return model
}

describe('a file in an encoding that nobody can tell', () => {
  const text = formatExperiment(floor('\u8ff7\u5bab'))
  /** The title in GBK, as an editor on a Chinese computer may save it. */
  const gbk = Buffer.from(formatExperiment(floor('####')))
  Buffer.from([0xc3, 0xd4, 0xb9, 0xac]).copy(gbk, gbk.indexOf('####'))

  it.each([
    ['GBK', gbk], ['UTF-16 that is cut off in the middle of a sign', Buffer.from(`\ufeff${text}`, 'utf16le').subarray(0, -1)],
    ['a picture under the name of an experiment', Buffer.from(png(1).bytes)],
  ])('is not opened, because a save would change its signs for good: %s', async (_name, bytes) => {
    desk.write('lab/other.experiment.json', bytes)
    await expect(desk.files.openPath(desk.at('lab/other.experiment.json'))).rejects.toThrow('no text in UTF-8 or UTF-16')
    expect(desk.read('lab/other.experiment.json').equals(bytes)).toBe(true)
  })

  it('is not opened in a browser either, where a file is read by the page', async () => {
    const storage = { getItem: () => null, setItem() {} }
    const files = createBrowserFiles({ choose: async () => [], download() {}, storage })
    await expect(files.openDropped(new File([gbk], 'maze.experiment.json'))).rejects.toThrow('no text in UTF-8')
    expect((await files.openDropped(new File([`\ufeff${text}`], 'maze.experiment.json'))).text).toBe(text)
  })
})

describe('in a browser, where a file is a download', () => {
  it('an experiment has its own name, also when it is saved for the second time', async () => {
    const downloads: string[] = [], storage = { getItem: () => null, setItem() {} }
    const files = createBrowserFiles({ choose: async () => [], download: (name) => { downloads.push(name) }, storage })
    const model = desk.designer({ files })
    model.create(pictured('Delayed alternation', 'assets/wall.png'), { images: { 'assets/wall.png': png(1) } })
    for (const x of [1, 2]) {
      nudge(model, x)
      expect((await model.save()).status).toBe('saved')
    }
    expect(downloads.filter(name => name.endsWith('.json'))).toEqual(Array(2).fill('delayed-alternation.experiment.json'))
  })
})

describe('what lies beside a file', () => {
  it('a sidecar that cannot be read, or is anything else, keeps no experiment from opening', async () => {
    fs.mkdirSync(desk.at('lab/maze.designer.json'))
    expect((await opened()).doc.file.meta!.title).toBe('Maze')
    fs.rmdirSync(desk.at('lab/maze.designer.json'))
    const strange = '{"format":"three-maze-designer","version":1,"worlds":7,"states":[1]}'
    const noise = ['', '{', 'null', '[]', '\u0000'.repeat(300), strange]
    for (const sidecar of noise) {
      desk.write('lab/maze.designer.json', sidecar)
      const model = await opened()
      expect([model.notes.hidden, model.notes.locked, model.notes.view, model.doc.dirty]).toEqual([[], [], null, false])
    }
  })

  it.runIf(canLink())('a link stays a link: what it leads to is written', async () => {
    fs.symlinkSync(desk.at(MAZE), desk.at('link.experiment.json'), 'file')
    const model = desk.designer()
    model.open(await desk.files.openPath(desk.at('link.experiment.json')))
    nudge(model, 3)
    expect((await model.save()).status).toBe('saved')
    expect(fs.lstatSync(desk.at('link.experiment.json')).isSymbolicLink()).toBe(true)
    expect(nudged(desk.read(MAZE))).toBe(3)
  })
})

describe('a name that is taken', () => {
  it('is asked about also where the program puts the ending to it', async () => {
    const model = desk.designer()
    model.create(floor('Another'))
    const before = desk.read(MAZE)
    // 'maze' is free, and the dialog said nothing; maze.experiment.json is not
    desk.answers.push('lab/maze', 0)
    expect(await model.save()).toEqual({ status: 'cancelled' })
    expect([desk.shown, desk.read(MAZE).equals(before)]).toEqual([['save', 'question'], true])
    desk.answers.push('lab/maze', 1)
    expect((await model.save()).status).toBe('saved')
    expect(desk.read(MAZE).toString()).toContain('Another')
  })
})

describe('a backup', () => {
  it('is brought back beside what was done to the file since: saving asks', async () => {
    const timer = handTimer(), model = await opened(timer)
    nudge(model, 5)
    timer.run()
    const [draft] = await desk.drafts(1)
    // The computer went away, and somebody else has worked on the file
    const theirs = formatExperiment(floor('Changed by a colleague'))
    desk.write(MAZE, theirs)
    const next = desk.designer()
    next.recover(draft!, await desk.files.openPath(draft!.path!))
    expect(await next.save()).toEqual({ status: 'conflict' })
    expect(desk.read(MAZE).toString()).toBe(theirs)
    expect((await next.save({ force: true })).status).toBe('saved')
    expect(nudged(desk.read(MAZE))).toBe(5)
  })

  it('differs from its file in what is not saved, and is dropped if that is nothing', async () => {
    const timer = handTimer(), model = await opened(timer)
    nudge(model, 5)
    timer.run()
    const [draft] = await desk.drafts(1)
    const next = desk.designer(), text = desk.read(MAZE).toString()
    next.recover(draft!, await desk.files.openPath(draft!.path!))
    // One can see what was not saved, and go back to what is on the disk
    expect([next.unsaved, next.since.how, formatExperiment(next.since.file)]).toEqual([true, 'saved', text])
    next.doc.replace('Back', next.since.file)
    expect(next.unsaved).toBe(false)
    // The same work was saved after all
    await model.save()
    const late = desk.designer()
    late.recover(draft!, await desk.files.openPath(draft!.path!))
    expect(late.unsaved).toBe(false)
    expect(await desk.drafts(0)).toEqual([])
  })

  it('stays until the work it holds is saved, given up or backed up again', async () => {
    const timer = handTimer(), model = await opened(timer)
    nudge(model, 5)
    timer.run()
    const [draft] = await desk.drafts(1)
    // Brought back, and the computer goes away again before there is another one
    const next = desk.designer(handTimer())
    next.recover(draft!, await desk.files.openPath(draft!.path!))
    expect(await desk.files.drafts()).toHaveLength(1)
    await next.save()
    expect(await desk.drafts(0)).toEqual([])
  })

  it('that cannot be written is told, once', async () => {
    const said: string[] = [], timer = handTimer()
    const model = await opened({ ...timer, onBackupFailed: reason => said.push(reason) })
    const real = fs.promises.writeFile
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(fs.promises, 'writeFile').mockRejectedValue(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }))
    for (const x of [1, 2]) {
      nudge(model, x)
      timer.run()
      await vi.waitFor(() => expect(console.warn).toHaveBeenCalledTimes(x))
    }
    expect(said).toEqual(['the disk is full'])
    vi.mocked(fs.promises.writeFile).mockImplementation(real)
    nudge(model, 3)
    timer.run()
    expect(await desk.drafts(1)).toHaveLength(1)
  })
})

describe('text that is not an experiment yet', () => {
  it('counts as unsaved and is saved as it was typed', async () => {
    desk.write('lab/broken.experiment.json', '{ "format": "three-maze-experiment", }')
    const model = desk.designer()
    model.open(await desk.files.openPath(desk.at('lab/broken.experiment.json')))
    expect(model.unsaved).toBe(false)
    model.keepTyped('{ "format": "three-maze-experiment", "version": }')
    expect(model.unsaved).toBe(true)
    expect((await model.save()).status).toBe('saved')
    expect(desk.read('lab/broken.experiment.json').toString()).toBe('{ "format": "three-maze-experiment", "version": }')
    expect(model.unsaved).toBe(false)
  })

  it('shows no world of the experiment before it, and takes none of its pictures along', async () => {
    desk.write('lab/broken.experiment.json', '{ "format"')
    const model = desk.designer()
    model.create(pictured('Before', 'assets/wall.png'), { images: { 'assets/wall.png': png(1) } })
    model.open(await desk.files.openPath(desk.at('lab/broken.experiment.json')))
    expect(JSON.stringify(model.doc.file)).not.toContain('Before')
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [] })
    expect(desk.list('lab')).toEqual(['broken.designer.json', 'broken.experiment.json', 'maze.experiment.json'])
  })

  it('is known from the text area, and stays with its own file', async () => {
    desk.write('lab/broken.experiment.json', '{ "format"')
    const model = desk.designer()
    model.open(await desk.files.openPath(desk.at('lab/broken.experiment.json')))
    const writing = createWriting({ model })
    expect(model.unsaved).toBe(false)
    writing.type('{ "format": ', { from: 12, to: 12 }, 'insert')
    expect([model.brokenText, model.unsaved]).toEqual(['{ "format": ', true])
    // Another file: nothing of it is carried over
    model.open(await desk.files.openPath(desk.at(MAZE)))
    expect([model.typed, model.unsaved, writing.setAside, writing.text]).toEqual([null, false, null, model.text()])
    writing.type(`x${model.text()}`, { from: 1, to: 1 }, 'insert')
    writing.settle()
    expect(model.unsaved).toBe(true)
    writing.undo()
    expect([model.typed, model.unsaved]).toEqual([null, false])
  })

  it('is backed up, in a file that cannot be read and beside an experiment that can', async () => {
    desk.write('lab/broken.experiment.json', '{ "format"')
    const both = [['lab/broken.experiment.json', '{ "format": 1'], [MAZE, '{ half a thought']] as const
    for (const [name, typed] of both) {
      const timer = handTimer(), model = desk.designer(timer)
      model.open(await desk.files.openPath(desk.at(name)))
      model.keepTyped(typed)
      timer.run()
      const [draft] = await desk.drafts(1)
      const next = desk.designer()
      next.recover(draft!, await desk.files.openPath(draft!.path!))
      expect([next.brokenText ?? next.typed, next.unsaved]).toEqual([typed, true])
      await next.forgetDraft()
    }
  })
})

describe('at the wrong moment', () => {
  it('two saves at once are two saves, and the last one counts', async () => {
    const model = await opened()
    const { writeFile } = fs.promises
    // A slow disk: the second save begins while the first has written the text and not come back yet
    vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (...all) => {
      await writeFile(...all)
      await new Promise(resolve => setTimeout(resolve, 30))
    })
    for (let i = 1; i <= 6; i++) {
      nudge(model, i)
      const first = model.save()
      await new Promise(resolve => setTimeout(resolve, 12 * i))
      nudge(model, i + 0.5)
      const second = model.save()
      expect([(await first).status, (await second).status]).toEqual(['saved', 'saved'])
      expect([nudged(desk.read(MAZE)), model.doc.dirty]).toEqual([i + 0.5, false])
    }
  })

  it('a new experiment saved twice asks once where to', async () => {
    const model = desk.designer()
    model.create(floor('New'))
    desk.answers.push('lab/new.experiment.json')
    expect((await Promise.all([model.save(), model.save()])).map(({ status }) => status)).toEqual(['saved', 'saved'])
    expect(desk.shown).toEqual(['save'])
  })

  it('another file opened in the middle of a gesture is that file, and stays it', async () => {
    const model = desk.designer()
    model.create(pictured('Before', 'assets/wall.png'))
    const gesture = model.doc.begin('Height')
    gesture.update(draft => setOnNodes(draft, ['object:floor'], 'collider', 'none'))
    model.open(await desk.files.openPath(desk.at(MAZE)))
    expect(model.doc.file.meta!.title).toBe('Maze')
    // The hand still moves, and lets go
    gesture.update(draft => setOnNodes(draft, ['object:floor'], 'collider', 'none'))
    gesture.commit()
    expect([gesture.active, model.doc.dirty, model.doc.undoLabel]).toEqual([false, false, null])
    nudge(model, 2)
    await model.save()
    expect(desk.read(MAZE).toString()).toContain('"Maze"')
  })
})

describe('a drive that does not answer', () => {
  it('holds nothing up: not the list of recent files, and not the dialog that saves a copy elsewhere', async () => {
    const share = process.platform === 'win32' ? '\\\\away\\share\\' : '/away/'
    const isAway = (file: unknown) => path.join(String(file), path.sep).startsWith(share)
    await desk.files.addRecent(desk.at(MAZE), 'Maze', null)
    await desk.files.addRecent(`${share}far.experiment.json`, 'Far', null)
    const { access } = fs.promises, { existsSync } = fs
    // A share in the network that is switched off says so after half a minute
    vi.spyOn(fs.promises, 'access').mockImplementation((file, mode) => isAway(file) ? new Promise(() => {}) : access(file, mode))
    const asked = vi.spyOn(fs, 'existsSync').mockImplementation(file => existsSync(file))
    const began = performance.now()
    const list = await desk.files.recent()
    // That it is gone is not known either: it can be opened as soon as the share is back
    expect(list.map(({ title, missing }) => [title, missing])).toEqual([['Far', null], ['Maze', false]])

    const origin = { kind: 'file', path: `${share}far.experiment.json`, name: 'far.experiment.json', folder: share, sha256: '' } as const
    desk.answers.push('lab/near.experiment.json')
    const content = { text: formatExperiment(floor('Far')), sidecar: '', write: {}, copy: {}, isAll: true }
    expect((await desk.files.saveAs('near', origin, content)).status).toBe('saved')
    expect(performance.now() - began).toBeLessThan(5000)
    // Asking the disk without waiting for it would stop the whole program, and a session with it
    expect(asked.mock.calls.filter(([file]) => isAway(file))).toEqual([])
  })
})

/** Whether this account may make links to files (on Windows a right of its own). */
function canLink(): boolean {
  const { at, write, clear } = createDesk()
  try {
    write('a', '')
    fs.symlinkSync(at('a'), at('b'), 'file')
    return true
  } catch {
    return false
  } finally {
    clear()
  }
}

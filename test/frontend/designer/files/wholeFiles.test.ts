// After a save that was made at a bad moment, in a bad place or on a bad disk: is anything lost, and is the
// file on the disk whole? Real folders, the real handlers of the main process and the real model (./desk.ts).
import fs from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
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
async function opened() {
  const model = desk.designer()
  model.open(await desk.files.openPath(desk.at(MAZE)))
  return model
}

describe('an experiment that ships with the program', () => {
  const SHIPPED = 'public/experiments/maze/maze.experiment.json'

  it('stays as it is: the first save asks where to, and brings its images along', async () => {
    const text = formatExperiment(pictured('Shipped', 'assets/wall.png'))
    desk.write(SHIPPED, text)
    desk.write('public/experiments/maze/assets/wall.png', png(1).bytes)
    const model = desk.designer()
    expect(model.open(await desk.files.openPath(desk.at(SHIPPED)))).toEqual({ kind: 'experiment' })
    nudge(model, 1)
    desk.answers.push(null)
    expect((await model.save()).status).toBe('cancelled')
    desk.answers.push('lab/mine.experiment.json')
    expect((await model.save()).status).toBe('saved')
    expect([desk.shown, desk.read(SHIPPED).toString('utf8'), desk.read('lab/assets/wall.png').equals(png(1).bytes)]).toEqual([['save', 'save'], text, true])
    // From then on it is a file of one's own
    nudge(model, 1)
    expect((await model.save()).status).toBe('saved')
    expect([desk.shown.length, desk.saved]).toEqual([2, [desk.at('lab/mine.experiment.json'), desk.at('lab/mine.experiment.json')]])
  })
})

it('the program hears of what was saved, and not of a save that came to nothing', async () => {
  const model = await opened()
  nudge(model, 1)
  desk.write(MAZE, formatExperiment(floor('Changed by another program')))
  expect([(await model.save()).status, desk.saved]).toEqual(['conflict', []])
  expect([(await model.save({ force: true })).status, desk.saved]).toEqual(['saved', [desk.at(MAZE)]])
})

describe('the text on the disk', () => {
  const text = formatExperiment(floor('\u8ff7\u5bab'))
  it.each([
    ['with the mark that Notepad puts in front', Buffer.from(`\ufeff${text}`)],
    ['with the line ends of Windows', Buffer.from(text.replaceAll('\n', '\r\n'))],
    ['in UTF-16, as PowerShell writes it', Buffer.from(`\ufeff${text}`, 'utf16le')],
    ['in UTF-16 the other way round', Buffer.from(`\ufeff${text}`, 'utf16le').swap16()],
    ['in UTF-16 without a mark', Buffer.from(text, 'utf16le')],
  ])('%s is read sign for sign and not changed by opening it; the next save writes UTF-8', async (_name, bytes) => {
    desk.write(MAZE, bytes)
    const model = desk.designer()
    expect(model.open(await desk.files.openPath(desk.at(MAZE)))).toEqual({ kind: 'experiment' })
    expect([model.text(), model.unsaved, desk.read(MAZE).equals(bytes)]).toEqual([text, false, true])
    nudge(model, 1)
    // What it knows of the file are its bytes, so this is no change by another program
    expect((await model.save()).status).toBe('saved')
    expect(desk.read(MAZE).toString('utf8')).toBe(model.text())
  })

  it('is written in folders and under names of any script, and at a path of 240 letters', async () => {
    const long = `${'folder/'.repeat(40)}`.slice(0, 200 - desk.at('').length)
    for (const folder of ['\u5b9e\u9a8c \u{1F42D} #1 (100%)', `${long}x`]) {
      const left = 240 - desk.at(folder, '.experiment.json').length
      const name = `${folder}/${'\u8ff7\u5bab \u{1F9C0}'.padEnd(Math.max(4, left), 'n')}.experiment.json`
      const model = desk.designer()
      model.create(pictured('Far away', 'assets/wall.png'), { images: { 'assets/wall.png': png(1) } })
      desk.answers.push(name)
      expect((await model.save()).status, name).toBe('saved')
      nudge(model, 1)
      expect((await model.save()).status).toBe('saved')
      const again = desk.designer()
      again.open(await desk.files.openPath(desk.at(name)))
      expect([again.text(), (await again.assets.bytes('assets/wall.png')).bytes]).toEqual([model.text(), png(1).bytes])
    }
  })

  it('is what the document was when it was saved, however often one goes back and forth over the save', async () => {
    const model = await opened()
    nudge(model, 1)
    await model.save()
    nudge(model, 2)
    await model.save()
    model.doc.undo()
    expect([model.doc.dirty, nudged(desk.read(MAZE))]).toEqual([true, 2])
    await model.save()
    expect([model.doc.dirty, nudged(desk.read(MAZE))]).toEqual([false, 1])
    model.doc.redo()
    model.doc.undo()
    expect(model.doc.dirty).toBe(false)
    model.doc.undo()
    await model.save()
    expect(desk.read(MAZE).toString()).toBe(formatExperiment(floor('Maze')))
  })

  it('may be that of the middle of a drag; when the drag is given up, there is something to save again', async () => {
    const model = await opened(), gesture = model.doc.begin('Move')
    gesture.update(({ world }) => { Object.assign(world.objects[0]!, { position: [7, -0.5, 0] }) })
    expect((await model.save()).status).toBe('saved')
    expect([nudged(desk.read(MAZE)), model.doc.dirty]).toEqual([7, false])
    gesture.cancel()
    expect(model.doc.dirty).toBe(true)
    await model.save()
    expect(desk.read(MAZE).toString()).toBe(formatExperiment(floor('Maze')))
  })
})

describe('a disk that is full', () => {
  it.each([1, 2, 3])('at write %i leaves the file as it was, and nothing half beside it', async (full) => {
    const { writeFile } = fs.promises, model = await opened(), before = desk.read(MAZE)
    const image = model.assets.add('assets/wall.png', png(1))
    model.doc.edit('Picture', ({ world }) => { Object.assign(world, pictured('', image).worlds.room) })
    let writes = 0
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(fs.promises, 'writeFile').mockImplementation(async (file, data, options) => {
      if (++writes < full) return writeFile(file, data, options)
      await writeFile(file, String(data).slice(0, 5), options)
      throw Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' })
    })
    if (full < 3) {
      await expect(model.save()).rejects.toThrow('the disk is full')
      expect([desk.read(MAZE).equals(before), model.doc.dirty]).toEqual([true, true])
    } else expect((await model.save()).status).toBe('saved') // only the sidecar had no room
    vi.restoreAllMocks()
    expect([...desk.list('lab'), ...desk.list('lab/assets')].filter(name => name.endsWith('.tmp'))).toEqual([])
    expect([(await model.save()).status, model.doc.dirty]).toEqual(['saved', false])
    expect(JSON.parse(desk.read(MAZE).toString()).worlds.room.textures.wall.image).toBe(image)
  })
})

describe('more than one designer', () => {
  it('on one file: the second to save is asked, and nothing of the first is lost', async () => {
    const [one, two] = [await opened(), await opened()]
    nudge(one, 1)
    nudge(two, 2)
    expect((await one.save()).status).toBe('saved')
    expect((await two.save()).status).toBe('conflict')
    expect(nudged(desk.read(MAZE))).toBe(1)
    desk.answers.push('lab/second.experiment.json')
    expect((await two.saveAs()).status).toBe('saved')
    expect([nudged(desk.read(MAZE)), nudged(desk.read('lab/second.experiment.json'))]).toEqual([1, 2])
  })

  it('away at once: each of three experiments has its own backup, and comes back as itself', async () => {
    for (const x of [1, 2, 3]) {
      const timer = handTimer(), model = desk.designer(timer)
      model.create(pictured(`Number ${x}`, 'assets/wall.png'), { images: { 'assets/wall.png': png(x) } })
      nudge(model, x)
      timer.run()
    }
    const drafts = await desk.drafts(3)
    expect(drafts.map(draft => draft.title)).toEqual(['Number 1', 'Number 2', 'Number 3'])
    for (const [i, draft] of drafts.entries()) {
      const model = desk.designer()
      model.recover(draft)
      expect(model.doc.world.objects[0]).toMatchObject({ position: [i + 1, -0.5, 0] })
      expect((await model.assets.bytes('assets/wall.png')).bytes).toEqual(png(i + 1).bytes)
    }
  })
})

describe('a place that has gone', () => {
  it('is said, and the work is kept until there is one again', async () => {
    desk.write('stick/maze.experiment.json', formatExperiment(floor('Maze')))
    const model = desk.designer()
    model.open(await desk.files.openPath(desk.at('stick/maze.experiment.json')))
    nudge(model, 3)
    // A drive that is away cannot be given a folder either
    fs.renameSync(desk.at('stick'), desk.at('away'))
    desk.write('stick', 'no folder')
    await expect(model.save()).rejects.toThrow()
    expect(model.doc.dirty).toBe(true)
    await expect(desk.files.openPath(desk.at('stick/maze.experiment.json'))).rejects.toThrow()
    fs.rmSync(desk.at('stick'))
    fs.renameSync(desk.at('away'), desk.at('stick'))
    expect([(await model.save()).status, nudged(desk.read('stick/maze.experiment.json'))]).toEqual(['saved', 3])
  })
})

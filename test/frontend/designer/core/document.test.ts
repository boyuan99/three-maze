import { afterEach, describe, expect, it, vi } from 'vitest'
import { COALESCE_MS, createDocument, HISTORY_LIMIT } from '../../../../src/designer/core/document.ts'
import type { DocumentEvent } from '../../../../src/designer/core/document.ts'
import { move, remove } from '../../../../src/designer/core/commands.ts'
import type { Scope } from '../../../../src/designer/core/tree.ts'
import { addWorld, duplicateWorld, emptyWorld, moveWorld, removeWorld } from '../../../../src/designer/core/worlds.ts'
import type { ExperimentFile } from '../../../../src/experiment/types.ts'
import { neededVersion } from '../../../../src/experiment/version.ts'
import { fixture } from './fixture.ts'

const title = (text: string) => ({ file }: Scope) => { file.meta = { title: text } }

afterEach(() => vi.restoreAllMocks())

describe('the document', () => {
  it('undoes and redoes edits with the selection of the time', () => {
    const doc = createDocument(fixture())
    const before = doc.file
    doc.select(['object:ball'])
    expect(doc.edit('Delete', d => remove(d, ['object:ball']))).toBe(true)
    const after = doc.file
    expect(doc.selection).toEqual([])
    expect([doc.undoLabel, doc.redoLabel, doc.dirty]).toEqual(['Delete', null, true])
    expect(doc.undo()).toBe(true)
    expect(doc.file).toBe(before)
    expect(doc.selection).toEqual(['object:ball'])
    expect([doc.undoLabel, doc.redoLabel, doc.dirty]).toEqual([null, 'Delete', false])
    expect(doc.redo()).toBe(true)
    expect(doc.file).toEqual(after)
    expect(doc.undo() && doc.undo()).toBe(false)
  })

  it('never changes a snapshot it has given out', () => {
    const mine = fixture()
    const doc = createDocument(mine)
    mine.meta!.title = 'changed outside'
    expect(doc.file.meta!.title).toBe('Fixture')
    const first = doc.file
    const copy = structuredClone(first)
    doc.edit('Move', d => move(d, ['object:ball', 'zone:goalLeft', 'object:arm'], [1, 2, 3]))
    const second = structuredClone(doc.file)
    const held = doc.file
    doc.edit('Move', d => move(d, ['object:ball'], [1, 2, 3]))
    expect(first).toEqual(copy)
    expect(held).toEqual(second)
  })

  it('makes no step for an edit that changes nothing', () => {
    const doc = createDocument(fixture())
    let events = 0
    doc.subscribe(() => events++)
    expect(doc.edit('Nothing', () => {})).toBe(false)
    expect(doc.edit('Same title', title('Fixture'))).toBe(false)
    expect([events, doc.undoLabel, doc.revision]).toEqual([0, null, 0])
  })

  it('joins edits with one key while they follow each other closely', () => {
    let now = 0
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    const doc = createDocument(fixture())
    for (const text of ['a', 'ab', 'abc']) {
      now += 100
      doc.edit('Title', title(text), { coalesce: 'title' })
    }
    now += COALESCE_MS + 1
    doc.edit('Title', title('abcd'), { coalesce: 'title' })
    doc.edit('Other', title('x'), { coalesce: 'other' })
    doc.undo()
    expect(doc.file.meta!.title).toBe('abcd')
    doc.undo()
    expect(doc.file.meta!.title).toBe('abc')
    doc.undo()
    expect(doc.file.meta!.title).toBe('Fixture')
    // After an undo a new edit never joins an old step
    doc.redo()
    doc.edit('Title', title('new'), { coalesce: 'title' })
    doc.undo()
    expect(doc.file.meta!.title).toBe('abc')
  })

  it('makes one step of a gesture, each update from where it began', () => {
    const doc = createDocument(fixture())
    const events: DocumentEvent[] = []
    doc.subscribe(e => events.push(e))
    const gesture = doc.begin('Drag')
    for (let i = 1; i <= 20; i++) gesture.update(d => move(d, ['object:ball'], [i, 0, 0]))
    expect(events.every(e => e.live)).toBe(true)
    expect(() => doc.edit('Meanwhile', title('no'))).toThrow(/gesture/)
    expect(() => doc.undo()).toThrow(/gesture/)
    gesture.commit()
    expect(events.at(-1)).toEqual({ file: true, selection: false, world: false, live: false })
    const ball = () => doc.world.objects.at(-1)
    expect(ball()).toMatchObject({ position: [20, 3, -50] })
    doc.undo()
    expect(ball()).toMatchObject({ position: [0, 3, -50] })
    expect(doc.undoLabel).toBe(null)
    expect(() => gesture.update(() => {})).toThrow(/ended/)
  })

  it('puts everything back when a gesture is cancelled or ends where it began', () => {
    const doc = createDocument(fixture())
    const before = doc.file
    const cancelled = doc.begin('Drag')
    cancelled.update(d => move(d, ['object:ball'], [5, 0, 0]))
    cancelled.cancel()
    expect(doc.file).toBe(before)
    const back = doc.begin('Drag')
    back.update(d => move(d, ['object:ball'], [5, 0, 0]))
    back.update(() => {})
    back.commit()
    expect([doc.file, doc.undoLabel]).toEqual([before, null])
  })

  it('says that a gesture is over, whatever came of it', () => {
    const doc = createDocument(fixture())
    const events: DocumentEvent[] = []
    doc.subscribe(e => events.push(e))
    for (const how of ['commit', 'cancel'] as const) {
      const gesture = doc.begin('Drag')
      gesture.update(d => move(d, ['object:ball'], [5, 0, 0]))
      gesture.update(() => {})
      expect(events.at(-1)).toMatchObject({ file: true, live: true })
      gesture[how]()
      expect(events.at(-1)).toMatchObject({ file: true, live: false })
    }
    // Nothing was drawn, so nobody has to know
    const before = events.length
    doc.begin('Click').commit()
    expect(events).toHaveLength(before)
  })

  it('drops from the selection what no longer exists', () => {
    const doc = createDocument(fixture())
    doc.select(['object:ball', 'zone:goalLeft', 'object:ball'])
    expect(doc.selection).toEqual(['object:ball', 'zone:goalLeft'])
    doc.edit('Delete', (d) => { remove(d, ['object:ball']) })
    expect(doc.selection).toEqual(['zone:goalLeft'])
    doc.select(['zone:goalLeft', 'spawn:start'], 'toggle')
    expect(doc.selection).toEqual(['spawn:start'])
    doc.select(['object:floor'], 'add')
    expect(doc.selection).toEqual(['spawn:start', 'object:floor'])
  })

  it('knows whether it differs from what was saved', () => {
    const doc = createDocument(fixture())
    doc.edit('Title', title('a'))
    doc.markSaved()
    expect(doc.dirty).toBe(false)
    doc.undo()
    expect(doc.dirty).toBe(true)
    doc.redo()
    expect(doc.dirty).toBe(false)
    doc.open(fixture(), { dirty: true })
    expect([doc.dirty, doc.undoLabel]).toEqual([true, null])
  })

  it('keeps a bounded history', () => {
    const doc = createDocument(fixture())
    for (let i = 0; i < HISTORY_LIMIT + 50; i++) doc.edit('Title', title(`t${i}`))
    let steps = 0
    while (doc.undo()) steps++
    expect(steps).toBe(HISTORY_LIMIT)
  })

  it('refuses changes past an edit, in any world', () => {
    const doc = createDocument(twoWorlds())
    expect(() => { doc.file.worlds.maze!.fall = 'gravity' }).toThrow()
    expect(() => doc.edit('Sneak', ({ file }) => { file.worlds.second!.fall = 'gravity' })).toThrow()
    expect(doc.edit('Whole', ({ file }) => { file.worlds.second!.fall = 'gravity' }, { whole: true })).toBe(true)
  })
})

const twoWorlds = () => {
  const file = fixture()
  file.worlds.second = structuredClone(file.worlds.maze!)
  return file
}

describe('several worlds', () => {
  it('edits one of them and leaves the others the same objects', () => {
    const doc = createDocument(twoWorlds())
    const { maze, second } = doc.file.worlds
    doc.enter('second')
    expect([doc.worldId, doc.world === second, doc.undoLabel]).toEqual(['second', true, null])
    doc.edit('Move', d => move(d, ['object:ball'], [5, 0, 0]))
    expect(doc.file.worlds.maze).toBe(maze)
    expect(doc.file.worlds.second).not.toBe(second)
    expect(Object.keys(doc.file)).toEqual(Object.keys(fixture())) // the keys keep their order
  })

  it('goes to the world an undone change is in', () => {
    const doc = createDocument(twoWorlds())
    const events: DocumentEvent[] = []
    doc.edit('Move in the first', d => move(d, ['object:ball'], [5, 0, 0]))
    doc.enter('second')
    doc.edit('Move in the second', d => move(d, ['object:ball'], [5, 0, 0]))
    doc.enter('maze')
    doc.subscribe(e => events.push(e))
    doc.undo()
    expect([doc.worldId, events.at(-1)!.world]).toEqual(['second', true])
    doc.undo()
    expect(doc.worldId).toBe('maze')
    doc.redo()
    doc.redo()
    expect(doc.worldId).toBe('second')
  })

  it('adds, copies, orders and removes worlds', () => {
    const doc = createDocument(fixture())
    doc.edit('Copy', ({ file, worldId }) => duplicateWorld(file, worldId), { whole: true })
    doc.edit('Add', ({ file }) => addWorld(file, emptyWorld(), 'open field'.replace(' ', '')), { whole: true })
    expect([Object.keys(doc.file.worlds), doc.worldId]).toEqual([['maze', 'maze2', 'openfield'], 'openfield'])
    doc.edit('Order', ({ file }) => moveWorld(file, 'openfield', 0), { whole: true })
    expect(Object.keys(doc.file.worlds)).toEqual(['openfield', 'maze', 'maze2'])
    expect(doc.edit('Order', ({ file }) => moveWorld(file, 'openfield', 0), { whole: true })).toBe(false)
    doc.enter('maze')
    doc.edit('Remove', ({ file, worldId }) => removeWorld(file, worldId), { whole: true })
    expect([Object.keys(doc.file.worlds), doc.worldId, doc.file.initialWorld]).toEqual([['openfield', 'maze2'], 'maze2', 'openfield'])
    doc.undo()
    expect([doc.worldId, doc.file.initialWorld]).toEqual(['maze', 'maze'])
    for (const id of ['openfield', 'maze2', 'maze']) doc.edit('Remove', ({ file }) => removeWorld(file, id), { whole: true })
    expect(Object.keys(doc.file.worlds)).toHaveLength(1) // the last one stays
  })

  it('keeps the version of the format that the experiment needs', () => {
    const doc = createDocument(fixture())
    const add = () => doc.edit('Add', ({ file }) => addWorld(file, emptyWorld(), 'second'), { whole: true })
    const removeSecond = () => doc.edit('Remove', ({ file }) => removeWorld(file, 'second'), { whole: true })
    // Several worlds came with 1.1: a file that said 1.0 would be reported until it is saved, and could not be walked through
    add()
    expect([doc.file.version, neededVersion(doc.file)]).toEqual(['1.1', '1.1'])
    removeSecond()
    expect([doc.file.version, doc.dirty]).toEqual(['1.0', false])
    // Something else may need it as well, in any edit
    doc.edit('Parameter', ({ world }) => { world.taskParams = { reward: 1 } })
    add()
    removeSecond()
    expect(doc.file.version).toBe('1.1')
    // A version that nobody here knows stays what it is
    doc.open({ ...fixture(), version: '3.0' } as unknown as ExperimentFile)
    add()
    expect(doc.file.version).toBe('3.0')
  })

  it('clears the selection of one world in another, but not the states they share', () => {
    const doc = createDocument(twoWorlds())
    doc.select(['object:ball', 'state:run'])
    doc.enter('second')
    expect(doc.selection).toEqual(['state:run'])
    expect(() => doc.enter('third')).toThrow(/no world/)
  })
})

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { DRAFT_INTERVAL_MS } from '../../../../src/designer/app/backup.ts'
import { ANALYSIS_DELAY_MS, createModel } from '../../../../src/designer/app/model.ts'
import type { Topic } from '../../../../src/designer/app/model.ts'
import { applyName } from '../../../../src/designer/app/names.ts'
import { move, remove } from '../../../../src/designer/core/commands.ts'
import { emptySidecar, readSidecar, writeSidecar } from '../../../../src/designer/core/sidecar.ts'
import { formatExperiment } from '../../../../src/experiment/index.ts'
import type { ExperimentFile, Vec3 } from '../../../../src/experiment/types.ts'
import { fixture } from '../core/fixture.ts'
import { doorway } from '../task/tasks.ts'
import { handClock, memoryFiles } from './fakes.ts'

const image = (...bytes: number[]) => ({ bytes: new Uint8Array(bytes), type: 'image/png' })

function setUp(file: ExperimentFile = fixture()) {
  const files = memoryFiles()
  const clock = handClock()
  let drafts = 0
  const model = createModel({ files, rapierVersion: '0.14.0', file, after: clock.after, draftId: () => `draft-${++drafts}` })
  const topics: Topic[] = []
  model.subscribe(({ topic }) => topics.push(topic))
  return { files, clock, model, topics }
}
const later = () => new Promise(resolve => setTimeout(resolve, 0))
const HALLWAY = readFileSync(new URL('../../../../public/mazes/Hallway04/Hallway04.json', import.meta.url), 'utf8')

describe('the model', () => {
  it('compiles with every change and checks when nothing has changed for a moment', async () => {
    const { model, clock, topics } = setUp()
    const before = model.scene.ir!.world
    const gesture = model.doc.begin('Drag')
    gesture.update(d => move(d, ['object:ball'], [1, 0, 0]))
    expect(model.scene.ir!.world.primitives.find(p => p.id === 'ball')!.position[0]).toBe(1)
    expect(before.primitives.find(p => p.id === 'ball')!.position[0]).toBe(0)
    gesture.commit()
    expect([model.checking, topics.includes('file')]).toEqual([true, true])
    clock.pass(ANALYSIS_DELAY_MS)
    // Its image is not there: that takes a moment longer to find out, and until then nobody says that all is well
    expect([model.checking, model.problems.some(p => p.code === 'TM601')]).toEqual([true, false])
    await later()
    expect([model.checking, model.problems.some(p => p.code === 'TM601')]).toEqual([false, true])
    // A spawn off the floor: the check names it, with the world and the thing it is about
    const astray = () => model.problems.find(p => p.code === 'TM410')
    expect(astray()).toBe(undefined)
    model.doc.edit('Move', d => move(d, ['spawn:start'], [100, 0, 0]))
    expect(astray()).toBe(undefined)
    clock.pass(ANALYSIS_DELAY_MS)
    expect(astray()).toMatchObject({ severity: 'error', world: 'maze', ref: 'spawn:start', pointer: '/worlds/maze/spawns/start' })
    model.doc.undo()
    clock.pass(ANALYSIS_DELAY_MS)
    expect(astray()).toBe(undefined)
  })

  it('checks the worlds one after the other, the one being edited first, and none in the middle of a drag', async () => {
    const file = fixture()
    file.worlds.second = structuredClone(file.worlds.maze!)
    for (const world of Object.values(file.worlds)) world.spawns.start!.position = [100, 0, 0]
    // The backup waits as well, but only the checks are run here
    let waiting: (() => void) | null = null
    const after = (ms: number, work: () => void) => {
      if (ms > ANALYSIS_DELAY_MS) return () => {}
      waiting = work
      return () => { waiting = null }
    }
    const step = () => {
      const work = waiting
      waiting = null
      work!()
    }
    const model = createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file, after })
    model.doc.enter('second')
    model.doc.edit('Move', d => move(d, ['object:ball'], [1, 0, 0]))
    const astray = () => model.problems.filter(p => p.code === 'TM410').map(p => p.world)
    step()
    expect([astray(), model.checking]).toEqual([['second'], true])
    const gesture = model.doc.begin('Drag')
    gesture.update(d => move(d, ['object:ball'], [1, 0, 0]))
    expect([waiting, model.checking]).toEqual([null, true])
    // Also a drag that comes to nothing starts them again
    gesture.update(() => {})
    gesture.commit()
    step()
    await later() // the images
    expect([astray(), model.checking, waiting]).toEqual([['maze', 'second'], false, null])
  })

  it('keeps the compiled form of the worlds there are, and of no older ones', () => {
    const file = fixture()
    file.worlds.second = structuredClone(file.worlds.maze!)
    const { model } = setUp(file)
    const { maze, second } = model.result.worlds
    model.doc.edit('Move', d => move(d, ['object:ball'], [1, 0, 0]))
    expect(model.result.worlds.second!.ir!.world).toBe(second!.ir!.world)
    model.doc.undo()
    // The history has the old world, and it is compiled again: the same, but another one
    expect(model.result.worlds.maze!.ir!.world).toEqual(maze!.ir!.world)
    expect(model.result.worlds.maze!.ir!.world).not.toBe(maze!.ir!.world)
  })

  it('checks the ways from one world into another once it knows the worlds, and again when one of them or the task changes', () => {
    const { model, clock } = setUp(doorway())
    const found = () => model.problems.filter(p => p.code.startsWith('TM4')).map(({ code, message, ref }) => [code, /"(\w+)" is in its way/.exec(message)?.[1], ref])
    const settle = () => { while (model.checking && clock.pass(ANALYSIS_DELAY_MS)) { /* one world after the other */ } }
    settle()
    // Neither the switches nor the zone behind the shut door are any trouble
    expect(found()).toEqual([])
    // The door stands where the animal is when it shuts
    model.doc.edit('Move', d => move(d, ['object:door'], [0, 0, -9]), { whole: true })
    settle()
    expect(found()).toEqual([['TM420', 'door', 'state:run']])
    // While somebody works on a world it is still said, though not yet looked at again
    model.doc.edit('Move', d => move(d, ['object:door'], [0, 0, 9]))
    expect(found()).toEqual([['TM420', 'door', 'state:run']])
    settle()
    expect(found()).toEqual([])
    // Not while the task changes: then its actions stand elsewhere in the file
    model.doc.undo()
    settle()
    expect(found()).toEqual([['TM420', 'door', 'state:run']])
    model.doc.edit('Note', ({ file }) => {
      file.task!.stateMachine.states.run!.on!['enter:through']![0]!.do!.unshift({ reward: { durationMs: 20 } })
    }, { whole: true })
    expect(found()).toEqual([])
    settle()
    expect([found(), model.problems.find(p => p.code === 'TM420')!.pointer]).toEqual([[['TM420', 'door', 'state:run']], expect.stringMatching(/\/do\/1$/)])
    model.doc.undo()
    model.doc.redo()
    model.doc.edit('Move', d => move(d, ['object:door'], [0, 0, 9]))
    settle()
    // Another way into the world: then the zone behind the door is out of reach
    model.doc.edit('Shut', ({ file }) => {
      file.task!.stateMachine.states.run!.on!['enter:through'] = [{ do: [{ switchWorld: 'shut' }] }]
    }, { whole: true })
    settle()
    expect(found()).toEqual([['TM413', undefined, 'zone:reward']])
  })

  it('checks again what a change of the unit changes', () => {
    const { model, clock } = setUp()
    clock.pass(ANALYSIS_DELAY_MS)
    const codes = () => model.problems.map(p => p.code)
    expect(codes()).not.toContain('TM701')
    // The same numbers read as millimetres: walls one centimetre high
    model.doc.edit('Millimetres', ({ file }) => { file.units.length = 'mm' })
    clock.pass(ANALYSIS_DELAY_MS)
    expect(codes().filter(code => code === 'TM701')).toHaveLength(1)
    model.doc.undo()
    clock.pass(ANALYSIS_DELAY_MS)
    expect(codes()).not.toContain('TM701')
  })

  it('keeps the walkable map only while somebody wants it', () => {
    const { model, clock } = setUp()
    clock.pass(ANALYSIS_DELAY_MS)
    expect(model.walkable).toBe(null)
    model.wantWalkable(true)
    expect(model.walkable).not.toBe(null)
    model.wantWalkable(false)
    expect(model.walkable).toBe(null)
  })

  it('hides and locks things, groups with what is in them', () => {
    const { model } = setUp()
    model.setHidden(['object:arm'], true)
    expect(['object:arm', 'object:panel', 'object:floor'].map(r => model.isHidden(r as never))).toEqual([true, true, false])
    // Showing one thing of the group shows that one only
    model.setHidden(['object:panel'], false)
    expect(['object:panel', 'object:pillar', 'object:armFloor', 'object:cues', 'object:arm'].map(r => model.isHidden(r as never)))
      .toEqual([false, true, true, false, false])
    // And several things those
    model.setHidden(['object:arm'], true)
    model.setHidden(['object:panel', 'object:armWall'], false)
    expect(['object:panel', 'object:armWall', 'object:pillar', 'object:armFloor'].map(r => model.isHidden(r as never))).toEqual([false, false, true, true])
    model.showAll()
    model.setLocked(['zone:goalLeft'], true)
    expect(model.isLocked('zone:goalLeft')).toBe(true)
    // Hiding takes things out of the selection
    model.doc.select(['object:ball', 'object:floor'])
    model.setHidden(['object:ball'], true)
    expect(model.doc.selection).toEqual(['object:floor'])
    model.doc.edit('Delete', d => remove(d, ['zone:goalLeft']))
    expect(model.notes.locked).toEqual([])
  })

  it('saves the text, the notes and only the images that are used', async () => {
    const { model, files } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    model.assets.add('assets/unused.png', image(2))
    model.setHidden(['object:ball'], true)
    model.doc.edit('Move', d => move(d, ['object:ball'], [1, 0, 0]))
    expect([model.doc.dirty, model.origin.kind, model.name]).toEqual([true, 'new', 'Fixture'])
    const outcome = await model.save()
    expect(outcome.status).toBe('saved')
    expect([...files.disk.keys()].sort()).toEqual(['lab/assets/stripes.png', 'lab/maze.designer.json', 'lab/maze.experiment.json'])
    expect(files.disk.get('lab/maze.experiment.json')).toBe(formatExperiment(model.doc.file))
    expect(readSidecar(files.disk.get('lab/maze.designer.json') as string, model.doc.file).worlds.maze!.hidden).toEqual(['object:ball'])
    expect([model.doc.dirty, model.name, model.assets.pending.has('assets/stripes.png')]).toEqual([false, 'maze.experiment.json', false])
    // Opened again, everything is back
    const { model: second } = setUp()
    expect(second.open(await files.openPath('lab/maze.experiment.json'))).toMatchObject({ kind: 'experiment' })
    expect(second.doc.file).toEqual(model.doc.file)
    expect([second.isHidden('object:ball'), second.doc.dirty]).toEqual([true, false])
    expect((await second.assets.bytes('assets/stripes.png')).bytes).toEqual(new Uint8Array([1]))
  })

  it('saves an image that only an undo brings back, though it never lay in the folder', async () => {
    const { model, files, clock } = setUp()
    const picture = image(7, 8)
    model.open({
      origin: { kind: 'example', url: 'experiments/x/x.experiment.json', name: 'x.experiment.json' }, text: formatExperiment(fixture()),
      sidecar: null, readAsset: async () => picture,
    })
    model.assets.add('assets/dots.png', image(9))
    model.doc.edit('Other stripes', ({ world }) => { world.textures!.stripes!.image = 'assets/dots.png' })
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [] })
    expect([...files.disk.keys()].filter(path => path.endsWith('.png'))).toEqual(['lab/assets/dots.png'])
    model.doc.undo()
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    expect(Object.keys(files.records[0]!.assets)).toEqual(['assets/stripes.png']) // the backup needs it as well
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [] })
    expect(files.disk.get('lab/assets/stripes.png')).toEqual(picture.bytes)
  })

  it('takes a ready-made design for saved once it is, also if nothing in it was changed', async () => {
    const { model } = setUp()
    model.open({ origin: { kind: 'example', url: 'x.json', name: 'x.json' }, text: formatExperiment(fixture()), sidecar: null, readAsset: async () => image(1) })
    expect(model.since).toEqual({ file: model.doc.file, how: 'opened' })
    await model.save()
    expect(model.since).toEqual({ file: model.doc.file, how: 'saved' })
  })

  it('writes an image again that somebody has taken out of the folder, as long as it has it', async () => {
    const { model, files } = setUp()
    model.assets.add('assets/stripes.png', image(7, 8))
    await model.save()
    files.disk.delete('lab/assets/stripes.png')
    // At once, and not with the save after: whoever closes the window now has saved everything
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [] })
    expect(files.disk.get('lab/assets/stripes.png')).toEqual(new Uint8Array([7, 8]))
    // One that nobody has read is missed, and the experiment saved without it
    const { model: other } = setUp()
    other.open(await files.openPath('lab/maze.experiment.json'))
    files.disk.delete('lab/assets/stripes.png')
    expect(await other.save()).toMatchObject({ status: 'saved', missing: ['assets/stripes.png'] })
  })

  it('reads the images where it saved them, also when the old folder is gone', async () => {
    const { model, files } = setUp()
    files.disk.set('stick/maze.experiment.json', formatExperiment(fixture()))
    files.disk.set('stick/assets/stripes.png', new Uint8Array([7, 8]))
    model.open(await files.openPath('stick/maze.experiment.json'))
    expect(await model.saveAs()).toMatchObject({ status: 'saved', missing: [] })
    for (const path of [...files.disk.keys()]) if (path.startsWith('stick/')) files.disk.delete(path)
    expect((await model.assets.bytes('assets/stripes.png')).bytes).toEqual(new Uint8Array([7, 8]))
  })

  it('says when a file changed on disk, when saving was cancelled and what is missing', async () => {
    const { model, files } = setUp()
    files.answer = null
    expect(await model.save()).toEqual({ status: 'cancelled' })
    files.answer = 'lab/maze.experiment.json'
    await model.save()
    files.conflict = true
    model.doc.edit('Move', d => move(d, ['object:ball'], [1, 0, 0]))
    expect(await model.save()).toEqual({ status: 'conflict' })
    expect(model.doc.dirty).toBe(true)
    expect(await model.save({ force: true })).toMatchObject({ status: 'saved', missing: ['assets/stripes.png'] })
  })

  it('takes only what it wrote for saved: a change made meanwhile is still to be saved', async () => {
    const { model, files } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    await model.save()
    model.doc.edit('Move', d => move(d, ['object:ball'], [0, 1, 0]))
    const saving = model.save(), { file } = model.doc
    model.doc.edit('Move', d => move(d, ['object:ball'], [1, 0, 0]))
    await saving
    expect([model.doc.dirty, files.disk.get('lab/maze.experiment.json') === formatExperiment(model.doc.file)]).toEqual([true, false])
    // What has changed since is the second move only
    expect([model.since.file === file, model.since.how]).toEqual([true, 'saved'])
    await model.save()
    expect([model.doc.dirty, files.disk.get('lab/maze.experiment.json') === formatExperiment(model.doc.file)]).toEqual([false, true])
  })

  it('saves one after the other, so that it does not take its own work for that of another program', async () => {
    const { model, files } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    await model.save()
    // A disk that takes its time, and a check of what the page knew, as in electron/designer.cjs
    let going = 0, most = 0
    const known: string[] = []
    const { save } = files
    files.save = async (origin, content, options) => {
      most = Math.max(most, ++going)
      known.push((origin as { sha256: string }).sha256 === files.disk.get('lab/maze.experiment.json') ? 'the last one' : 'an older one')
      await later()
      try {
        return await save(origin, content, options)
      } finally {
        going--
      }
    }
    // Ctrl+S held down: the key repeats while the first save is on its way
    const saves = [1, 2, 3].map((x) => {
      model.doc.edit('Move', d => move(d, ['object:ball'], [x, 0, 0]))
      return model.save()
    })
    expect((await Promise.all(saves)).map(({ status }) => status)).toEqual(['saved', 'saved', 'saved'])
    expect([most, known, model.doc.dirty]).toEqual([1, ['the last one', 'the last one', 'the last one'], false])
    // A save that fails does not hold up the next one
    let isFull = true
    files.save = async (...content) => {
      if (!isFull) return save(...content)
      isFull = false
      throw new Error('the disk is full')
    }
    const two = await Promise.allSettled([model.save(), model.save()])
    expect(two).toMatchObject([{ status: 'rejected', reason: { message: 'the disk is full' } }, { status: 'fulfilled', value: { status: 'saved' } }])
  })

  it('reports an image that cannot be read at the texture that names it', async () => {
    const { model } = setUp()
    await model.assets.url('assets/stripes.png').catch(() => {})
    expect(model.problems[0]).toMatchObject({ severity: 'error', code: 'TM601', ref: 'texture:stripes', world: 'maze' })
    model.assets.add('assets/stripes.png', image(1))
    expect(model.problems.some(p => p.code === 'TM601')).toBe(false)
  })

  it('opens a v0 maze as a new experiment, with its images still at hand', async () => {
    const { model, files } = setUp()
    files.disk.set('mazes/Hallway04.json', HALLWAY)
    files.disk.set('mazes/assets/Chess_Pattern.jpg', new Uint8Array([7]))
    const outcome = model.open(await files.openPath('mazes/Hallway04.json'))
    expect(outcome.kind).toBe('migrated')
    // Nobody has changed it, and its file is still there: there is nothing to save yet, nor to say since when it was saved
    expect([model.origin.kind, model.unsaved, model.since.how, model.result.ok]).toEqual(['new', false, 'opened', true])
    files.answer = 'lab/hallway.experiment.json'
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [] })
    expect(files.disk.get('lab/assets/Chess_Pattern.jpg')).toEqual(new Uint8Array([7]))
  })

  it('shows a file that is no experiment as text, and takes it once it is mended', () => {
    const { model } = setUp()
    const opened = { origin: { kind: 'new' } as const, text: '{ "format": "three-maze-experiment", }', sidecar: null, readAsset: async () => image(1) }
    expect(model.open(opened).kind).toBe('broken')
    expect([model.brokenText, model.text()]).toEqual([opened.text, opened.text])
    model.keepTyped('nonsense')
    expect([model.brokenText, model.text()]).toEqual(['nonsense', 'nonsense'])
    const text = formatExperiment(fixture())
    model.applyText(text)
    expect([model.brokenText, model.text()]).toEqual([null, text])
  })

  it('shows a v0 maze that cannot be brought over as what it is, and nothing of the experiment that was open before', () => {
    const { model } = setUp()
    const text = JSON.stringify({ name: 'Old', objects: [{ type: 'cube' }] })
    const outcome = model.open({ origin: { kind: 'new' }, text, sidecar: null, readAsset: async () => image(1) })
    expect(outcome).toMatchObject({ kind: 'broken', notes: expect.arrayContaining([expect.objectContaining({ severity: 'error', pointer: '/objects/0' })]) })
    expect([model.brokenText, model.text(), Object.keys(model.doc.file.worlds), model.unsaved]).toEqual([text, text, ['world'], false])
  })

  it('keeps a file that cannot be read yet apart from the experiment that was open before', async () => {
    const { model, files, clock } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    await model.save()
    const other = fixture()
    other.worlds.maze!.textures!.stripes!.image = 'assets/bars.png'
    const good = formatExperiment(other), places = writeSidecar({ ...emptySidecar(), states: { run: [1, 2] } })
    files.disk.set('lab/bad.experiment.json', `${good} oops`)
    files.disk.set('lab/bad.designer.json', places)
    files.disk.set('lab/assets/bars.png', new Uint8Array([4]))
    expect(model.open(await files.openPath('lab/bad.experiment.json')).kind).toBe('broken')
    // Nobody can take the other one for it, and saving asks for none of its images
    expect([Object.keys(model.doc.file.worlds), model.unsaved, model.thumbnail()]).toEqual([['world'], false, null])
    expect(await model.save()).toMatchObject({ status: 'saved', missing: [] })
    expect(files.disk.get('lab/bad.designer.json')).toBe(places) // it is read when the experiment can be
    // What is typed is the file, though it cannot be read yet either
    model.keepTyped('{ "half": ')
    expect([model.unsaved, model.brokenText]).toEqual([true, '{ "half": '])
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    const { model: second } = setUp()
    second.recover(files.records[0]!)
    expect([second.brokenText, second.unsaved]).toEqual(['{ "half": ', true])
    await model.save()
    await later()
    expect([model.unsaved, files.disk.get('lab/bad.experiment.json'), files.records]).toEqual([false, '{ "half": ', []])
    // Once it can be read the experiment begins, with what lay beside it and with no way back into another one
    model.applyText(good)
    expect([model.brokenText, model.unsaved, model.sidecar.states]).toEqual([null, true, { run: [1, 2] }])
    expect([model.doc.undoLabel, model.doc.undo(), model.text()]).toEqual([null, false, good])
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    expect(files.records[0]!.assets).toEqual({}) // its image lies beside it
    await model.save()
    expect([model.unsaved, files.disk.get('lab/bad.experiment.json')]).toEqual([false, good])
  })

  it('backs up unsaved changes and brings them back, images included', async () => {
    const { model, files, clock } = setUp()
    model.assets.add('assets/stripes.png', image(1, 2, 255))
    model.assets.add('assets/photo.jpg', { ...image(3, 4), type: 'image/jpeg' })
    model.assets.add('assets/never-used.png', image(5))
    model.doc.edit('Move', (d) => {
      d.world.textures!.photo = { image: 'assets/photo.jpg', period: [4, 4] }
      move(d, ['object:ball'], [3, 0, 0])
    })
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    expect(files.records).toHaveLength(1)
    expect(Object.keys(files.records[0]!.assets)).toEqual(['assets/stripes.png', 'assets/photo.jpg'])
    const { model: second } = setUp()
    second.recover(files.records[0]!)
    expect(second.doc.file).toEqual(model.doc.file)
    expect(second.doc.dirty).toBe(true)
    expect(await second.assets.bytes('assets/stripes.png')).toEqual(image(1, 2, 255))
    expect(await second.assets.bytes('assets/photo.jpg')).toEqual({ ...image(3, 4), type: 'image/jpeg' })
    // Saved, the backup is not needed any more
    await model.save()
    await later()
    expect(files.records).toEqual([])
  })

  it('backs up the images of a ready-made design with it, since they are beside no file', async () => {
    const { model, files, clock } = setUp()
    const picture = image(7, 8)
    model.open({
      origin: { kind: 'example', url: 'experiments/x/x.experiment.json', name: 'x.experiment.json' }, text: formatExperiment(fixture()),
      sidecar: null, readAsset: async () => picture,
    })
    model.doc.edit('Move', d => move(d, ['object:ball'], [3, 0, 0]))
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    const { model: second } = setUp()
    second.recover(files.records[0]!)
    expect((await second.assets.bytes('assets/stripes.png')).bytes).toEqual(picture.bytes)
  })

  it('drops the backup when everything is taken back to what is saved', async () => {
    const { model, files, clock } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    await model.save()
    model.doc.edit('Move', d => move(d, ['object:ball'], [3, 0, 0]))
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    expect(files.records).toHaveLength(1)
    model.doc.undo()
    await later()
    expect([model.doc.dirty, files.records]).toEqual([false, []])
    model.doc.redo()
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    expect(files.records).toHaveLength(1)
  })

  it('counts the places of the states as work, though they are no part of the experiment', async () => {
    const { model, files, clock } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    await model.save()
    model.placeState('run', [10, 20])
    model.placeState('iti', [30, 40])
    expect([model.unsaved, model.doc.dirty]).toEqual([true, false])
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    expect(JSON.parse(files.records[0]!.sidecar).states).toEqual({ run: [10, 20], iti: [30, 40] })
    await model.save()
    expect([model.unsaved, JSON.parse(String(files.disk.get('lab/maze.designer.json'))).states]).toEqual([false, { run: [10, 20], iti: [30, 40] }])
    // Moved and put back: there is nothing to save, and nothing to rescue
    model.placeState('run', [50, 60])
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    expect(files.records).toHaveLength(1)
    model.placeState('run', [10, 20])
    await later()
    expect([model.unsaved, files.records]).toEqual([false, []])
  })

  it('keeps the places of the states unsaved while the file beside the experiment cannot be written', async () => {
    const { model, files } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    await model.save()
    const { save } = files
    files.save = async (...request) => ({ ...await save(...request), notBeside: 'access was denied' })
    model.doc.edit('Move', d => move(d, ['object:ball'], [1, 0, 0]))
    model.placeState('run', [10, 20])
    expect(await model.save()).toMatchObject({ status: 'saved', notBeside: 'access was denied' })
    expect([model.doc.dirty, model.unsaved]).toEqual([false, true])
    files.save = save
    await model.save()
    expect(model.unsaved).toBe(false)
  })

  it('tells what a save can write from what is typed and cannot be read yet', async () => {
    const { model } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    await model.save()
    model.keepTyped('{ half')
    expect([model.changed, model.unsaved]).toEqual([false, true])
    model.placeState('run', [10, 20])
    expect([model.changed, model.unsaved]).toEqual([true, true])
    model.keepTyped(null)
    model.placeState('run', null)
    expect([model.changed, model.unsaved]).toEqual([false, false])
  })

  it('makes the backup it brings work back from its own at once, and drops it with the work', async () => {
    const { model, files, clock } = setUp()
    model.doc.edit('Move', d => move(d, ['object:ball'], [3, 0, 0]))
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    const [draft] = files.records, written: string[] = [], { writeDraft } = files
    files.writeDraft = async (next) => {
      written.push(next.id)
      await writeDraft(next)
    }
    // The window can be closed before the next backup is due: the main process has to know whose it is
    const second = createModel({ files, rapierVersion: '0.14.0', file: fixture(), after: clock.after })
    second.recover(draft!)
    expect(written).toEqual([draft!.id])
    await second.forgetDraft()
    expect(files.records).toEqual([])
  })

  it('removes a backup only when it is written, so that none stays behind', async () => {
    const { model, files, clock } = setUp()
    model.assets.add('assets/stripes.png', image(1))
    const write = files.writeDraft
    let finish = () => {}
    files.writeDraft = async (draft) => {
      await new Promise<void>((resolve) => { finish = resolve })
      await write(draft)
    }
    model.doc.edit('Move', d => move(d, ['object:ball'], [3, 0, 0]))
    clock.pass(DRAFT_INTERVAL_MS)
    await later()
    await model.save()
    finish()
    await later()
    expect(files.records).toEqual([])
  })

  it('remembers what a maze was generated from until the maze is changed', () => {
    const { model } = setUp()
    model.create(fixture(), { generated: { generator: 'tMaze', values: { stemLength: 100 } } })
    expect(model.regenerable).toEqual({ generator: 'tMaze', values: { stemLength: 100 } })
    model.doc.edit('Move', d => move(d, ['object:ball'], [1, 0, 0]))
    expect(model.regenerable).toBe(null)
    model.doc.undo()
    expect(model.regenerable).not.toBe(null)
    model.doc.edit('Change the maze', ({ world }) => { world.objects.pop() })
    model.rememberGenerated('maze', { generator: 'tMaze', values: { stemLength: 80 } })
    expect(model.regenerable).toEqual({ generator: 'tMaze', values: { stemLength: 80 } })
  })

  it('knows a world by its new name as it did before, also when the name is taken back', () => {
    const { model } = setUp(), made = { generator: 'tMaze', values: { stemLength: 100 } }
    const view = { kind: 'top' as const, position: [0, 100, 0] as Vec3, target: [0, 0, 0] as Vec3, zoom: 2 }
    model.create(fixture(), { generated: made })
    model.setHidden(['object:ball'], true)
    model.setLocked(['zone:goalLeft'], true)
    model.rememberView(view)
    const known = () => [model.doc.worldId, model.isHidden('object:ball'), model.isLocked('zone:goalLeft'), model.notes.view, model.regenerable]
    // The 3D view asks when it hears that another world is being edited
    const heard: unknown[] = []
    model.subscribe(({ topic }) => { if (topic === 'world') heard.push(known()) })
    expect(applyName(model, 'world:maze', 'familiar')).toBe(true)
    expect(known()).toEqual(['familiar', true, true, view, made])
    model.doc.undo()
    expect(known()).toEqual(['maze', true, true, view, made])
    expect(heard).toEqual([['familiar', true, true, view, made], ['maze', true, true, view, made]])
  })

  it('takes a world for what its generator made whatever the task reads in it', () => {
    const { model } = setUp(), made = { generator: 'tMaze', values: {} }
    model.create(fixture(), { generated: made })
    model.doc.edit('A rule', ({ world }) => { world.taskParams = { world: 'maze' } })
    expect(model.regenerable).toEqual(made)
    applyName(model, 'world:maze', 'familiar')
    expect([model.doc.world.taskParams, model.regenerable]).toEqual([{ world: 'familiar' }, made])
  })

  it('draws a small plan for the list of recent files', () => {
    const svg = setUp().model.thumbnail()!
    expect(svg).toMatch(/^<svg[\s>]/)
    expect(svg.length).toBeLessThan(100_000)
  })
})

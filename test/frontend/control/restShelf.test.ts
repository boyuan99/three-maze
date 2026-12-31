// What a person does with the list of the experiments (src/control/rest/shelf.ts), with the real stores: importing, pairing, taking off and taking
// back, the menus, and what of it is off while a session runs. After each step it is chosen in the list, and there are words for it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MenuAction, MenuItem } from '../../../src/ui/parts/menu.ts'
import { maze } from '../console/sampleMazes.ts'
import { OWN, restRig } from './restRig.ts'
import type { RestRig } from './restRig.ts'

let rig: RestRig
async function open(lay: (pc: RestRig['library']) => void = () => {}): Promise<void> {
  rig = restRig((pc) => {
    pc.experiments = { 'a_experiment.py': { maze: 'S', about: 'A hallway' }, 'b_experiment.py': { maze: 'S' }, 'c_experiment.py': { maze: 'Gone' } }
    pc.ship('S')
    pc.ship('Z')
    lay(pc)
  })
  await rig.open()
}
afterEach(() => rig.end())

const A = `${OWN}a_experiment.py`, C = `${OWN}c_experiment.py`
const file = (name: string, content: string | object) => new File([typeof content === 'string' ? content : JSON.stringify(content)], name)
/** What is chosen, as in 'a in T' or 'maze T' */
const chosen = () => { const { kind, name, maze: its } = rig.rest.chosen.value!; return kind === 'experiment' ? `${name} in ${its?.name}` : `${kind} ${name}` }
const news = () => rig.rest.news
const act = async (work: Promise<unknown>) => { await rig.settle(); await work; await rig.settle() }
const actions = (items: readonly MenuItem[]) => items.filter((item): item is MenuAction => item !== 'rule' && 'label' in item)
const items = () => actions(rig.shelf.itemsFor(rig.rest.what.value))
const item = (label: string) => items().find(one => one.label === label)
/** Of the experiments with which a maze can be paired those whose maze was imported before it */
const olderIn = (all: readonly MenuItem[]) => {
  const at = all.findIndex(one => one !== 'rule' && 'title' in one && one.title === 'In the place of an older one')
  return at < 0 ? [] : actions(all.slice(at))
}
const removeIt = async () => { item('Remove from the list')!.run!(); await rig.settle() }
const dialog = (name: string, content: string | object) => { rig.library.dialog = { name, path: `D:\\mazes\\${name}`, basePath: 'maze://t/', content: typeof content === 'string' ? content : JSON.stringify(content) } }

describe('importing', () => {
  it('chooses the maze, opens its group, and says nothing if it is as one thinks', async () => {
    await open()
    dialog('T.json', maze('T'))
    await act(rig.shelf.importMaze())
    expect([chosen(), rig.view.open, rig.view.trouble, news().words, rig.view.lower]).toEqual(['maze T', ['maze'], null, '', 'experiments'])
    // Another one of the same name does not take the place of the first
    dialog('T.json', maze('T', { description: 'edited' }))
    await act(rig.shelf.importMaze())
    expect(news().words).toMatch(/another maze of this name/)
    // Nothing was chosen in the dialog: nothing changes
    rig.library.dialog = null
    const before = [chosen(), news().words]
    await act(rig.shelf.importMaze())
    expect([chosen(), news().words]).toEqual(before)
  })

  it('of a maze in which an experiment runs by now chooses that', async () => {
    await open()
    dialog('T.json', maze('T'))
    await act(rig.shelf.importMaze())
    await act(rig.shelf.pair(rig.rest.maze.value!.id, 'a_experiment.py'))
    rig.view.chosen = { kind: 'maze', id: 'Z' }
    await act(rig.shelf.importMaze())
    expect([chosen(), news().words]).toEqual(['a in T', 'T is on the list already.'])
  })

  it('says what a session does not show of a file, and why its maze could not be paired', async () => {
    await open()
    vi.spyOn(rig.store, 'importMaze').mockResolvedValue([{ file: 'T.json', mazes: ['Z'], why: '', words: '', notes: ['A session draws no fog.'] }])
    await act(rig.shelf.importMaze())
    expect([chosen(), news().words]).toEqual(['maze Z', 'A session draws no fog.'])
    vi.spyOn(rig.store, 'pair').mockResolvedValue({ isDone: false, why: 'It could not be kept.', id: '' })
    await act(rig.shelf.importMaze('c_experiment.py'))
    expect(news().words).toBe('A session draws no fog. It could not be kept.')
  })

  it('names each file of several that was not taken, and why, on the list that shows it', async () => {
    await open()
    rig.view.lower = 'sessions'
    await act(rig.shelf.importFiles([file('T.json', maze('T')), file('bad.json', '{ "name": "x", '), file('U.json', maze('U')), file('notes.txt', 'x')]))
    expect([chosen(), rig.view.lower, news().isManyLost, news().words]).toEqual(['maze T', 'experiments', true, 'T and U are imported.'])
    expect(rig.view.trouble).toEqual({ file: 'bad.json and notes.txt', why: expect.stringMatching(/^bad\.json: .+ notes\.txt: .+/) })
    rig.view.lower = 'sessions'
    await act(rig.shelf.importFiles([file('bad.json', '{')]))
    expect([rig.view.trouble!.file, rig.view.trouble!.why.startsWith('bad.json'), news().isManyLost, chosen(), rig.view.lower]).toEqual(['bad.json', false, false, 'maze T', 'experiments'])
    // A good one takes the words of the bad one away
    await act(rig.shelf.importFiles([file('V.json', maze('V'))]))
    expect([rig.view.trouble, chosen()]).toEqual([null, 'maze V'])
  })

  it('names a maze once that lies in two of the files', async () => {
    await open()
    await act(rig.shelf.importFiles([file('T.json', maze('T')), file('T copy.json', maze('T')), file('U.json', maze('U'))]))
    expect(news().words).toBe('T and U are imported. T is on the list already.')
    await act(rig.shelf.importFiles([file('V.json', maze('V')), file('V copy.json', maze('V'))]))
    expect([chosen(), news().words]).toEqual(['maze V', 'V is on the list already.'])
  })

  it('for an experiment whose maze is missing lets it run in the new one', async () => {
    await open()
    dialog('T.json', maze('T'))
    await act(rig.shelf.importMaze('c_experiment.py'))
    expect([chosen(), news().change]).toEqual(['c in T', 'c runs in T'])
    expect(rig.store.entries.map(({ name, maze: its }) => `${name} in ${its?.name}`)).toContain('c in T')
  })

  it('without an experiment says that the maze is there, because no list shows it', async () => {
    await open((pc) => { pc.experiments = {} })
    await act(rig.shelf.importFiles([file('T.json', maze('T'))]))
    expect([rig.rest.isEmpty.value, news().words]).toEqual([true, 'T is imported.'])
  })

  it('asks with one dialog, however often somebody presses', async () => {
    await open()
    dialog('T.json', maze('T'))
    const first = rig.shelf.importMaze(), second = rig.shelf.importMaze()
    await act(Promise.all([first, second]))
    expect(rig.library.count('selectMazeFile')).toBe(1)
    await act(rig.shelf.importMaze())
    expect(rig.library.count('selectMazeFile')).toBe(2)
  })
})

describe('a pair', () => {
  it('is made, chosen, and can be taken back once, with what was chosen before', async () => {
    await open()
    rig.view.chosen = { kind: 'maze', id: 'Z' }
    await act(rig.shelf.pair('Z', 'a_experiment.py'))
    expect([chosen(), news().change]).toEqual(['a in Z', 'a runs in Z'])
    await act(Promise.all([rig.shelf.undo(), rig.shelf.undo()])) // pressed twice
    expect([chosen(), news()]).toMatchObject(['maze Z', { change: '', words: '' }])
    expect(rig.store.entries.some(({ isPair }) => isPair)).toBe(false)
  })

  it('that is there already is shown, and says so', async () => {
    await open()
    await act(rig.shelf.pair('S', 'b_experiment.py'))
    expect([chosen(), news().words, news().change]).toEqual(['b in S', 'b runs in S already.', ''])
    await act(rig.shelf.pair('Z', 'b_experiment.py'))
    expect([news().words, news().change]).toEqual(['', 'b runs in Z'])
  })

  it('that cannot be taken off, or not be taken back, stays chosen, and says why', async () => {
    await open()
    await act(rig.shelf.pair('Z', 'a_experiment.py'))
    vi.spyOn(rig.store, 'remove').mockResolvedValue({ isDone: false, why: 'The disk takes nothing.' })
    await removeIt()
    expect([chosen(), news().words]).toEqual(['a in Z', 'The disk takes nothing.'])
    rig.view.chosen = { kind: 'maze', id: 'S' }
    vi.spyOn(rig.store, 'undo').mockResolvedValue({ isDone: false, why: 'Nor does it now.' })
    await act(rig.shelf.undo())
    expect([rig.view.chosen.id, news().words]).toEqual(['S', 'Nor does it now.'])
  })

  it('that is taken off leaves the experiment in its own maze; without one its maze', async () => {
    await open()
    await act(rig.shelf.pair('Z', 'a_experiment.py'))
    await removeIt()
    expect([chosen(), news().change]).toEqual(['a in S', 'a no longer runs in Z'])
    dialog('T.json', maze('T'))
    await act(rig.shelf.importMaze())
    const { id } = rig.view.chosen
    await act(rig.shelf.pair('Z', 'a_experiment.py')) // which cannot run any more either
    await act(rig.shelf.pair(id, 'a_experiment.py'))
    delete rig.library.experiments['a_experiment.py']
    await rig.focus()
    expect(rig.rest.chosen.value!.problem).toMatch(/^There is no file a_experiment\.py/)
    await removeIt()
    expect(chosen()).toBe('maze T')
    await removeIt()
    expect([news().change, chosen(), rig.store.mazes.map(({ name }) => name)]).toEqual(['T is off the list', 'b in S', []])
    await act(rig.shelf.undo())
    expect(chosen()).toBe('maze T')
  })

  it('can get another experiment, or a newer maze that was imported by hand', async () => {
    await open()
    dialog('T.json', maze('T'))
    await act(rig.shelf.importMaze())
    await act(rig.shelf.pair(rig.rest.maze.value!.id, 'a_experiment.py'))
    const others = item('Pair with another experiment')!.items!
    expect(actions(others).map(({ label, hint, on }) => [label, hint, on])).toEqual([['a', 'written for S', true], ['b', 'written for S', false], ['c', 'written for Gone', false]])
    actions(others)[1]!.run!()
    await rig.settle()
    expect([chosen(), rig.store.entries.filter(({ isPair }) => isPair).length]).toEqual(['b in T', 1])
    await act(rig.shelf.pair('Z', 'c_experiment.py')) // in another maze
    dialog('T.json', maze('T', { description: 'edited' }))
    await act(rig.shelf.importMaze())
    const edited = rig.rest.maze.value!, older = () => olderIn(rig.shelf.pairItems(edited))
    expect(older().map(({ label, hint }) => [label, hint])).toEqual([['b', expect.stringMatching(/^in T/)]])
    const { entries } = rig.store, its = entries.find(({ name, isPair }) => name === 'b' && isPair)!
    expect(olderIn(rig.shelf.pairItems(its.maze!, its))).toEqual([]) // its own menu is for another experiment
    await rig.runs(its.id)
    expect(older()[0]).toMatchObject({ disabled: true, hint: 'it runs now' })
    await rig.ends()
    older()[0]!.run!()
    await rig.settle()
    expect([rig.rest.entry.value!.maze!.about, rig.store.entries.filter(({ isPair }) => isPair).length]).toEqual(['edited', 2])
    // An experiment stays in the maze that its file names, whatever else has the name of that
    dialog('S.json', maze('S', { description: 'edited' }))
    await act(rig.shelf.importMaze())
    expect([rig.rest.maze.value!.about, olderIn(rig.shelf.pairItems(rig.rest.maze.value!))]).toEqual(['edited', []])
  })

  it('can be made with an experiment that names no maze', async () => {
    await open((pc) => { pc.experiments['d_experiment.py'] = { maze: null } })
    rig.view.chosen = { kind: 'maze', id: 'Z' }
    expect(actions(item('Pair with an experiment')!.items!).map(({ label, hint }) => [label, hint]).at(-1)).toEqual(['d', 'names no maze'])
  })
})

it('the new version of a maze takes the place of the old one, and the same experiment stays chosen', async () => {
  await open()
  dialog('T.json', maze('T'))
  await act(rig.shelf.importMaze())
  const id = rig.rest.maze.value!.id
  await act(rig.shelf.pair(id, 'a_experiment.py'))
  await act(rig.shelf.pair(id, 'b_experiment.py')) // two that run in it
  expect(item('Take the new version of its maze')).toBeUndefined()
  // As the library says it once it looks at the files of the imported mazes
  const renew = vi.fn(async () => { await rig.store.look(); return { isDone: true, why: '', id } })
  Object.assign(rig.store, { renew })
  Object.assign(rig.rest.maze.value!, { isOutdated: true })
  expect(item('Take the new version of its maze')).toMatchObject({ icon: 'arrow-clockwise' })
  await act(rig.shelf.renew(id))
  expect([renew.mock.calls, chosen()]).toEqual([[[id]], 'b in T'])
  renew.mockResolvedValue({ isDone: false, why: 'Its file cannot be read.', id: '' })
  await act(rig.shelf.renew(id))
  expect(news().words).toBe('Its file cannot be read.')
  // One that runs in nothing, under a new id
  rig.view.chosen = { kind: 'experiment', id: A }
  renew.mockResolvedValue({ isDone: true, why: '', id: 'Z' })
  await act(rig.shelf.renew(id))
  expect(chosen()).toBe('maze Z')
  await rig.runs(A)
  Object.assign(rig.rest.maze.value!, { isOutdated: true })
  expect(item('Take the new version of its maze')).toMatchObject({ disabled: true, hint: 'the stimulus comes first' })
})

describe('the menu of a line', () => {
  it('has for each what can be done with it', async () => {
    await open((pc) => { pc.scenes = { serial_custom_1766500000001: { id: 'serial_custom_1766500000001', config: maze('T') } } })
    const labels = () => items().filter(({ disabled }) => !disabled).map(({ label }) => label)
    rig.view.chosen = { kind: 'experiment', id: A }
    expect(labels()).toEqual(['Edit in the designer', 'Show the experiment\u2019s file', 'Show the maze\u2019s file'])
    rig.view.chosen = { kind: 'maze', id: 'Z' }
    expect(labels()).toEqual(['Edit in the designer', 'Show the maze\u2019s file', 'Pair with an experiment'])
    // Imported by a version that did not keep from where
    rig.view.chosen = { kind: 'maze', id: 'serial_custom_1766500000001' }
    expect(labels()).toEqual(['Pair with an experiment', 'Remove from the list'])
    rig.view.chosen = { kind: 'experiment', id: C }
    expect(labels()).toEqual(['Show the experiment\u2019s file'])
    rig.view.chosen = { kind: 'example', id: 'scene1' }
    expect(items()).toEqual([])
  })

  it('opens the files in their folders, and the designer with the maze', async () => {
    await open()
    dialog('T.json', maze('T'))
    rig.view.chosen = { kind: 'experiment', id: A }
    expect(item('Edit in the designer')!.hint).toBeUndefined()
    for (const label of ['Edit in the designer', 'Show the experiment\u2019s file', 'Show the maze\u2019s file']) item(label)!.run!()
    await act(rig.shelf.importMaze())
    expect(item('Edit in the designer')!.hint).toBe('then import it again') // the list has a copy of it
    for (const label of ['Edit in the designer', 'Show the maze\u2019s file']) item(label)!.run!()
    await rig.settle()
    expect(rig.opened.filter(([what]) => what !== 'getRig')).toEqual([
      ['openDesigner', { maze: 'S' }], ['openFolder', 'experiments', 'a_experiment.py'], ['openFolder', 'mazes', 'S'], ['openDesigner', { file: 'D:\\mazes\\T.json' }], ['showSessionFile', 'D:\\mazes\\T.json']
    ])
    window.electron!.showSessionFile = async () => false
    window.electron!.openFolder = async () => false
    await rig.shelf.showFile('D:\\gone.txt')
    expect(rig.control.message.value).toBe('The file is not there any more.')
    await rig.shelf.openFolder('mazes')
    expect(rig.control.message.value).toBe('The folder could not be opened.')
  })

  it('opens the folder of the data also when its last file has been moved away', async () => {
    await open()
    const there = new Set(['D:\\V', 'D:\\V\\a.txt']), shown: string[] = []
    window.electron!.showSessionFile = async (path) => { if (there.has(path)) shown.push(path); return there.has(path) }
    await rig.shelf.showData('D:\\V', 'D:\\V\\a.txt')
    there.delete('D:\\V\\a.txt')
    await rig.shelf.showData('D:\\V', 'D:\\V\\a.txt')
    await rig.shelf.showData('D:\\V', '') // nothing has run yet
    expect([shown, rig.control.message.value]).toEqual([['D:\\V\\a.txt', 'D:\\V', 'D:\\V'], ''])
    there.clear()
    await rig.shelf.showData('D:\\V', '')
    expect(rig.control.message.value).toBe('The folder is not there.')
  })
})

describe('experiments of the scene designer', () => {
  const at = (name: string) => `D:\\lab\\${name}.experiment.json`, SHIPPED = 'design:rooms.experiment.json'
  const lay = (pc: RestRig['library']) => {
    pc.shipped = { 'rooms.experiment.json': { name: 'Three rooms', worlds: ['a', 'b', 'c'] } }
    pc.disk = Object.fromEntries(['one', 'two'].map(name => [at(name), { name }]))
    pc.dropped = Object.fromEntries(['one', 'two', 'gone'].map(name => [at(name), {}]))
  }
  const list = () => rig.store.entries.flatMap(({ name, design }) => design ? [name] : [])
  const choose = (...paths: string[]) => { window.electron!.chooseDesigns = async () => { rig.opened.push(['chooseDesigns']); return paths } }

  it('come by the menu, several at once: the first is chosen, and all can be taken back in one step', async () => {
    await open(lay)
    choose(at('one'), at('two'))
    rig.shelf.addItems().filter((one): one is MenuAction => one !== 'rule' && 'label' in one).find(({ label }) => label === 'Add experiments of the designer')!.run!()
    await rig.settle()
    expect([list(), rig.rest.chosen.value!.name, news().change]).toEqual([['Three rooms', 'one', 'two'], 'one', 'one.experiment.json and two.experiment.json are on the list'])
    await act(rig.shelf.undo())
    expect([list(), rig.rest.chosen.value!.name, news().change]).toEqual([['Three rooms'], 'a', ''])
    // Nothing chosen, nothing said
    choose()
    await act(rig.shelf.chooseDesigns())
    expect([rig.rest.chosen.value!.name, news().change, rig.view.trouble]).toEqual(['a', '', null])
  })

  it('come when somebody drops them, beside mazes, which are imported, and one that is not there says so', async () => {
    await open(lay)
    window.electron!.designer = { pathOfDropped: (file: File) => at(file.name.replace('.experiment.json', '')) } as never
    await act(rig.shelf.importFiles([file('two.experiment.json', '{}'), file('gone.experiment.json', '{}'), file('T.json', maze('T')), file('notes.txt', 'x')]))
    expect([list(), rig.rest.chosen.value!.name, rig.view.trouble]).toEqual([
      ['Three rooms', 'two'], 'two', { file: 'gone.experiment.json', why: `Its file is not there: ${at('gone')}.`, isDesign: true }
    ])
    expect(rig.store.mazes.map(({ name }) => name)).toContain('T')
    // Of a maze that could not be taken it is said if all experiments were
    await act(rig.shelf.importFiles([file('one.experiment.json', '{}'), file('notes.txt', 'x')]))
    expect([list(), rig.view.trouble]).toEqual([['Three rooms', 'two', 'one'], { file: 'notes.txt', why: 'A maze is a .json file.' }])
  })

  it('go off the list, and come back as they were; those that ship stay', async () => {
    await open((pc) => { lay(pc); pc.added = [at('one')] })
    rig.view.chosen = { kind: 'experiment', id: `design:${at('one')}` }
    await removeIt()
    expect([list(), rig.rest.chosen.value!.name, news().change]).toEqual([['Three rooms'], 'a', 'one is off the list'])
    await act(rig.shelf.undo())
    expect([list(), rig.rest.chosen.value!.name]).toEqual([['Three rooms', 'one'], 'one'])
    rig.view.chosen = { kind: 'experiment', id: SHIPPED }
    expect(items().map(({ label }) => label)).toEqual(['Edit in the designer', 'Walk through it in the designer', 'Show the experiment\u2019s file'])
  })

  it('open in the designer, to be edited or to be walked through, and in their folder', async () => {
    await open((pc) => { lay(pc); pc.added = [at('one')] })
    rig.view.chosen = { kind: 'experiment', id: `design:${at('one')}` }
    expect(items().map(({ label, hint }) => [label, hint])).toEqual([['Edit in the designer', undefined], ['Walk through it in the designer', undefined], ['Show the experiment\u2019s file', undefined], ['Remove from the list', undefined]])
    rig.opened.length = 0
    for (const label of ['Edit in the designer', 'Walk through it in the designer', 'Show the experiment\u2019s file']) item(label)!.run!()
    await rig.settle()
    expect(rig.opened.filter(([what]) => what !== 'getRig')).toEqual([['openDesigner', { file: at('one') }], ['openDesigner', { file: at('one'), walk: true }], ['showSessionFile', at('one')]])
  })

  it('that the designer has saved are there in their new version, or can be put on the list', async () => {
    await open((pc) => { lay(pc); pc.added = [at('one')] })
    rig.library.disk[at('one')] = { name: 'One, wider', version: 2 }
    rig.tellSaved(at('one').toUpperCase())
    await rig.settle()
    expect([list(), news().saved]).toEqual([['Three rooms', 'One, wider'], ''])
    rig.tellSaved(at('two'))
    await rig.settle()
    expect(news().saved).toBe(at('two'))
    await act(rig.shelf.addDesigns([news().saved]))
    expect([list(), news().saved, rig.rest.chosen.value!.name]).toEqual([['Three rooms', 'One, wider', 'two'], '', 'two'])
  })

  it('stay as they are while a session runs with one', async () => {
    await open((pc) => { lay(pc); pc.added = [at('one')] })
    const id = `design:${at('one')}`
    await rig.runsV1(id)
    rig.view.chosen = { kind: 'experiment', id }
    expect(items().filter(({ disabled }) => disabled).map(({ label, hint }) => [label, hint])).toEqual([
      ['Look', 'the stimulus comes first'], ['Rehearse', 'the stimulus comes first'], ['Edit in the designer', 'the stimulus comes first'], ['Walk through it in the designer', 'the stimulus comes first'], ['Remove from the list', 'it runs now']
    ])
    rig.opened.length = 0
    item('Walk through it in the designer')!.run!()
    expect(rig.opened).toEqual([])
  })
})

describe('while a session runs', () => {
  it('nothing in the menus starts, looks or loads, and the pair that runs stays as it is', async () => {
    await open()
    await act(rig.shelf.pair('Z', 'a_experiment.py'))
    const { id } = rig.view.chosen
    await rig.runs(id)
    const off = (all: readonly MenuItem[]) => actions(all).filter(({ disabled }) => disabled).map(({ label, hint }) => [label, hint])
    expect(off(rig.shelf.itemsFor(rig.rest.what.value))).toEqual([
      ['Look', 'the stimulus comes first'], ['Rehearse', 'the stimulus comes first'], ['Edit in the designer', 'the stimulus comes first'], ['Pair with another experiment', 'it runs now'], ['Remove from the list', 'it runs now']
    ])
    expect(off(rig.shelf.addItems())).toEqual([['New experiment in the designer', 'the stimulus comes first'], ['Add experiments of the designer', 'the stimulus comes first'], ['Import a maze', 'the stimulus comes first']])
    rig.shelf.edit(rig.rest.maze.value!)
    await rig.settle()
    expect(rig.opened.filter(([what]) => what !== 'getRig')).toEqual([])
    // Another pair can be prepared for the next animal
    await act(rig.shelf.pair('Z', 'b_experiment.py'))
    expect([chosen(), rig.control.next.value?.name]).toEqual(['b in Z', 'b'])
    expect(off(rig.shelf.itemsFor(rig.rest.what.value)).map(([label]) => label)).toEqual(['Look', 'Rehearse', 'Edit in the designer'])
    await rig.ends()
    rig.view.chosen = { kind: 'experiment', id }
    expect(off(rig.shelf.itemsFor(rig.rest.what.value))).toEqual([]) // the page may still tell of it
  })

  it('the last change waits: only after it can be taken back what may be nowhere else', async () => {
    await open((pc) => { pc.scenes = { serial_custom_1766500000001: { id: 'serial_custom_1766500000001', config: maze('T') } } })
    const removeT = async () => { rig.view.chosen = { kind: 'maze', id: 'serial_custom_1766500000001' }; await removeIt() }
    await removeT()
    await act(rig.shelf.importFiles([file('U.json', maze('U'))]))
    expect(news().change).toBe('T is off the list') // which an import does not end
    await rig.runs(A)
    expect(news()).toMatchObject({ change: '', words: '' })
    await rig.ends()
    expect(news().change).toBe('T is off the list')
    await act(rig.shelf.undo())
    expect([chosen(), news().change]).toEqual(['maze T', ''])
    // Another change has taken its place meanwhile, or somebody has closed the line
    await removeT()
    await rig.runs(A, { sessionId: 's2' })
    await act(rig.shelf.pair('Z', 'b_experiment.py'))
    await rig.ends()
    expect(news().change).toBe('b runs in Z')
    news().change = ''
    await rig.runs(A, { sessionId: 's3' })
    await rig.ends()
    expect(news().change).toBe('')
  })
})

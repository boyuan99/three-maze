// The table of commands (src/designer/app/commands.ts): that every entry can be shown and pressed, which
// one a key means where several have it, and the few commands that remember something.
import { describe, expect, it } from 'vitest'
import { chordOf, commandForKey, COMMANDS, findCommands, runCommand } from '../../../../src/designer/app/commands.ts'
import type { CommandContext } from '../../../../src/designer/app/commands.ts'
import { createModel } from '../../../../src/designer/app/model.ts'
import { defaultWorkbench } from '../../../../src/designer/app/workbench.ts'
import type { Ref } from '../../../../src/designer/core/refs.ts'
import { ICONS } from '../../../../src/ui/icons.ts'
import { formatExperiment } from '../../../../src/experiment/index.ts'
import type { ExperimentFile, Vec3 } from '../../../../src/experiment/types.ts'
import { fixture } from '../core/fixture.ts'
import { memoryFiles } from './fakes.ts'

function setUp() {
  const model = createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file: fixture(), after: () => () => {} })
  const said: string[] = []
  let clipboard = ''
  const context: CommandContext = {
    model, bench: { ...defaultWorkbench(), screen: 'edit' },
    // Seen from the back: what is right in the picture is -x in the world
    view: { frame: () => {}, turnPlan: () => {}, wayOf: arrow => ({ Left: [1, 0, 0], Right: [-1, 0, 0], Up: [0, 1, 0], Down: [0, -1, 0] } as const)[arrow].slice() as Vec3 },
    // With the line ends that Windows gives back
    clipboard: { write: async (text) => { clipboard = text }, read: async () => clipboard.replaceAll('\n', '\r\n') }, notify: message => said.push(message),
    open: async () => {}, save: async () => true, addToList: null, addAsMazes: async () => {}, exportV0: async () => {}, exportDrawing: async () => {}, close: async () => {},
  }
  return { model, context, said, run: (id: string) => runCommand(id, context) }
}
const later = () => new Promise(resolve => setTimeout(resolve, 0))
const press = (key: string, more: Partial<Parameters<typeof chordOf>[0]> = {}) =>
  ({ key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...more })
const placeOf = (model: ReturnType<typeof setUp>['model'], id: string) => {
  const node = model.doc.world.objects.find(node => node.id === id)
  return node && 'position' in node ? node.position : undefined
}

describe('the commands', () => {
  it('have a name of their own and an icon that is there', () => {
    expect(new Set(COMMANDS.map(command => command.id)).size).toBe(COMMANDS.length)
    expect(COMMANDS.filter(({ icon }) => icon !== undefined && !Object.hasOwn(ICONS, icon)).map(({ id, icon }) => `${id}: ${icon}`)).toEqual([])
    const shown = COMMANDS.filter(command => !command.id.startsWith('nudge-'))
    expect(shown.filter(({ icon }) => !icon).map(({ id }) => id).filter(id => !id.startsWith('unit-'))).toEqual([])
  })

  it('have keys that a press can make, and no two the same', () => {
    const seen = new Map<string, string[]>()
    for (const { id, keys = [] } of COMMANDS) for (const key of keys) seen.set(key, [...seen.get(key) ?? [], id])
    expect([...seen].filter(([, ids]) => ids.length > 1)).toEqual([])
    for (const chord of seen.keys()) {
      const parts = chord.length > 1 ? chord.split(/\+(?=.)/) : [chord], key = parts.at(-1)!
      const event = press(key, { ctrlKey: parts.includes('Ctrl'), shiftKey: parts.includes('Shift'), altKey: parts.includes('Alt'), code: /^\d$/.test(key) ? `Digit${key}` : undefined })
      expect(chordOf(event)).toBe(chord)
    }
  })

  it('go by the key of a digit, whatever sign a keyboard types there, but leave a sign its own command', () => {
    expect(chordOf(press('@', { shiftKey: true, code: 'Digit2' }))).toBe('Shift+2')
    expect(chordOf(press('"', { shiftKey: true, code: 'Digit2' }))).toBe('Shift+2')
    expect(chordOf(press('\u00e9', { code: 'Digit2' }))).toBe('2')
    expect(chordOf(press('?', { shiftKey: true, code: 'Digit8' }))).toBe('?')
  })

  it('leave a key to typing, but for those that hold everywhere', () => {
    const { context } = setUp()
    context.model.doc.select(['object:ball'])
    expect(commandForKey(press('Delete'), context, false)?.id).toBe('delete')
    expect(commandForKey(press('Delete'), context, true)).toBe(null)
    expect(commandForKey(press('s', { ctrlKey: true }), context, true)?.id).toBe('save')
    // Letters mean the same with a small and a large one, and on a Mac
    expect(commandForKey(press('Z', { metaKey: true, shiftKey: true }), context, false)).toBe(null) // nothing to redo
    context.model.doc.undo()
  })

  it('are found by words of their name first, then by other words', () => {
    const { context } = setUp()
    const ids = (query: string) => findCommands(query, context).map(command => command.id)
    expect(ids('grid')[0]).toMatch(/grid/)
    expect(ids('scene condition')).toEqual(['switch-rule'])
    expect(ids('nothing is called that')).toEqual([])
  })
})

describe('the arrow keys', () => {
  it('move what is selected the way they point in the picture, by one step of the grid or by ten', () => {
    const { model, context } = setUp()
    const arrow = (key: string, more = {}) => commandForKey(press(key, more), context, false)?.run(context)
    const [x, y, z] = placeOf(model, 'ball')!
    model.doc.select(['object:ball'])
    arrow('ArrowRight')
    arrow('ArrowRight')
    arrow('ArrowUp', { shiftKey: true })
    expect(placeOf(model, 'ball')).toEqual([x - 2, y + 10, z])
    // Pressed in a row they are one step
    expect(model.doc.undoLabel).toBe('Nudge')
    model.doc.undo()
    expect([placeOf(model, 'ball'), model.doc.undoLabel]).toEqual([[x, y, z], null])
    // With nothing to move, or with Ctrl, they are free for something else
    expect(commandForKey(press('ArrowRight', { ctrlKey: true }), context, false)).toBe(null)
    model.doc.select([])
    expect(commandForKey(press('ArrowRight'), context, false)).toBe(null)
  })
})

describe('duplicating again', () => {
  it('goes on with the row that the first copy began', () => {
    const { model, run } = setUp()
    model.doc.select(['object:ball'])
    run('duplicate')
    const [copy] = model.doc.selection as [Ref]
    expect(copy).toBe('object:ball2')
    model.doc.edit('Move', ({ world }) => { Object.assign(world.objects.find(node => node.id === 'ball2')!, { position: [10, 3, -50] }) })
    run('duplicate')
    expect([model.doc.selection, placeOf(model, 'ball3')]).toEqual([['object:ball3'], [20, 3, -50]])
  })

  it('begins anew in another experiment, though the things have the same names', async () => {
    const { model, run } = setUp()
    model.doc.select(['object:ball'])
    run('duplicate')
    model.doc.edit('Move', ({ world }) => { Object.assign(world.objects.find(node => node.id === 'ball2')!, { position: [90, 3, -50] }) })
    const file = structuredClone(model.doc.file)
    model.create(file)
    model.doc.select(['object:ball2'])
    run('duplicate')
    expect(placeOf(model, 'ball3')).toEqual([91, 3, -49]) // one step of the grid beside it
  })
})

describe('deleting', () => {
  it('says what the task still asks for of the things that were deleted, and which other worlds have them', () => {
    const { model, run, said } = setUp()
    const remove = (...refs: Ref[]) => {
      model.doc.select(refs)
      run('delete')
    }
    model.doc.edit('Copy', ({ file }) => { for (const id of ['second', 'third']) file.worlds[id] = structuredClone(file.worlds.maze!) }, { whole: true })
    remove('zone:goalLeft', 'object:floor')
    model.doc.enter('second')
    remove('zone:goalLeft', 'zone:goalRight', 'spawn:second')
    model.doc.enter('third')
    remove('spawn:second')
    remove('zone:goalLeft')
    expect(said).toEqual([
      'Deleted here, but the task still names goalLeft, which only second and third have now',
      'Deleted here, but the task still names goalLeft and second, which only third and maze have now',
      'Deleted here, but the task still names second, which only maze has now',
      'Deleted, but the task still names goalLeft',
    ])
    remove('object:ball')
    expect(said).toHaveLength(4) // the task lacks a zone as before, and that has nothing to do with the ball
  })

  it('asks before it takes a material off, and leaves the start where it is', () => {
    const { model, context, run, said } = setUp()
    model.doc.select(['material:cue'])
    run('delete')
    expect(context.bench.dialog).toEqual({ name: 'delete-material', material: 'cue' })
    model.doc.select(['spawn:start'])
    run('delete')
    expect([Object.keys(model.doc.world.spawns), said]).toEqual([['start', 'second'], ['The start stays: every session starts there']])
  })

  it('takes away what one sees: no state in the World workspace, nothing of the world in Task', () => {
    const { model, context, run } = setUp()
    const before = model.doc.file
    model.doc.select(['state:iti'])
    expect(run('delete')).toBe(false)
    context.bench.workspace = 'task'
    expect(run('delete')).toBe(false)
    model.doc.select(['object:ball', 'state:iti'])
    expect(run('delete')).toBe(false)
    expect(model.doc.file).toBe(before)
    context.bench.workspace = 'world'
    run('delete')
    expect([placeOf(model, 'ball'), Object.keys(model.doc.file.task!.stateMachine.states)]).toEqual([undefined, ['run', 'iti']])
  })
})

describe('selecting everything', () => {
  it('takes along where the animal is put and the lamps, so that a maze is moved as a whole', () => {
    const { model, run } = setUp()
    model.setLocked(['zone:goalRight'], true)
    model.doc.edit('Sun', ({ world }) => { world.lights!.push({ type: 'directional', position: [90, 300, 40] }) })
    run('select-all')
    expect(model.doc.selection).toEqual([
      'object:floor', 'object:leftWall', 'object:rightWall', 'object:arm', 'object:ball', 'zone:goalLeft', 'spawn:start', 'spawn:second', 'light:1',
    ])
    run('nudge-left')
    expect(model.doc.world.spawns.start!.position).toEqual([1, 0, -5])
    // The start is all that Delete leaves; without a word, for nobody has asked to delete only that
    run('delete')
    expect([model.doc.world.objects, Object.keys(model.doc.world.spawns)]).toEqual([[], ['start']])
  })
})

describe('hiding', () => {
  it('is taken back by the same key', () => {
    const { model, run, said } = setUp()
    model.doc.select(['object:ball', 'zone:goalLeft'])
    run('hide')
    expect([model.notes.hidden, model.doc.selection, said]).toEqual([['object:ball', 'zone:goalLeft'], [], ['2 things hidden here (still in the experiment)']])
    // A hidden thing can be selected in the list; with one that is seen beside it, both are hidden
    model.doc.select(['object:ball', 'object:floor'])
    run('hide')
    expect(model.notes.hidden).toEqual(['zone:goalLeft', 'object:ball', 'object:floor'])
    model.doc.select(['object:ball', 'zone:goalLeft'])
    run('hide')
    expect([model.notes.hidden, said.length]).toEqual([['object:floor'], 2])
  })
})

describe('copying', () => {
  it('brings the pictures along into another experiment, under a free name if that has another one', async () => {
    const { model, context, run } = setUp()
    const picture = (...bytes: number[]) => ({ bytes: new Uint8Array(bytes), type: 'image/png' })
    const open = (image: ReturnType<typeof picture>, change: (file: ExperimentFile) => void = () => {}) => {
      const file = fixture()
      change(file)
      model.open({ origin: { kind: 'new' }, text: formatExperiment(file), sidecar: null, readAsset: async () => image })
    }
    const pasteInto = async (image: ReturnType<typeof picture>) => {
      open(image, ({ worlds: { maze } }) => { maze!.textures!.stripes!.period = [9, 9] })
      await model.assets.bytes('assets/stripes.png')
      run('paste')
      await later()
      const wall = model.doc.world.objects.find(node => node.id === 'leftWall2') as { material: string }
      return model.doc.world.textures![model.doc.world.materials![wall.material]!.texture!]!.image
    }
    open(picture(1, 2))
    model.doc.select(['object:leftWall'])
    run('copy')
    await later()
    // Another picture has that name here, and in the next one it is the same picture
    const brought = await pasteInto(picture(7))
    expect(brought).toBe('assets/stripes-2.png')
    expect(await model.assets.bytes(brought)).toEqual(picture(1, 2))
    expect(await pasteInto(picture(1, 2))).toBe('assets/stripes.png')
    // In the same experiment nothing has to be brought
    expect(model.assets.pending.size).toBe(0)
    run('paste')
    await later()
    expect([model.assets.pending.size, context.model.doc.world.objects.filter(node => node.id.startsWith('leftWall')).length]).toEqual([0, 3])
  })
})

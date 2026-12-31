// Settings and buttons in the Task workspace, on a real model: how the list shows them, what the menus make, what is
// picked and undone then; and what the File workspace says of them.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { duplicateWorld } from '../../../../../src/designer/core/worlds.ts'
import { ACTION_KINDS } from '../../../../../src/designer/task/catalogue.ts'
import type { Tasked } from '../../../../../src/designer/task/parts.ts'
import { changesBetween } from '../../../../../src/designer/ui/file/changes.ts'
import { outlineOf } from '../../../../../src/designer/ui/file/outline.ts'
import { waysToAdd } from '../../../../../src/designer/ui/task/addMenus.ts'
import { operandItems } from '../../../../../src/designer/ui/task/fields/operands.ts'
import { findTaskLines, sectionLines } from '../../../../../src/designer/ui/task/lines.ts'
import { spawnsEverywhere } from '../../../../../src/designer/ui/task/menus.ts'
import { actionKey, pickAt, pickKey, placeTitle } from '../../../../../src/designer/ui/task/store.ts'
import type { MenuItem } from '../../../../../src/ui/parts/menu.ts'
import type { ExperimentFile, Operand } from '../../../../../src/experiment/types.ts'
import { alternation, draftOf, timed } from '../../task/tasks.ts'
import { desk } from './desk.ts'

afterEach(() => vi.restoreAllMocks())

type Entry = Extract<MenuItem, { label: string }>
const entries = (items: readonly MenuItem[]): Entry[] =>
  items.filter((item): item is Entry => typeof item === 'object' && 'label' in item)
const press = (items: readonly MenuItem[], label: string) => entries(items).find(item => item.label === label)!.run!()

function offering(): ExperimentFile {
  const file = timed(), task = file.task!
  task.variables = { rewardMs: { initial: 70, setting: { label: 'Reward', unit: 'ms', min: 40, max: 300 } }, probesLeft: { initial: 0 }, ...task.variables }
  task.buttons = {
    probes: { label: 'Five trials without water', do: [{ set: { probesLeft: 5 } }] },
    home: { label: 'Back to the start', do: [{ freeze: false }, { teleport: 'start' }] },
  }
  return { ...file, version: '1.1' }
}

describe('the list of the task', () => {
  it('has the buttons beside the variables, with what they say, and marks what the operator can change', () => {
    const file = offering() as ExperimentFile & Tasked
    const lines = (section: 'variables' | 'buttons') => sectionLines(file, section).map(({ key, figure, note, idle }) => [key, figure, note, idle])
    expect(lines('variables').slice(0, 3)).toEqual([
      ['variable:rewardMs', '70 ms', 'setting', true], ['variable:probesLeft', '0', '', false], ['variable:choice', 'none', 'per trial', false],
    ])
    expect(lines('buttons')).toEqual([
      ['button:probes', '', 'Five trials without water', false], ['button:home', '', 'Back to the start', false],
    ])
  })

  it('finds a button by what it says, and the settings by what they are', () => {
    const file = offering() as ExperimentFile & Tasked, found = (query: string) => findTaskLines(file, query).map(line => line.key)
    expect([found('without water'), found('buttons home'), found('setting')]).toEqual([['button:probes'], ['button:home'], ['variable:rewardMs']])
  })
})

describe('a button', () => {
  it('is made to do one thing, called as that is, and picked; undo takes it away', () => {
    const { store, actions, task, model } = desk(alternation())
    const { items } = waysToAdd(actions, 'choose', true).buttons
    expect(entries(items!).map(item => item.label)).toEqual(ACTION_KINDS.map(kind => kind.title))
    press(items!, 'Give a reward')
    expect([task().buttons, pickKey(store.pick.value)]).toEqual([
      { reward: { label: 'Give a reward', do: [{ reward: { durationMs: 70 } }] } }, 'button:reward',
    ])
    // With what it needs, all in one step
    press(items!, 'Count')
    expect([Object.keys(task().buttons!), task().variables!.count]).toEqual([['reward', 'count'], { initial: 0 }])
    model.doc.undo()
    expect([Object.keys(task().buttons!), task().variables!.count, pickKey(store.pick.value)]).toEqual([['reward'], undefined, ''])
    model.doc.undo()
    expect(task()).toEqual(alternation().task)
    model.doc.redo()
    expect(Object.keys(task().buttons!)).toEqual(['reward'])
  })

  it('that teleports goes to a spawn point that is there in every world', () => {
    const file = alternation()
    file.worlds.maze!.spawns = { left: { position: [-20, 0, 0] }, ...file.worlds.maze!.spawns }
    duplicateWorld(file, 'maze')
    delete file.worlds.maze2!.spawns.left
    expect(spawnsEverywhere(file)).toEqual(['start'])
    const { actions, task } = desk({ ...file, version: '1.1' })
    actions.addButton(ACTION_KINDS.find(kind => kind.id === 'teleport')!)
    expect(task().buttons!.teleport!.do).toEqual([{ teleport: 'start' }])
  })

  it('is copied, renamed and removed like the other parts', () => {
    const { store, actions, task, told, model } = desk(offering())
    actions.duplicate({ kind: 'button', id: 'probes' })
    expect([Object.keys(task().buttons!), pickKey(store.pick.value)]).toEqual([['probes', 'probes2', 'home'], 'button:probes2'])
    actions.rename('button', 'probes2', 'dry')
    expect([Object.keys(task().buttons!), pickKey(store.pick.value)]).toEqual([['probes', 'dry', 'home'], 'button:dry'])
    actions.remove({ kind: 'button', id: 'dry' })
    expect([Object.keys(task().buttons!), store.pick.value, told()]).toEqual([['probes', 'home'], null, []])
    // A button that does nothing else goes with its variable
    actions.remove({ kind: 'variable', id: 'probesLeft' })
    expect([Object.keys(task().buttons!), told()]).toEqual([
      ['home'], ['Variable probesLeft removed, with 1 assignment and 1 button that did nothing else'],
    ])
    model.doc.undo()
    expect(task().buttons).toEqual(offering().task!.buttons)
  })

  it('is where its actions are picked and what a thing that it uses points to', () => {
    const { store, task } = desk(offering()), at = { button: 'home' }
    expect([pickKey(pickAt(at)), placeTitle(task(), at)]).toEqual(['button:home', 'home, when pressed'])
    store.choose({ kind: 'variable', id: 'probesLeft' })
    expect([...store.marked.value.actions]).toEqual([actionKey({ button: 'probes' }, 0)])
  })
})

describe('a number that is written somewhere', () => {
  const offer = (file: ExperimentFile, value: Operand, wanted: string, type: 'number' | 'text' = 'number') => {
    const got: { operand: Operand | null } = { operand: null }
    const items = operandItems({
      file: file as Tasked, value, type, plain: 70, wanted, choose: () => {},
      make(_, write, then) {
        const draft = draftOf(file)
        got.operand = write(draft)
        // Where it is read says what it is for
        file.task!.stateMachine.states.run!.entry!.push({ reward: { durationMs: got.operand as { var: string } } })
        then?.(draft)
      },
    })
    return { items, got }
  }
  it('becomes a setting of the operator, with a name, a unit and limits', () => {
    const file = timed(), { items, got } = offer(file, 90, 'reward')
    press(items, 'A new setting')
    expect([got.operand, file.task!.variables!.reward]).toEqual([
      { var: 'reward' }, { initial: 90, setting: { label: 'Reward', unit: 'ms', min: 20, max: 300 } },
    ])
  })
  it('only if it is one', () => {
    expect(entries(offer(timed(), 'left', 'side', 'text').items).map(item => item.label)).not.toContain('A new setting')
  })
})

describe('the file', () => {
  it('lists the buttons and says what has become of them', () => {
    const file = offering(), next = structuredClone(file)
    expect(outlineOf(file).map(entry => entry.pointer)).toEqual(expect.arrayContaining(['/task/buttons', '/task/buttons/probes', '/task/buttons/home']))
    next.task!.buttons!.probes!.label = 'Ten trials without water'
    delete next.task!.buttons!.home
    const said = changesBetween(file, next).map(({ kind, name, what, from, to }) => [kind, name, what, from, to].filter(Boolean).join(' '))
    expect(said).toEqual(['changed button probes label Five trials without water Ten trials without water', 'removed button home'])
  })
})

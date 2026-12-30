// What a person does with the task and what is picked, placed and said then, on a real model.
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { flowAt } from '../../../../../src/designer/task/parts.ts'
import { AFTER_A_TIME } from '../../../../../src/designer/ui/task/menus.ts'
import { actionKey, pickKey } from '../../../../../src/designer/ui/task/store.ts'
import { alternation, timed } from '../../task/tasks.ts'
import { desk } from './desk.ts'

afterEach(() => vi.restoreAllMocks())

describe('what is picked', () => {
  it('is a state of the selection, or one other thing', () => {
    const { store, model } = desk(timed())
    store.choose({ kind: 'state', id: 'run' })
    expect([model.doc.selection, pickKey(store.pick.value)]).toEqual([['state:run'], 'state:run'])
    store.choose({ kind: 'timer', id: 'iti' })
    expect([model.doc.selection, pickKey(store.pick.value)]).toEqual([[], 'timer:iti'])
    store.choose({ kind: 'state', id: 'iti' })
    store.choose({ kind: 'state', id: 'run' }, 'toggle')
    expect([store.states.value, store.pick.value]).toEqual([['iti', 'run'], null])
  })
  it('is nothing any more once it is gone, and back with undo', () => {
    const { store, actions, model } = desk(timed())
    store.choose({ kind: 'variable', id: 'choice' })
    model.doc.edit('Remove it elsewhere', ({ file }) => { delete file.task!.variables!.choice })
    expect(store.pick.value).toBe(null)
    model.doc.undo()
    expect(pickKey(store.pick.value)).toBe('variable:choice')
    actions.remove({ kind: 'timer', id: 'iti' })
    expect(store.pick.value).toBe(null)
  })
  it('may be a parameter that only a world gives', () => {
    const file = timed()
    file.worlds.maze!.taskParams = { pause: 12 }
    const { store } = desk(file)
    store.choose({ kind: 'parameter', id: 'pause' })
    expect(pickKey(store.pick.value)).toBe('parameter:pause')
    store.choose({ kind: 'parameter', id: 'nowhere' })
    expect(store.pick.value).toBe(null)
  })
  it('marks what uses it: transitions, and single actions', () => {
    const { store } = desk(timed())
    store.choose({ kind: 'variable', id: 'lastChoice' })
    // The condition with a name asks for it, so the transition with that condition does too
    expect([...store.marked.value.flows]).toEqual(['consume/timer:consume/0', 'evaluate/always/0'])
    store.hover.value = { kind: 'timer', id: 'timeout' }
    expect([...store.marked.value.flows, ...store.marked.value.actions]).toEqual([
      'run/timer:timeout/0', actionKey({ state: 'run', list: 'entry' }, 0), actionKey({ state: 'run', list: 'exit' }, 0),
    ])
  })
})

describe('changing the task', () => {
  it('draws a transition that waits for a time of its own, and picks it', () => {
    const { store, actions, task, model } = desk(alternation())
    actions.connect('choose', AFTER_A_TIME, 'betweenTrials')
    expect(pickKey(store.pick.value)).toBe('transition:choose/timer:wait/0')
    expect(task().stateMachine.states.choose!.entry!.at(-1)).toEqual({ timer: { start: 'wait', duration: 2 } })
    model.doc.undo()
    expect(task()).toEqual(alternation().task)
    actions.connect('choose', 'exit:goalLeft', null, [400, 30.4])
    expect(Object.keys(task().stateMachine.states)).toHaveLength(4)
    expect(model.sidecar.states.state).toEqual([400, 30])
  })
  it('gives a new timer a name that differs from the others in more than letter case', () => {
    const { actions, task } = desk(alternation())
    actions.rename('timer', 'interval', 'Wait')
    actions.connect('choose', AFTER_A_TIME, 'judge')
    expect(Object.keys(task().stateMachine.states.choose!.on!)).toContain('timer:wait2')
  })
  it('builds a state from its own sheet: what it waits for, and where that leads, also to a state not made yet', () => {
    const { store, actions, task, model } = desk(alternation())
    store.choose({ kind: 'state', id: 'choose' })
    const at = actions.addTransition('choose', AFTER_A_TIME)
    const made = () => flowAt(task(), at)!.transition
    expect([at, pickKey(store.pick.value)]).toEqual([{ state: 'choose', event: 'timer:wait', index: 0 }, 'state:choose'])
    actions.leadTo(at, 'tooLate')
    expect([made(), pickKey(store.pick.value)]).toEqual([{ goto: 'tooLate' }, 'state:choose'])
    expect(Object.keys(task().stateMachine.states)).toEqual(['choose', 'tooLate', 'judge', 'betweenTrials'])
    // One step of undo takes both back; a name that is there already, however it is written, is that state
    model.doc.undo()
    expect([made(), Object.keys(task().stateMachine.states).length]).toEqual([{}, 3])
    actions.leadTo(at, 'JUDGE')
    expect([made(), Object.keys(task().stateMachine.states).length]).toEqual([{ goto: 'judge' }, 3])
  })
  it('follows a thing that gets another name', () => {
    const { store, actions, task } = desk(timed())
    store.choose({ kind: 'variable', id: 'choice' })
    actions.rename('variable', 'choice', 'side')
    expect([pickKey(store.pick.value), JSON.stringify(task()).includes('"choice"')]).toEqual(['variable:side', false])
    store.choose({ kind: 'event', event: 'timer:iti' })
    actions.rename('timer', 'iti', 'pause')
    expect(pickKey(store.pick.value)).toBe('event:timer:pause')
    store.choose({ kind: 'state', id: 'iti' })
    actions.rename('state', 'iti', 'between')
    expect([store.states.value, task().stateMachine.initial]).toEqual([['between'], 'between'])
  })
  it('says what else has gone, and keeps the last state', () => {
    const { actions, told, task } = desk(alternation())
    actions.removeStates(['judge'])
    expect(told()).toEqual(['State judge removed, with 2 transitions that led to it'])
    actions.removeStates(['choose', 'betweenTrials'])
    expect(told().at(-1)).toBe('A task needs at least one state')
    expect(Object.keys(task().stateMachine.states)).toEqual(['choose', 'betweenTrials'])
  })
})

describe('places set by hand', () => {
  it('go with the name of a state, and copies stand beside', () => {
    const { model, actions } = desk(alternation())
    model.placeState('judge', [640, 80])
    actions.rename('state', 'judge', 'decide')
    expect(model.sidecar.states.decide).toEqual([640, 80])
    model.doc.undo()
    expect(model.sidecar.states.judge).toEqual([640, 80])
    actions.duplicateStates(['judge', 'choose'])
    expect([model.sidecar.states.judge2, model.sidecar.states.choose2]).toEqual([[672, 112], undefined])
  })
  it('are not taken over by a new state with the name of an old one', () => {
    const { model, actions } = desk(alternation())
    expect(actions.addState([500, 500])).toBe('state')
    actions.rename('state', 'state', 'pause')
    expect(actions.addState()).toBe('state')
    expect([model.sidecar.states.pause, model.sidecar.states.state]).toEqual([[500, 500], undefined])
  })
  it('are taken back and set again, as long as nothing else was done since', () => {
    const { store, model, actions } = desk(alternation())
    const detach = store.attach()
    store.drop(new Map([['judge', [640, 80]]]))
    expect(model.sidecar.states).toEqual({ judge: [640, 80] })
    expect(store.undoPlacing()).toBe(true)
    expect(model.sidecar.states).toEqual({})
    expect(store.redoPlacing()).toBe(true)
    expect(model.sidecar.states).toEqual({ judge: [640, 80] })
    store.putBack(['judge', 'choose'])
    expect(model.sidecar.states).toEqual({})
    store.undoPlacing()
    actions.setInitial('judge')
    expect([store.undoPlacing(), model.sidecar.states]).toEqual([false, { judge: [640, 80] }])
    detach()
  })
})

describe('the drawing', () => {
  it('is there while the workspace is, and follows the task', async () => {
    const { store, actions } = desk(alternation())
    expect(store.drawing.value).toBe(null)
    const detach = store.attach()
    expect(store.drawing.value!.states.map(state => state.id)).toEqual(['choose', 'judge', 'betweenTrials'])
    actions.addState()
    await nextTick()
    expect(store.drawing.value!.states).toHaveLength(4)
    detach()
  })
  it('is laid out again when the size of the page is known at last, and stays as it is when that changes', async () => {
    const { store } = desk(alternation())
    store.attach()
    const guess = store.drawing.value!
    store.page.value = { x: 1200, y: 320 }
    await nextTick()
    const known = store.drawing.value!
    // Three states side by side
    expect([guess, known].map(({ states }) => new Set(states.map(state => state.y)).size)).toEqual([2, 1])
    store.page.value = { x: 320, y: 1200 }
    await nextTick()
    expect(store.drawing.value).toBe(known)
  })
  it('lets what a dragged state pushes aside come back when it has passed', async () => {
    const { store } = desk(timed())
    store.attach()
    const before = store.drawing.value!
    const { x, y } = before.states.find(state => state.id === 'consume')!
    const pathOf = (drawing: typeof before) =>
      drawing.flows.filter(flow => flow.at.state !== 'consume' && flow.flow.transition.goto !== 'consume')
        .map(flow => [flow.key, flow.points])
    for (const dx of [-150, -300, -450, 0]) {
      store.drag(new Map([['consume', [x + dx, y + dx / 3]]]))
      await nextTick()
    }
    expect(pathOf(store.drawing.value!)).toEqual(pathOf(before))
    store.drop(null)
    await nextTick()
    expect(store.drawing.value!.states.map(({ id, x, y }) => [id, x, y])).toEqual(before.states.map(({ id, x, y }) => [id, x, y]))
  })
})

// The lists and menus of the Task workspace, made from what the task and its worlds have, and the words
// for how long a session takes.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { duplicateWorld } from '../../../../../src/designer/core/worlds.ts'
import type { Rehearsal } from '../../../../../src/designer/task/rehearse.ts'
import { writeRule } from '../../../../../src/designer/task/rules.ts'
import type { Tasked } from '../../../../../src/designer/task/parts.ts'
import { operandItems } from '../../../../../src/designer/ui/task/fields/operands.ts'
import type { SwitchOptions } from '../../../../../src/designer/ui/task/fields/operands.ts'
import { expectedLength } from '../../../../../src/designer/ui/task/length.ts'
import { findTaskLines, SECTIONS, sectionLines, trialsFigure } from '../../../../../src/designer/ui/task/lines.ts'
import type { SectionId } from '../../../../../src/designer/ui/task/lines.ts'
import { eventItems, namesIn } from '../../../../../src/designer/ui/task/menus.ts'
import type { MenuItem } from '../../../../../src/ui/parts/menu.ts'
import type { ExperimentFile, Operand } from '../../../../../src/experiment/types.ts'
import { alternation, draftOf, timed } from '../../task/tasks.ts'
import { desk } from './desk.ts'

afterEach(() => vi.restoreAllMocks())

type Entry = Extract<MenuItem, { label: string }>
const entries = (items: readonly MenuItem[]): Entry[] =>
  items.filter((item): item is Entry => typeof item === 'object' && 'label' in item)
const press = (items: readonly MenuItem[], label: string) => entries(items).find(item => item.label === label)!.run!()

describe('the contents of a task', () => {
  const lines = (file: ExperimentFile, section: SectionId) => sectionLines(file as Tasked, section)
    .map(line => [line.name, line.figure, ...line.note ? [line.note] : [], ...line.idle ? ['idle'] : []])
  it('gives every part the figure that says most about it', () => {
    const file = timed()
    expect(lines(file, 'states')).toEqual([['iti', '1', 'first'], ['run', '3'], ['evaluate', '2'], ['consume', '1']])
    expect(lines(file, 'events')[0]).toEqual(['iti runs out', '1'])
    expect(lines(file, 'timers')).toEqual([['iti', '2\u20134 s'], ['timeout', '60 s'], ['consume', '2 s']])
    expect(lines(file, 'variables')).toEqual([['choice', 'none', 'per trial'], ['lastChoice', 'none']])
    file.task!.variables!.right = { countOf: 'correct', inLast: 10 }
    expect(lines(file, 'variables').at(-1)).toEqual(['right', 'last 10', 'idle'])
    expect(lines(file, 'conditions')).toEqual([['isCorrect', '1']])
    expect(lines(file, 'blocks')).toEqual([['shaping', '10'], ['alternation', '110']])
    expect(lines(file, 'parameters')).toEqual([['rule', 'any, alternate']])
    expect(lines(file, 'factors')).toEqual([['delay', '2\u20134']])
  })
  it('writes out the values of a parameter as far as the narrowest list has room for them beside its name', () => {
    const file = timed(), [world] = Object.values(file.worlds), names = (...ids: string[]) => {
      file.worlds = Object.fromEntries(ids.map(id => [id, { ...world!, taskParams: { world: id } }]))
      return lines(file, 'parameters').find(([name]) => name === 'world')?.[1]
    }
    expect([names('shut', 'open'), names('shut', 'open', 'night')]).toEqual(['shut, open', '3 values'])
  })
  it('marks what nothing uses', () => {
    const file = timed()
    file.task!.variables!.spare = { initial: 0 }
    file.task!.stateMachine.states.lost = {}
    expect(lines(file, 'variables').at(-1)).toEqual(['spare', '0', 'idle'])
    expect(lines(file, 'states').at(-1)).toEqual(['lost', '0', 'idle'])
  })
  it('finds a part by its name and by what it is', () => {
    const file = timed() as ExperimentFile & Tasked
    const found = (query: string) => findTaskLines(file, query).map(line => line.key)
    expect(found('choice')).toEqual(['variable:choice', 'variable:lastChoice'])
    expect(found('timers iti')).toEqual(['timer:iti'])
    expect(found('nothing of this kind')).toEqual([])
    expect(SECTIONS.flatMap(({ id }) => sectionLines(file, id)).every(
      (line, i, all) => all.findIndex(other => other.key === line.key) === i
    )).toBe(true)
  })
  it('says how many trials are planned, or how long it goes on', () => {
    const task = timed().task!
    expect(trialsFigure(task)).toBe('120 trials')
    expect(trialsFigure({ ...task, trials: undefined, end: { maxDuration: 1200 } })).toBe('20 min')
    expect(trialsFigure({ ...task, trials: undefined, end: { maxDuration: 90 } })).toBe('90 s')
    expect(trialsFigure({ ...task, trials: undefined })).toBe('')
  })
})

describe('the menu of events', () => {
  it('offers the zones of the worlds a state is in, the timers, and a new one', () => {
    const file = alternation()
    const chosen: string[] = []
    const items = eventItems(file, event => chosen.push(event), { current: 'enter:goalLeft' })
    expect(entries(items).map(item => item.label))
      .toEqual(['Enters goalLeft', 'Enters goalRight', 'Leaves a zone', 'interval', 'After a time', 'At once'])
    expect(entries(items)[0]!.on).toBe(true)
    press(items, 'Enters goalRight')
    press(items, 'At once')
    press(entries(items).find(item => item.label === 'Leaves a zone')!.items!, 'Leaves goalLeft')
    expect(chosen).toEqual(['enter:goalRight', 'always', 'exit:goalLeft'])
  })
  it('says in which world a zone is, if not in all', () => {
    const file = alternation()
    duplicateWorld(file, 'maze')
    delete file.worlds.maze2!.zones!.goalLeft
    file.worlds.maze2!.zones!.door = { position: [0, 5, 0], size: [10, 10, 10] }
    expect(namesIn(file, 'zones')).toEqual([
      { id: 'goalLeft', worlds: ['maze'] }, { id: 'goalRight', worlds: ['maze', 'maze2'] }, { id: 'door', worlds: ['maze2'] },
    ])
    expect(entries(eventItems(file, () => {})).slice(0, 3).map(item => item.hint)).toEqual(['in maze', undefined, 'in maze2'])
    expect(entries(eventItems(file, () => {}, { worlds: ['maze2'] })).slice(0, 2).map(item => [item.label, item.hint]))
      .toEqual([['Enters goalRight', undefined], ['Enters door', undefined]])
    // A new state is in no world until something leads to it, but there are zones to wait for
    expect(entries(eventItems(file, () => {}, { worlds: [] })).slice(0, 3).map(item => item.label)).toEqual(['Enters goalLeft', 'Enters goalRight', 'Enters door'])
  })
  it('has the end of a change of worlds, where there are several', () => {
    const file = alternation(), chosen: string[] = []
    const offered = () => entries(eventItems(file, event => chosen.push(event))).some(item => item.label === 'The world has changed')
    expect(offered()).toBe(false)
    duplicateWorld(file, 'maze')
    expect(offered()).toBe(true)
    press(eventItems(file, event => chosen.push(event)), 'The world has changed')
    expect(chosen).toEqual(['world:switched'])
  })
})

describe('where a value comes from', () => {
  function offer(file: ExperimentFile, more: Partial<SwitchOptions>) {
    const got: { operand: Operand | null } = { operand: null }
    const items = operandItems({
      file: file as Tasked, value: 70, type: 'number', plain: 70, wanted: 'reward',
      choose: (operand) => { got.operand = operand }, make: (_, write) => { got.operand = write(draftOf(file)) }, ...more,
    })
    return { items, got }
  }
  it('offers what can hold a value of the type', () => {
    const file = timed()
    file.task!.variables!.count = { initial: 0 }
    expect(entries(offer(file, {}).items).map(item => item.label))
      .toEqual(['A fixed value', 'count', 'A new setting', 'A new parameter', 'delay', 'A new factor'])
    expect(entries(offer(file, { value: 'left', type: 'text' }).items).map(item => item.label))
      .toEqual(['A fixed value', 'choice', 'lastChoice', 'rule', 'A new parameter', 'A new factor'])
    expect(entries(offer(file, { value: 'left', type: 'text', except: { kind: 'var', id: 'choice' } }).items).some(
      item => item.label === 'choice'
    )).toBe(false)
  })
  it('makes a parameter that every block has, or a factor around what the value was', () => {
    const file = timed()
    const first = offer(file, {})
    press(first.items, 'A new parameter')
    expect([first.got.operand, file.task!.trials!.blocks!.map(block => block.params!.reward)])
      .toEqual([{ param: 'reward' }, [70, 70]])
    const second = offer(file, { value: 2, wanted: 'wait' })
    press(second.items, 'A new factor')
    expect([second.got.operand, file.task!.trials!.factors!.wait]).toEqual([{ factor: 'wait' }, { uniform: [2, 4] }])
    const back = offer(file, { value: { param: 'reward' } })
    press(back.items, 'A fixed value')
    expect(back.got.operand).toBe(70)
  })
})

describe('how long a session takes', () => {
  const done = (count: number) => Array.from({ length: count }, (_, i) => ({ trial: i + 1 })) as Rehearsal['trials']
  const run = (more: Partial<Rehearsal>): Rehearsal => ({
    seconds: 900, trials: done(120), rewards: 0, worlds: [], ended: 'whenBlocksDone', state: 'run', stuck: null, fault: null,
    ...more,
  })
  it('is said with what it rests on', () => {
    const { task } = timed()
    expect(expectedLength(task!, run({}), 20)).toMatchObject({ text: 'about 15 min', bad: false })
    expect(expectedLength(task!, run({}), 20)!.tip).toBe('Rehearsed with a model animal that runs 20 cm/s, always the shortest way, '
      + 'into zones chosen at random: 120 trials in 15 min. The pauses and detours of a real one come on top.')
    // How far it gets counts for more than the time, which is known
    expect(expectedLength({ ...task!, end: { maxDuration: 900 } }, run({ trials: done(70), ended: 'maxDuration' }), 20)!.text)
      .toBe('about 70 of 120 trials')
    expect(expectedLength(task!, run({ trials: done(70), ended: 'endSession' }), 20)!.text).toBe('about 70 of 120 trials in 15 min')
    // The planned trials do not all come if the session ends before
    const short = { ...task!, end: { maxTrials: 100 } }
    expect(expectedLength(short, run({ trials: done(70), ended: 'endSession' }), 20)!.text).toBe('about 70 of 100 trials in 15 min')
    expect(expectedLength(short, run({ trials: done(100), ended: 'maxTrials' }), 20)!.text).toBe('about 15 min')
    // A session that ends after a time says so itself
    const free = { ...task!, trials: undefined, end: { maxDuration: 1200 } }
    expect(expectedLength(free, run({ trials: [], ended: 'maxDuration' }), 20)).toBe(null)
    expect(expectedLength(free, run({ trials: done(33), ended: 'maxDuration' }), 20)!.text).toBe('about 33 trials')
  })
  it('says why a task does not come to its end', () => {
    const { task } = timed()
    const stuck = (why: Rehearsal['stuck']) => {
      const { text, tip, bad } = expectedLength(task!, run({ ended: 'stuck', state: 'evaluate', seconds: 12, stuck: why }), 20)!
      expect([text, bad]).toEqual(['but gets stuck in evaluate', true])
      return tip
    }
    expect(stuck({ why: 'frozen' }))
      .toBe('After 12 s nothing leads on from evaluate: the animal is frozen there, and no timer runs that could end it.')
    expect(stuck({ why: 'no way', zones: ['goalLeft', 'goalRight'] })).toContain('no way leads to goalLeft or goalRight.')
    expect(stuck({ why: 'nothing' })).toContain('it waits for no zone and for no timer that runs.')
    expect(stuck({ why: 'undecided' })).toContain('none of its conditions holds, and it waits for no zone and for no timer that runs.')
    expect(stuck({ why: 'circle' })).toContain('the animal goes from zone to zone, and nothing ever comes of it.')
    expect(expectedLength(task!, run({ ended: 'too long' }), 20)).toMatchObject({ text: 'but not within a day', bad: true })
    // Nobody wonders that a session goes on which only a person ends
    expect(expectedLength({ ...task!, end: { whenBlocksDone: false } }, run({ ended: 'too long' }), 20)).toBe(null)
  })
})

describe('switches between worlds', () => {
  it('are drawn in their state and said in words, once for each world the task can be in', () => {
    const file = alternation()
    duplicateWorld(file, 'maze')
    writeRule(
      draftOf(file),
      { kind: 'rule', from: 'maze', to: 'maze2', when: { kind: 'trials', count: 12 }, spawn: null, transition: null }, 1
    )
    const { store } = desk(file)
    store.attach()
    expect(store.rules.value.map(({ rule }) => rule && [rule.kind, 'from' in rule && rule.from])).toEqual([['rule', 'maze']])
    expect(store.worldsOf('choose')).toEqual(['maze', 'maze2'])
    const rows = store.drawing.value!.states.flatMap(state => state.rows).filter(row => row.kind === 'switch')
    expect(rows.map(row => [row.from, row.to, row.lines.map(line => line.words.map(word => word.text).join(' '))]))
      .toEqual([['maze', 'maze2', ['after 12 trials']]])
  })
})

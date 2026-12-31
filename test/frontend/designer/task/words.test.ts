import { describe, expect, it } from 'vitest'
import { flowsOf, valuesHeld } from '../../../../src/designer/task/parts.ts'
import type { Tasked } from '../../../../src/designer/task/parts.ts'
import {
  actionPhrase, actionWords, amountsText, amountWords, conditionWords, countPhrase, eventWords, flowSentence, flowTitle, flowWords, textOf,
  transitionWords, typedValue, whereText, zoneWords,
} from '../../../../src/designer/task/words.ts'
import type { Action, Operand, Task, TrialCount } from '../../../../src/experiment/types.ts'
import { timed } from './tasks.ts'

const file = timed() as Tasked
const { task } = file
const said = (action: Action) => textOf(actionPhrase(file, action))

describe('a task in words', () => {
  it('says what an event is', () => {
    expect(['enter:goalLeft', 'exit:door', 'timer:iti', 'world:switched', 'always'].map(event => textOf(eventWords(event))))
      .toEqual(['enters goalLeft', 'leaves door', 'iti runs out', 'the world has changed', 'at once'])
  })
  it('says what an action does', () => {
    expect(said({ reward: { durationMs: 70 } })).toBe('reward 70 ms')
    expect(said({ reward: { volumeUl: { param: 'amount' } } })).toBe('reward amount (\u00b5L)')
    expect(said({ timer: { start: 'iti', duration: { factor: 'delay' } } })).toBe('timer iti 2\u20134 s')
    expect(said({ timer: { cancel: 'iti' } })).toBe('stop timer iti')
    expect(said({ set: { lastChoice: { var: 'choice' }, laps: { add: 1 } } })).toBe('lastChoice = choice, laps + 1')
    expect(said({ set: { laps: { add: -2 } } })).toBe('laps \u2212 2')
    expect(said({ trial: { end: 'correct' } })).toBe('end the trial correct')
    expect(actionWords(file, { reward: { durationMs: 70 } }).good).toBe(true)
  })
  it('says what a variable counts over the last trials, and that it begins anew', () => {
    const says = (count: TrialCount) => textOf(countPhrase(count))
    expect(says({ countOf: 'correct', inLast: 10 })).toBe('How many of the last 10 trials ended with correct')
    expect(says({ countOf: ['correct', 'late'], inLast: 1000, among: ['correct', 'late', 'error'] }))
      .toBe('How many of the last 1000 trials ended with correct or late, among those that ended with correct or late or error')
    expect(says({ countOf: 'correct', inLast: 1 })).toBe('1 if the last trial ended with correct, else 0')
    const counting = structuredClone(file) as Tasked
    counting.task.variables!.right = { countOf: 'correct', inLast: 10 }
    expect(textOf(actionPhrase(counting, { set: { right: 0, lastChoice: 'none' } }))).toBe('right begins anew, lastChoice = none')
    expect(said({ set: { laps: 0 } })).toBe('laps = 0')
  })
  it('says where a switch of worlds leads, where the animal appears there and what is seen of it', () => {
    expect(said({ switchWorld: 'B' })).toBe('go to world B')
    // A name of something that holds a world is not taken for the world itself
    expect(said({ switchWorld: { world: { factor: 'context' } } })).toBe('go to the world in context')
    expect(said({ switchWorld: { world: 'B', spawn: 'start', transition: { type: 'cut' } } })).toBe('go to world B')
    expect(said({ switchWorld: { world: 'B', spawn: 'door', transition: { type: 'fade', duration: 1 } } }))
      .toBe('go to world B at door with a fade of 1 s')
    expect(textOf(actionWords(file, { switchWorld: { world: 'B', transition: { type: 'blank', duration: 2 } } }).more!))
      .toBe('after 2 s of black')
    // It can stay where it is; a spawn point of its own for when it has no room there is said, too
    expect(said({ switchWorld: { world: 'B', keep: 'pose' } })).toBe('go to world B in the same place')
    expect(said({ switchWorld: { world: 'B', keep: 'pose', spawn: 'door', transition: { type: 'fade', duration: 6, motion: 'continue' } } }))
      .toBe('go to world B in the same place or, without room there, at door with a fade of 6 s while the animal runs on')
  })
  it('takes a number that is typed for a number', () => {
    expect(['0.125', ' 4', '2,5', '\u22123', 'left', '1.2.3', 'day2', '-', ''].map(typedValue))
      .toEqual([0.125, 4, 2.5, -3, 'left', '1.2.3', 'day2', '-', ''])
  })
  it('gives an amount by all the values that it can have', () => {
    const held = structuredClone(file) as Tasked
    const { variables, stateMachine: { states } } = held.task
    variables!.pause = { initial: 3 }
    states.evaluate!.always![0]!.do!.push({ set: { pause: 3 } })
    states.evaluate!.always![1]!.do!.push({ set: { pause: 12 } })
    const said = (duration: Operand) => textOf(amountWords(held, duration, 's'))
    expect(said({ var: 'pause' })).toBe('3, 12 s')
    expect(amountsText(held, [{ var: 'pause' }, { factor: 'delay' }, 60])).toBe('2\u201360')
    expect(amountsText(held, [8, 3])).toBe('3, 8')
    // Counted up it can be anything, and then its name says where it comes from, not a unit of its own
    states.evaluate!.always![1]!.do!.push({ set: { pause: { add: 1 } } })
    expect([valuesHeld(held, 'pause'), said({ var: 'pause' })]).toEqual([null, 'pause (s)'])
    expect(amountsText(held, [{ var: 'pause' }, 3])).toBeNull()
  })
  it('says of a state in which worlds it can be, as far as there is room', () => {
    expect(whereText(['day', 'dusk', 'night'], 3)).toBe('in day, dusk and night')
    expect(whereText(['corridor60', 'corridor120', 'corridor240'], 3)).toBe('in all 3 worlds')
    expect(whereText(['corridor120', 'corridor240'], 3)).toBe('in corridor120 and 1 more')
    expect(whereText(['aCorridorWithAVeryLongName', 'corridor240'], 3)).toBe('in 2 of 3 worlds')
    expect(whereText(['aCorridorWithAVeryLongName', 'corridor240'], 2)).toBe('in both worlds')
    expect(whereText([], 2)).toBe('never reached')
  })
  it('says how a transition stands among the others', () => {
    const [first, second] = flowsOf(task, 'evaluate').map(flow => flowWords(file, flow))
    expect([textOf(first!.when), textOf(second!.when)]).toEqual(['if isCorrect', 'otherwise'])
    expect(flowsOf(task, 'run').map(flow => textOf(flowSentence(file, flow)))).toEqual([
      'when the animal enters goalLeft, choice = left, go to evaluate',
      'when the animal enters goalRight, choice = right, go to evaluate',
      'when the timer timeout runs out, end the trial timeout, go to iti',
    ])
    expect(flowTitle(flowsOf(task, 'iti')[0]!)).toBe('iti to run')
  })
  it('says of a transition behind one without a condition that it never comes to it', () => {
    const door = (...ifs: Array<string | undefined>): Task => ({
      stateMachine: { initial: 'run', states: { run: { on: { 'enter:door': ifs.map(name => name ? { if: name } : {}) } } } },
    })
    const said = (of: Task) => flowsOf(of, 'run').map(flow => [flow.rank, textOf(conditionWords(flow) ?? [])])
    expect(said(door('a', undefined))).toEqual([['first', 'if a'], ['otherwise', 'otherwise']])
    expect(said(door('a', undefined, 'b', undefined)).slice(2)).toEqual([
      ['never', 'never, the one before is always taken'], ['never', 'never, the one before is always taken'],
    ])
    const late = door('a', undefined, 'b')
    expect(textOf(flowSentence({ task: late, worlds: {} }, flowsOf(late, 'run')[2]!)))
      .toBe('when the animal enters door (never taken: one before it has no condition)')
  })
  it('says in which worlds something can happen, if not in all that a state can be in', () => {
    const goal = { position: [0, 5, 0], size: [10, 10, 10] } as const
    const zones = (...ids: string[]) => ({ zones: Object.fromEntries(ids.map(id => [id, structuredClone(goal) as never])) })
    const several: Tasked = { task, worlds: { maze: zones('goalRight'), cellar: zones('goalLeft', 'goalRight'), attic: {} } }
    const [left, right, late] = flowsOf(task, 'run')
    const where = (flow: typeof left, worlds: string[] | null) => textOf(flowWords(several, flow!, worlds).where)
    expect([where(left, ['maze', 'cellar']), where(right, ['maze', 'cellar']), where(late, ['maze', 'cellar'])]).toEqual(['in cellar', '', ''])
    const many: Tasked = { task, worlds: { greyRoom: zones('goalLeft'), blueRoom: zones('goalLeft'), redRoom: {} } }
    const short = (most?: number) => textOf(zoneWords(many, 'enter:goalLeft', ['greyRoom', 'blueRoom', 'redRoom'], most))
    expect([short(), short(16)]).toEqual(['in greyRoom and blueRoom', 'in 2 of 3 worlds'])
    // Alone in a world that has it, or in none that has (a mistake of its own), there is nothing to add
    expect([where(left, ['cellar']), where(left, ['maze']), where(left, null)]).toEqual(['', '', ''])
    expect(textOf(flowSentence(several, left!, { worlds: ['maze', 'cellar', 'attic'] })))
      .toBe('when the animal enters goalLeft in cellar, choice = left, go to evaluate')
  })
  it('says in a sentence that is read alone what comes before', () => {
    const [first, second] = flowsOf(task, 'evaluate')
    const said = (flow: typeof first) => textOf(flowSentence(file, flow!, { alone: true }))
    expect(said(first)).toMatch(/^at once if isCorrect, /)
    expect(said(second)).toBe('at once if no condition before it holds, end the trial error, go to consume')
    const next = structuredClone(task)
    next.stateMachine.states.evaluate!.always![1]!.if = { any: [{ var: 'choice', eq: 'none' }, { var: 'choice', eq: 'left' }] }
    expect(textOf(flowSentence({ ...file, task: next }, flowsOf(next, 'evaluate')[1]!, { alone: true })))
      .toBe('at once if no condition before it holds and (choice is none or choice is left), end the trial error, go to consume')
  })
  it('says that a state begins again, which is not the same as staying in it', () => {
    const again: Task = {
      stateMachine: { initial: 'forage', states: { forage: { on: { 'enter:goal': [{ do: [{ freeze: true }], goto: 'forage' }] } } } },
    }
    const [flow] = flowsOf(again, 'forage')
    expect(textOf(flowWords({ task: again, worlds: {} }, flow!).does)).toBe('freeze, begin again')
    expect(textOf(flowSentence({ task: again, worlds: {} }, flow!)))
      .toBe('when the animal enters goal, freeze, go to forage again')
    expect(flowTitle(flow!)).toBe('forage again')
  })
  it('says how a world is changed', () => {
    expect(textOf(transitionWords({ type: 'fade', duration: 1.5 }))).toBe('with a fade of 1.5 s')
    expect(textOf(transitionWords({ type: 'blank', duration: 2 }))).toBe('after 2 s of black')
    expect(textOf(transitionWords({ type: 'blank', duration: 2, color: '#808080', motion: 'continue' })))
      .toBe('after 2 s of #808080 while the animal runs on')
    expect(textOf(transitionWords({ type: 'fade', duration: 1, color: '#ffffff' }))).toBe('with a fade of 1 s through #ffffff')
    expect(transitionWords({ type: 'cut' })).toEqual([])
  })
})

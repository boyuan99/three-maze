import { describe, expect, it } from 'vitest'
import {
  allFlows, blockParametersOf, eventTable, flowAt, flowsOf, outcomesOf, parametersOf, parseEvent, placeKey, placeOfKey,
  pointerOfActions, rangeOf, switchAction, switchOf, timersOf, trialCount, usesOf, wordsOf, writtenOut,
} from '../../../../src/designer/task/parts.ts'
import type { Tasked } from '../../../../src/designer/task/parts.ts'
import { valueAt } from '../../../../src/experiment/diagnostics.ts'
import type { Action } from '../../../../src/experiment/types.ts'
import { alternation, timed } from './tasks.ts'

const task = () => timed().task!
const file = () => timed() as Tasked

describe('the parts of a task', () => {
  it('lists the transitions of a state in the order of the file, those tried at once last', () => {
    expect(flowsOf(task(), 'run').map(flow => placeKey(flow.at)))
      .toEqual(['run/enter:goalLeft/0', 'run/enter:goalRight/0', 'run/timer:timeout/0'])
    expect(flowsOf(task(), 'evaluate').map(flow => flow.rank)).toEqual(['first', 'otherwise'])
    expect(allFlows(task())).toHaveLength(7)
    expect(flowsOf(task(), 'nowhere')).toEqual([])
  })
  it('finds a transition by its place and a place by its key', () => {
    const at = { state: 'evaluate', event: 'always', index: 1 }
    expect(flowAt(task(), at)?.transition.do).toEqual([{ trial: { end: 'error' } }])
    expect(flowAt(task(), { ...at, index: 2 })).toBeNull()
    expect(placeOfKey(placeKey(at))).toEqual(at)
    expect(placeOfKey(placeKey({ state: 'iti', list: 'entry' }))).toEqual({ state: 'iti', list: 'entry' })
  })
  it('finds the actions of a place in the file', () => {
    const { iti, run, evaluate } = task().stateMachine.states
    const at = [{ state: 'iti', list: 'entry' }, { state: 'run', list: 'exit' }, { state: 'run', event: 'enter:goalLeft', index: 0 },
      { state: 'evaluate', event: 'always', index: 1 }] as const
    expect(at.map(one => valueAt(file(), pointerOfActions(one))))
      .toEqual([iti!.entry, run!.exit, run!.on!['enter:goalLeft']![0]!.do, evaluate!.always![1]!.do])
  })
  it('reads a switch of worlds and writes it as short as it can be', () => {
    const fade = { type: 'fade', duration: 2 } as const
    const written: Action[] = [
      { switchWorld: 'B' }, { switchWorld: { world: { factor: 'context' } } }, { switchWorld: { world: 'B', spawn: 'door', transition: fade } },
      { switchWorld: { world: 'B', keep: 'pose' } }, { switchWorld: { world: 'B', keep: 'pose', spawn: 'door', transition: fade } },
    ]
    expect(written.map(action => switchAction(switchOf(action)!))).toEqual(written)
    expect(switchOf(written[3]!)).toEqual({ world: 'B', spawn: null, keeps: true, transition: null })
    // What says only the usual is left out
    const usual = { world: 'B', keep: 'none', spawn: 'start', transition: { type: 'cut' } } as const
    expect(switchAction(switchOf({ switchWorld: usual })!)).toEqual({ switchWorld: 'B' })
    expect(switchAction(switchOf({ switchWorld: { ...usual, keep: 'pose' } })!)).toEqual({ switchWorld: { world: 'B', keep: 'pose' } })
  })
  it('collects events, timers, outcomes and parameters, which the file has no list of', () => {
    expect([...eventTable(task()).keys()])
      .toEqual(['timer:iti', 'enter:goalLeft', 'enter:goalRight', 'timer:timeout', 'timer:consume'])
    expect(timersOf(task())).toEqual([
      { id: 'iti', lengths: [{ key: 'duration', value: { factor: 'delay' } }], waits: 1 },
      { id: 'timeout', lengths: [{ key: 'duration', value: 60 }], waits: 1 },
      { id: 'consume', lengths: [{ key: 'duration', value: 2 }], waits: 1 },
    ])
    expect(outcomesOf(task())).toEqual(['timeout', 'correct', 'error'])
    expect(parametersOf(file())).toEqual(['rule'])
    expect(parseEvent('timer:iti')).toEqual({ kind: 'timer', name: 'iti' })
  })
  it('knows what a source can be', () => {
    expect(rangeOf(file(), { kind: 'var', id: 'choice' })).toEqual({ type: 'text', values: ['none', 'left', 'right'] })
    expect(rangeOf(file(), { kind: 'factor', id: 'delay' })).toEqual({ type: 'number', values: null })
    expect(rangeOf(file(), { kind: 'param', id: 'rule' })).toEqual({ type: 'text', values: ['any', 'alternate'] })
    expect(rangeOf(file(), { kind: 'var', id: 'nothing' })).toEqual({ type: null, values: null })
    // One that counts over the last trials is a number like any other
    const counting = file()
    counting.task.variables!.right = { countOf: 'correct', inLast: 10 }
    expect(rangeOf(counting, { kind: 'var', id: 'right' })).toEqual({ type: 'number', values: null })
    expect([trialCount(counting.task, 'right'), trialCount(counting.task, 'choice'), trialCount(counting.task, 'constructor')])
      .toEqual([{ countOf: 'correct', inLast: 10 }, null, null])
  })
  it('offers the words that a parameter is somewhere or is compared with', () => {
    expect(wordsOf(file(), 'rule')).toEqual(['any', 'alternate'])
    const other = timed()
    other.task!.trials!.blocks = [{ id: 'one', trials: 5, params: { rule: 'any', side: 'left', reward: 70 } }]
    other.task!.guards!.isRewarded = { all: [{ var: 'choice', eq: { param: 'side' } }, { param: 'rule', eq: 'strict' }] }
    expect(wordsOf(other as Tasked, 'rule')).toEqual(['any', 'strict'])
    expect(wordsOf(other as Tasked, 'side')).toEqual(['left', 'none', 'right'])
    expect(wordsOf(other as Tasked, 'reward')).toEqual([])
  })
  it('takes the values that worlds give for those of a parameter', () => {
    const two = timed()
    two.worlds.maze!.taskParams = { rule: 'any', reward: 90 }
    expect(parametersOf(two as Tasked)).toEqual(['rule', 'reward'])
    // A value in a block would go before those of the worlds, so only what the blocks give is theirs
    expect(blockParametersOf(two as Tasked)).toEqual(['rule'])
    expect(rangeOf(two as Tasked, { kind: 'param', id: 'reward' })).toEqual({ type: 'number', values: [90] })
    expect(rangeOf(two as Tasked, { kind: 'param', id: 'rule' })).toEqual({ type: 'text', values: ['any', 'alternate'] })
  })
  it('finds every use of a thing', () => {
    const uses = (...what: Parameters<typeof usesOf> extends [unknown, ...infer Rest] ? Rest : never) =>
      usesOf(task(), ...what).map(use => `${use.how} ${use.where.in}`)
    expect(uses('variable', 'lastChoice')).toEqual(['sets action', 'compares guard', 'compares guard'])
    expect(uses('variable', 'choice')).toEqual(['sets action', 'sets action', 'reads action', 'reads guard'])
    expect(uses('timer', 'timeout')).toEqual(['starts action', 'cancels action', 'waits event'])
    expect(uses('state', 'consume')).toEqual(['goes goto', 'goes goto'])
    expect(uses('zone', 'goalLeft')).toEqual(['waits event'])
    expect(uses('spawn', 'start')).toEqual(['goes action'])
    expect(uses('factor', 'delay')).toEqual(['reads action'])
    expect(uses('guard', 'isCorrect')).toEqual(['names condition'])
    expect(uses('outcome', 'error')).toEqual(['names action'])
  })
  it('writes out the guards a guard names, and stops where they go round', () => {
    const { task: t } = alternation()
    expect(writtenOut(t!, { all: ['correct'] })).toEqual({ all: [t!.guards!.correct] })
    t!.guards = { a: { all: ['b'] }, b: { any: ['a'] } }
    expect(writtenOut(t!, 'a')).toEqual({ all: [{ any: ['a'] }] })
  })
})

// The menu of actions: each of them can be added to any task as it is, and makes what it needs for that.
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { ACTION_KINDS, addActionOf, likelyKind } from '../../../../src/designer/task/catalogue.ts'
import { timersOf } from '../../../../src/designer/task/parts.ts'
import type { Action, ExperimentFile } from '../../../../src/experiment/types.ts'
import { draftOf, radial, timed } from './tasks.ts'

const at = { state: 'run', list: 'exit' } as const
function added(file: ExperimentFile, id: string): Action {
  const kind = ACTION_KINDS.find(one => one.id === id)!, index = addActionOf(draftOf(file), at, kind, ['start'])
  return file.task!.stateMachine.states.run!.exit![index]!
}

describe('the menu of actions', () => {
  it('has only what a task can do', () => {
    for (const { id } of ACTION_KINDS) {
      const file: ExperimentFile = { ...timed(), version: '1.1' }
      added(file, id)
      const { diagnostics } = compileExperiment(file, { rapierVersion: '0.14.0' })
      expect([id, diagnostics.filter(d => d.severity === 'error').map(d => d.message)]).toEqual([id, []])
    }
  })
  it('takes what the task has, and makes what it lacks', () => {
    const file = timed()
    expect(['trialEnd', 'timerCancel', 'set'].map(id => added(file, id)))
      .toEqual([{ trial: { end: 'timeout' } }, { timer: { cancel: 'iti' } }, { set: { choice: 'none' } }])
    // There is no number to count with yet
    expect([added(file, 'count'), file.task!.variables!.count]).toEqual([{ set: { count: { add: 1 } } }, { initial: 0 }])
    const { task: _none, ...bare } = radial()
    expect([added(bare as ExperimentFile, 'set'), (bare as ExperimentFile).task!.variables]).toEqual([{ set: { count: 0 } }, { count: { initial: 0 } }])
  })
  it('adds nothing to a variable that counts over the last trials, and can only begin it anew', () => {
    const file = timed()
    file.task!.variables = { right: { countOf: 'correct', inLast: 10 }, ...file.task!.variables }
    expect([added(file, 'count'), added(file, 'set')]).toEqual([{ set: { count: { add: 1 } } }, { set: { right: 0 } }])
  })
  it('means the one that is called so, before those that only speak of it', () => {
    const meant = (words: string) => ACTION_KINDS[likelyKind(ACTION_KINDS, words)]!.id
    expect(['Count', 'end', 'timer ', 'freeze', 'valve'].map(meant)).toEqual(['count', 'trialEnd', 'timerStart', 'freeze', 'reward'])
  })
  it('gives a new timer a name that differs from the others in more than letter case', () => {
    const file = timed()
    file.task!.stateMachine.states.run!.entry!.push({ timer: { start: 'Wait', duration: 1 } })
    for (let i = 0; i < 2; i++) added(file, 'timerStart')
    expect(timersOf(file.task!).map(timer => timer.id)).toEqual(['iti', 'timeout', 'Wait', 'wait2', 'wait3', 'consume'])
  })
})

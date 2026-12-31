import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import * as edit from '../../../../src/designer/task/edit.ts'
import { goneText } from '../../../../src/designer/task/gone.ts'
import type { ExperimentFile, TrialCount } from '../../../../src/experiment/types.ts'
import { alternation, draftOf, radial, timed } from './tasks.ts'

const errors = (file: ExperimentFile) => compileExperiment(file, {
  rapierVersion: '0.14.0'
}).diagnostics.filter(d => d.severity === 'error').map(d => `${d.code} ${d.pointer}`)
/** Applies a change to a copy and gives the file back. */
function changed(file: ExperimentFile, change: (draft: ReturnType<typeof draftOf>) => void): ExperimentFile {
  const copy = structuredClone(file)
  change(draftOf(copy))
  return copy
}
const states = (file: ExperimentFile) => file.task!.stateMachine.states

describe('names', () => {
  it('follow a thing to every place that speaks of it', () => {
    const file = changed(timed(), (draft) => {
      edit.rename(draft, 'state', 'iti', 'between')
      edit.rename(draft, 'timer', 'iti', 'pause')
      edit.rename(draft, 'variable', 'choice', 'side')
      edit.rename(draft, 'guard', 'isCorrect', 'correct')
      edit.rename(draft, 'parameter', 'rule', 'rewarded')
      edit.rename(draft, 'factor', 'delay', 'wait')
      edit.rename(draft, 'block', 'shaping', 'easy')
      edit.rename(draft, 'outcome', 'timeout', 'missed')
    })
    expect(errors(file)).toEqual([])
    const text = JSON.stringify(file.task)
    for (const old of ['"iti"', ':iti', '"choice"', 'isCorrect', '"rule"', '"delay"', 'shaping']) expect(text).not.toContain(old)
    expect(Object.keys(states(file))).toEqual(['between', 'run', 'evaluate', 'consume'])
    expect(file.task!.record).toEqual({ perTrial: ['side', 'wait'] })
    expect(states(file).run!.on!['timer:timeout']![0]!.do).toEqual([{ trial: { end: 'missed' } }])
  })
  it('are checked before they are given', () => {
    const file = timed()
    expect(edit.nameProblem(file, 'state', 'run', 'iti')).toBe('There is a state iti already')
    expect(edit.nameProblem(file, 'state', 'run', 'ITI')).toBe('Too much like the state iti')
    expect(edit.nameProblem(file, 'state', 'run', '2nd')).toBe('A name starts with a letter')
    expect(edit.nameProblem(file, 'state', 'run', 'my state')).toBe('Use only the letters a to z, digits and _')
    expect(edit.nameProblem(file, 'state', 'run', 'run')).toBeNull()
    // The file says guard, people say condition
    const more = changed(file, (draft) => { edit.addGuard(draft, { var: 'choice', eq: 'left' }, 'isLeft') })
    expect(edit.nameProblem(more, 'guard', 'isLeft', 'isCorrect')).toBe('There is a condition isCorrect already')
    expect(edit.nameProblem(more, 'guard', 'isLeft', 'iscorrect')).toBe('Too much like the condition isCorrect')
    // Two outcomes with one name become one
    expect(edit.nameProblem(file, 'outcome', 'error', 'timeout')).toBeNull()
    expect(() => edit.rename(draftOf(file), 'timer', 'iti', 'timeout')).toThrow(/There is a timer timeout already/)
  })
})

describe('values with one name', () => {
  it('are not made: the table of trials could not tell them apart', () => {
    const file = changed(timed(), (draft) => {
      expect(edit.addVariable(draft, { initial: 0 }, 'delay')).toBe('delay2')
      expect(edit.addParameter(draft, 'either', 'choice')).toBe('choice2')
      expect(edit.addFactor(draft, { uniform: [2, 4] }, 1, 'rule')).toBe('rule2')
    })
    expect(errors(file)).toEqual([])
  })
  it('do not take each other out of the table of trials', () => {
    // Somebody has called a parameter as a variable is called that is recorded
    const twice = changed(timed(), (draft) => { edit.setParameter(draft, 'shaping', 'choice', 'either') })
    for (const file of [
      changed(twice, draft => edit.rename(draft, 'parameter', 'choice', 'wanted')),
      changed(twice, (draft) => { edit.removeParameter(draft, 'choice') }),
    ]) expect(file.task!.record).toEqual({ perTrial: ['choice', 'delay'] })
    expect(changed(twice, draft => edit.rename(draft, 'variable', 'choice', 'side')).task!.record).toEqual({ perTrial: ['side', 'delay'] })
  })
})

describe('states', () => {
  it('are added behind another one and copied with what they do', () => {
    const file = changed(timed(), (draft) => {
      expect(edit.addState(draft, {}, 'state', 'run')).toBe('state')
      expect(edit.duplicateState(draft, 'run')).toBe('run2')
    })
    expect(Object.keys(states(file))).toEqual(['iti', 'run', 'run2', 'state', 'evaluate', 'consume'])
    expect(states(file).run2).toEqual(states(file).run)
  })
  it('go with the transitions that led to them', () => {
    let gone: edit.Gone | null = null
    const file = changed(timed(), (draft) => { gone = edit.removeStates(draft, ['evaluate']) })
    expect(gone).toMatchObject({ transitions: 2 })
    expect(states(file).run!.on).toEqual({ 'timer:timeout': [expect.objectContaining({ goto: 'iti' })] })
    expect(goneText('state', ['evaluate'], gone!)).toBe('State evaluate removed, with 2 transitions that led to it')
  })
  it('leave the beginning of a session to the state they led to', () => {
    let gone: edit.Gone | null = null
    const file = changed(timed(), (draft) => { gone = edit.removeStates(draft, ['iti']) })
    expect(file.task!.stateMachine.initial).toBe('run')
    expect(goneText('state', ['iti'], gone!))
      .toBe('State iti removed, with 2 transitions that led to it. Sessions start in run now')
  })
  it('never all go', () => {
    const file = changed(timed(), (draft) => { edit.removeStates(draft, Object.keys(draft.file.task!.stateMachine.states)) })
    expect(file).toEqual(timed())
  })
})

describe('transitions', () => {
  it('are put before one that would always win', () => {
    const file = changed(timed(), (draft) => {
      expect(edit.addTransition(draft, 'evaluate', 'always', { if: { var: 'choice', eq: 'none' }, goto: 'iti' }))
        .toEqual({ state: 'evaluate', event: 'always', index: 1 })
      expect(edit.addTransition(draft, 'evaluate', 'enter:goalLeft', { goto: 'iti' }))
        .toEqual({ state: 'evaluate', event: 'enter:goalLeft', index: 0 })
    })
    expect(states(file).evaluate!.always!.map(t => t.if)).toEqual(['isCorrect', { var: 'choice', eq: 'none' }, undefined])
  })
  it('wait for another event in the same place of the file', () => {
    const file = changed(timed(), (draft) => {
      expect(edit.changeEvent(draft, { state: 'run', event: 'enter:goalLeft', index: 0 }, 'exit:goalLeft'))
        .toEqual({ state: 'run', event: 'exit:goalLeft', index: 0 })
    })
    expect(Object.keys(states(file).run!.on!)).toEqual(['exit:goalLeft', 'enter:goalRight', 'timer:timeout'])
  })
  it('join those that already wait for an event', () => {
    const file = changed(timed(), (draft) => {
      expect(edit.changeEvent(draft, { state: 'run', event: 'enter:goalLeft', index: 0 }, 'enter:goalRight'))
        .toEqual({ state: 'run', event: 'enter:goalRight', index: 1 })
    })
    expect(Object.keys(states(file).run!.on!)).toEqual(['enter:goalRight', 'timer:timeout'])
  })
  it('leave no empty lists behind', () => {
    const file = changed(timed(), (draft) => {
      edit.removeTransition(draft, { state: 'consume', event: 'timer:consume', index: 0 })
      edit.removeTransition(draft, { state: 'evaluate', event: 'always', index: 1 })
      edit.removeTransition(draft, { state: 'evaluate', event: 'always', index: 0 })
    })
    expect(states(file).consume).toEqual({ entry: expect.any(Array) })
    expect(states(file).evaluate).toEqual({})
  })
  it('are reordered, moved to another state and sent elsewhere', () => {
    const file = changed(timed(), (draft) => {
      edit.moveTransition(draft, { state: 'evaluate', event: 'always', index: 1 }, 0)
      const at = edit.changeFrom(draft, { state: 'run', event: 'timer:timeout', index: 0 }, 'consume')
      edit.setTarget(draft, at, 'run')
      edit.setTarget(draft, { state: 'run', event: 'enter:goalLeft', index: 0 }, undefined)
    })
    expect(states(file).evaluate!.always![1]!.if).toBe('isCorrect')
    expect(states(file).consume!.on!['timer:timeout']).toEqual([{ do: [{ trial: { end: 'timeout' } }], goto: 'run' }])
    expect(states(file).run!.on!['enter:goalLeft']).toEqual([{ do: [{ set: { choice: 'left' } }] }])
  })
})

describe('actions', () => {
  it('are added, changed, moved between lists and removed', () => {
    const file = changed(timed(), (draft) => {
      const exit = { state: 'run', list: 'exit' } as const, entry = { state: 'run', list: 'entry' } as const
      edit.moveAction(draft, exit, 0, entry, 0)
      edit.setAction(draft, entry, 1, { freeze: false })
      expect(edit.addAction(draft, { state: 'evaluate', list: 'entry' }, { endSession: {} })).toBe(0)
      edit.removeAction(draft, { state: 'run', event: 'enter:goalLeft', index: 0 }, 0)
    })
    expect(states(file).run).toMatchObject({ entry: [{ timer: { cancel: 'timeout' } }, { freeze: false }] })
    expect(states(file).run).not.toHaveProperty('exit')
    expect(states(file).run!.on!['enter:goalLeft']).toEqual([{ goto: 'evaluate' }])
    expect(states(file).evaluate!.entry).toEqual([{ endSession: {} }])
  })
})

describe('what is removed', () => {
  it('takes a variable out of assignments and conditions', () => {
    let gone: edit.Gone | null = null
    const file = changed(alternation(), (draft) => { gone = edit.removeVariable(draft, 'lastChoice') })
    expect(errors(file)).toEqual([])
    expect(gone).toMatchObject({ actions: 1, conditions: 2 })
    // One part of the condition is left, and stands for the whole of it
    expect(file.task!.guards).toEqual({ correct: { param: 'rule', eq: 'either' } })
    expect(file.task!.record).toEqual({ perTrial: ['choice'] })
    expect(states(file).betweenTrials!.entry![0]).toEqual({ display: 'blank' })
  })
  it('takes a condition along when it loses its last part', () => {
    let gone: edit.Gone | null = null
    const file = changed(radial(), (draft) => { for (let i = 1; i <= 8; i++) gone = edit.removeVariable(draft, `visited${i}`) })
    expect(file.task).not.toHaveProperty('guards')
    expect(file.task).not.toHaveProperty('variables')
    expect(states(file).forage!.always).toEqual([{ do: [{ trial: { end: 'allArms' } }], goto: 'betweenTrials' }])
    expect(states(file).forage!.on!['enter:arm1End']).toEqual([{ do: [{ reward: { durationMs: 70 } }] }])
    // What was waited for is not waited for any more, and that is said
    expect(goneText('variable', ['visited8'], gone!)).toBe('Variable visited8 removed, with 1 assignment and 2 comparisons. '
      + '2 transitions have no condition any more')
  })
  it('writes a guard out where its name stood, and says so', () => {
    let gone: edit.Gone | null = null
    const file = changed(alternation(), (draft) => { gone = edit.removeGuard(draft, 'correct') })
    expect(goneText('guard', ['correct'], gone!)).toBe('Condition correct removed. The place that used it says it in full now')
    expect(file.task).not.toHaveProperty('guards')
    expect(states(file).judge!.always![0]!.if).toEqual(alternation().task!.guards!.correct)
    expect(errors(file)).toEqual([])
  })
  it('puts a value where a factor or a parameter was read', () => {
    const file = changed(timed(), (draft) => {
      const gone = edit.removeFactor(draft, 'delay')
      expect(gone).toMatchObject({ replaced: 1, value: 3 })
      expect(goneText('factor', ['delay'], gone)).toBe('Factor delay removed. One place that read it has the value 3 now')
      expect(edit.removeParameter(draft, 'rule')).toMatchObject({ conditions: 1 })
    })
    expect(states(file).iti!.entry!.at(-1)).toEqual({ timer: { start: 'iti', duration: 3 } })
    expect(file.task!.trials!.blocks!.every(block => !('params' in block))).toBe(true)
    expect(errors(file)).toEqual([])
  })
  it('takes a timer out of the actions and the events', () => {
    let gone: edit.Gone | null = null
    const file = changed(timed(), (draft) => { gone = edit.removeTimer(draft, 'timeout') })
    expect(gone).toMatchObject({ actions: 2, transitions: 1 })
    expect(states(file).run).not.toHaveProperty('exit')
    expect(goneText('timer', ['timeout'], gone!)).toBe('Timer timeout removed, with 1 transition that waited for it and 2 actions')
    expect(errors(file)).toEqual([])
  })
  it('says nothing if nothing else went', () => {
    expect(goneText('variable', ['x'], { transitions: 0, actions: 0, conditions: 0, replaced: 0 })).toBeNull()
  })
})

describe('variables', () => {
  it('keep a start value they can have', () => {
    const file = changed(timed(), (draft) => {
      edit.setVariable(draft, 'choice', { enum: ['left', 'right'] })
      edit.setVariable(draft, 'lastChoice', { resetEachTrial: true })
    })
    expect(file.task!.variables!.choice).toEqual({ enum: ['left', 'right'], initial: 'left', resetEachTrial: true })
    expect(file.task!.variables!.lastChoice).toEqual({ enum: ['none', 'left', 'right'], initial: 'none', resetEachTrial: true })
  })
  it('let a value be renamed wherever it stands', () => {
    const file = changed(timed(), (draft) => {
      edit.renameValue(draft, 'lastChoice', 'none', 'nothing')
      edit.renameValue(draft, 'choice', 'left', 'west')
    })
    expect(file.task!.variables!.lastChoice).toMatchObject({ enum: ['nothing', 'left', 'right'], initial: 'nothing' })
    expect(file.task!.guards!.isCorrect).toEqual({
      any: [{ param: 'rule', eq: 'any' }, { var: 'lastChoice', eq: 'nothing' }, { var: 'lastChoice', ne: { var: 'choice' } }]
    })
    expect(states(file).run!.on!['enter:goalLeft']![0]!.do).toEqual([{ set: { choice: 'west' } }])
  })
})

describe('a variable that counts over the last trials', () => {
  /** The task that has a waiting time, with a count of its trials. */
  const counting = (count: Partial<TrialCount> = {}) => changed(timed(), (draft) => {
    edit.addVariable(draft, { countOf: 'correct', inLast: 10, ...count }, 'right')
    draft.file.version = '1.1'
  })
  const right = (file: ExperimentFile) => file.task!.variables!.right
  const [correct, error] = [0, 1].map(index => ({ state: 'evaluate', event: 'always', index }))
  const late = { state: 'run', event: 'timer:timeout', index: 0 }

  it('is written as shortly as it can be, and has what it counts among the trials that count', () => {
    const write = (count: TrialCount) => right(changed(counting(), draft => edit.setCount(draft, 'right', count)))
    expect(write({ countOf: ['error'], inLast: 5 })).toEqual({ countOf: 'error', inLast: 5 })
    expect(write({ countOf: ['error', 'timeout'], inLast: 5, among: ['correct', 'error'] }))
      .toEqual({ countOf: ['error', 'timeout'], inLast: 5, among: ['correct', 'error', 'timeout'] })
  })
  it('can become one that keeps a value, and the other way round', () => {
    const kept = changed(counting(), draft => edit.setVariable(draft, 'right', { initial: 3, enum: undefined }))
    expect(right(kept)).toEqual({ initial: 3 })
    expect(right(changed(counting(), draft => edit.setVariable(draft, 'right', { resetEachTrial: true }))))
      .toEqual({ initial: 0, resetEachTrial: true })
    expect(right(changed(kept, draft => edit.setCount(draft, 'right', { countOf: 'correct', inLast: 4 }))))
      .toEqual({ countOf: 'correct', inLast: 4 })
  })
  it('follows an outcome to its new name', () => {
    const file = counting({ countOf: ['correct', 'timeout'], among: ['correct', 'timeout', 'error'] })
    expect(right(changed(file, draft => edit.rename(draft, 'outcome', 'timeout', 'missed'))))
      .toEqual({ countOf: ['correct', 'missed'], inLast: 10, among: ['correct', 'missed', 'error'] })
    // Two outcomes that are one from now on are named once
    expect(right(changed(file, draft => edit.rename(draft, 'outcome', 'timeout', 'error'))))
      .toEqual({ countOf: ['correct', 'error'], inLast: 10, among: ['correct', 'error'] })
    expect(right(changed(counting(), draft => edit.rename(draft, 'outcome', 'correct', 'hit')))).toMatchObject({ countOf: 'hit' })
  })
  it('follows it also where the one end of a trial that has it gets another', () => {
    const give = (file: ExperimentFile, end: string) =>
      changed(file, draft => edit.setAction(draft, correct!, 1, { trial: { end } }))
    const file = give(counting({ among: ['correct', 'error'] }), 'hit')
    expect([right(file), errors(file)]).toEqual([{ countOf: 'hit', inLast: 10, among: ['hit', 'error'] }, []])
    // As long as another trial ends so, the name goes on meaning that
    const two = changed(counting(), (draft) => { edit.setAction(draft, late, 0, { trial: { end: 'correct' } }) })
    expect(right(give(two, 'hit'))).toMatchObject({ countOf: 'correct' })
    // To put another action there takes the outcome away and gives it no name
    expect(right(changed(counting(), draft => edit.setAction(draft, correct!, 1, { freeze: true })))).toMatchObject({ countOf: 'correct' })
  })
  it('does not name an outcome any more that no trial has, unless it has no other', () => {
    const file = counting({ countOf: ['correct', 'timeout'], among: ['correct', 'timeout', 'error'] })
    const without = { countOf: ['correct'], inLast: 10, among: ['correct', 'error'] }
    for (const remove of [
      draft => edit.removeAction(draft, late, 0), draft => edit.removeTransition(draft, late),
      (draft) => { edit.removeTimer(draft, 'timeout') },
    ] as Array<Parameters<typeof changed>[1]>) {
      const left = changed(file, remove)
      expect([right(left), errors(left)]).toEqual([without, []])
    }
    const states = changed(file, (draft) => { edit.removeStates(draft, ['evaluate']) })
    expect(right(states)).toMatchObject({ countOf: ['timeout'] })
    // The checks say what is missing then
    const none = changed(counting(), draft => edit.removeAction(draft, correct!, 1))
    expect([right(none), errors(none)]).toEqual([{ countOf: 'correct', inLast: 10 }, ['TM201 /task/variables/right/countOf']])
  })
  it('goes on having trials that it does not count: an end that is taken away and put back is one of them again', () => {
    const file = counting({ among: ['correct', 'error'] })
    const bare = changed(file, draft => edit.removeAction(draft, error!, 0))
    expect([right(bare), errors(bare)]).toEqual([right(file), ['TM201 /task/variables/right/among/1']])
    expect(errors(changed(bare, draft => edit.addAction(draft, error!, { trial: { end: 'error' } }, 0)))).toEqual([])
  })
  it('keeps the outcome of an action that is moved to another place', () => {
    const file = changed(counting(), draft => edit.moveAction(draft, correct!, 1, error!, 0))
    expect(right(file)).toEqual({ countOf: 'correct', inLast: 10 })
  })
  it('goes with what asks for it and what begins it anew', () => {
    const file = changed(counting(), (draft) => {
      edit.setCondition(draft, correct!, { all: ['isCorrect', { var: 'right', ge: 8 }] })
      edit.addAction(draft, correct!, { set: { right: 0 } })
      edit.setRecorded(draft, 'right', true)
      edit.addAction(draft, error!, { timer: { start: 'iti', duration: { var: 'right' } } })
    })
    expect(errors(file)).toEqual([])
    let gone: edit.Gone | null = null
    const bare = changed(file, (draft) => { gone = edit.removeVariable(draft, 'right') })
    expect(goneText('variable', ['right'], gone!))
      .toBe('Variable right removed, with 1 assignment and 1 comparison. One place that read it has the value 0 now')
    expect(states(bare).evaluate!.always![0]).toEqual(states(timed()).evaluate!.always![0])
    expect(bare.task!.record).toEqual(timed().task!.record)
  })
})

describe('trials', () => {
  it('get a first block that takes over the number of trials', () => {
    const file = changed(radial(), (draft) => { expect(edit.addBlock(draft)).toBe('main') })
    expect(file.task!.trials).toEqual({ blocks: [{ id: 'main', trials: 20 }] })
    expect(file.task).not.toHaveProperty('end')
  })
  it('get blocks, parameters and factors, with the seed they need, and another one for every session', () => {
    const file = changed({ ...radial(), version: '1.1' }, (draft) => {
      edit.addParameter(draft, 70, 'reward')
      edit.addBlock(draft, {}, 'main')
      edit.setParameter(draft, 'block', 'reward', 100)
      edit.addFactor(draft, { balancedShuffle: ['left', 'right'] }, 7, 'side')
      edit.addFactor(draft, { choice: ['only'] }, 8, 'same')
    })
    expect(file.task!.trials).toEqual({
      seed: 7, seedPerSession: true,
      blocks: [{ id: 'main', trials: 20, params: { reward: 70 } }, { id: 'block', trials: 20, params: { reward: 100 } }],
      factors: { side: { balancedShuffle: ['left', 'right'] }, same: { choice: ['only'] } },
    })
    expect(errors(file)).toEqual([])
  })
  it('come in the same order in every session where the file says so, also with one more thing that is drawn', () => {
    const { seed } = timed().task!.trials!, side = { balancedShuffle: ['left', 'right'], maxRun: 3 }
    const more = changed(timed(), (draft) => { edit.addFactor(draft, side, 7, 'side') })
    expect(more.task!.trials).toMatchObject({ seed, factors: { side } })
    expect(more.task!.trials).not.toHaveProperty('seedPerSession')
    const said = changed(alternation(), (draft) => {
      edit.ensureTask(draft).trials!.seedPerSession = false
      edit.addFactor(draft, side, 7, 'side')
    })
    expect(said.task!.trials).toMatchObject({ seed: 7, seedPerSession: false })
  })
  it('get another order in every session, and the same again, as one likes', () => {
    const own = changed(timed(), draft => edit.setSeedPerSession(draft, true))
    expect(own.task!.trials).toEqual({ ...timed().task!.trials, seedPerSession: true })
    expect(changed(own, draft => edit.setSeed(draft, 5)).task!.trials).toMatchObject({ seed: 5, seedPerSession: true })
    expect(changed(own, draft => edit.setSeedPerSession(draft, false))).toEqual(timed())
  })
  it('leave a parameter to the worlds, block by block', () => {
    const file = changed({ ...timed(), version: '1.1' }, (draft) => {
      edit.setWorldParameter(draft, draft.file.initialWorld, 'rule', 'any')
      edit.clearParameter(draft, 'shaping', 'rule')
    })
    expect(file.task!.trials!.blocks!.map(block => block.params)).toEqual([undefined, timed().task!.trials!.blocks![1]!.params])
    expect(errors(file)).toEqual([])
  })
  it('go back to a number of trials with the last block', () => {
    const file = changed(timed(), (draft) => {
      edit.removeBlock(draft, 'shaping')
      const gone = edit.removeBlock(draft, 'alternation')
      expect(gone).toMatchObject({ conditions: 1, replaced: 1 })
      expect(goneText('block', ['alternation'], gone)).toBe('Block alternation removed, with 1 comparison. '
        + 'One place that read a parameter or a factor has a fixed value now')
    })
    expect(file.task).not.toHaveProperty('trials')
    expect(file.task!.end).toEqual({ maxTrials: 110 })
    expect(errors(file)).toEqual([])
  })
  it('end and record as they are told', () => {
    const file = changed(timed(), (draft) => {
      edit.setEnd(draft, { maxTrials: 50, maxDuration: 3600 })
      edit.setEnd(draft, { maxTrials: undefined })
      edit.setRecorded(draft, 'lastChoice', true)
      edit.setRecorded(draft, 'choice', false)
      edit.moveBlock(draft, 'shaping', 1)
      edit.setSeed(draft, 5)
    })
    expect(file.task!.end).toEqual({ maxDuration: 3600 })
    expect(file.task!.record).toEqual({ perTrial: ['delay', 'lastChoice'] })
    expect(file.task!.trials).toMatchObject({ seed: 5, blocks: [{ id: 'alternation' }, { id: 'shaping' }] })
  })
})

describe('a task', () => {
  it('begins with one state and can be taken away', () => {
    const { task: _none, ...world } = alternation()
    const file = changed(world as ExperimentFile, (draft) => { edit.addState(draft) })
    expect(file.task).toEqual({ stateMachine: { initial: 'run', states: { run: {}, state: {} } } })
    expect(changed(file, draft => edit.setTask(draft, null))).not.toHaveProperty('task')
  })
})

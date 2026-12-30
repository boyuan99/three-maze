// What a task offers its operator, in the designer (src/designer/task): settings, which are variables with a label and
// limits, and buttons, whose actions are a third place for actions beside states and transitions. So whatever follows a
// name through a task, says who uses a thing or takes it away has to look at them, too.
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { rename as renameInWorld } from '../../../../src/designer/core/commands.ts'
import { ACTION_KINDS, addActionOf } from '../../../../src/designer/task/catalogue.ts'
import * as edit from '../../../../src/designer/task/edit.ts'
import { goneText } from '../../../../src/designer/task/gone.ts'
import {
  actionLists, actionsAt, isButtonAt, isTransitionAt, outcomesOf, placeKey, placeOfKey, timersOf, usesOf,
} from '../../../../src/designer/task/parts.ts'
import { foundPhrase, readRules, removeRule, replaceRule, rewardsWithin, startsTrials, statesMissed, writeRule } from '../../../../src/designer/task/rules.ts'
import type { SwitchRule } from '../../../../src/designer/task/rules.ts'
import { endsByItself, endWords } from '../../../../src/designer/task/session.ts'
import { labelProblem, likelySetting, REWARD, rewardSetting, stepOf, unitProblem } from '../../../../src/designer/task/settings.ts'
import { situationsOf, worldsOf } from '../../../../src/designer/task/situation.ts'
import { textOf } from '../../../../src/designer/task/words.ts'
import type { Action, Button, ExperimentFile, Setting, Task, TrialCount } from '../../../../src/experiment/types.ts'
import { alternation, draftOf, timed } from './tasks.ts'

const REWARDED: Setting = { label: 'Reward', unit: 'ms', min: 40, max: 300 }

/** A task with a waiting time, whose rewards the operator can change, and three buttons. */
function offering(): ExperimentFile {
  const file = timed(), task = file.task!
  task.variables = { rewardMs: { initial: 70, setting: REWARDED }, probesLeft: { initial: 0 }, ...task.variables }
  task.stateMachine.states.evaluate!.always![0]!.do![0] = { reward: { durationMs: { var: 'rewardMs' } } }
  task.buttons = {
    probes: { label: 'Five trials without water', do: [{ set: { probesLeft: 5 } }] },
    drop: { label: 'A drop of water', do: [{ reward: { durationMs: { var: 'rewardMs' } } }, { timer: { start: 'consume', duration: 1 } }] },
    skip: { label: 'Skip the pause', do: [{ timer: { cancel: 'iti' } }] },
  }
  return { ...file, version: '1.1', task }
}
const buttonsOf = (file: ExperimentFile) => file.task!.buttons
const errors = (file: ExperimentFile) => compileExperiment(file, { rapierVersion: '0.14.0' }).diagnostics
  .filter(d => d.severity === 'error').map(d => `${d.code} ${d.pointer}: ${d.message}`)

describe('a button', () => {
  it('is a place for actions like the entry of a state', () => {
    const { task } = offering(), at = { button: 'drop' }
    expect([isButtonAt(at), isTransitionAt(at), placeKey(at), placeOfKey('button:drop')]).toEqual([true, false, 'button:drop', at])
    expect(actionsAt(task!, at)).toBe(task!.buttons!.drop!.do)
    expect(actionsAt(task!, { button: 'none' })).toEqual([])
    expect([...actionLists(task!)].map(list => placeKey(list.at)).slice(-3)).toEqual(['button:probes', 'button:drop', 'button:skip'])
  })

  it('is one of the places where a thing of the task is used', () => {
    const { task } = offering()
    const uses = (...what: Parameters<typeof usesOf> extends [unknown, ...infer Rest] ? Rest : never) =>
      usesOf(task!, ...what).flatMap(({ where }) => (where.in === 'action' && isButtonAt(where.at) ? [placeKey(where.at)] : []))
    expect([uses('variable', 'probesLeft'), uses('variable', 'rewardMs'), uses('timer', 'consume'), uses('timer', 'iti')])
      .toEqual([['button:probes'], ['button:drop'], ['button:drop'], ['button:skip']])
    const more = offering()
    more.task!.buttons!.home = { label: 'Home', do: [{ timer: { start: 'home', duration: 3 } }, { trial: { end: 'sentHome' } }, { teleport: 'start' }] }
    expect([timersOf(more.task!).map(({ id }) => id), outcomesOf(more.task!)]).toEqual([
      ['iti', 'timeout', 'consume', 'home'], ['timeout', 'correct', 'error', 'sentHome'],
    ])
    expect(usesOf(more.task!, 'spawn', 'start').map(({ where }) => where.in === 'action' && placeKey(where.at))).toEqual(['iti/entry', 'button:home'])
  })

  it('is added, copied, said in other words, renamed and removed', () => {
    const file = offering(), draft = draftOf(file)
    expect(edit.addButton(draft, { label: 'Again', do: [{ trial: 'start' }] }, 'probes')).toBe('probes2')
    expect(edit.duplicateButton(draft, 'drop')).toBe('drop2')
    expect(Object.keys(buttonsOf(file)!)).toEqual(['probes', 'drop', 'drop2', 'skip', 'probes2'])
    edit.setLabel(draft, 'drop2', 'Two drops')
    edit.addAction(draft, { button: 'drop2' }, { reward: { durationMs: 40 } })
    // The copy is one of its own
    expect(buttonsOf(file)).toMatchObject({ drop: { label: 'A drop of water', do: [{}, {}] }, drop2: { label: 'Two drops', do: [{}, {}, {}] } })
    expect(edit.nameProblem(file, 'button', 'drop2', 'skip')).toBe('There is a button skip already')
    // A state or a variable may be called the same: nothing speaks of a button
    expect(edit.nameProblem(file, 'button', 'drop2', 'rewardMs')).toBeNull()
    edit.rename(draft, 'button', 'drop2', 'twoDrops')
    expect(Object.keys(buttonsOf(file)!)).toEqual(['probes', 'drop', 'twoDrops', 'skip', 'probes2'])
    expect(errors(file)).toEqual([])
    for (const id of Object.keys(buttonsOf(file)!)) expect(edit.removeButton(draft, id)).toMatchObject({ transitions: 0, actions: 0 })
    expect(file.task).not.toHaveProperty('buttons')
    expect(() => edit.setLabel(draft, 'drop', 'Gone')).toThrow('the task has no button "drop"')
  })

  it('begins a task where there is none', () => {
    const { task: _none, ...bare } = alternation(), file: ExperimentFile = { ...bare, version: '1.1' }
    expect(edit.addButton(draftOf(file), { label: 'Freeze', do: [{ freeze: true }] })).toBe('button')
    expect(errors(file)).toEqual([])
  })

  it('stays with nothing to do when its last action is moved elsewhere', () => {
    const file = offering(), draft = draftOf(file)
    edit.moveAction(draft, { button: 'probes' }, 0, { state: 'run', list: 'entry' }, 0)
    expect(buttonsOf(file)!.probes).toEqual({ label: 'Five trials without water', do: [] })
    expect(file.task!.stateMachine.states.run!.entry![0]).toEqual({ set: { probesLeft: 5 } })
    edit.setAction(draft, { button: 'drop' }, 1, { freeze: true })
    edit.removeAction(draft, { button: 'drop' }, 0)
    expect(buttonsOf(file)!.drop!.do).toEqual([{ freeze: true }])
  })

  it('goes with the only thing it did something to, and that is said', () => {
    const file = offering(), draft = draftOf(file)
    const gone = edit.removeVariable(draft, 'probesLeft')
    expect(goneText('variable', ['probesLeft'], gone)).toBe('Variable probesLeft removed, with 1 assignment and 1 button that did nothing else')
    expect(Object.keys(buttonsOf(file)!)).toEqual(['drop', 'skip'])
    // One that does something else besides stays
    expect(edit.removeTimer(draft, 'consume')).not.toHaveProperty('buttons')
    expect(buttonsOf(file)!.drop!.do).toEqual([{ reward: { durationMs: { var: 'rewardMs' } } }])
    expect(edit.removeTimer(draft, 'iti')).toMatchObject({ buttons: 1 })
    expect(Object.keys(buttonsOf(file)!)).toEqual(['drop'])
    // One without anything to do was like that before
    buttonsOf(file)!.idle = { label: 'Idle', do: [] }
    expect(edit.removeVariable(draft, 'rewardMs')).toMatchObject({ replaced: 2 })
    expect(buttonsOf(file)).toEqual({ drop: { label: 'A drop of water', do: [{ reward: { durationMs: 70 } }] }, idle: { label: 'Idle', do: [] } })
  })

  it('that alone ends a trial in some way takes that outcome along out of what is counted, and has a new name for it follow', () => {
    const file = offering(), draft = draftOf(file), counted = () => (file.task!.variables!.lately as TrialCount).countOf
    file.task!.variables!.lately = { countOf: ['correct', 'helped'], inLast: 10 }
    file.task!.buttons!.help = { label: 'That was right', do: [{ trial: { end: 'helped' } }] }
    expect(errors(file)).toEqual([])
    edit.rename(draft, 'outcome', 'helped', 'byHand')
    edit.setAction(draft, { button: 'help' }, 0, { trial: { end: 'aided' } })
    expect(counted()).toEqual(['correct', 'aided'])
    edit.removeButton(draft, 'help')
    expect([counted(), errors(file)]).toEqual([['correct'], []])
  })

  it('that begins a count anew is still there after a change of the rule that counts, and without that rule', () => {
    const { worlds, task, ...rest } = alternation(), world = worlds.maze!
    const last = (count: number): SwitchRule =>
      ({ kind: 'rule', from: 'A', to: 'B', when: { kind: 'last', count, inLast: 10, outcomes: ['correct'], among: null }, spawn: null, transition: null })
    for (const [first, next] of [
      [last(8), last(9)], [{ ...last(0), when: { kind: 'trials', count: 20 } }, { ...last(0), when: { kind: 'trials', count: 30 } }],
    ] as Array<[SwitchRule, SwitchRule]>) {
      const file: ExperimentFile = { ...rest, version: '1.1', worlds: { A: world, B: structuredClone(world) }, initialWorld: 'A', task: structuredClone(task!) }
      const draft = draftOf(file)
      writeRule(draft, first)
      const id = Object.keys(file.task!.variables!).at(-1)!, anew: Button = { label: 'Count anew', do: [{ set: { [id]: 0 } }] }
      file.task!.buttons = { anew }
      replaceRule(draft, readRules(file)[0]!, next)
      expect([readRules(file).map(({ rule }) => rule), buttonsOf(file), errors(file)]).toEqual([[next], { anew }, []])
      removeRule(draft, readRules(file)[0]!)
      expect([readRules(file), buttonsOf(file), errors(file)]).toEqual([[], { anew }, []])
    }
  })

  it('follows new names of what it uses', () => {
    const file = offering(), draft = draftOf(file)
    file.task!.buttons!.home = { label: 'Home', do: [{ teleport: 'start' }, { switchWorld: { world: 'maze', spawn: 'side' } }] }
    file.worlds.maze!.spawns.side = { position: [0, 0, 90] }
    edit.rename(draft, 'variable', 'rewardMs', 'waterMs')
    edit.rename(draft, 'variable', 'probesLeft', 'dry')
    edit.rename(draft, 'timer', 'consume', 'drink')
    renameInWorld(draft, 'spawn:side', 'far')
    renameInWorld(draft, 'world:maze', 'arena')
    expect(buttonsOf(file)).toEqual({
      probes: { label: 'Five trials without water', do: [{ set: { dry: 5 } }] },
      drop: { label: 'A drop of water', do: [{ reward: { durationMs: { var: 'waterMs' } } }, { timer: { start: 'drink', duration: 1 } }] },
      skip: { label: 'Skip the pause', do: [{ timer: { cancel: 'iti' } }] },
      home: { label: 'Home', do: [{ teleport: 'start' }, { switchWorld: { world: 'arena', spawn: 'far' } }] },
    })
    expect(errors(file)).toEqual([])
  })
})

describe('what the task does by itself', () => {
  const end: Button = { label: 'End it here', do: [{ endSession: {} }] }

  it('is not said of a button: to press one is to end the session oneself', () => {
    const task = { ...timed().task!, trials: undefined, buttons: { end } } as Task
    expect([endsByItself(task), endWords(task)]).toEqual([false, 'goes on until somebody ends it'])
    task.stateMachine.states.consume!.entry!.push({ endSession: {} })
    expect(endsByItself(task)).toBe(true)
  })

  /** Two worlds that are the same but for their names. */
  const two = (buttons: Record<string, Button>): ExperimentFile => {
    const { worlds, task, ...file } = alternation(), world = worlds.maze!
    return { ...file, version: '1.1', worlds: { A: world, B: structuredClone(world) }, initialWorld: 'A', task: { ...task!, buttons } }
  }
  const switching = { away: { label: 'Into B', do: [{ switchWorld: 'B' }] } }

  it('is seen in the worlds that a button can lead to, from every state in which the task waits', () => {
    const file = two(switching), machine = file.task!.stateMachine
    // The task goes through this one at once: nobody can press anything in it
    machine.states.begin = { always: [{ goto: machine.initial }] }
    machine.initial = 'begin'
    const found = situationsOf(file)
    expect(['begin', 'choose', 'betweenTrials'].map(state => worldsOf(file, found, state))).toEqual([['A'], ['A', 'B'], ['A', 'B']])
    // Without the button nothing leads there. One that stays in its world changes nothing
    const home = two({ home: { label: 'Home', do: [{ teleport: 'start' }] } })
    expect(worldsOf(home, situationsOf(home), 'choose')).toEqual(['A'])
  })

  it('is a rule of its own where a button changes the world, and is said as it is', () => {
    const file = two(switching), [found, ...more] = readRules(file)
    expect([found!.rule, found!.places, more]).toEqual([null, [{ button: 'away' }], []])
    expect(textOf(foundPhrase(file, found!))).toBe('whenever the button away is pressed, go to world B')
    expect(statesMissed(file, found!)).toEqual([])
  })

  it('goes on counting the same, whatever a button makes of the count', () => {
    const rule: SwitchRule = { kind: 'rule', from: 'A', to: 'B', when: { kind: 'trials', count: 3 }, spawn: null, transition: null }
    const file = two({}), draft = draftOf(file)
    writeRule(draft, rule)
    const counter = Object.keys(file.task!.variables!).at(-1)!
    file.task!.buttons = { now: { label: 'Change after this trial', do: [{ set: { [counter]: 2 } }] } }
    const [found, ...more] = readRules(file)
    expect([found!.rule, more]).toEqual([rule, []])
    // Written by hand into the task, such a jump is a count that no rule describes
    file.task!.stateMachine.states.choose!.exit = [{ set: { [counter]: 2 } }]
    expect(readRules(file)[0]!.rule).toBeNull()
    delete file.task!.stateMachine.states.choose!.exit
    removeRule(draft, found!)
    expect(readRules(file)).toEqual([])
  })

  it('has no reward within a trial because of a button that gives one', () => {
    const drop = { drop: { label: 'A drop', do: [{ reward: { durationMs: 40 } }] } }
    expect([startsTrials(two(drop).task), rewardsWithin(two(drop).task)]).toEqual([true, false])
  })
})

describe('a setting', () => {
  const set = (file: ExperimentFile, id: string, change: Parameters<typeof edit.setVariable>[2]) => {
    edit.setVariable(draftOf(file), id, change)
    return file.task!.variables![id]
  }

  it('stays on a number, and the start value stays within its limits', () => {
    const file = offering()
    expect(set(file, 'rewardMs', { initial: 90 })).toEqual({ initial: 90, setting: REWARDED })
    expect(set(file, 'rewardMs', { initial: 20 })).toEqual({ initial: 40, setting: REWARDED })
    expect(set(file, 'rewardMs', { initial: 900 })).toEqual({ initial: 300, setting: REWARDED })
    expect(set(file, 'rewardMs', { initial: 'small', enum: ['small', 'large'] })).toEqual({ enum: ['small', 'large'], initial: 'small' })
    expect(set(file, 'probesLeft', { setting: { label: 'Probes', min: 0, max: 9 } })).toEqual({ initial: 0, setting: { label: 'Probes', min: 0, max: 9 } })
  })

  it('and a new start in every trial exclude each other: what was chosen last holds', () => {
    const file = offering()
    expect(set(file, 'rewardMs', { resetEachTrial: true })).toEqual({ initial: 70, resetEachTrial: true })
    expect(set(file, 'rewardMs', { setting: REWARDED })).toEqual({ initial: 70, setting: REWARDED })
    expect(set(file, 'rewardMs', { setting: undefined })).toEqual({ initial: 70 })
    expect(errors(file)).toEqual([])
  })

  it('begins with a name, a unit and limits from what reads it and from what it is called', () => {
    const file = offering(), task = file.task!
    const likely = (id: string, initial: number, actions: Action[] = []) => {
      const more = structuredClone(task)
      more.variables![id] = { initial }
      more.stateMachine.states.run!.entry!.push(...actions)
      return likelySetting(more, id)
    }
    const timer = (id: string): Action => ({ timer: { start: 't', duration: { var: id } } })
    // A reward has the limits of all rewards, unless it lies outside them
    expect(likely('drop', 70, [{ reward: { durationMs: { var: 'drop' } } }])).toEqual(REWARD)
    expect(likely('drop', 600, [{ reward: { durationMs: { var: 'drop' } } }])).toEqual({ label: 'Reward', unit: 'ms', min: 100, max: 3000 })
    expect(likely('drop', 2.5, [{ reward: { volumeUl: { var: 'drop' } } }])).toEqual({ label: 'Reward', unit: '\u00b5L', min: 0.6, max: 10 })
    expect(likely('longestTrialS', 60, [timer('longestTrialS')])).toEqual({ label: 'Longest trial', unit: 's', min: 0, max: 300 })
    expect(likely('patience', 2, [timer('patience')])).toEqual({ label: 'Patience', unit: 's', min: 0, max: 8 })
    // Nothing reads these yet: the name says what there is to say
    expect(likely('delayMs', 0)).toEqual({ label: 'Delay', unit: 'ms', min: 0, max: 10 })
    expect(likely('trials_in_a_row', 8)).toEqual({ label: 'Trials in a row', min: 0, max: 40 })
    expect(likely('offset', -5)).toEqual({ label: 'Offset', min: -20, max: 20 })
    expect(likely('s', 1)).toEqual({ label: 'S', min: 0, max: 4 })
    for (const [id, initial] of [['drop', 0.3], ['rewardMs', 7], ['x', -0.02], ['y', 123456]] as const) {
      const { min, max, label } = likely(id, initial, id === 'drop' ? [{ reward: { durationMs: { var: id } } }] : [])
      expect([id, min <= initial, initial < max, labelProblem(label)]).toEqual([id, true, true, null])
    }
  })

  it('moves by steps that suit its limits', () => {
    const step = (min: number, max: number, value = min) => stepOf({ label: 'x', min, max }, value)
    expect([step(20, 300), step(0, 60), step(0, 5000), step(0, 1), step(0, 0.02), step(0, 4, 1.5), step(3, 3)]).toEqual([1, 1, 10, 1, 0.0001, 0.01, 1])
  })

  it('has a label and a unit that the operator can read', () => {
    expect(['Reward', '\u5956\u8d4f', 'x'.repeat(40), `  ${'x'.repeat(40)} `].map(labelProblem)).toEqual([null, null, null, null])
    expect(['', '  ', 'x'.repeat(41)].map(labelProblem)).toEqual(['It needs a name', 'It needs a name', 'At most 40 characters'])
    // A character is one, however it is stored
    expect([labelProblem('\u{1f42d}'.repeat(40)), unitProblem(''), unitProblem('\u00b5L'), unitProblem('x'.repeat(11))])
      .toEqual([null, null, null, 'At most 10 characters'])
  })
})

describe('the menu of actions', () => {
  const added = (file: ExperimentFile, id: string, at: Parameters<typeof addActionOf>[1] = { state: 'run', list: 'exit' }) => {
    const index = addActionOf(draftOf(file), at, ACTION_KINDS.find(one => one.id === id)!, ['start'])
    return actionsAt(file.task!, at)[index]
  }

  it('gives as much water as the other rewards, where the operator can change them', () => {
    expect(added(offering(), 'reward')).toEqual({ reward: { durationMs: { var: 'rewardMs' } } })
    expect(added(timed(), 'reward')).toEqual({ reward: { durationMs: 70 } })
    // Another setting is no reward, nor is a variable that the operator cannot change
    const file = offering()
    file.task!.variables = { longestS: { initial: 60, setting: { label: 'Longest', min: 1, max: 90 } }, rewardMs: { initial: 70 }, probesLeft: { initial: 0 } }
    expect([rewardSetting(file.task), rewardSetting(undefined)]).toEqual([null, null])
  })

  it('begins a count over the last trials anew, and adds to none', () => {
    const file = alternation(), kind = (id: string) => ACTION_KINDS.find(one => one.id === id)!
    file.task!.variables = { lately: { countOf: 'correct', inLast: 10 } }
    expect(kind('set').make(draftOf(file), ['start'])).toEqual({ set: { lately: 0 } })
    expect(kind('count').make(draftOf(file), ['start'])).toEqual({ set: { count: { add: 1 } } })
  })

  it('leaves the settings to the operator when it sets or counts something', () => {
    const file = offering()
    expect([added(file, 'set'), added(file, 'count')]).toEqual([{ set: { probesLeft: 0 } }, { set: { probesLeft: { add: 1 } } }])
    file.task!.variables = { rewardMs: { initial: 70, setting: REWARDED } }
    delete file.task!.buttons
    expect([added(file, 'count'), Object.keys(file.task!.variables!)]).toEqual([{ set: { count: { add: 1 } } }, ['rewardMs', 'count']])
  })

  it('adds every action to a button as to a state', () => {
    for (const { id } of ACTION_KINDS) {
      const file = offering()
      added(file, id, { button: 'probes' })
      expect([id, errors(file)]).toEqual([id, []])
    }
  })
})

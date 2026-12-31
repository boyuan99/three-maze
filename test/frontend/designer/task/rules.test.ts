// Every kind of rule that switches worlds: written into a task, run by the task engine on the compiled
// result to see that the world changes exactly when it should, read back, and removed without a trace.
import { describe, expect, it } from 'vitest'
import { reactive } from 'vue'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { rename } from '../../../../src/designer/core/commands.ts'
import { setRecorded } from '../../../../src/designer/task/edit.ts'
import type { Rehearsal } from '../../../../src/designer/task/rehearse.ts'
import { formatExperiment, readExperiment } from '../../../../src/experiment/index.ts'
import {
  countsMiss, foundPhrase, givesRewards, hasTrials, misnamedWorlds, nameWorlds, readRules, removeRule,
  likelyTarget, needsSuccess, replaceRule, rulePhrase, ruleProblem, startIn, startsTrials, statesMissed, unseenText, worldParameter, writeRule,
} from '../../../../src/designer/task/rules.ts'
import type { Condition, Rule, SwitchRule } from '../../../../src/designer/task/rules.ts'
import { textOf } from '../../../../src/designer/task/words.ts'
import type { TaskRecord } from '../../../../src/task/engine.ts'
import type { ExperimentFile, GuardRef, Transition } from '../../../../src/experiment/types.ts'
import { compiledTask, plainGrounds, rehearse } from './running.ts'
import { alternation, draftOf, radial, timed } from './tasks.ts'

/** The experiment with its world twice, under the names A and B; A has a door of its own. */
function two(file: ExperimentFile): ExperimentFile {
  const [world] = Object.values(file.worlds)
  const a = structuredClone(world!)
  a.zones = { ...a.zones, door: { position: [0, 5, -30], size: [10, 10, 10] } }
  a.spawns.door = { position: [0, 0, -30] }
  const b = structuredClone(world!)
  b.spawns.door = { position: [0, 0, -30] }
  return { ...file, version: '1.1', worlds: { A: a, B: b }, initialWorld: 'A' }
}
const written = (file: ExperimentFile, ...rules: Rule[]): ExperimentFile => {
  const copy = structuredClone(file)
  for (const rule of rules) {
    expect(ruleProblem(copy, rule)).toBeNull()
    writeRule(draftOf(copy), rule, 5)
  }
  return copy
}
const go = (when: Condition, more: Partial<SwitchRule> = {}): SwitchRule =>
  ({ kind: 'rule', from: 'A', to: 'B', when, spawn: null, transition: null, ...more })
const back = (when: Condition): SwitchRule => go(when, { from: 'B', to: 'A' })

function run(file: ExperimentFile): Rehearsal & { records: TaskRecord[] } {
  const records: TaskRecord[] = []
  return {
    ...rehearse(compiledTask(file), { grounds: plainGrounds(file), speed: 20, onRecord: record => records.push(record) }),
    records,
  }
}
/** Which world each trial was in: 'AAABBB'. */
const worldsByTrial = ({ trials }: Rehearsal) => trials.map(trial => trial.world).join('')
/** The file is one that the program reads, and its task has no errors. */
function sound(file: ExperimentFile): void {
  const read = readExperiment(formatExperiment(file))
  expect(read.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([])
  const { diagnostics } = compileExperiment(read.file!, { rapierVersion: '0.14.0' })
  expect(diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([])
}
/** Written, a rule is read as what it was; removed, the file is what it was. */
function comesAndGoes(file: ExperimentFile, rule: Rule): void {
  const copy = written(file, rule)
  sound(copy)
  const found = readRules(copy)
  expect(found.map(one => one.rule)).toEqual([rule])
  removeRule(draftOf(copy), found[0]!)
  expect(copy).toEqual(file)
}

describe('after a number of trials in a world', () => {
  it('the next trial is in the other one', () => {
    const file = two(alternation())
    const rule = go({ kind: 'trials', count: 20 })
    const result = run(written(file, rule))
    expect(result.worlds).toEqual([
      { world: 'A', from: 0, trial: 1, black: false }, { world: 'B', from: expect.any(Number), trial: 21, black: true },
    ])
    expect(worldsByTrial(result)).toBe('A'.repeat(20) + 'B'.repeat(90))
    comesAndGoes(file, rule)
  })
  it('and back again, counted from each arrival', () => {
    const file = two(alternation())
    const result = run(written(file, go({ kind: 'trials', count: 3 }), back({ kind: 'trials', count: 2 })))
    expect(worldsByTrial(result).slice(0, 15)).toBe('AAABBAAABBAAABB')
  })
  it('written in the state that follows a trial, where a person finds it', () => {
    const { task } = written(two(alternation()), go({ kind: 'trials', count: 20 }))
    expect(task!.variables!.trialsHere).toEqual({ initial: 0 })
    expect(task!.stateMachine.states.betweenTrials!.always).toEqual([
      {
        if: { all: [{ param: 'world', eq: 'A' }, { var: 'trialsHere', ge: 20 }] },
        do: [{ set: { trialsHere: 0 } }, { switchWorld: 'B' }],
      },
    ])
    expect(task!.stateMachine.states.judge!.always![1]!.do)
      .toEqual([{ trial: { end: 'error' } }, { set: { trialsHere: { add: 1 } } }])
  })
  it('in a task whose trials end in several ways', () => {
    const file = two(timed())
    const rule = go({ kind: 'trials', count: 4 }, { spawn: 'door', transition: { type: 'fade', duration: 0.5 } })
    const result = run(written(file, rule))
    expect(worldsByTrial(result).startsWith('AAAABB')).toBe(true)
    comesAndGoes(file, rule)
  })
})

describe('after rewards', () => {
  it('the world changes when the trial with the last of them has ended', () => {
    const file = two(alternation())
    const rule = go({ kind: 'rewards', count: 12 })
    const result = run(written(file, rule))
    const switched = result.worlds[1]!.trial
    // Counted by the outcomes: the twelfth correct trial is the last one in A
    const correct = result.trials.filter(trial => trial.outcome === 'correct')
    expect(correct[11]!.trial).toBe(switched - 1)
    comesAndGoes(file, rule)
  })
  it('of a trial with several rewards, not before it has ended', () => {
    const file = two(radial())
    const rule = go({ kind: 'rewards', count: 10 })
    const result = run(written(file, rule))
    // Eight rewards in each trial: the tenth falls in the second
    expect(worldsByTrial(result).slice(0, 4)).toBe('AABB')
    comesAndGoes(file, rule)
    // That is said, but not where the reward ends the trial
    const said = (of: ExperimentFile) => textOf(foundPhrase(of, readRules(of)[0]!))
    expect(said(written(file, rule))).toBe('in A, after 10 rewards, once the trial is over, go to B')
    expect(said(written(two(alternation()), rule))).toBe('in A, after 10 rewards, go to B')
  })
})

describe('a fade', () => {
  it('is not seen while the display is black, as between two trials', () => {
    const file = two(alternation())
    const fade = (duration: number) => ({ transition: { type: 'fade' as const, duration } })
    const black = (rule: Rule) => run(written(file, rule)).worlds.slice(1).map(world => world.black)
    // The interval between two trials is 2 s of black
    expect(black(go({ kind: 'trials', count: 20 }, fade(1)))).toEqual([true])
    expect(black(go({ kind: 'trials', count: 20 }, fade(3)))).toEqual([false])
    // In the middle of a run it is seen, and so is a change at once when a trial starts
    expect(black(go({ kind: 'zone', zone: 'door', edge: 'enter' }, fade(1)))).toEqual([false])
    expect(black({
      kind: 'blocks', blocks: [{ id: 'x', trials: 10, world: 'A' }, { id: 'y', trials: 10, world: 'B' }], spawn: null, transition: null,
    })).toEqual([false])
  })
  it('is said to be so only where that is certain', () => {
    const unseen = (...rules: Rule[]) => {
      const { worlds } = run(written(two(alternation()), ...rules))
      return rules.map(rule => unseenText(rule, worlds))
    }
    const after = go({ kind: 'trials', count: 20 }), blank = (color?: string) => ({ transition: { type: 'blank' as const, duration: 1, ...color ? { color } : {} } })
    const fade = { transition: { type: 'fade' as const, duration: 1 } }
    expect(unseen({ ...after, ...fade })).toEqual([expect.stringMatching(/^The display is black .* nothing is seen of the fade\.$/)])
    expect(unseen({ ...after, ...blank('#808080') })).toEqual([expect.stringMatching(/ of the colour\.$/)])
    // Black instead of black, and a change at once, have nothing that could be missed
    expect([...unseen({ ...after, ...blank() }), ...unseen(after)]).toEqual([null, null])
    // Through a door it is seen, and of a way back that no session comes to nothing is known
    expect(unseen(go({ kind: 'zone', zone: 'door', edge: 'enter' }, fade))).toEqual([null])
    expect(unseen(go({ kind: 'trials', count: 900 }, fade))).toEqual([null])
    // Where one of several changes is seen, nothing is said
    const runs = [{ world: 'A', black: false }, { world: 'B', black: true }, { world: 'A', black: true }, { world: 'B', black: false }]
      .map((one, i) => ({ ...one, from: i, trial: i + 1 }))
    expect([unseenText({ ...after, ...fade }, runs), unseenText({ ...back(after.when), ...fade }, runs)]).toEqual([null, expect.any(String)])
  })
})

describe('after trials in a row with a good outcome', () => {
  it('a bad one begins the count anew', () => {
    const file = two(alternation())
    file.task!.trials = {
      blocks: [{ id: 'one', trials: 1, params: { rule: 'either' } }, { id: 'main', trials: 200, params: { rule: 'alternate' } }]
    }
    const rule = go({ kind: 'row', count: 4, outcomes: ['correct'] })
    const result = run(written(file, rule))
    const outcomes = result.trials.map(trial => trial.outcome === 'correct' ? '1' : '0').join('')
    expect(result.worlds[1]!.trial).toBe(outcomes.indexOf('1111') + 5)
    comesAndGoes(file, rule)
  })
})

describe('after so many of the last trials with a good outcome', () => {
  const last = (count: number, inLast: number, more: Partial<Extract<Condition, { kind: 'last' }>> = {}): Condition =>
    ({ kind: 'last', count, inLast, outcomes: ['correct'], among: null, ...more })
  /** Trials that end well by chance. */
  const chancy = () => {
    const file = two(alternation())
    file.task!.trials = {
      blocks: [{ id: 'one', trials: 1, params: { rule: 'either' } }, { id: 'main', trials: 300, params: { rule: 'alternate' } }],
    }
    return file
  }
  /** The first trial of the next world, by the outcomes ('1' for a good one) and the trial at which the counting begins. */
  const reached = (outcomes: string, from: number, count: number, inLast: number): number => {
    for (let n = from; n < outcomes.length; n++) {
      const seen = outcomes.slice(Math.max(from, n - inLast + 1), n + 1)
      if ([...seen].filter(one => one === '1').length >= count) return n + 2
    }
    return NaN
  }

  it('the world changes with the trial that makes them enough, and the count begins anew there', () => {
    const file = chancy(), rules = [go(last(6, 8)), back(last(3, 4))], copy = written(file, ...rules)
    const result = run(copy), outcomes = result.trials.map(trial => trial.outcome === 'correct' ? '1' : '0').join('')
    expect(outcomes).toHaveLength(301)
    const changes = result.worlds.slice(1).map(({ trial }) => trial)
    expect(changes.length).toBeGreaterThan(5)
    let from = 0
    for (const [i, trial] of changes.entries()) {
      const [count, inLast] = i % 2 ? [3, 4] as const : [6, 8] as const
      expect(trial, `change ${i + 1}`).toBe(reached(outcomes, from, count, inLast))
      from = trial - 1
    }
    expect(readRules(copy).map(found => found.rule)).toEqual(rules)
  })
  it('is written with a variable that counts by itself, and goes without a trace', () => {
    const file = two(alternation()), { task } = written(file, go(last(8, 10)))
    expect(task!.variables!.ofTheLast).toEqual({ countOf: 'correct', inLast: 10 })
    expect(task!.stateMachine.states.betweenTrials!.always).toEqual([{
      if: { all: [{ param: 'world', eq: 'A' }, { var: 'ofTheLast', ge: 8 }] }, do: [{ set: { ofTheLast: 0 } }, { switchWorld: 'B' }],
    }])
    // Where the trials end there is nothing to do for it
    expect(task!.stateMachine.states.judge).toEqual(file.task!.stateMachine.states.judge)
    comesAndGoes(file, go(last(8, 10)))
    comesAndGoes(file, go(last(1, 1, { outcomes: ['correct', 'error'] })))
    comesAndGoes(two(timed()), go(last(4, 5, { among: ['correct', 'error'] })))
  })
  it('is written also from a form, whose lists cannot be cloned', () => {
    const file = two(alternation()), rule = go(last(8, 10, { among: ['correct', 'error'] }))
    expect(written(file, reactive(structuredClone(rule)) as SwitchRule)).toEqual(written(file, rule))
  })
  it('is read whoever wrote it, also from a condition with a name, but not where something else is asked', () => {
    const file = two(alternation()), { task } = file
    nameWorlds(draftOf(file))
    task!.variables!.good = { countOf: ['correct'], inLast: 20, among: ['correct', 'error'] }
    task!.guards!.isTrained = { var: 'good', ge: 16 }
    task!.stateMachine.states.betweenTrials!.always = [
      { if: { all: ['isTrained', { param: 'world', eq: 'A' }] }, do: [{ switchWorld: 'B' }] },
    ]
    const found = () => readRules(file).map(one => one.rule)
    expect(found()).toEqual([go(last(16, 20, { among: ['correct', 'error'] }))])
    for (const guard of [{ var: 'good', gt: 15 }, { var: 'good', ge: { param: 'rule' } }] as const) {
      task!.guards!.isTrained = guard
      expect(found()).toEqual([null])
    }
  })
  it('shares the variable with another rule that counts the same, and leaves alone what the task counts for itself', () => {
    const file = two(alternation())
    file.task!.variables!.right = { countOf: 'correct', inLast: 10 }
    file.task!.stateMachine.states.judge!.always![0]!.if = { all: ['correct', { var: 'right', lt: 9 }] }
    const copy = written(file, go(last(8, 10)), back(last(5, 10)), back(last(5, 20)))
    expect(Object.keys(copy.task!.variables!)).toEqual(['choice', 'lastChoice', 'right', 'ofTheLast', 'ofTheLast2'])
    const switches = copy.task!.stateMachine.states.betweenTrials!.always!.map(({ do: actions }) => actions![0])
    // Every switch begins all of them anew, but not what is none of theirs
    expect(switches).toEqual(Array(3).fill({ set: { ofTheLast: 0, ofTheLast2: 0 } }))
    for (const found of readRules(copy)) removeRule(draftOf(copy), found)
    expect(copy).toEqual(file)
  })
  it('stays what is recorded when the rule changes, and when it goes', () => {
    const file = written(two(alternation()), go(last(8, 10)))
    setRecorded(draftOf(file), 'ofTheLast', true)
    replaceRule(draftOf(file), readRules(file)[0]!, go(last(16, 20)))
    expect(file.task!.variables).toMatchObject({ ofTheLast: { countOf: 'correct', inLast: 20 } })
    expect(Object.keys(file.task!.variables!)).toEqual(['choice', 'lastChoice', 'ofTheLast'])
    expect(readRules(file).map(one => one.rule)).toEqual([go(last(16, 20))])
    expect(file.task!.record!.perTrial).toContain('ofTheLast')
    removeRule(draftOf(file), readRules(file)[0]!)
    expect([Object.keys(file.task!.variables!), file.task!.record!.perTrial!.at(-1)]).toEqual([['choice', 'lastChoice', 'ofTheLast'], 'ofTheLast'])
    // Not recorded, it goes with a rule of another kind in its place
    const other = written(two(alternation()), go(last(8, 10)))
    replaceRule(draftOf(other), readRules(other)[0]!, go({ kind: 'trials', count: 5 }))
    expect(Object.keys(other.task!.variables!)).toEqual(['choice', 'lastChoice', 'trialsHere'])
  })
  it('is tried with an animal that makes no mistakes: it comes to the next world as soon as one can', () => {
    const file = chancy(), waits = (when: Condition) => needsSuccess(written(file, go(when)))
    expect([waits(last(17, 20)), waits({ kind: 'row', count: 5, outcomes: ['correct'] })]).toEqual([true, true])
    // Errors are what an animal that guesses makes, and trials end however it does
    expect([last(3, 5, { outcomes: ['error'] }), last(3, 5, { outcomes: ['correct', 'error'] }), { kind: 'trials', count: 20 }]
      .map(when => waits(when as Condition))).toEqual([false, false, false])
    const copy = written(file, go(last(17, 20)))
    const { trials } = rehearse(compiledTask(copy), { grounds: plainGrounds(copy), speed: 20, knows: true })
    expect(trials.findIndex(({ world }) => world === 'B')).toBe(17)
  })
  it('is what a later rule waits for, too: the animal comes to the third world only by way of the second', () => {
    const file = chancy()
    file.worlds.C = structuredClone(file.worlds.B!)
    const next: Rule = { kind: 'rule', from: 'B', to: 'C', when: { kind: 'trials', count: 20 }, spawn: null, transition: null }
    expect([needsSuccess(written(file, next)), needsSuccess(written(file, go(last(17, 20)), next))]).toEqual([false, true])
  })
  it('can change the world around the animal: it goes on where the trial has left it', () => {
    const file = two(alternation()), rule = go(last(3, 4), { keeps: true, spawn: 'door' })
    comesAndGoes(file, rule)
    const { worlds, records } = run(written(file, rule))
    expect(worlds.map(({ world }) => world)).toEqual(['A', 'B'])
    expect(records.filter(record => record.type === 'world' && record.edge === 'switch')).toEqual([expect.not.objectContaining({ spawn: 'door' })])
    expect(textOf(rulePhrase(rule))).toBe(
      'in A, when 3 of the last 4 trials ended with correct, go to B in the same place or, without room there, at door')
  })

  it('needs trials that end, outcomes, and no more good ones than trials', () => {
    const file = two(alternation()), problem = (when: Condition) => ruleProblem(file, go(when))
    expect([problem(last(10, 10)), problem(last(11, 10)), problem(last(0, 10)), problem(last(8, 10, { outcomes: [] }))])
      .toEqual([null, 'There are only 10 trials to count', 'At least one', 'Choose the outcomes that count'])
    expect(problem(last(2, 1))).toBe('There is only one trial to count')
    const none: ExperimentFile = { ...file, task: { stateMachine: { initial: 'run', states: { run: {} } } } }
    expect(ruleProblem(none, go(last(8, 10)))).toBe('This task has no trials that end')
  })
  it('is a sentence', () => {
    const said = (when: Condition) => textOf(rulePhrase(go(when)))
    expect(said(last(8, 10))).toBe('in A, when 8 of the last 10 trials ended with correct, go to B')
    expect(said(last(40, 50, { outcomes: ['correct', 'late'], among: ['correct', 'late', 'error'] }))).toBe(
      'in A, when 40 of the last 50 trials ended with correct or late, among those that ended with correct or late or error, go to B')
    // What it counts is one of the trials that count: so it is written, and so it is said
    expect(said(last(8, 10, { outcomes: ['correct', 'late'], among: ['correct'] }))).toBe(
      'in A, when 8 of the last 10 trials ended with correct or late, among those that ended with correct or late, go to B')
    expect(said(last(1, 1))).toBe('in A, when the last trial ended with correct, go to B')
  })
})

describe('after a time', () => {
  const file = two(alternation())
  it('the world changes once the trial is over', () => {
    const rule = go({ kind: 'time', seconds: 60, wait: true })
    const result = run(written(file, rule))
    // Every trial takes 5 s and the interval 2 s: the ninth runs from 56 to 61 s
    expect(result.worlds[1]).toEqual({ world: 'B', from: 61, trial: 10, black: true })
    comesAndGoes(file, rule)
  })
  it('or at once, in the middle of a trial', () => {
    const rule = go({ kind: 'time', seconds: 60, wait: false })
    const result = run(written(file, rule))
    expect(result.worlds[1]).toMatchObject({ world: 'B', from: 60 })
    // The trial goes on in the other world
    expect(result.trials[8]).toMatchObject({ trial: 9, from: 56 })
    comesAndGoes(file, rule)
  })
  it('and back after another time', () => {
    const result = run(written(
      file, go({ kind: 'time', seconds: 60, wait: false }), back({ kind: 'time', seconds: 30, wait: false })
    ))
    expect(result.worlds.slice(0, 5).map(({ world, from }) => [world, from]))
      .toEqual([['A', 0], ['B', 60], ['A', 90], ['B', 150], ['A', 180]])
  })
  it('only in one of two worlds, if the rule of the other is taken away again', () => {
    for (const wait of [false, true]) {
      const there = go({ kind: 'time', seconds: 60, wait }), again = back({ kind: 'time', seconds: 30, wait })
      for (const [gone, left] of [[there, again], [again, there]] as const) {
        const copy = written(file, there, again)
        removeRule(draftOf(copy), readRules(copy).find(({ rule }) => rule?.kind === 'rule' && rule.from === (gone as SwitchRule).from)!)
        // As if there had never been another, and nothing asks for a time that its world does not have
        expect(readRules(copy).map(({ rule }) => rule)).toEqual([left])
        expect(copy.task).toEqual(written(file, left).task)
        compiledTask(copy)
      }
    }
  })
  it('counted from the beginning in whatever world a session begins, also where that is chosen after the rule', () => {
    const blocks: Rule = { kind: 'blocks', blocks: [{ id: 'one', trials: 5, world: 'B' }, { id: 'two', trials: 5, world: 'A' }], spawn: null, transition: null }
    for (const wait of [false, true]) {
      const there = go({ kind: 'time', seconds: 60, wait }), again = back({ kind: 'time', seconds: 30, wait }), file = two(alternation())
      // The plan for all trials begins in B, which has no time
      const planned = written(file, there, blocks)
      sound(planned)
      expect(readRules(planned).map(({ rule }) => rule)).toEqual([blocks, there])
      const copy = written(file, there), first = structuredClone(copy)
      startIn(draftOf(copy), 'B')
      sound(copy)
      startIn(draftOf(copy), 'A')
      expect(copy).toEqual(first)
      const other = written(file, again)
      startIn(draftOf(other), 'B')
      expect(run(other).worlds[1]).toMatchObject({ world: 'A' })
    }
    // Without rules there is no clock, and another timer that waits for a parameter is not one
    const plain = two(alternation())
    startIn(draftOf(plain), 'B')
    expect(plain).toEqual({ ...two(alternation()), initialWorld: 'B' })
  })
  it('one at once and one when the trial is over, whichever was written first', () => {
    const rules = [go({ kind: 'time', seconds: 60, wait: false }), back({ kind: 'time', seconds: 40, wait: true })]
    for (const list of [rules, [...rules].reverse()]) {
      const copy = written(file, ...list)
      // From 60 s on 40 s in B, of which the last end in the interval behind a trial
      expect(run(copy).worlds.slice(0, 4).map(({ world, from }) => [world, from])).toEqual([['A', 0], ['B', 60], ['A', 100], ['B', 160]])
      expect(readRules(copy).map(found => found.rule)).toEqual(rules)
    }
    // Without the state in which the time is noted the rule is told to do nothing there
    const copy = written(file, ...rules)
    copy.task!.stateMachine.states.choose!.on!['timer:timeHere']!.pop()
    expect(readRules(copy).map(found => statesMissed(copy, found))).toEqual([[], ['choose']])
  })
  it('out of worlds that nothing leads to when they are written', () => {
    const four = structuredClone(file)
    for (const id of ['C', 'D']) four.worlds[id] = structuredClone(four.worlds.B!)
    const wait = (from: string) => go({ kind: 'time', seconds: 30, wait: true }, { from, to: 'A' })
    const copy = written(
      four, wait('B'), go({ kind: 'time', seconds: 30, wait: false }, { from: 'C', to: 'A' }), wait('D'),
      go({ kind: 'trials', count: 2 }, { to: 'D' }),
    )
    expect(run(copy).worlds.slice(0, 3).map(({ world }) => world)).toEqual(['A', 'D', 'A'])
  })
  it('not when another timer runs out that has the same name', () => {
    const other = structuredClone(file)
    other.task!.stateMachine.states.choose!.entry!.push({ timer: { start: 'timeHere', duration: 3 } })
    const rule = go({ kind: 'time', seconds: 60, wait: false })
    expect(run(written(other, rule)).worlds[1]).toMatchObject({ world: 'B', from: 60 })
    comesAndGoes(other, rule)
  })
  it('in a task without trials', () => {
    const free: ExperimentFile = {
      ...file, task: { stateMachine: { initial: 'run', states: { run: {} } }, end: { maxDuration: 100 } },
    }
    const rule = go({ kind: 'time', seconds: 40, wait: false })
    expect(run(written(free, rule)).worlds.map(({ world, from }) => [world, from])).toEqual([['A', 0], ['B', 40]])
    comesAndGoes(free, rule)
  })
})

describe('in a zone', () => {
  it('that only one world has, the way leads into the other', () => {
    const file = two(alternation())
    const rule = go({ kind: 'zone', zone: 'door', edge: 'enter' }, { spawn: 'door' })
    const copy = written(file, rule)
    expect(copy.task!.stateMachine.states.choose!.on!['enter:door'])
      .toEqual([{ do: [{ switchWorld: { world: 'B', spawn: 'door' } }] }])
    const { worlds, records } = run(copy)
    expect(worlds.map(one => one.world)).toEqual(['A', 'B'])
    const at = records.findIndex(record => record.type === 'world' && record.edge === 'switch')
    expect(records.slice(0, at).filter(record => record.type === 'event').at(-1))
      .toMatchObject({ event: 'enter:door', state: 'choose' })
    comesAndGoes(file, rule)
  })
  it('that no world has any more, there is no way from anywhere', () => {
    const file = written(two(timed()), go({ kind: 'zone', zone: 'door', edge: 'enter' }))
    delete file.worlds.A!.zones!.door
    const [found, ...others] = readRules(file)
    expect([found!.rule, others]).toEqual([null, []])
    expect(textOf(foundPhrase(file, found!))).toContain('when the animal enters door, go to world B')
  })
  it('that both have, only in the one it is meant for, after what the zone does already', () => {
    const file = two(alternation())
    const rule = go({ kind: 'zone', zone: 'goalLeft', edge: 'enter' })
    const copy = written(file, rule)
    const [first, second] = copy.task!.stateMachine.states.choose!.on!['enter:goalLeft']!
    expect(first)
      .toEqual({ if: { param: 'world', eq: 'A' }, do: [{ set: { choice: 'left' } }, { switchWorld: 'B' }], goto: 'judge' })
    expect(second).toEqual({ do: [{ set: { choice: 'left' } }], goto: 'judge' })
    const { worlds } = run(copy)
    // Once in B, the same zone changes nothing
    expect(worlds.map(one => one.world)).toEqual(['A', 'B'])
    comesAndGoes(file, rule)
  })
  it('there and back in the same zone, as two rules and nothing else', () => {
    const file = two(alternation()), when: Condition = { kind: 'zone', zone: 'goalLeft', edge: 'enter' }, rules = [go(when), back(when)]
    const copy = written(file, ...rules)
    sound(copy)
    expect(readRules(copy).map(({ rule }) => rule)).toEqual(rules)
    for (let left = 2; left > 0; left--) removeRule(draftOf(copy), readRules(copy)[0]!)
    expect(copy).toEqual(file)
  })
  it('where the zone gives a reward and ends the trial', () => {
    const file = two(radial())
    delete file.worlds.B!.zones!.arm1End
    const rule = go({ kind: 'zone', zone: 'arm1End', edge: 'enter' })
    comesAndGoes(file, rule)
    expect(run(written(file, rule)).worlds.map(one => one.world)).toEqual(['A', 'B'])
  })
  it('also where the zone does something only the first time: the rule holds every time', () => {
    const file = two(radial())
    const rule = go({ kind: 'zone', zone: 'arm1End', edge: 'enter' })
    const copy = written(file, rule)
    // Whether the arm was visited before decides over the reward, not over the world
    copy.task!.variables!.visitedArm1 = { initial: true }
    const { worlds, records } = run(copy)
    expect(worlds.slice(0, 2).map(one => one.world)).toEqual(['A', 'B'])
    const enters = records.filter(record => record.type === 'event' && record.event === 'enter:arm1End' && record.cause === 'move')
    const switches = records.filter(record => record.type === 'world' && record.edge === 'switch')
    expect(switches[0]!.seq).toBe(enters[0]!.seq)
    comesAndGoes(file, rule)
  })
  it('in every state in which the animal runs, and it says where it does not', () => {
    const file = written(two(alternation()), go({ kind: 'zone', zone: 'door', edge: 'enter' }))
    const { states } = file.task!.stateMachine
    states.wander = { on: { 'timer:interval': [{ goto: 'choose' }] } }
    states.choose!.on!['timer:bored'] = [{ goto: 'wander' }]
    const [found] = readRules(file)
    expect(statesMissed(file, found!)).toEqual(['wander'])
    expect(textOf(foundPhrase(file, found!))).toBe('in A, when the animal enters door, go to B, except in the state wander')
    replaceRule(draftOf(file), found!, found!.rule!)
    const [renewed] = readRules(file)
    expect([statesMissed(file, renewed!), renewed!.places.map(place => 'state' in place && place.state)]).toEqual([[], ['choose', 'wander']])
  })
})

describe('around the animal, which stays where it is', () => {
  const FADE = { type: 'fade', duration: 1, motion: 'continue' } as const
  it.each<Condition>([
    { kind: 'trials', count: 3 }, { kind: 'rewards', count: 2 }, { kind: 'row', count: 2, outcomes: ['correct'] },
    { kind: 'zone', zone: 'door', edge: 'exit' }, { kind: 'time', seconds: 30, wait: false }, { kind: 'time', seconds: 30, wait: true },
  ])('the world changes by every rule: %j', (when) => {
    const file = two(alternation()), rule = go(when, { keeps: true })
    comesAndGoes(file, rule)
    comesAndGoes(file, { ...rule, spawn: 'door', transition: FADE })
    if (when.kind === 'zone') return // on grounds without a maze no way leads through the door
    const { worlds, records } = run(written(file, rule))
    expect(worlds.map(one => one.world)).toEqual(['A', 'B'])
    // The record of a session names the spawn point only if the animal was put on it
    expect(records.filter(record => record.type === 'world' && record.edge === 'switch')).toEqual([expect.not.objectContaining({ spawn: 'start' })])
  })
  it('the world of every trial changes, too', () => {
    const file = two(alternation())
    comesAndGoes(file, { kind: 'chance', worlds: ['A', 'B'], weights: null, spawn: null, keeps: true, transition: null })
    const blocks = [{ id: 'one', trials: 5, world: 'A' }, { id: 'two', trials: 5, world: 'B' }]
    file.task!.trials = { blocks: blocks.map(({ id, trials }) => ({ id, trials, params: { rule: 'either' } })) }
    const plan: Rule = { kind: 'blocks', blocks, spawn: null, keeps: true, transition: FADE }
    expect(readRules(written(file, plan)).map(found => found.rule)).toEqual([plan])
  })
})

describe('for every trial', () => {
  it('by chance, each world as often as it should', () => {
    const file = two(alternation())
    const even: Rule = { kind: 'chance', worlds: ['A', 'B'], weights: null, spawn: null, transition: null }
    const result = run(written(file, even))
    const count = (world: string) => result.trials.filter(trial => trial.world === world).length
    expect([count('A'), count('B')]).toEqual([55, 55])
    expect(worldsByTrial(result)).toMatch(/AB.*BA.*AB/)
    comesAndGoes(file, even)
    const uneven: Rule = { ...even, weights: [9, 1] }
    const rare = run(written(file, uneven)).trials.filter(trial => trial.world === 'B').length
    expect(rare).toBeGreaterThan(2)
    expect(rare).toBeLessThan(25)
    comesAndGoes(file, uneven)
  })
  it('by chance, and in no world more often in a row than asked for', () => {
    const file = two(alternation())
    const rule: Rule = { kind: 'chance', worlds: ['A', 'B'], weights: null, maxRun: 2, spawn: 'door', transition: null }
    const trials = worldsByTrial(run(written(file, rule)))
    expect(trials).toMatch(/^(?=.*AA)(?=.*BB)(?!.*(?:AAA|BBB))/)
    comesAndGoes(file, rule)
  })
  it('by chance, in another order in every session, unless the file has its own', () => {
    const even: Rule = { kind: 'chance', worlds: ['A', 'B'], weights: null, spawn: null, transition: null }
    expect(written(two(alternation()), even).task!.trials).toMatchObject({ seed: 5, seedPerSession: true })
    const { seed } = timed().task!.trials!, old = written(two(timed()), even)
    expect(old.task!.trials!.seed).toBe(seed)
    expect(old.task!.trials).not.toHaveProperty('seedPerSession')
  })
  it('in the order that it was, after a change of the rule', () => {
    const even: Rule = { kind: 'chance', worlds: ['A', 'B'], weights: null, spawn: null, transition: null }
    const file = written(two(alternation()), even), before = worldsByTrial(run(file))
    for (const seedPerSession of [true, undefined]) {
      if (seedPerSession === undefined) delete file.task!.trials!.seedPerSession
      replaceRule(draftOf(file), readRules(file)[0]!, { ...even, spawn: 'door' }, 77)
      expect(file.task!.trials!.seed).toBe(5)
      expect(file.task!.trials!.seedPerSession).toBe(seedPerSession)
      expect(worldsByTrial(run(file))).toBe(before)
    }
    // By another plan nothing is drawn: there is neither a seed to keep nor another one to draw
    file.task!.trials!.seedPerSession = true
    const blocks = [{ id: 'one', trials: 5, world: 'A' }, { id: 'two', trials: 5, world: 'B' }]
    replaceRule(draftOf(file), readRules(file)[0]!, { kind: 'blocks', blocks, spawn: null, transition: null }, 77)
    expect(Object.keys(file.task!.trials!)).toEqual(['blocks'])
  })
  it('in blocks, A-B-A', () => {
    const file = two(alternation())
    file.task!.trials = {
      blocks: [
        { id: 'one', trials: 5, params: { rule: 'either' } }, { id: 'two', trials: 3, params: { rule: 'alternate' } },
        { id: 'three', trials: 4, params: { rule: 'either' } },
      ]
    }
    const rule: Rule = {
      kind: 'blocks', blocks: [
        { id: 'one', trials: 5, world: 'A' }, { id: 'two', trials: 3, world: 'B' }, { id: 'three', trials: 4, world: 'A' },
      ], spawn: null, transition: { type: 'blank', duration: 1 },
    }
    const result = run(written(file, rule))
    expect(worldsByTrial(result)).toBe('AAAAABBBAAAA')
    expect(result.worlds.map(one => one.trial)).toEqual([1, 6, 9])
    comesAndGoes(file, rule)
  })
  it('makes the blocks if there are none', () => {
    const file = two(radial())
    const rule: Rule = {
      kind: 'blocks', blocks: [{ id: 'first', trials: 2, world: 'B' }, { id: 'second', trials: 2, world: 'A' }], spawn: null,
      transition: null,
    }
    const copy = written(file, rule)
    // Sessions begin in the world of the first block
    expect(copy.initialWorld).toBe('B')
    expect(worldsByTrial(run(copy))).toBe('BBAA')
    expect(readRules(copy).map(found => found.rule)).toEqual([rule])
  })
})

describe('several rules', () => {
  it('live together and can be changed and removed in any order', () => {
    const file = two(alternation())
    const rules = [
      go({ kind: 'trials', count: 6 }), go({ kind: 'time', seconds: 600, wait: true }),
      go({ kind: 'zone', zone: 'door', edge: 'enter' }), back({ kind: 'rewards', count: 5 }),
      back({ kind: 'row', count: 3, outcomes: ['correct'] }),
      back({ kind: 'last', count: 4, inLast: 9, outcomes: ['error'], among: null }),
    ]
    const copy = written(file, ...rules)
    sound(copy)
    const found = () => readRules(copy)
    expect(found().map(one => one.rule)).toEqual(expect.arrayContaining(rules))
    expect(found()).toHaveLength(6)
    const pick = (rule: Rule) => found().find(one => JSON.stringify(one.rule) === JSON.stringify(rule))!
    replaceRule(draftOf(copy), pick(rules[0]!), go({ kind: 'trials', count: 9 }))
    expect(found().map(one => one.rule)).toContainEqual(go({ kind: 'trials', count: 9 }))
    for (const rule of [rules[1]!, rules[4]!, go({ kind: 'trials', count: 9 }), rules[2]!, rules[5]!, rules[3]!]) {
      removeRule(draftOf(copy), pick(rule))
      sound(copy)
    }
    expect(copy).toEqual(file)
  })
  it('take nothing along that was there before them', () => {
    const file = two(alternation())
    file.task!.variables!.trialsHere = { initial: 0 }
    file.task!.stateMachine.states.choose!.entry!.push({ set: { trialsHere: { add: 1 } } })
    const copy = written(file, go({ kind: 'trials', count: 5 }))
    expect(Object.keys(copy.task!.variables!)).toEqual(['choice', 'lastChoice', 'trialsHere', 'trialsHere2'])
    comesAndGoes(file, go({ kind: 'trials', count: 5 }))
  })
  it('go as one if they are the same, also through a zone, whose transitions then switch twice', () => {
    for (const rule of [go({ kind: 'zone', zone: 'door', edge: 'enter' }), go({ kind: 'trials', count: 5 })]) {
      const file = two(alternation()), copy = written(file, rule, rule)
      const [found, ...others] = readRules(copy)
      expect([found!.rule, others]).toEqual([rule, []])
      removeRule(draftOf(copy), found!)
      expect(copy).toEqual(file)
    }
  })
  it('can be written again one after the other, as they were found before the first of them', () => {
    const rules = [go({ kind: 'trials', count: 5 }), back({ kind: 'trials', count: 3 }), go({ kind: 'time', seconds: 600, wait: true })]
    const file = written(two(alternation()), ...rules)
    for (const found of readRules(file)) replaceRule(draftOf(file), found, found.rule!)
    expect(readRules(file).map(found => found.rule)).toEqual(expect.arrayContaining(rules))
  })
  it('count what was added to the task after them once they are written again', () => {
    const file = written(two(alternation()), go({ kind: 'trials', count: 5 }))
    const states = file.task!.stateMachine.states
    states.choose!.on!['timer:late'] = [{ do: [{ trial: { end: 'late' } }], goto: 'betweenTrials' }]
    const [found] = readRules(file)
    expect(countsMiss(file, found!.rule!)).toBe(true)
    replaceRule(draftOf(file), found!, found!.rule!)
    expect(countsMiss(file, readRules(file)[0]!.rule!)).toBe(false)
    expect(states.choose!.on!['timer:late']![0]!.do).toEqual([{ trial: { end: 'late' } }, { set: { trialsHere: { add: 1 } } }])
  })
})

describe('switches that nobody wrote as a rule', () => {
  it('are found all the same, and said as they stand in the task', () => {
    const file = two(alternation())
    file.task!.stateMachine.states.judge!.always![0]!.do!.push({ switchWorld: 'B' })
    file.task!.stateMachine.states.choose!.exit = [{ switchWorld: { world: 'A', transition: { type: 'fade', duration: 2 } } }]
    const found = readRules(file)
    expect(found).toEqual([
      { rule: null, places: [{ state: 'choose', list: 'exit' }] },
      { rule: null, places: [{ state: 'judge', event: 'always', index: 0 }] },
    ])
    expect(found.map(one => textOf(foundPhrase(file, one)))).toEqual([
      'whenever the state choose is left, go to world A with a fade of 2 s',
      'in the state judge, at once if correct, reward 70 ms, end the trial correct, go to world B, go to betweenTrials',
    ])
  })
  /** The first transition of the state in which the animal runs, for the door of A. */
  const door = (...list: Transition[]) => {
    const file = two(alternation())
    file.task!.stateMachine.states.choose!.on!['enter:door'] = list
    return readRules(file).map(found => found.rule !== null)
  }
  it('are no rule where something else decides', () => {
    const switches: Transition = { do: [{ switchWorld: 'B' }] }
    const correct = { var: 'lastChoice', eq: 'left' } as const
    expect(door(switches)).toEqual([true])
    // With a condition of its own, or behind one that keeps the animal here
    expect(door({ if: correct, ...switches })).toEqual([false])
    expect(door({ if: correct, goto: 'judge' }, switches)).toEqual([false])
    // Whatever is taken, the world changes
    expect(door({ if: correct, ...switches }, switches)).toEqual([true])
  })
  it('are no rule where the condition says more than a rule can', () => {
    const file = written(two(alternation()), go({ kind: 'trials', count: 3 }))
    const [way] = file.task!.stateMachine.states.betweenTrials!.always!
    way!.if = { all: [{ param: 'world', eq: 'A', ne: { param: 'rule' } }, { var: 'trialsHere', ge: 3 }] }
    expect(readRules(file).map(found => found.rule)).toEqual([null])
  })
  it('are no rule for a plan if the world they compare with is another thing', () => {
    const file = two(alternation())
    nameWorlds(draftOf(file))
    file.task!.trials!.seed = 1
    file.task!.trials!.factors = { context: { balancedShuffle: ['A', 'B'] } }
    const always = (guard: GuardRef): Transition[] => [{ if: guard, do: [{ switchWorld: { world: { factor: 'context' } } }] }]
    const { choose } = file.task!.stateMachine.states
    choose!.always = always({ factor: 'context', ne: { param: 'world' } })
    expect(readRules(file).map(found => found.rule?.kind)).toEqual(['chance'])
    choose!.always = always({ factor: 'context', ne: 'A' })
    expect(readRules(file).map(found => found.rule)).toEqual([null])
  })
})

describe('what a task has', () => {
  it('is found in its actions, not in names that look like them', () => {
    const file = alternation()
    expect([startsTrials(file.task), hasTrials(file.task), givesRewards(file.task)]).toEqual([true, true, true])
    const { states } = file.task!.stateMachine
    for (const way of states.judge!.always!) way.do = [{ set: { choice: 'none' } }]
    states.reward = {}
    states.judge!.always![0]!.goto = 'reward'
    // Trials that start and never end have no outcome, but they are trials
    expect([startsTrials(file.task), hasTrials(file.task), givesRewards(file.task)]).toEqual([true, false, false])
    expect([startsTrials(undefined), hasTrials(undefined), givesRewards(undefined)]).toEqual([false, false, false])
  })
})

describe('the names of worlds', () => {
  it('are followed when a world gets another one', () => {
    const file = written(two(alternation()), go({ kind: 'trials', count: 5 }), {
      kind: 'chance', worlds: ['A', 'B'], weights: [1, 3], spawn: null, transition: null,
    })
    rename(draftOf(file), 'world:A', 'training')
    expect(misnamedWorlds(file)).toEqual([])
    expect(readRules(file).map(found => found.rule)).toEqual([
      { kind: 'chance', worlds: ['training', 'B'], weights: [1, 3], spawn: null, transition: null },
      { ...go({ kind: 'trials', count: 5 }), from: 'training' },
    ])
    sound(file)
  })
  it('are corrected in a world that was renamed in the text and in a copy of it, without losing either', () => {
    const file = written(two(alternation()), go({ kind: 'trials', count: 5 }))
    const { A, B } = file.worlds
    file.worlds = { first: A!, second: structuredClone(A!), B: B! }
    file.initialWorld = 'first'
    nameWorlds(draftOf(file))
    expect(Object.entries(file.worlds).map(([id, world]) => [id, world.taskParams])).toEqual([
      ['first', { world: 'first' }], ['second', { world: 'second' }], ['B', { world: 'B' }],
    ])
    expect(readRules(file).map(found => found.rule)).toEqual([{ ...go({ kind: 'trials', count: 5 }), from: 'first' }])
  })
  it('are missed in a copy, and corrected', () => {
    const file = written(two(alternation()), go({ kind: 'trials', count: 5 }))
    file.worlds.C = structuredClone(file.worlds.A!)
    expect(misnamedWorlds(file)).toEqual(['C'])
    nameWorlds(draftOf(file))
    expect(file.worlds.C.taskParams).toEqual({ world: 'C' })
    expect(misnamedWorlds(file)).toEqual([])
  })
  it('are not looked for in a parameter that says where to go next', () => {
    // As in a corridor that grows: the last world leads to itself
    const file = two(alternation())
    file.worlds.C = structuredClone(file.worlds.B!)
    for (const [id, next] of [['A', 'B'], ['B', 'C'], ['C', 'C']] as const) file.worlds[id]!.taskParams = { next }
    file.task!.stateMachine.states.judge!.exit = [{ switchWorld: { world: { param: 'next' } } }]
    expect([worldParameter(file), misnamedWorlds(file)]).toEqual([null, []])
    // A rule makes a parameter of its own and leaves that one alone
    writeRule(draftOf(file), go({ kind: 'trials', count: 5 }))
    expect(Object.values(file.worlds).map(world => world.taskParams)).toEqual([
      { next: 'B', world: 'A' }, { next: 'C', world: 'B' }, { next: 'C', world: 'C' },
    ])
    expect([worldParameter(file), misnamedWorlds(file)]).toEqual(['world', []])
  })
  it('can both change, and every kind of rule goes on as before', () => {
    const plan: Rule = { kind: 'chance', worlds: ['A', 'B'], weights: null, spawn: null, transition: null }
    const cases: Array<[ExperimentFile, Rule[]]> = [
      [two(alternation()), [go({ kind: 'trials', count: 5 }), back({ kind: 'rewards', count: 3 })]],
      [two(alternation()), [go({ kind: 'time', seconds: 60, wait: true }), back({ kind: 'time', seconds: 40, wait: false })]],
      [two(alternation()), [go({ kind: 'zone', zone: 'goalLeft', edge: 'enter' }), back({ kind: 'row', count: 2, outcomes: ['correct'] })]],
      [two(alternation()), [go({ kind: 'last', count: 3, inLast: 5, outcomes: ['correct'], among: null }), back({ kind: 'trials', count: 4 })]],
      [two(alternation()), [plan]],
    ]
    for (const [before, rules] of cases) {
      const file = written(before, ...rules)
      const trials = worldsByTrial(run(file))
      expect(new Set(trials)).toEqual(new Set('AB'))
      rename(draftOf(file), 'world:A', 'F')
      rename(draftOf(file), 'world:B', 'N')
      sound(file)
      expect(misnamedWorlds(file)).toEqual([])
      const named = JSON.parse(JSON.stringify(rules).replaceAll('"A"', '"F"').replaceAll('"B"', '"N"')) as Rule[]
      expect(readRules(file).map(found => found.rule)).toEqual(named)
      expect(worldsByTrial(run(file))).toBe(trials.replaceAll('A', 'F').replaceAll('B', 'N'))
    }
  })
  it('are corrected in the conditions, too, after a world got another one in the text', () => {
    const file = written(two(alternation()), go({ kind: 'trials', count: 5 }), back({ kind: 'trials', count: 3 }))
    file.worlds = { A: file.worlds.A!, dark: file.worlds.B! }
    expect(misnamedWorlds(file)).toEqual(['dark'])
    nameWorlds(draftOf(file))
    expect(readRules(file).map(found => found.rule)).toEqual([
      go({ kind: 'trials', count: 5 }, { to: 'dark' }), go({ kind: 'trials', count: 3 }, { from: 'dark', to: 'A' }),
    ])
    expect(worldsByTrial(run(file)).replaceAll('dark', 'D')).toMatch(/^AAAAADDDAAAAADDD/)
  })
})

describe('a rule in words', () => {
  it('is a sentence', () => {
    const said = (rule: Rule) => textOf(rulePhrase(rule))
    expect(said(go({ kind: 'trials', count: 20 }))).toBe('in A, after 20 trials, go to B')
    expect(said(go({ kind: 'zone', zone: 'door', edge: 'enter' }, { spawn: 'door', transition: { type: 'fade', duration: 1 } })))
      .toBe('in A, when the animal enters door, go to B at door with a fade of 1 s')
    expect(said(go({ kind: 'time', seconds: 90, wait: false }, { keeps: true }))).toBe('in A, after 90 s, go to B in the same place')
    expect(said({ kind: 'chance', worlds: ['A', 'B'], weights: null, spawn: null, keeps: true, transition: null }))
      .toBe('every trial in A or B, equally often, in the same place')
    expect(said(go({ kind: 'row', count: 5, outcomes: ['correct', 'late'] })))
      .toBe('in A, after 5 trials in a row that end with correct or late, go to B')
    expect(said(go({ kind: 'time', seconds: 600, wait: true }))).toBe('in A, after 10 min, once the trial is over, go to B')
    expect(said(go({ kind: 'time', seconds: 90, wait: false }))).toBe('in A, after 90 s, go to B')
    expect(said({ kind: 'chance', worlds: ['A', 'B'], weights: [1, 3], spawn: null, transition: null }))
      .toBe('by chance, 25\u00a0% of the trials in A, 75\u00a0% of the trials in B')
    expect(said({ kind: 'chance', worlds: ['A', 'B'], weights: null, spawn: null, transition: { type: 'fade', duration: 1 } }))
      .toBe('every trial in A or B, equally often, with a fade of 1 s')
    expect(said({ kind: 'chance', worlds: ['A', 'B'], weights: null, maxRun: 3, spawn: 'door', transition: null }))
      .toBe('every trial in A or B, equally often, at most 3 in a row, at door')
    expect(said({
      kind: 'blocks', blocks: [{ id: 'x', trials: 20, world: 'A' }, { id: 'y', trials: 1, world: 'B' }], spawn: null,
      transition: null,
    })).toBe('20 trials in A, 1 trial in B')
  })
  it('says what is missing for it', () => {
    const file = two(alternation())
    expect(ruleProblem(file, go({ kind: 'trials', count: 5 }, { to: 'A' }))).toBe('It would stay in the same world')
    expect(ruleProblem(file, back({ kind: 'zone', zone: 'door', edge: 'enter' }))).toBe('B has no zone door')
    expect(ruleProblem(
      { ...file, task: { stateMachine: { initial: 'run', states: { run: {} } } } }, go({ kind: 'trials', count: 5 })
    )).toBe('This task has no trials that end')
    expect(ruleProblem(file, { kind: 'chance', worlds: ['A', 'A'], weights: null, spawn: null, transition: null }))
      .toBe('Choose at least two worlds')
  })
})

it('a new rule leads to a world that no session comes to yet, if there is one', () => {
  const file = two(alternation())
  file.worlds.C = structuredClone(file.worlds.B!)
  const to = (...rules: Rule[]) => ['A', 'B', 'C'].map(from => likelyTarget(written(file, ...rules), from))
  const rule = (from: string, to: string): Rule => ({ kind: 'rule', from, to, when: { kind: 'trials', count: 20 }, spawn: null, transition: null })
  expect(to()).toEqual(['B', 'C', 'B'])
  // One stage after the other, and from the last one back
  expect(to(rule('A', 'B'))).toEqual(['C', 'C', 'A'])
  expect(to(rule('A', 'B'), rule('B', 'C'))).toEqual(['B', 'A', 'A'])
  expect(to({ kind: 'chance', worlds: ['A', 'C'], weights: null, spawn: null, transition: null })).toEqual(['B', 'A', 'B'])
})

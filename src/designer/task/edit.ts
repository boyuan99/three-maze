// Every change a person can make to a task, as functions on a draft of the experiment file (the drafts
// of src/designer/core/document.ts). As with the commands of the world (src/designer/core/commands.ts),
// a change leaves the file well-formed: names stay valid and unique, whatever refers to a renamed
// thing follows it, and what is empty is left out rather than written. Whether the task still makes
// sense is the checks' business.
//
// Removing something takes along what cannot stand without it: a state the transitions into it, a
// variable the assignments and comparisons of it. What went is returned, so that it can be said.
// Removing a guard takes nothing along: its condition is written out where its name stood.
import type {
  Action, Block, Button, End, ExperimentFile, Factor, Guard, GuardRef, Id, Operand, PlainVariable, Scalar, State, Task,
  Transition, TrialCount, Variable,
} from '../../experiment/types.ts'
import { lengthOf, startFor } from '../../experiment/timers.ts'
import { needsSeed } from '../../compiler/trials.ts'
import { ref } from '../core/refs.ts'
import { rename as renameThing } from '../core/commands.ts'
import { followSettings, letGo, renameFollowed } from '../core/edges.ts'
import { rekey } from '../core/mentions.ts'
import { freeId, idProblem } from '../core/tree.ts'
import type { Scope } from '../core/tree.ts'
import {
  actionLists, actionsAt, ALWAYS, allCompares, allFlows, comparisonsOf, factorValues, isButtonAt, isCompare, isSame,
  isTransitionAt, outcomeOf, outcomesOf, parametersOf, paramsGiven, readers, sourceOf, timerOf, timersOf, transitionList,
  trialCount,
} from './parts.ts'
import type { ActionList, ListAt, Source, TransitionAt } from './parts.ts'

/** What these functions need of a draft: the file. */
export type Draft = Pick<Scope, 'file'>

/** The kinds of things in a task that have a name to change. */
export type Named = 'state' | 'timer' | 'variable' | 'button' | 'guard' | 'parameter' | 'factor' | 'block' | 'outcome'

/** What else went when something was removed: how many of what. */
export interface Gone {
  transitions: number
  actions: number
  conditions: number
  /** Places where a value took the place of what was read there. */
  replaced: number
  /** That value, if it is the same everywhere. */
  value?: Scalar
  /** Places where a condition took the place of its name. */
  spelledOut?: number
  /** Transitions that have lost their whole condition: they are taken whenever their event comes. */
  bare?: number
  /** The state sessions begin in now, if it was the removed one. */
  initial?: Id
  /** Buttons that would have done nothing any more. */
  buttons?: number
  /** Sides of zones that stood where it said, and now stand still. */
  sides?: number
}
const nothingGone = (): Gone => ({ transitions: 0, actions: 0, conditions: 0, replaced: 0 })

const taskOf = ({ file }: Draft): Task => {
  if (!file.task) throw new Error('the experiment has no task')
  return file.task
}
const stateOf = (draft: Draft, id: Id): State => {
  const state = taskOf(draft).stateMachine.states[id]
  if (!state) throw new Error(`the task has no state ${JSON.stringify(id)}`)
  return state
}

/** The task of the file; a file without one gets a task with one state. */
export function ensureTask({ file }: Draft): Task {
  file.task ??= { stateMachine: { initial: 'run', states: { run: {} } } }
  return file.task
}

/** Puts a whole task in place of the one there, or takes it away. */
export function setTask({ file }: Draft, task: Task | null): void {
  if (task) file.task = structuredClone(task)
  else delete file.task
}

/** A record with a new entry right behind another one, or at the end. */
function insertAfter<T>(record: Record<Id, T>, id: Id, value: T, after?: Id): void {
  const entries = Object.entries(record)
  for (const key of Object.keys(record)) delete record[key]
  for (const [key, there] of entries) {
    record[key] = there
    if (key === after) record[id] = value
  }
  record[id] ??= value
}

// ---- names ----

/** The names of a kind that are taken. */
export function namesOf(file: ExperimentFile, kind: Named): Id[] {
  const { task } = file
  if (!task) return []
  switch (kind) {
    case 'state': return Object.keys(task.stateMachine.states)
    case 'timer': return timersOf(task).map(timer => timer.id)
    case 'variable': return Object.keys(task.variables ?? {})
    case 'button': return Object.keys(task.buttons ?? {})
    case 'guard': return Object.keys(task.guards ?? {})
    case 'parameter': return parametersOf({ task, worlds: file.worlds })
    case 'factor': return Object.keys(task.trials?.factors ?? {})
    case 'block': return (task.trials?.blocks ?? []).map(block => block.id)
    case 'outcome': return outcomesOf(task)
  }
}

/** A free name for something that has a value. The table of trials has all of them, and tells them apart by their names. */
const freeValueId = (file: ExperimentFile, wanted: Id): Id =>
  freeId(wanted, (['variable', 'parameter', 'factor'] as const).flatMap(kind => namesOf(file, kind)))

/** What people call a thing of the task: the file says guard where the page says condition. */
export const calledOf = (kind: Named): string => kind === 'guard' ? 'condition' : kind

/** Why something cannot have a name, or null if it can. `id`: the name it has now, for a new thing null. */
export function nameProblem(file: ExperimentFile, kind: Named, id: Id | null, to: string): string | null {
  const reason = idProblem(to)
  if (reason) return reason
  const same = namesOf(file, kind).find(name => name !== id && name.toLowerCase() === to.toLowerCase())
  // Two outcomes with one name are one outcome: that is how a person joins them
  if (same === undefined || kind === 'outcome') return null
  return same === to ? `There is a ${calledOf(kind)} ${to} already` : `Too much like the ${calledOf(kind)} ${same}`
}

/** Gives something another name, with every reference to it. */
export function rename(draft: Scope, kind: Named, from: Id, to: Id): ReturnType<typeof renameThing> {
  if (from === to) return
  const problem = nameProblem(draft.file, kind, from, to)
  if (problem) throw new Error(`${kind} ${from} cannot be named ${JSON.stringify(to)}: ${problem}`)
  const task = taskOf(draft)
  switch (kind) {
    case 'state': return renameThing(draft, ref('state', from), to)
    case 'timer': {
      for (const { action } of actionsOf(task)) {
        if (!('timer' in action)) continue
        if ('start' in action.timer && action.timer.start === from) action.timer.start = to
        if ('cancel' in action.timer && action.timer.cancel === from) action.timer.cancel = to
      }
      for (const { on } of Object.values(task.stateMachine.states)) if (on) rekey(on, `timer:${from}`, `timer:${to}`)
      return
    }
    case 'variable':
      rekey(task.variables!, from, to)
      for (const { action } of actionsOf(task)) if ('set' in action) rekey(action.set, from, to)
      renameFollowed(draft.file, from, to)
      return renameSource(task, { kind: 'var', id: from }, to)
    case 'button': return rekey(task.buttons!, from, to)
    case 'parameter':
      for (const values of paramsGiven({ task, worlds: draft.file.worlds })) rekey(values, from, to)
      return renameSource(task, { kind: 'param', id: from }, to)
    case 'factor':
      rekey(task.trials!.factors!, from, to)
      return renameSource(task, { kind: 'factor', id: from }, to)
    case 'guard':
      rekey(task.guards!, from, to)
      changeGuards(task, guard => guard === from ? to : guard)
      return
    case 'block':
      for (const block of task.trials?.blocks ?? []) if (block.id === from) block.id = to
      return
    case 'outcome':
      for (const { action } of actionsOf(task)) {
        if ('trial' in action && action.trial !== 'start' && action.trial.end === from) action.trial.end = to
      }
      changeCounted(task, outcomes => outcomes.map(id => id === from ? to : id))
  }
}

/**
 * Changes the outcomes that the variables name which count over the last trials. One that would have none left keeps
 * those it has: then the checks say what is missing.
 */
function changeCounted(task: Task, change: (outcomes: Id[]) => Id[]): void {
  const changed = (outcomes: Id[]) => {
    const left = [...new Set(change(outcomes))]
    return left.length ? left : outcomes
  }
  for (const variable of Object.values(task.variables ?? {})) {
    if (!('countOf' in variable)) continue
    if (typeof variable.countOf === 'string') variable.countOf = changed([variable.countOf])[0]!
    else variable.countOf = changed(variable.countOf)
    if (variable.among) variable.among = changed(variable.among)
  }
}

/**
 * Takes something out of a task: an outcome that no trial ends with any more is not counted any more, either. The trials
 * that count keep it if they would have none left but the good ones: with those alone ten of the last ten are always good,
 * and nothing would say so to somebody who puts the end of the trial back.
 */
function without<T>(task: Task, remove: () => T): T {
  const before = outcomesOf(task), result = remove(), left = outcomesOf(task)
  const lost = before.filter(id => !left.includes(id))
  if (!lost.length) return result
  const amongs = Object.keys(task.variables ?? {}).flatMap((id) => {
    const count = trialCount(task, id)
    return count?.among ? [{ count, among: count.among }] : []
  })
  changeCounted(task, outcomes => outcomes.filter(id => !lost.includes(id)))
  for (const { count, among } of amongs) {
    const hasOthers = (outcomes: Id[]) => outcomes.some(id => ![count.countOf].flat().includes(id))
    if (hasOthers(among) && !hasOthers(count.among!)) count.among = among
  }
  return result
}

/** Every action of a draft's task, to be changed in place. */
function* actionsOf(task: Task): Generator<{ action: Action, at: ListAt, index: number }> {
  for (const { at, actions } of actionLists(task)) for (const [index, action] of actions.entries()) yield { action, at, index }
}

/** What is read has another name now, wherever it is read, and in the table of trials. */
function renameSource(task: Task, source: Source, to: Id): void {
  const { kind, id } = source
  for (const reader of readers(task)) if (reader[kind] === id) reader[kind] = to
  if (isRecordedAs(task, source)) task.record!.perTrial = task.record!.perTrial!.map(name => name === id ? to : name)
}

/** Whether the table of trials means this source by its name: a variable goes before a factor there, and that before a parameter. */
function isRecordedAs({ record, variables = {}, trials }: Task, { kind, id }: Source): boolean {
  if (!record?.perTrial?.includes(id)) return false
  if (kind !== 'var' && Object.hasOwn(variables, id)) return false
  return kind !== 'param' || !Object.hasOwn(trials?.factors ?? {}, id)
}

// ---- conditions ----

/** Puts another guard, or none, in the place of each part of a guard, from the inside out. */
function mapGuard(guard: GuardRef, change: (part: GuardRef) => GuardRef | undefined): GuardRef | undefined {
  if (typeof guard === 'string' || isCompare(guard)) return change(guard)
  if ('not' in guard) {
    const inner = mapGuard(guard.not, change)
    return inner === undefined ? undefined : change({ not: inner })
  }
  const parts = 'all' in guard ? guard.all : guard.any
  const kept = parts.flatMap(part => mapGuard(part, change) ?? [])
  // One part that is left of several stands for the whole; an empty list would hold always, or never
  if (!kept.length && parts.length) return undefined
  if (kept.length === 1 && parts.length > 1) return kept[0]
  return change('all' in guard ? { all: kept } : { any: kept })
}

/**
 * Changes every guard of a task part by part; a named guard that loses its last part goes. Counts the parts
 * that went, and the transitions that have no condition any more.
 */
function changeGuards(task: Task, change: (part: GuardRef) => GuardRef | undefined): { conditions: number, bare: number } {
  let conditions = 0, bare = 0
  const counted = (part: GuardRef) => {
    const next = change(part)
    if (next === undefined) conditions++
    return next
  }
  for (const { transition } of allFlows(task)) {
    if (transition.if === undefined) continue
    const next = mapGuard(transition.if, counted)
    if (next !== undefined) transition.if = next
    else {
      delete transition.if
      bare++
    }
  }
  const empty: Id[] = []
  for (const [id, guard] of Object.entries(task.guards ?? {})) {
    const next = mapGuard(guard, counted)
    if (next === undefined) empty.push(id)
    else task.guards![id] = typeof next === 'string' ? { all: [next] } : next
  }
  for (const id of empty) {
    delete task.guards![id]
    bare += changeGuards(task, part => part === id ? undefined : part).bare
  }
  tidyTask(task)
  return { conditions, bare }
}

/** Leaves out collections that have become empty. */
function tidyTask(task: Task): void {
  if (task.guards && !Object.keys(task.guards).length) delete task.guards
  if (task.variables && !Object.keys(task.variables).length) delete task.variables
  if (task.buttons && !Object.keys(task.buttons).length) delete task.buttons
  if (task.trials) {
    const { trials } = task
    if (trials.factors && !Object.keys(trials.factors).length) delete trials.factors
    if (trials.blocks && !trials.blocks.length) delete trials.blocks
    for (const block of trials.blocks ?? []) if (block.params && !Object.keys(block.params).length) delete block.params
    if (!trials.factors && !trials.blocks) delete task.trials
  }
  if (task.end && !Object.keys(task.end).length) delete task.end
  if (task.record && !task.record.perTrial?.length) delete task.record
}

export function setCondition(draft: Draft, at: TransitionAt, guard: GuardRef | undefined): void {
  const transition = transitionAt(draft, at)
  if (guard === undefined) delete transition.if
  else transition.if = structuredClone(guard)
}

/** Adds a guard under a free name. */
export function addGuard(draft: Draft, guard: Guard, wanted: Id = 'condition'): Id {
  const task = taskOf(draft)
  task.guards ??= {}
  const id = freeId(wanted, Object.keys(task.guards))
  task.guards[id] = structuredClone(guard)
  return id
}

export function setGuard(draft: Draft, id: Id, guard: Guard): void {
  taskOf(draft).guards![id] = structuredClone(guard)
}

/** Gives the condition of a transition a name, so that others can use it too. */
export function nameCondition(draft: Draft, at: TransitionAt, wanted: Id): Id | null {
  const transition = transitionAt(draft, at)
  if (transition.if === undefined || typeof transition.if === 'string') return null
  const id = addGuard(draft, transition.if, wanted)
  transition.if = id
  return id
}

/** Removes a named guard; where it was used, its condition is written out. */
export function removeGuard(draft: Draft, id: Id): Gone {
  const task = taskOf(draft)
  const guard = task.guards?.[id]
  if (!guard) return nothingGone()
  let spelledOut = 0
  delete task.guards![id]
  changeGuards(task, (part) => {
    if (part !== id) return part
    spelledOut++
    return structuredClone(guard)
  })
  return { ...nothingGone(), spelledOut }
}

// ---- states ----

export function addState(draft: Draft, state: State = {}, wanted: Id = 'state', after?: Id): Id {
  const { states } = ensureTask(draft).stateMachine
  const id = freeId(wanted, Object.keys(states))
  insertAfter(states, id, structuredClone(state), after)
  return id
}

/** Copies a state with everything it does and where it leads; nothing leads to the copy yet. */
export const duplicateState = (draft: Draft, id: Id): Id => addState(draft, stateOf(draft, id), id, id)

export function setInitial(draft: Draft, id: Id): void {
  stateOf(draft, id)
  taskOf(draft).stateMachine.initial = id
}

/** Removes states with the transitions that lead to them; one state always stays. */
export function removeStates(draft: Draft, ids: readonly Id[]): Gone {
  const gone = nothingGone()
  const machine = taskOf(draft).stateMachine
  const going = new Set(ids.filter(id => Object.hasOwn(machine.states, id)))
  if (going.size >= Object.keys(machine.states).length) return gone
  // Where a session begins now: the first state that the removed one led to, if it can
  if (going.has(machine.initial)) {
    const next = allFlows(taskOf(draft))
      .find(({ at, transition }) => at.state === machine.initial && transition.goto !== undefined && !going.has(transition.goto))
    gone.initial = machine.initial = next?.transition.goto ?? Object.keys(machine.states).find(id => !going.has(id))!
  }
  without(taskOf(draft), () => {
    for (const id of going) delete machine.states[id]
    for (const id of Object.keys(machine.states)) {
      gone.transitions += filterFlows(machine.states[id]!, ({ goto }) => goto === undefined || !going.has(goto))
    }
  })
  return gone
}

/** Keeps the transitions of a state that pass a test; says how many went. */
function filterFlows(state: State, keep: (transition: Transition, event: string) => boolean): number {
  let gone = 0
  for (const event of [...Object.keys(state.on ?? {}), ALWAYS]) {
    const list = event === ALWAYS ? state.always : state.on?.[event]
    if (!list) continue
    const kept = list.filter(transition => keep(transition, event))
    gone += list.length - kept.length
    writeList(state, event, kept)
  }
  return gone
}

// ---- transitions ----

/** Puts a list of transitions in its place, or takes the place away when the list is empty. */
function writeList(state: State, event: string, list: Transition[]): void {
  if (event === ALWAYS) {
    if (list.length) state.always = list
    else delete state.always
    return
  }
  if (list.length) (state.on ??= {})[event] = list
  else if (state.on) {
    delete state.on[event]
    if (!Object.keys(state.on).length) delete state.on
  }
}

function transitionAt(draft: Draft, { state, event, index }: TransitionAt): Transition {
  const transition = transitionList(stateOf(draft, state), event)[index]
  if (!transition) throw new Error(`no transition ${index} for ${event} in ${state}`)
  return transition
}

/** Puts a transition where it can be taken: before one without a condition, which would always win. */
function insert(state: State, event: string, transition: Transition): number {
  const list = [...transitionList(state, event)]
  const last = list.at(-1)
  const index = transition.if !== undefined && last && last.if === undefined ? list.length - 1 : list.length
  list.splice(index, 0, transition)
  writeList(state, event, list)
  return index
}

export function addTransition(draft: Draft, from: Id, event: string, transition: Transition = {}): TransitionAt {
  return { state: from, event, index: insert(stateOf(draft, from), event, structuredClone(transition)) }
}

export function removeTransition(draft: Draft, { state, event, index }: TransitionAt): void {
  const there = stateOf(draft, state)
  without(taskOf(draft), () => writeList(there, event, transitionList(there, event).filter((_, i) => i !== index)))
}

/** Copies a transition right behind itself. */
export function duplicateTransition(draft: Draft, at: TransitionAt): TransitionAt {
  const copy = structuredClone(transitionAt(draft, at))
  const state = stateOf(draft, at.state)
  const list = [...transitionList(state, at.event)]
  list.splice(at.index + 1, 0, copy)
  writeList(state, at.event, list)
  return { ...at, index: at.index + 1 }
}

/** Lets a transition wait for another event. A lone one keeps its place in the order of the file. */
export function changeEvent(draft: Draft, at: TransitionAt, event: string): TransitionAt {
  if (event === at.event) return at
  const state = stateOf(draft, at.state)
  const transition = transitionAt(draft, at)
  if (event !== ALWAYS && at.event !== ALWAYS && transitionList(state, at.event).length === 1 && !state.on![event]) {
    rekey(state.on!, at.event, event)
    return { ...at, event }
  }
  removeTransition(draft, at)
  return { state: at.state, event, index: insert(state, event, transition) }
}

/** Lets all transitions of a state that wait for an event wait for another one. */
export function changeEventOfAll(draft: Draft, id: Id, from: string, to: string): void {
  if (from === to) return
  const state = stateOf(draft, id)
  if (from !== ALWAYS && to !== ALWAYS && !state.on?.[to]) {
    if (state.on?.[from]) rekey(state.on, from, to)
    return
  }
  const moved = [...transitionList(state, from)]
  writeList(state, from, [])
  for (const transition of moved) insert(state, to, transition)
}

/** Lets a transition start from another state. */
export function changeFrom(draft: Draft, at: TransitionAt, from: Id): TransitionAt {
  if (from === at.state) return at
  const transition = transitionAt(draft, at)
  removeTransition(draft, at)
  return { state: from, event: at.event, index: insert(stateOf(draft, from), at.event, transition) }
}

/** Puts a transition before or after others for the same event: the first whose condition holds is taken. */
export function moveTransition(draft: Draft, at: TransitionAt, index: number): TransitionAt {
  const state = stateOf(draft, at.state)
  const list = [...transitionList(state, at.event)]
  const [moved] = list.splice(at.index, 1)
  if (!moved) return at
  const to = Math.max(0, Math.min(index, list.length))
  list.splice(to, 0, moved)
  writeList(state, at.event, list)
  return { ...at, index: to }
}

/** The state a transition goes to; without one, the task stays where it is. */
export function setTarget(draft: Draft, at: TransitionAt, to: Id | undefined): void {
  const transition = transitionAt(draft, at)
  if (to === undefined) delete transition.goto
  else transition.goto = to
}

// ---- actions ----

/** Puts a list of actions in its place, or takes the place away when the list is empty; a button stays, and does nothing. */
export function writeActions(draft: Draft, at: ListAt, actions: Action[]): void {
  if (isButtonAt(at)) buttonOf(draft, at.button).do = actions
  else if (isTransitionAt(at)) {
    const transition = transitionAt(draft, at)
    if (actions.length) transition.do = actions
    else delete transition.do
  } else {
    const state = stateOf(draft, at.state)
    if (actions.length) state[at.list] = actions
    else delete state[at.list]
  }
}
const readActions = (draft: Draft, at: ListAt): Action[] => [...actionsAt(taskOf(draft), at)]

/** Adds an action, by default as the last one; says where it stands. */
export function addAction(draft: Draft, at: ListAt, action: Action, index?: number): number {
  const actions = readActions(draft, at)
  const to = Math.max(0, Math.min(index ?? actions.length, actions.length))
  actions.splice(to, 0, structuredClone(action))
  writeActions(draft, at, actions)
  return to
}

export function setAction(draft: Draft, at: ListAt, index: number, action: Action): void {
  const actions = readActions(draft, at), task = taskOf(draft)
  const [from, to] = [actions[index]!, action].map(outcomeOf)
  actions[index] = structuredClone(action)
  writeActions(draft, at, actions)
  // An outcome that no other end of a trial has gets another name by this: what counts it follows
  const isRenamed = typeof from === 'string' && typeof to === 'string' && !outcomesOf(task).includes(from)
  if (isRenamed) changeCounted(task, outcomes => outcomes.map(id => id === from ? to : id))
}

export function removeAction(draft: Draft, at: ListAt, index: number): void {
  without(taskOf(draft), () => writeActions(draft, at, readActions(draft, at).filter((_, i) => i !== index)))
}

/** Moves an action within its list or to another one; actions are done in order. */
export function moveAction(draft: Draft, from: ListAt, index: number, to: ListAt, toIndex: number): void {
  const actions = readActions(draft, from)
  const [moved] = actions.splice(index, 1)
  if (!moved) return
  writeActions(draft, from, actions)
  addAction(draft, to, moved, toIndex)
}

// ---- variables ----

export function addVariable(draft: Draft, variable: Variable, wanted: Id = 'variable'): Id {
  const task = ensureTask(draft)
  task.variables ??= {}
  const id = freeValueId(draft.file, wanted)
  task.variables[id] = structuredClone(variable)
  return id
}

/**
 * Changes a variable; its start value stays one of its values, and within the limits of its setting. Only a number can be
 * a setting, and none that every trial sets back: what is changed last decides. One that counts keeps a value from now on.
 */
export function setVariable(draft: Draft, id: Id, change: Partial<PlainVariable>): void {
  const { variables } = taskOf(draft), before = variables![id]!
  const { enum: values, initial, resetEachTrial, setting } = {
    ...'countOf' in before ? { initial: 0 } : before, ...structuredClone(change),
  } as PlainVariable
  const start = !values || values.includes(initial) ? initial : values[0] ?? initial
  const kept = typeof start === 'number' && !change.resetEachTrial ? setting : undefined
  // In the order in which the format describes a variable, whatever was changed last
  variables![id] = {
    ...values ? { enum: values } : {},
    initial: kept && !values ? Math.max(kept.min, Math.min(kept.max, start as number)) : start,
    ...resetEachTrial && !kept ? { resetEachTrial } : {}, ...kept ? { setting: kept } : {},
  }
  followSettings(draft.file)
}

/** Lets a variable count over the last trials: what it counts is among the trials that count. */
export function setCount(draft: Draft, id: Id, { countOf, inLast, among }: TrialCount): void {
  const outcomes = [countOf].flat()
  taskOf(draft).variables![id] = {
    countOf: outcomes.length === 1 ? outcomes[0]! : outcomes, inLast, ...among ? { among: [...new Set([...among, ...outcomes])] } : {},
  }
}

/** Writes another value wherever a value of a variable stands: in its list, its start, assignments and comparisons. */
export function renameValue(draft: Draft, id: Id, from: Scalar, to: Scalar): void {
  const task = taskOf(draft)
  const variable = task.variables![id] as PlainVariable
  if (variable.enum) variable.enum = variable.enum.map(value => value === from ? to : value)
  if (variable.initial === from) variable.initial = to
  followSettings(draft.file)
  for (const { action } of actionsOf(task)) if ('set' in action && action.set[id] === from) action.set[id] = to
  for (const compare of allCompares(task)) {
    if (!('var' in compare) || compare.var !== id) continue
    for (const { op, right } of comparisonsOf(compare)) if (right === from) compare[op] = to
  }
}

/** Takes a source out of a task: its comparisons go, and `value` stands where it was read. */
function removeSource(task: Task, source: Source, value: Scalar): Gone {
  const gone = nothingGone()
  const isIt = (operand: unknown) => isSame(sourceOf(operand), source)
  const swap = <T>(operand: T): T => {
    if (!isIt(operand)) return operand
    gone.replaced++
    return value as T
  }
  for (const { action } of actionsOf(task)) {
    if ('reward' in action) {
      const reward = action.reward as Record<string, Operand>
      for (const key of Object.keys(reward)) reward[key] = swap(reward[key]!)
    } else if ('timer' in action && 'start' in action.timer) {
      const { key, value: length } = lengthOf(action.timer)
      action.timer = startFor(action.timer.start, { key, value: swap(length) })
    } else if ('set' in action) {
      const set = action.set as Record<Id, unknown>
      for (const [id, entry] of Object.entries(set)) {
        if (typeof entry === 'object' && entry !== null && 'add' in entry) entry.add = swap(entry.add)
        else set[id] = swap(entry)
      }
    } else if ('switchWorld' in action && typeof action.switchWorld === 'object') {
      const to = action.switchWorld as { world: Operand }
      to.world = swap(to.world)
    }
  }
  const { conditions, bare } = changeGuards(task, (part) => {
    if (typeof part === 'string' || !isCompare(part)) return part
    if (isIt(part)) return undefined
    for (const { op, right } of comparisonsOf(part)) part[op] = swap(right)
    return part
  })
  if (isRecordedAs(task, source)) task.record!.perTrial = task.record!.perTrial!.filter(id => id !== source.id)
  tidyTask(task)
  return { ...gone, conditions, ...gone.replaced ? { value } : {}, ...bare ? { bare } : {} }
}

/** Removes a variable with its assignments and the comparisons of it. */
export function removeVariable(draft: Draft, id: Id): Gone {
  const task = taskOf(draft)
  const variable = task.variables?.[id]
  if (!variable) return nothingGone()
  let actions = 0
  const lists = [...actionLists(task)]
  for (const { at, actions: list } of lists) {
    writeActions(draft, at, list.flatMap((action): Action[] => {
      if (!('set' in action) || !Object.hasOwn(action.set, id)) return [action]
      actions++
      const { [id]: _gone, ...others } = action.set
      return Object.keys(others).length ? [{ set: others }] : []
    }))
  }
  delete task.variables![id]
  const sides = letGo(draft.file, id)
  return {
    ...removeSource(task, { kind: 'var', id }, 'countOf' in variable ? 0 : variable.initial), actions, ...idleGone(task, lists),
    ...sides ? { sides } : {},
  }
}

// ---- buttons ----

const buttonOf = (draft: Draft, id: Id): Button => {
  const button = taskOf(draft).buttons?.[id]
  if (!button) throw new Error(`the task has no button ${JSON.stringify(id)}`)
  return button
}

export function addButton(draft: Draft, button: Button, wanted: Id = 'button', after?: Id): Id {
  const task = ensureTask(draft)
  task.buttons ??= {}
  const id = freeId(wanted, Object.keys(task.buttons))
  insertAfter(task.buttons, id, structuredClone(button), after)
  return id
}

export const duplicateButton = (draft: Draft, id: Id): Id => addButton(draft, buttonOf(draft, id), id, id)

export function setLabel(draft: Draft, id: Id, label: string): void {
  buttonOf(draft, id).label = label
}

/** Nothing refers to a button, so nothing goes with it. */
export function removeButton(draft: Draft, id: Id): Gone {
  const task = taskOf(draft)
  without(task, () => { delete task.buttons?.[id] })
  tidyTask(task)
  return nothingGone()
}

/** Takes away the buttons that have nothing to do any more. `before`: the lists of actions that there were. */
function idleGone(task: Task, before: readonly ActionList[]): Pick<Gone, 'buttons'> {
  const idle = before.flatMap(({ at }) => isButtonAt(at) && !task.buttons![at.button]!.do.length ? [at.button] : [])
  for (const id of idle) delete task.buttons![id]
  tidyTask(task)
  return idle.length ? { buttons: idle.length } : {}
}

// ---- timers ----

/** Removes a timer: the actions that start and stop it, and the transitions that wait for it. */
export function removeTimer(draft: Draft, id: Id): Gone {
  const task = taskOf(draft)
  const gone = nothingGone(), lists = [...actionLists(task)]
  for (const { at, actions } of lists) {
    const kept = actions.filter(action => timerOf(action) !== id)
    gone.actions += actions.length - kept.length
    writeActions(draft, at, kept)
  }
  without(task, () => {
    for (const state of Object.values(task.stateMachine.states)) {
      gone.transitions += filterFlows(state, (_, event) => event !== `timer:${id}`)
    }
  })
  return { ...gone, ...idleGone(task, lists) }
}

// ---- trials ----

const trialsOf = (draft: Draft) => ensureTask(draft).trials ??= {}

/** How many trials a session has when nothing plans them (End.maxTrials), for the first block. */
const DEFAULT_TRIALS = 100

/**
 * Adds a block behind another one, or as the last. The first block takes over the number of trials
 * after which the session ended before, since a session with blocks ends with the last of them.
 */
export function addBlock(draft: Draft, block: Partial<Block> = {}, after?: Id): Id {
  const task = ensureTask(draft)
  const trials = trialsOf(draft)
  const first = !trials.blocks?.length
  const planned = task.end?.maxTrials
  if (first && planned !== undefined) delete task.end!.maxTrials
  trials.blocks ??= []
  const id = freeId(block.id ?? (first ? 'main' : 'block'), trials.blocks.map(b => b.id))
  const at = trials.blocks.findIndex(b => b.id === after)
  const params = block.params ?? trials.blocks[at < 0 ? trials.blocks.length - 1 : at]?.params
  const made: Block = {
    id, trials: block.trials ?? (first ? planned ?? DEFAULT_TRIALS : 20), ...params ? { params: structuredClone(params) } : {}
  }
  trials.blocks.splice(at < 0 ? trials.blocks.length : at + 1, 0, made)
  tidyTask(task)
  return id
}

export const duplicateBlock = (draft: Draft, id: Id): Id => addBlock(draft, blockOf(draft, id), id)

const blockOf = (draft: Draft, id: Id): Block => {
  const block = taskOf(draft).trials?.blocks?.find(b => b.id === id)
  if (!block) throw new Error(`no block ${JSON.stringify(id)}`)
  return block
}

export function setBlockTrials(draft: Draft, id: Id, trials: number): void {
  blockOf(draft, id).trials = Math.max(1, Math.round(trials))
}

export function moveBlock(draft: Draft, id: Id, index: number): void {
  const { blocks } = taskOf(draft).trials!
  const [block] = blocks!.splice(blocks!.findIndex(b => b.id === id), 1)
  blocks!.splice(Math.max(0, Math.min(index, blocks!.length)), 0, block!)
}

/** Removes a block; with the last one the parameters and factors have no trials to belong to, so what reads them gets a value. */
export function removeBlock(draft: Draft, id: Id): Gone {
  const task = taskOf(draft)
  const { blocks = [], factors = {} } = task.trials ?? {}
  const at = blocks.findIndex(block => block.id === id)
  if (at < 0) return nothingGone()
  if (blocks.length > 1) {
    blocks.splice(at, 1)
    return nothingGone()
  }
  const { trials } = blocks[0]!
  const gone = [
    ...Object.keys(blocks[0]!.params ?? {}).map(name => removeParameter(draft, name)),
    ...Object.keys(factors).map(name => removeFactor(draft, name))
  ]
  delete task.trials
  task.end = { ...task.end, maxTrials: task.end?.maxTrials ?? trials }
  return gone.reduce((sum, one) => ({
    transitions: 0, actions: sum.actions + one.actions, conditions: sum.conditions + one.conditions,
    replaced: sum.replaced + one.replaced, bare: (sum.bare ?? 0) + (one.bare ?? 0),
  }), nothingGone())
}

/** The blocks of the file; a file without any gets one. */
export function ensureBlocks(draft: Draft): Block[] {
  if (!ensureTask(draft).trials?.blocks?.length) addBlock(draft)
  return taskOf(draft).trials!.blocks!
}

/** Gives every block a parameter; a file without blocks gets one first. */
export function addParameter(draft: Draft, value: Scalar, wanted: Id = 'parameter'): Id {
  const blocks = ensureBlocks(draft), id = freeValueId(draft.file, wanted)
  for (const block of blocks) (block.params ??= {})[id] = value
  return id
}

export function setParameter(draft: Draft, block: Id, id: Id, value: Scalar): void {
  (blockOf(draft, block).params ??= {})[id] = value
}

/** Takes the value of a parameter out of a block: in its trials that of the world is read then. */
export function clearParameter(draft: Draft, block: Id, id: Id): void {
  delete blockOf(draft, block).params?.[id]
  tidyTask(taskOf(draft))
}

/**
 * Gives a parameter a value in a world: it is read there where the trial's block has none. Any world can be replaced,
 * but only the one being edited be changed in place (src/designer/core/document.ts).
 */
export function setWorldParameter({ file }: Draft, id: Id, name: Id, value: Scalar): void {
  const world = file.worlds[id]!
  file.worlds[id] = { ...world, taskParams: { ...world.taskParams, [name]: value } }
}

/** Removes a parameter from blocks and worlds; where it was read, the first value it had stands from now on. */
export function removeParameter(draft: Draft, id: Id): Gone {
  const task = taskOf(draft), given = paramsGiven({ task, worlds: draft.file.worlds })
  const value = given.find(values => Object.hasOwn(values, id))?.[id] ?? 0
  for (const values of given) delete values[id]
  for (const world of Object.values(draft.file.worlds)) {
    if (world.taskParams && !Object.keys(world.taskParams).length) delete world.taskParams
  }
  return removeSource(task, { kind: 'param', id }, value)
}

/** Adds a factor, a value drawn for every trial; there have to be blocks, and a seed to draw from. */
export function addFactor(draft: Draft, factor: Factor, seed: number, wanted: Id = 'factor'): Id {
  ensureBlocks(draft)
  const id = freeValueId(draft.file, wanted)
  trialsOf(draft).factors ??= {}
  setFactor(draft, id, factor, seed)
  return id
}

export function setFactor(draft: Draft, id: Id, factor: Factor, seed: number): void {
  const trials = trialsOf(draft)
  trials.factors![id] = structuredClone(factor)
  if (trials.seed !== undefined || !needsSeed(factor)) return
  // The first that draws anything. An animal is not to learn an order by heart because nobody has thought of that
  setSeed(draft, seed)
  if (trials.seedPerSession === undefined) setSeedPerSession(draft, true)
}

/** Removes a factor; where it was read, one of its values stands from now on: the first, or the middle of a range. */
export function removeFactor(draft: Draft, id: Id): Gone {
  const task = taskOf(draft)
  const factor = task.trials?.factors?.[id]
  if (!factor) return nothingGone()
  const what = factorValues(factor)
  const value = 'values' in what ? what.values[0] ?? 0 : (what.from + what.to) / 2
  delete task.trials!.factors![id]
  return removeSource(task, { kind: 'factor', id }, value)
}

export function setSeed(draft: Draft, seed: number): void {
  const { seed: _old, ...others } = trialsOf(draft)
  taskOf(draft).trials = { seed, ...others }
}

/** Whether every session draws a seed of its own; the one in the file is then for rehearsals. */
export function setSeedPerSession(draft: Draft, on: boolean): void {
  const { seed, seedPerSession: _old, ...others } = trialsOf(draft)
  taskOf(draft).trials = { ...seed === undefined ? {} : { seed }, ...on ? { seedPerSession: true } : {}, ...others }
}

/** Changes when a session ends; undefined takes a condition away. */
export function setEnd(draft: Draft, change: Partial<End>): void {
  const task = ensureTask(draft)
  const end: Record<string, unknown> = { ...task.end, ...change }
  for (const key of Object.keys(end)) if (end[key] === undefined) delete end[key]
  task.end = end as End
  tidyTask(task)
}

/** Whether a value is written into the trials table at the end of every trial. */
export function setRecorded(draft: Draft, id: Id, recorded: boolean): void {
  const task = taskOf(draft)
  const others = (task.record?.perTrial ?? []).filter(name => name !== id)
  task.record = { ...task.record, perTrial: recorded ? [...others, id] : others }
  tidyTask(task)
}

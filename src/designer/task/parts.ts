// The parts of a task and where each of them is used: what the Task workspace lists, draws and links.
// The file has states, variables, guards, blocks and factors under their names, but timers, events,
// trial outcomes and block parameters exist only where something uses them; here all of them can be
// asked for by name. Reading only: ./edit.ts changes a task.
//
// A transition has no name in the file, so it is spoken of by its place (TransitionAt). The place
// changes when transitions are added or reordered; whoever remembers one checks that it still exists.
import { pointer } from '../../experiment/diagnostics.ts'
import type {
  Action, Compare, Comparison, Factor, Guard, GuardRef, Id, Operand, Scalar, Setting, State, Task, Transition, TrialCount, World,
  WorldTransition,
} from '../../experiment/types.ts'
import { lengthOf } from '../../experiment/timers.ts'
import type { TimerLength } from '../../experiment/timers.ts'
import { COMPARISONS } from '../../experiment/types.ts'

/**
 * A task with the worlds it runs in: an experiment file that has a task. What a parameter can be
 * depends on both, since a world has values of its own for {param} (World.taskParams), and so does whether the
 * animal can enter a zone at all.
 */
export interface Tasked {
  task: Task
  worlds: Readonly<Record<Id, Pick<World, 'taskParams' | 'zones'>>>
}

/** The event of the transitions that wait for nothing (State.always); no event of the file is called so. */
export const ALWAYS = 'always'

export interface TransitionAt {
  state: Id
  /** 'enter:goalLeft', 'timer:iti', or ALWAYS. */
  event: string
  /** Its place among the state's transitions for that event: the first whose guard holds is taken. */
  index: number
}

/** A button that the operator can press, whatever state the task is in. */
export interface ButtonAt { button: Id }

/** Where a list of actions is written: what a state does when it is entered or left, a transition's `do`, or a button's. */
export type ListAt = { state: Id, list: 'entry' | 'exit' } | TransitionAt | ButtonAt

export const isTransitionAt = (at: ListAt): at is TransitionAt => 'event' in at
export const isButtonAt = (at: ListAt): at is ButtonAt => 'button' in at

/** One text for a place, as a key: 'run/enter:goalLeft/0', 'iti/entry', 'button:probes'. No state is called like the last. */
export const placeKey = (at: ListAt): string => isButtonAt(at) ? `button:${at.button}`
  : isTransitionAt(at) ? `${at.state}/${at.event}/${at.index}` : `${at.state}/${at.list}`

/** The place a key of placeKey() stands for. */
export function placeOfKey(key: string): ListAt {
  if (key.startsWith('button:')) return { button: key.slice('button:'.length) }
  const [state = '', second = '', index] = key.split('/')
  return index === undefined ? { state, list: second as 'entry' | 'exit' } : { state, event: second, index: Number(index) }
}

/**
 * How a transition stands among those for the same event: its guard's words depend on it. 'never': one before it has no
 * guard and is taken in any case.
 */
export type Rank = 'only' | 'first' | 'next' | 'otherwise' | 'never'

export interface Flow {
  at: TransitionAt
  transition: Transition
  rank: Rank
}

const rankOf = (list: readonly Transition[], index: number): Rank => {
  if (list.slice(0, index).some(before => before.if === undefined)) return 'never'
  if (index > 0) return list[index]!.if === undefined ? 'otherwise' : 'next'
  return list.length === 1 || list[0]!.if === undefined ? 'only' : 'first'
}

/** The events of a state in the order they are written, those that wait for something first. */
const eventsOf = (state: State): string[] => [...Object.keys(state.on ?? {}), ...(state.always ? [ALWAYS] : [])]

export const transitionList = (state: State | undefined, event: string): readonly Transition[] =>
  (event === ALWAYS ? state?.always : state?.on?.[event]) ?? []

/** The transitions of one state, in the order they are written. */
export function flowsOf(task: Task, id: Id): Flow[] {
  const state = task.stateMachine.states[id]
  if (!state) return []
  return eventsOf(state).flatMap((event) => {
    const list = transitionList(state, event)
    return list.map((transition, index) => ({ at: { state: id, event, index }, transition, rank: rankOf(list, index) }))
  })
}

/** Every transition of a task, state by state. */
export const allFlows = (task: Task): Flow[] => Object.keys(task.stateMachine.states).flatMap(id => flowsOf(task, id))

export const flowAt = (task: Task, at: TransitionAt): Flow | null => {
  const list = transitionList(task.stateMachine.states[at.state], at.event)
  const transition = list[at.index]
  return transition ? { at, transition, rank: rankOf(list, at.index) } : null
}

/** The JSON Pointer of the actions written at a place. */
export function pointerOfActions(at: ListAt): string {
  if (isButtonAt(at)) return pointer('task', 'buttons', at.button, 'do')
  const list = !isTransitionAt(at) ? [at.list] : [...at.event === ALWAYS ? [ALWAYS] : ['on', at.event], at.index, 'do']
  return pointer('task', 'stateMachine', 'states', at.state, ...list)
}

/** The actions written at a place; none for a place that does not exist. */
export function actionsAt(task: Task, at: ListAt): readonly Action[] {
  if (isButtonAt(at)) return task.buttons?.[at.button]?.do ?? []
  if (isTransitionAt(at)) return flowAt(task, at)?.transition.do ?? []
  return task.stateMachine.states[at.state]?.[at.list] ?? []
}

export interface ActionList {
  at: ListAt
  actions: readonly Action[]
}

/** Every list of actions of a task that is not empty. */
export function* actionLists(task: Task): Generator<ActionList> {
  for (const [id, state] of Object.entries(task.stateMachine.states)) {
    if (state.entry?.length) yield { at: { state: id, list: 'entry' }, actions: state.entry }
    for (const { at, transition } of flowsOf(task, id)) if (transition.do?.length) yield { at, actions: transition.do }
    if (state.exit?.length) yield { at: { state: id, list: 'exit' }, actions: state.exit }
  }
  for (const [id, button] of Object.entries(task.buttons ?? {})) if (button.do.length) yield { at: { button: id }, actions: button.do }
}

// ---- events ----

export type EventKind = 'enter' | 'exit' | 'timer' | 'world' | 'always'

/** 'enter:goalLeft' -> { kind: 'enter', name: 'goalLeft' }. */
export function parseEvent(event: string): { kind: EventKind, name: string } {
  const at = event.indexOf(':')
  return at < 0 ? { kind: 'always', name: '' } : { kind: event.slice(0, at) as EventKind, name: event.slice(at + 1) }
}

/** The transitions of a task by the event they wait for, in the order the events come up in the file. */
export function eventTable(task: Task): Map<string, Flow[]> {
  const table = new Map<string, Flow[]>()
  for (const flow of allFlows(task)) {
    if (flow.at.event === ALWAYS) continue
    const there = table.get(flow.at.event)
    if (there) there.push(flow)
    else table.set(flow.at.event, [flow])
  }
  return table
}

// ---- values ----

/** Where a value is read from. */
export type SourceKind = 'var' | 'param' | 'factor'
export interface Source {
  kind: SourceKind
  id: Id
}

/** What each of them is among the parts of a task. */
export const SOURCE_PARTS = { var: 'variable', param: 'parameter', factor: 'factor' } as const satisfies Record<SourceKind, PartKind>
const SOURCE_KINDS = Object.keys(SOURCE_PARTS) as SourceKind[]

/** What an operand, or the left side of a comparison, reads; null for a value written there. */
export function sourceOf(operand: unknown): Source | null {
  if (typeof operand !== 'object' || operand === null) return null
  for (const kind of SOURCE_KINDS) if (kind in operand) return { kind, id: (operand as Record<SourceKind, Id>)[kind] }
  return null
}

export const isSame = (a: Source | null, b: Source): boolean => a?.kind === b.kind && a.id === b.id

/** What one entry of a `set` action does to its variable: gives it a value, or adds to it. */
export function assignment(value: Extract<Action, { set: unknown }>['set'][Id]): { how: 'be' | 'add', operand: Operand } {
  return typeof value === 'object' && 'add' in value ? { how: 'add', operand: value.add } : { how: 'be', operand: value }
}

/** The world a switchWorld action goes to, where the animal stands there, and how. */
export interface Switch {
  world: Operand
  /** null: `start`. */
  spawn: Id | null
  /** It stays where it is; `spawn` is for when it has no room there. */
  keeps?: true
  /** null: at once. */
  transition: Exclude<WorldTransition, { type: 'cut' }> | null
}
export function switchOf(action: Action): Switch | null {
  if (!('switchWorld' in action)) return null
  const { switchWorld: to } = action
  if (typeof to === 'string') return { world: to, spawn: null, transition: null }
  return {
    world: to.world, spawn: to.spawn ?? null, ...to.keep === 'pose' ? { keeps: true as const } : {},
    transition: to.transition && to.transition.type !== 'cut' ? to.transition : null,
  }
}

/** The action for a switch, as short as the format allows. */
export function switchAction({ world, spawn, keeps, transition }: Switch): Action {
  const plain = typeof world === 'string' && (spawn === null || spawn === 'start') && !keeps && !transition
  if (plain) return { switchWorld: world }
  return {
    switchWorld: {
      world: world as Id, ...keeps ? { keep: 'pose' } : {}, ...spawn !== null && spawn !== 'start' ? { spawn } : {},
      ...transition ? { transition } : {}
    }
  }
}

/** The outcome with which an action ends the trial; null if it does not. */
export const outcomeOf = (action: Action): Id | null => 'trial' in action && action.trial !== 'start' ? action.trial.end : null

/** The timer an action starts or stops. */
export const timerOf = (action: Action): Id | null =>
  !('timer' in action) ? null : 'start' in action.timer ? action.timer.start : action.timer.cancel

/** The operands an action reads when it is carried out. */
function operandsOf(action: Action): Operand[] {
  if ('reward' in action) return Object.values(action.reward) as Operand[]
  if ('timer' in action) return 'start' in action.timer ? [lengthOf(action.timer).value] : []
  if ('set' in action) return Object.values(action.set).map(value => assignment(value).operand)
  const to = switchOf(action)
  return to ? [to.world] : []
}

/** The comparisons a Compare holds: usually one. */
export const comparisonsOf = (compare: Compare): Array<{ op: Comparison, right: Operand }> =>
  COMPARISONS.flatMap(op => compare[op] === undefined ? [] : [{ op, right: compare[op] as Operand }])

/** Every comparison inside a guard; the guards it names are not followed. */
export function* comparesIn(guard: GuardRef | undefined): Generator<Compare> {
  if (guard === undefined || typeof guard === 'string') return
  if ('all' in guard) for (const part of guard.all) yield* comparesIn(part)
  else if ('any' in guard) for (const part of guard.any) yield* comparesIn(part)
  else if ('not' in guard) yield* comparesIn(guard.not)
  else yield guard
}

/** Every comparison of a task: those of its transitions, then those of its named guards. */
export function* allCompares(task: Task): Generator<Compare> {
  for (const { transition } of allFlows(task)) yield* comparesIn(transition.if)
  for (const guard of Object.values(task.guards ?? {})) yield* comparesIn(guard)
}

/** What a comparison compares: on the left, and on the right. */
export const sidesOf = (compare: Compare): unknown[] => [compare, ...comparisonsOf(compare).map(({ right }) => right)]

/** An object that says where a value is read. */
type Reader = Partial<Record<SourceKind, Id>>
const isReader = (operand: unknown): operand is Reader => sourceOf(operand) !== null
/** Every such object of a task: operands of actions, and sides of comparisons. */
export function* readers(task: Task): Generator<Reader> {
  for (const { actions } of actionLists(task)) yield* actions.flatMap<unknown>(operandsOf).filter(isReader)
  for (const compare of allCompares(task)) yield* sidesOf(compare).filter(isReader)
}

/** The names of the guards that a guard refers to. */
function* guardsIn(guard: GuardRef | undefined): Generator<Id> {
  if (guard === undefined) return
  if (typeof guard === 'string') yield guard
  else if ('all' in guard) for (const part of guard.all) yield* guardsIn(part)
  else if ('any' in guard) for (const part of guard.any) yield* guardsIn(part)
  else if ('not' in guard) yield* guardsIn(guard.not)
}

// ---- uses ----

export type PartKind =
  | 'state' | 'timer' | 'variable' | 'button' | 'guard' | 'parameter' | 'factor' | 'outcome' | 'zone' | 'spawn' | 'world'

export type Where =
  | { in: 'action', at: ListAt, index: number }
  | { in: 'condition', at: TransitionAt }
  | { in: 'guard', id: Id }
  /** The event a transition waits for. */
  | { in: 'event', at: TransitionAt }
  /** The state a transition goes to. */
  | { in: 'goto', at: TransitionAt }

export interface Use {
  how: 'reads' | 'compares' | 'sets' | 'starts' | 'cancels' | 'waits' | 'goes' | 'names'
  where: Where
}

/** Everywhere a task uses the thing of that kind and name. */
export function usesOf(task: Task, kind: PartKind, id: Id): Use[] {
  const uses: Use[] = []
  const isIt = (operand: unknown) => {
    const source = sourceOf(operand)
    return source !== null && SOURCE_PARTS[source.kind] === kind && source.id === id
  }
  const inGuard = (guard: GuardRef | undefined, where: Where) => {
    for (const name of guardsIn(guard)) if (kind === 'guard' && name === id) uses.push({ how: 'names', where })
    for (const compare of comparesIn(guard)) {
      if (isIt(compare)) uses.push({ how: 'compares', where })
      for (const { right } of comparisonsOf(compare)) if (isIt(right)) uses.push({ how: 'reads', where })
    }
  }
  for (const { at, actions } of actionLists(task)) {
    actions.forEach((action, index) => {
      const where: Where = { in: 'action', at, index }
      const add = (how: Use['how']) => uses.push({ how, where })
      for (const operand of operandsOf(action)) if (isIt(operand)) add('reads')
      if (kind === 'variable' && 'set' in action && Object.hasOwn(action.set, id)) add('sets')
      if (kind === 'timer' && 'timer' in action) {
        if ('start' in action.timer && action.timer.start === id) add('starts')
        if ('cancel' in action.timer && action.timer.cancel === id) add('cancels')
      }
      if (kind === 'spawn' && 'teleport' in action && action.teleport === id) add('goes')
      if (kind === 'outcome' && 'trial' in action && action.trial !== 'start' && action.trial.end === id) add('names')
      const to = switchOf(action)
      if (kind === 'spawn' && to?.spawn === id) add('goes')
      if (kind === 'world' && to?.world === id) add('goes')
    })
  }
  for (const { at, transition } of allFlows(task)) {
    const event = parseEvent(at.event)
    if (event.name === id && (
      (kind === 'zone' && (event.kind === 'enter' || event.kind === 'exit')) || (kind === 'timer' && event.kind === 'timer')
    )) {
      uses.push({ how: 'waits', where: { in: 'event', at } })
    }
    if (kind === 'state' && transition.goto === id) uses.push({ how: 'goes', where: { in: 'goto', at } })
    inGuard(transition.if, { in: 'condition', at })
  }
  for (const [name, guard] of Object.entries(task.guards ?? {})) inGuard(guard, { in: 'guard', id: name })
  return uses
}

// ---- timers, outcomes, parameters ----

export interface TimerPart {
  id: Id
  /** How long it is started for, once for each place that starts it. */
  lengths: TimerLength[]
  waits: number
}

/** The timers of a task: whatever is started, stopped or waited for under a name. */
export function timersOf(task: Task): TimerPart[] {
  const timers = new Map<Id, TimerPart>()
  const timer = (id: Id) => {
    let there = timers.get(id)
    if (!there) timers.set(id, there = { id, lengths: [], waits: 0 })
    return there
  }
  for (const { actions } of actionLists(task)) {
    for (const action of actions) {
      if (!('timer' in action)) continue
      if ('start' in action.timer) timer(action.timer.start).lengths.push(lengthOf(action.timer))
      else timer(action.timer.cancel)
    }
  }
  for (const { at } of allFlows(task)) {
    const { kind, name } = parseEvent(at.event)
    if (kind === 'timer') timer(name).waits++
  }
  return [...timers.values()]
}

/** The outcomes a trial can end with, in the order they come up. */
export function outcomesOf(task: Task): Id[] {
  const outcomes = new Set<Id>()
  for (const { actions } of actionLists(task)) for (const id of actions.map(outcomeOf)) if (id !== null) outcomes.add(id)
  return [...outcomes]
}

/** What a variable counts over the last trials; null for one that keeps a value, and for none. */
export function trialCount({ variables = {} }: Task, id: Id): TrialCount | null {
  const variable = Object.hasOwn(variables, id) ? variables[id]! : null
  return variable && 'countOf' in variable ? variable : null
}

/** How a variable is offered to the operator; null for one that is not, and for none. */
export function settingOf({ variables = {} }: Task, id: Id): Setting | null {
  const variable = Object.hasOwn(variables, id) ? variables[id]! : null
  return variable && 'initial' in variable ? variable.setting ?? null : null
}

/** The values that each block and then each world gives to parameters. */
export const paramsGiven = ({ task, worlds }: Tasked): Array<Record<Id, Scalar>> => [
  ...(task.trials?.blocks ?? []).map(block => block.params), ...Object.values(worlds).map(world => world.taskParams),
].filter(given => given !== undefined)

/** The parameters: every name that some block or world gives a value, or that something reads. */
export function parametersOf(file: Tasked): Id[] {
  const names = new Set(paramsGiven(file).flatMap(given => Object.keys(given)))
  for (const { param } of readers(file.task)) if (param !== undefined) names.add(param)
  return [...names]
}

/**
 * Those that belong to the blocks: not one that only the worlds give, for a value in a block goes before that of the world,
 * and what tells the worlds apart would then be the same in all of them.
 */
export const blockParametersOf = (file: Tasked): Id[] => parametersOf(file).filter(id =>
  !!file.task.trials?.blocks?.some(block => block.params?.[id] !== undefined)
  || !Object.values(file.worlds).some(world => world.taskParams?.[id] !== undefined))

/** The values a factor can have, or the two ends of its range. */
export function factorValues(factor: Factor): { values: readonly Scalar[] } | { from: number, to: number } {
  if ('uniform' in factor) return { from: factor.uniform[0], to: factor.uniform[1] }
  return { values: 'choice' in factor ? factor.choice : factor.balancedShuffle }
}

export type ValueType = 'number' | 'text' | 'truth'

const TYPE: Record<string, ValueType> = { number: 'number', string: 'text', boolean: 'truth' }
export const typeOfValue = (value: Scalar): ValueType => TYPE[typeof value]!

/** What a source can be: its type, and its values if they are listed. */
export interface Range {
  type: ValueType | null
  values: readonly Scalar[] | null
}

export function rangeOf(file: Tasked, source: Source): Range {
  const { task } = file
  const listed = (values: readonly Scalar[]): Range => {
    const types = new Set(values.map(typeOfValue))
    return { type: types.size === 1 ? [...types][0]! : null, values: [...new Set(values)] }
  }
  if (source.kind === 'var') {
    const variable = task.variables?.[source.id]
    if (!variable) return { type: null, values: null }
    if ('countOf' in variable) return { type: 'number', values: null }
    return variable.enum ? listed(variable.enum) : { type: typeOfValue(variable.initial), values: null }
  }
  if (source.kind === 'factor') {
    const factor = task.trials?.factors?.[source.id]
    if (!factor) return { type: null, values: null }
    const what = factorValues(factor)
    return 'values' in what ? listed(what.values) : { type: 'number', values: null }
  }
  const values = paramsGiven(file).flatMap(given => Object.hasOwn(given, source.id) ? [given[source.id]!] : [])
  // A parameter can get any value in the next block: the list says what is there, for a menu
  return values.length ? listed(values) : { type: null, values: null }
}

/**
 * The values a variable can hold: those of its list or, without one, what it starts with and what it is set to;
 * null for one that is counted up or down, or set to something nobody knows before the session.
 */
export function valuesHeld(file: Tasked, id: Id, asked: readonly Id[] = []): readonly Scalar[] | null {
  const variable = file.task.variables?.[id]
  if (!variable || 'countOf' in variable || asked.includes(id)) return null
  if (variable.enum) return variable.enum
  const values: Scalar[] = [variable.initial]
  for (const { actions } of actionLists(file.task)) {
    for (const action of actions) {
      if (!('set' in action) || !Object.hasOwn(action.set, id)) continue
      const { how, operand } = assignment(action.set[id]!)
      const source = sourceOf(operand)
      const given = !source ? [operand as Scalar] : source.kind === 'var' ? valuesHeld(file, source.id, [...asked, id])
        : rangeOf(file, source).values
      if (how === 'add' || !given) return null
      values.push(...given)
    }
  }
  return [...new Set(values)]
}

/** The words a parameter can be: those it is in some block or world, and those the conditions compare it with. */
export function wordsOf(file: Tasked, id: Id): string[] {
  const { task } = file
  const isIt = (operand: unknown) => isSame(sourceOf(operand), { kind: 'param', id })
  const known = (operand: unknown): readonly unknown[] => {
    const source = sourceOf(operand)
    return source ? rangeOf(file, source).values ?? [] : [operand]
  }
  const compares = [...Object.values(task.guards ?? {}), ...allFlows(task).map(flow => flow.transition.if)]
    .flatMap(guard => [...comparesIn(guard)])
  const asked = compares.flatMap(compare => comparisonsOf(compare).flatMap(
    ({ right }) => isIt(compare) ? known(right) : isIt(right) ? known(compare) : []
  ))
  return [...new Set([...known({ param: id }), ...asked])].filter(value => typeof value === 'string')
}

/** Whether a guard is one comparison, a name, or built of others. */
export const isCompare = (guard: GuardRef): guard is Compare =>
  typeof guard === 'object' && !('all' in guard) && !('any' in guard) && !('not' in guard)

/** A guard with the guards it names written out, as far as they exist and do not go round in a circle. */
export function writtenOut(task: Task, guard: GuardRef, seen: readonly Id[] = []): GuardRef {
  if (typeof guard === 'string') {
    const named = task.guards && Object.hasOwn(task.guards, guard) && !seen.includes(guard) ? task.guards[guard] : null
    return named ? writtenOut(task, named, [...seen, guard]) : guard
  }
  const all = (parts: readonly GuardRef[]) => parts.map(part => writtenOut(task, part, seen))
  if ('all' in guard) return { all: all(guard.all) }
  if ('any' in guard) return { any: all(guard.any) }
  if ('not' in guard) return { not: writtenOut(task, guard.not, seen) }
  return structuredClone(guard as Guard)
}

// Where the task of an experiment names the things of its worlds: zones in the events it waits for,
// spawn points in teleports and switches, worlds in switches and in the values a switch reads. All
// worlds share the task, so a name in it means the thing of that name in whichever world is the
// current one (ADR-0005, amendment of 2026-12-24): three worlds with a zone `goal` share the handler
// of `enter:goal`. A new name for such a thing is therefore given in all of them, or the experiment
// would no longer do what it did.
import { COMPARISONS } from '../../experiment/types.ts'
import type { Action, Compare, ExperimentFile, GuardRef, Id, Operand, State, Task, Transition } from '../../experiment/types.ts'

const statesOf = (task: Task | undefined): State[] => Object.values(task?.stateMachine.states ?? {})

/** Every transition of a task, those that wait for nothing included. */
export function* transitions(task: Task | undefined): Generator<Transition> {
  for (const { on = {}, always = [] } of statesOf(task)) for (const list of [...Object.values(on), always]) yield* list
}

/** Every action of a task: on entry, on exit, those of its transitions and those of its buttons. */
function* actionsOf(task: Task | undefined): Generator<Action> {
  for (const { entry = [], exit = [] } of statesOf(task)) yield* [...entry, ...exit]
  for (const { do: actions = [] } of transitions(task)) yield* actions
  for (const button of Object.values(task?.buttons ?? {})) yield* button.do
}
/** A switch that says more than the name of the world. */
const switchIn = (action: Action) => 'switchWorld' in action && typeof action.switchWorld === 'object' ? action.switchWorld : null

/** The comparisons of a condition; those of the conditions it uses by their names, each once, if `named` has them. */
function* comparisonsIn(guard: GuardRef | undefined, named: Task['guards'] = {}, seen = new Set<Id>()): Generator<Compare> {
  if (guard === undefined) return
  if (typeof guard === 'string') {
    if (seen.has(guard) || !Object.hasOwn(named, guard)) return
    seen.add(guard)
    yield* comparisonsIn(named[guard], named, seen)
  } else if ('all' in guard) for (const part of guard.all) yield* comparisonsIn(part, named, seen)
  else if ('any' in guard) for (const part of guard.any) yield* comparisonsIn(part, named, seen)
  else if ('not' in guard) yield* comparisonsIn(guard.not, named, seen)
  else yield guard
}

/** Every comparison of a task, in its named conditions and in its transitions. */
function* comparisons(task: Task | undefined): Generator<Compare> {
  for (const guard of Object.values(task?.guards ?? {})) yield* comparisonsIn(guard)
  for (const { if: guard } of transitions(task)) yield* comparisonsIn(guard)
}

export type SharedKind = 'zone' | 'spawn'

/** Whether the task names a zone or a spawn point. */
export function isNamed({ task }: ExperimentFile, kind: SharedKind, id: Id): boolean {
  if (kind === 'zone') {
    return statesOf(task).some(({ on = {} }) => Object.hasOwn(on, `enter:${id}`) || Object.hasOwn(on, `exit:${id}`))
  }
  return [...actionsOf(task)].some(action => ('teleport' in action && action.teleport === id) || switchIn(action)?.spawn === id)
}

/** The other worlds whose zone or spawn point of this name the task means as well. */
export const sharedWith = (file: ExperimentFile, world: Id, kind: SharedKind, id: Id): Id[] => !isNamed(file, kind, id) ? []
  : Object.keys(file.worlds).filter(other => other !== world && Object.hasOwn(file.worlds[other]![`${kind}s`] ?? {}, id))

/** A record with one key renamed, in its old place. */
export function rekey<T>(record: Record<Id, T>, from: Id, to: Id): void {
  if (!Object.hasOwn(record, from)) return
  const entries = Object.entries(record)
  for (const key of Object.keys(record)) delete record[key]
  for (const [key, value] of entries) record[key === from ? to : key] = value
}

/** The task's names of a zone or a spawn point follow a new name. */
export function renameMentions({ task }: ExperimentFile, kind: SharedKind, from: Id, to: Id): void {
  if (kind === 'zone') {
    for (const { on } of statesOf(task)) {
      for (const edge of ['enter', 'exit']) if (on) rekey(on, `${edge}:${from}`, `${edge}:${to}`)
    }
    return
  }
  for (const action of actionsOf(task)) {
    if ('teleport' in action && action.teleport === from) action.teleport = to
    const there = switchIn(action)
    if (there?.spawn === from) there.spawn = to
  }
}

// ---- worlds ----

const SOURCES = ['var', 'param', 'factor'] as const

/** What an operand is read from: 'factor:context'; null for a value. */
function keyOf(operand: Operand | Compare | undefined): string | null {
  if (typeof operand !== 'object') return null
  const kind = SOURCES.find(name => name in operand)
  return kind ? `${kind}:${(operand as Record<string, unknown>)[kind] as string}` : null
}
/** Everything that is read in a comparison, on both of its sides. */
const readIn = (compare: Compare): string[] =>
  [compare, ...COMPARISONS.map(operator => compare[operator])].flatMap(operand => keyOf(operand) ?? [])

/** What switches read the world from that they lead to. */
const readBySwitches = (task: Task | undefined): Set<string> =>
  new Set([...actionsOf(task)].flatMap(action => keyOf(switchIn(action)?.world) ?? []))

/**
 * The parameters in which every world has its own name, so that a condition can ask which world it is. The rules that
 * switch worlds write one and call it `world` (src/designer/task/rules.ts). One that is called otherwise is taken for it
 * only if a switch depends on it: elsewhere the same word can mean something else, as in a world `left` with `side: left`.
 */
export function ownNames({ worlds, task }: ExperimentFile): Id[] {
  const asked = new Set(['param:world'])
  for (const { if: guard, do: actions = [] } of transitions(task)) {
    if (!actions.some(action => 'switchWorld' in action)) continue
    for (const compare of comparisonsIn(guard, task?.guards)) for (const key of readIn(compare)) asked.add(key)
  }
  // One that says where to go next is none, though the last world may lead to itself
  const targets = readBySwitches(task)
  const all = Object.entries(worlds)
  return [...new Set(all.flatMap(([, { taskParams = {} }]) => Object.keys(taskParams)))].filter(name =>
    asked.has(`param:${name}`) && !targets.has(`param:${name}`)
    && all.every(([id, { taskParams = {} }]) => !Object.hasOwn(taskParams, name) || taskParams[name] === id))
}

/**
 * What names a world in a task: what its switches read, the worlds' own names, and whatever gives one of these its value,
 * takes it from there or is compared with it. A name has to change in all of them or in none.
 */
function worldSources(file: ExperimentFile): Set<string> {
  const found = new Set([...readBySwitches(file.task), ...ownNames(file).map(name => `param:${name}`)])
  const together = [...comparisons(file.task)].map(readIn)
  for (const action of actionsOf(file.task)) {
    if (!('set' in action)) continue
    for (const [variable, value] of Object.entries(action.set)) {
      const key = typeof value === 'object' && 'add' in value ? null : keyOf(value)
      if (key) together.push([`var:${variable}`, key])
    }
  }
  for (let before = -1; before !== found.size;) {
    before = found.size
    for (const keys of together) if (keys.some(key => found.has(key))) for (const key of keys) found.add(key)
  }
  return found
}

/**
 * The names of a world in the task and in the worlds' own parameters follow a new one: in switches, in the values that
 * these are read from, and in the conditions that ask for them. To be called before the world itself has its new name.
 */
export function renameWorldMentions(file: ExperimentFile, from: Id, to: Id): void {
  const { task } = file
  const sources = worldSources(file)
  const swap = <T>(value: T): T => value === from ? to as T : value
  const swapIn = <T>(list: T[]) => { list.forEach((value, i) => { list[i] = swap(value) }) }
  for (const action of actionsOf(task)) {
    if ('switchWorld' in action) {
      if (typeof action.switchWorld === 'string') action.switchWorld = swap(action.switchWorld)
      else action.switchWorld.world = swap(action.switchWorld.world)
    } else if ('set' in action) {
      for (const variable of Object.keys(action.set)) if (sources.has(`var:${variable}`)) action.set[variable] = swap(action.set[variable]!)
    }
  }
  for (const [name, variable] of Object.entries(task?.variables ?? {})) {
    if (!sources.has(`var:${name}`) || 'countOf' in variable) continue
    variable.initial = swap(variable.initial)
    if (variable.enum) swapIn(variable.enum)
  }
  for (const [name, factor] of Object.entries(task?.trials?.factors ?? {})) {
    if (!sources.has(`factor:${name}`)) continue
    if ('choice' in factor) swapIn(factor.choice)
    if ('balancedShuffle' in factor) swapIn(factor.balancedShuffle)
  }
  const params = [...(task?.trials?.blocks ?? []).map(block => block.params), ...Object.values(file.worlds).map(world => world.taskParams)]
  for (const values of params) {
    for (const name of Object.keys(values ?? {})) if (sources.has(`param:${name}`)) values![name] = swap(values![name]!)
  }
  for (const compare of comparisons(task)) {
    if (!readIn(compare).some(key => sources.has(key))) continue
    for (const operator of COMPARISONS) if (compare[operator] !== undefined) compare[operator] = swap(compare[operator])
  }
}

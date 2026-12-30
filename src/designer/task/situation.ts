// Where the animal is while a task is in each of its states: in which world, at which spawn point or in
// which zone, and whether it sees anything. The file does not say it; it follows from the transitions
// that lead there. So this walks through the task from its first state along every transition that can
// be taken, does what the actions do to the animal, and notes how each state is first met in each
// world. A button can be pressed wherever the task waits, and take the animal to another world, too. The
// drawing shows a picture of it, and says in which worlds a state can be.
//
// Conditions are not decided, since they depend on what the animal does; only those on the values of a
// world itself (its taskParams) are, because they tell one world from another.
//
// On the way it comes to every switch that keeps the animal's place, and knows where the animal is then
// (staysOf): ./stays.ts asks whether the other world has room for it there.
import { COMPARE } from '../../experiment/compare.ts'
import type { Action, Compare, ExperimentFile, GuardRef, Id, Operand, Scalar, State } from '../../experiment/types.ts'
import { ALWAYS, comparisonsOf, flowsOf, isCompare, parseEvent, pointerOfActions, rangeOf, sourceOf, switchOf } from './parts.ts'
import type { Flow, ListAt } from './parts.ts'

/** Where the animal is for certain: on a spawn point, or in the sample in which it has crossed the border of a zone. */
export type Spot = { spawn: Id } | { zone: Id, edge: 'enter' | 'exit' }

export interface Situation {
  world: Id
  /** Where the animal was put, or which zone it has just entered or left. */
  place: { kind: 'spawn' | 'zone', id: Id }
  /** The world whose spawn point or zone that is, if the world has changed around the animal since. */
  placeIn?: Id
  /** Null: it has had time to run anywhere since. */
  spot: Spot | null
  /** Where it came from by itself, for a zone: the way it looks follows from that. */
  from: { kind: 'spawn' | 'zone', id: Id } | null
  blank: boolean
  frozen: boolean
}

/** How a state is met: first of all, and in every world it can be in. */
export type Situations = Map<Id, Map<Id, Situation>>

/** A switch that keeps the animal's place, as the task comes to it. */
export interface Stay {
  /** JSON Pointer of the action. */
  at: string
  from: Id
  to: Id
  /** Where it goes without room there. */
  spawn: Id
  /** Where it is; null: anywhere in the world it comes from. */
  spot: Spot | null
  /** The world whose spawn point or zone that is, if the world has changed around the animal since. */
  spotIn?: Id
}

type Values = Readonly<Record<Id, Scalar>>

/**
 * Whether a guard holds in a world, as far as the world alone decides it; null if it does not. `variables`: values of
 * the task that are known besides, by the names of the variables.
 */
export function holdsIn(
  file: ExperimentFile, guard: GuardRef | undefined, world: Id, variables: Values = {}, seen: readonly Id[] = []
): boolean | null {
  if (guard === undefined) return true
  if (typeof guard === 'string') {
    const named = file.task?.guards?.[guard]
    return named && !seen.includes(guard) ? holdsIn(file, named, world, variables, [...seen, guard]) : null
  }
  if ('all' in guard) {
    const parts = guard.all.map(part => holdsIn(file, part, world, variables, seen))
    return parts.includes(false) ? false : parts.every(part => part === true) ? true : null
  }
  if ('any' in guard) {
    const parts = guard.any.map(part => holdsIn(file, part, world, variables, seen))
    return parts.includes(true) ? true : parts.every(part => part === false) ? false : null
  }
  if ('not' in guard) {
    const inner = holdsIn(file, guard.not, world, variables, seen)
    return inner === null ? null : !inner
  }
  return isCompare(guard) ? compareIn(file, guard, world, variables) : null
}

/** What a parameter is in a world, as far as the world alone decides it; null if it does not. */
function valueIn(file: ExperimentFile, id: Id, world: Id): Scalar | null {
  const values = file.worlds[world]?.taskParams ?? {}
  // A block's parameter of the same name goes before the world's
  const planned = file.task?.trials?.blocks?.some(block => block.params && Object.hasOwn(block.params, id))
  return !planned && Object.hasOwn(values, id) ? values[id]! : null
}

function compareIn(file: ExperimentFile, compare: Compare, world: Id, variables: Values): boolean | null {
  const known = (operand: unknown): Scalar | null => {
    const source = sourceOf(operand)
    if (!source) return operand as Scalar
    if (source.kind === 'var') return Object.hasOwn(variables, source.id) ? variables[source.id]! : null
    return source.kind === 'param' ? valueIn(file, source.id, world) : null
  }
  const left = known(compare)
  if (left === null) return null
  const parts = comparisonsOf(compare).map(({ op, right }) => {
    const value = known(right)
    return value === null ? null : COMPARE[op](left, value)
  })
  return parts.includes(false) ? false : parts.every(part => part === true) ? true : null
}

/** The worlds an operand can name, wherever it is read or `here`, in one world. */
export function worldsNamed(file: ExperimentFile, world: Operand, here?: Id): Id[] {
  const names = Object.keys(file.worlds)
  const source = sourceOf(world)
  if (!source) return typeof world === 'string' && names.includes(world) ? [world] : []
  const own = source.kind === 'param' && here !== undefined ? valueIn(file, source.id, here) : null
  if (typeof own === 'string' && names.includes(own)) return [own]
  const { values } = file.task ? rangeOf({ task: file.task, worlds: file.worlds }, source) : { values: null }
  const listed = (values ?? names).filter((value): value is Id => typeof value === 'string' && names.includes(value))
  return listed.length ? listed : names
}

/** What a list of actions makes of a situation; more than one if a value decides the world. `stays`: gets the switches of it that keep the place. */
function after(file: ExperimentFile, at: ListAt, actions: readonly Action[], start: Situation, stays: Stay[]): Situation[] {
  let list = [start]
  actions.forEach((action, index) => {
    list = list.flatMap((now): Situation[] => {
      const put = (spawn: Id) => ({ place: { kind: 'spawn' as const, id: spawn }, placeIn: undefined, spot: { spawn }, from: null })
      if ('teleport' in action) return [{ ...now, ...put(action.teleport) }]
      if ('display' in action) return [{ ...now, blank: action.display === 'blank' }]
      if ('freeze' in action) return [{ ...now, frozen: action.freeze }]
      const to = switchOf(action)
      if (!to) return [now]
      const spawn = to.spawn ?? 'start', worlds = worldsNamed(file, to.world, now.world)
      if (!to.keeps) return worlds.map(world => ({ ...now, world, ...put(spawn) }))
      return worlds.map((world) => {
        if (world !== now.world) {
          stays.push({ at: `${pointerOfActions(at)}/${index}`, from: now.world, to: world, spawn, spot: now.spot, spotIn: now.spot ? now.placeIn : undefined })
        }
        return { ...now, world, placeIn: now.placeIn ?? now.world }
      })
    })
  })
  return list
}

/** Whether what a transition waits for can happen there. */
function canHappen(file: ExperimentFile, { at, transition }: Flow, now: Situation): boolean {
  const { kind, name } = parseEvent(at.event)
  if ((kind === 'enter' || kind === 'exit') && !Object.hasOwn(file.worlds[now.world]?.zones ?? {}, name)) {
    // A zone that is nowhere is a mistake the checks report; the state behind it can still be drawn
    if (Object.values(file.worlds).some(world => Object.hasOwn(world.zones ?? {}, name))) return false
  }
  return holdsIn(file, transition.if, now.world) !== false
}

/** Goes through the task once. A state is gone on from once in every world, spot and freeze in which it is met. */
function goThrough(file: ExperimentFile): { found: Situations, stays: Stay[] } {
  const found: Situations = new Map(), stays: Stay[] = [], met = new Set<string>()
  const { task } = file
  if (!task) return { found, stays }
  const { initial, states } = task.stateMachine
  const queue: Array<{ state: Id, now: Situation }> = []
  const meet = (state: Id, now: Situation) => {
    if (!Object.hasOwn(states, state)) return
    const key = JSON.stringify([state, now.world, now.spot, now.frozen])
    if (met.has(key)) return
    met.add(key)
    let there = found.get(state)
    if (!there) found.set(state, there = new Map())
    if (!there.has(now.world)) there.set(now.world, now)
    queue.push({ state, now })
  }
  const enter = (state: Id, now: Situation) => {
    for (const next of after(file, { state, list: 'entry' }, states[state]?.entry ?? [], now, stays)) meet(state, next)
  }
  enter(initial, {
    world: file.initialWorld, place: { kind: 'spawn', id: 'start' }, spot: { spawn: 'start' }, from: null, blank: false, frozen: false,
  })
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { state, now } = next
    /** Events for which a transition is taken for certain in this world: those behind it never are. */
    const settled = new Set<string>()
    for (const flow of flowsOf(task, state)) {
      if (settled.has(flow.at.event) || !canHappen(file, flow, now)) continue
      // One that is tried at once and stays is tried again after what it did, and then the next one may hold
      const goesOn = flow.at.event !== ALWAYS || flow.transition.goto !== undefined
      if (goesOn && holdsIn(file, flow.transition.if, now.world) === true) settled.add(flow.at.event)
      const { kind, name } = parseEvent(flow.at.event)
      const moved: Situation = kind === 'enter' || kind === 'exit'
        ? { ...now, place: { kind: 'zone', id: name }, placeIn: undefined, spot: { zone: name, edge: kind }, from: now.place }
        : { ...now, spot: kind === 'always' || now.frozen ? now.spot : null }
      const { do: actions = [], goto } = flow.transition
      if (goto === undefined) {
        // It stays in the state; only another world makes a difference
        for (const then of after(file, flow.at, actions, moved, stays)) if (then.world !== now.world) meet(state, then)
        continue
      }
      for (const left of after(file, { state, list: 'exit' }, states[state]?.exit ?? [], moved, stays)) {
        for (const then of after(file, flow.at, actions, left, stays)) enter(goto, then)
      }
    }
    // Somebody presses it at any time
    const waits: Situation = { ...now, spot: now.frozen ? now.spot : null }
    for (const [id, button] of leavesAtOnce(states[state]!) ? [] : Object.entries(task.buttons ?? {})) {
      for (const then of after(file, { button: id }, button.do, waits, stays)) meet(state, then)
    }
  }
  return { found, stays }
}

export const situationsOf = (file: ExperimentFile): Situations => goThrough(file).found

/** Every switch that keeps the animal's place, once for each spot at which the task can come to it. */
export function staysOf(file: ExperimentFile): Stay[] {
  const all = new Map(goThrough(file).stays.map(stay => [JSON.stringify(stay), stay]))
  return [...all.values()]
}

/** The worlds a state can be in, in the order of the file; none for a state that nothing leads to. */
export const worldsOf = (file: ExperimentFile, situations: Situations, state: Id): Id[] =>
  Object.keys(file.worlds).filter(world => situations.get(state)?.has(world))

/** Whether the task never waits in a state: something is tried there at once and leads out in any case. */
export const leavesAtOnce = (state: State): boolean =>
  (state.always ?? []).some(transition => transition.if === undefined && transition.goto !== undefined)

/**
 * The states in which the task can wait, each with the situation in which it is met first: in a world, if one is given and
 * something leads there.
 */
export function waitingStates(file: ExperimentFile, world?: Id): Array<{ id: Id, now: Situation }> {
  const situations = situationsOf(file)
  const isKnown = world !== undefined && [...situations.values()].some(there => there.has(world))
  return Object.entries(file.task?.stateMachine.states ?? {}).flatMap(([id, state]) => {
    const there = situations.get(id), now = isKnown ? there?.get(world) : there?.values().next().value
    return now && !leavesAtOnce(state) ? [{ id, now }] : []
  })
}

/** The situation to show for a state: in the world being looked at if it can be there, else where it is met first. */
export function situationIn(situations: Situations, state: Id, world: Id): Situation | null {
  const there = situations.get(state)
  return there?.get(world) ?? there?.values().next().value ?? null
}

// Where the task can be when it is in a state (plan item TS-03; ADR-0005, Amendment 2026-12-24): the
// zones, the spawns and the parameters of a world mean something in that world only, so whether a name is
// right depends on the world the agent is in when it is read.
//
// findPlaces() goes through the state machine from the initial state in the initial world, along every
// transition that can be taken there, and notes the worlds in which each state, action and guard comes up.
// What the animal does is not known, so a guard counts as one that may hold, unless the parameters of the
// world alone decide it; and an event of a zone comes only in a world that has the zone. Nor is it known what
// the operator does: each button can be pressed wherever the task waits. The outcome is what can happen, never
// less: a world that is missing from it is one the task cannot be in there.
//
// ./placeChecks.ts then asks whether the names are right in all of those worlds (a spawn to go to, a
// parameter to read: without it the session would stop) or in one of them (a zone to wait for: in a
// world without it the event just does not come).
import { COMPARE } from './compare.ts'
import { pointerToken, valueAt } from './diagnostics.ts'
import { blockParams } from './content.ts'
import type {
  Awaited, Content, GuardContent, Name, Names, Operand, Source, State, Step, Switch, TaskContent, Transition,
} from './content.ts'
import type { Graph } from './graph.ts'
import { isRecord } from './mend.ts'
import { isScalar } from './ranges.ts'
import type { Range } from './ranges.ts'
import { closest } from './suggest.ts'
import { COMPARISONS } from './types.ts'
import type { Id, Scalar } from './types.ts'

export interface Places {
  /** The worlds in which the task can be in a state, by the state's id; none for one it never comes to. */
  states: ReadonlyMap<Id, ReadonlySet<Id>>
  /** The worlds in which a parameter is read or a spawn is gone to, by the pointer of that name. */
  names: ReadonlyMap<string, ReadonlySet<Id>>
  /** The states to which the task comes while a blank or a fade between two worlds runs. */
  arriving: ReadonlySet<Id>
  /**
   * The factors and parameters that can be read before a trial has started, and have no value then, by the
   * pointers of their names.
   */
  early: ReadonlySet<string>
  /**
   * Of the reads that findPlaces() was asked to watch, those that can come while the variable still has the
   * value it starts with; true for one that comes in any case, as the session begins.
   */
  unset: ReadonlyMap<string, boolean>
  /** False if the way leads through a name that nobody can tell: then the task may be elsewhere, too. */
  certain: boolean
}

/** What the file says about the values of an operand (./ranges.ts). */
export type RangeFor = (operand: Operand) => Range | null

const parentOf = (pointer: string): string => pointer.slice(0, pointer.lastIndexOf('/'))
/** Whether a collection has a name, or may have it for all that can be read of it. */
export const has = (names: Names, name: string): boolean =>
  !names.known || names.defined.some(defined => defined.name === name)

/** The worlds a switch can lead to; `sure` is false if the file does not say which they are. */
export function targetsOf(
  { world }: Switch, content: Content, rangeFor: RangeFor,
): { worlds: Id[], sure: boolean } {
  const all = content.worlds.map(({ id }) => id)
  const values = world ? valuesOf(world, content.task!, rangeFor) ?? [] : []
  // What names no world is reported by ./names.ts; the way goes on in the one that was probably meant
  const meant = values.map(value =>
    (typeof value !== 'string' ? null : all.includes(value) ? value : closest(value, all)))
  const worlds = all.filter(id => meant.includes(id))
  if (!worlds.length) return { worlds: all, sure: false }
  // A variable may have a value for "no world yet", which no switch reads
  return { worlds, sure: world?.kind === 'var' || !meant.includes(null) }
}

/**
 * Every value a source can have, each once; null if the file does not say. A variable without a list of
 * values has only those that the file gives it, also by way of others: of a row of variables that remember
 * the last trials each is set to the one before it, in as many places as a trial has ends.
 */
export function valuesOf(source: Operand, task: TaskContent, rangeFor: RangeFor): readonly Scalar[] | null {
  const given = new Set<Scalar>()
  const open = [source], seen = new Set<Id>()
  for (const one of open) {
    const values = rangeFor(one)?.values
    if (values) {
      for (const value of values) given.add(value)
      continue
    }
    if (one.kind !== 'var') return null
    if (seen.has(one.name)) continue
    seen.add(one.name)
    const initial = task.initials.get(one.name)
    if (initial !== undefined) given.add(initial)
    for (const { variable, value, adds } of task.assignments) {
      if (variable !== one.name) continue
      if (adds) return null
      open.push(value)
    }
  }
  return [...given]
}

/** Judges whether a guard holds in a world, as far as that world's own parameters decide it. */
function createJudge(file: unknown, { task }: Content) {
  const ofBlocks = blockParams(task!)
  /** The value of an operand in a world, where nothing else can have a say in it. */
  const known = (operand: unknown, world: Id): Scalar | null => {
    if (isScalar(operand)) return operand
    if (!isRecord(operand) || typeof operand.param !== 'string' || ofBlocks.has(operand.param)) return null
    const value = valueAt(file, `/worlds/${pointerToken(world)}/taskParams/${pointerToken(operand.param)}`)
    return isScalar(value) ? value : null
  }
  /** Three-valued: false if one part is, true if all are, otherwise not known. */
  const every = (parts: Array<boolean | null>) =>
    (parts.includes(false) ? false : parts.includes(null) ? null : true)
  const not = (holds: boolean | null) => (holds === null ? null : !holds)
  /** What the named guards come to in each world; not known while one is being judged, in a circle. */
  const judged = new Map<string, boolean | null>()

  /** Null if the parameters do not decide it. */
  return function holds(guard: unknown, world: Id): boolean | null {
    if (typeof guard === 'string') {
      const key = `${world} ${guard}`
      if (!judged.has(key)) {
        judged.set(key, null)
        judged.set(key, holds(task!.guardContents.get(guard)?.value, world))
      }
      return judged.get(key)!
    }
    if (!isRecord(guard)) return null
    const each = (list: unknown[]) => list.map(part => holds(part, world))
    if (Array.isArray(guard.all)) return every(each(guard.all))
    if (Array.isArray(guard.any)) return not(every(each(guard.any).map(not)))
    if (guard.not !== undefined) return not(holds(guard.not, world))
    const left = known(guard, world)
    const compared = COMPARISONS.filter(operator => guard[operator] !== undefined).map((operator) => {
      const right = known(guard[operator], world)
      return left === null || right === null ? null : COMPARE[operator](left, right)
    })
    return compared.length ? every(compared) : null
  }
}

/**
 * How far the last switch has come: it was a cut, so that its event `world:switched` comes next; or its
 * transition runs, and holds the animal or lets it move; or nothing is left of it.
 */
type Switching = 'cut' | 'held' | 'moving' | null

/** What can be the case at some point of a task. */
interface Situation {
  state: Id
  world: Id
  /** What the last switch still brings. */
  switching: Switching
  /** A trial has started: only then have the factors and the parameters of the blocks a value. */
  begun: boolean
  /** Of the variables that are watched, those that nothing has set yet, always in the same order. */
  fresh: readonly Id[]
}

/** The most variables that are watched: each can double the number of situations there are. */
const MOST_WATCHED = 4

/**
 * Follows the task through its states and worlds. `stuck`: transitions that are taken again and again once
 * they are taken (./task.ts), so that nothing comes after them. `watched`: the pointers of reads that cannot
 * do with the value that their variable starts with, and the names of these variables.
 */
export function findPlaces(
  file: unknown, content: Content, graph: Graph, rangeFor: RangeFor, stuck: ReadonlySet<Transition> = new Set(),
  watched: ReadonlyMap<string, Id> = new Map(),
): Places {
  const task = content.task!
  const watching = [...new Set(watched.values())].slice(0, MOST_WATCHED)
  const startsAnew = (variable: Id) =>
    valueAt(file, `/task/variables/${pointerToken(variable)}/resetEachTrial`) === true
  const unset = new Map<string, boolean>()
  /** What happens now happens in every session. */
  let isStart = true
  const states = new Map<Id, Set<Id>>()
  const names = new Map<string, Set<Id>>()
  const arriving = new Set<Id>()
  const early = new Set<string>()
  const machine = new Map(task.machine.map(state => [state.id, state]))
  const worlds = new Map(content.worlds.map(world => [world.id, world]))
  const holds = createJudge(file, content)
  const ofTrials: Record<Source['kind'], ReadonlySet<string>> = {
    var: new Set(), param: blockParams(task), factor: new Set(task.factors.defined.map(({ name }) => name)),
  }
  let certain = !graph.unknown

  const note = (at: string, where: Iterable<Id>) => {
    const known = names.get(at) ?? new Set()
    for (const world of where) known.add(world)
    names.set(at, known)
  }
  type Moment = Pick<Situation, 'begun' | 'fresh'>
  /** A source is read in one of these worlds. A name that the file does not have is another mistake. */
  const noteRead = ({ kind, name, at }: Source, where: readonly Id[], { begun, fresh }: Moment) => {
    if (kind === 'param') note(at, where)
    const isGiven = (world: Id) => kind === 'param' && has(worlds.get(world)!.params, name)
    if (!begun && ofTrials[kind].has(name) && !where.every(isGiven)) early.add(at)
    if (watched.has(at) && fresh.includes(name)) unset.set(at, isStart || unset.get(at) === true)
  }
  /**
   * Notes all that a guard reads, itself or by the named ones that it uses, each of which is read once;
   * returns the variables among it.
   */
  const noteGuard = (guard: GuardContent | null, from: Omit<Situation, 'state'>): ReadonlySet<Id> => {
    const variables = new Set<Id>(), open = guard ? [guard] : [], seen = new Set<string>()
    for (const { reads, names: used } of open) {
      for (const source of reads) {
        noteRead(source, [from.world], from)
        if (source.kind === 'var') variables.add(source.name)
      }
      for (const { name } of used) {
        const named = task.guardContents.get(name)
        if (named && !seen.has(name)) open.push(named)
        seen.add(name)
      }
    }
    return variables
  }

  const queue: Situation[] = []
  const met = new Set<string>()
  /** `comes`: the task comes to the state with it, and is not in it already. */
  const meet = (situation: Situation, comes = true) => {
    const { state, world, switching, begun, fresh } = situation
    const key = `${state} ${world} ${switching} ${begun} ${fresh.join()}`
    if (met.has(key)) return
    met.add(key)
    states.set(state, (states.get(state) ?? new Set()).add(world))
    if (comes && (switching === 'held' || switching === 'moving')) arriving.add(state)
    queue.push(situation)
  }
  /** Does a list of actions in a world: where the agent can be then, as a parameter can name several worlds. */
  const perform = (steps: readonly Step[], from: Omit<Situation, 'state'>): Array<Omit<Situation, 'state'>> => {
    let here = [from.world], { switching, begun, fresh } = from
    for (const step of steps) {
      if (step.kind === 'read') noteRead(step.source, here, { begun, fresh })
      else if (step.kind === 'set') {
        const { variables } = step
        fresh = fresh.filter(name => !variables.includes(name))
      } else if (step.kind === 'trial') {
        const before = fresh
        fresh = watching.filter(name => before.includes(name) || startsAnew(name))
        begun = true
      } else if (step.kind === 'teleport') note(step.spawn.at, here)
      else {
        const targets = targetsOf(step.to, content, rangeFor)
        if (!targets.sure) certain = false
        if (step.to.spawn) note(step.to.spawn.at, targets.worlds)
        here = targets.worlds
        switching = !step.to.lasting ? 'cut' : step.to.holds ? 'held' : 'moving'
      }
    }
    return here.map(world => ({ world, switching, begun, fresh }))
  }
  /** Does them and is in a state then. */
  const pass = (steps: readonly Step[], from: Omit<Situation, 'state'>, state: Id): void => {
    for (const place of perform(steps, from)) meet({ state, ...place })
  }

  /** Whether a zone that an event names can be crossed in a world. */
  const isThere = ({ name }: Name, world: Id): boolean => {
    const { zones } = worlds.get(world)!
    if (!zones.known) certain = false
    if (has(zones, name)) return true
    if (content.zones.defined.some(zone => zone.name === name)) return false
    // It is nowhere (./names.ts says so): the state behind it is reached with the zone that was meant
    const meant = closest(name, content.zones.defined.map(zone => zone.name))
    if (meant === null) certain = false
    return meant === null || has(zones, meant)
  }
  /** Whether an event other than the end of a switch can come. */
  const canCome = (event: Awaited | null, { world, switching }: Situation): boolean => {
    if (!event) certain = false // nobody can read it
    if (switching === 'cut') return false // the event of the cut comes first
    if (!event?.about || event.category === 'timer') return true
    return switching !== 'held' && isThere(event.about, world)
  }
  /**
   * Goes along the transitions of one list, of which the first whose guard holds is taken. True if one of
   * them is sure to be taken: those after it never are.
   */
  const follow = (
    state: State, transitions: readonly Transition[], here: Omit<Situation, 'state'>,
  ): boolean => {
    for (const transition of transitions) {
      const { guard, goto, steps } = transition
      const asked = noteGuard(guard, here)
      const isTaken = guard ? holds(guard.value, here.world) : true
      if (isTaken === false) continue
      // A guard that looks at a variable may see to it that its first value is not used
      const from = { ...here, fresh: here.fresh.filter(name => !asked.has(name)) }
      const to = goto ? graph.target(goto) : state.id
      if (stuck.has(transition)) perform(steps, from)
      else if (!goto) pass(steps, from, state.id)
      else if (to !== undefined) pass([...state.exit, ...steps, ...machine.get(to)?.entry ?? []], from, to)
      if (isTaken) return true
    }
    return false
  }

  const initial = content.worldIds.used.find(({ at }) => at === '/initialWorld')
  const start = initial && (worlds.has(initial.name) ? initial.name : closest(initial.name, worlds.keys()))
  if (graph.start === undefined || !start) return { states, names, arriving, early, unset, certain: false }
  pass(machine.get(graph.start)?.entry ?? [],
    { world: start, switching: null, begun: false, fresh: watching }, graph.start)
  isStart = false
  for (let next = queue.shift(); next; next = queue.shift()) {
    const { switching } = next
    const state = machine.get(next.state)
    // Where `always` is sure to lead on, no event comes while the task is in the state
    if (!state || follow(state, state.always, next)) continue
    // Nor does the event of a cut leave any time to press a button
    for (const { steps } of switching === 'cut' ? [] : task.pressed) {
      for (const place of perform(steps, next)) meet({ state: next.state, ...place }, false)
    }
    let isAnswered = false
    for (const transitions of eventLists(state)) {
      const { event } = transitions[0]!
      if (event?.category !== 'world') {
        if (canCome(event, next)) follow(state, transitions, next)
      } else if (switching) isAnswered = follow(state, transitions, { ...next, switching: null })
    }
    // The event of a switch can also pass without anything coming of it
    if (switching && !isAnswered) meet({ ...next, switching: null })
  }
  return { states, names, arriving, early, unset, certain }
}

/** The transitions of a state at events, those of one event together. */
function eventLists({ on }: State): Transition[][] {
  const lists = new Map<string, Transition[]>()
  for (const transition of on) {
    const at = parentOf(transition.at)
    const list = lists.get(at)
    if (list) list.push(transition)
    else lists.set(at, [transition])
  }
  return [...lists.values()]
}

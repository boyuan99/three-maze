// Where the task of an experiment gives water: the zones of a world that the map (designMap.ts) shows in green.
//
//   waterIn(file, 'dusk')      // the ids of the zones, as a Set
//
// The file does not say it: a reward is an action of the task, and which zone leads to one follows from its states. So
// this looks at every zone that a state waits for, in the worlds in which the task can be in that state, and goes on
// from there through all that the task does before the animal has to go elsewhere: the states behind the zone, and the
// timers that are started on the way, as in a task that pays only an animal that stays. Where a trial begins or the
// animal is put somewhere it goes on only through what the task does at once: what comes later is not given for the zone.
// Where only the world changes around the animal it goes on in full, in that world.
//
// A condition ends it only where it is known not to hold: by the values of the world itself, or by what the task has set
// on the way, such as "choice" to "left" in the left arm. What differs from trial to trial, as the side that was drawn,
// stays open: a zone counts that gives water in some of the trials.
import { flowsOf, parseEvent, sourceOf, switchOf, trialCount } from '../designer/task/parts.ts'
import { holdsIn, situationsOf } from '../designer/task/situation.ts'
import type { Action, ExperimentFile, Id, Scalar, Task, Transition } from '../experiment/types.ts'

/** Steps from one zone at most: a task that goes round a circle comes to nothing new long before */
const MOST = 500

/** What is known at a point of the task, from the crossing of a zone on */
interface Known {
  /** Whose values {param} reads; '' if the task has gone to one that it reads from somewhere */
  world: Id
  /** What it has set since, and the timers that run */
  variables: Readonly<Record<Id, Scalar>>
  timers: readonly Id[]
  /** The animal was put somewhere, or another trial has begun: only what is done at once is still of the zone */
  isOver: boolean
}

export function waterIn(file: ExperimentFile, world: Id): Set<Id> {
  const { task } = file, zones = file.worlds[world]?.zones ?? {}, found = new Set<Id>()
  if (!task) return found
  const { states } = task.stateMachine, atZone: Known = { world, variables: {}, timers: [], isOver: false }

  /** The transitions that the task can take in a state. Of those for one event it takes the first that holds, and never one behind that */
  function possible(state: Id, { world, variables }: Known) {
    const settled = new Set<string>()
    return flowsOf(task!, state).flatMap(({ at: { event }, transition }) => {
      const holds = !settled.has(event) && holdsIn(file, transition.if, world, variables)
      if (holds === true) settled.add(event)
      return holds === false ? [] : [{ ...parseEvent(event), transition }]
    })
  }

  function comesToWater(from: Id, first: Transition): boolean {
    const queue: Array<{ state: Id, transition: Transition, known: Known }> = [{ state: from, transition: first, known: atZone }]
    const seen = new Set<string>()
    for (let i = 0; i < queue.length && i < MOST; i++) {
      const { state, transition: { do: actions = [], goto }, known } = queue[i]!, next = goto ?? state
      const done = goto === undefined ? actions : [...states[state]?.exit ?? [], ...actions, ...states[goto]?.entry ?? []]
      if (done.some(action => 'reward' in action)) return true
      const after = follow(task!, done, known), key = JSON.stringify([next, after])
      if (seen.has(key)) continue
      seen.add(key)
      for (const { kind, name, transition } of possible(next, after)) {
        if (kind === 'always' || (kind === 'timer' && !after.isOver && after.timers.includes(name))) queue.push({ state: next, transition, known: after })
      }
    }
    return false
  }

  for (const [state, there] of situationsOf(file)) {
    if (!there.has(world)) continue
    for (const { kind, name, transition } of possible(state, atZone)) {
      if ((kind !== 'enter' && kind !== 'exit') || found.has(name) || !Object.hasOwn(zones, name)) continue
      if (comesToWater(state, transition)) found.add(name)
    }
  }
  return found
}

/** What is known after some actions that are done at once */
function follow(task: Task, actions: readonly Action[], { world, variables, timers, isOver }: Known): Known {
  const values = { ...variables }, running = new Set(timers)
  for (const action of actions) {
    const to = switchOf(action), isBegin = 'trial' in action && action.trial === 'start'
    if (to) world = typeof to.world === 'string' ? to.world : ''
    if (isBegin) for (const id of Object.keys(values)) delete values[id] // a trial can set them back
    isOver ||= isBegin || (to !== null && !to.keeps) || 'teleport' in action || 'endSession' in action
    // What counts over the last trials is another number once this one is over
    if ('trial' in action) for (const id of Object.keys(values)) if (trialCount(task, id)) delete values[id]
    if ('timer' in action) {
      if ('start' in action.timer) running.add(action.timer.start)
      else running.delete(action.timer.cancel)
    } else if ('set' in action) {
      for (const [id, value] of Object.entries(action.set)) {
        // Read from somewhere, or added to: known if that is
        const source = sourceOf(value), sum = typeof value === 'object' && 'add' in value ? value.add : null
        const known = source ? source.kind === 'var' ? values[source.id] : undefined
          : sum === null ? value as Scalar : typeof sum === 'number' && typeof values[id] === 'number' ? values[id] + sum : undefined
        if (known === undefined) delete values[id]
        else values[id] = known
      }
    }
  }
  return { world, variables: values, timers: [...running].sort(), isOver }
}

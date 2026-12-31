// The state machine of a task as a graph (plan item TS-03): which states lead to which. In which worlds the
// task can be in a state is worked out from it in ./places.ts.
import type { Name, State, TaskContent, Transition } from './content.ts'
import { closest } from './suggest.ts'

export const transitionsOf = (state: State): Transition[] => [...state.on, ...state.always]

export interface Graph {
  /**
   * The state a name leads to: the one it names or, where it names none, the one it is probably a
   * misspelling of (./names.ts reports it). Undefined if that is unknown.
   */
  target(goto: Name): string | undefined
  /** The state the session starts in. */
  start: string | undefined
  /** The states a state leads to. */
  next: ReadonlyMap<string, ReadonlySet<string>>
  /** True if some transition, or the start, leads to a state that nobody can tell. */
  unknown: boolean
  /** The states the task can come to, as far as the names lead. */
  reached: ReadonlySet<string>
}

export function readGraph({ machine, initial, states }: TaskContent): Graph {
  const ids = new Set(states.defined.map(({ name }) => name))
  const target = ({ name }: Name) => (ids.has(name) ? name : closest(name, ids) ?? undefined)
  const next = new Map<string, Set<string>>()
  const start = initial ? target(initial) : undefined
  let unknown = start === undefined
  for (const state of machine) {
    const leads = new Set<string>()
    for (const { goto } of transitionsOf(state)) {
      if (!goto) continue
      const to = target(goto)
      if (to === undefined) unknown = true
      else leads.add(to)
    }
    next.set(state.id, leads)
  }
  return { target, start, next, unknown, reached: start === undefined ? new Set() : reachedFrom(start, next) }
}

/** A state and all that it leads to, directly and through others. */
export function reachedFrom(id: string, next: Graph['next']): Set<string> {
  const seen = new Set<string>()
  const open = [id]
  while (open.length) {
    const at = open.pop()!
    if (seen.has(at)) continue
    seen.add(at)
    open.push(...next.get(at) ?? [])
  }
  return seen
}

// The check of zones that a world does not have (docs/scene-designer.md, code TM421). All worlds share one task, and it
// knows a zone by its name alone. A copy of a world has the same names, but a maze of another kind has others: there the
// animal gets no reward and the task waits for ever, though nothing in the file is wrong by itself.
import { pointer } from '../../experiment/diagnostics.ts'
import type { Diagnostic } from '../../experiment/diagnostics.ts'
import type { ExperimentFile, Id } from '../../experiment/types.ts'
import { listed } from '../../experiment/words.ts'
import { flowsOf, parseEvent } from './parts.ts'
import { holdsIn, situationsOf } from './situation.ts'

/** One finding for every world in which the task can come to a state that waits for zones of other worlds, and for nothing else. */
export function lintWaits(file: ExperimentFile): Diagnostic[] {
  const { task, worlds } = file, all = Object.entries(worlds)
  if (!task || all.length < 2) return []
  const situations = situationsOf(file), has = (world: Id, zone: Id) => Object.hasOwn(worlds[world]!.zones ?? {}, zone)
  return all.flatMap(([world]): Diagnostic[] => {
    const names = new Set<Id>(), states: Id[] = []
    for (const [id, { entry = [] }] of Object.entries(task.stateMachine.states)) {
      if (!situations.get(id)?.has(world) || entry.some(action => 'endSession' in action)) continue
      const events = flowsOf(task, id).filter(({ transition }) => holdsIn(file, transition.if, world) !== false).map(({ at }) => parseEvent(at.event))
      // Of a zone that no world has the checks of the file speak
      const isLost = events.length > 0 && events.every(({ kind, name }) => (kind === 'enter' || kind === 'exit')
        && !has(world, name) && all.some(([other]) => has(other, name)))
      if (!isLost) continue
      states.push(id)
      for (const { name } of events) names.add(name)
    }
    if (!states.length) return []
    return [{
      severity: 'warning', code: 'TM421', pointer: pointer('task', 'stateMachine', 'states', states[0]!), related: [pointer('worlds', world)],
      message: `In world "${world}" the task gets stuck in ${listed(states, 'or')}: it waits there for ${listed([...names], 'or')}, `
        + 'and no zone of that world has such a name. Give its zones the names that the task uses.',
    }]
  })
}

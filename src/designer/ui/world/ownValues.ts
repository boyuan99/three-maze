// The values a world gives the task (World.taskParams), as its data sheet lists them: its own, and
// those only other worlds give, by name, so that every world of an experiment shows the same rows and
// none of them moves when a value is given.
import type { ExperimentFile, Id, Scalar } from '../../../experiment/types.ts'
import { worldParameter } from '../../task/rules.ts'

export interface OwnValue {
  id: Id
  /** undefined: this world gives none, but another one does. */
  value: Scalar | undefined
  /** The first value any world gives, to begin with. */
  first: Scalar
}

/** The one with each world's own name is left out: the rules for switching worlds write and use it. */
export function ownValues(file: ExperimentFile, worldId: Id): OwnValue[] {
  const name = worldParameter(file)
  const firsts = new Map<Id, Scalar>()
  for (const { taskParams = {} } of Object.values(file.worlds)) {
    for (const [id, value] of Object.entries(taskParams)) if (id !== name && !firsts.has(id)) firsts.set(id, value)
  }
  const own = file.worlds[worldId]?.taskParams ?? {}
  return [...firsts].sort(([a], [b]) => a.localeCompare(b, 'en'))
    .map(([id, first]) => ({ id, value: Object.hasOwn(own, id) ? own[id] : undefined, first }))
}

// What the task has and never uses (plan item TS-03; diagnostic TM504): a variable, a guard, a factor or
// a spawn that nothing refers to. The file is right without a use for them, so this is only worth
// knowing, and it is said only of a file without an error: where a name is misspelt or a state cannot be
// read, the use may be there and only not be found.
import type { Diagnostic } from './diagnostics.ts'
import type { Content, Name, Names } from './content.ts'
import type { Places } from './places.ts'
import { removes } from './report.ts'
import { quoted } from './words.ts'

export function checkUnused(content: Content, places: Places | null): Diagnostic[] {
  const { task } = content
  if (!task) return []
  const { variables, guards, factors } = task
  const recorded = new Set(task.recorded.map(({ name }) => name))
  const isUsed = ({ used }: Names, name: string) => used.some(use => use.name === name)
  const unused = (names: Names, says: (name: string) => string) => names.defined
    .filter(({ name }) => !isUsed(names, name) && !(names !== guards && recorded.has(name)))
    .map(({ name, at }) => idle(names.one, name, at, says(name)))
  const drawn = factors.defined.length > 1 ? '; without it the others are drawn differently' : ''
  return [
    ...unused(variables, name => `Nothing sets or reads the variable ${quoted(name)}, and it is not recorded.`),
    ...unused(guards, name => `No transition uses the condition ${quoted(name)}.`),
    ...unused(factors, name => `Nothing reads the factor ${quoted(name)}, and it is not recorded${drawn}.`),
    ...unusedSpawns(content, places),
  ]
}

const idle = (kind: string, name: string, at: string, message: string): Diagnostic => ({
  severity: 'info', code: 'TM504', pointer: at, message,
  fix: removes(`Remove the ${kind} ${quoted(name)}`, at),
})

/** Spawns that no teleport and no switch goes to; "start" is where every world begins. */
function unusedSpawns({ worlds, spawns }: Content, places: Places | null): Diagnostic[] {
  /** Whether a use can mean the spawn of a world: of the one the task is in, or that a switch leads to. */
  const canBeIn = ({ at }: Name, world: string) =>
    !places?.certain || (places.names.get(at)?.has(world) ?? true)
  return worlds.flatMap(({ id, spawns: { defined } }) => {
    const isUsed = (name: string) => spawns.used.some(use => use.name === name && canBeIn(use, id))
    const which = worlds.length > 1 ? ` of world ${quoted(id)}` : ''
    return defined.filter(({ name }) => name !== 'start' && !isUsed(name)).map(({ name, at }) =>
      idle('spawn point', name, at, `No action goes to the spawn point ${quoted(name)}${which}.`))
  })
}

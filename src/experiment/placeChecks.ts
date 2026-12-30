// The checks of an experiment with several worlds that need to know where the task can be
// (./places.ts; plan item TS-03; ADR-0005, Amendment 2026-12-24): zones, spawns and parameters that are
// not there in a world in which they are needed, worlds that no session comes to, and the event of a
// switch where there is none.
import { pointerToken, valueAt } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'
import { blockParams } from './content.ts'
import type { Content, Name, Source, WorldContent } from './content.ts'
import { ID } from './names.ts'
import { has, targetsOf } from './places.ts'
import type { Places, RangeFor } from './places.ts'
import { moves, problem, warning } from './report.ts'
import { closest } from './suggest.ts'
import type { Id } from './types.ts'
import { capital, listed, placeOf, quoted } from './words.ts'

/** What a value in the task belongs to: 'state "run"', 'condition "isLong"', 'button "probes"'. */
export const holderOf = (file: unknown, at: string): string =>
  placeOf(file, /^\/task\/(?:stateMachine\/states|guards|buttons)\/[^/]+/.exec(at)?.[0] ?? at)

/** One finding about a name in worlds that do not have it, however often the name is used there. */
interface Lacking {
  name: string
  worlds: Id[]
  /** Where the name is used, in the order of the file. */
  places: string[]
}

/** Uses of a name that have the same to be said about them, as one; `worlds`: those that lack it. */
function grouped(uses: Iterable<{ name: string, at: string, worlds?: Id[] }>): Lacking[] {
  const groups = new Map<string, Lacking>()
  for (const { name, at, worlds = [] } of uses) {
    const key = JSON.stringify([name, ...worlds])
    const known = groups.get(key)
    if (known) known.places.push(at)
    else groups.set(key, { name, worlds, places: [at] })
  }
  return [...groups.values()]
}

const theWorlds = (ids: readonly Id[]): string =>
  `${ids.length > 1 ? 'the worlds' : 'the world'} ${listed(ids)}`
const have = (ids: readonly Id[]): string => (ids.length > 1 ? 'have' : 'has')

/** Whether the names that the task uses are right in the worlds it can be in when it uses them. */
export function checkPlaces(
  file: unknown, content: Content, places: Places, rangeFor: RangeFor,
): Diagnostic[] {
  return [
    ...checkSpawns(file, content, places, rangeFor),
    ...(places.certain ? checkZones(file, content, places) : []),
    ...(places.certain ? checkWorldParams(file, content, places) : []),
    ...checkReachedWorlds(content, rangeFor),
    ...checkSwitched(file, content),
    ...checkDrawnWorlds(content, rangeFor),
  ]
}

/** A number drawn out of a range is no world; the values that a file writes are checked in ./names.ts. */
function checkDrawnWorlds({ task }: Content, rangeFor: RangeFor): Diagnostic[] {
  return grouped(task!.switches.flatMap(({ world }) => {
    const range = world?.kind === 'factor' ? rangeFor(world) : null
    return range && !range.values ? [{ name: (world as Source).name, at: world!.at }] : []
  })).map(({ name, places: [first, ...related] }) => problem('TM304', first!,
    `The factor ${quoted(name)} says which world to go to, but it is always a number.`, { related }))
}

/** Spawns that the task goes to in a world that does not have them. */
function checkSpawns(file: unknown, content: Content, places: Places, rangeFor: RangeFor): Diagnostic[] {
  const exists = ({ name }: Name) => content.spawns.defined.some(spawn => spawn.name === name)
  // A name that no world has, and a missing "start", are mistakes of their own (./names.ts)
  const isOurs = (spawn: Name) => exists(spawn) && spawn.name !== 'start' && ID.test(spawn.name)
  const without = (name: string, where: Iterable<Id>) => {
    const ids = new Set(where)
    return content.worlds.filter(({ id, spawns }) => ids.has(id) && !has(spawns, name)).map(({ id }) => id)
  }
  const switched = new Map(content.task!.switches.flatMap(to => (to.spawn ? [[to.spawn.at, to] as const] : [])))
  const uses = content.spawns.used.filter(isOurs).map(({ name, at }) => {
    const to = switched.get(at)
    const targets = to && targetsOf(to, content, rangeFor)
    if (targets) return { name, at, worlds: targets.sure ? without(name, targets.worlds) : [] }
    return { name, at, worlds: places.certain ? without(name, places.names.get(at) ?? []) : [] }
  })
  const lacking = grouped(uses.filter(({ worlds }) => worlds.length))
  return lacking.map(({ name, worlds, places: [first, ...related] }) => {
    const where = switched.has(first!) ? `switches to the spawn point ${quoted(name)} of ${theWorlds(worlds)}`
      : `teleports to the spawn point ${quoted(name)}, but the task can be in ${theWorlds(worlds)} then`
    const message = `${capital(holderOf(file, first!))} ${where}, which ${have(worlds)} no such spawn point.`
    return problem('TM201', first!, message, { related })
  })
}

/** States that wait for a zone only while they are in worlds without it. */
function checkZones(file: unknown, content: Content, { states }: Places): Diagnostic[] {
  const worldsWith = (name: string) =>
    content.worlds.filter(({ zones }) => has(zones, name)).map(({ id }) => id)
  const uses = content.task!.machine.flatMap(({ id, awaits }) => {
    const worlds = content.worlds.map(world => world.id).filter(world => states.get(id)?.has(world))
    return awaits.flatMap(({ about, category, at }) => {
      if (!about || category === 'timer' || !worlds.length) return []
      const there = worldsWith(about.name)
      const isVain = there.length > 0 && !worlds.some(world => there.includes(world))
      return isVain ? [{ name: about.name, at, worlds }] : []
    })
  })
  return grouped(uses).map(({ name, worlds, places: [first, ...related] }) => {
    const there = worldsWith(name)
    return problem('TM201', first!,
      `${capital(holderOf(file, first!))} waits for the zone ${quoted(name)}, but the task is only ever in `
      + `${theWorlds(worlds)} then, which ${have(worlds)} no such zone; `
      + `${theWorlds(there)} ${have(there)} one.`, { related })
  })
}

/** Parameters that neither a block nor a world that the task can be in gives. */
function checkWorldParams(file: unknown, content: Content, { names }: Places): Diagnostic[] {
  const { params } = content.task!
  if (!params.known) return []
  const ofBlocks = blockParams(content.task!)
  const isKnown = (name: string) => params.defined.some(param => param.name === name)
  const lacking = new Map<string, { name: string, world: WorldContent, places: string[] }>()
  for (const { name, at } of params.used) {
    // One that some block has is a matter of the blocks (./task.ts), one that nobody has of the name
    if (ofBlocks.has(name) || !isKnown(name)) continue
    for (const world of content.worlds) {
      if (!names.get(at)?.has(world.id) || has(world.params, name)) continue
      const key = `${name} ${world.id}`
      const known = lacking.get(key)
      if (known) known.places.push(at)
      else lacking.set(key, { name, world, places: [at] })
    }
  }
  return [...lacking.values()].map(({ name, world, places: [first, ...more] }) => {
    const own = world.params.defined.filter(param => !params.used.some(use => use.name === param.name))
    const misspelt = own.find(param => param.name === closest(name, own.map(p => p.name)))
    const message = `World ${quoted(world.id)} has no parameter ${quoted(name)} in "taskParams", but `
      + `${holderOf(file, first!)} reads it there.`
    const at = `${world.at}/taskParams`
    const related = [first!, ...more]
    if (!misspelt) {
      return problem('TM306', valueAt(file, at) === undefined ? world.at : at, message, { related })
    }
    const rename = `Rename ${quoted(misspelt.name)} to ${quoted(name)}`
    const fix = moves(rename, misspelt.at, `${at}/${pointerToken(name)}`)
    return problem('TM306', misspelt.at, message, { related, didYouMean: name, fix })
  })
}

/** The handlers of a task for the end of a switch. */
const endsAwaited = ({ task }: Content): string[] => task!.machine.flatMap(({ awaits }) => awaits)
  .filter(({ category }) => category === 'world').map(({ at }) => at)

/** Worlds that no session comes to. */
function checkReachedWorlds(content: Content, rangeFor: RangeFor): Diagnostic[] {
  const { worlds, worldIds, task } = content
  const initial = worldIds.used.find(({ at }) => at === '/initialWorld')?.name
  if (worlds.length < 2 || !worlds.some(({ id }) => id === initial)) return []
  const targets = task!.switches.map(to => targetsOf(to, content, rangeFor))
  if (targets.some(({ sure }) => !sure)) return []
  const reached = new Set([initial, ...targets.flatMap(target => target.worlds)])
  const others = worlds.filter(({ id }) => !reached.has(id))
  if (task!.switches.length) return others.map(world => unreached([world]))
  // Where nothing switches at all, that is the one thing that is missing, also to those who wait for it
  const all = unreached(others)
  return [{ ...all, related: [...all.related ?? [], ...endsAwaited(content)] }]
}

export function unreached(worlds: readonly WorldContent[]): Diagnostic {
  const [first, ...more] = worlds
  const which = theWorlds(worlds.map(({ id }) => id))
  return warning('TM307', first!.at, `Nothing takes the animal to ${which} yet, so no session comes there.`,
    { related: more.map(({ at }) => at) })
}

/** States that wait for the end of a switch, where there is no switch and only one world. */
function checkSwitched(file: unknown, content: Content): Diagnostic[] {
  const [first, ...related] = endsAwaited(content)
  if (first === undefined || content.task!.switches.length || content.worlds.length > 1) return []
  return [warning('TM303', first,
    `${capital(holderOf(file, first))} waits for "world:switched", but no action switches to another world.`,
    { related })]
}

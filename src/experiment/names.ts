// Checks of the names in an experiment file (ADR-0005 F4; plan item TS-03): that they have the form of
// an id, that no two of one kind are the same or differ only in letter case, and that whatever a name
// refers to exists. One diagnostic per name, not per place that uses it: five walls that use a
// material nobody has defined are one mistake, with the other four in `related`, and its fix renames
// all of them.
import { valueAt } from './diagnostics.ts'
import type { Diagnostic, PatchOperation } from './diagnostics.ts'
import type { Content, Name, Names, SourceKind, TaskContent, WorldContent, WorldValue } from './content.ts'
import { valueName, whichThereAre } from './content.ts'
import { adds, problem, warning, writes } from './report.ts'
import type { Fix } from './report.ts'
import { reservedDiagnostic, RESERVED_EVENTS } from './reserved.ts'
import { closest } from './suggest.ts'
import { LONGEST_NAME } from './types.ts'
import { capital, listed, placeOf, quoted, shown } from './words.ts'
import { IDENTIFIER_PATTERN } from './vocabulary.generated.ts'

/** The form of a name (ADR-0005 F4). */
export const ID = new RegExp(IDENTIFIER_PATTERN)
/** The most characters of a name that gets a number behind it, so that it is not too long then. */
const LONGEST_STEM = LONGEST_NAME - 4
/** The dotted names that templates will give to their parts (ADR-0005 F10): maze.leftArm. */
const DOTTED = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z][A-Za-z0-9_]*)+$/

/** What every session records for each trial anyway (docs/data-format-v1.md, section 7). */
export const TRIAL_COLUMNS: readonly string[] = ['trial', 'block', 'outcome', 'world']

const parentOf = (pointer: string): string => pointer.slice(0, pointer.lastIndexOf('/'))
/** Every place but the first, which a diagnostic points to. */
const others = (places: readonly Name[]): string[] => places.slice(1).map(({ at }) => at)

/** Names by what they say, in the order of the file. */
export function grouped(list: readonly Name[]): Map<string, Name[]> {
  const groups = new Map<string, Name[]>()
  for (const entry of list) {
    const group = groups.get(entry.name)
    if (group) group.push(entry)
    else groups.set(entry.name, [entry])
  }
  return groups
}

/** A fix that writes another name in several places; none if it would overwrite a key that is there. */
export function renames(
  file: unknown, places: readonly Name[], name: string, label: string,
): Fix | undefined {
  const patch = places.map(place => place.rename(name))
  const overwrites = patch.some(step => step.op === 'move' && valueAt(file, step.path) !== undefined)
  return overwrites ? undefined : { label, patch }
}

/** A valid name as close as possible to one that is not, or null if its letters have no such form. */
function validName(name: string): string | null {
  const plain = name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
  if (/[^\x20-\x7e]/.test(plain)) return null
  const words = plain.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '')
  // 1box is box1; a name of digits only has nothing to go by
  const start = /^([0-9]+)_*([A-Za-z].*)$/.exec(words)
  const valid = start ? `${start[2]}${start[1]}` : words
  return ID.test(valid) ? valid : null
}

/** The name that is wanted, or one like it that is not taken and not too long. */
function free(wanted: string, taken: ReadonlySet<string>): string {
  const name = wanted.length > LONGEST_NAME ? wanted.slice(0, LONGEST_STEM) : wanted
  if (!taken.has(name.toLowerCase())) return name
  // Of a very long number the last digits count
  const [, stem = '', digits] = /^(.*?)([0-9]{0,9})$/.exec(name)!
  for (let i = digits ? Number(digits) + 1 : 2; ; i++) {
    const next = `${stem.slice(0, LONGEST_STEM)}${i}`
    if (!taken.has(next.toLowerCase())) return next
  }
}

/**
 * The form of the names that a collection defines, and that no two differ only in letter case.
 * `unique`: nor may two be the same, as for the ids in a list; in an object a name written twice is a
 * key written twice.
 */
const checkDefinitions = (file: unknown, names: Names, unique = false): Diagnostic[] =>
  [...checkForms(file, names, unique), ...checkTwins(names)]

/** That the names a collection defines have the form of an id and, if they are unique, come once. */
function checkForms(file: unknown, names: Names, unique = false): Diagnostic[] {
  const found: Diagnostic[] = []
  const taken = new Set(names.defined.map(({ name }) => name.toLowerCase()))
  const claim = (wanted: string): string => {
    const name = free(wanted, taken)
    taken.add(name.toLowerCase())
    return name
  }
  /** The fix that writes another name wherever one is, and all those places but the first. */
  const change = (places: readonly Name[], name: string, does: string, to: string) => {
    const all = [...places, ...names.used.filter(use => use.name === name)]
    const label = `${does} it to ${quoted(to)}${all.length > 1 ? ' everywhere' : ''}`
    return { related: others(all), fix: renames(file, all, to, label) }
  }
  const article = /^[aeiou]/.test(names.one) ? 'an' : 'a'
  for (const [name, places] of grouped(names.defined)) {
    const [first] = places as [Name]
    if (!ID.test(name)) {
      const near = validName(name)
      const valid = claim(near ?? `${names.one.split(' ').at(-1)}1`)
      const { related, fix } = change(places, name, 'Rename', valid)
      // A name in another script is worth keeping, and an object has a place for it
      const label = first.at.replace(/\/id$/, '/label')
      const hasLabel = !unique || label === first.at || valueAt(file, label) !== undefined
      if (fix && near === null && name.trim() !== '' && !hasLabel) {
        fix.label += ', and keep the name as its label'
        fix.patch.push({ op: 'add', path: label, value: name })
      }
      found.push(problem('TM105', first.at, `${quoted(name)} cannot be the name of ${article} ${names.one}: `
        + 'a name is a letter, followed by letters, digits or _.', { related, fix }))
      continue
    }
    if (name.length > LONGEST_NAME) {
      found.push(problem('TM204', first.at, `${quoted(name)} is too long for the name of ${article} `
        + `${names.one}: it has ${name.length} characters, and a session can take at most ${LONGEST_NAME}.`,
      change(places, name, 'Shorten', claim(name))))
      continue
    }
    if (!unique) continue
    for (const again of places.slice(1)) {
      const id = claim(name)
      // Nothing in the file refers to an object or a block by its id
      const fix = { label: `Rename the second to ${quoted(id)}`, patch: [again.rename(id)] }
      found.push(problem('TM202', again.at,
        `The id ${quoted(name)} is used twice; no two ${names.many} can have the same one.`,
        { related: [first.at], fix }))
    }
  }
  return found
}

/** Names of one collection that differ only in letter case. */
function checkTwins(names: Names): Diagnostic[] {
  const found: Diagnostic[] = []
  const folded = new Map<string, Name>()
  for (const [name, [first]] of grouped(names.defined) as Map<string, [Name]>) {
    if (!ID.test(name)) continue
    const twin = folded.get(name.toLowerCase())
    if (!twin) {
      folded.set(name.toLowerCase(), first)
      continue
    }
    found.push(problem('TM202', first.at, `The ${names.many} ${listed([twin.name, name])} differ only in `
      + 'letter case; one of them needs another name.', { related: [twin.at] }))
  }
  return found
}

/** What a kind of name has to say about one that refers to nothing, besides that. */
type Elsewhere = (name: string, places: Name[]) => { note: string, fix?: Fix } | null

interface Missing {
  name: string
  places: Name[]
  /** Goes on after "which does not exist". */
  note: string
  meant?: string
  fix?: Fix | undefined
}

/** Names that refer to nothing. */
export function checkUses(file: unknown, names: Names, elsewhere?: Elsewhere): Diagnostic[] {
  if (!names.known) return []
  const defined = new Set(names.defined.map(({ name }) => name))
  const found: Diagnostic[] = []
  const missing: Missing[] = []
  for (const [name, places] of grouped(names.used)) {
    if (defined.has(name)) continue
    if (DOTTED.test(name)) {
      found.push(reservedDiagnostic(RESERVED_EVENTS.export, name, places.map(p => p.at)))
      continue
    }
    const other = elsewhere?.(name, places)
    if (other) {
      missing.push({ name, places, ...other })
      continue
    }
    const meant = closest(name, defined)
    if (meant === null) missing.push({ name, places, note: whichThereAre(names) })
    else {
      const fix = renames(file, places, meant, `Change it to ${quoted(meant)}`)
      missing.push({ name, places, note: '', meant, fix })
    }
  }
  // Without any of them at all, the collection is what is missing
  const [first] = missing
  if (!defined.size && missing.length > 1 && missing.every(({ note }) => note === first!.note)) {
    const places = missing.flatMap(m => m.places)
    const user = userOf(file, places[0]!)
    return [...found, problem('TM201', places[0]!.at,
      `There are no ${names.many}, but ${user} and others refer to ${listed(missing.map(m => m.name))}.`,
      { related: others(places) })]
  }
  for (const { name, places, note, fix, meant } of missing) {
    const more = places.length - 1
    const users = capital(userOf(file, places[0]!))
      + (more ? ` and ${more} other place${more > 1 ? 's' : ''} refer` : ' refers')
    found.push(problem('TM201', places[0]!.at,
      `${users} to the ${names.one} ${quoted(name)}, which does not exist${note}.`,
      { didYouMean: meant, fix, related: others(places) }))
  }
  return found
}

/** What refers to something by a name; for an event, a key of "on", that is its state. */
const userOf = (file: unknown, { at }: Name): string => (at === '/task/stateMachine/initial' ? placeOf(file, at)
  : placeOf(file, parentOf(at).replace(/\/on$/, '')))

function checkStart(file: unknown, { id, at, spawns }: WorldContent, content: Content): Diagnostic[] {
  if (!spawns.known || spawns.defined.some(({ name }) => name === 'start')) return []
  const message = `World ${quoted(id)} has no spawn point "start", `
    + `${content.worlds.length > 1 ? 'which every world needs' : 'where every session begins'}.`
  const meant = closest('start', spawns.defined.map(({ name }) => name))
  if (meant === null) {
    const fix = adds('Add a spawn point "start" at the origin', `${at}/spawns/start`, { position: [0, 0, 0] })
    return [problem('TM203', `${at}/spawns`, message, { fix })]
  }
  const isMeant = ({ name }: Name) => name === meant
  // What the task calls so may be a spawn of another world
  const others = content.spawns.defined.filter(isMeant).length > 1
  const places = [...spawns.defined, ...others ? [] : content.spawns.used].filter(isMeant)
  const fix = renames(file, places, 'start', `Rename ${quoted(meant)} to "start"`)
  return [problem('TM203', places[0]!.at, message, { didYouMean: 'start', fix })]
}

/** Where a session starts; the other uses of a world's id are switches. */
const isInitial = ({ at }: Name): boolean => at === '/initialWorld'

const KINDS: Record<SourceKind, string> = { var: 'variable', param: 'parameter', factor: 'factor' }

/**
 * The worlds that the file names: where a session starts, where a switch leads, and the values that a
 * switch reads. One of them that is no world is one mistake, however many of these name it.
 */
function checkWorldIds(file: unknown, { worldIds, worldValues }: Content): Diagnostic[] {
  const ids = worldIds.defined.map(({ name }) => name)
  if (!worldIds.known || !ids.length) return []
  const found: Diagnostic[] = []
  const strays = new Map<unknown, { uses: Name[], values: WorldValue[] }>()
  const strayOf = (value: unknown) => {
    const known = strays.get(value) ?? { uses: [], values: [] }
    strays.set(value, known)
    return known
  }
  const there = `there ${ids.length > 1 ? 'are' : 'is only'} ${listed(ids)}`
  const isWorld = ({ value }: WorldValue) =>
    typeof value === 'string' && (ids.includes(value) || closest(value, ids) !== null)
  for (const use of worldIds.used) if (!ids.includes(use.name)) strayOf(use.name).uses.push(use)
  for (const source of new Set(worldValues.map(value => value.source))) {
    const values = worldValues.filter(value => value.source === source)
    // Of a variable that never names a world, none of its values is the one that is wrong
    if (source.kind === 'var' && !values.some(isWorld)) {
      found.push(problem('TM304', source.at,
        `The variable ${quoted(source.name)} says which world to go to, but it never names one; ${there}.`))
      continue
    }
    for (const value of values) {
      if (!ids.includes(value.value as string)) strayOf(value.value).values.push(value)
    }
  }
  for (const [value, { uses, values }] of strays) {
    if (uses.length && DOTTED.test(uses[0]!.name)) {
      found.push(reservedDiagnostic(RESERVED_EVENTS.export, uses[0]!.name, uses.map(({ at }) => at)))
      continue
    }
    const isStart = uses.some(isInitial)
    const meant = typeof value !== 'string' ? null
      : isStart && ids.length === 1 ? ids[0]! : closest(value, ids)
    const places = [...uses, ...values.map(({ at }) => valueName(at, String(value)))]
    const [first, ...others] = places.map(({ at }) => at) as [string]
    const more = others.length ? ` and ${others.length} other place${others.length > 1 ? 's' : ''}` : ''
    const [{ source }] = values.length ? values as [WorldValue] : [{ source: null }]
    const message = isStart
      ? `"initialWorld"${more} ${more ? 'name the world' : 'is'} ${quoted(value)}, but `
        + `the ${ids.length === 1 ? 'world is' : 'worlds are'} ${listed(ids)}.`
      : uses.length ? `${capital(userOf(file, uses[0]!))}${more} ${more ? 'refer' : 'refers'} to the world `
        + `${quoted(value)}, which does not exist; ${there}.`
        : `The ${KINDS[source!.kind]} ${quoted(source!.name)} says which world to go to, but it can be `
          + `${shown(value)}, which is no world; ${there}.`
    // A variable may well have a value for "no world yet" that no switch ever reads
    const isHarmless = !uses.length && meant === null && values.every(v => v.source.kind === 'var')
    const report = isHarmless ? warning : problem
    found.push(report(isStart ? 'TM203' : 'TM201', first, message, {
      related: [...others, ...uses.length ? [] : [source!.at]],
      // Of an only world no other name is a misspelling, except where sessions start: a switch leads somewhere else
      ...(meant === null || (!isStart && ids.length === 1) ? {}
        : { didYouMean: meant, fix: renames(file, places, meant, `Change it to ${quoted(meant)}`) }),
    }))
  }
  return found
}

/** The name that was meant at one place, and the fix that writes it there. */
const changeTo = (meant: string | null, at: string): { didYouMean: string, fix: Fix } | undefined => {
  if (meant === null) return undefined
  return { didYouMean: meant, fix: writes(`Change it to ${quoted(meant)}`, meant, at) }
}

const SOURCE_WORDS: Record<SourceKind, string> = {
  var: 'a variable', param: 'a parameter', factor: 'a factor',
}

function checkTask(file: unknown, task: TaskContent): Diagnostic[] {
  const { variables, params, factors, timers } = task
  const sources: Record<SourceKind, Names> = { var: variables, param: params, factor: factors }
  // {"factor": "choice"} where choice is a variable
  const otherSource = (own: SourceKind): Elsewhere => (name, places) => {
    const kind = (['var', 'param', 'factor'] as const).find(k =>
      k !== own && sources[k].defined.some(d => d.name === name))
    if (!kind) return null
    const note = `; ${quoted(name)} is ${SOURCE_WORDS[kind]}`
    if (!places.every(({ at }) => at.endsWith(`/${own}`))) return { note }
    const patch = places.map(({ at: from }): PatchOperation =>
      ({ op: 'move', from, path: `${parentOf(from)}/${kind}` }))
    return { note, fix: { label: `Read it from ${quoted(kind)}`, patch } }
  }

  // What is recorded per trial can come from any of the three. A name that is missing there and is
  // read elsewhere too is one mistake, so it counts as one more use of that kind.
  const kinds = [variables, factors, params]
  const recorded: Diagnostic[] = []
  const known = [...kinds.flatMap(({ defined }) => defined.map(({ name }) => name)), ...TRIAL_COLUMNS]
  const alsoRecorded = new Map(kinds.map((names): [Names, Name[]] => [names, []]))
  for (const place of task.recorded) {
    const holders = kinds.filter(({ defined }) => defined.some(({ name }) => name === place.name))
    if (holders.length > 1 || (holders.length && TRIAL_COLUMNS.includes(place.name))) {
      recorded.push(ambiguous(place, holders.map(({ one }) => one)))
    }
    if (known.includes(place.name) || !kinds.every(names => names.known)) continue
    const kind = kinds.find(({ used }) => used.some(({ name }) => name === place.name))
    if (kind) {
      alsoRecorded.get(kind)!.push(place)
      continue
    }
    recorded.push(problem('TM201', place.at,
      `"perTrial" lists ${quoted(place.name)}, which is no variable, factor or parameter.`,
      changeTo(closest(place.name, known), place.at)))
  }
  const withRecorded = (names: Names): Names =>
    ({ ...names, used: [...names.used, ...alsoRecorded.get(names)!] })

  // A timer that is only waited for or stopped may be a misspelling (./task.ts); but if not even the
  // form of its name is right, that comes first
  const started = new Set(timers.defined.map(({ name }) => name))
  const waiting = [...task.awaited, ...task.cancelled]
  const isBad = ({ name }: Name) => !started.has(name) && !ID.test(name)
  const allTimers: Names = {
    ...timers,
    defined: [...timers.defined, ...waiting.filter(isBad)],
    used: waiting.filter(use => !isBad(use)),
  }
  /** A name that is changed is to be changed in `perTrial` as well. */
  const alsoIn = (names: Names): Names => ({ ...names, used: [...names.used, ...task.recorded] })
  return [
    ...checkDefinitions(file, alsoIn(variables)),
    ...checkUses(file, withRecorded(variables), otherSource('var')),
    ...checkDefinitions(file, task.buttons),
    ...checkDefinitions(file, task.guards), ...checkUses(file, task.guards),
    ...checkDefinitions(file, alsoIn(factors)),
    ...checkUses(file, withRecorded(factors), otherSource('factor')),
    ...checkDefinitions(file, alsoIn(params)),
    ...checkUses(file, withRecorded(params), otherSource('param')),
    ...checkDefinitions(file, task.blocks, true),
    ...checkDefinitions(file, task.states), ...checkUses(file, task.states),
    ...checkDefinitions(file, allTimers),
    ...checkDefinitions(file, task.outcomes),
    ...recorded,
  ]
}

/** A name in `perTrial` that several things have: a table has one column for it. */
function ambiguous({ name, at }: Name, [first, ...others]: readonly string[]): Diagnostic {
  const isColumn = TRIAL_COLUMNS.includes(name)
  const which = isColumn ? `a column that every trial has anyway, and also the name of a ${first}`
    : `the name of a ${first} and also of a ${others.join(' and a ')}: only the ${first} is recorded`
  return warning('TM202', at, `"perTrial" lists ${quoted(name)}, which is ${which}. Give one of them another `
    + 'name, so that the table says which one it means.')
}

export function checkNames(file: unknown, content: Content): Diagnostic[] {
  const { worldIds, spawns, zones } = content
  // A world gets its new name also where a parameter, a factor or a variable names it
  const named = content.worldValues.map(({ value, at }) => valueName(at, String(value)))
  const found = [
    ...checkDefinitions(file, { ...worldIds, used: [...worldIds.used, ...named] }),
    ...checkWorldIds(file, content),
    // A spawn or zone of one name in several worlds is written wrong once; whether the task can be in a
    // world that has it is another question (./places.ts)
    ...checkForms(file, spawns), ...checkForms(file, zones), ...checkUses(file, zones),
    // If "start" is missing, checkStart() says so, whoever uses it
    ...checkUses(file, { ...spawns, used: spawns.used.filter(({ name }) => name !== 'start') }),
  ]
  for (const world of content.worlds) {
    found.push(
      ...checkDefinitions(file, world.textures), ...checkUses(file, world.textures),
      ...checkDefinitions(file, world.materials), ...checkUses(file, world.materials),
      ...checkDefinitions(file, world.objects, true),
      ...checkTwins(world.spawns), ...checkStart(file, world, content), ...checkTwins(world.zones),
    )
  }
  if (content.task) found.push(...checkTask(file, content.task))
  return found
}

/** Every place whose name the checks above, or those of events (./content.ts), looked at. */
export function namePlaces({ worlds, worldIds, spawns, zones, task, events }: Content): Set<string> {
  const all = [worldIds, spawns, zones, ...worlds.flatMap(w => [w.objects, w.materials, w.textures, w.params])]
  const places = new Set(events)
  if (task) {
    const { variables, buttons, guards, factors, params, blocks, states, timers, outcomes } = task
    all.push(variables, buttons, guards, factors, params, blocks, states, timers, outcomes)
    for (const { at } of [...task.awaited, ...task.cancelled, ...task.recorded]) places.add(at)
  }
  for (const { defined, used } of all) for (const { at } of [...defined, ...used]) places.add(at)
  return places
}

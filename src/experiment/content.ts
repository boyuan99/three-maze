// Reads out of an experiment file what the checks beyond the schema need (plan item TS-03): the names it
// defines, the places that use them, and the state machine as a graph. The file may still have
// mistakes in it: whatever is not of the expected form is passed over, because the schema check has
// reported it, and a collection that cannot be read is marked as unknown, so that nobody calls the
// names used from it missing.
import { objectsIn, readMachine } from './actions.ts'
import { pointerToken, valueAt } from './diagnostics.ts'
import type { Diagnostic, PatchOperation } from './diagnostics.ts'
import { isRecord } from './mend.ts'
import { isCodeTask, reservedDiagnostic, RESERVED_EVENTS } from './reserved.ts'
import { problem } from './report.ts'
import { closest, meantCategory } from './suggest.ts'
import type { LengthKey } from './timers.ts'
import { COMPARISONS, ZONE_EDGES } from './types.ts'
import type { Comparison, Id, Scalar, ZoneEdge } from './types.ts'
import { listed, placeOf, quoted } from './words.ts'
import { PHASE1_EVENT_CATEGORIES, RESERVED_EVENT_CATEGORIES } from './vocabulary.generated.ts'

type Dictionary = Record<string, unknown>

/** A name where the file writes it. */
export interface Name {
  name: string
  /** Pointer of the value that is the name, or of the member whose key it is. */
  at: string
  /** The step that writes another name there. */
  rename(name: string): PatchOperation
}

/** The names of one kind: the materials of a world, the timers of the task. */
export interface Names {
  /** What one of them is called, and several. */
  one: string
  many: string
  /** Every place that defines one, in the order of the file; a timer or an outcome may have several. */
  defined: Name[]
  used: Name[]
  /** False if the file does not say which there are: then nothing is known about the names used. */
  known: boolean
}

export interface WorldContent {
  id: Id
  at: string
  objects: Names
  materials: Names
  textures: Names
  /** What it has of these; the task's uses of them are in Content, since a name can mean several. */
  spawns: Names
  zones: Names
  /** Its `taskParams`. */
  params: Names
}

export type SourceKind = 'var' | 'param' | 'factor'
export interface Source { kind: SourceKind, name: Id, at: string }
/** A value of the task, or where it is read. `at` is the pointer of the value or of the source's name. */
export type Operand = { kind: 'value', value: Scalar, at: string } | Source

export interface Compared { left: Operand, operator: Comparison, right: Operand }
/** adds: the value is added to the variable's own. `at`: the variable among those that the action sets. */
export interface Assigned { variable: Id, value: Operand, adds: boolean, at: string }

/** A variable that counts over the last trials. */
export interface Counting {
  /** Pointer of the variable. */
  at: string
  countOf: Name[]
  /** Null for all trials that end with an outcome. */
  among: Name[] | null
}

/** An event that a state has a handler for. */
export interface Awaited {
  at: string
  category: 'enter' | 'exit' | 'timer' | 'world'
  /** The zone or the timer; null for `world:switched`. */
  about: Name | null
}

/** A switch to another world. */
export interface Switch {
  /** Pointer of the action's value. */
  at: string
  /** Null if the file does not say it in a form that can be read. */
  world: Operand | null
  /** Null for the default, `start`. */
  spawn: Name | null
  /** It has a transition that takes time; that one holds the animal until it is over. */
  lasting: boolean
  holds: boolean
}

/** What happens in a list of actions that depends on what has happened before, in order. */
export type Step =
  | { kind: 'read', source: Source }
  | { kind: 'set', variables: Id[] }
  /** A trial starts. */
  | { kind: 'trial' }
  | { kind: 'teleport', spawn: Name }
  | { kind: 'switch', to: Switch }

/** A guard: what it reads itself, and the named guards it uses. */
export interface GuardContent {
  /** As the file writes it. */
  value: unknown
  reads: Source[]
  names: Name[]
}

/** Something that actions can change and guards read; without a name it is all of its kind. */
export interface Changed { kind: SourceKind, name: Id | null }

export interface Transition {
  at: string
  /** What it waits for; null in `always`. */
  event: Awaited | null
  guard: GuardContent | null
  goto: Name | null
  steps: Step[]
  endsSession: boolean
  endsTrial: boolean
  /** It does something. */
  acts: boolean
  /** What it changes that a guard can see, by setting variables, starting a trial or switching the world. */
  changes: Changed[]
}

export interface State {
  id: Id
  at: string
  /** The events it has handlers for, also for those that lead to no transition. */
  awaits: Awaited[]
  /** Its transitions at events, and those tried without one. */
  on: Transition[]
  always: Transition[]
  entry: Step[]
  exit: Step[]
  /** Whether its entry or exit actions end the session, and what they change. */
  endsSession: boolean
  changes: Changed[]
}

/** What the operator can press. */
export interface Button { id: Id, at: string, steps: Step[] }

export interface TaskContent {
  variables: Names
  /** What the variables start as. */
  initials: Map<Id, Scalar>
  /** Those of the variables that count over the last trials by themselves. */
  counts: Map<Id, Counting>
  /** Nothing in the file refers to one of them. */
  buttons: Names
  guards: Names
  factors: Names
  params: Names
  blocks: Names
  states: Names
  timers: Names
  /** Timers that some state waits for, and timers that are stopped: neither defines one. */
  awaited: Name[]
  cancelled: Name[]
  outcomes: Names
  /** What `record.perTrial` lists. */
  recorded: Name[]
  initial: Name | null
  machine: State[]
  /** What the buttons do, in whatever state the task is then. */
  pressed: Button[]
  /** The named guards by their ids. */
  guardContents: Map<Id, GuardContent>
  comparisons: Compared[]
  assignments: Assigned[]
  /** How long each timer runs, with the file's key for it. */
  durations: Array<{ key: LengthKey, value: Operand }>
  /** How much each reward gives, with the unit of the file's key. */
  amounts: Array<{ unit: 'durationMs' | 'volumeUl', value: Operand }>
  switches: Switch[]
  /** Where trials start and end, in the order of the file. */
  trialStarts: string[]
  trialEnds: string[]
}

/** A value that says which world a switch goes to, where the file writes it. */
export interface WorldValue {
  value: Scalar
  at: string
  /** What the switch reads it from, at the place where it does. */
  source: Source
}

/** A side of a zone that stands where a setting says. */
export interface MovedEdge {
  side: ZoneEdge
  /** Pointers of the side in the file and of its zone, and the zone's name. */
  at: string
  zoneAt: string
  zone: Id
  variable: Name
}

export interface Content {
  worlds: WorldContent[]
  /** The worlds by their ids; used by `initialWorld` and by the switches that name one. */
  worldIds: Names
  /** What the parameters, factors and variables can be that the other switches read. */
  worldValues: WorldValue[]
  /**
   * The spawns and the zones of all worlds together, with the places where the task names them. In
   * which world a name has to exist depends on where the task can be then (./places.ts).
   */
  spawns: Names
  zones: Names
  /** The sides of zones that follow a variable of the task. */
  edges: MovedEdge[]
  task: TaskContent | null
  /** Pointers of all events, and what is wrong with their names. */
  events: string[]
  diagnostics: Diagnostic[]
  /** True if an event could not be understood. */
  unclear: boolean
}

const child = (at: string, key: string | number): string => `${at}/${pointerToken(key)}`

/** A name that is a key: renaming it moves the member. */
const keyName = (at: string, name: string, write: (name: string) => string = to => to): Name => ({
  name,
  at,
  rename: to => ({ op: 'move', from: at, path: child(at.slice(0, at.lastIndexOf('/')), write(to)) }),
})
/** A name that is a value. */
export const valueName = (at: string, name: string): Name =>
  ({ name, at, rename: to => ({ op: 'replace', path: at, value: to }) })

const names = (one: string, many: string, known = true): Names =>
  ({ one, many, defined: [], used: [], known })

/** A collection keyed by id. A missing one is empty, unless the format requires it: that is the mistake. */
function collection(value: unknown, at: string, one: string, many: string, required = false): Names {
  const result = names(one, many, isRecord(value) || (value === undefined && !required))
  if (isRecord(value)) result.defined = Object.keys(value).map(key => keyName(child(at, key), key))
  return result
}

const isScalar = (value: unknown): value is Scalar =>
  typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'

export function readContent(file: unknown): Content {
  const { worlds: written, initialWorld, task } = isRecord(file) ? file : {}
  const worldIds = collection(written, '/worlds', 'world', 'worlds')
  if (typeof initialWorld === 'string') worldIds.used.push(valueName('/initialWorld', initialWorld))
  const worlds = isRecord(written) ? Object.entries(written).map(([id, world]) => readWorld(id, world)) : []
  const together = (one: string, many: string, of: (world: WorldContent) => Names): Names => ({
    one, many, used: [], defined: worlds.flatMap(world => of(world).defined),
    known: worlds.length > 0 && worlds.every(world => of(world).known),
  })
  const content: Content = {
    worlds,
    worldIds,
    worldValues: [],
    spawns: together('spawn point', 'spawn points', world => world.spawns),
    zones: together('zone', 'zones', world => world.zones),
    edges: worlds.flatMap(({ zones }) => zones.defined.flatMap(zone => readEdges(zone, valueAt(file, zone.at)))),
    task: null,
    events: [],
    diagnostics: [],
    unclear: false,
  }
  if (isRecord(task) && !isCodeTask(task)) {
    content.task = readTask(file, task, content)
    content.task.variables.used.push(...content.edges.map(({ variable }) => variable))
  }
  return content
}

function readEdges({ name: zone, at: zoneAt }: Name, value: unknown): MovedEdge[] {
  const edges = isRecord(value) && isRecord(value.edges) ? value.edges : {}
  return ZONE_EDGES.flatMap((side): MovedEdge[] => {
    const edge = edges[side], at = `${zoneAt}/edges/${side}`
    return isRecord(edge) && typeof edge.var === 'string'
      ? [{ side, at, zoneAt, zone, variable: valueName(`${at}/var`, edge.var) }] : []
  })
}

function readWorld(id: string, value: unknown): WorldContent {
  const at = child('/worlds', id)
  // A world in a file of its own is reserved: what is in it cannot be known here
  const here = isRecord(value) && !Object.hasOwn(value, '$ref')
  const world = here ? value : {}
  const content: WorldContent = {
    id,
    at,
    objects: names('object', 'objects'),
    materials: collection(world.materials, `${at}/materials`, 'material', 'materials', !here),
    textures: collection(world.textures, `${at}/textures`, 'texture', 'textures', !here),
    spawns: collection(world.spawns, `${at}/spawns`, 'spawn point', 'spawn points', true),
    zones: collection(world.zones, `${at}/zones`, 'zone', 'zones', !here),
    params: collection(world.taskParams, `${at}/taskParams`, 'task parameter', 'task parameters', !here),
  }
  if (isRecord(world.materials)) {
    for (const [name, material] of Object.entries(world.materials)) {
      if (isRecord(material) && typeof material.texture === 'string') {
        content.textures.used.push(valueName(`${child(`${at}/materials`, name)}/texture`, material.texture))
      }
    }
  }
  const walk = (list: unknown, listAt: string) => {
    if (!Array.isArray(list)) return
    list.forEach((node: unknown, i) => {
      if (!isRecord(node)) return
      const nodeAt = child(listAt, i)
      const { id, material, children } = node
      if (typeof id === 'string') content.objects.defined.push(valueName(`${nodeAt}/id`, id))
      if (typeof material === 'string') content.materials.used.push(valueName(`${nodeAt}/material`, material))
      if (children !== undefined) walk(children, `${nodeAt}/children`)
    })
  }
  walk(world.objects, `${at}/objects`)
  return content
}

function readTask(file: unknown, task: Dictionary, content: Content): TaskContent {
  const trials = isRecord(task.trials) ? task.trials : {}
  const machine = isRecord(task.stateMachine) ? task.stateMachine : {}
  const { initial } = machine
  const counts = readCounts(task.variables)
  const result: TaskContent = {
    variables: collection(task.variables, '/task/variables', 'variable', 'variables'),
    initials: new Map(Object.entries(isRecord(task.variables) ? task.variables : {}).flatMap(([id, variable]) => {
      const initial = counts.has(id) ? 0 : isRecord(variable) ? variable.initial : undefined
      return isScalar(initial) ? [[id, initial] as const] : []
    })),
    counts,
    buttons: collection(task.buttons, '/task/buttons', 'button', 'buttons'),
    // As the scene designer calls them (./words.ts)
    guards: collection(task.guards, '/task/guards', 'condition', 'conditions'),
    factors: collection(trials.factors, '/task/trials/factors', 'factor', 'factors'),
    params: names('parameter', 'parameters'),
    blocks: names('block', 'blocks'),
    states: collection(machine.states, '/task/stateMachine/states', 'state', 'states', true),
    timers: names('timer', 'timers'),
    awaited: [],
    cancelled: [],
    outcomes: names('outcome', 'outcomes'),
    recorded: [],
    initial: typeof initial === 'string' ? valueName('/task/stateMachine/initial', initial) : null,
    machine: [],
    pressed: [],
    guardContents: new Map(),
    comparisons: [],
    assignments: [],
    durations: [],
    amounts: [],
    switches: [],
    trialStarts: [],
    trialEnds: [],
  }
  for (const { countOf, among } of counts.values()) result.outcomes.used.push(...countOf, ...among ?? [])
  if (task.trials !== undefined && !isRecord(task.trials)) result.factors.known = result.params.known = false
  if (result.initial) result.states.used.push(result.initial)
  const zones = content.zones.defined.map(({ name }) => name)
  /** Every timer that is started, wherever: a key that is no event may be about one of them. */
  const timers = readMachine(file).actions.flatMap(({ action: { timer } }) =>
    (isRecord(timer) && typeof timer.start === 'string' ? [timer.start] : []))
  const events = createEventReader(file, content, result, zones, timers)

  const sources: Record<SourceKind, Names> = {
    var: result.variables, param: result.params, factor: result.factors,
  }
  const source = (value: Dictionary, at: string): Source | null => {
    const kinds = (['var', 'param', 'factor'] as const).filter(kind => typeof value[kind] === 'string')
    const [kind, ...more] = kinds
    // Of two, nobody can tell which one is meant; the schema check says that only one can stand there
    if (kind === undefined || more.length) return null
    const name = value[kind] as string
    const nameAt = `${at}/${kind}`
    sources[kind].used.push(valueName(nameAt, name))
    return { kind, name, at: nameAt }
  }
  const operand = (value: unknown, at: string): Operand | null => {
    if (isRecord(value)) return source(value, at)
    return isScalar(value) ? { kind: 'value', value, at } : null
  }

  function readGuard(guard: unknown, guardAt: string): GuardContent {
    const content: GuardContent = { value: guard, reads: [], names: [] }
    const read = (value: unknown, at: string): void => {
      if (typeof value === 'string') content.names.push(valueName(at, value))
      if (!isRecord(value)) return
      for (const key of ['all', 'any'] as const) {
        const list = value[key]
        if (Array.isArray(list)) list.forEach((part: unknown, i) => read(part, `${at}/${key}/${i}`))
      }
      if (value.not !== undefined) read(value.not, `${at}/not`)
      const left = source(value, at)
      if (left) content.reads.push(left)
      for (const operator of COMPARISONS) {
        if (value[operator] === undefined) continue
        const right = operand(value[operator], `${at}/${operator}`)
        if (right && right.kind !== 'value') content.reads.push(right)
        if (left && right) result.comparisons.push({ left, operator, right })
      }
    }
    read(guard, guardAt)
    result.guards.used.push(...content.names)
    return content
  }

  type Doings = Pick<Transition, 'steps' | 'endsSession' | 'endsTrial' | 'acts' | 'changes'>
  function readActions(list: unknown, at: string): Doings {
    const doings: Doings = { steps: [], endsSession: false, endsTrial: false, acts: false, changes: [] }
    /** An operand that an action reads when it is carried out. */
    const reads = (value: unknown, valueIsAt: string): Operand | null => {
      const read = operand(value, valueIsAt)
      if (read && read.kind !== 'value') doings.steps.push({ kind: 'read', source: read })
      return read
    }
    for (const { entry: action, at: here } of objectsIn(list, at)) {
      doings.acts = true
      const { teleport, timer, trial, set, reward, switchWorld } = action
      const note = (list: Name[] | undefined, key: string, name: unknown) => {
        if (typeof name === 'string') list?.push(valueName(`${here}/${key}`, name))
      }
      if (Object.hasOwn(action, 'endSession')) doings.endsSession = true
      if (typeof teleport === 'string') {
        const spawn = valueName(`${here}/teleport`, teleport)
        content.spawns.used.push(spawn)
        doings.steps.push({ kind: 'teleport', spawn })
      }
      if (isRecord(timer)) {
        note(result.timers.defined, 'timer/start', timer.start)
        note(result.cancelled, 'timer/cancel', timer.cancel)
        for (const key of ['duration', 'durationMs'] as const) {
          const value = reads(timer[key], `${here}/timer/${key}`)
          if (value) result.durations.push({ key, value })
        }
      }
      for (const unit of isRecord(reward) ? ['durationMs', 'volumeUl'] as const : []) {
        const value = reads((reward as Dictionary)[unit], `${here}/reward/${unit}`)
        if (value) result.amounts.push({ unit, value })
      }
      if (trial === 'start') {
        result.trialStarts.push(`${here}/trial`)
        doings.steps.push({ kind: 'trial' })
        doings.changes.push(...ofTrial)
      }
      if (isRecord(trial)) {
        doings.endsTrial = true
        result.trialEnds.push(`${here}/trial`)
        note(result.outcomes.defined, 'trial/end', trial.end)
        // What counts over the last trials takes this one in
        if (counts.size) doings.steps.push({ kind: 'set', variables: [...counts.keys()] })
        for (const name of counts.keys()) doings.changes.push({ kind: 'var', name })
      }
      if (isRecord(set)) {
        for (const [variable, value] of Object.entries(set)) {
          const variableAt = child(`${here}/set`, variable)
          result.variables.used.push(keyName(variableAt, variable))
          doings.changes.push({ kind: 'var', name: variable })
          const adds = isRecord(value) && Object.hasOwn(value, 'add')
          const assigned = adds ? reads(value.add, `${variableAt}/add`) : reads(value, variableAt)
          if (assigned) result.assignments.push({ variable, value: assigned, adds, at: variableAt })
        }
        doings.steps.push({ kind: 'set', variables: Object.keys(set) })
      }
      if (switchWorld !== undefined) {
        const to = readSwitch(switchWorld, `${here}/switchWorld`, reads)
        result.switches.push(to)
        doings.steps.push({ kind: 'switch', to })
        doings.changes.push(...ofSwitch)
      }
    }
    return doings
  }

  function readSwitch(
    value: unknown, at: string, reads: (value: unknown, at: string) => Operand | null,
  ): Switch {
    const full = isRecord(value) ? value : { world: value }
    const world = reads(full.world, isRecord(value) ? `${at}/world` : at)
    if (world?.kind === 'value' && typeof world.value === 'string') {
      content.worldIds.used.push(valueName(world.at, world.value))
    }
    const spawn = typeof full.spawn === 'string' ? valueName(`${at}/spawn`, full.spawn) : null
    if (spawn) content.spawns.used.push(spawn)
    const { type, motion } = isRecord(full.transition) ? full.transition : { type: 'cut' }
    return { at, world, spawn, lasting: type !== 'cut', holds: type !== 'cut' && motion !== 'continue' }
  }

  function readTransitions(list: unknown, listAt: string, event: Awaited | null = null): Transition[] {
    return [...objectsIn(list, listAt)].map(({ entry, at }): Transition => {
      const guard = entry.if === undefined ? null : readGuard(entry.if, `${at}/if`)
      const goto = typeof entry.goto === 'string' ? valueName(`${at}/goto`, entry.goto) : null
      if (goto) result.states.used.push(goto)
      return { at, event, guard, goto, ...readActions(entry.do, `${at}/do`) }
    })
  }

  if (isRecord(task.guards)) {
    for (const [id, guard] of Object.entries(task.guards)) {
      // Only where one is used can a name stand for it; here that is a mistake of its own
      result.guardContents.set(id, readGuard(isRecord(guard) ? guard : null, child('/task/guards', id)))
    }
  }
  const { blocks } = trials
  if (Array.isArray(blocks)) {
    blocks.forEach((block: unknown, i) => {
      const { id, params } = isRecord(block) ? block : {}
      const at = `/task/trials/blocks/${i}`
      if (typeof id === 'string') result.blocks.defined.push(valueName(`${at}/id`, id))
      if (!isRecord(block) || (params !== undefined && !isRecord(params))) result.params.known = false
      for (const param of isRecord(params) ? Object.keys(params) : []) {
        result.params.defined.push(keyName(child(`${at}/params`, param), param))
      }
    })
  } else if (blocks !== undefined) result.params.known = false
  // Factors without a block are a mistake of their own (./task.ts), which leaves no parameters either
  const noBlocks = !Array.isArray(blocks) || !blocks.length
  if (result.factors.defined.length && noBlocks) result.params.known = false
  if (!content.worlds.length) result.params.known = false
  // A parameter can also come from the world the task is in
  for (const { params } of content.worlds) {
    result.params.defined.push(...params.defined)
    if (!params.known) result.params.known = false
  }
  // What is new with a trial: the parameters of its block, its factors, and the variables that start anew;
  // and what in another world: the parameters that the worlds give
  const paramsOf = (ids: Iterable<Id>): Changed[] => (result.params.known
    ? [...new Set(ids)].map(name => ({ kind: 'param', name })) : [{ kind: 'param', name: null }])
  const ofTrial = [...paramsOf(blockParams(result)), { kind: 'factor', name: null } as const]
  for (const { name, at } of result.variables.defined) {
    // Whatever stands there that is not a plain "false" may be meant to say so
    if (valueAt(file, `${at}/resetEachTrial`)) ofTrial.push({ kind: 'var', name })
  }
  const ofSwitch = paramsOf(content.worlds.flatMap(({ params }) => params.defined.map(({ name }) => name)))

  for (const { name: id, at } of result.buttons.defined) {
    result.pressed.push({ id, at, steps: readActions(valueAt(file, `${at}/do`), `${at}/do`).steps })
  }
  if (isRecord(machine.states)) {
    for (const [id, state] of Object.entries(machine.states)) {
      if (!isRecord(state)) continue
      const at = child('/task/stateMachine/states', id)
      const entry = readActions(state.entry, `${at}/entry`)
      const exit = readActions(state.exit, `${at}/exit`)
      const awaits: Awaited[] = []
      const on = isRecord(state.on) ? Object.entries(state.on).flatMap(([key, list]) => {
        const eventAt = child(`${at}/on`, key)
        const event = events.read(key, eventAt)
        if (event) awaits.push(event)
        return readTransitions(list, eventAt, event)
      }) : []
      result.machine.push({
        id, at, awaits, on,
        always: readTransitions(state.always, `${at}/always`),
        entry: entry.steps, exit: exit.steps,
        endsSession: entry.endsSession || exit.endsSession,
        changes: [...exit.changes, ...entry.changes],
      })
    }
  }
  if (isRecord(task.record) && Array.isArray(task.record.perTrial)) {
    task.record.perTrial.forEach((name: unknown, i) => {
      if (typeof name === 'string') result.recorded.push(valueName(`/task/record/perTrial/${i}`, name))
    })
  }
  events.report()
  content.worldValues.push(...worldValues(file, result))
  return result
}

/** The variables that count over the last trials, with the outcomes that they name. */
function readCounts(variables: unknown): Map<Id, Counting> {
  const outcomes = (value: unknown, at: string): Name[] => {
    if (typeof value === 'string') return [valueName(at, value)]
    return Array.isArray(value) ? value.flatMap((one: unknown, i) => outcomes(one, `${at}/${i}`)) : []
  }
  return new Map(Object.entries(isRecord(variables) ? variables : {}).flatMap(([id, variable]) => {
    if (!isRecord(variable) || variable.countOf === undefined) return []
    const at = child('/task/variables', id), { countOf, among } = variable
    return [[id, {
      at, countOf: outcomes(countOf, `${at}/countOf`), among: among === undefined ? null : outcomes(among, `${at}/among`),
    }] as const]
  }))
}

/** The values, wherever they are written, that a switch may read to know which world to go to. */
function worldValues(file: unknown, { switches, assignments, counts }: TaskContent): WorldValue[] {
  // Each source once, at its first place, however many switches read it
  const sources = new Map<string, Source>()
  for (const { world } of switches) {
    if (!world || world.kind === 'value') continue
    const key = `${world.kind} ${world.name}`
    if (!sources.has(key)) sources.set(key, world)
  }
  return [...sources.values()].flatMap((source) => {
    const values: WorldValue[] = []
    const add = (at: string) => {
      const value = valueAt(file, at)
      if (isScalar(value)) values.push({ value, at, source })
    }
    const addList = (at: string) => {
      const list = valueAt(file, at)
      if (Array.isArray(list)) list.forEach((_, i) => add(`${at}/${i}`))
    }
    const keysAt = (at: string) => Object.keys((valueAt(file, at) ?? {}) as object).map(key => child(at, key))
    const name = pointerToken(source.name)
    // A number, whatever it counts
    const counting = source.kind === 'var' ? counts.get(source.name) : undefined
    if (counting) return [{ value: 0, at: counting.at, source }]
    if (source.kind === 'param') {
      for (const block of keysAt('/task/trials/blocks')) add(`${block}/params/${name}`)
      for (const world of keysAt('/worlds')) add(`${world}/taskParams/${name}`)
    } else if (source.kind === 'factor') {
      for (const key of ['choice', 'balancedShuffle']) addList(`/task/trials/factors/${name}/${key}`)
    } else {
      addList(`/task/variables/${name}/enum`)
      add(`/task/variables/${name}/initial`)
      for (const { variable, value, adds } of assignments) {
        if (variable === source.name && value.kind === 'value' && !adds) add(value.at)
      }
    }
    return values
  })
}

/** The one event about worlds. */
const SWITCHED = 'world:switched'

/** Takes events apart into their category and what they are about: "enter:goal" uses the zone goal. */
function createEventReader(
  file: unknown, content: Content, task: TaskContent, zones: readonly string[], timers: readonly string[],
) {
  const reserved = new Map<string, { what: string, pointers: string[] }>()
  const later = (kind: keyof typeof RESERVED_EVENTS, key: string, at: string) => {
    const known = reserved.get(key)
    if (known) known.pointers.push(at)
    else reserved.set(key, { what: RESERVED_EVENTS[kind], pointers: [at] })
    return null
  }

  /** What a key of `on` waits for; null if it cannot be understood or is reserved, which is noted. */
  function read(key: string, at: string): Awaited | null {
    content.events.push(at)
    let event = key
    const [written] = split(event)
    if ((RESERVED_EVENT_CATEGORIES as readonly string[]).includes(written)) {
      return later(written as (typeof RESERVED_EVENT_CATEGORIES)[number], key, at)
    }
    const isKnown = (PHASE1_EVENT_CATEGORIES as readonly string[]).includes(written)
    if (!isKnown || (written === 'world' && event !== SWITCHED)) {
      const meant = written === 'world' ? SWITCHED : meantEvent(key, zones, timers)
      const message = `${quoted(key)} of ${placeOf(file, at.slice(0, at.lastIndexOf('/on/')))} is no event; `
        + `events are written enter:<zone>, exit:<zone>, timer:<timer> and ${SWITCHED}.`
      content.diagnostics.push(problem('TM103', at, message, meant === null ? {} : {
        didYouMean: meant,
        fix: { label: `Change it to ${quoted(meant)}`, patch: [keyName(at, key).rename(meant)] },
      }))
      if (meant === null) {
        content.unclear = true
        return null
      }
      event = meant
    }
    const [prefix, name] = split(event)
    const category = prefix as Awaited['category']
    if (category === 'world') return { at, category, about: null }
    if (name.startsWith('@')) return later('tag', key, at)
    const about = keyName(at, name, to => `${category}:${to}`)
    if (category === 'timer') task.awaited.push(about)
    else content.zones.used.push(about)
    return { at, category, about }
  }

  return {
    read,
    /** Reports the reserved events, each once, however many states wait for it. */
    report() {
      for (const [name, { what, pointers }] of reserved) {
        content.diagnostics.push(reservedDiagnostic(what, name, pointers))
      }
    },
  }
}

function split(event: string): [string, string] {
  const colon = event.indexOf(':')
  return colon < 0 ? ['', event] : [event.slice(0, colon), event.slice(colon + 1)]
}

/** The event that was meant by a key that is none: "zone_enter:goal", "enterGoal", or just "goal". */
function meantEvent(key: string, zones: readonly string[], timers: readonly string[]): string | null {
  const [category, about] = split(key)
  if (category) {
    const meant = meantCategory(category, PHASE1_EVENT_CATEGORIES)
    return meant === 'world' ? SWITCHED : meant && `${meant}:${about}`
  }
  if (zones.includes(key)) return `enter:${key}`
  if (timers.includes(key)) return `timer:${key}`
  if (closest(key, ['switched', 'worldSwitched'])) return SWITCHED
  // "timer" alone, where there is only one
  const alone = meantCategory(key, PHASE1_EVENT_CATEGORIES)
  if (alone === 'world') return SWITCHED
  const names = [...new Set(alone === 'timer' ? timers : zones)]
  if (alone && names.length === 1) return `${alone}:${names[0]}`
  const [, word, rest] = /^([a-z]+?)[\s_.-]?([A-Z0-9_].*|(?<=[\s_.-]).+)$/.exec(key) ?? []
  if (!word || !rest) return null
  const meant = meantCategory(word, PHASE1_EVENT_CATEGORIES)
  if (meant === 'world') return SWITCHED
  const name = meant && closest(rest, meant === 'timer' ? timers : zones)
  return name && `${meant}:${name}`
}

/** The names of the parameters that a block of trials gives, as against those of the worlds only. */
export const blockParams = ({ params }: TaskContent): ReadonlySet<string> =>
  new Set(params.defined.filter(({ at }) => at.startsWith('/task/')).map(({ name }) => name))

/** "; the zones are "a" and "b"", for a message about a name that none of them has. */
export function whichThereAre({ many, defined }: Names): string {
  const all = [...new Set(defined.map(({ name }) => name))]
  if (!all.length) return `; there are no ${many}`
  return all.length > 6 ? '' : `; there ${all.length === 1 ? 'is only' : 'are'} ${listed(all)}`
}

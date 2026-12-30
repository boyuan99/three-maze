// The names ADR-0005 F10 (and docs/scene-designer.md) reserve for later versions of the format: they
// are rejected, each with one TM106 that says so, so that a later version only has to lift the rejection,
// as 1.1 did for worlds. Event names are read by ./content.ts, which knows the parts of "enter:@reward";
// everything else is found here, wherever it stands in the file.
import { objectsIn, readMachine } from './actions.ts'
import { pointerToken } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'
import { isRecord } from './mend.ts'
import { problem } from './report.ts'
import { EXPERIMENT_VERSIONS } from './types.ts'
import { quoted } from './words.ts'
import { RESERVED_ACTIONS } from './vocabulary.generated.ts'

const LATER = 'in a later version of the format'
/** The last version that this program reads: what is reserved is not in it either. */
const NEWEST = EXPERIMENT_VERSIONS.at(-1)

/** Keys, by the object that will hold them, and what they will be for. */
const RESERVED_KEYS = {
  file: { codeTask: 'Tasks written in code come' },
  meta: { generator: 'The record of which program wrote a file comes' },
  world: {
    cues: 'Cues that change during a session come',
    onEnter: 'Actions on entering a world come',
    extraColliders: 'Invisible extra colliders come',
  },
  zone: { tags: 'Zone tags come' },
} as const

/** Kinds of objects: the words that `type` will be able to say. */
const RESERVED_NODE_TYPES: Record<string, string> = {
  template: 'Templates come',
  repeat: 'Repeated objects come',
  mesh: 'Mesh files come',
  floor: 'Floors with a polygon outline come',
}

/** How a task written in code could stand in place of `task`; F10 leaves its form to a later version. */
const CODE_TASK_KEYS = [
  'code', 'python', 'matlab', 'script', 'module', 'class', 'file', 'path', 'plugin', 'command', 'language',
  '$ref',
]
const TASK_KEYS = ['stateMachine', 'variables', 'buttons', 'guards', 'trials', 'end', 'record']

/** What a reserved event waits for (./content.ts finds them), and the dotted names (./names.ts). */
export const RESERVED_EVENTS = {
  input: 'Events of inputs such as a lick sensor come',
  message: 'Events of messages from other programs come',
  tag: 'Events of zone tags come',
  export: 'Names with a dot, which templates will give to their parts, come',
} as const

const hasAny = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  keys.some(key => Object.hasOwn(value, key))

export const isCodeTask = (task: unknown): boolean =>
  typeof task === 'string' || (isRecord(task) && !hasAny(task, TASK_KEYS) && hasAny(task, CODE_TASK_KEYS))

/** One TM106 for a reserved name, however often it is used: `what` as in "Zone tags come". */
export function reservedDiagnostic(what: string, name: string, pointers: readonly string[]): Diagnostic {
  const [first, ...related] = pointers as [string, ...string[]]
  const message = `${what} ${LATER}; format ${NEWEST} does not have ${quoted(name)}.`
  return problem('TM106', first, message, { related })
}

export interface ReservedNames {
  diagnostics: Diagnostic[]
  /** Places whose schema errors, there and further inside, are explained by a reserved name. */
  covered: Set<string>
}

export function reservedNames(file: unknown): ReservedNames {
  const uses = new Map<string, { what: string, pointers: string[] }>()
  const covered = new Set<string>()
  const use = (what: string, name: string, pointer: string, cover = pointer) => {
    const known = uses.get(name)
    if (known) known.pointers.push(pointer)
    else uses.set(name, { what, pointers: [pointer] })
    covered.add(cover)
  }
  const keys = (object: unknown, at: string, names: Record<string, string>) => {
    if (!isRecord(object)) return
    for (const [name, what] of Object.entries(names)) {
      if (Object.hasOwn(object, name)) use(what, name, `${at}/${name}`)
    }
  }
  const nodes = (list: unknown, listAt: string) => {
    for (const { entry: { type, children }, at } of objectsIn(list, listAt)) {
      if (typeof type === 'string' && Object.hasOwn(RESERVED_NODE_TYPES, type)) {
        use(RESERVED_NODE_TYPES[type]!, type, `${at}/type`, at)
      } else nodes(children, `${at}/children`)
    }
  }

  if (!isRecord(file)) return { diagnostics: [], covered }
  const diagnostics: Diagnostic[] = []
  keys(file, '', RESERVED_KEYS.file)
  keys(file.meta, '/meta', RESERVED_KEYS.meta)

  for (const [id, world] of Object.entries(isRecord(file.worlds) ? file.worlds : {})) {
    if (!isRecord(world)) continue
    const at = `/worlds/${pointerToken(id)}`
    if (Object.hasOwn(world, '$ref')) {
      use('Worlds in files of their own come', '$ref', `${at}/$ref`, at)
      continue
    }
    keys(world, at, RESERVED_KEYS.world)
    for (const [zone, value] of Object.entries(isRecord(world.zones) ? world.zones : {})) {
      keys(value, `${at}/zones/${pointerToken(zone)}`, RESERVED_KEYS.zone)
    }
    nodes(world.objects, `${at}/objects`)
  }

  if (isCodeTask(file.task)) {
    covered.add('/task')
    diagnostics.push(problem('TM106', '/task', `Tasks written in code come ${LATER}; `
      + `in format ${NEWEST} the task is a state machine in this file.`))
  } else {
    for (const { action, at } of readMachine(file).actions) {
      for (const name of RESERVED_ACTIONS) {
        if (Object.hasOwn(action, name)) use(`The action ${name} comes`, name, `${at}/${name}`, at)
      }
    }
  }
  for (const [name, { what, pointers }] of uses) diagnostics.push(reservedDiagnostic(what, name, pointers))
  return { diagnostics, covered }
}

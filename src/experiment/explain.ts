// Schema errors as diagnostics (ADR-0005 Validation 2; plan item TS-03): one per mistake, in words an
// experimenter understands, with a fix where one is certain. Ajv reports what each keyword sees, which
// is often several errors for one mistake: a misspelt "size" is an unknown key and a missing one, and a
// misspelt "cancel" leaves a timer that neither starts nor stops. So the keys of an object are
// explained together: first what the unknown ones were meant to be, then what is still missing.
//
// Not explained here: names (./names.ts, which knows what refers to them), names of a later version
// (./reserved.ts), and the format and version of the file (./validate.ts).
import { pointerKeys, pointerToken, valueAt } from './diagnostics.ts'
import type { Diagnostic, PatchOperation } from './diagnostics.ts'
import type { Repair } from './draft.ts'
import { FORMER_ACTIONS } from './formerActions.ts'
import { isRecord, mend } from './mend.ts'
import type { Mended } from './mend.ts'
import { adds, moves, problem, removes, writes } from './report.ts'
import type { Fix } from './report.ts'
import { definitionOf, hasForm, kindOf, schemaAt, schemaErrors, schemaFor } from './schema.ts'
import type { SchemaError } from './schema.ts'
import { closest, meantKey, meantValue, nearlySame, otherKey, wasNamed } from './suggest.ts'
import type { Fit } from './suggest.ts'
import { COMPARISONS } from './types.ts'
import { neededVersion } from './version.ts'
import { capital, expected, listed, placeOf, quoted, shown } from './words.ts'
import { PHASE1_ACTIONS } from './vocabulary.generated.ts'

type Dictionary = Record<string, unknown>

export interface Finding {
  diagnostic: Diagnostic
  /** Tells findings at one pointer apart: the key that is missing. */
  about?: string
  /** Turns the file into what was meant, so that what lies inside can be checked too. */
  repair?: Repair
  /** True if part of the file could not be understood: checks of the whole task then say nothing. */
  unclear?: boolean
}

export interface Explained {
  findings: Finding[]
  /** Pointers of names that break ADR-0005 F4's pattern, for the checks that know who uses them. */
  names: string[]
}

/** Errors about which keys an object has; the others are about a value. */
const KEY_RULES = new Set([
  'required', 'additionalProperties', 'minProperties', 'maxProperties', 'oneOf', 'not', 'dependentRequired',
])
const VECTORS = new Set(['/$defs/vec2', '/$defs/vec3', '/$defs/size2', '/$defs/size3'])
/** Objects whose form is decided by which of their keys are there. */
const ONE_OF = new Set([
  '/$defs/action', '/$defs/reward', '/$defs/timer', '/$defs/source', '/$defs/assignment', '/$defs/guard',
  '/$defs/factor',
])

const parentOf = (pointer: string): string => pointer.slice(0, pointer.lastIndexOf('/'))
const child = (pointer: string, key: string): string => `${pointer}/${pointerToken(key)}`
const propertySchema = (owner: string, key: string): string =>
  definitionOf(`${owner}/properties/${pointerToken(key)}`)
const keysOf = (owner: string): string[] => Object.keys(schemaAt(owner).properties ?? {})

function isCovered(where: string, covered: ReadonlySet<string>): boolean {
  if (!covered.size) return false
  for (let pointer = where; ; pointer = parentOf(pointer)) {
    if (covered.has(pointer)) return true
    if (pointer === '') return false
  }
}

/** What has to be a name if it is a text. */
const NAMES = new Set([
  '/$defs/id', '/$defs/guardRef', '/$defs/switchWorld', '/$defs/worldRef', '/$defs/countOf',
])

/** The place of a name that breaks the rule for names: a key is found at its member, a value at itself. */
function badNameAt(file: unknown, { where, keyword, params, name }: SchemaError): string | null {
  if (name !== undefined) return child(where, name)
  if (keyword === 'propertyNames') return child(where, String(params.propertyName))
  return keyword === 'pattern' && NAMES.has(schemaFor(file, where) ?? '') ? where : null
}

/** Errors that others put into words: a missing "start" (./names.ts). */
const isElsewhere = ({ where, keyword, params }: SchemaError): boolean =>
  keyword === 'required' && params.missingProperty === 'start' && /^\/worlds\/[^/]*\/spawns$/.test(where)

/** Explains the schema errors of a file, except at and below the pointers in `covered`. */
export function explain(
  file: unknown, errors: readonly SchemaError[], covered: ReadonlySet<string>,
): Explained {
  const groups = new Map<string, SchemaError[]>()
  const names = new Set<string>()
  for (const error of errors) {
    const badName = badNameAt(file, error)
    if (badName !== null) {
      if (!isCovered(badName, covered)) names.add(badName)
      continue
    }
    let { where } = error
    const { additionalProperty: key } = error.params
    const subject = error.keyword === 'additionalProperties' ? child(where, String(key)) : where
    if (isCovered(subject, covered) || isElsewhere(error)) continue
    // A vector is one value: [0, "5", "x"] is one mistake
    const holder = parentOf(where)
    if (VECTORS.has(schemaFor(file, holder) ?? '') && Array.isArray(valueAt(file, holder))) where = holder
    const group = groups.get(where)
    if (group) group.push(error)
    else groups.set(where, [error])
  }
  const findings: Finding[] = []
  for (const [where, group] of groups) {
    const isObject = !group.some(({ keyword }) => keyword === 'type')
    const aboutKeys = isObject && group.some(({ keyword }) => KEY_RULES.has(keyword))
    findings.push(...(aboutKeys ? explainKeys(file, where, group) : [explainValue(file, where)]))
  }
  return { findings, names: [...names] }
}

// ---- values ----

function mustBe(file: unknown, where: string, schema: string, key?: string): string {
  // Of a condition with a name placeOf() gives that name, whatever part of it is meant
  const parts = where.startsWith('/task/guards/') ? pointerKeys(where).slice(3) : []
  const last = parts.at(-1), isEntry = last !== undefined && /^\d+$/.test(last)
  const part = last === undefined ? ''
    : isEntry ? `entry ${Number(last) + 1} of ${quoted(parts.at(-2))} of ` : `${quoted(last)} of `
  return `${capital(part + placeOf(file, where))} must be ${expected(schema, key)}, `
    + `not ${shown(valueAt(file, where))}.`
}

function explainValue(file: unknown, where: string): Finding {
  const value = valueAt(file, where)
  const schema = schemaFor(file, where) ?? ''
  const holderAt = parentOf(where)
  const key = where.slice(holderAt.length + 1)
  const wrong = (fix?: Fix, didYouMean?: string) =>
    problem('TM105', where, mustBe(file, where, schema, key), { fix, didYouMean })

  const meant = typeof value === 'string' ? meantValue(value, choicesOf(schema)) : null
  if (meant !== null) {
    return { diagnostic: wrong(writes(`Change it to ${quoted(meant)}`, meant, where), meant) }
  }
  const mended = mend(value, schema)
  if (mended) return rewritten(wrong(writes(writing(mended), mended.value, where)), where, mended)

  // null stands for "nothing", and a key with nothing to say is left out
  if (value === null && !isRequired(file, where)) {
    return { diagnostic: wrong(removes(`Remove ${quoted(key)}`, where)), unclear: true }
  }
  const holder = valueAt(file, holderAt)
  const kind = kindOf(schemaFor(file, holderAt) ?? '', holder)
  if (isRecord(holder) && keysOf(kind).includes(key)) {
    const free = keysOf(kind).filter(name => holder[name] === undefined)
    const other = otherKey(key, free, name => fitUnder(kind, name, value))
    if (other) {
      const fix = moves(`Rename ${quoted(key)} to ${quoted(other)}`, where, child(holderAt, other))
      return { diagnostic: wrong(fix, other), unclear: true }
    }
  }
  return { diagnostic: wrong(), unclear: true }
}

/** The words a value can be: those of `display`, or "start" where a trial can also be an object. */
function choicesOf(schema: string): string[] {
  const node = schemaAt(kindOf(schema, ''))
  return (node.enum ?? [node.const]).filter((choice): choice is string => typeof choice === 'string')
}

const writing = ({ value, form }: Mended): string => (form ? `Write it as ${form}` : `Write ${shown(value)}`)

const originsAt = (where: string, mended: Mended): Record<string, string[]> =>
  Object.fromEntries(Object.entries(mended.origins ?? {}).map(([pointer, keys]) => [where + pointer, keys]))

/** A finding whose fix writes the value in the form that was meant. */
const rewritten = (diagnostic: Diagnostic, where: string, mended: Mended): Finding =>
  ({ diagnostic, repair: { patch: diagnostic.fix!.patch, origins: originsAt(where, mended) } })

/** Whether the object that holds the value at a pointer needs it. */
function isRequired(file: unknown, where: string): boolean {
  const parent = parentOf(where)
  const holder = valueAt(file, parent)
  const schema = schemaFor(file, parent)
  if (schema === null || !isRecord(holder)) return true
  const key = where.slice(parent.length + 1)
  const without = Object.fromEntries(Object.entries(holder).filter(([name]) => pointerToken(name) !== key))
  return schemaErrors(schema, without).some(error => error.where === '')
}

// ---- keys ----

function explainKeys(file: unknown, where: string, errors: readonly SchemaError[]): Finding[] {
  const object = valueAt(file, where) as Dictionary
  const declared = schemaFor(file, where) ?? ''
  const owner = kindOf(declared, object)
  // {"trial": {"start": {}}}: a plain value was wrapped in an object
  if (owner !== declared && !schemaAt(definitionOf(declared)).allOf) {
    const mended = mend(object, declared)
    if (mended) {
      const fix = writes(writing(mended), mended.value, where)
      return [rewritten(problem('TM105', where, mustBe(file, where, declared), { fix }), where, mended)]
    }
  }
  if (schemaAt(owner).allOf) return [explainMissingType(file, where, object, owner)]
  const otherKind = explainOtherKind(file, where, object, declared, errors)
  if (otherKind) return [otherKind]

  const unknown = errors.filter(({ keyword }) => keyword === 'additionalProperties')
    .map(({ params }) => String(params.additionalProperty))
  if (owner === '/$defs/action' && Object.keys(object).length === 1) {
    const former = explainFormerAction(file, where, unknown[0], object)
    if (former) return [former]
  }
  const free = new Set(keysOf(owner).filter(name => object[name] === undefined))
  const present = keysOf(owner).filter(name => !free.has(name))
  const misspelt: Finding[] = []
  const strange: Finding[] = []
  // The object with the keys that were meant, and without those that mean nothing
  let repaired = object
  const rename = (from: string, to: string) => {
    repaired = Object.fromEntries(Object.entries(repaired).map(([key, value]) =>
      [key === from ? to : key, value]))
  }
  const spelledOut = explainParts(file, where, object, owner, unknown)
  if (spelledOut) {
    misspelt.push(spelledOut.finding)
    repaired = spelledOut.repaired
    free.delete(spelledOut.whole)
  }
  for (const key of unknown) {
    if (spelledOut?.parts.includes(key)) continue
    const meant = meantKey(key, [...free], candidate => fitUnder(owner, candidate, object[key]))
    if (meant === null) {
      strange.push(explainUnknownKey(file, where, key, owner, present))
      repaired = Object.fromEntries(Object.entries(repaired).filter(([name]) => name !== key))
    } else {
      free.delete(meant)
      misspelt.push(explainMisspeltKey(file, where, key, meant, owner))
      rename(key, meant)
    }
  }
  if (ONE_OF.has(owner)) {
    // Written in another form altogether, such as {"kind": "reward", "amount": 5}: one mistake
    if (strange.length > 1 || (!strange.length && !Object.keys(object).length)) {
      return [explainKeySet(file, where, object, owner)]
    }
    if (strange.length) {
      // Without the strange key the object may say nothing any more; then removing it is no repair
      if (schemaErrors(owner, repaired).some(error => error.where === '')) delete strange[0]!.diagnostic.fix
      return [...misspelt, ...strange]
    }
  }
  // What the object lacks, or has too much of, once its keys are what they were meant to be
  const rest = schemaErrors(owner, repaired)
    .filter(error => error.where === '' && KEY_RULES.has(error.keyword))
  const missing = rest.filter(({ keyword }) => keyword === 'required')
  const others = missing.length < rest.length ? [explainKeySet(file, where, repaired, owner)]
    : missing.map(({ params }) => explainMissingKey(file, where, String(params.missingProperty), owner))
  return [...misspelt, ...strange, ...others]
}

function fitUnder(owner: string, key: string, value: unknown): Fit {
  const schema = propertySchema(owner, key)
  return hasForm(schema, value) ? 'as it is' : mend(value, schema) ? 'in another form' : 'not'
}

/** Vectors that other formats write as keys of the object itself, as three.js names the sides of a box. */
const SPELLED_OUT = [
  { whole: 'size', parts: ['width', 'height', 'depth'] }, { whole: 'size', parts: ['width', 'height'] },
  { whole: 'position', parts: ['x', 'y', 'z'] },
]

function explainParts(
  file: unknown, where: string, object: Dictionary, owner: string, unknown: readonly string[],
): { whole: string, parts: string[], repaired: Dictionary, finding: Finding } | null {
  for (const { whole, parts } of SPELLED_OUT) {
    const isMissing = keysOf(owner).includes(whole) && object[whole] === undefined
    if (!isMissing || !parts.every(part => unknown.includes(part))) continue
    const schema = propertySchema(owner, whole)
    const value = parts.map(part => object[part])
    if (schemaErrors(schema, value).length) continue
    const { label, patch } = adds(`Write ${quoted(whole)}: ${shown(value)}`, child(where, whole), value)
    for (const part of parts) patch.push({ op: 'remove', path: child(where, part) })
    const [first, ...related] = parts.map(part => child(where, part)) as [string]
    const message = `Unknown keys ${listed(parts)} in ${placeOf(file, where)}, `
      + `which must have ${quoted(whole)}: ${expected(schema)}.`
    const diagnostic = problem('TM103', first, message,
      { didYouMean: whole, related, fix: { label, patch } })
    const rest = Object.fromEntries(Object.entries(object).filter(([key]) => !parts.includes(key)))
    return { whole, parts, repaired: { ...rest, [whole]: value }, finding: { diagnostic, repair: { patch } } }
  }
  return null
}

function explainMisspeltKey(
  file: unknown, where: string, key: string, meant: string, owner: string,
): Finding {
  const value = (valueAt(file, where) as Dictionary)[key]
  const schema = propertySchema(owner, meant)
  const from = child(where, key), path = child(where, meant)
  const lacks = schemaAt(owner).required?.includes(meant) ? `, which has no ${quoted(meant)}` : ''
  const message = `Unknown key ${quoted(key)} in ${placeOf(file, where)}${lacks}.`
  const fits = hasForm(schema, value)
  const mended = fits ? null : mend(value, schema)
  // Another word for the key is only a guess if the value does not fit; what is wrong with the value
  // of a misspelt key is a mistake of its own
  if (!fits && !mended && !nearlySame(key, meant) && !wasNamed(meant, key)) {
    return { diagnostic: problem('TM103', from, message, { didYouMean: meant }), unclear: true }
  }
  const { label, patch } = moves(`Rename ${quoted(key)} to ${quoted(meant)}`, from, path)
  const fix = { label, patch }
  if (mended) {
    fix.label += ` and ${writing(mended).replace('Write', 'write')}`
    patch.push({ op: 'replace', path, value: mended.value })
  }
  const origins = { [path]: [key], ...(mended ? originsAt(path, mended) : {}) }
  const diagnostic = problem('TM103', from, message, { didYouMean: meant, fix })
  return { diagnostic, repair: { patch, origins } }
}

/** Keys that people put in the wrong place, and where that place is. */
const MISPLACED: ReadonlyArray<{ owners: RegExp, keys: readonly string[], hint: string }> = [
  {
    owners: /^\/\$defs\/(?:box|plane|cylinder|sphere|wall)$/,
    keys: ['color', 'texture', 'opacity', 'shading', 'emissive', 'roughness', 'metalness', 'side'],
    hint: 'a look belongs to a material, which the object names with "material"',
  },
  {
    owners: /^\/\$defs\/wall$/,
    keys: ['position', 'yaw', 'rotation', 'size', 'length'],
    hint: 'the points "from" and "to" say where a wall stands',
  },
  {
    owners: /^(?:|\/\$defs\/world)$/,
    keys: [
      'rig', 'agent', 'eyeHeight', 'player', 'camera', 'physics', 'devices', 'calibration', 'locomotion',
    ],
    hint: 'what belongs to a rig is in the rig file, which is chosen when a session starts',
  },
  {
    owners: /^$/,
    keys: ['objects', 'materials', 'textures', 'lights', 'zones', 'spawns', 'environment', 'fall', 'gravity'],
    hint: 'it belongs into the world, in "worlds"',
  },
  {
    owners: /^$/,
    keys: ['title', 'description', 'name', 'authors', 'license'],
    hint: 'texts about the experiment belong into "meta"',
  },
  {
    owners: /^(?:|\/\$defs\/world)$/,
    keys: ['stateMachine', 'variables', 'guards', 'trials', 'states'],
    hint: 'it belongs into the "task" of the file',
  },
  {
    owners: /^\/\$defs\/trialCount$/,
    keys: ['initial', 'enum', 'resetEachTrial'],
    hint: 'one that counts over the last trials begins at 0 and goes by itself',
  },
  {
    owners: /^\/\$defs\/trialCount$/,
    keys: ['setting'],
    hint: 'one that counts over the last trials goes by itself, and all that an operator can do with it is to begin it anew, with a button that sets it to 0',
  },
]

function explainUnknownKey(
  file: unknown, where: string, key: string, owner: string, present: readonly string[],
): Finding {
  const pointer = child(where, key)
  const hint = MISPLACED.find(({ owners, keys }) => owners.test(owner) && keys.includes(key))?.hint
  // The key that was meant may be there already
  const twin = hint === undefined ? closest(key, present) : null
  const why = hint ? `; ${hint}` : twin !== null ? `, besides ${quoted(twin)}`
    : ONE_OF.has(owner) ? `, which must be ${expected(owner)}` : ''
  const diagnostic = problem('TM103', pointer, `Unknown key ${quoted(key)} in ${placeOf(file, where)}${why}.`,
    { fix: removes(`Remove ${quoted(key)}`, pointer), ...(twin === null ? {} : { didYouMean: twin }) })
  return { diagnostic, unclear: true }
}

function explainMissingKey(file: unknown, where: string, key: string, owner: string): Finding {
  const message = `${capital(placeOf(file, where))} has no ${quoted(key)}; `
    + `it must be ${expected(`${owner}/properties/${key}`, key)}.`
  const value = onlyValue(file, where, key, owner)
  const fix = value === undefined ? undefined
    : adds(`Add ${quoted(key)}: ${shown(value)}`, child(where, key), value)
  return { diagnostic: problem('TM104', where, message, { fix }), about: key, unclear: true }
}

/** The value of a missing key, where only one makes sense. */
function onlyValue(file: unknown, where: string, key: string, owner: string): unknown {
  const constant = schemaAt(propertySchema(owner, key)).const
  if (constant !== undefined) return constant
  const object = valueAt(file, where) as Dictionary
  switch (`${owner}/${key}`) {
    case '/version': return neededVersion(file)
    case '/initialWorld': return onlyKey((file as Dictionary).worlds)
    case '/$defs/world/spawns': return { start: { position: [0, 0, 0] } }
    case '/$defs/world/objects': return []
    case '/$defs/stateMachine/initial': return onlyKey(object.states)
  }
  // Nothing in the file refers to an object by its id, so any free one will do
  if (key !== 'id' || typeof object.type !== 'string') return undefined
  const [, , world] = where.split('/')
  return freeNodeId(valueAt(file, `/worlds/${world}/objects`), object.type)
}

const onlyKey = (value: unknown): string | undefined =>
  (isRecord(value) && Object.keys(value).length === 1 ? Object.keys(value)[0] : undefined)

function freeNodeId(objects: unknown, type: string): string {
  const ids = new Set<string>()
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return
    for (const node of list as unknown[]) {
      if (!isRecord(node)) continue
      if (typeof node.id === 'string') ids.add(node.id.toLowerCase())
      walk(node.children)
    }
  }
  walk(objects)
  for (let i = 1; ; i++) if (!ids.has(`${type}${i}`)) return `${type}${i}`
}

/** An object, a light or the fog whose `type` is missing, or written under another key. */
function explainMissingType(file: unknown, where: string, object: Dictionary, owner: string): Finding {
  const { allOf, properties } = schemaAt(owner)
  const known = new Set(allOf!.flatMap((_, i) => keysOf(definitionOf(`${owner}/allOf/${i}/then`))))
  const kinds = properties!.type!.enum as string[]
  const isType = (key: string) => meantKey(key, ['type'], () => 'not') !== null
    && typeof object[key] === 'string' && (kinds.includes(object[key]) || nearlySame(key, 'type'))
  const other = Object.keys(object).find(key => !known.has(key) && isType(key))
  return other === undefined ? explainMissingKey(file, where, 'type', owner)
    : explainMisspeltKey(file, where, other, 'type', owner)
}

/**
 * An object that has everything another kind needs and not what its own does: a "wall" with a size and
 * a position is a box. Null if no other kind explains all of its keys, or if more than one does.
 */
function explainOtherKind(
  file: unknown, where: string, object: Dictionary, declared: string, errors: readonly SchemaError[],
): Finding | null {
  const kinds = schemaAt(definitionOf(declared)).properties?.type?.enum as string[] | undefined
  const errorsOf = (rule: string) => errors.filter(({ keyword }) => keyword === rule)
  const [strange] = errorsOf('additionalProperties').map(({ params }) => params.additionalProperty)
  const missing = errorsOf('required').map(({ params }) => params.missingProperty)
  if (!kinds || strange === undefined || !missing.length) return null
  const [type, more] = kinds.filter(kind =>
    kind !== object.type && !schemaErrors(declared, { ...object, type: kind }).length)
  if (type === undefined || more !== undefined) return null
  const at = child(where, 'type')
  const fix = writes(`Change it to ${quoted(type)}`, type, at)
  const message = `${capital(placeOf(file, where))} has the keys of the type ${quoted(type)}, `
    + `such as ${quoted(strange)}, but not its own ${listed(missing)}.`
  const diagnostic = problem('TM105', at, message, { didYouMean: type, fix })
  return { diagnostic, repair: { patch: fix.patch } }
}

/** An object whose keys are all known but do not go together. */
function explainKeySet(file: unknown, where: string, object: Dictionary, owner: string): Finding {
  const place = capital(placeOf(file, where))
  const wrong = (message: string, fix?: Fix) => problem('TM105', where, message, { fix })
  const keys = Object.keys(object)
  if ('yaw' in object && 'rotation' in object) {
    const { yaw, rotation } = object
    const idle = yaw === 0 ? 'yaw'
      : Array.isArray(rotation) && rotation.every(angle => angle === 0) ? 'rotation' : null
    const fix = idle === null ? undefined : removes(`Remove ${quoted(idle)}`, child(where, idle))
    const message = `${place} has both "yaw" and "rotation"; only one of them can say how it is turned.`
    return { diagnostic: wrong(message, fix) }
  }
  if (owner === '/$defs/timer' && 'duration' in object && 'durationMs' in object) {
    return { diagnostic: wrong(`${place} has both "duration" and "durationMs"; only one of them can say how long the `
      + 'timer runs.') }
  }
  if (owner === '/$defs/guard') {
    // {"var": "n", "ge": 1, "lt": 5}: both have to hold
    const parts = COMPARISONS.filter(operator => operator in object)
    const [source = '', ...more] = keys.filter(key => !(COMPARISONS as readonly string[]).includes(key))
    const all = parts.map(operator => ({ [source]: object[source], [operator]: object[operator] }))
    if (parts.length > 1 && source && !more.length && hasForm(owner, { all })) {
      const message = `${place} makes ${parts.length} comparisons, but one condition makes one; `
        + '{"all": […]} joins several.'
      return { diagnostic: wrong(message, writes('Join them with "all"', { all }, where)) }
    }
  }
  if (owner === '/$defs/factor' && keys.length > 1) {
    // {"choice": [...], "maxRun": 3}: what belongs to one way of drawing stands beside another one
    const [strange, of] = Object.entries(schemaAt(owner).dependentRequired!)
      .find(([key, needed]) => key in object && !needed.some(other => other in object)) ?? []
    if (of) return { diagnostic: wrong(`${place} has ${quoted(strange)}, which goes with ${listed(of)} only.`), unclear: true }
  }
  if (owner === '/$defs/action' && keys.length > 1) {
    if (keys.every(key => (PHASE1_ACTIONS as readonly string[]).includes(key))) {
      const message = `${place} has ${keys.length > 2 ? '' : 'both '}${listed(keys)}, but each action is an `
        + 'object of its own.'
      // The checks of the task read every key of an action, so nothing is lost on them
      return { diagnostic: wrong(message, splitAction(where, object)) }
    }
    // {"type": "freeze", "value": true}, or {"type": "reward", "durationMs": 70}
    const { type, action = type, name = action, ...rest } = object
    const from = Object.keys(rest).join() === 'value' ? ['value'] : []
    const value = typeof name === 'string' && { [name]: from.length ? rest.value : rest }
    if (value && isAction(value)) {
      const fix = writes(`Write ${shown(value)}`, value, where)
      const origins = { [`/${name}`]: from }
      return rewritten(wrong(mustBe(file, where, owner), fix), where, { value, origins })
    }
  }
  return { diagnostic: wrong(`${place} must be ${expected(owner)}, not ${shown(object)}.`), unclear: true }
}

/** Whether a value is an action; a name of the wrong form in it is a mistake of its own (./names.ts). */
const isAction = (value: unknown): boolean =>
  schemaErrors('/$defs/action', value).every(({ keyword }) => keyword === 'pattern')

/** Every key of an action as an action of its own, in the order in which they are written. */
function splitAction(where: string, object: Dictionary): Fix {
  const index = Number(where.slice(where.lastIndexOf('/') + 1))
  const patch = Object.entries(object).map(([key, value], i): PatchOperation => (i === 0
    ? { op: 'replace', path: where, value: { [key]: value } }
    : { op: 'add', path: `${parentOf(where)}/${index + i}`, value: { [key]: value } }))
  return { label: `Make it ${patch.length} actions`, patch }
}

/** An action under the name and in the form it had before ADR-0005. */
function explainFormerAction(
  file: unknown, where: string, name: string | undefined, object: Dictionary,
): Finding | null {
  const former = FORMER_ACTIONS.find(({ names }) => name !== undefined && names.includes(name))
  if (!former) return null
  const { action, origins } = former.rewrite(object[name!])
  const [now] = Object.keys(action) as [string]
  const message = `Unknown key ${quoted(name)} in ${placeOf(file, where)}; `
    + `the action ${quoted(now)} has taken its place.`
  const at = child(where, name!)
  if (!isAction(action)) {
    return { diagnostic: problem('TM103', at, message, { didYouMean: now }), unclear: true }
  }
  const fix = writes(`Write ${shown(action)}`, action, where)
  return rewritten(problem('TM103', at, message, { didYouMean: now, fix }), where,
    { value: action, origins: { [`/${now}`]: [name!], ...origins } })
}

// Everything that is wrong with an experiment file as far as the file alone can tell (ADR-0005; plan item
// TS-03): the schema, names reserved for later versions, names and references, the task. The compiler
// runs it before it compiles, and the scene designer with every change, also while an object is being
// dragged: a file with 300 objects takes about 1 ms (test/frontend/experiment/validate.test.ts).
//
// One mistake gives one diagnostic. The schema errors are explained together (./explain.ts); what they
// make certain, such as a misspelt key, is repaired in a copy (./draft.ts), and the checks of names
// (./names.ts) and of the task (./task.ts) read that copy.
import { hasErrors, pointer as pointerTo, pointerKeys, sortDiagnostics, valueAt } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'
import { readContent } from './content.ts'
import { createDraft } from './draft.ts'
import type { Draft } from './draft.ts'
import { checkEdges } from './edges.ts'
import { explain } from './explain.ts'
import { isRecord } from './mend.ts'
import { checkNames, namePlaces } from './names.ts'
import { MAX_DEPTH } from './parse.ts'
import type { Certainty } from './ranges.ts'
import { problem, writes } from './report.ts'
import { reservedNames } from './reserved.ts'
import { compileSchema, schemaErrors } from './schema.ts'
import type { SchemaError } from './schema.ts'
import { closest } from './suggest.ts'
import { checkTask } from './task.ts'
import { checkUnused } from './unused.ts'
import { EXPERIMENT_FORMAT, EXPERIMENT_VERSION, EXPERIMENT_VERSIONS } from './types.ts'
import type { ExperimentFile } from './types.ts'
import { isKnownVersion, neededVersion, newerUses } from './version.ts'
import { checkWorlds } from './world.ts'
import { capital, enumerated, expected, listed, placeOf, quoted, shown } from './words.ts'

/** Repairs can lie inside each other: a misspelt key in a list that was missing its brackets. */
const MAX_PASSES = 6
/** Where the order of the states is written, the guards that decide about it, and what comes in between. */
const FLOW = /^\/task(?:$|\/(?:stateMachine|guards|buttons)(?:\/|$))/
/** Actions that lead nowhere and start nothing: with a mistake in one, the states are as clear as before. */
const ASIDE = /\/(?:entry|exit|do)\/\d+\/(?:reward|teleport|freeze|display|set|endSession)(?:\/|$)/

/**
 * The diagnostics of a parsed experiment file, errors first and otherwise from the top of the file to
 * its end; empty for a file without a problem. If none of them breaks its form (breaksTheForm), the
 * value is an ExperimentFile (./types.ts), whatever the references and the task may lack.
 */
export function validateExperiment(value: unknown): Diagnostic[] {
  const { diagnostics, stop } = checkIdentity(value)
  if (stop) return diagnostics
  const errors = errorsOf(value)
  const draft = createDraft(value)
  const { flowIsKnown, badNames, doubtful } = errors.length ? checkSchema(draft, errors, diagnostics)
    : { flowIsKnown: true, badNames: [], doubtful: new Set<string>() }

  const content = readContent(draft.value)
  const certainty: Certainty = {
    flow: flowIsKnown && !content.unclear,
    doubtful: pointer => [...doubtful].some(place => isInside(place, pointer) || isInside(pointer, place)),
  }
  const { diagnostics: ofTask, places } = checkTask(draft.value, content, certainty)
  const found = [
    ...content.diagnostics,
    ...checkNames(draft.value, content),
    ...checkWorlds(draft.value),
    ...checkEdges(draft.value, content, certainty),
    ...checkVersion(draft.value),
    ...ofTask,
  ]
  const looked = badNames.length ? namePlaces(content) : new Set<string>()
  for (const pointer of badNames) if (!looked.has(pointer)) found.push(badName(draft.value, pointer))
  diagnostics.push(...found.map(draft.asWritten))

  if (!hasErrors(diagnostics)) {
    if (errors.length) diagnostics.push(unexplained(value, errors[0]!))
    else diagnostics.push(...checkUnused(content, places))
  }
  return sortDiagnostics(inFileOrder(value, diagnostics))
}

/**
 * Does what the first checks of a session would otherwise wait for, about 130 ms: the schema is compiled
 * and the checks run once. For a program such as the scene designer, which checks a file on every frame
 * of a drag, to call while it is idle. Calling it again costs nothing.
 */
export function warmValidator(): void {
  compileSchema()
  // One of every kind of thing that is looked up on the first use, and a mistake to put into words
  const start = { position: [0, 0, 0] }
  const walls = [{ type: 'wall', id: 'w', from: [0, 0], to: [1, 0], heigth: 1 }]
  const states = { s: { on: { 'timer:t': [{ do: [{ endSession: {} }] }] } } }
  validateExperiment({
    format: EXPERIMENT_FORMAT, version: EXPERIMENT_VERSION, units: { length: 'cm' }, initialWorld: 'a',
    worlds: { a: { fall: 'none', objects: walls, spawns: { start } } },
    task: { stateMachine: { initial: 's', states } },
  })
}

/**
 * Whether a diagnostic says that a part of the file does not have the form that ./types.ts promises: an
 * error of the text or the schema (TM1xx), but not a `version` that is only lower than what the file uses.
 */
export const breaksTheForm = (file: unknown, { severity, code, pointer }: Diagnostic): boolean =>
  severity === 'error' && code.startsWith('TM1')
  && !(code === 'TM107' && pointer === '/version' && isKnownVersion(valueAt(file, pointer)))

/** Whether a value with these diagnostics has the form of an experiment file, whatever else is wrong. */
export const hasTheForm = (value: unknown, found: readonly Diagnostic[]): value is ExperimentFile =>
  !found.some(diagnostic => breaksTheForm(value, diagnostic))

/** The errors of the schema, without those about the values that checkIdentity has judged. */
const errorsOf = (file: unknown): SchemaError[] =>
  schemaErrors('', file).filter(({ where }) => where !== '/format' && where !== '/version')

interface Identity {
  diagnostics: Diagnostic[]
  /** True if the file is something else: then nothing more can be said about it. */
  stop: boolean
}

const nothingMore = (code: string, pointer: string, message: string): Identity =>
  ({ diagnostics: [problem(code, pointer, message)], stop: true })

/**
 * The keys to something that stands in more brackets than the parser reads (./parse.ts), or null. An editor
 * can make such a value, for example by grouping a group again and again, but nobody could open its file.
 */
function wayTooDeep(value: unknown, left: number): Array<string | number> | null {
  if (typeof value !== 'object' || value === null) return null
  if (left === 0) return []
  if (Array.isArray(value)) {
    // Not as the keys of an object, which would take ten times as long: this runs on every frame of a drag
    for (let i = 0; i < value.length; i++) {
      const way = wayTooDeep(value[i], left - 1)
      if (way) return [i, ...way]
    }
    return null
  }
  for (const key in value) {
    const way = wayTooDeep((value as Record<string, unknown>)[key], left - 1)
    if (way) return [key, ...way]
  }
  return null
}

/** Whether this is an experiment file of the version this program reads (ADR-0005 F6). */
function checkIdentity(file: unknown): Identity {
  if (!isRecord(file)) {
    return nothingMore('TM105', '',
      `The file must hold an experiment, an object { … }, not ${shown(file)}.`)
  }
  const tooDeep = wayTooDeep(file, MAX_DEPTH)
  if (tooDeep) {
    const at = pointerTo(...tooDeep.slice(0, 4)) // as far as an object, a condition or a state
    return nothingMore('TM105', at, `${capital(placeOf(file, at))} has too many things inside each other: in a `
      + `file, brackets can stand in brackets at most ${MAX_DEPTH} deep.`)
  }
  const { format, version, worlds, objects } = file
  if (format === undefined && version === undefined && worlds === undefined) {
    return nothingMore('TM107', '', Array.isArray(objects)
      ? 'This is a maze of v0.3, not an experiment file; it has to be migrated first.'
      : 'This is not an experiment file: it has no "format", no "version" and no "worlds".')
  }
  const diagnostics: Diagnostic[] = []
  if (format !== undefined && format !== EXPERIMENT_FORMAT) {
    const message = `"format" must be ${quoted(EXPERIMENT_FORMAT)}, not ${shown(format)}.`
    if (typeof format !== 'string' || !closest(format, [EXPERIMENT_FORMAT])) {
      return nothingMore('TM107', '/format', `This is not an experiment file: ${message}`)
    }
    const fix = writes(`Change it to ${quoted(EXPERIMENT_FORMAT)}`, EXPERIMENT_FORMAT, '/format')
    diagnostics.push(problem('TM107', '/format', message, { didYouMean: EXPERIMENT_FORMAT, fix }))
  }
  if (version !== undefined && !isKnownVersion(version)) {
    const text = typeof version === 'string' ? version : ''
    if (/^\d+\.\d+$/.test(text)) {
      return nothingMore('TM107', '/version', `The file is written in format ${text}, but this three-maze `
        + `reads the formats ${EXPERIMENT_VERSIONS.join(' and ')}.`)
    }
    // 1.0 without quotes is the number 1, and 1.1 is 1.1; either way the content decides what it has to be
    const same = version === 1 || version === 1.1 || /^v?1(?:\.[01])?(?:\.0)*$/i.test(text)
    const needed = neededVersion(file)
    diagnostics.push(problem('TM105', '/version',
      `"version" must be ${listed(EXPERIMENT_VERSIONS, 'or')}, in quotes, not ${shown(version)}.`,
      same ? { fix: writes(`Write ${quoted(needed)}`, needed, '/version') } : {}))
  }
  return { diagnostics, stop: false }
}

/** A file that uses more than the version it says has: one diagnostic for all that it uses. */
function checkVersion(file: unknown): Diagnostic[] {
  const version = isRecord(file) ? file.version : undefined
  if (!isKnownVersion(version)) return []
  const needed = neededVersion(file)
  if (EXPERIMENT_VERSIONS.indexOf(version) >= EXPERIMENT_VERSIONS.indexOf(needed)) return []
  const uses = newerUses(file)
  const message = `The file says that it is of format ${version}, but it uses `
    + `${enumerated(uses.map(({ what }) => what))}, which came with format ${needed}.`
  return [problem('TM107', '/version', message, {
    related: uses.map(({ at }) => at), fix: writes(`Write "version": ${quoted(needed)}`, needed, '/version'),
  })]
}

const isInside = (inner: string, outer: string): boolean => inner === outer || inner.startsWith(`${outer}/`)

interface SchemaCheck {
  /** False if part of the state machine could not be understood. */
  flowIsKnown: boolean
  /** Pointers of names that break the pattern of ids. */
  badNames: string[]
  /** Pointers of values that were wrong, whatever was made of them. */
  doubtful: Set<string>
}

/** Explains the schema errors, adding to `diagnostics`, and repairs the draft as far as they allow it. */
function checkSchema(draft: Draft, errors: SchemaError[], diagnostics: Diagnostic[]): SchemaCheck {
  const told = new Set<string>()
  const doubtful = new Set<string>()
  let flowIsKnown = true
  let badNames: string[] = []
  for (let pass = 0; errors.length && pass < MAX_PASSES; pass++) {
    const { findings, names } = explain(draft.value, errors, reservedNames(draft.value).covered)
    badNames = names
    const asWritten = findings.map(({ diagnostic }) => draft.asWritten(diagnostic))
    let repaired = false
    findings.forEach((finding, i) => {
      const diagnostic = asWritten[i]!
      const about = `${diagnostic.code} ${diagnostic.pointer} ${finding.about ?? ''}`
      if (!told.has(about)) diagnostics.push(diagnostic)
      told.add(about)
      const { diagnostic: { code, pointer }, about: key } = finding
      if (code !== 'TM103') doubtful.add(key === undefined ? pointer : `${pointer}/${key}`)
      // An unknown key in a transition may have been its goto, one in an action the start of a timer
      if (finding.unclear && FLOW.test(pointer) && !ASIDE.test(pointer)) flowIsKnown = false
      if (finding.repair) {
        draft.repair(finding.repair)
        repaired = true
      }
    })
    if (!repaired) {
      // What is left are values; the later checks see the ones that were meant
      for (const { diagnostic: { didYouMean, fix } } of findings) {
        if (didYouMean !== undefined && fix) draft.repair({ patch: fix.patch })
      }
      break
    }
    errors = errorsOf(draft.value)
    badNames = []
  }
  diagnostics.push(...reservedNames(draft.value).diagnostics.map(draft.asWritten))
  return { flowIsKnown, badNames, doubtful }
}

/** A name of the wrong form in a place that no other check knows. */
const badName = (file: unknown, pointer: string): Diagnostic =>
  problem('TM105', pointer, `${capital(placeOf(file, pointer))} must be ${expected('/$defs/id')}.`)

/** The last resort: the schema refuses the file for a reason that nothing above has put into words. */
function unexplained(file: unknown, { where, keyword }: SchemaError): Diagnostic {
  const what = capital(placeOf(file, where))
  return problem('TM105', where,
    `${what} does not follow the format (${keyword}), and it is ${shown(valueAt(file, where))}.`)
}

/** Diagnostics in the order in which the file mentions their places. */
export function inFileOrder(file: unknown, list: readonly Diagnostic[]): Diagnostic[] {
  if (list.length < 2) return [...list]
  const orders = new Map<unknown, Map<string, number>>()
  const orderIn = (holder: Record<string, unknown>) => {
    let order = orders.get(holder)
    if (!order) orders.set(holder, order = new Map(Object.keys(holder).map((name, i) => [name, i])))
    return order
  }
  const places = new Map<Diagnostic, number[]>()
  for (const diagnostic of list) {
    let value = file
    places.set(diagnostic, pointerKeys(diagnostic.pointer).map((key) => {
      const holder = value
      const holds = typeof holder === 'object' && holder !== null
      value = holds ? (holder as Record<string, unknown>)[key] : undefined
      return isRecord(holder) ? orderIn(holder).get(key) ?? 0 : Number(key)
    }))
  }
  return [...list].sort((a, b) => {
    const p = places.get(a)!, q = places.get(b)!
    for (let i = 0; i < p.length && i < q.length; i++) if (p[i] !== q[i]) return p[i]! - q[i]!
    return p.length - q.length
  })
}

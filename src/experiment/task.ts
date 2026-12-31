// Checks of the task in an experiment file (plan item TS-03; diagnostics TM301-TM306): states nobody
// reaches or leaves, timers awaited but never started, comparisons that can never hold, transitions
// that would go round for ever, and values that do not exist when they are read.
//
// Only what is certain is reported. A guard may well keep a circle of `always` transitions from going
// round, so a circle through several states is an error only without guards. One transition that stays in
// its state and changes nothing that the guards there see is always one: it is taken never or for ever.
// And where part of the state machine could not be understood, nothing is said about what seems to be
// missing from it, because it may stand there. What is certain follows from how the task engine runs a
// task (src/task/engine.ts); the tests run both on the same tasks.
import { pointerKeys, pointerToken, valueAt } from './diagnostics.ts'
import type { Diagnostic } from './diagnostics.ts'
import { COMPARE } from './compare.ts'
import type {
  Assigned, Changed, Content, GuardContent, Name, Names, Operand, Source, SourceKind, State, TaskContent,
  Transition,
} from './content.ts'
import { whichThereAre } from './content.ts'
import { readGraph, reachedFrom, transitionsOf } from './graph.ts'
import type { Graph } from './graph.ts'
import { isRecord } from './mend.ts'
import { checkUses, grouped, ID, renames } from './names.ts'
import { checkOffers } from './offers.ts'
import { checkPlaces, holderOf, unreached } from './placeChecks.ts'
import { findPlaces, valuesOf } from './places.ts'
import type { Places, RangeFor } from './places.ts'
import { allows, describe, isScalar, leastRun, nameOf, overlap, rangeOf, shareType } from './ranges.ts'
import type { Certainty, Range } from './ranges.ts'
import { adds, moves, problem, removes, warning, writes } from './report.ts'
import { closest } from './suggest.ts'
import { TIMER_UNITS } from './timers.ts'
import type { Comparison, Id, Scalar } from './types.ts'
import { capital, listed, placeOf, quoted, shown } from './words.ts'

const parentOf = (pointer: string): string => pointer.slice(0, pointer.lastIndexOf('/'))
const pointersOf = (places: readonly Name[]): string[] => places.map(({ at }) => at)

export interface TaskCheck {
  diagnostics: Diagnostic[]
  /** Where the task can be in each state; null without a task, or where its flow could not be read. */
  places: Places | null
}

export function checkTask(file: unknown, content: Content, certainty: Certainty): TaskCheck {
  const { task } = content
  if (!task) return { diagnostics: checkWorldsAlone(file, content), places: null }
  const graph = readGraph(task)
  const rangeFor = (operand: Operand) => rangeOf(file, operand, certainty)
  const stuck = findStuck(task, graph, certainty)
  const { diagnostics: ofGuards, canBeDecided } = checkGuards(task)
  const unfit = findUnfitStarts(task, rangeFor), watched = new Map(unfit.map(({ at, name }) => [at, name]))
  const places = certainty.flow && canBeDecided
    ? findPlaces(file, content, graph, rangeFor, stuck, watched) : null
  const found = [
    ...checkTrials(file, content, task, certainty, places), ...checkValues(file, task, certainty), ...ofGuards,
    ...checkOffers(file, task, certainty),
  ]
  if (!places) return { diagnostics: found, places }
  // The outcomes there are stand in the actions of the state machine
  found.push(...checkUses(file, task.outcomes))
  found.push(...checkPlaces(file, content, places, rangeFor), ...checkCuts(task, graph))
  const circles = checkAlways(task, graph, stuck)
  // What goes round in a state for ever lacks a way out, which is not one more mistake
  const goesRound = (state: Diagnostic) =>
    circles.some(({ pointer }) => pointer.startsWith(`${state.pointer}/`))
  found.push(...circles, ...checkDeadEnds(file, task, graph, places).filter(state => !goesRound(state)))
  found.push(...checkNeverTaken(file, task))
  // Where a name leads nowhere, the state it was meant for may be or hold what seems to be missing
  if (!graph.unknown) {
    found.push(...checkTrialStarts(file, task, graph.start, places), ...checkTimers(file, task))
    found.push(...checkUnfitStarts(file, graph.start, unfit, places))
    // A circle may be the reason why the task comes no further: often a "goto" is missing in it
    if (!circles.length) found.push(...checkReached(task, graph))
  }
  return { diagnostics: found, places }
}

/** Without a task nothing leads from one world to another. */
function checkWorldsAlone(file: unknown, { worlds, worldIds: { used: [initial] } }: Content): Diagnostic[] {
  const hasTask = isRecord(file) && file.task !== undefined
  const others = worlds.filter(({ id }) => id !== initial?.name)
  return hasTask || others.length !== worlds.length - 1 || !others.length ? [] : [unreached(others)]
}

// ---- values ----

/** The allowed value that a wrong one was probably meant to be: a misspelt text, a number in quotes. */
function meantScalar(value: Scalar, range: Range): Scalar | null {
  const same = range.values?.find(allowed => String(allowed) === String(value))
  if (same !== undefined) return same
  if (typeof value !== 'string') return null
  if (range.values) return closest(value, range.values.filter((v): v is string => typeof v === 'string'))
  if (range.types.has('number') && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value)
  if (range.types.has('boolean') && /^(?:true|false)$/i.test(value)) return value.toLowerCase() === 'true'
  return null
}

/** A value that the file gives to a source, or compares it with, although it can never have it. */
interface Stray {
  kind: SourceKind
  name: string
  range: Range
  value: Scalar
  at: string
  /** What the file does with it: "The variable "choice" starts as". */
  does: string
  /** It is only asked whether the source has it. */
  isAsked?: boolean
}

/** One diagnostic for a value however often it is used: the value is wrong, or missing from the list. */
function explainStrays(file: unknown, strays: readonly Stray[], task: TaskContent): Diagnostic[] {
  const groups = new Map<string, Stray[]>()
  for (const stray of strays) {
    const key = `${stray.kind} ${stray.name} ${typeof stray.value} ${stray.value}`
    const group = groups.get(key)
    if (group) group.push(stray)
    else groups.set(key, [stray])
  }
  return [...groups.values()].map((group) => {
    const [{ kind, name, range, value, at, does, isAsked }] = group as [Stray]
    const places = group.map(stray => stray.at)
    const meant = meantScalar(value, range)
    // A number or a truth value in quotes is a text, which is easily overlooked
    const inQuotes = typeof value === 'string' && meant !== null && typeof meant !== 'string'
    const message = `${does} ${shown(value)}, but it ${describe(range)}${inQuotes ? ', without quotes' : ''}.`
    // Often the last block or factor that had the value has been taken out. The task can still be run
    if (kind !== 'var' && isAsked && meant === null) {
      return warning('TM304', at, `${message.slice(0, -1)}, so this comparison comes out the same every time.`,
        { related: places.slice(1) })
    }
    if (kind === 'var' && range.values && range.inLast === undefined && places.length > 1) {
      // Used again and again, the value is probably right, and its list lacks it or has it misspelt
      const list = `/task/variables/${pointerToken(name)}/enum`
      const entry = `${list}/${typeof meant === 'string' ? range.values.indexOf(meant) : -1}`
      if (valueAt(file, entry) === undefined) {
        const fix = adds(`Add ${shown(value)} to its values`, `${list}/-`, value)
        return problem('TM304', at, message, { related: places.slice(1), fix })
      }
      const used = [...task.comparisons.map(c => c.right), ...task.assignments.map(a => a.value)]
      const isUsed = used.some(operand => operand.kind === 'value' && operand.value === meant)
      if (!isUsed && valueAt(file, `${parentOf(list)}/initial`) !== meant) {
        const fix = writes(`Change ${shown(meant)} to ${shown(value)}`, value, entry)
        return problem('TM304', entry, message, { didYouMean: String(value), related: places, fix })
      }
    }
    return problem('TM304', at, message, {
      related: places.slice(1),
      ...(typeof meant === 'string' ? { didYouMean: meant } : {}),
      ...(meant === null ? {} : { fix: writes(`Change it to ${shown(meant)}`, meant, ...places) }),
    })
  })
}

function checkValues(file: unknown, task: TaskContent, certainty: Certainty): Diagnostic[] {
  const found: Diagnostic[] = []
  const strays: Stray[] = []
  // Two sources that have nothing in common
  const mismatches: Array<{ sources: Operand[], diagnostic: Diagnostic }> = []
  const rangeFor = (operand: Operand) => rangeOf(file, operand, certainty)

  for (const { name, at } of task.variables.defined) {
    const initial = valueAt(file, `${at}/initial`)
    const range = rangeFor({ kind: 'var', name, at })
    if (!range?.values || !isScalar(initial) || allows(range, initial)) continue
    const does = `The variable ${quoted(name)} starts as`
    strays.push({ kind: 'var', name, range, value: initial, at: `${at}/initial`, does })
  }

  /** Comparisons of a count that hold always or never, by what is to be said of them. */
  const idle = new Map<string, string[]>()
  for (const { left, operator, right } of task.comparisons) {
    const a = rangeFor(left), b = rangeFor(right)
    if (!a || !b || left.kind === 'value') continue
    const ordering = operator !== 'eq' && operator !== 'ne'
    const does = `${capital(nameOf(left))} is compared with`
    if (isSameEveryTime(operator, a, b)) {
      const other = right.kind === 'value' ? '' : ` and ${nameOf(right)} ${describe(b)}`
      const says = `${does} ${nameOf(right)}, but it ${describe(a)}${other}, so this comparison comes out the same `
        + 'every time.'
      idle.set(says, [...idle.get(says) ?? [], right.at])
      continue
    }
    // By size only the types matter: x < 5 is right for an x out of 1, 10 and 100
    if (!(ordering ? shareType(a, b) : overlap(a, b))) {
      if (right.kind === 'value') {
        const range = ordering ? { values: null, types: a.types } : a
        const { value, at } = right
        strays.push({ kind: left.kind, name: left.name, range, value, at, does, isAsked: !ordering })
      } else {
        const message = `${does} ${nameOf(right)}, but no value of the one is a value of the other.`
        const diagnostic = problem('TM304', right.at, message, { related: [left.at] })
        mismatches.push({ sources: [left, right], diagnostic })
      }
    } else if (ordering && !(a.types.has('number') && b.types.has('number'))) {
      const [culprit, range] = a.types.has('number') ? [right, b] : [left, a]
      const what = culprit.kind === 'value' ? 'is none' : describe(range)
      found.push(problem('TM306', culprit.at,
        `${quoted(operator)} compares numbers, but ${nameOf(culprit)} ${what}.`))
    }
  }

  for (const [says, [first, ...related]] of idle) found.push(warning('TM304', first!, says, { related }))

  const isOutcome = ({ name }: Name) => task.outcomes.defined.some(outcome => outcome.name === name)
  for (const { at, countOf, among } of task.counts.values()) {
    // One that is misspelt is not missing
    if (!among || certainty.doubtful(at) || ![...countOf, ...among].every(isOutcome)) continue
    for (const { name, at: place } of countOf) {
      if (among.some(one => one.name === name)) continue
      found.push(warning('TM304', place, `${capital(placeOf(file, at))} counts the outcome ${quoted(name)}, but `
        + '"among" does not have it: no trial that ended with it is counted.',
      { fix: adds(`Add ${quoted(name)} to "among"`, `${at}/among/-`, name) }))
    }
  }

  for (const assignment of task.assignments) {
    const { variable: name, value, adds: isAdded } = assignment
    if (task.counts.has(name)) {
      found.push(...checkCountSet(file, assignment))
      continue
    }
    const target: Operand = { kind: 'var', name, at: value.at }
    const range = rangeFor(target), given = rangeFor(value)
    if (!range || !given) continue
    if (isAdded) {
      if (value.kind === 'value' && typeof value.value !== 'number') continue // the schema has said so
      // What the sum will be is not known before the task runs; that both must be numbers is
      const [culprit, wrong] = range.types.has('number') ? [value, given] : [target, range]
      if (!wrong.types.has('number')) {
        found.push(problem('TM306', value.at,
          `"add" adds a number to a number, but ${nameOf(culprit)} ${describe(wrong)}.`))
      } else if (range.values && given.values && !sums(range, given).some(sum => allows(range, sum))) {
        const what = given.values.length === 1 ? shown(given.values[0]) : nameOf(value)
        found.push(problem('TM304', value.at,
          `Adding ${what} to the variable ${quoted(name)} never gives a value that it can have: it `
          + `${describe(range)}.`))
      }
      continue
    }
    const does = `The variable ${quoted(name)} is set to`
    if (value.kind === 'value') {
      const { value: written, at } = value
      if (!allows(range, written)) strays.push({ kind: 'var', name, range, value: written, at, does })
      continue
    }
    const stray = given.values?.find(v => !allows(range, v))
    if (stray === undefined && overlap(given, range)) continue
    const why = stray === undefined ? `which ${describe(given)}` : `which can be ${shown(stray)}`
    const message = `${does} ${nameOf(value)}, ${why}, but the variable ${describe(range)}.`
    mismatches.push({ sources: [target, value], diagnostic: problem('TM304', value.at, message) })
  }

  found.push(...explainStrays(file, strays, task))
  // A variable with a wrong value or list of values has been reported for that
  const blamed = new Set(strays.map(({ kind, name }) => `${kind} ${name}`))
  const isBlamed = (source: Operand) => source.kind !== 'value' && blamed.has(`${source.kind} ${source.name}`)
  for (const { sources, diagnostic } of mismatches) if (!sources.some(isBlamed)) found.push(diagnostic)

  found.push(...checkCounters(file, task, rangeFor))

  for (const { what: user, value, needs, fits } of numbersNeeded(task)) {
    const range = rangeFor(value)
    if (!range || value.kind === 'value') continue
    // That a count is 0 at first is said below, if it can be read then
    const candidates = range.inLast !== undefined ? []
      : range.values ?? (range.least === undefined ? [] : [range.least])
    const stray = candidates.find(v => !fits(v))
    const can = value.kind === 'var' && !range.values ? 'the operator can set to' : 'can be'
    let what = stray === undefined ? describe(range) : `${can} ${shown(stray)}`
    if (stray === undefined && range.types.has('number')) {
      // One of a variable without a list may be its first one only (checkUnfitStarts)
      const given = value.kind === 'var' ? valuesOf(value, task, rangeFor) : null
      if (!given?.length || given.some(fits)) continue
      what = `is never anything but ${listed(given, 'or')}`
    }
    const does = user === 'timer' ? 'A timer cannot run for' : 'A reward cannot be of the size of'
    found.push(problem('TM306', value.at, `${does} ${nameOf(value)}, which ${what}; it needs ${needs}.`))
  }
  return found
}

/**
 * Whether a comparison of a count over the last trials has the same outcome whatever the two sides are, such as
 * more than ten of ten. Of other numbers nobody knows how large they get.
 */
function isSameEveryTime(operator: Comparison, a: Range, b: Range): boolean {
  if ((a.inLast === undefined) === (b.inLast === undefined) || !shareType(a, b) || !a.values || !b.values) return false
  const outcomes = a.values.flatMap(value => b.values!.map(other => COMPARE[operator](value, other)))
  return new Set(outcomes).size === 1
}

/** A count goes by itself. All that an action can do is to begin it anew. */
function checkCountSet(file: unknown, { variable, value, adds: isAdded, at }: Assigned): Diagnostic[] {
  const it = `The variable ${quoted(variable)} counts by itself`
  if (isAdded) {
    if (value.kind === 'value' && typeof value.value !== 'number') return [] // the schema has said so
    const set = parentOf(at), isAlone = Object.keys(valueAt(file, set) as object).length === 1
    return [problem('TM304', at, `${it}, so nothing can be added to it.`,
      { fix: removes('Remove the assignment', isAlone ? parentOf(set) : at) })]
  }
  const given = value.kind === 'value' ? value.value : null
  if (given === 0) return []
  const isNothing = given === '0' || given === '' || given === false
  return [problem('TM304', at, `${it}: it cannot be set to ${nameOf(value)}, only to 0, which begins it anew.`,
    isNothing ? { fix: writes('Change it to 0', 0, at) } : {})]
}

/** Where an action needs a number, and which ones will do. */
interface NumberNeeded {
  what: 'timer' | 'reward'
  value: Operand
  needs: string
  fits: (value: Scalar) => boolean
}

function numbersNeeded({ durations, amounts }: TaskContent): NumberNeeded[] {
  const isTime = (v: Scalar) => typeof v === 'number' && v >= 0
  const isAmount = (v: Scalar) => typeof v === 'number' && v > 0
  return [
    ...durations.map(({ key, value }): NumberNeeded =>
      ({ what: 'timer', value, needs: `a number of ${TIMER_UNITS[key].words}, 0 or more`, fits: isTime })),
    ...amounts.map(({ unit, value }): NumberNeeded => {
      const units = unit === 'durationMs' ? 'milliseconds' : 'microlitres'
      return { what: 'reward', value, needs: `a number of ${units} above 0`, fits: isAmount }
    }),
  ]
}

/** A timer or a reward that reads a variable whose first value will not do for it, although others will. */
interface UnfitStart { at: string, name: Id, value: number, need: NumberNeeded }

function findUnfitStarts(task: TaskContent, rangeFor: RangeFor): UnfitStart[] {
  return numbersNeeded(task).flatMap((need): UnfitStart[] => {
    const { value: read, fits } = need, range = read.kind === 'var' ? rangeFor(read) : null
    // Of one with a list of values each has been looked at
    if (read.kind !== 'var' || !range || (range.values !== null && range.inLast === undefined)) return []
    const { name, at } = read, value = task.initials.get(name), given = valuesOf(read, task, rangeFor)
    if (typeof value !== 'number' || fits(value) || (given && !given.some(fits))) return []
    return [{ at, name, value, need }]
  })
}

/** Those that can come before anything has set the variable: then the session stops there. */
function checkUnfitStarts(
  file: unknown, start: string | undefined, starts: readonly UnfitStart[], places: Places,
): Diagnostic[] {
  const read = starts.filter(({ at }) => places.unset.has(at))
  return [...new Set(read.map(({ name }) => name))].flatMap((name) => {
    const all = read.filter(one => one.name === name)
    const sure = all.find(({ at }) => places.unset.get(at))
    const { at, value, need: { what, needs } } = sure ?? all[0]!
    const more = { related: all.map(one => one.at).filter(other => other !== at) }
    const reads = `reads the variable ${quoted(name)} for a ${what}`, needed = `a ${what} needs ${needs}`
    if (sure) {
      return [problem('TM306', at, `The session begins with state ${quoted(start)}, which ${reads}, and it `
        + `starts as ${shown(value)}: ${needed}.`, more)]
    }
    if (!places.certain) return []
    return [warning('TM306', at, `${capital(holderOf(file, at))} ${reads}, and it can come to that while the `
      + `variable still is ${shown(value)}, as it starts: ${needed}, and the session would stop.`, more)]
  })
}

/** Every sum of a number that a variable can be and one that is added to it. */
const sums = ({ values }: Range, given: Range): number[] => {
  const numbers = (list: readonly Scalar[] | null) => (list ?? []).filter(v => typeof v === 'number')
  return numbers(values).flatMap(value => numbers(given.values).map(more => value + more))
}

/**
 * Variables with a list of values that only ever grow, or only shrink: nothing sets them back and no guard
 * looks at them, so that one day the sum is not in the list. Where a guard does, it may see to it.
 */
function checkCounters(file: unknown, task: TaskContent, rangeFor: RangeFor): Diagnostic[] {
  const read = new Set(task.comparisons.flatMap(({ left, right }) => [left, right])
    .map(operand => (operand.kind === 'var' ? operand.name : null)))
  return task.variables.defined.filter(({ name }) => !task.counts.has(name)).flatMap(({ name, at }) => {
    const range = rangeFor({ kind: 'var', name, at })
    const given = task.assignments.filter(({ variable }) => variable === name)
    const steps = given.map(({ value, adds }) => (adds ? rangeFor(value)?.values : null) ?? [NaN]).flat()
    const isOneWay = [1, -1].some(sign => steps.every(step => Math.sign(Number(step)) === sign))
    const isSetBack = valueAt(file, `${at}/resetEachTrial`) === true
    if (!range?.values || !steps.length || !isOneWay || read.has(name) || isSetBack) return []
    if (!sums(range, { values: steps, types: new Set() }).some(sum => allows(range, sum))) return []
    const [first, ...others] = given.map(({ value }) => value.at) as [string]
    return [warning('TM304', first, `The variable ${quoted(name)} ${describe(range)}, but it only ever `
      + `${Number(steps[0]) > 0 ? 'grows' : 'shrinks'}: nothing sets it back, so in the end its value is none `
      + 'of these, and the session would stop.', { related: others })]
  })
}

// ---- trials ----

function checkTrials(
  file: unknown, content: Content, task: TaskContent, { doubtful }: Certainty, places: Places | null,
): Diagnostic[] {
  const at = '/task/trials'
  const trials = valueAt(file, at)
  if (!isRecord(trials)) return []
  const found: Diagnostic[] = []
  const factors = task.factors.defined
  const blocks = Array.isArray(trials.blocks) ? trials.blocks as unknown[] : []
  const random = factors.filter(factor => !doubtful(factor.at) && isDrawn(valueAt(file, factor.at)))
  const noSeed = trials.seed === undefined && random.length > 0
  if (factors.length && !blocks.length && (trials.blocks === undefined || Array.isArray(trials.blocks))) {
    found.push(problem('TM306', at,
      'A factor gets its values with the trials of the "blocks", but "trials" has no block, '
      + `such as {"id": "main", "trials": 100}${noSeed ? ', and no "seed" to draw them from' : ''}.`,
      { related: pointersOf(factors) }))
  } else if (noSeed) {
    const which = random.length === 1 ? `factor ${quoted(random[0]!.name)} is`
      : `factors ${listed(random.map(({ name }) => name))} are`
    // The seed that a session draws is not in the file
    const why = trials.seedPerSession === true ? ', also with "seedPerSession": a rehearsal draws from it'
      : ': the same seed gives the same trials'
    found.push(problem('TM306', at,
      `The ${which} drawn at random, so "trials" needs a "seed"${why}.`,
      { related: pointersOf(random), fix: adds('Add "seed": 1', `${at}/seed`, 1) }))
  }
  // A parameter that some block has and a guard or an action reads has to have a value in every block, or
  // in every world in which it is read
  for (const [name, uses] of grouped(task.params.used)) {
    const isIt = (param: Name) => param.name === name
    if (!task.params.defined.some(param => isIt(param) && param.at.startsWith(`${at}/`))) continue
    const without = content.worlds.filter(({ params }) => !params.defined.some(isIt)).map(({ id }) => id)
    const isInSome = without.length < content.worlds.length
    if (isInSome && !places?.certain) continue
    const lacking = isInSome ? without.filter(id => uses.some(use => places!.names.get(use.at)?.has(id))) : []
    if (isInSome && !lacking.length) continue
    const nor = lacking.length ? `, nor has world ${listed(lacking, 'or')} in its "taskParams"` : ''
    blocks.forEach((block, i) => {
      const here = `${at}/blocks/${i}`
      if (!isRecord(block) || doubtful(`${here}/params`)) return
      const params = block.params ?? {}
      if (!isRecord(params) || Object.hasOwn(params, name)) return
      const unused = Object.keys(params).filter(key => !task.params.used.some(use => use.name === key))
      const message = `${capital(placeOf(file, here))} has no parameter ${quoted(name)} in its "params"${nor}, `
        + `but ${holderOf(file, uses[0]!.at)} reads it.`
      const related = pointersOf(uses)
      const misspelt = closest(name, unused)
      if (misspelt === null) {
        found.push(problem('TM306', here, message, { related }))
        return
      }
      const paramAt = (param: string) => `${here}/params/${pointerToken(param)}`
      const from = paramAt(misspelt)
      const fix = moves(`Rename ${quoted(misspelt)} to ${quoted(name)}`, from, paramAt(name))
      found.push(problem('TM306', from, message, { didYouMean: name, fix, related }))
    })
  }
  for (const factor of factors) {
    if (!doubtful(factor.at)) found.push(...checkFactor(factor, valueAt(file, factor.at)))
  }
  return found
}

/** Whether a factor is drawn at random at all, as src/compiler/trials.ts decides it. */
function isDrawn(factor: unknown): boolean {
  if (!isRecord(factor)) return false
  const { uniform, choice, weights, balancedShuffle } = factor
  if (Array.isArray(uniform)) return uniform[0] !== uniform[1]
  if (Array.isArray(weights)) return weights.filter(weight => weight > 0).length > 1
  const values = choice ?? balancedShuffle
  return Array.isArray(values) && values.length > 1
}

/** What a factor's numbers have to do with each other; the schema has checked each of them. */
function checkFactor({ name, at }: Name, factor: unknown): Diagnostic[] {
  if (!isRecord(factor)) return []
  const { uniform, choice, weights, balancedShuffle, maxRun } = factor
  if (Array.isArray(uniform) && uniform[0] > uniform[1]) {
    const value = [uniform[1], uniform[0]]
    return [problem('TM405', `${at}/uniform`,
      `The numbers of factor ${quoted(name)} must be [low, high], not ${shown(uniform)}.`,
      { fix: writes(`Write ${shown(value)}`, value, `${at}/uniform`) })]
  }
  if (Array.isArray(balancedShuffle) && typeof maxRun === 'number') {
    return checkRuns(name, balancedShuffle, maxRun, `${at}/maxRun`)
  }
  if (!Array.isArray(choice) || !Array.isArray(weights)) return []
  if (weights.length !== choice.length) {
    const count = `${weights.length} weight${weights.length === 1 ? '' : 's'} for ${choice.length} values`
    return [problem('TM405', `${at}/weights`, `Factor ${quoted(name)} has ${count}; it needs one for each.`)]
  }
  return weights.some(weight => weight > 0) ? [] : [problem('TM405', `${at}/weights`,
    `Every weight of factor ${quoted(name)} is 0, so none of its values can be drawn.`)]
}

/** Values of which one comes so often that it cannot be kept to so many in a row. */
function checkRuns(name: string, values: readonly unknown[], maxRun: number, at: string): Diagnostic[] {
  const least = leastRun(values)
  if (maxRun >= least) return []
  const countOf = (value: unknown) => values.filter(other => other === value).length
  const often = values.reduce((most, value) => (countOf(value) > countOf(most) ? value : most)), count = countOf(often)
  if (count === values.length) {
    return [problem('TM405', at, `Factor ${quoted(name)} has only the value ${shown(often)}, which comes in every trial, `
      + 'so "maxRun" cannot hold.', { fix: removes('Remove "maxRun"', at) })]
  }
  const wish = `keep the value ${shown(often)} ${maxRun === 1 ? 'from coming twice in a row' : `to ${maxRun} in a row`}`
  return [problem('TM405', at, `Factor ${quoted(name)} cannot ${wish}: it is ${count} of the ${values.length} values, and `
    + `the others are too few to come in between. "maxRun" has to be ${least} or more.`,
  { fix: writes(`Write ${least}`, least, at) })]
}

/** Trials that end, or values of trials that are read, although no trial has started. */
function checkTrialStarts(
  file: unknown, task: TaskContent, start: string | undefined, places: Places,
): Diagnostic[] {
  const { trialStarts, trialEnds, factors, params } = task
  const read = [
    ...factors.used.map(({ name, at }): Source => ({ kind: 'factor', name, at })),
    ...params.used.map(({ name, at }): Source => ({ kind: 'param', name, at })),
  ].filter(({ at }) => places.early.has(at))
  if (!trialStarts.length) {
    const [first, ...related] = [...trialEnds, ...read.map(({ at }) => at)]
    if (first === undefined) return []
    const missing = trialEnds.length ? 'to end' : 'whose values could be read'
    return [problem('TM306', first,
      `No state and no transition starts a trial, so there is none ${missing}.`, { related })]
  }
  // The first thing a session does are the entry actions of the initial state, in order; the next is to look
  // at the first guard of its "always"
  const state = `/task/stateMachine/states/${pointerToken(start ?? '')}`
  const entry = `${state}/entry/`, asked = firstComparison(file, `${state}/always/0/if`)
  const turnOf = ({ at }: Source): number => (at.startsWith(entry) ? Number(at.slice(entry.length).split('/')[0])
    : asked !== null && at.startsWith(`${asked}/`) ? Infinity : NaN)
  const [early, ...more] = read.filter(source => !Number.isNaN(turnOf(source)))
    .sort((a, b) => (turnOf(a) < turnOf(b) ? -1 : 1))
  if (early) {
    return [problem('TM306', early.at, `The session begins with state ${quoted(start)}, which reads `
      + `${nameOf(early)} before a trial has started, so it has no value yet.`,
      { related: more.map(({ at }) => at) })]
  }
  // Whether it comes to the others is up to the animal and to the guards
  const [first, ...others] = places.certain ? read : []
  return first ? [warning('TM306', first.at, `${capital(holderOf(file, first.at))} reads ${nameOf(first)}, `
    + 'and it can come to that before the first trial has started: it has no value then, and the session '
    + 'would stop.', { related: others.map(({ at }) => at) })] : []
}

/** The pointer of the comparison that a guard makes first; null if it makes none, or if that is not clear. */
function firstComparison(file: unknown, at: string, seen: readonly string[] = []): string | null {
  const guard = valueAt(file, at)
  if (typeof guard === 'string') {
    return seen.includes(guard) ? null
      : firstComparison(file, `/task/guards/${pointerToken(guard)}`, [...seen, guard])
  }
  if (!isRecord(guard)) return null
  const part = ['all/0', 'any/0', 'not'].find(key => valueAt(guard, `/${key}`) !== undefined)
  return part === undefined ? at : firstComparison(file, `${at}/${part}`, seen)
}

// ---- guards ----

/**
 * How much a guard can come to with the named ones that it uses, and those that these use: so many
 * comparisons, and so many names one behind the other. The task engine decides all of it anew each time.
 */
const MOST_COMPARISONS = 10_000, LONGEST_CHAIN = 200

/** Guards that are defined by themselves, and those that are too much to decide. */
function checkGuards({ guardContents }: TaskContent): { diagnostics: Diagnostic[], canBeDecided: boolean } {
  const found: Diagnostic[] = []
  let canBeDecided = true
  const tooMuch = (id: string, why: string) => {
    if (canBeDecided) found.push(problem('TM306', `/task/guards/${pointerToken(id)}`, why))
    canBeDecided = false
  }
  /** The comparisons that each comes to. */
  const done = new Map<string, number>()
  const path: string[] = []
  const visit = (id: string, by: string): number => {
    if (path.includes(id)) {
      const circle = path.slice(path.indexOf(id))
      found.push(problem('TM306', by, circle.length === 1
        ? `The condition ${quoted(id)} refers to itself, so it can never be decided.`
        : `The conditions ${listed(circle)} refer to each other in a circle, so they can never be decided.`))
      return 0
    }
    const guard = guardContents.get(id), known = done.get(id)
    if (known !== undefined || !guard || !canBeDecided) return known ?? 0
    path.push(id)
    if (path.length > LONGEST_CHAIN) {
      tooMuch(path[0]!, `The condition ${quoted(path[0])} uses another one that uses a third, and so on, `
        + `more than ${LONGEST_CHAIN} one behind the other: that is too much to decide.`)
    }
    const count = guard.names.reduce((sum, use) => sum + visit(use.name, use.at), guard.reads.length)
    if (count > MOST_COMPARISONS) {
      tooMuch(id, `The condition ${quoted(id)} makes more than ${MOST_COMPARISONS} comparisons with the `
        + 'conditions that it uses and those that they use: that is too much to decide at every sample.')
    }
    path.pop()
    done.set(id, count)
    return count
  }
  for (const id of guardContents.keys()) visit(id, '')
  return { diagnostics: found, canBeDecided }
}

// ---- the state machine ----

/**
 * States the task never comes to. One behind another that nobody reaches is not a mistake of its own:
 * first come the states that no other names, then one of each circle that is cut off from the rest.
 */
function checkReached({ machine }: TaskContent, { next, reached }: Graph): Diagnostic[] {
  const found: Diagnostic[] = []
  const named = new Set(machine.flatMap(({ id }) => [...next.get(id)!].filter(to => to !== id)))
  const told = new Set<string>(reached)
  for (const inCircles of [false, true]) {
    for (const { id, at } of machine) {
      if (told.has(id) || named.has(id) !== inCircles) continue
      const behind = [...reachedFrom(id, next)].filter(other => other !== id && !told.has(other))
      for (const other of [id, ...behind]) told.add(other)
      const more = behind.length ? `, and only it leads to ${listed(behind)}` : ''
      const message = inCircles && behind.length
        ? `No transition leads from the initial state to the states ${listed([id, ...behind])}.`
        : `No transition leads to state ${quoted(id)}${more}.`
      const related = machine.filter(state => behind.includes(state.id)).map(state => state.at)
      found.push(warning('TM301', at, message, { related }))
    }
  }
  return found
}

/** States that the task comes to and in which it then stays for good. */
function checkDeadEnds(
  file: unknown, { machine }: TaskContent, { reached }: Graph, { arriving }: Places,
): Diagnostic[] {
  const endsByTime = valueAt(file, '/task/end/maxDuration') !== undefined
  const staysForGood = (state: State): boolean => {
    const transitions = transitionsOf(state)
    if (state.endsSession || transitions.some(t => t.goto || t.endsSession || t.endsTrial)) return false
    // A task of one state, such as foraging for a set time, reacts without leaving it
    return !(endsByTime && transitions.some(t => t.acts))
  }
  return machine.filter(state => reached.has(state.id) && staysForGood(state)).map((state) => {
    const { id, at } = state
    // A blank or a fade ends with an event of its own, which is easily forgotten
    if (arriving.has(id) && !state.awaits.length && !state.always.length) {
      return warning('TM303', at, `State ${quoted(id)} waits for nothing while the world is switched: `
        + 'when the transition is over, the event "world:switched" comes.')
    }
    return warning('TM302', at, `State ${quoted(id)} is never left and does not end the session: `
      + 'it needs a transition to another state, or the action that ends the session.')
  })
}

/**
 * Transitions that are never taken: for an event the first one whose condition holds is, and one without
 * a condition always does. The task then runs, and does something else than what is written.
 */
function checkNeverTaken(file: unknown, { machine }: TaskContent): Diagnostic[] {
  const found: Diagnostic[] = []
  for (const { id, on, always } of machine) {
    const taken = new Map<string, string>()
    for (const { at } of [...on, ...always]) {
      const list = parentOf(at), before = taken.get(list), event = pointerKeys(list).at(-1)
      if (before === undefined) {
        if (valueAt(file, `${at}/if`) === undefined) taken.set(list, at)
        continue
      }
      const where = event === 'always' ? `of state ${quoted(id)}, tried at once,` : `at ${quoted(event)} of state ${quoted(id)}`
      found.push(warning('TM303', at, `This transition ${where} is never taken: one before it has no condition.`, { related: [before] }))
    }
  }
  return found
}

function checkTimers(file: unknown, { timers, awaited, cancelled }: TaskContent): Diagnostic[] {
  const found: Diagnostic[] = []
  const started = grouped(timers.defined)
  const waits = grouped(awaited), stops = grouped(cancelled)
  // Names that were started and are awaited nowhere: the likeliest ones to have been misspelt
  const unheard = new Set([...started.keys()].filter(name => !waits.has(name)))
  for (const name of new Set([...waits.keys(), ...stops.keys()])) {
    // ./names.ts has reported a name of the wrong form
    if (started.has(name) || !ID.test(name)) continue
    const places = [...waits.get(name) ?? [], ...stops.get(name) ?? []]
    const [first, ...others] = pointersOf(places) as [string]
    const what = waits.has(name) ? 'waits for' : 'stops'
    const user = capital(placeOf(file, first.split(waits.has(name) ? '/on/' : '/timer/')[0]!))
    const message = `${user} ${what} the timer ${quoted(name)}, but no action starts it`
    const meant = closest(name, unheard) ?? closest(name, started.keys())
    if (meant === null) {
      found.push(warning('TM303', first, `${message}${whichThereAre(timers)}.`, { related: others }))
      continue
    }
    unheard.delete(meant)
    const fix = renames(file, places, meant, `Change it to ${quoted(meant)}`)
    found.push(warning('TM303', first, `${message}.`,
      { didYouMean: meant, fix, related: [...others, started.get(meant)![0]!.at] }))
  }
  for (const name of unheard) {
    const [first, ...related] = pointersOf(started.get(name)!) as [string]
    const message = `The timer ${quoted(name)} is started, but no state waits for it to run out.`
    found.push(warning('TM303', first, message, { related }))
  }
  return found
}

/**
 * The transitions in `always` that, taken once, are taken again: they stay in the state, or enter it again,
 * and leave all that their own guard and the guards before them see as it is.
 */
function findStuck(task: TaskContent, { target, reached }: Graph, { doubtful }: Certainty): Set<Transition> {
  const kinds: Record<SourceKind, Names> = { var: task.variables, param: task.params, factor: task.factors }
  /** Not so if the name is misspelt: then it may be the very thing that the other side means. */
  const exists = ({ kind, name }: Changed) =>
    name === null || kinds[kind].defined.some(defined => defined.name === name)

  /** Whether nothing that these guards read is among what has changed; also what they read is certain. */
  const seeNothingOf = (changed: readonly Changed[], guards: ReadonlyArray<GuardContent | null>): boolean => {
    if (!changed.every(exists)) return false
    const open = [...guards]
    const seen = new Set<string>()
    for (const guard of open) {
      for (const read of guard?.reads ?? []) {
        const isIt = ({ kind, name }: Changed) => kind === read.kind && (name === null || name === read.name)
        if (!exists(read) || changed.some(isIt)) return false
      }
      for (const { name } of guard?.names ?? []) {
        const named = task.guardContents.get(name)
        if (!named || doubtful(`/task/guards/${pointerToken(name)}`)) return false
        if (!seen.has(name)) open.push(named)
        seen.add(name)
      }
    }
    return true
  }

  const stuck = new Set<Transition>()
  for (const { id, at, always, changes: ofState } of task.machine) {
    if (!reached.has(id)) continue
    always.forEach((transition, i) => {
      const { goto, changes } = transition
      if (goto && target(goto) !== id) return
      // With a mistake in it, what an action was meant to change is not known
      if (doubtful(goto ? at : parentOf(transition.at))) return
      const changed = goto ? [...changes, ...ofState] : changes
      if (changed.length && !seeNothingOf(changed, always.slice(0, i + 1).map(({ guard }) => guard))) return
      stuck.add(transition)
    })
  }
  return stuck
}

/**
 * Transitions in `always` that would go on for ever: `always` is tried again until none of its guards
 * holds, and an action `endSession` ends the session only after the event.
 */
function checkAlways(
  { machine }: TaskContent, { target, reached }: Graph, stuck: ReadonlySet<Transition>,
): Diagnostic[] {
  const found: Diagnostic[] = []
  const come = machine.filter(({ id }) => reached.has(id))
  for (const { id, always } of come) {
    always.forEach((transition, i) => {
      if (!stuck.has(transition)) return
      const { at, guard, goto } = transition
      const how = goto ? 'leads back to the state itself'
        : guard ? 'has no "goto"' : 'has neither a condition ("if") nor a "goto"'
      const what = guard ? ' and changes nothing that its condition depends on'
        : goto && i ? ' and changes nothing that the conditions before it depend on' : ''
      found.push(problem('TM305', at, `A transition in "always" of state ${quoted(id)} ${how}${what}, `
        + 'so it would be taken again and again.'))
    })
  }

  /** A state on the way, and the transition by which it is left. */
  interface Step { id: string, at: string }
  const states = new Map(come.map(state => [state.id, state]))
  /** Where a state is sure to lead at once; to itself if the transition has no goto. */
  const sure = (state: State): { to: string, at: string } | null => {
    // A transition with a guard and a goto that comes before may lead out of the circle
    const first = state.always.find(({ guard, goto }) => !guard || goto)
    if (!first || first.guard || stuck.has(first)) return null
    const to = first.goto ? target(first.goto) : state.id
    return to === undefined ? null : { to, at: first.at }
  }
  const done = new Set<string>()
  for (const { id } of come) {
    const path: Step[] = []
    for (let here = id; !done.has(here);) {
      done.add(here)
      const state = states.get(here)
      const step = state ? sure(state) : null
      if (!step) break
      path.push({ id: here, at: step.at })
      here = step.to
      const start = path.findIndex(visited => visited.id === here)
      if (start < 0) continue
      const circle = path.slice(start)
      const [first, ...related] = circle.map(({ at }) => at) as [string]
      const what = related.length
        ? `The states ${listed(circle.map(visited => visited.id))} always lead to each other at once`
        : `State ${quoted(here)} always leads to itself at once`
      found.push(problem('TM305', first, `${what}, so the task would go round for ever.`, { related }))
    }
  }
  return found
}

/**
 * Cuts at `world:switched` that would go on for ever: the event of a cut comes at the same sample, so a
 * handler that cuts again, each time it comes, never lets that sample end.
 */
function checkCuts({ machine }: TaskContent, { target, reached }: Graph): Diagnostic[] {
  const states = new Map(machine.map(state => [state.id, state]))
  /** Where the event is sure to lead from a state, by a cut that brings it again; null otherwise. */
  const step = (state: State): { to: string, at: string } | null => {
    const first = state.on.find(({ event }) => event?.category === 'world')
    if (!first || first.guard) return null
    const to = first.goto ? target(first.goto) : state.id
    const next = to === undefined ? undefined : states.get(to)
    // What an "always" makes of it is not followed
    if (!next || next.always.length) return null
    const steps = first.goto ? [...state.exit, ...first.steps, ...next.entry] : first.steps
    // The last of several switches counts
    const made = steps.flatMap(done => (done.kind === 'switch' ? [done.to] : [])).at(-1)
    return made && !made.lasting ? { to: next.id, at: first.at } : null
  }
  const found: Diagnostic[] = []
  const done = new Set<string>()
  for (const { id } of machine) {
    const path: Array<{ id: string, at: string }> = []
    for (let here = id; reached.has(here) && !done.has(here);) {
      done.add(here)
      const next = step(states.get(here)!)
      if (!next) break
      path.push({ id: here, at: next.at })
      here = next.to
      const start = path.findIndex(visited => visited.id === here)
      if (start < 0) continue
      const [first, ...related] = path.slice(start).map(({ at }) => at) as [string]
      const which = path.slice(start).map(visited => visited.id)
      const what = which.length > 1 ? `The states ${listed(which)} cut` : `State ${quoted(here)} cuts`
      const message = `${what} to another world at every "world:switched", which a cut brings at once, `
        + 'so the task would go round for ever.'
      found.push(problem('TM305', first, message, { related }))
    }
  }
  return found
}

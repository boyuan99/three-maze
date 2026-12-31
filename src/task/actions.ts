// What can be wrong with an action. Which values it can work with is the same whoever has it carried out: the
// task, whose values are often known only when they are read (./engine.ts), or an operator who asks for an
// action in the middle of a session (perform() there). So the check and its sentence stand here once.
//
// Of an operator's action everything else has to be looked at too: its form, and the names in it. For the
// actions of a file src/experiment did that before the session, with the JSON Schema. Its validator takes about
// 80 ms to start (src/experiment/schema.ts), and a motion worker that is silent for 100 ms has failed
// (protocol/v1/SPEC.md, B2), so the forms of the actions are written here once more. The tests hold them to the
// schema (test/frontend/task/actions.test.ts).
import { compileTask } from '../compiler/task.ts'
import type { CompiledAction, CompiledTask } from '../compiler/ir.ts'
import { beyondLimits } from '../experiment/limits.ts'
import { lengthOf, TIMER_UNITS } from '../experiment/timers.ts'
import type { LengthKey } from '../experiment/timers.ts'
import { LONGEST_NAME } from '../experiment/types.ts'
import type { Action, Id, NumberOperand, Operand, Scalar } from '../experiment/types.ts'
import { IDENTIFIER_PATTERN, RESERVED_ACTIONS } from '../experiment/vocabulary.generated.ts'
import type { Phase1ActionName } from '../experiment/vocabulary.generated.ts'

/** A button of the experiment to press (Task.buttons). No action of the format: only an operator asks for it. */
export interface Press { press: Id }

type RewardUnit = 'durationMs' | 'volumeUl'
type Variable = CompiledTask['variables'][Id]

const shown = (value: unknown) => JSON.stringify(value)
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

// ---- values ----

export const isAmount = (value: unknown): value is number => isNumber(value) && value > 0
export const noAmount = (unit: RewardUnit, value: Scalar): string =>
  `A reward cannot have the size ${shown(value)}: it needs a number of `
  + `${unit === 'durationMs' ? 'milliseconds' : 'microlitres'} above 0.`

export const isDuration = (value: unknown): value is number => isNumber(value) && value >= 0
export const noDuration = (timer: Id, key: LengthKey, value: Scalar): string =>
  `The timer "${timer}" cannot run for ${shown(value)}: it needs a number of ${TIMER_UNITS[key].words}, 0 or more.`

export const canHold = ({ enum: allowed, initial, count }: Variable, value: Scalar): boolean =>
  (count ? value === 0 : allowed ? allowed.includes(value) : typeof value === typeof initial)
/** `value`: also where it is read, for one that takes nothing but 0. */
export const cannotHold = (id: Id, { enum: allowed, initial, count }: Variable, value: Operand): string =>
  (count ? `The variable "${id}" counts by itself: it cannot be set to ${shown(value)}, only to 0, which begins `
    + 'it anew.'
    : `The variable "${id}" is set to ${shown(value)}, but it `
      + (allowed ? `can only be ${allowed.map(shown).join(' or ')}.` : `is always a ${typeof initial}.`))
export const cannotAdd = (id: Id): string =>
  `The variable "${id}" counts by itself, so nothing can be added to it.`

// ---- the actions of a task ----

/** Those of its states and of its buttons. */
export const actionsOf = (task: CompiledTask): CompiledAction[] => [
  ...Object.values(task.states).flatMap(({ entry, exit, on, always }) => [
    ...entry, ...exit, ...[...Object.values(on).flat(), ...always].flatMap((transition) => transition.do),
  ]),
  ...Object.values(task.buttons).flatMap((button) => button.do),
]

/** The timers that a task starts, stops or waits for. */
function timersOf(task: CompiledTask): Set<Id> {
  const named = actionsOf(task).flatMap((action) =>
    ('timer' in action ? ['start' in action.timer ? action.timer.start : action.timer.cancel] : []))
  const events = Object.values(task.states).flatMap(({ on }) => Object.keys(on))
  const awaited = events.flatMap((event) => (event.startsWith('timer:') ? [event.slice('timer:'.length)] : []))
  return new Set([...named, ...awaited])
}

// ---- the form of an operator's action ----

type Fits = (value: unknown) => boolean

/** The entries of an object; a key without a value counts as left out. */
const entriesOf = (value: unknown): Array<[string, unknown]> | null =>
  (typeof value !== 'object' || value === null || Array.isArray(value) ? null
    : Object.entries(value).filter(([, item]) => item !== undefined))

/** Whether a value is an object with these keys and no others, `more` being those it can leave out. */
function hasKeys(value: unknown, keys: Record<string, Fits>, more: Record<string, Fits> = {}): boolean {
  const entries = entriesOf(value)
  const known = { ...keys, ...more }
  return entries !== null && Object.keys(keys).every((key) => entries.some(([given]) => given === key))
    && entries.every(([key, item]) => Object.hasOwn(known, key) && known[key](item))
}

const NAME = new RegExp(IDENTIFIER_PATTERN)
const isName: Fits = (value) => typeof value === 'string' && NAME.test(value) && value.length <= LONGEST_NAME
const isSource: Fits = (value) => ['var', 'param', 'factor'].some((key) => hasKeys(value, { [key]: isName }))
const isNumberOperand: Fits = (value) => isNumber(value) || isSource(value)
const isOperand: Fits = (value) =>
  typeof value === 'string' || typeof value === 'boolean' || isNumberOperand(value)
const isAssigned: Fits = (value) => isOperand(value) || hasKeys(value, { add: isNumberOperand })
const isOneOf = (...allowed: unknown[]): Fits => (value) => allowed.includes(value)
const isColor: Fits = (value) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
const isTransition: Fits = (value) => hasKeys(value, { type: isOneOf('cut') })
  || hasKeys(value, { type: isOneOf('blank', 'fade'), duration: isAmount },
    { color: isColor, motion: isOneOf('freeze', 'continue') })

/** How each action is written: whether a value is, and the same for people. */
const FORMS: Record<Phase1ActionName, { fits: Fits, takes: string }> = {
  reward: {
    fits: (value) => ['durationMs', 'volumeUl'].some((unit) => hasKeys(value, { [unit]: isNumberOperand })),
    takes: '{"durationMs": <milliseconds>} or {"volumeUl": <microlitres>}',
  },
  teleport: { fits: isName, takes: 'the name of a spawn' },
  freeze: { fits: isOneOf(true, false), takes: 'true or false' },
  display: { fits: isOneOf('blank', 'on'), takes: '"blank" or "on"' },
  timer: {
    fits: (value) => hasKeys(value, { cancel: isName })
      || ['duration', 'durationMs'].some((key) => hasKeys(value, { start: isName, [key]: isNumberOperand })),
    takes: '{"start": "<timer>", "duration": <seconds>}, or "durationMs" in its place, or {"cancel": "<timer>"}',
  },
  trial: {
    fits: (value) => value === 'start' || hasKeys(value, { end: isName }),
    takes: '"start" or {"end": "<outcome>"}',
  },
  set: {
    fits(value) {
      const entries = entriesOf(value) ?? []
      return entries.length > 0 && entries.every(([id, item]) => isName(id) && isAssigned(item))
    },
    takes: 'an object with the new value of every variable, such as {"choice": "left"} or {"laps": {"add": 1}}',
  },
  endSession: { fits: (value) => hasKeys(value, {}), takes: '{}' },
  switchWorld: {
    fits: (value) => isName(value) || hasKeys(value,
      { world: (world) => isName(world) || isSource(world) },
      { keep: isOneOf('none', 'pose'), spawn: isName, transition: isTransition }),
    takes: 'the name of a world, or an object such as {"world": "B", "spawn": "start", "transition": '
      + '{"type": "blank", "duration": 2}}',
  },
}

/** Whether a text in it is no name, such as an outcome of two words: that is easily overlooked. */
const hasNoName: Fits = (value) => (typeof value === 'object' && value !== null
  ? Object.values(value).some(hasNoName) : typeof value === 'string' && !isName(value))

/** Something that comes from outside, as much of it as a sentence can take. */
function brief(value: unknown): string {
  const text = shown(value) ?? String(value)
  return text.length > 80 ? `${text.slice(0, 80)} …` : text
}

function formProblem(wanted: unknown): string | null {
  const entries = entriesOf(wanted)
  if (entries?.length !== 1) {
    return `An action is an object with one key, its name, such as {"teleport": "start"}, not ${brief(wanted)}.`
  }
  const [[name, value]] = entries
  if ((RESERVED_ACTIONS as readonly string[]).includes(name)) {
    return `The action ${name} is not supported: the name is reserved for a later version of the format.`
  }
  if (!Object.hasOwn(FORMS, name)) {
    return `There is no action ${brief(name)}, only ${Object.keys(FORMS).join(', ')}.`
  }
  const { fits, takes } = FORMS[name as Phase1ActionName]
  if (fits(value)) return null
  const hint = hasNoName(value)
    ? ` A name is a letter, then letters, digits or _, ${LONGEST_NAME} in all at most.` : ''
  return `The action ${name} takes ${takes}, not ${brief(value)}.${hint}`
}

// ---- its names, and the values that are written in it ----

/** What of an action can be read from somewhere. */
function operandsOf(action: CompiledAction): Operand[] {
  if ('reward' in action) return Object.values(action.reward)
  if ('timer' in action) return 'start' in action.timer ? [lengthOf(action.timer).value] : []
  if ('switchWorld' in action) return [action.switchWorld.world]
  if (!('set' in action)) return []
  return Object.values(action.set)
    .map((value) => (typeof value === 'object' && 'add' in value ? value.add : value))
}

function contentProblem(action: CompiledAction, task: CompiledTask): string | null {
  const lacks = (what: string, id: Id) => `The experiment has no ${what} "${id}".`
  const { variables, worlds } = task
  for (const operand of operandsOf(action)) {
    if (typeof operand !== 'object' || !('var' in operand)) continue
    if (!Object.hasOwn(variables, operand.var)) return lacks('variable', operand.var)
  }
  if ('reward' in action) {
    const [[unit, amount]] = Object.entries(action.reward) as [[RewardUnit, NumberOperand]]
    return typeof amount === 'object' || isAmount(amount) ? null : noAmount(unit, amount)
  }
  if ('timer' in action) {
    const { timer } = action, id = 'start' in timer ? timer.start : timer.cancel
    if (!timersOf(task).has(id)) return lacks('timer', id)
    if (!('start' in timer)) return null
    const { key, value } = lengthOf(timer)
    return typeof value === 'object' || isDuration(value) ? null : noDuration(id, key, value)
  }
  if ('set' in action) {
    for (const [id, value] of Object.entries(action.set)) {
      if (!Object.hasOwn(variables, id)) return lacks('variable', id)
      const variable = variables[id]
      if (typeof value === 'object') {
        // Any other one that is read is looked at once its value is known
        if (!variable.count) continue
        return 'add' in value ? cannotAdd(id) : cannotHold(id, variable, value)
      }
      const why = beyondLimits(variable, value) ?? (canHold(variable, value) ? null : cannotHold(id, variable, value))
      if (why !== null) return why
    }
  }
  if ('switchWorld' in action) {
    const { world } = action.switchWorld
    if (typeof world === 'string' && !Object.hasOwn(worlds, world)) return lacks('world', world)
  }
  return null
}

/** The action written out by the compiler: only it knows what a key left out means (ADR-0005 F9). */
function compiled(action: Action): CompiledAction {
  const { task } = compileTask({ stateMachine: { initial: 'one', states: { one: { entry: [action] } } } })
  return task.states.one.entry[0]
}

/**
 * An action that somebody asks for in the middle of a session, in the form of the experiment file, or a button
 * that they press; or, in one sentence, what is wrong with it, whenever it was to be done. `wanted` may be any
 * JSON value, since it comes from outside. What depends on the moment, such as the value of a parameter, is not
 * looked at here.
 */
export function readAction(
  wanted: unknown, task: CompiledTask,
): { action: CompiledAction } | Press | { refused: string } {
  const entries = entriesOf(wanted)
  if (entries?.length === 1 && entries[0][0] === 'press') {
    const [[, button]] = entries as [[string, Id]]
    if (!isName(button)) return { refused: `The action press takes the name of a button, not ${brief(button)}.` }
    return Object.hasOwn(task.buttons, button) ? { press: button }
      : { refused: `The experiment has no button "${button}".` }
  }
  const malformed = formProblem(wanted)
  if (malformed !== null) return { refused: malformed }
  const action = compiled(wanted as Action)
  const refused = contentProblem(action, task)
  return refused === null ? { action } : { refused }
}

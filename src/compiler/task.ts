// The task of an experiment file, compiled (ADR-0005 F8, F9; plan items TS-04, TS-12): every default
// written out and the trial table expanded, the form that the task engine (src/task/engine.ts) runs.
// References stay ids and conditions stay as they were written, so that the designer can show the
// compiled task and the running one next to the file.
//
// The result is a copy whose keys are in character-code order: the order of keys in the file means
// nothing (F4), not even to someone who lists the states or reads a log. Only the buttons and, if there are
// settings, the variables stand as in the file, because the operator sees them in that order.
//
// What is wrong with a task by itself is found by the schema and the checks of src/experiment. Here
// are only the diagnostics that need the trial table or what a session brings of its own, a seed and values
// for the settings: a table that cannot be made, a planned value that would stop the task in the middle of a
// session, such as a duration drawn below 0 in trial 57, trials beyond the plan that need its values, and
// values that the operator cannot choose. Where both sides see a
// mistake they give it one code and one pointer, and compileExperiment() shows it once.
import { pointer } from '../experiment/diagnostics.ts'
import type { Diagnostic } from '../experiment/diagnostics.ts'
import { beyondLimits } from '../experiment/limits.ts'
import { lengthOf, TIMER_UNITS } from '../experiment/timers.ts'
import type {
  Action, GuardRef, Id, Operand, Scalar, Setting, State, Task, Transition, Variable,
} from '../experiment/types.ts'
import { canonicalJson } from './hash.ts'
import type {
  CompiledAction, CompiledSetting, CompiledState, CompiledTask, CompiledTransition, CompiledVariable, CompileOptions,
  TaskWorldFacts, TrialTable,
} from './ir.ts'
import { expandTrials, TrialsError } from './trials.ts'

/** What an absent key of a switch to another world means (src/experiment/types.ts SwitchWorld). */
export const SWITCH_DEFAULTS = Object.freeze({
  keep: 'none', spawn: 'start', transition: 'cut', color: '#000000', motion: 'freeze',
} as const)

/** The world of a task that is compiled by itself, without the experiment it belongs to. */
const ALONE = 'world'

export interface TaskOptions extends Pick<CompileOptions, 'seed' | 'variables'> {
  /** The experiment's worlds, for their `taskParams`; without them the task has one, `world`. */
  worlds?: Readonly<Record<Id, { taskParams?: Readonly<Record<Id, Scalar>> }>>
  /** Default: the first of the worlds. */
  initialWorld?: Id
}

export interface TaskResult {
  /** With an error among the diagnostics it must not run; without a trial table `trials` is null. */
  task: CompiledTask
  diagnostics: Diagnostic[]
}

/** Compiles a task of the form of src/experiment/types.ts. The input is not changed or shared. */
export function compileTask(task: Task, options: TaskOptions = {}): TaskResult {
  const source: Task = JSON.parse(canonicalJson(task))
  const diagnostics: Diagnostic[] = []
  const { variables = {}, buttons = {}, guards = {}, trials = {}, stateMachine, end = {}, record = {} } = source
  const { blocks = [], factors = {} } = trials
  // Every trial has its number, block and outcome anyway: listed in perTrial, they add nothing
  const parameters = blocks.map(({ params }) => params ?? {})
  const worlds: Record<Id, TaskWorldFacts> = eachValue(
    JSON.parse(canonicalJson(options.worlds ?? { [ALONE]: {} })) as NonNullable<TaskOptions['worlds']>,
    ({ taskParams }) => ({ taskParams: { ...taskParams } }))
  const ofWorlds = Object.values(worlds).map(({ taskParams }) => taskParams)
  const recordable = new Set([variables, factors, ...parameters, ...ofWorlds].flatMap(Object.keys))
  const compiled: CompiledTask = {
    worlds,
    initialWorld: options.initialWorld ?? Object.keys(options.worlds ?? { [ALONE]: {} })[0]!,
    variables: eachValue(variables, compileVariable),
    buttons: asInFile(task.buttons, eachValue(buttons, ({ label, do: actions }) => (
      { label, do: actions.map(compileAction) }))),
    guards,
    initial: stateMachine.initial,
    states: eachValue(stateMachine.states, compileState),
    end: {
      maxTrials: end.maxTrials ?? null,
      maxDuration: end.maxDuration ?? null,
      whenBlocksDone: end.whenBlocksDone ?? blocks.length > 0,
    },
    recordPerTrial: [...new Set(record.perTrial)].filter((id) => recordable.has(id)),
    trials: null,
  }
  const isSetting = Object.values(compiled.variables).some(({ setting }) => setting)
  if (isSetting) compiled.variables = asInFile(task.variables, compiled.variables)
  for (const [id, value] of Object.entries(options.variables ?? {})) {
    const refused = choose(compiled, id, value)
    if (refused) diagnostics.push(refused)
  }
  try {
    compiled.trials = expandTrials(trials, options.seed)
  } catch (error) {
    if (!(error instanceof TrialsError)) throw error
    diagnostics.push({
      severity: 'error', code: error.code, pointer: `/task/trials${error.pointer}`, message: error.message,
    })
  }
  if (compiled.trials) {
    diagnostics.push(...checkPlanned(compiled, compiled.trials), ...checkUnplanned(compiled, compiled.trials))
  }
  return { task: compiled, diagnostics }
}

const eachValue = <S, T>(collection: Record<Id, S>, compile: (item: S) => T): Record<Id, T> =>
  Object.fromEntries(Object.entries(collection).map(([id, item]) => [id, compile(item)]))

/** The entries of a compiled collection in the order in which the file has them. */
const asInFile = <T>(file: Record<Id, unknown> | undefined, compiled: Record<Id, T>): Record<Id, T> =>
  Object.fromEntries(Object.keys(file ?? {}).flatMap((id) =>
    (Object.hasOwn(compiled, id) ? [[id, compiled[id]]] : [])))

/** Lets a setting start as the operator has chosen; what is wrong with that, if it cannot. */
function choose({ variables }: CompiledTask, id: Id, value: number): Diagnostic | null {
  const refused = (code: string, at: string, message: string): Diagnostic =>
    ({ severity: 'error', code, pointer: at, message })
  const variable = Object.hasOwn(variables, id) ? variables[id] : null
  if (!variable?.setting) {
    const settings = Object.keys(variables).filter((other) => variables[other].setting).map(quoted)
    const there = settings.length ? `there ${settings.length > 1 ? 'are' : 'is only'} ${settings.join(', ')}`
      : 'there is none'
    return refused('TM201', '/task', `The experiment has no setting ${quoted(id)}; ${there}.`)
  }
  const why = beyondLimits(variable, value)
  if (why === null) variable.initial = value
  return why === null ? null : refused('TM304', pointer('task', 'variables', id), why)
}

function compileVariable(variable: Variable): CompiledVariable {
  if ('countOf' in variable) {
    const { countOf, inLast, among = null } = variable
    return { enum: null, initial: 0, resetEachTrial: false, setting: null, count: { countOf: [countOf].flat(), inLast, among } }
  }
  const { enum: values = null, initial, resetEachTrial = false, setting } = variable
  return { enum: values, initial, resetEachTrial, setting: setting ? compileSetting(setting) : null }
}

const compileSetting = ({ applies, ...setting }: Setting): CompiledSetting =>
  ({ unit: '', ...setting, ...(applies === 'nextTrial' ? { applies } : {}) })

const compileState = ({ entry, exit, on, always }: State): CompiledState => ({
  entry: (entry ?? []).map(compileAction),
  exit: (exit ?? []).map(compileAction),
  on: eachValue(on ?? {}, (transitions) => transitions.map(compileTransition)),
  always: (always ?? []).map(compileTransition),
})

const compileTransition = ({ if: guard, do: actions, goto }: Transition): CompiledTransition => ({
  if: guard ?? null, do: (actions ?? []).map(compileAction), goto: goto ?? null,
})

/** Only a switch to another world has something to leave out. */
function compileAction(action: Action): CompiledAction {
  if (!('switchWorld' in action)) return action
  const { switchWorld: to } = action
  const {
    world, keep = SWITCH_DEFAULTS.keep, spawn = SWITCH_DEFAULTS.spawn,
    transition = { type: SWITCH_DEFAULTS.transition },
  } = typeof to === 'string' ? { world: to } : to
  const where = { world, ...(keep === 'pose' ? { keep } : {}), spawn }
  if (transition.type === 'cut') return { switchWorld: { ...where, transition: { type: 'cut' } } }
  const { type, duration, color = SWITCH_DEFAULTS.color, motion = SWITCH_DEFAULTS.motion } = transition
  return { switchWorld: { ...where, transition: { type, duration, color: color.toLowerCase(), motion } } }
}

// ---- the task against its trial table ----

const quoted = (value: unknown) => JSON.stringify(value)

/** Every transition of a task with its JSON Pointer in the file. */
function* transitionsOf(task: CompiledTask): Generator<{ transition: CompiledTransition, at: string }> {
  for (const [id, { on, always }] of Object.entries(task.states)) {
    const state = pointer('task', 'stateMachine', 'states', id)
    for (const [event, list] of Object.entries(on)) {
      for (const [i, transition] of list.entries()) yield { transition, at: state + pointer('on', event, i) }
    }
    for (const [i, transition] of always.entries()) yield { transition, at: state + pointer('always', i) }
  }
}

/** Every action of a task with its JSON Pointer in the file. */
function* actionsOf(task: CompiledTask): Generator<{ action: CompiledAction, at: string }> {
  const lists: Array<[readonly CompiledAction[], string]> = []
  for (const [id, { entry, exit }] of Object.entries(task.states)) {
    const state = pointer('task', 'stateMachine', 'states', id)
    lists.push([entry, `${state}/entry`], [exit, `${state}/exit`])
  }
  for (const { transition, at } of transitionsOf(task)) lists.push([transition.do, `${at}/do`])
  for (const [id, button] of Object.entries(task.buttons)) lists.push([button.do, pointer('task', 'buttons', id, 'do')])
  for (const [actions, at] of lists) {
    for (const [i, action] of actions.entries()) yield { action, at: `${at}/${i}` }
  }
}

/** What an action needs from an operand: the code and the words for a value that does not fit. */
interface Need {
  code: string
  what: string
  fits: (value: Scalar) => boolean
}

/** The values of the planned trials, wherever an action needs one of a certain kind. */
function checkPlanned(task: CompiledTask, { trials }: TrialTable): Diagnostic[] {
  const found: Diagnostic[] = []
  /** Reports the first planned trial whose value does not fit. */
  const check = (operand: Operand, at: string, { code, what, fits }: Need) => {
    if (typeof operand !== 'object' || 'var' in operand) return
    const [kind, key, id, name] = 'param' in operand
      ? ['params', 'param', operand.param, 'block parameter'] as const
      : ['factors', 'factor', operand.factor, 'factor'] as const
    // a value that is missing altogether is a matter of the file's own checks
    const planned = trials.find((trial) => Object.hasOwn(trial[kind], id) && !fits(trial[kind][id]))
    if (!planned) return
    found.push({
      severity: 'error',
      code,
      pointer: `${at}/${key}`,
      message: `${what}, but in trial ${planned.trial} (block ${quoted(planned.block)}) `
        + `the ${name} ${quoted(id)} is ${quoted(planned[kind][id])}.`,
    })
  }
  for (const { action, at } of actionsOf(task)) {
    if ('timer' in action && 'start' in action.timer) {
      const { start } = action.timer, { key, value: length } = lengthOf(action.timer)
      check(length, `${at}/timer/${key}`, {
        code: 'TM306',
        what: `The timer ${quoted(start)} needs a number of ${TIMER_UNITS[key].words}, 0 or more`,
        fits: (value) => typeof value === 'number' && value >= 0,
      })
    }
    if ('reward' in action) {
      const [[unit, amount]] = Object.entries(action.reward) as [[string, Operand]]
      const units = unit === 'durationMs' ? 'milliseconds' : 'microlitres'
      check(amount, `${at}/reward/${unit}`, {
        code: 'TM306',
        what: `A reward needs a number of ${units} above 0`,
        fits: (value) => typeof value === 'number' && value > 0,
      })
    }
    if ('set' in action) {
      for (const [id, operand] of Object.entries(action.set)) {
        if (typeof operand === 'object' && 'add' in operand) {
          check(operand.add, `${at}/set${pointer(id)}/add`, {
            code: 'TM306',
            what: `"add" needs a number to add to ${quoted(id)}`,
            fits: (value) => typeof value === 'number',
          })
          continue
        }
        // One that counts by itself takes no value that is read (src/experiment/task.ts)
        if (!Object.hasOwn(task.variables, id) || task.variables[id].count) continue
        const { enum: allowed, initial } = task.variables[id]
        const values = allowed ? `can only be ${allowed.map(quoted).join(' or ')}`
          : `is always a ${typeof initial}`
        check(operand, `${at}/set${pointer(id)}`, {
          code: 'TM304',
          what: `The variable ${quoted(id)} ${values}`,
          fits: (value) => (allowed ? allowed.includes(value) : typeof value === typeof initial),
        })
      }
    }
  }
  return found
}

/**
 * A session that goes on after its last block has trials without parameters and factors. A parameter
 * that a world has can still be read; whether that is the world the task is in then is not known here.
 */
function checkUnplanned(task: CompiledTask, { trials }: TrialTable): Diagnostic[] {
  const { whenBlocksDone, maxTrials } = task.end
  if (whenBlocksDone || (maxTrials !== null && maxTrials <= trials.length)) return []
  const ofWorlds = new Set(Object.values(task.worlds).flatMap(({ taskParams }) => Object.keys(taskParams)))
  const read = plannedNames(task).find(({ kind, id }) => kind === 'factor' || !ofWorlds.has(id))?.id
  if (read === undefined) return []
  return [{
    severity: 'warning', code: 'TM306', pointer: '/task/end/whenBlocksDone',
    message: `After its ${trials.length} planned trials the session goes on with trials that have no `
      + `parameters and factors, and stops with a fault where the task reads ${quoted(read)}.`,
    fix: {
      label: 'End the session when the blocks are done',
      patch: [{ op: 'replace', path: '/task/end/whenBlocksDone', value: true }],
    },
  }]
}

interface PlannedName { kind: 'param' | 'factor', id: Id }

/** The parameters and factors that the task's guards and actions read. */
function plannedNames(task: CompiledTask): PlannedName[] {
  const ofOperand = (operand: Operand | undefined): PlannedName[] => {
    if (typeof operand !== 'object') return []
    return 'param' in operand ? [{ kind: 'param', id: operand.param }]
      : 'factor' in operand ? [{ kind: 'factor', id: operand.factor }] : []
  }
  const ofGuard = (guard: GuardRef | null): PlannedName[] => {
    if (guard === null || typeof guard === 'string') return []
    if ('all' in guard) return guard.all.flatMap(ofGuard)
    if ('any' in guard) return guard.any.flatMap(ofGuard)
    if ('not' in guard) return ofGuard(guard.not)
    const { eq, ne, lt, le, gt, ge, ...left } = guard
    return [left, eq, ne, lt, le, gt, ge].flatMap(ofOperand)
  }
  const ofAction = (action: CompiledAction): PlannedName[] => {
    if ('timer' in action) return 'start' in action.timer ? ofOperand(lengthOf(action.timer).value) : []
    if ('reward' in action) return Object.values(action.reward).flatMap(ofOperand)
    if ('switchWorld' in action) return ofOperand(action.switchWorld.world)
    if (!('set' in action)) return []
    return Object.values(action.set).flatMap(value =>
      ofOperand(typeof value === 'object' && 'add' in value ? value.add : value))
  }
  return [
    ...Object.values(task.guards).flatMap(ofGuard),
    ...[...transitionsOf(task)].flatMap(({ transition }) => ofGuard(transition.if)),
    ...[...actionsOf(task)].flatMap(({ action }) => ofAction(action)),
  ]
}

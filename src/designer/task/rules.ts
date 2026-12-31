// Rules that change the world while a session runs, as a person says them: 'in A, after 20 trials, go to
// B'. The task knows no such rules, only states, variables, conditions and the action switchWorld. So a
// rule is written into the task that is there, in the plainest form that does it, and read back from
// what stands there, whoever wrote it. Nothing marks a rule as one: what does the same is the same.
//
// How each kind is written:
//
// - Every world gets a parameter `world` with its own name (World.taskParams), so that a condition
//   can ask in which world the animal is.
// - After a number of trials, of rewards, or of trials in a row with a good outcome: a variable counts
//   them where they happen. The state the task is in after a trial has ended asks for the count, at
//   once and before anything else, and switches. So the change falls between two trials.
// - After so many of the last trials with a good outcome: a variable that counts over the last trials by itself
//   (TrialCount) is asked in the same place.
// - After a time: a timer, started with each arrival in the world for the time given by the world's
//   parameter `stay`. When it runs out in the middle of a trial, a variable remembers it until the
//   trial has ended (or the world changes at once, if that is wanted).
// - In a zone: a transition for the zone in every state in which the animal can run there.
// - For every trial by chance, or by blocks: a factor or a block parameter `context` names the world of
//   the trial. The state that starts trials asks whether that is the current one, and switches.
//
// With every switch the counts begin anew: they count what happened since the animal came into the
// world. All of this is worked out from the task itself (tidySwitches), so rules can be added,
// changed and removed in any order. What a removed rule needed and nothing else uses goes with it.
import type {
  Action, Compare, Comparison, ExperimentFile, GuardRef, Id, Operand, Scalar, State, Task, Transition, TrialCount,
} from '../../experiment/types.ts'
import { enumerated } from '../../experiment/words.ts'
import { needsSeed } from '../../compiler/trials.ts'
import { rekey, renameWorldMentions } from '../core/mentions.ts'
import { freeId } from '../core/tree.ts'
import {
  addFactor, addState, addVariable, ensureBlocks, ensureTask, namesOf, removeFactor, removeParameter, removeStates, removeTimer,
  removeTransition, removeVariable, setCount, setInitial, setSeedPerSession, writeActions,
} from './edit.ts'
import type { Draft } from './edit.ts'
import {
  actionLists, actionsAt, allFlows, ALWAYS, assignment, comparesIn, comparisonsOf, flowAt, flowsOf, isButtonAt, isCompare,
  isSame, isTransitionAt, outcomeOf, outcomesOf, parseEvent, placeKey, sidesOf, sourceOf, switchAction, switchOf, timerOf,
  trialCount, usesOf, writtenOut,
} from './parts.ts'
import type { Flow, ListAt, Source, Switch, Tasked, TransitionAt } from './parts.ts'
import type { Rehearsal } from './rehearse.ts'
import { holdsIn, leavesAtOnce, situationsOf, waitingStates } from './situation.ts'
import { actionPhrase, arrivalWords, either, flowSentence, lastTrials, listed, say, valueText, word } from './words.ts'
import type { Phrase } from './words.ts'
import { durationText } from './session.ts'

/** What a rule waits for. */
export type Condition =
  | { kind: 'zone', zone: Id, edge: 'enter' | 'exit' }
  | { kind: 'trials', count: number }
  | { kind: 'rewards', count: number }
  /** So many trials one after another that all ended with one of these outcomes. */
  | { kind: 'row', count: number, outcomes: Id[] }
  /** So many of the last trials that ended with one of these outcomes. `among`: as in the file (TrialCount), or null. */
  | { kind: 'last', count: number, inLast: number, outcomes: Id[], among: Id[] | null }
  /** `wait`: only when the trial has ended. */
  | { kind: 'time', seconds: number, wait: boolean }

/** Where the animal appears in the other world, and what is seen of the change. */
type Arrival = Pick<Switch, 'spawn' | 'keeps' | 'transition'>

/** In a world, when something has happened, go to another one. */
export interface SwitchRule extends Arrival {
  kind: 'rule'
  from: Id
  to: Id
  when: Condition
}

/** The world of every trial is settled beforehand. */
type Plan =
  /** Drawn for each trial: `weights` null for each world equally often, and then `maxRun` trials in a row in one at most. */
  | { kind: 'chance', worlds: Id[], weights: number[] | null, maxRun?: number }
  | { kind: 'blocks', blocks: Array<{ id: Id, trials: number, world: Id }> }

export type Rule = SwitchRule | (Plan & Arrival)

export interface FoundRule {
  /** null: a switch that no rule of these kinds describes; its transition says it. */
  rule: Rule | null
  /** The transitions, or lists of actions, that carry it out. */
  places: ListAt[]
}

/** The names a rule gives to what it needs, unless they are taken. */
const NAMES = {
  world: 'world', context: 'context', stay: 'stay', timer: 'timeHere', timeUp: 'timeUp', trials: 'trialsHere',
  rewards: 'rewardsHere', row: 'inARow', last: 'ofTheLast', begin: 'begin',
} as const

const isReward = (action: Action): boolean => 'reward' in action
const isSwitch = (action: Action): boolean => 'switchWorld' in action
const isEnd = (action: Action): boolean => outcomeOf(action) !== null

// ---- which world it is ----

/** The parameters that the transitions which change the world compare with something: which world it is, for one. */
function askedOnSwitching(task: Task | undefined): Set<Id> {
  const asked = new Set<Id>()
  for (const { transition } of task ? allFlows(task) : []) {
    if (transition.if === undefined || !transition.do?.some(isSwitch)) continue
    for (const source of [...comparesIn(writtenOut(task!, transition.if))].flatMap(sidesOf).map(sourceOf)) {
      if (source?.kind === 'param') asked.add(source.id)
    }
  }
  return asked
}

/**
 * The parameter in which each world has its own name, or null if there is none. One that says where to go next is
 * none, though the last world may give its own name there. In one that rules ask for, a world may have the name
 * it was copied from or had before.
 */
export function worldParameter(file: ExperimentFile): Id | null {
  const { worlds, task } = file, all = Object.entries(worlds), asked = askedOnSwitching(task)
  const targets = [...task ? actionLists(task) : []]
    .flatMap(({ actions }) => actions.map(action => sourceOf(switchOf(action)?.world)))
  const isTarget = (id: Id) => targets.some(source => isSame(source, { kind: 'param', id }))
  const isOwn = (name: Id, world: Id) => worlds[world]?.taskParams?.[name] === world
  const names = new Set(all.flatMap(([, world]) => Object.keys(world.taskParams ?? {})))
  const fits = [...names].filter(name => !isTarget(name) && all.some(([id]) => isOwn(name, id))
    && all.every(([id, { taskParams = {} }]) => {
      if (!Object.hasOwn(taskParams, name) || isOwn(name, id)) return true
      const value = taskParams[name]
      return asked.has(name) && typeof value === 'string' && (!Object.hasOwn(worlds, value) || isOwn(name, value))
    }))
  return fits.includes(NAMES.world) ? NAMES.world : fits[0] ?? null
}

/** Gives every world the parameter with its name, and corrects it in a world that was copied or renamed. */
export function nameWorlds(draft: Draft): Id {
  const { file } = draft
  const blocks = new Set((file.task?.trials?.blocks ?? []).flatMap(block => Object.keys(block.params ?? {})))
  // A block's parameter goes before a world's: the name must not be one of those
  const name = worldParameter(file) ?? freeId(NAMES.world, blocks)
  // A name that no world has is what this one was called before, and the conditions still ask for it. A world
  // without one, or with that of the world it was copied from, gets its own
  const before = new Map<Id, Id>()
  for (const [id, world] of Object.entries(file.worlds)) {
    const old = world.taskParams?.[name]
    if (typeof old === 'string' && !Object.hasOwn(file.worlds, old) && !before.has(old)) before.set(old, id)
    else if (old !== id) world.taskParams = { ...world.taskParams, [name]: id }
  }
  for (const [old, id] of before) rekey(file.worlds, id, old)
  for (const [old, id] of before) {
    renameWorldMentions(file, old, id)
    rekey(file.worlds, old, id)
  }
  return name
}

/** Worlds whose name parameter names another one: they were copied or renamed since the rules were written. */
export function misnamedWorlds(file: ExperimentFile): Id[] {
  const name = worldParameter(file)
  if (name === null || !askedOnSwitching(file.task).has(name)) return []
  return Object.keys(file.worlds).filter(id => file.worlds[id]!.taskParams?.[name] !== id)
}

// ---- counting ----

/** What a variable counts: its changes stand right behind what is counted. */
interface Counter {
  variable: Id
  counts: 'trials' | 'rewards' | 'row'
  /** For 'row' the outcomes that count; every other one begins anew. */
  outcomes: Id[]
  /** Something of that kind goes uncounted: it was added to the task after the rule. */
  misses: boolean
}

/** What a change of a variable stands right behind, past other changes of variables: a reward or the end of a trial. */
function countedAt(actions: readonly Action[], index: number): Action | null {
  const action = actions.slice(0, index).filter(before => !('set' in before)).at(-1)
  return action && (isReward(action) || isEnd(action)) ? action : null
}

function counterOf(task: Task, variable: Id): Counter | null {
  const lists = [...actionLists(task)]
  const added = new Set<Action>(), begun = new Set<Action>()
  for (const { at, actions } of lists) {
    for (const [i, action] of actions.entries()) {
      if (!('set' in action) || !Object.hasOwn(action.set, variable)) continue
      const { how, operand } = assignment(action.set[variable]!), counted = countedAt(actions, i)
      if (how === 'add' && operand === 1 && counted) added.add(counted)
      else if (how === 'add' || operand !== 0) {
        // Whatever the operator makes of it, it goes on counting the same
        if (!isButtonAt(at)) return null
      }
      // Behind the end of a trial a zero begins a row anew; before a switch it is the rules' own
      else if (counted && !(actions[i + 1] && isSwitch(actions[i + 1]!))) begun.add(counted)
    }
  }
  const rewards = [...added].filter(isReward).length
  if (!added.size || (rewards > 0 && (rewards < added.size || begun.size))) return null
  const all = lists.flatMap(({ actions }) => actions).filter(rewards ? isReward : isEnd), misses = all.length > added.size + begun.size
  if (!begun.size) return { variable, counts: rewards ? 'rewards' : 'trials', outcomes: [], misses }
  return { variable, counts: 'row', outcomes: [...new Set([...added].map(action => outcomeOf(action)!))], misses }
}

/** The variables that count trials, rewards or trials in a row. */
const countersOf = (task: Task): Counter[] =>
  Object.keys(task.variables ?? {}).flatMap(variable => counterOf(task, variable) ?? [])

const sameNames = (a: readonly Id[], b: readonly Id[]) => a.length === b.length && a.every(id => b.includes(id))

/** Those that count what a rule waits for. */
const countersFor = (task: Task, when: Condition): Counter[] => countersOf(task).filter(({ counts, outcomes }) =>
  counts === when.kind && sameNames(outcomes, when.kind === 'row' ? when.outcomes : []))

type Last = Extract<Condition, { kind: 'last' }>
/**
 * What a variable has to count for a rule about the last trials, and the other way round. What it counts is a trial, too.
 * The lists are new ones: those of a rule that comes from a form cannot be cloned into the file.
 */
const countFor = ({ inLast, outcomes, among }: Last): TrialCount =>
  ({ countOf: [...outcomes], inLast, ...among ? { among: [...new Set([...among, ...outcomes])] } : {} })
const conditionOf = ({ countOf, inLast, among }: TrialCount, count: number): Last =>
  ({ kind: 'last', count, inLast, outcomes: [countOf].flat(), among: among ?? null })

/** The variables that count over the last trials by themselves. */
const countsOf = (task: Task): Id[] => Object.keys(task.variables ?? {}).filter(id => trialCount(task, id))

/**
 * The variable that counts the last trials for a rule. It begins anew with every switch, so one that something else asks for
 * is left alone; one is made if there is none. `kept`: that of the rule whose place this one takes, if it is still there.
 */
function ensureCount(draft: Draft, when: Last, kept: Id | null): Id {
  const task = ensureTask(draft), wanted = countFor(when)
  const isWanted = (id: Id) => {
    const { countOf, inLast, among = [] } = trialCount(task, id)!
    return inLast === when.inLast && sameNames([countOf].flat(), when.outcomes) && sameNames(among, wanted.among ?? [])
  }
  const isOfRules = (id: Id) => {
    const asked = usesOf(task, 'variable', id).filter(use => use.how !== 'sets')
    return asked.length > 0 && asked.every(({ where }) => where.in === 'condition' && isCheck(flowAt(task, where.at)!.transition))
  }
  const id = kept ?? countsOf(task).find(one => isWanted(one) && isOfRules(one)) ?? addVariable(draft, wanted, NAMES.last)
  setCount(draft, id, wanted)
  return id
}

/** The variable that counts something, made if there is none; what is not counted yet is counted from now on. */
function ensureCounter(draft: Draft, when: Extract<Condition, { kind: Counter['counts'] }>): Id {
  const task = ensureTask(draft)
  const variable = countersFor(task, when)[0]?.variable ?? addVariable(draft, { initial: 0 }, NAMES[when.kind])
  for (const { at, actions } of [...actionLists(task)]) {
    if (actions.some(action => 'set' in action && Object.hasOwn(action.set, variable))) continue
    writeActions(draft, at, actions.flatMap((action): Action[] => {
      if (!(when.kind === 'rewards' ? isReward : isEnd)(action)) return [action]
      const counts = when.kind !== 'row' || when.outcomes.includes(outcomeOf(action)!)
      return [action, { set: { [variable]: counts ? { add: 1 } : 0 } }]
    }))
  }
  return variable
}

// ---- where a rule is written ----

/** The states the task is in right after a list of actions with something in it has been done. */
function statesAfter(task: Task, has: (action: Action) => boolean): Id[] {
  const states = new Set<Id>()
  for (const [id, { entry = [], exit = [] }] of Object.entries(task.stateMachine.states)) {
    const transitions = flowsOf(task, id).map(flow => flow.transition)
    if (entry.some(has)) states.add(id)
    for (const { do: actions = [], goto = id } of transitions) if (actions.some(has)) states.add(goto)
    if (exit.some(has)) for (const { goto } of transitions) if (goto !== undefined) states.add(goto)
  }
  return [...states]
}
const afterTrials = (task: Task) => statesAfter(task, isEnd)
const afterRewards = (task: Task) => statesAfter(task, isReward)
const startingTrials = (task: Task) => statesAfter(task, action => 'trial' in action && action.trial === 'start')

/** Whether a task ends trials at all: without them there is nothing between which the world could change. */
export const hasTrials = (task: Task | undefined): boolean => !!task && afterTrials(task).length > 0
/** Whether a task starts trials; one that ends none has trials without an outcome, each until the next begins. */
export const startsTrials = (task: Task | undefined): boolean => !!task && startingTrials(task).length > 0
/** Whether a task gives rewards. */
export const givesRewards = (task: Task | undefined): boolean => !!task && afterRewards(task).length > 0
/** Whether a trial can go on after a reward: a rule that counts rewards waits for its end, and that has to be said. */
export const rewardsWithin = (task: Task | undefined): boolean => !!task && hasTrials(task)
  && [...actionLists(task)].some(({ at, actions }) => !isButtonAt(at) && actions.some(isReward) && !actions.some(isEnd))

/** The states in which the task can wait in a world; as long as nothing leads there, those there are. */
const statesIn = (file: ExperimentFile, world: Id): Id[] => waitingStates(file, world).map(({ id }) => id)
/** Only those in which the animal can move. */
const runningIn = (file: ExperimentFile, world: Id): Id[] =>
  waitingStates(file, world).filter(({ now }) => !now.frozen).map(({ id }) => id)

/** The transitions a state tries first: those that only change the world. */
const isCheck = ({ goto, do: actions = [] }: Transition) => goto === undefined && actions.some(isSwitch)

/** Lets states ask something at once, before all else that they try but behind the rules that stand there already. */
function checkFirst(task: Task, ids: readonly Id[], guard: GuardRef, action: Action): void {
  for (const id of ids) {
    const state = task.stateMachine.states[id]!, list = [...state.always ?? []], at = list.findIndex(there => !isCheck(there))
    list.splice(at < 0 ? list.length : at, 0, structuredClone({ if: guard, do: [action] }))
    state.always = list
  }
}

const both = (...parts: Array<GuardRef | undefined>): GuardRef | undefined => {
  const all = parts.filter(part => part !== undefined)
    .flatMap(part => typeof part === 'object' && 'all' in part ? part.all : [part])
  return all.length > 1 ? { all } : all[0]
}

// ---- writing ----

/** Why a rule cannot be written into the task as it is, or null. */
export function ruleProblem(file: ExperimentFile, rule: Rule): string | null {
  const names = Object.keys(file.worlds)
  const { task } = file
  if (rule.kind === 'rule') {
    if (!names.includes(rule.from) || !names.includes(rule.to)) return 'Choose two worlds'
    if (rule.from === rule.to) return 'It would stay in the same world'
    const { when } = rule
    if ((when.kind === 'trials' || when.kind === 'row') && !hasTrials(task)) return 'This task has no trials that end'
    if (when.kind === 'last' && !hasTrials(task)) return 'This task has no trials that end'
    if ((when.kind === 'row' || when.kind === 'last') && !when.outcomes.length) return 'Choose the outcomes that count'
    if (when.kind === 'last' && when.count > when.inLast) {
      return when.inLast === 1 ? 'There is only one trial to count' : `There are only ${when.inLast} trials to count`
    }
    if (when.kind === 'rewards' && !givesRewards(task)) return 'This task gives no reward'
    if (when.kind === 'zone' && !Object.hasOwn(file.worlds[rule.from]!.zones ?? {}, when.zone)) {
      return when.zone ? `${rule.from} has no zone ${when.zone}` : `${rule.from} has no zone yet`
    }
    if ('count' in when && when.count < 1) return 'At least one'
    if (when.kind === 'time' && !(when.seconds > 0)) return 'Give it a time'
    return null
  }
  if (!startsTrials(task)) return 'This task starts no trials'
  const used = rule.kind === 'chance' ? rule.worlds : rule.blocks.map(block => block.world)
  if (new Set(used).size < 2) return 'Choose at least two worlds'
  if (rule.kind === 'chance' && rule.weights && !(rule.weights.filter(weight => weight > 0).length > 1)) {
    return 'At least two worlds need a share'
  }
  return null
}

/**
 * Writes a rule into the draft of the whole file (the worlds get parameters too: edit with { whole: true }). `kept`: a variable
 * that is there already for what it counts.
 */
export function writeRule(draft: Draft, rule: Rule, seed = 1, kept: Id | null = null): void {
  const task = ensureTask(draft), world = nameWorlds(draft)
  if (rule.kind === 'rule') {
    const { from, when } = rule, here: Compare = { param: world, eq: from }, go = switchAction({ ...rule, world: rule.to })
    if (when.kind === 'zone') writeAtZone(draft, from, when, here, go)
    else if (when.kind === 'time') writeAfterTime(draft, from, when, here, go)
    else {
      const variable = when.kind === 'last' ? ensureCount(draft, when, kept) : ensureCounter(draft, when)
      const guard = both(here, { var: variable, ge: when.count })!, between = afterTrials(task)
      checkFirst(task, between.length ? between : afterRewards(task), guard, go)
    }
  } else writePlan(draft, rule, world, seed)
  tidySwitches(draft)
}

/** In every state in which the animal runs there, the zone leads into the other world. */
function writeAtZone(
  { file }: Draft, from: Id, { zone, edge }: Extract<Condition, { kind: 'zone' }>, here: Compare, go: Action,
): void {
  const event = `${edge}:${zone}`
  const elsewhere = Object.entries(file.worlds).some(([id, { zones }]) => id !== from && Object.hasOwn(zones ?? {}, zone))
  const asked = elsewhere ? here : undefined
  for (const id of runningIn(file, from)) {
    const on = file.task!.stateMachine.states[id]!.on ??= {}, there = on[event] ?? []
    // What the zone does already in this world stays; the world changes after it, and also where none of that holds
    const added = there.filter(old => holdsIn(file, old.if, from) !== false).map((old): Transition => {
      const { if: own, do: actions = [], ...others } = structuredClone(old), guard = both(asked, own)
      return { ...guard === undefined ? {} : { if: guard }, do: [...actions, structuredClone(go)], ...others }
    })
    if (!there.some(old => holdsIn(file, old.if, from) === true)) {
      added.push({ ...asked ? { if: asked } : {}, do: [structuredClone(go)] })
    }
    on[event] = [...added, ...elsewhere ? there : []]
  }
}

function writeAfterTime(
  draft: Draft, from: Id, { seconds, wait }: Extract<Condition, { kind: 'time' }>, here: Compare, go: Action,
): void {
  const { file } = draft, task = file.task!, { states } = task.stateMachine
  const clock = clockOf(file) ?? {
    timer: freeId(NAMES.timer, namesOf(file, 'timer')), stay: freeId(NAMES.stay, namesOf(file, 'parameter')), timeUp: null,
  }
  ;(file.worlds[from]!.taskParams ??= {})[clock.stay] = seconds
  const event = `timer:${clock.timer}`, between = afterTrials(task)
  if (wait && between.length) {
    const timeUp = clock.timeUp ?? addVariable(draft, { initial: false }, NAMES.timeUp)
    for (const id of statesIn(file, from)) {
      if (hasAnswer(states[id]!, event)) continue
      const on = states[id]!.on ??= {}
      on[event] = [...on[event] ?? [], { do: [{ set: { [timeUp]: true } }] }]
    }
    checkFirst(task, between, both(here, { var: timeUp, eq: true })!, go)
  } else {
    for (const id of statesIn(file, from)) {
      const on = states[id]!.on ??= {}
      on[event] = [structuredClone({ if: here, do: [go] }), ...on[event] ?? []]
    }
  }
  if (from === file.initialWorld) startClock(draft, clock)
}

function writePlan(draft: Draft, rule: Plan & Arrival, world: Id, seed: number): void {
  const task = draft.file.task!
  let context: Operand
  if (rule.kind === 'chance') {
    const { worlds, weights, maxRun } = rule, isEven = !weights || weights.every(weight => weight === weights[0])
    const factor = isEven ? { balancedShuffle: [...worlds], ...maxRun === undefined ? {} : { maxRun } }
      : { choice: [...worlds], weights: [...weights] }
    context = { factor: addFactor(draft, factor, seed, freeId(NAMES.context, namesOf(draft.file, 'parameter'))) }
  } else {
    const blocks = ensureBlocks(draft)
    const name = freeId(NAMES.context, [...namesOf(draft.file, 'parameter'), ...namesOf(draft.file, 'factor')])
    task.trials!.blocks = rule.blocks.map((planned, i) => {
      const there = blocks.find(block => block.id === planned.id) ?? blocks[Math.min(i, blocks.length - 1)]!
      return { id: planned.id, trials: planned.trials, params: { ...there.params, [name]: planned.world } }
    })
    startIn(draft, rule.blocks[0]!.world)
    context = { param: name }
  }
  const isElsewhere = { ...context, ne: { param: world } } as Compare
  checkFirst(task, startingTrials(task), isElsewhere, switchAction({ ...rule, world: context }))
}

// ---- the clock of a world ----

interface Clock {
  timer: Id
  /** The parameter that says how long the stay in a world is. */
  stay: Id
  /** The variable that remembers a timer that ran out in the middle of a trial. */
  timeUp: Id | null
}

/** The timer that measures the stay in a world: started for a time that worlds give. */
function clockOf(file: ExperimentFile): Clock | null {
  const { task } = file
  if (!task) return null
  const given = new Set(Object.values(file.worlds).flatMap(world => Object.keys(world.taskParams ?? {})))
  const started = [...actionLists(task)].flatMap(({ actions }) => actions).flatMap((action) => {
    const source = 'timer' in action && 'duration' in action.timer ? sourceOf(action.timer.duration) : null
    return source?.kind === 'param' && given.has(source.id) ? [{ timer: timerOf(action)!, stay: source.id }] : []
  })
  // Written, but not started yet: nothing leads to its world so far
  const awaited = allFlows(task).map(({ at }) => parseEvent(at.event)).flatMap(({ kind, name }) =>
    kind === 'timer' && name.startsWith(NAMES.timer) && given.has(NAMES.stay) ? [{ timer: name, stay: NAMES.stay }] : [])
  const [clock] = [...started, ...awaited]
  if (!clock) return null
  const [timeUp = null] = allFlows(task).filter(({ at }) => at.event === `timer:${clock.timer}`)
    .flatMap(({ transition }) => transition.do ?? [])
    .flatMap(action => 'set' in action ? Object.keys(action.set).filter(id => action.set[id] === true) : [])
  return { ...clock, timeUp }
}
/** Whether something is done at an event in any case, and not only in some world as by a rule that switches at once. */
const hasAnswer = ({ on = {} }: State, event: string): boolean => !!on[event]?.some(transition => transition.if === undefined)

const startsClock = ({ stateMachine: { initial, states } }: Task, timer: Id): boolean =>
  (states[initial]?.entry ?? []).some(action => 'timer' in action && 'start' in action.timer && action.timer.start === timer)

/** The first stay begins with the session: a state that is entered once starts the clock. */
function startClock(draft: Draft, { timer, stay }: Clock): void {
  const task = draft.file.task!, { states, initial } = task.stateMachine
  if (startsClock(task, timer)) return
  const start: Action = { timer: { start: timer, duration: { param: stay } } }, begin = states[initial]!
  const once = leavesAtOnce(begin) && !allFlows(task).some(({ transition }) => transition.goto === initial)
  if (once) begin.entry = [...begin.entry ?? [], start]
  else setInitial(draft, addState(draft, { entry: [start], always: [{ goto: initial }] }, NAMES.begin))
}

/** The world that a session begins in has no time: the clock starts with the switch to one that has. */
function startClockLater(draft: Draft, { timer }: Clock): void {
  const { initial, states } = draft.file.task!.stateMachine, entry = states[initial]!.entry ?? []
  if (!entry.some(isSwitch)) writeActions(draft, { state: initial, list: 'entry' }, entry.filter(action => timerOf(action) !== timer))
  removeBegin(draft)
}

/** Removes the state that started the clock for the first world, if there is nothing left for it to do but to go on. */
function removeBegin(draft: Draft): void {
  const { initial, states } = draft.file.task!.stateMachine, goto = states[initial]!.always?.[0]?.goto
  const isBare = goto !== undefined && JSON.stringify(states[initial]) === JSON.stringify({ always: [{ goto }] })
  if (isBare && goto !== initial && initial.startsWith(NAMES.begin)) removeStates(draft, [initial])
}

const isTimed = (file: ExperimentFile, world: Id, { stay }: Clock): boolean => file.worlds[world]?.taskParams?.[stay] !== undefined

/** Lets a session begin in another world: with the clock of the rules, if that world has a time, and else without. */
export function startIn(draft: Draft, world: Id): void {
  const { file } = draft, clock = clockOf(file)
  file.initialWorld = world
  // A timer with another name is none of theirs
  if (!clock?.timer.startsWith(NAMES.timer)) return
  if (isTimed(file, world, clock)) startClock(draft, clock)
  else if (startsClock(file.task!, clock.timer)) startClockLater(draft, clock)
}

/**
 * Makes every switch begin the counts of the rules anew and start, or stop, the clock of the world it
 * leads to. Worked out afresh from the rules there are, so it can be called after any change of them.
 */
function tidySwitches(draft: Draft): void {
  const { file } = draft, task = file.task!, clock = clockOf(file)
  const counted = new Set([...countersOf(task).map(counter => counter.variable), ...countsOf(task)])
  const resets: Record<Id, Scalar> = {}
  for (const { transition } of allFlows(task)) {
    if (!isCheck(transition) || transition.if === undefined) continue
    for (const source of [...comparesIn(writtenOut(task, transition.if))].map(sourceOf)) {
      if (source?.kind === 'var' && counted.has(source.id)) resets[source.id] = 0
    }
  }
  if (clock?.timeUp) resets[clock.timeUp] = false
  for (const { at, actions } of [...actionLists(task)]) {
    if (!actions.some(isSwitch)) continue
    writeActions(draft, at, actions.flatMap((action): Action[] => {
      if ('set' in action) {
        const others = Object.entries(action.set).filter(([id, value]) => !Object.hasOwn(resets, id) || value !== resets[id])
        return others.length ? [{ set: Object.fromEntries(others) }] : []
      }
      if (clock && timerOf(action) === clock.timer) return []
      if (!isSwitch(action)) return [action]
      const target = switchOf(action)!.world
      const stays = clock && typeof target === 'string' && file.worlds[target]?.taskParams?.[clock.stay] !== undefined
      return [
        ...Object.keys(resets).length ? [{ set: { ...resets } }] : [], action,
        ...clock ? [{ timer: stays ? { start: clock.timer, duration: { param: clock.stay } } : { cancel: clock.timer } }] : [],
      ]
    }))
  }
}

// ---- reading ----

/** Every way in which the task changes the world: as a rule, where it is one of the kinds above. */
export function readRules(file: ExperimentFile): FoundRule[] {
  const { task } = file
  if (!task) return []
  const found = new Map<string, FoundRule>()
  for (const { at, actions } of actionLists(task)) {
    for (const to of actions.flatMap(action => switchOf(action) ?? [])) {
      const flow = isTransitionAt(at) ? flowAt(task, at) : null
      const rule = flow ? readFlow(file, task, flow, to) : null
      const key = rule ? JSON.stringify(rule) : placeKey(at), there = found.get(key)
      if (!there) found.set(key, { rule, places: [at] })
      // The same rule written twice may stand twice in one list
      else if (!there.places.includes(at)) there.places.push(at)
    }
  }
  // In the order of the worlds they begin in, the plan of all trials first
  const names = Object.keys(file.worlds)
  const rank = ({ rule }: FoundRule) => rule === null ? names.length : rule.kind === 'rule' ? names.indexOf(rule.from) : -1
  return [...found.values()].sort((a, b) => rank(a) - rank(b))
}

/** One comparison of something that is read. */
interface Asked {
  left: Source
  op: Comparison
  right: Operand
}
function askedIn(part: GuardRef): Asked | null {
  const left = sourceOf(part), [comparison, ...more] = isCompare(part) ? comparisonsOf(part) : []
  return left && comparison && !more.length ? { left, ...comparison } : null
}

/** The rule that a transition with a switch carries out; null if it is none. */
function readFlow(file: ExperimentFile, task: Task, { at, transition }: Flow, to: Switch): Rule | null {
  const { world: target, ...arrival } = to
  const world = worldParameter(file), source = sourceOf(target)
  const asked = (transition.if === undefined ? [] : partsOf(writtenOut(task, transition.if))).map(askedIn)
  if (source) {
    // 'if context is not world': the world of the trial is not the one it is in
    const [one] = asked
    const asks = at.event === ALWAYS && asked.length === 1 && one?.op === 'ne' && isSame(one.left, source)
      && world !== null && isSame(sourceOf(one.right), { kind: 'param', id: world })
    const plan = asks && isTriedFirst(file, task, at, null) ? readPlan(task, source) : null
    return plan && { ...plan, ...arrival }
  }
  // 'if world is A and ...'
  const here = asked.findIndex(one =>
    one?.op === 'eq' && one.left.kind === 'param' && one.left.id === world && typeof one.right === 'string')
  const { kind, name } = parseEvent(at.event), isZone = kind === 'enter' || kind === 'exit'
  const from = here >= 0 ? asked[here]!.right as Id : onlyWorld(file, at.state, isZone ? name : null)
  if (from === null) return null
  const rule = (when: Condition): SwitchRule => ({ kind: 'rule', from, to: target as Id, when, ...arrival })
  // What else the zone does may depend on something, as long as the world changes in any case
  if (isZone) return alwaysSwitches(file, task, at, from, to) ? rule({ kind: 'zone', zone: name, edge: kind }) : null

  const [other, ...more] = asked.filter((_, i) => i !== here)
  if (more.length || !isTriedFirst(file, task, at, from)) return null
  const clock = clockOf(file), seconds = clock ? file.worlds[from]?.taskParams?.[clock.stay] : undefined
  const afterTime = (wait: boolean) => typeof seconds === 'number' ? rule({ kind: 'time', seconds, wait }) : null
  if (kind === 'timer') return clock?.timer === name && other === undefined ? afterTime(false) : null
  if (kind !== 'always' || other?.left.kind !== 'var') return null
  const { left: { id }, op, right } = other
  if (clock?.timeUp === id && op === 'eq' && right === true) return afterTime(true)
  const count = trialCount(task, id), counter = countersOf(task).find(({ variable }) => variable === id)
  if (op !== 'ge' || typeof right !== 'number') return null
  if (count) return rule(conditionOf(count, right))
  if (!counter) return null
  const { counts, outcomes } = counter
  return rule(counts === 'row' ? { kind: counts, count: right, outcomes } : { kind: counts, count: right })
}

/** The plan that has the world of every trial in a factor or in a parameter of the blocks. */
function readPlan({ trials: { blocks = [], factors = {} } = {} }: Task, { kind, id: name }: Source): Plan | null {
  if (kind === 'param') {
    return { kind: 'blocks', blocks: blocks.map(({ id, trials, params }) => ({ id, trials, world: String(params?.[name] ?? '') })) }
  }
  const factor = kind === 'factor' ? factors[name] : undefined
  if (!factor || 'uniform' in factor) return null
  const worlds = ('choice' in factor ? factor.choice : factor.balancedShuffle).filter(value => typeof value === 'string')
  if ('choice' in factor) return { kind: 'chance', worlds, weights: factor.weights ?? worlds.map(() => 1) }
  return { kind: 'chance', worlds, weights: null, ...factor.maxRun === undefined ? {} : { maxRun: factor.maxRun } }
}

/** Whether nothing that a state tries before a transition can keep it from being taken in a world (null: in any). */
function isTriedFirst(file: ExperimentFile, task: Task, at: TransitionAt, world: Id | null): boolean {
  return flowsOf(task, at.state).filter(flow => flow.at.event === at.event && flow.at.index < at.index).every(
    ({ transition }) => isCheck(transition) || (world !== null && holdsIn(file, transition.if, world) === false)
  )
}

/** Whether a state goes to another world at an event in any case, whichever of its transitions for that event is taken. */
function alwaysSwitches(file: ExperimentFile, task: Task, at: TransitionAt, from: Id, to: Switch): boolean {
  for (const { transition } of flowsOf(task, at.state).filter(flow => flow.at.event === at.event)) {
    const holds = holdsIn(file, transition.if, from)
    if (holds === false) continue
    if (!(transition.do ?? []).some(action => JSON.stringify(switchOf(action)) === JSON.stringify(to))) return false
    if (holds) return true
  }
  return false
}

/** The parts of a condition that all have to hold. */
const partsOf = (guard: GuardRef): GuardRef[] =>
  typeof guard === 'object' && 'all' in guard ? guard.all.flatMap(partsOf) : [guard]

/**
 * The world a transition must be meant for if it does not say so: the only one with the zone, or the only one
 * its state can be in, if that has it.
 */
function onlyWorld(file: ExperimentFile, state: Id, zone: Id | null): Id | null {
  const having = Object.keys(file.worlds).filter(id => zone === null || Object.hasOwn(file.worlds[id]!.zones ?? {}, zone))
  if (zone !== null && having.length === 1) return having[0]!
  const worlds = [...situationsOf(file).get(state)?.keys() ?? []].filter(id => having.includes(id))
  return worlds.length === 1 ? worlds[0]! : null
}

/** Whether something a rule counts goes uncounted, because it came into the task after the rule. */
export const countsMiss = (file: ExperimentFile, rule: Rule): boolean =>
  rule.kind === 'rule' && !!file.task && countersFor(file.task, rule.when).some(counter => counter.misses)

/**
 * The states in which a rule does nothing although it should: the animal can run into its zone there, or the time
 * can run out, and the world stays. They came into the task after the rule, or somebody took it out of them.
 */
export function statesMissed(file: ExperimentFile, { rule, places }: FoundRule): Id[] {
  if (rule?.kind !== 'rule' || !file.task) return []
  const { from, when } = rule, isMissing = (id: Id) => !places.some(place => !isButtonAt(place) && place.state === id)
  if (when.kind === 'zone') return runningIn(file, from).filter(isMissing)
  if (when.kind !== 'time') return []
  if (!when.wait) return statesIn(file, from).filter(isMissing)
  const clock = clockOf(file), { states } = file.task.stateMachine
  return clock ? statesIn(file, from).filter(id => !hasAnswer(states[id]!, `timer:${clock.timer}`)) : []
}

// ---- removing ----

/**
 * Takes a rule out of the task again, with what only it needed; a switch that is none stays. Gives the variable that
 * counted the last trials for it, if that stays because it is recorded or a button begins it anew.
 */
export function removeRule(draft: Draft, { rule }: FoundRule): Id | null {
  const { file } = draft, task = ensureTask(draft), world = worldParameter(file), clock = clockOf(file)
  // Where it stands now: a change of another rule may have moved its transitions since it was found
  const places = rule && readRules(file).find(found => JSON.stringify(found.rule) === JSON.stringify(rule))?.places
  if (!places) return null
  const counted = [...countersOf(task).map(({ variable }) => variable), ...countsOf(task)], count = countAsked(task, places[0]!)
  /** Whether an action belongs to a switch: the switch itself, counts begun anew, the clock. */
  const isOfSwitch = (action: Action): boolean => isSwitch(action) || (!!clock && timerOf(action) === clock.timer)
    || ('set' in action && Object.entries(action.set)
      .every(([id, value]) => (counted.includes(id) && value === 0) || (id === clock?.timeUp && value === false)))
  // From the last place to the first, so that the numbers of the others stay right
  for (const at of places.sort((a, b) => placeKey(b).localeCompare(placeKey(a), 'en', { numeric: true }))) {
    const left = actionsAt(task, at).filter(action => !isOfSwitch(action)), flow = isTransitionAt(at) ? flowAt(task, at) : null
    if (flow && ((isCheck(flow.transition) && !left.length) || isCopy(task, flow, left))) removeTransition(draft, flow.at)
    else writeActions(draft, at, left)
  }
  if (rule.kind === 'rule' && rule.when.kind === 'time' && clock) delete file.worlds[rule.from]!.taskParams?.[clock.stay]
  clear(draft, world, clock)
  tidySwitches(draft)
  if (count === null || usesOf(task, 'variable', count).some(use => use.how !== 'sets')) return null
  if (task.record?.perTrial?.includes(count) || isPressed(task, count)) return count
  removeVariable(draft, count)
  return null
}

/** Whether a button sets a variable. Somebody has made that button: it is not to go with a rule, and still less with a change of one. */
const isPressed = (task: Task, variable: Id): boolean =>
  usesOf(task, 'variable', variable).some(({ where }) => where.in === 'action' && isButtonAt(where.at))

/** The variable that counts over the last trials and for which the condition of a transition asks. */
function countAsked(task: Task, at: ListAt): Id | null {
  const guard = isTransitionAt(at) ? flowAt(task, at)?.transition.if : undefined
  const asked = guard === undefined ? [] : [...comparesIn(writtenOut(task, guard))].flatMap(compare => sourceOf(compare) ?? [])
  return asked.find(({ kind, id }) => kind === 'var' && trialCount(task, id))?.id ?? null
}

/** Changes a rule: the old one goes, with its places, and the new one is written. The trials keep their order. */
export function replaceRule(draft: Draft, found: FoundRule, rule: Rule, seed = 1): void {
  const { seed: old, seedPerSession = false } = draft.file.task?.trials ?? {}
  const kept = removeRule(draft, found)
  writeRule(draft, rule, old ?? seed, kept)
  if (old !== undefined && draft.file.task!.trials?.seed !== undefined) setSeedPerSession(draft, seedPerSession)
}

/**
 * Whether a transition is another one of the same event with a switch added: the rule put it there. `left`: what it does
 * without the switch.
 */
function isCopy(task: Task, { at, transition }: Flow, left: readonly Action[]): boolean {
  const plain = JSON.stringify([transition.goto, left])
  return flowsOf(task, at.state).some(({ at: other, transition: { goto, do: actions = [] } }) =>
    other.event === at.event && other.index !== at.index && !actions.some(isSwitch) && JSON.stringify([goto, actions]) === plain)
}

/** Removes the variables, timers and parameters that rules have left behind and nothing reads. */
function clear(draft: Draft, world: Id | null, clock: Clock | null): void {
  const { file } = draft, task = file.task!, worlds = Object.values(file.worlds)
  const isRead = (kind: 'variable' | 'parameter' | 'factor', id: Id) =>
    usesOf(task, kind, id).some(use => use.how === 'reads' || use.how === 'compares')
  for (const { variable } of countersOf(task)) if (!isRead('variable', variable) && !isPressed(task, variable)) removeVariable(draft, variable)
  if (clock?.timeUp && !isRead('variable', clock.timeUp)) removeVariable(draft, clock.timeUp)
  if (clock) clearClock(draft, clock)
  for (const id of namesOf(file, 'factor')) {
    if (!id.startsWith(NAMES.context) || isRead('factor', id)) continue
    removeFactor(draft, id)
    // The seed came with the factor, if nothing else draws from it
    if (task.trials && !Object.values(task.trials.factors ?? {}).some(needsSeed)) {
      delete task.trials.seed
      delete task.trials.seedPerSession
    }
  }
  for (const id of namesOf(file, 'parameter')) {
    if (id.startsWith(NAMES.context) && !isRead('parameter', id)) removeParameter(draft, id)
  }
  if (world !== null && !isRead('parameter', world)) for (const { taskParams } of worlds) delete taskParams?.[world]
  for (const there of worlds) if (there.taskParams && !Object.keys(there.taskParams).length) delete there.taskParams
}

/** Removes what is left of the clock: transitions that do nothing any more, its start where no time is left and, if no world has one, all of it. */
function clearClock(draft: Draft, clock: Clock): void {
  const { file } = draft, { timer } = clock
  for (const { at, transition } of allFlows(file.task!).reverse()) {
    if (at.event === `timer:${timer}` && !transition.do?.length && transition.goto === undefined) removeTransition(draft, at)
  }
  if (!Object.keys(file.worlds).some(world => isTimed(file, world, clock))) {
    removeTimer(draft, timer)
    removeBegin(draft)
  } else if (!isTimed(file, file.initialWorld, clock)) startClockLater(draft, clock)
}

// ---- in words ----

const figure = (value: number) => word(valueText(value), 'figure')

/**
 * What a rule waits for: 'after 20 trials', 'when the animal enters door'. `late`: rewards are counted within a trial, and
 * the world changes when it is over.
 */
export function conditionPhrase(when: Condition, late = false): Phrase {
  const once = (isLate: boolean) => isLate ? say('once the trial is over') : []
  switch (when.kind) {
    case 'zone': return say('when the animal', when.edge === 'enter' ? 'enters' : 'leaves', word(when.zone, 'zone'))
    case 'trials': return say('after', figure(when.count), when.count === 1 ? 'trial' : 'trials')
    case 'rewards': return clauses(say('after', figure(when.count), when.count === 1 ? 'reward' : 'rewards'), once(late))
    case 'row': return say(
      'after', figure(when.count), when.count === 1 ? 'trial that ends with' : 'trials in a row that end with',
      either(when.outcomes, 'outcome')
    )
    case 'last': return say('when', ...when.inLast === 1 ? [] : [figure(when.count), 'of'], lastTrials(countFor(when)))
    case 'time': return clauses(say('after', durationText(when.seconds)), once(when.wait))
  }
}

/** Phrases with commas between them, without those that say nothing. */
const clauses = (...parts: Phrase[]): Phrase => listed(parts.filter(part => part.length))

/** A rule as a sentence; `inWorld`: without the world it holds in, where that is known; `late`: as above (rewardsWithin). */
export function rulePhrase(rule: Rule, { inWorld = false, late = false }: { inWorld?: boolean, late?: boolean } = {}): Phrase {
  if (rule.kind === 'rule') {
    return clauses(inWorld ? [] : say('in', word(rule.from, 'world')), conditionPhrase(rule.when, late), say(
      'go to', word(rule.to, 'world'), arrivalWords(rule)
    ))
  }
  if (rule.kind === 'chance') {
    const { worlds, weights, maxRun } = rule
    if (!weights) {
      const most = maxRun === undefined ? [] : say('at most', figure(maxRun), 'in a row')
      return clauses(say('every trial in', either(worlds, 'world')), say('equally often'), most, arrivalWords(rule))
    }
    const total = weights.reduce((sum, weight) => sum + weight, 0) || 1
    const shares = worlds.map((id, i) => say(
      word(`${valueText(Number((100 * weights[i]! / total).toFixed(0)))}\u00a0%`, 'figure'), 'of the trials in', word(id, 'world')
    ))
    return clauses(say('by chance'), ...shares, arrivalWords(rule))
  }
  return clauses(
    ...rule.blocks.map(({ trials, world }) => say(figure(trials), trials === 1 ? 'trial in' : 'trials in', word(world, 'world'))),
    arrivalWords(rule)
  )
}

/**
 * A way in which the task changes the world, as a sentence that is true of it as it stands: the rule, with the states in
 * which it does nothing; or, for a switch that no rule describes, the transition or the list of actions that has it.
 * `here`: the world whose rules are read, which need not be named.
 */
export function foundPhrase(file: ExperimentFile, found: FoundRule, here?: Id): Phrase {
  const { task, worlds } = file, { rule, places } = found, [at] = places
  if (!task || !at) return []
  if (rule) {
    const missed = statesMissed(file, found), names = listed(missed.map(id => [word(id, 'state')]))
    const ends = rewardsWithin(task) ? afterTrials(task) : [], late = places.every(place => !isButtonAt(place) && ends.includes(place.state))
    return clauses(
      rulePhrase(rule, { inWorld: rule.kind === 'rule' && rule.from === here, late }),
      missed.length ? say(`except in the ${missed.length === 1 ? 'state' : 'states'}`, names) : []
    )
  }
  const tasked: Tasked = { task, worlds }, flow = isTransitionAt(at) ? flowAt(task, at) : null
  if (flow) return clauses(say('in the state', word(flow.at.state, 'state')), flowSentence(tasked, flow, { alone: true }))
  return clauses(
    isButtonAt(at) ? say('whenever the button', word(at.button, 'button'), 'is pressed')
      : say('whenever the state', word(at.state, 'state'), 'list' in at && at.list === 'exit' ? 'is left' : 'is entered'),
    ...actionsAt(task, at).filter(isSwitch).map(action => actionPhrase(tasked, action))
  )
}

/**
 * What nobody sees of a rule's changes, as a sentence: the display is black whenever a rehearsal comes to them, as between
 * two trials, so nothing shows of a fade or of a colour. null if something does, or if it comes to none of them.
 */
export function unseenText(rule: Rule, runs: Rehearsal['worlds']): string | null {
  const { transition } = rule
  const what = transition?.type === 'fade' ? 'the fade' : (transition?.color ?? '#000000') !== '#000000' ? 'the colour' : null
  const changes = runs.filter(({ world }, i) => i > 0
    && (rule.kind !== 'rule' || (world === rule.to && runs[i - 1]!.world === rule.from)))
  return what && changes.length && changes.every(change => change.black)
    ? `The display is black at that moment, so nothing is seen of ${what}.` : null
}

/** What stays to be said when worlds cannot be told apart by a parameter any more. */
export function misnamedText(worlds: readonly Id[]): string {
  const [were, it] = worlds.length === 1 ? ['was', 'it'] : ['were', 'them']
  return `${enumerated(worlds)} ${were} copied or renamed since the rules were written: they take ${it} for another world.`
}

/** The outcomes that speak of success, for the start of a rule about trials that end well. */
export const goodOutcomes = (task: Task): Id[] => {
  const all = outcomesOf(task)
  const good = all.filter(id => /correct|reward|success|hit|good|right/i.test(id) && !/^(in|un|not|no)/i.test(id))
  return good.length ? good : all.slice(0, 1)
}
/** Whether a condition waits for trials that end well, and for no others. */
function waitsForGood(task: Task, when: Condition): boolean {
  if (when.kind !== 'row' && when.kind !== 'last') return false
  const good = goodOutcomes(task)
  return when.outcomes.every(id => good.includes(id))
}

/** Whether some rule waits for trials that end well: an animal that chooses at random comes past it by luck alone. */
export const needsSuccess = (file: ExperimentFile): boolean => readRules(file)
  .some(({ rule }) => rule?.kind === 'rule' && waitsForGood(file.task!, rule.when))

/** Where a new rule leads from a world to begin with: to one that no session comes to yet, else to any other. */
export function likelyTarget(file: ExperimentFile, from: Id): Id {
  const others = Object.keys(file.worlds).filter(id => id !== from)
  const reached = [file.initialWorld, ...readRules(file).flatMap(({ rule }) => !rule ? [] : rule.kind === 'rule' ? rule.to
    : rule.kind === 'chance' ? rule.worlds : rule.blocks.map(block => block.world))]
  return others.find(id => !reached.includes(id)) ?? others[0] ?? from
}

/** What a variable counts over the last trials to begin with. */
export const likelyCount = (task: Task): TrialCount => {
  const good = goodOutcomes(task)
  return { countOf: good.length === 1 ? good[0]! : good, inLast: 10 }
}

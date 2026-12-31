// A second interpreter of tasks, written from the documents and not from src/task/engine.ts: ADR-0005
// (F5, F8, Amendment 2026-12-24), ADR-0002 (Clock and order, Stamps, Rig runtime), the comments of
// src/experiment/types.ts and, for the actions of an operator, src/motion/README.md. It is slow and says each
// rule once, in the plainest way there is: nothing is prepared, every value is looked up in the file when it
// is needed, and what an absent key means is written where the key is read. reference.test.ts runs both on
// random tasks and compares their logs.
//
// It reads the task as the file has it, so the compiler (src/compiler/task.ts) is held to it as well; only
// the trial table is taken from there, whose draws have vectors of their own.
import type { PlannedTrial } from '../../../src/compiler/ir.ts'
import type {
  Action, Comparison, GuardRef, Id, NumberOperand, Operand, Scalar, SwitchWorld, Task, Transition,
} from '../../../src/experiment/types.ts'
import type { TaskRecord } from '../../../src/task/engine.ts'

type Values = Record<Id, Scalar>
interface Change { zone: Id, edge: 'enter' | 'exit' }

/** The world around the task: it moves the animal and says which zones that crosses. */
export interface Surroundings {
  hasSpawn(world: Id, spawn: Id): boolean
  /** Whether the animal can stay where it is if the world becomes another. */
  hasRoom(world: Id): boolean
  teleport(spawn: Id): Change[]
  /** Without a spawn the animal stays where it is. */
  switchWorld(world: Id, spawn?: Id): Change[]
  reward(amount: object, trial: number | null): void
}

/** What stops a task: the kind of mistake, not the words for it. */
export type Mistake =
  'no value' | 'no trial any more' | 'reward' | 'timer' | 'sum' | 'value' | 'world' | 'circle' | 'too long'

class Stop extends Error {
  readonly mistake: Mistake

  constructor(mistake: Mistake) {
    super(mistake)
    this.mistake = mistake
  }
}

/** Every reason why an action of an operator is not carried out, whichever of them is given. */
export type Refusal = Mistake
  | 'ended' | 'not begun' | 'no variable' | 'no world' | 'no spawn' | 'no timer' | 'no trial' | 'last trial'
  | 'idle timer' | 'no button' | 'limits'
export type Answer = { seq: number } | { refused: Refusal[] }

/** Whose doing something is. */
type Who = 'task' | 'operator'
const signed = (by: Who) => (by === 'operator' ? { source: 'operator' } : {})

interface Timer { id: Id, due: number, sample: number, by: Who }
interface Trial {
  trial: number
  block: Id | null
  params: Values
  factors: Values
  world: Id
  sample: number
}

/** Everything a task is at one moment, as plain data, so that a copy of it is a place to go on from. */
export interface Situation {
  world: Id
  state: Id | null
  variables: Values
  /** Trials started, and the values of the one that started last. */
  started: number
  params: Values
  factors: Values
  open: Trial | null
  finished: Array<{ trial: number, outcome: Id | null, world: Id, values: Record<Id, Scalar | null> }>
  /** Of each variable that counts over the last trials: how many had finished when it was begun anew. */
  forgotten: Record<Id, number>
  timers: Timer[]
  /** A transition between two worlds that takes time. */
  passage: { due: number, holds: boolean, sample: number, by: Who } | null
  /** Whose cut it was whose world:switched is still to come. */
  cut: Who | null
  display: 'blank' | 'on'
  frozen: boolean
  /** The same of the operator. */
  operator: { display: 'blank' | 'on', frozen: boolean }
  /** What the operator has set settings to that count from the next trial on. */
  waits: Values
  first: number | null
}

const has = (record: object | undefined, key: string): boolean =>
  record !== undefined && Object.prototype.hasOwnProperty.call(record, key)
const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value))
const microseconds = (seconds: number) => Math.min(Math.round(seconds * 1_000_000), Number.MAX_SAFE_INTEGER)

export interface ReferenceOptions {
  task: Task
  worlds: Record<Id, { taskParams?: Values }>
  initialWorld: Id
  plan: readonly PlannedTrial[] | null
  around: Surroundings
  /** Goes on from here: enters the state again if a trial was lost, else stays in it. */
  resume?: { at: Situation, enter: boolean }
}

export function createReference({ task, worlds, initialWorld, plan, around, resume }: ReferenceOptions) {
  const planned = plan ?? []
  const { variables = {}, buttons = {}, guards = {}, stateMachine: { initial, states }, end = {}, record = {} } = task
  const blocks = task.trials?.blocks ?? []
  /** The variables that count over the last trials, and what the others begin as. */
  const counting = Object.keys(variables).filter(id => 'countOf' in variables[id]!)
  const settingOf = (id: Id) => {
    const variable = variables[id]!
    return 'countOf' in variable ? undefined : variable.setting
  }
  /** Whether what the operator sets it to counts from the next trial on. */
  const isLater = (id: Id) => settingOf(id)?.applies === 'nextTrial'
  /** What the operator has set it to last, and the task may not have yet. */
  const standing = (id: Id) => (has(now.waits, id) ? now.waits[id] : now.variables[id])
  const firstOf = (id: Id): Scalar => {
    const variable = variables[id]!
    return 'countOf' in variable ? 0 : variable.initial
  }
  const now: Situation = resume ? copy(resume.at) : {
    world: initialWorld, state: null,
    variables: Object.fromEntries(Object.keys(variables).map(id => [id, firstOf(id)])),
    started: 0, params: {}, factors: {}, open: null, finished: [], forgotten: {}, timers: [], passage: null, cut: null,
    display: 'on', frozen: false, operator: { display: 'on', frozen: false }, waits: {}, first: null,
  }
  /** What was the case when the trial that is open, or was the last one, began. */
  let boundary: Situation | null = null
  let sample = 0, begun = false
  let seq = 0, time = 0, epoch = 0
  let ending: { reason: string, by: Who } | null = null, ended: string | null = null
  let mistake: Mistake | null = null
  /** Who has brought about what is being done. */
  let who: Who = 'task'
  /** Whose it is: what a button does is the task's own, although the operator has brought it about. */
  let whose: Who = 'task'
  /** Transitions that have ended, of those that take time. */
  let over = 0
  const log: TaskRecord[] = []
  /** The button whose actions are being done. */
  let button: Id | null = null
  const say = (what: object, at = epoch, by = who) => {
    log.push({ seq, epoch: at, t_dev_us: time, ...what, ...signed(by), ...(button !== null && { button }) } as never)
  }

  // ---- values and guards ----

  function parameter(id: Id, world = now.world): Scalar | undefined {
    if (has(now.params, id)) return now.params[id]
    const { taskParams } = worlds[world]!
    return has(taskParams, id) ? taskParams![id] : undefined
  }
  function valueOf(operand: Operand): Scalar {
    if (typeof operand !== 'object') return operand
    const value = 'var' in operand ? now.variables[operand.var]
      : 'param' in operand ? parameter(operand.param)
        : has(now.factors, operand.factor) ? now.factors[operand.factor] : undefined
    // Without a trial, and with none to come, there is nothing that the file could have done better
    if (value === undefined) throw new Stop(ending && now.started === 0 ? 'no trial any more' : 'no value')
    return value
  }
  function compare(a: Scalar, how: Comparison, b: Scalar): boolean {
    if (how === 'eq') return typeof a === typeof b && a === b
    if (how === 'ne') return !(typeof a === typeof b && a === b)
    if (typeof a !== 'number' || typeof b !== 'number') return false
    return how === 'lt' ? a < b : how === 'le' ? a <= b : how === 'gt' ? a > b : a >= b
  }
  function holds(guard: GuardRef): boolean {
    if (typeof guard === 'string') return holds(guards[guard]!)
    if ('all' in guard) {
      for (const part of guard.all) if (!holds(part)) return false
      return true
    }
    if ('any' in guard) {
      for (const part of guard.any) if (holds(part)) return true
      return false
    }
    if ('not' in guard) return !holds(guard.not)
    for (const how of ['eq', 'ne', 'lt', 'le', 'gt', 'ge'] as const) {
      const right = guard[how]
      if (right !== undefined) return compare(valueOf(guard), how, valueOf(right))
    }
    throw new Error('a guard that compares nothing')
  }

  /** The trials that a variable looks back on, each time counted out from all there were. */
  function lookedAt(id: Id): Id[] {
    const variable = variables[id]!
    if (!('countOf' in variable)) return []
    const { among, inLast } = variable
    const outcomes = now.finished.slice(now.forgotten[id] ?? 0).map(({ outcome }) => outcome)
    const trials = outcomes.filter(outcome => outcome !== null && (!among || among.includes(outcome)))
    return trials.slice(Math.max(0, trials.length - inLast)) as Id[]
  }
  /** Which of them count. */
  function hits(id: Id): boolean[] {
    const { countOf } = variables[id] as { countOf: Id | Id[] }
    return lookedAt(id).map(outcome => outcome === countOf || (Array.isArray(countOf) && countOf.includes(outcome)))
  }
  function countAgain(): void {
    for (const id of counting) now.variables[id] = hits(id).filter(isHit => isHit).length
  }

  // ---- actions ----

  /** Zones that were left and entered not by the animal, or too late: they are said once the event is over. */
  let waiting: Array<Change & { cause: 'move' | 'teleport' | 'world_switch', epoch: number, by: Who, of: Who }> = []
  const crossed = (changes: Change[], cause: 'teleport' | 'world_switch') => {
    for (const change of changes) waiting.push({ ...change, cause, epoch, by: who, of: whose })
  }

  let rewards = 0
  /** The trial that the last of them was for. */
  let paid = 0
  /** Rewards by the time at which a trial was to start with none open, and the session was ending. */
  let without: number | null = null
  function act(action: Action): void {
    if ('reward' in action) {
      const [[unit, operand]] = Object.entries(action.reward) as [[string, NumberOperand]]
      const value = valueOf(operand)
      if (typeof value !== 'number' || !(value > 0)) throw new Stop('reward')
      const last = now.finished.at(-1)
      const trial = now.open ? now.open.trial : last ? last.trial : null
      rewards++
      paid = trial ?? 0
      say({ type: 'action', action: { reward: { [unit]: value } }, trial })
      around.reward({ [unit]: value }, trial)
    } else if ('teleport' in action) {
      say({ type: 'action', action })
      epoch++
      crossed(around.teleport(action.teleport), 'teleport')
    } else if ('freeze' in action) {
      if (whose === 'task') now.frozen = action.freeze
      else now.operator.frozen = action.freeze
      say({ type: 'action', action })
    } else if ('display' in action) {
      if (whose === 'task') now.display = action.display
      else now.operator.display = action.display
      say({ type: 'action', action })
    } else if ('timer' in action) {
      const { timer } = action
      if ('cancel' in timer) {
        const running = now.timers.some(({ id }) => id === timer.cancel)
        now.timers = now.timers.filter(({ id }) => id !== timer.cancel)
        say({ type: 'timer', edge: 'cancel', timer: timer.cancel, running })
        return
      }
      const isMs = 'durationMs' in timer, length = valueOf(isMs ? timer.durationMs : timer.duration)
      if (typeof length !== 'number' || length < 0) throw new Stop('timer')
      const due = Math.min(time + microseconds(isMs ? length / 1000 : length), Number.MAX_SAFE_INTEGER)
      const others = now.timers.filter(({ id }) => id !== timer.start)
      now.timers = [...others, { id: timer.start, due, sample, by: who }]
      say({ type: 'timer', edge: 'start', timer: timer.start, due_us: due })
    } else if ('trial' in action) {
      if (action.trial === 'start') startTrial()
      else if (now.open) endTrial(action.trial.end)
      else say({ type: 'trial', edge: 'ignored', request: 'end', reason: 'no trial is open' })
    } else if ('set' in action) {
      const given: Values = {}
      // The order in which a file writes the keys of an object means nothing; the log has them by code
      for (const id of Object.keys(action.set).sort(byCode)) {
        const value = action.set[id]!
        if (typeof value !== 'object' || !('add' in value)) {
          given[id] = valueOf(value)
          continue
        }
        const more = valueOf(value.add), old = whose === 'operator' ? standing(id) : now.variables[id]
        if (counting.includes(id)) throw new Stop('value')
        if (typeof more !== 'number' || typeof old !== 'number' || !Number.isFinite(old + more)) {
          throw new Stop('sum')
        }
        given[id] = old + more
      }
      for (const [id, value] of Object.entries(given)) if (!isAllowed(id, value)) throw new Stop('value')
      const later: Values = {}
      for (const id of Object.keys(given)) {
        if (whose !== 'operator' || !isLater(id)) continue
        later[id] = now.waits[id] = given[id]!
        if (boundary) boundary.waits[id] = given[id]!
        // Taken back
        if (later[id] === now.variables[id]) delete now.waits[id]
        delete given[id]
      }
      if (Object.keys(later).length) say({ type: 'action', action: { set: later }, waits: true })
      if (!Object.keys(given).length) return
      Object.assign(now.variables, given)
      // The only thing that can be set of a count is that it begins anew
      for (const id of counting) if (has(given, id)) now.forgotten[id] = now.finished.length
      // What the operator has set a setting to is not lost with the trial in which they did
      for (const [id, value] of Object.entries(given)) {
        if (whose === 'operator' && boundary && settingOf(id)) boundary.variables[id] = value
      }
      say({ type: 'action', action: { set: given } })
    } else if ('endSession' in action) {
      say({ type: 'action', action })
      ending ??= { reason: 'endSession', by: who }
    } else {
      const { switchWorld: to } = action
      switchWorld(typeof to === 'string' ? { world: to } : to)
    }
  }

  /** Whether a variable may be given a value. */
  function isAllowed(id: Id, value: Scalar): boolean {
    const variable = variables[id]!
    if ('countOf' in variable) return value === 0
    return variable.enum ? variable.enum.some(one => one === value) : typeof value === typeof variable.initial
  }

  function switchWorld({ world, keep = 'none', spawn = 'start', transition = { type: 'cut' } }: SwitchWorld): void {
    const to = valueOf(world)
    if (typeof to !== 'string' || !has(worlds, to)) throw new Stop('world')
    // The place is given up only where the other world has no room for the animal
    const isMoved = keep === 'none' || !around.hasRoom(to)
    let due: number | null = null, full: object = { type: 'cut' }
    if (transition.type !== 'cut') {
      const { type, duration, color = '#000000', motion = 'freeze' } = transition
      due = Math.min(time + microseconds(duration), Number.MAX_SAFE_INTEGER)
      full = { type, duration, color, motion }
      now.passage = { due, holds: motion === 'freeze', sample, by: who }
      now.cut = null
    } else {
      now.passage = null
      now.cut = who
    }
    const at = isMoved ? { spawn } : {}
    say({ type: 'world', edge: 'switch', from: now.world, to, ...at, transition: full, due_us: due })
    now.world = to
    // A trial that begins and goes to another world at one sample takes place there
    if (now.open && now.open.sample === sample) now.open.world = to
    epoch++
    crossed(isMoved ? around.switchWorld(to, spawn) : around.switchWorld(to), 'world_switch')
  }

  function startTrial(): void {
    if (ending && !now.open) without ??= rewards
    if (now.open) endTrial(null)
    if (ending) return say({ type: 'trial', edge: 'ignored', request: 'start', reason: 'the session is ending' })
    now.started++
    boundary = copy(now)
    const row = planned[now.started - 1]
    now.params = { ...row?.params }
    now.factors = { ...row?.factors }
    for (const [id, variable] of Object.entries(variables)) {
      if ('initial' in variable && variable.resetEachTrial) now.variables[id] = variable.initial
    }
    Object.assign(now.variables, now.waits)
    now.waits = {}
    const { started: trial, params, factors, world } = now
    now.open = { trial, block: row?.block ?? null, params, factors, world, sample }
    const { block } = now.open
    say({ type: 'trial', edge: 'start', trial, block, world, params, factors, variables: { ...now.variables } })
  }

  function endTrial(outcome: Id | null): void {
    const { trial, block, world } = now.open!
    now.finished.push({ trial, outcome, world, values: {} })
    countAgain()
    const names = [...new Set(record.perTrial ?? [])]
    const values: Record<Id, Scalar | null> = {}
    for (const id of names) {
      if (has(variables, id)) values[id] = now.variables[id]!
      else if (has(now.factors, id)) values[id] = now.factors[id]!
      // Of the world that the trial is in, which the agent may have left at this very sample
      else if (parameter(id, world) !== undefined) values[id] = parameter(id, world)!
      // Of a name that is a parameter somewhere, but not here, it says that there was none
      else if (has(task.trials?.factors, id) || blocks.some(({ params }) => has(params, id))
        || Object.values(worlds).some(({ taskParams }) => has(taskParams, id))) values[id] = null
    }
    now.finished.at(-1)!.values = values
    now.open = null
    say({ type: 'trial', edge: 'end', trial, block, world, outcome, values })
    noMoreTrials()
  }

  function noMoreTrials(): void {
    const areDone = blocks.length > 0 && now.started >= planned.length
    if (areDone && (end.whenBlocksDone ?? true)) ending ??= { reason: 'whenBlocksDone', by: who }
    const areEnough = end.maxTrials !== undefined && now.finished.length >= end.maxTrials
    if (areEnough) ending ??= { reason: 'maxTrials', by: who }
  }

  // ---- events ----

  function enter(state: Id, resumed = false): void {
    say({ type: 'state', state, from: now.state, ...(resumed ? { resumed: true } : {}) })
    now.state = state
    for (const action of states[state]!.entry ?? []) act(action)
  }

  /** Takes the first transition whose guard holds, and says so; false if there is none. */
  function take(event: string, transitions: readonly Transition[], details: object, silent: boolean): boolean {
    const index = transitions.findIndex(({ if: guard }) => guard === undefined || holds(guard))
    if (index < 0 && silent) return false
    if (event === 'always') turn('always')
    say({ type: 'event', event, state: now.state, transition: index < 0 ? null : index, ...details })
    if (index < 0) return false
    const { do: actions = [], goto } = transitions[index]!
    if (goto !== undefined) for (const action of states[now.state!]!.exit ?? []) act(action)
    for (const action of actions) act(action)
    if (goto !== undefined) enter(goto)
    return true
  }

  function happens(event: string, details: object): void {
    const { on = {} } = states[now.state!]!
    take(event, has(on, event) ? on[event]! : [], details, false)
    settle()
  }

  /** Where the task was at each turn of a chain that no event drives, as far as a guard can see it. */
  let turns: Record<'always' | 'cut', Array<Array<Scalar | null>>> = { always: [], cut: [] }
  /** Trials that had started and rewards that had been given by the last turn. */
  const by = { always: { trials: 0, rewards: 0 }, cut: { trials: 0, rewards: 0 } }
  /** Trials that had started by its first turn. */
  const from: Record<'always' | 'cut', number | null> = { always: null, cut: null }
  function turn(chain: 'always' | 'cut'): void {
    const place = [
      now.state, now.world, now.started, ...Object.keys(variables).map(id => now.variables[id]!),
      // To end a trial changes something, if one is open; and which trial falls out next is in none of the numbers
      ...counting.map(id => `${now.open !== null} ${hits(id).map(Number).join('')}`),
    ]
    const isHere = (other: typeof place) => other.every((value, i) => value === place[i])
    // A trial of the plan that the task has ended itself, and given nothing for, is one that it leaves out
    const isNext = now.started !== by[chain].trials && now.started <= planned.length
    const last = now.finished.at(-1)
    // ... but not once one that has begun in this chain was paid for
    const isPaid = paid > (from[chain] ??= now.started)
    if (isNext && last && last.outcome !== null && rewards === by[chain].rewards && !isPaid) turns[chain] = []
    by[chain] = { trials: now.started, rewards }
    const wrong = turns[chain].some(isHere) ? 'circle' : turns[chain].length >= 100 ? 'too long' : null
    if (wrong) throw new Stop(without === rewards && !isPaid ? 'no trial any more' : wrong)
    turns[chain].push(place)
  }

  function settle(): void {
    turns.always = []
    from.always = null
    while (take('always', states[now.state!]!.always ?? [], {}, true));
  }

  /** What there is to do next at this sample, in the order of ADR-0002; false if there is nothing. */
  function next(): boolean {
    const crossing = waiting.shift()
    if (crossing) {
      const { edge, zone, cause, epoch: at, by, of } = crossing
      // The task may be waiting in a zone that an operator takes the animal out of
      const isTold = cause === 'move' || (edge === 'exit' && of === 'operator')
      if (isTold && at === epoch) happens(`${edge}:${zone}`, { cause, ...signed(by) })
      else {
        const more = { cause, ...(cause === 'move' ? { stale: true } : {}) }
        say({ type: 'event', event: `${edge}:${zone}`, state: now.state, transition: null, ...more }, at, by)
      }
      return true
    }
    if (now.cut) {
      const { cut: by } = now
      now.cut = null
      turn('cut')
      happens('world:switched', signed(by))
      return true
    }
    turns.cut = []
    from.cut = null
    // The end of a transition and the timers, by due time; at one time the transition, then the timers by id
    const due = [
      ...(now.passage ? [{ ...now.passage, id: null }] : []), ...now.timers.map(timer => ({ ...timer })),
    ].filter(thing => thing.sample < sample && thing.due <= time)
    due.sort((a, b) => a.due - b.due || (a.id === null ? -1 : b.id === null ? 1 : byCode(a.id, b.id)))
    const [first] = due
    if (!first) return false
    if (first.id === null) {
      now.passage = null
      over++
      happens('world:switched', { due_us: first.due, ...signed(first.by) })
    } else {
      now.timers = now.timers.filter(({ id }) => id !== first.id)
      happens(`timer:${first.id}`, { due_us: first.due, ...signed(first.by) })
    }
    return true
  }

  function begin(): void {
    begun = true
    const isElsewhere = resume ? Object.keys(worlds).length > 1 : now.world !== initialWorld
    if (isElsewhere) say({ type: 'world', edge: 'put', from: null, to: now.world })
    if (!resume) enter(initial)
    else {
      noMoreTrials()
      if (now.display === 'blank') say({ type: 'action', action: { display: 'blank' } })
      if (now.frozen) say({ type: 'action', action: { freeze: true } })
      const { operator } = now
      if (operator.display === 'blank') say({ type: 'action', action: { display: 'blank' } }, epoch, 'operator')
      if (operator.frozen) say({ type: 'action', action: { freeze: true } }, epoch, 'operator')
      const { state } = now
      now.state = null
      if (!resume.enter) {
        now.state = state
        return say({ type: 'state', state, from: null, resumed: true })
      }
      enter(state ?? initial, true)
    }
    settle()
  }

  function finish({ reason, by }: { reason: string, by: Who }): void {
    ended = reason
    say({ type: 'end', reason, trial: now.open?.trial ?? null }, epoch, by)
    now.timers = []
    now.passage = null
    now.cut = null
    waiting = []
    for (const { answer } of later.splice(0)) answer({ refused: ['ended'] })
  }

  /** Does what there is to do, one thing after another; a mistake, or a reason to end, ends the session. */
  function run(first: () => void): void {
    try {
      first()
      while (next());
    } catch (error) {
      if (!(error instanceof Stop)) throw error
      mistake = error.mistake
      if (mistake !== 'no trial any more') {
        say({ type: 'fault', message: '', state: now.state })
        ending = { reason: 'fault', by: 'task' }
      }
    }
    if (ending) finish(ending)
  }

  // ---- an operator ----

  /** Actions and buttons that wait for their sample. */
  const later: Array<{ action: Action | { press: Id }, at: number, answer(answer: Answer): void }> = []

  /** Every timer that the file has anything to say about. */
  function timerNames(value: unknown = [states, buttons]): Id[] {
    if (typeof value !== 'object' || value === null) return []
    return Object.entries(value).flatMap(([key, inner]) => {
      const { start, cancel } = (key === 'timer' && inner) as { start?: Id, cancel?: Id }
      const named = [start, cancel, /^timer:(.*)$/.exec(key)?.[1]].filter(name => name !== undefined)
      return [...named, ...timerNames(inner)]
    })
  }

  /** What an action needs: in `wheres`, one of the worlds that the animal can be in when it is done. */
  function against(action: Action, wheres: readonly Id[], isNow: boolean): Refusal[] {
    const found: Refusal[] = []
    /** The value, if it is known now; what it must be is asked of none other. */
    const read = (operand: Operand): Scalar | undefined => {
      if (typeof operand !== 'object') return operand
      if ('var' in operand && !has(variables, operand.var)) found.push('no variable')
      else if (isNow) {
        try {
          return valueOf(operand)
        } catch {
          found.push('no value')
        }
      }
      return undefined
    }
    const wants = (operand: Operand, isFit: (value: Scalar) => boolean, else_: Refusal) => {
      const value = read(operand)
      if (value !== undefined && !isFit(value)) found.push(else_)
    }
    const number = (isFit: (n: number) => boolean) => (value: Scalar) =>
      typeof value === 'number' && isFit(value)
    if ('reward' in action) wants(Object.values(action.reward)[0], number(n => n > 0), 'reward')
    if ('teleport' in action) {
      if (!wheres.some(world => around.hasSpawn(world, action.teleport))) found.push('no spawn')
    }
    if ('timer' in action) {
      const { timer } = action
      if (!timerNames().includes('start' in timer ? timer.start : timer.cancel)) found.push('no timer')
      if ('start' in timer) wants('durationMs' in timer ? timer.durationMs : timer.duration, number(n => n >= 0), 'timer')
      else if (isNow && !now.timers.some(({ id }) => id === timer.cancel)) found.push('idle timer')
    }
    if ('trial' in action && action.trial !== 'start' && isNow && !now.open) found.push('no trial')
    if ('trial' in action && action.trial === 'start' && isNow && now.open) {
      const isUsedUp = blocks.length > 0 && now.started >= planned.length && (end.whenBlocksDone ?? true)
      const isEnough = end.maxTrials !== undefined && now.finished.length + 1 >= end.maxTrials
      if (isUsedUp || isEnough) found.push('last trial')
    }
    if ('switchWorld' in action) {
      const { switchWorld: to } = action
      const { world, spawn = 'start' } = typeof to === 'string' ? { world: to } : to
      const target = read(world)
      if (target !== undefined && !has(worlds, String(target))) found.push('no world')
      else if (target !== undefined && !around.hasSpawn(String(target), spawn)) found.push('no spawn')
    }
    if ('set' in action) {
      for (const [id, given] of Object.entries(action.set)) {
        const variable = has(variables, id) ? variables[id]! : null
        if (!variable) found.push('no variable')
        const more = typeof given === 'object' && 'add' in given ? given.add : null
        const old = standing(id), value = read(more ?? given as Operand)
        if (variable && 'countOf' in variable) {
          if (given !== 0) found.push('value')
          continue
        }
        // What will come of adding is known only when it is added
        if (!variable || value === undefined || (more !== null && !isNow)) continue
        if (more !== null && (typeof value !== 'number' || typeof old !== 'number')) {
          found.push('sum')
          continue
        }
        const becomes = more === null ? value : (old as number) + (value as number)
        if (!isAllowed(id, becomes)) found.push('value')
        const setting = settingOf(id)
        const isWithin = typeof becomes === 'number' && setting && setting.min <= becomes && becomes <= setting.max
        if (setting && !(isAllowed(id, becomes) && isWithin)) found.push('limits')
      }
    }
    return found
  }

  function doNow(action: Action | { press: Id }): Answer {
    const refused = 'press' in action ? [] : against(action, [now.world], true)
    if (refused.length) return { refused }
    run(() => {
      who = 'operator'
      try {
        if ('press' in action) {
          say({ type: 'press', button: action.press })
          button = action.press
          for (const one of buttons[action.press]!.do) act(one)
        } else {
          whose = 'operator'
          act(action)
        }
      } finally {
        who = whose = 'task'
        button = null
      }
      settle()
    })
    return { seq }
  }

  return {
    log,
    get now() { return now },
    get ended() { return ended },
    get mistake() { return mistake },
    get over() { return over },
    /** Whether the animal is held: by the task, by a transition or by the operator. */
    get still() { return now.frozen || now.operator.frozen || (now.passage?.holds ?? false) },
    /** Whether the screen is black: for the task or for the operator. */
    get black() { return now.display === 'blank' || now.operator.display === 'blank' },
    /** Where the task could go on from, and whether a trial would be lost by it. */
    get place(): { at: Situation, enter: boolean } {
      if (now.state === null) return { at: { ...copy(now), state: initial }, enter: true }
      if (now.open) {
        const { finished, operator } = copy(now)
        return { at: { ...copy(boundary!), finished, operator, open: null }, enter: true }
      }
      return { at: copy(now), enter: false }
    },
    sample(at: { seq: number, epoch: number, t_dev_us: number }, changes: readonly Change[]): void {
      if (ended) return
      ;({ seq, epoch, t_dev_us: time } = at)
      sample++
      if (sample === 1 && resume) {
        // Whatever ran has begun before this sample
        now.timers = now.timers.map(timer => ({ ...timer, sample: 0 }))
        if (now.passage) now.passage.sample = 0
      }
      now.first ??= time
      const { maxDuration } = end
      const isUp = maxDuration !== undefined && time - now.first >= microseconds(maxDuration)
      if (isUp) ending = { reason: 'maxDuration', by: 'task' }
      for (const change of changes) waiting.push({ ...change, cause: 'move', epoch, by: 'task', of: 'task' })
      run(() => { if (!begun) begin() })
      // The one for the earliest sample first, and of those for one sample the one that was asked for first
      for (;;) {
        const [first] = later.filter(({ at: number }) => number <= seq).sort((a, b) => a.at - b.at)
        if (!first) return
        later.splice(later.indexOf(first), 1)
        first.answer(doNow(first.action))
      }
    },
    /** An operator has an action done: now or, if its number is still to come, once sample `at` has been. */
    perform(action: Action | { press: Id }, at: number | null, answer: (answer: Answer) => void): void {
      if (ended) return answer({ refused: ['ended'] })
      if (at === null && sample === 0) return answer({ refused: ['not begun'] })
      if ('press' in action && !has(buttons, action.press)) return answer({ refused: ['no button'] })
      if (at === null || (sample > 0 && at <= seq)) return answer(doNow(action))
      // What can be right by then waits; what can never be is refused at once
      const refused = 'press' in action ? [] : against(action, Object.keys(worlds), false)
      if (refused.length) return answer({ refused })
      later.push({ action, at, answer })
    },
    /** The host has put the animal somewhere else between two samples. */
    moved(at: number, changes: readonly Change[], world = now.world): void {
      const from = now.world
      now.world = world
      if (ended) return
      epoch = at
      const cause = world === from ? 'teleport' : 'world_switch'
      if (sample > 0 && world !== from) say({ type: 'world', edge: 'put', from, to: world })
      for (const change of changes) waiting.push({ ...change, cause, epoch, by: 'task', of: 'task' })
      if (sample === 0) return
      for (const { edge, zone } of waiting) {
        say({ type: 'event', event: `${edge}:${zone}`, state: now.state, transition: null, cause })
      }
      waiting = []
    },
  }
}

export type Reference = ReturnType<typeof createReference>

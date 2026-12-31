// What the task tests share: shorthand for task literals, a scripted host for the engine alone, box
// zones without physics, the example task of ADR-0005, and one line of text per log record, so that
// an expected log can be written and read as a list of lines.
import { readFileSync } from 'node:fs'
import { compileTask } from '../../../src/compiler/task.ts'
import type { TaskOptions } from '../../../src/compiler/task.ts'
import type { CompiledTask } from '../../../src/compiler/ir.ts'
import type {
  Action, ExperimentFile, GuardRef, Id, NumberOperand, Operand, State, SwitchWorld, Task, Transition, Zone,
} from '../../../src/experiment/types.ts'
import type { Stamp, ZoneChange, ZoneSensor } from '../../../src/motion/core.ts'
import type { Press } from '../../../src/task/actions.ts'
import { createTaskEngine } from '../../../src/task/engine.ts'
import type {
  Performed, PerformOptions, TaskEngine, TaskHost, TaskRecord, TaskSnapshot,
} from '../../../src/task/engine.ts'

// ---- tasks ----

/** A task of these states, the first one initial. */
export const machine = (states: Record<Id, State>, rest: Omit<Task, 'stateMachine'> = {}): Task =>
  ({ ...rest, stateMachine: { initial: Object.keys(states)[0], states } })

/** Transitions for one event: does the actions and stays; does them and goes to a state. */
export const stay = (...actions: Action[]): Transition[] => [{ do: actions }]
export const go = (goto: Id, ...actions: Action[]): Transition[] => [{ do: actions, goto }]
/** One transition with a guard. */
export const when = (guard: GuardRef, [transition]: Transition[]): Transition => ({ if: guard, ...transition })

export const reward: Action = { reward: { durationMs: 70 } }
export const blank: Action = { display: 'blank' }
export const show: Action = { display: 'on' }
export const stop: Action = { freeze: true }
export const move: Action = { freeze: false }
export const beginTrial: Action = { trial: 'start' }
export const endTrial = (outcome: Id): Action => ({ trial: { end: outcome } })
export const start = (timer: Id, duration: NumberOperand): Action => ({ timer: { start: timer, duration } })
export const cancel = (timer: Id): Action => ({ timer: { cancel: timer } })
export const teleport = (spawn: Id): Action => ({ teleport: spawn })
export const set = (values: Record<Id, Operand | { add: NumberOperand }>): Action => ({ set: values })
export const goTo = (world: Id | SwitchWorld): Action => ({ switchWorld: world })
export const endSession: Action = { endSession: {} }
export const press = (button: Id): Press => ({ press: button })

/** The compiled task; throws if the compiler has anything to say about it. */
export function compiled(task: Task, options: TaskOptions = {}): CompiledTask {
  const { task: result, diagnostics } = compileTask(task, options)
  if (diagnostics.length) throw new Error(diagnostics.map((d) => `${d.pointer}: ${d.message}`).join('\n'))
  return result
}

/** The example file of ADR-0005 F1, as the accepted record has it. */
export function adrExample(): ExperimentFile & { task: Task } {
  const adr = readFileSync(new URL('../../../docs/adr/0005-experiment-file-format.md', import.meta.url), 'utf8')
  const block = /```json\r?\n([\s\S]*?)```/.exec(adr)
  return JSON.parse(block![1])
}

// ---- logs ----

/** What a record says after its stamp, without the parts every reader can work out. */
function said(r: TaskRecord): string {
  switch (r.type) {
    case 'state':
      return `-> ${r.state}${r.resumed ? ' (resumed)' : ''}`
    case 'event': {
      const taken = r.transition === null ? 'nothing' : `transition ${r.transition}`
      const by = r.cause === 'teleport' ? ' by teleport' : r.cause === 'world_switch' ? ' by switch' : ''
      return `${r.event}${by}${r.stale ? ' stale' : ''}: ${taken}`
    }
    case 'action': {
      const [[name, value]] = Object.entries(r.action)
      return `${name} ${JSON.stringify(value)}${r.trial === undefined ? '' : ` for trial ${r.trial}`}${r.waits ? ' from the next trial on' : ''}`
    }
    case 'timer':
      return r.edge === 'start' ? `timer ${r.timer} due ${r.due_us / 1000}`
        : `timer ${r.timer} cancelled${r.running ? '' : ' (not running)'}`
    case 'world': {
      if (r.edge === 'put') return `put into ${r.to}`
      const until = r.due_us === null ? '' : ` until ${r.due_us / 1000}`
      return `${r.from} -> ${r.to} ${r.spawn ? `at ${r.spawn}` : 'in place'}, ${r.transition.type}${until}`
    }
    case 'trial':
      if (r.edge === 'start') return `trial ${r.trial} starts`
      if (r.edge === 'end') return `trial ${r.trial} ends: ${r.outcome}`
      return `trial ${r.request} ignored: ${r.reason}`
    case 'press':
      return `press ${r.button}`
    case 'fault':
      return `fault: ${r.message}`
    case 'end':
      return `end: ${r.reason}${r.trial === null ? '' : `, trial ${r.trial} open`}`
  }
}

/** A log as lines '<seq>/<epoch> <what happened>', with '(operator)' behind what one brought about. */
export const lines = (log: readonly TaskRecord[]): string[] =>
  log.map((r) => `${r.seq}/${r.epoch} ${said(r)}${r.source ? ` (${r.source})` : ''}`)

/**
 * What an operator did, as a log has it: the actions to ask for again, each with the sample it came after. Those
 * of a button, one record each, come with the press.
 */
export function askedIn(
  log: readonly TaskRecord[], { buttons }: Pick<CompiledTask, 'buttons'> = { buttons: {} },
): Array<{ action: Action | Press, applySeq: number }> {
  const actionOf = (r: TaskRecord): Action | null => {
    switch (r.type) {
      case 'action': return r.action
      case 'timer':
        return { timer: r.edge === 'cancel' ? { cancel: r.timer }
          : { start: r.timer, duration: (r.due_us - r.t_dev_us) / 1e6 } }
      case 'world':
        return r.edge !== 'switch' ? null
          : goTo({ world: r.to, ...(r.spawn ? { spawn: r.spawn } : { keep: 'pose' }), transition: r.transition })
      case 'trial':
        // one that ends without an outcome was closed by the start of the next, or by the attempt: if it was
        // the last of the session, that start is ignored
        if (r.edge === 'end') return r.outcome === null ? null : endTrial(r.outcome)
        return beginTrial
      default: return null
    }
  }
  /** How many records of the last press are still to come. */
  let pressed = 0
  return log.flatMap((r) => {
    if (r.type === 'press') pressed = buttons[r.button].do.length
    const action = r.type === 'press' ? press(r.button) : r.source === 'operator' ? actionOf(r) : null
    if (!action || (r.type !== 'press' && pressed-- > 0)) return []
    return [{ action, applySeq: r.seq }]
  })
}

// ---- the engine alone ----

/** 'enter:goal' as a zone change. */
export function change(event: string): ZoneChange {
  const [edge, zone] = event.split(':')
  return { edge: edge as ZoneChange['edge'], zone }
}

export interface SessionOptions extends TaskOptions {
  /** The zone changes that a teleport to each spawn makes, or a switch to it: under 'world/spawn'. */
  spawns?: Record<string, string[]>
  /** Spawns that an operator cannot have the agent put on, under 'world/spawn', each with the reason. */
  closed?: Record<string, string>
  /** Worlds in which there is room where the agent is; under 'world/' in `spawns` what a switch to it there changes. */
  room?: Id[]
  resume?: TaskSnapshot
  /** The world the agent is in at the start, if not the initial one. */
  startWorld?: Id
  /** Takes the variables each time that what an operator has set begins to count. */
  changed?: Array<Record<Id, unknown>>
}

export interface Session {
  engine: TaskEngine
  task: CompiledTask
  log: TaskRecord[]
  /** The calls to the host other than log(), '<seq>/<epoch>@<ms> <call>'. */
  calls: string[]
  /** The epoch in force, which goes up with every teleport and switch. */
  readonly epoch: number
  /** One sample at device time `ms`, with zone changes as 'enter:<zone>' or 'exit:<zone>'. */
  at(ms: number, ...events: string[]): Session
  /** An operator asks for actions, one after another. */
  ask(...actions: Array<Action | Press>): Session
  /** The answer to an action of an operator; null while there is none. */
  answer(action: Action | Press, options?: Omit<PerformOptions, 'source'>): Promise<Performed | null>
  /** The records since lines() or only() was called last, as lines. */
  lines(): string[]
  /** The same, of these types only. */
  only(...types: Array<TaskRecord['type']>): string[]
}

/** An engine on a host that does nothing but count epochs and note its calls. */
export function session(task: Task, options: SessionOptions = {}): Session {
  const log: TaskRecord[] = []
  const calls: string[] = []
  let epoch = 0, seq = 0, read = 0
  const note = (call: string, at: Stamp) => calls.push(`${at.seq}/${at.epoch}@${at.t_dev_us / 1000} ${call}`)
  const host: TaskHost = {
    log: (record) => log.push(record),
    teleport(spawn, stamp) {
      note(`teleport ${spawn}`, stamp)
      return { epoch: ++epoch, changes: (options.spawns?.[spawn] ?? []).map(change) }
    },
    switchWorld(world, spawn, transition, stamp) {
      const where = spawn === null ? 'in place' : `at ${spawn}`
      note(`switch to ${world} ${where}: ${Object.values(transition).join(' ')}`, stamp)
      return { epoch: ++epoch, changes: (options.spawns?.[`${world}/${spawn ?? ''}`] ?? []).map(change) }
    },
    hasRoomIn: (world) => options.room?.includes(world) ?? false,
    cannotGoTo: (world, spawn) => options.closed?.[`${world}/${spawn}`] ?? null,
    switched: (world, stamp) => note(`switched to ${world}`, stamp),
    freeze: (frozen, stamp) => note(`freeze ${frozen}`, stamp),
    display: (state, stamp) => note(`display ${state}`, stamp),
    reward: (amount, stamp, trial) => note(`reward ${JSON.stringify(amount)} for trial ${trial}`, stamp),
    valuesChanged: (variables) => options.changed?.push(variables),
    endSession: (reason, stamp) => note(`endSession ${reason}`, stamp),
  }
  const { seed, worlds, initialWorld } = options
  const program = compiled(task, { seed, worlds, initialWorld })
  const engine = createTaskEngine(program, host, options.resume, options.startWorld)
  const recent = () => {
    const part = log.slice(read)
    read = log.length
    return part
  }
  const result: Session = {
    engine,
    task: program,
    log,
    calls,
    get epoch() { return epoch },
    at(ms, ...events) {
      engine.sample({ seq: seq++, epoch, t_dev_us: Math.round(ms * 1000) }, events.map(change))
      return result
    },
    ask(...actions) {
      for (const action of actions) void engine.perform(action, { source: 'operator' })
      return result
    },
    answer: (action, more = {}) =>
      Promise.race([engine.perform(action, { source: 'operator', ...more }), new Promise<null>((none) => {
        setImmediate(() => none(null))
      })]),
    lines: () => lines(recent()),
    only: (...types) => lines(recent().filter((r) => types.includes(r.type))),
  }
  return result
}

// ---- zones without physics ----

/**
 * A zone sensor for boxes of the experiment file (not turned): the zone point is 1.15 above the feet
 * (ADR-0001 R1); exits, then entries, each by id.
 */
export function boxZones(zones: Record<Id, Zone>): ZoneSensor {
  let inside: string[] = []
  const holds = ({ position, size }: Zone, point: number[]) =>
    point.every((p, axis) => Math.abs(p - position[axis]) <= size[axis] / 2)
  return {
    update(x, feetY, z) {
      const now = Object.keys(zones).filter((id) => holds(zones[id], [x, feetY + 1.15, z])).sort()
      const left = inside.filter((id) => !now.includes(id)), entered = now.filter((id) => !inside.includes(id))
      inside = now
      return [...left.map((id) => change(`exit:${id}`)), ...entered.map((id) => change(`enter:${id}`))]
    },
  }
}

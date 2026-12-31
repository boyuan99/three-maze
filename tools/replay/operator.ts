// What an operator had the motion worker do in a session, for doing it again at the same samples
// (docs/data-format-v1.md, section 5).
import type { Action } from '../../src/experiment/types.ts'
import type { EventData } from '../../src/protocol/linkTypes.ts'
import type { Press } from '../../src/task/actions.ts'
import type { LogLine } from './folder.ts'

/** The actions that the motion worker does. The runtime does the others itself, and they do nothing to a run. */
const OF_THE_WORKER: ReadonlySet<string> = new Set(
  ['press', 'teleport', 'freeze', 'display', 'set', 'timer', 'trial', 'switchWorld'])

/** An action, the sample after which it was done, and the line of events.jsonl that says so. */
export interface Asked {
  action: Action | Press
  seq: number
  line: number
  /** Its request has no answer in the record: the events that it caused are all there is of it. */
  isUnanswered?: boolean
}

/** The action that an event with the source `operator` is the first sign of, if it is one. */
export function actionOf(event: EventData, before: EventData | undefined): Action | Press | null {
  // Of a button it is the first of its events; two presses at one sample are told apart by their rows only
  if (event.button !== undefined) return before?.button === event.button && before.seq === event.seq ? null : { press: event.button }
  switch (event.kind) {
    case 'reward':
      return { reward: event.duration_ms === undefined ? { volumeUl: event.volume_ul }
        : { durationMs: event.duration_ms } }
    // that of a switch belongs to it
    case 'teleport_applied': return before?.kind === 'world_switch' ? null : { teleport: event.spawn! }
    case 'freeze': return { freeze: event.freeze }
    case 'display': return { display: event.display }
    case 'variables': return { set: event.values as Extract<Action, { set: unknown }>['set'] }
    case 'timer':
      return { timer: event.edge === 'cancel' ? { cancel: event.timer }
        : { start: event.timer, duration: (event.due_us - event.t_dev_us) / 1e6 } }
    case 'world_switch': {
      const { to: world, spawn } = event
      // One that names no spawn has kept the agent's place, as it does again
      const to = spawn === undefined ? { world, keep: 'pose' as const } : { world, spawn }
      if (event.transition.type === 'cut') return { switchWorld: to }
      const { duration_us, ...how } = event.transition
      return { switchWorld: { ...to, transition: { ...how, duration: duration_us / 1e6 } } }
    }
    // a trial without an outcome was closed by the start of the next, which is ignored if it was the last
    case 'trial_end': return event.outcome === null ? null : { trial: { end: event.outcome } }
    case 'trial_start': case 'trial_ignored': return { trial: 'start' }
    case 'task_end': return event.reason === 'endSession' ? { endSession: {} } : null
    default: return null
  }
}

/** An event of the motion worker as it sent it: events.jsonl keeps all but the stamp under `data`. */
export const eventIn = ({ said: { kind, seq, epoch, t_dev_us, world, data } }: LogLine): EventData =>
  ({ kind, seq, epoch, t_dev_us, world, ...data })

/** Tells one action from another at the same sample: its name, and for a trial or a timer whether it starts or ends, for a press the button. */
function kindOf(action: Action | Press): string {
  const [name, value] = Object.entries(action)[0]!
  const way = name === 'press' ? value : name !== 'trial' && name !== 'timer' ? '' : typeof value === 'string' ? value : Object.keys(value)[0]
  return `${name} ${way}`
}

/**
 * The actions in the order in which they were done. Each is taken as it was asked for, from the row that says
 * that it was done. Where the answer did not come, or not before the runtime was killed, its events tell what
 * it was: `said` are those of the motion worker, in the order of the log.
 */
export function askedIn(log: readonly LogLine[], said: readonly LogLine[]): Asked[] {
  const events = said.map(eventIn)
  const done: Asked[] = events.flatMap((event, i) => {
    const action = event.source === 'operator' ? actionOf(event, events[i - 1]) : null
    return action && OF_THE_WORKER.has(Object.keys(action)[0]!)
      ? [{ action, seq: event.seq, line: said[i]!.line, isUnanswered: true }] : []
  })
  let last: Asked | undefined
  for (const { line, said: { src, seq, data } } of log) {
    const action: Action | Press | undefined = data?.action
    if (src !== 'operator' || data?.outcome !== 'done' || !action || !OF_THE_WORKER.has(Object.keys(action)[0]!)) continue
    const kind = kindOf(action)
    // Its events come before the row (SPEC.md, O2): those behind it are of a later one of its kind
    const its = done.find(one => one.isUnanswered && one.line < line && one.seq === seq && kindOf(one.action) === kind)
    if (its) last = Object.assign(its, { action, isUnanswered: false })
    else {
      // One without events of its own, such as the second press of a button at one sample: right after the one answered before it
      const at = last?.seq === seq ? done.indexOf(last!) + 1 : done.length
      last = { action, seq, line }
      done.splice(at, 0, last)
    }
  }
  return done
}

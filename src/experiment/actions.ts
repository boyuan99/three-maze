// Every action and event of a file's task with its JSON Pointer, whatever else may be wrong with the
// file: for the checks that look for a name wherever it can stand (./reserved.ts, ./version.ts). What the
// actions mean is read by ./content.ts.
import { pointerToken } from './diagnostics.ts'
import { isRecord } from './mend.ts'

export interface Found {
  action: Record<string, unknown>
  at: string
}
export interface Machine {
  /** Those of the states and of the buttons. */
  actions: Found[]
  /** The keys of every state's `on`, with their pointers. */
  events: Array<{ event: string, at: string }>
}

/** The entries of a list that are objects, with their pointers. */
export function* objectsIn(
  list: unknown, at: string,
): Generator<{ entry: Record<string, unknown>, at: string }> {
  if (!Array.isArray(list)) return
  for (const [i, entry] of (list as unknown[]).entries()) {
    if (isRecord(entry)) yield { entry, at: `${at}/${i}` }
  }
}

export function readMachine(file: unknown): Machine {
  const found: Machine = { actions: [], events: [] }
  const task = isRecord(file) ? file.task : undefined
  const machine = isRecord(task) && isRecord(task.stateMachine) ? task.stateMachine : {}
  const actions = (list: unknown, listAt: string) => {
    for (const { entry, at } of objectsIn(list, listAt)) found.actions.push({ action: entry, at })
  }
  const transitions = (list: unknown, listAt: string) => {
    for (const { entry, at } of objectsIn(list, listAt)) actions(entry.do, `${at}/do`)
  }
  for (const [id, state] of Object.entries(isRecord(machine.states) ? machine.states : {})) {
    if (!isRecord(state)) continue
    const at = `/task/stateMachine/states/${pointerToken(id)}`
    actions(state.entry, `${at}/entry`)
    actions(state.exit, `${at}/exit`)
    transitions(state.always, `${at}/always`)
    for (const [event, list] of Object.entries(isRecord(state.on) ? state.on : {})) {
      const eventAt = `${at}/on/${pointerToken(event)}`
      found.events.push({ event, at: eventAt })
      transitions(list, eventAt)
    }
  }
  for (const [id, button] of Object.entries(isRecord(task) && isRecord(task.buttons) ? task.buttons : {})) {
    if (isRecord(button)) actions(button.do, `/task/buttons/${pointerToken(id)}/do`)
  }
  return found
}

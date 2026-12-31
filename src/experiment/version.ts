// Which version of the format a file needs (ADR-0005 F6; Amendment 2026-12-24). Format 1.1 only adds to
// 1.0, so a file is of version 1.1 if it uses something that 1.1 added, and of version 1.0 otherwise. The
// version is therefore worked out from the content and never asked of the author:
//
// - the formatter (./format.ts) writes exactly the version that the content needs, so a file to which
//   the designer adds a second world says "1.1" when it is saved, and "1.0" again when the second world
//   is gone and nothing else needs more;
// - the validator (./validate.ts) reports a file that says "1.0" and uses more, once, however much of
//   1.1 it uses, with the fix that writes the version. The other way round nothing is wrong: every file
//   that is valid under 1.0 is valid under 1.1 and means the same.
import { readMachine } from './actions.ts'
import { pointerToken } from './diagnostics.ts'
import { isRecord } from './mend.ts'
import { EXPERIMENT_VERSIONS } from './types.ts'
import type { ExperimentVersion } from './types.ts'
import { ACTIONS, EVENT_FORMS } from './vocabulary.generated.ts'

/** Whether a value of `version` is one that this program reads. */
export const isKnownVersion = (version: unknown): version is ExperimentVersion =>
  (EXPERIMENT_VERSIONS as readonly unknown[]).includes(version)

/** Something in a file that format 1.0 does not have. */
export interface NewerUse {
  /** For a sentence: 'several worlds', 'the action "switchWorld"'. */
  what: string
  /** Where the file has it first. */
  at: string
}

const isNewer = (since: string | null | undefined) => typeof since === 'string' && since !== '1.0'
const sinceOf = (table: Record<string, { since: string | null }>, name: string) =>
  (Object.hasOwn(table, name) ? table[name]!.since : null)

/** What a file uses that came with format 1.1, each once. The file may have mistakes in it. */
export function newerUses(file: unknown): NewerUse[] {
  const found = new Map<string, string>()
  const use = (what: string, at: string) => { if (!found.has(what)) found.set(what, at) }
  const worlds = Object.entries(isRecord(file) && isRecord(file.worlds) ? file.worlds : {})
  if (worlds.length > 1) use('several worlds', `/worlds/${pointerToken(worlds[1]![0])}`)
  for (const [id, world] of worlds) {
    if (!isRecord(world)) continue
    const at = `/worlds/${pointerToken(id)}`
    if (Object.hasOwn(world, 'taskParams')) use('"taskParams" in a world', `${at}/taskParams`)
    for (const [zone, value] of Object.entries(isRecord(world.zones) ? world.zones : {})) {
      if (isRecord(value) && Object.hasOwn(value, 'edges')) use('"edges" in a zone', `${at}/zones/${pointerToken(zone)}/edges`)
    }
  }
  const task = isRecord(file) && isRecord(file.task) ? file.task : {}
  for (const [id, variable] of Object.entries(isRecord(task.variables) ? task.variables : {})) {
    if (!isRecord(variable)) continue
    if (Object.hasOwn(variable, 'countOf')) {
      use('a variable that counts over the last trials', `/task/variables/${pointerToken(id)}`)
    }
    if (Object.hasOwn(variable, 'setting')) {
      use('"setting" in a variable', `/task/variables/${pointerToken(id)}/setting`)
    }
  }
  if (Object.hasOwn(task, 'buttons')) use('"buttons" in the task', '/task/buttons')
  const trials = isRecord(task.trials) ? task.trials : {}
  if (Object.hasOwn(trials, 'seedPerSession')) use('"seedPerSession" in "trials"', '/task/trials/seedPerSession')
  for (const [id, factor] of Object.entries(isRecord(trials.factors) ? trials.factors : {})) {
    if (!isRecord(factor) || !Object.hasOwn(factor, 'maxRun')) continue
    use('"maxRun" in a factor', `/task/trials/factors/${pointerToken(id)}/maxRun`)
  }
  const { actions, events } = readMachine(file)
  for (const { action, at } of actions) {
    for (const [name, value] of Object.entries(action)) {
      if (isNewer(sinceOf(ACTIONS, name))) use(`the action "${name}"`, `${at}/${name}`)
      if (name === 'timer' && isRecord(value) && Object.hasOwn(value, 'durationMs')) {
        use('"durationMs" in a timer', `${at}/timer/durationMs`)
      }
      const entries = isRecord(value) && (name === 'reward' || name === 'set') ? Object.entries(value) : []
      for (const [key, entry] of entries) {
        if (!isRecord(entry)) continue
        const here = `${at}/${name}/${pointerToken(key)}`
        if (name === 'reward') use('a reward amount that is read from somewhere', here)
        else if (Object.hasOwn(entry, 'add')) use('{"add": …} in the action "set"', here)
      }
    }
  }
  for (const { event, at } of events) {
    if (isNewer(sinceOf(EVENT_FORMS, event.split(':')[0]!))) use(`the event "${event}"`, at)
  }
  return [...found].map(([what, at]) => ({ what, at }))
}

/** The lowest version of the format that has everything the file uses. */
export const neededVersion = (file: unknown): ExperimentVersion => (newerUses(file).length ? '1.1' : '1.0')

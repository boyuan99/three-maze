// The actions whose form changed together with their name (schema/vocabulary.json, formerNames;
// ADR-0005 F5): what v0.3, the designs and the prototypes wrote, and what it is now. Those that only
// got another name, such as water for reward, need no more than ./suggest.ts.
import { isRecord } from './mend.ts'

interface Rewritten {
  action: Record<string, unknown>
  /** Where the parts of the new action come from (./mend.ts, Mended). */
  origins: Record<string, string[]>
}

/** The first of the keys that a value has, or the value itself if it is no object. */
function part(value: unknown, ...keys: string[]): { value: unknown, from: string[] } {
  if (!isRecord(value)) return { value, from: [] }
  const key = keys.find(name => value[name] !== undefined)
  return key === undefined ? { value: undefined, from: [] } : { value: value[key], from: [key] }
}

interface FormerAction {
  names: readonly string[]
  rewrite(value: unknown): Rewritten
}

export const FORMER_ACTIONS: readonly FormerAction[] = [
  {
    names: ['startTimer', 'set_timer'],
    rewrite(value) {
      const timer = part(value, 'id', 'name', 'timer')
      const duration = part(isRecord(value) ? value : {}, 'duration', 'seconds', 'time')
      return {
        action: { timer: { start: timer.value, duration: duration.value } },
        origins: { '/timer/start': timer.from, '/timer/duration': duration.from },
      }
    },
  },
  {
    names: ['cancelTimer', 'cancel_timer'],
    rewrite(value) {
      const timer = part(value, 'id', 'name', 'timer')
      return { action: { timer: { cancel: timer.value } }, origins: { '/timer/cancel': timer.from } }
    },
  },
  { names: ['startTrial', 'start_trial'], rewrite: () => ({ action: { trial: 'start' }, origins: {} }) },
  {
    names: ['endTrial', 'end_trial'],
    rewrite(value) {
      const outcome = part(value, 'outcome', 'id', 'result')
      return { action: { trial: { end: outcome.value } }, origins: { '/trial/end': outcome.from } }
    },
  },
  {
    names: ['blackout'],
    rewrite: value => ({ action: { display: value === false ? 'on' : 'blank' }, origins: {} }),
  },
  { names: ['lock_motion'], rewrite: value => ({ action: { freeze: value !== false }, origins: {} }) },
]

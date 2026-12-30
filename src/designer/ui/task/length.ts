// How long a session takes, as the rehearsal has found out (src/designer/task/rehearse.ts), in words
// that say what the figure rests on.
import type { Task } from '../../../experiment/types.ts'
import { enumerated } from '../../../experiment/words.ts'
import { plural } from '../../core/words.ts'
import type { Rehearsal, Stuck } from '../../task/rehearse.ts'
import { endsByItself, plannedTrials, roughly } from '../../task/session.ts'

interface ExpectedLength {
  /** 'about 15 min', 'about 170 of 240 trials'; for a session that does not come to its end 'but gets stuck in judge'. */
  text: string
  tip: string
  /** The task does not come to its end by itself. */
  bad: boolean
}

const why = (stuck: Stuck | null, several: boolean): string => {
  const waits = `it waits for no zone${several ? ' of this world' : ''} and for no timer that runs`
  switch (stuck?.why) {
    case 'frozen': return 'the animal is frozen there, and no timer runs that could end it'
    case 'no way': return `no way leads to ${enumerated(stuck.zones, 'or')}`
    case 'circle': return 'the animal goes from zone to zone, and nothing ever comes of it'
    case 'undecided': return `none of its conditions holds, and ${waits}`
    default: return waits
  }
}

export function expectedLength(
  task: Task, { ended, seconds, state, trials, fault, stuck, worlds }: Rehearsal, speed: number
): ExpectedLength | null {
  if (ended === 'stuck') {
    const when = seconds < 1 ? 'From the beginning' : `After ${roughly(seconds)}`
    const reason = why(stuck, worlds.length > 1)
    return { text: `but gets stuck in ${state}`, tip: `${when} nothing leads on from ${state}: ${reason}.`, bad: true }
  }
  if (ended === 'fault') return { text: 'but stops with a fault', tip: fault ?? 'The task stops in the middle.', bad: true }
  const animal = `Rehearsed with a model animal that runs ${speed} cm/s, always the shortest way, into zones chosen at random`
  const count = plural(trials.length, 'trial')
  if (ended === 'too long') {
    // Nobody expects an end of a session that has none
    return endsByItself(task) ? { text: 'but not within a day', tip: `${animal}: ${count} in a day.`, bad: true } : null
  }
  const tip = `${animal}: ${count} in ${roughly(seconds)}. The pauses and detours of a real one come on top.`
  const planned = Math.min(plannedTrials(task) ?? Infinity, task.end?.maxTrials ?? Infinity)
  const isTime = ended === 'maxDuration'
  // How long a session takes that is ended by the clock it says itself; not how far it gets until then
  if (planned < Infinity && trials.length < planned) {
    return { text: `about ${trials.length} of ${planned} trials${isTime ? '' : ` in ${roughly(seconds)}`}`, tip, bad: false }
  }
  if (isTime) return trials.length ? { text: `about ${count}`, tip, bad: false } : null
  return { text: `about ${roughly(seconds)}`, tip, bad: false }
}

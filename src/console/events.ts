// What happened in a session, as lines that a person reads, the newest first: the store's events, the faults that this
// window has noticed, each with its length (watch.ts), and the steps that nobody has answered. In short, the trials
// between two other things are one line, so that notes, steps and warnings stay in sight and the list reads as a page
// of a notebook. Plain functions.
//
//   const lines = linesOf(session, now)             // every trial has a line
//   const lines = inShort(linesOf(session, now))
//
//   { key, t, sign, text, more, tone, byHand, trial }
//
// `key` stays the same as long as the line is there, for v-for. `sign` is the name of an icon (src/ui/icons.ts), `more`
// what stands at the right end, such as how long it took, and `trial` the number of the trial that a press on the line
// picks. An alarm that goes on has a line whose `more` grows. Every one of a session's lines is there, thousands in a
// long one: a page draws those that are in view (src/ui/parts/LineList.vue).
import type { IconName } from '../ui/icons.ts'
import { oneLine, warningWords } from './failures.ts'
import { BY_HAND } from './outcomes.ts'
import type { SessionEvent } from './sessionLink.js'
import { isDryAt, openSteps, pausesOf } from './sums.ts'
import { clockWords } from './voice.ts'
import { VALVE_MAY_BE_OPEN } from './watch.ts'
import type { SeenSession, Trial } from './watch.ts'
import { amount, lasting, lower } from './words.ts'

export const EVENT_WORDS = [{ value: 'short', label: 'In short', tip: 'The trials between two other events in one line' }, { value: 'all', label: 'Every trial' }] as const

export interface EventLine {
  key: string
  t: number
  sign: IconName
  text: string
  more: string
  tone: '' | 'good' | 'warned' | 'bad'
  byHand: boolean
  /** Of one trial: its number, with what the short form of the list makes of it */
  trial: number | null
  seconds?: number
  rewarded?: boolean
  /** The task does this again and again: it stands only among all trials */
  isSmall?: true
}

const SIGNS = {
  trial: 'drop', dry: 'circle', water: 'hand', back: 'arrow-counter-clockwise', pause: 'pause-fill', note: 'note', mark: 'bookmark-simple', set: 'sliders-horizontal',
  run: 'lightning', world: 'globe-simple', alarm: 'warning-octagon', warning: 'warning', fall: 'arrow-line-down', start: 'play-fill', end: 'stop-fill'
} as const satisfies Record<string, IconName>
const STEP_WORDS: Record<string, string> = {
  reward: 'Water by hand', teleport: 'Back to start', freeze: 'Pause', display: 'Black', note: 'A note', mark: 'A mark', run: 'An action', set: 'A setting', endSession: 'The end'
}
type Told = Partial<Omit<EventLine, 'key' | 't' | 'sign'>> & { sign: keyof typeof SIGNS, text: string }

/** The value of a variable of a task, as the page has it */
const valueWords = (value: unknown): string => value === true ? 'yes' : value === false ? 'no' : String(value)

/**
 * What an event is for a person; null for one that another line tells already. `at`: where it stands in the events of the session; `ended`: the
 * trials of a session of v1 by their numbers
 */
function told(event: SessionEvent, at: number, session: SeenSession, now: number, ended: ReadonlyMap<number, Trial>): Told | null {
  const { status } = session, { isV1 } = status, isRehearsal = status.rehearsal === true, { t, kind, trial, action } = event
  switch (kind) {
    case 'start': return { sign: 'start', text: isRehearsal ? 'Rehearsal began' : 'Session began' }
    case 'end': {
      const { endedBy } = session, { error, endReason } = status
      if (isV1 && (error || endReason)) return { sign: 'end', text: `Ended: ${lower(oneLine(error || endReason!))}`, tone: error ? 'bad' : '' }
      if (endedBy === 'operator' || endedBy === null) return { sign: 'end', text: isRehearsal ? 'Rehearsal ended' : 'Session ended' }
      return { sign: 'end', text: `Ended: the ${endedBy === 'unknown' ? 'backend stopped' : 'stimulus window was closed'}`, tone: 'bad' }
    }
    case 'failed': return { sign: 'alarm', text: 'It did not start', tone: 'bad' }
    case 'trial_end': {
      // In v1 its water can come after its end, and between two trials none runs
      const { durationS, outcome } = event, seconds = Math.max(0, durationS), rewarded = (ended.get(trial)?.rewarded ?? event.rewarded) && !isDryAt(session, t)
      const world = (status.offers?.worlds.length ?? 0) > 1 && event.world ? `${event.world}, ` : ''
      return { sign: rewarded ? 'trial' : 'dry', text: `Trial ${trial}${outcome ? `: ${outcome === BY_HAND ? 'by hand' : outcome}` : ''}`, trial, seconds, rewarded, more: `${world}${seconds.toFixed(1)} s`, tone: rewarded ? 'good' : '' }
    }
    case 'trial_void': return { sign: 'warning', text: `Trial ${trial} does not count: ${event.why}`, tone: 'warned' }
    // Of one that was cut short, or whose length nobody has measured, it is not said that so much came
    case 'reward': {
      const { ms, ul, isAsked, isCut } = event, came = isV1 ? amount({ ms, ul }) : `${ms} ms`
      return event.manual ? { sign: 'water', text: isRehearsal ? 'Water by hand, counted' : 'Water by hand', more: `${came}${isAsked ? ' asked for' : ''}${isCut ? ', cut short' : ''}`, byHand: true } : null
    }
    // The world of a trial stands with it, and where an operator has sent the animal in the line of his step
    case 'world_switch': return event.byHand || event.isAtStart ? null : { sign: 'world', text: `World ${event.to}`, ...(status.trials !== null && { isSmall: true }) }
    case 'reset': return event.cause === 'operator' ? { sign: 'back', text: isV1 ? 'Back to start' : `Back to start, trial ${trial} goes on`, byHand: true } : null
    case 'fall': {
      if (isV1) return { sign: 'fall', text: trial ? `Fell off in trial ${trial}` : 'Fell off' }
      // It ends with the way back to the start, which each experiment makes when it likes
      let back = at
      while (back >= 0 && session.events[back]!.kind !== 'reset') back--
      return { sign: 'fall', text: `Fell off in trial ${trial}`, more: back >= 0 ? lasting(session.events[back]!.t - t) : '' }
    }
    case 'walker': return { sign: 'warning', text: event.text }
    case 'note': return { sign: 'note', text: event.text, byHand: true }
    case 'mark': return { sign: 'mark', text: `Mark ${session.markOf(event) ?? ''}`.trim(), byHand: true }
    case 'warning': {
      if (VALVE_MAY_BE_OPEN.test(event.text)) return { sign: 'alarm', text: 'The valve may be open', tone: 'bad' }
      // The time that it was black has a line of its own, if this window has seen it
      if (event.code === 'PICTURE_LOST' && !isV1) return session.alarms(now).some(fault => fault.id === 'picture' && fault.t === t) ? null : { sign: 'alarm', text: 'Stimulus black', tone: 'bad' }
      // The backend says these again at the end of each trial, or has said just before what they are
      if (/^DAQ not available for|^Water delivery failed$/.test(event.text)) return null
      const isBad = ['DATA_LOST', 'BALL_LOST', 'PICTURE_LOST'].includes(event.code)
      // The end has cut it off, and nothing was wrong with the water
      if (event.isAtEnd) return { sign: 'dry', text: event.text }
      return { sign: isBad ? 'alarm' : 'warning', text: clockWords(warningWords(event.text, status.port)), tone: isBad ? 'bad' : 'warned' }
    }
  }
  if (action === 'freeze' && event.on) {
    const pause = pausesOf(session, now).find(({ from }) => from === t)
    return pause ? { sign: 'pause', text: 'Paused', more: `${lasting(pause.to - pause.from)}${pause.blacked ? ', black' : ''}`, byHand: true } : null
  }
  // Not to be taken for water that was given: it says that something was set, and from when on
  if (action === 'set') {
    const { label = event.name, unit = '' } = status.settings.find(({ name }) => name === event.name) ?? {}
    // The task of v1 sets its variables, too, but none that waits for the next trial
    const isBack = (!isV1 || event.result?.fromTrial) && session.knowsAll && session.settingsIn(trial).some(({ name, value }) => name === event.name && value === event.value)
    return { sign: 'set', text: `Set: ${label} ${isV1 ? valueWords(event.value) : event.value} ${unit}`.trim(), more: isBack ? 'as it was' : event.result?.fromTrial ? `from trial ${event.result.fromTrial}` : '', byHand: true }
  }
  if (action === 'run') return { sign: 'run', text: status.actions.find(({ name }) => name === event.name)?.label ?? event.name, byHand: true }
  return null
}

export function linesOf(session: SeenSession, now: number): EventLine[] {
  const same = new Map<string, number>()
  const line = (t: number, id: string, { sign, text, more = '', tone = '', byHand = false, trial = null, ...rest }: Told): EventLine => {
    // Two of a kind that were told in the same moment are told apart by which came first
    const before = same.get(id) ?? 0
    same.set(id, before + 1)
    return { key: before ? `${id} ${before}` : id, t, sign: SIGNS[sign], text, more, tone, byHand, trial, ...rest }
  }
  const ended = new Map(session.status.isV1 ? session.trials.map(one => [one.number, one]) : [])
  let block: string | null | undefined
  const lines = [...session.events].reverse().flatMap((event, n) => {
    const before = block, what = told(event, session.events.length - 1 - n, session, now, ended), its = what ? [line(event.t, `${event.kind} ${event.t}`, what)] : []
    // Of a long session a window that comes late has only the ends of the first trials
    if ((event.kind !== 'trial_start' && event.kind !== 'trial_end') || event.block === before) return its
    block = event.block
    return before && block ? [line(event.t, `block ${event.trial}`, { sign: 'start', text: `Block ${block}`, more: `from trial ${event.trial}` }), ...its] : its
  }).reverse()
  const own = [
    ...openSteps(session).map(({ sentAt, action, id }) => line(sentAt, `step ${id}`, { sign: 'warning', text: STEP_WORDS[action] ?? action, more: 'no answer', tone: 'warned' })),
    ...session.alarms(now).map(({ t, text, lastsMs, id }) => {
      const isQuiet = id === 'covered'
      return line(t, `${id} ${t}`, { sign: isQuiet ? 'warning' : 'alarm', text, more: lasting(lastsMs), tone: isQuiet ? 'warned' : 'bad' })
    })
  ].sort((a, b) => b.t - a.t)
  // The events stand in the order in which they came, also if the clock was set back in between
  const all: EventLine[] = []
  for (const one of lines) {
    while (own[0] && own[0].t >= one.t) all.push(own.shift()!)
    all.push(one)
  }
  return [...all, ...own]
}

export function inShort(lines: readonly EventLine[]): EventLine[] {
  const groups: EventLine[][] = []
  for (const line of lines) {
    if (line.isSmall) continue
    const newer = groups.at(-1)
    if (line.trial !== null && newer?.[0]!.trial) newer.push(line)
    else groups.push([line])
  }
  return groups.map((those) => {
    const [last] = those, first = those.at(-1)!
    if (those.length === 1) return last!
    const given = those.filter(({ rewarded }) => rewarded).length, mean = those.reduce((sum, { seconds = 0 }) => sum + seconds, 0) / those.length
    return {
      ...last!, key: `trials ${first.trial}`, trial: null, text: `Trials ${first.trial} to ${last!.trial}`, sign: given ? SIGNS.trial : SIGNS.dry, tone: given ? 'good' : '',
      more: given === those.length ? `${mean.toFixed(0)} s each` : given ? `${given} rewarded` : 'no water'
    }
  })
}

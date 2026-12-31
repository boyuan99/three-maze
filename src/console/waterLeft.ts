// The water of a session of v1, as somebody who watches it has to know it: rewards of the task that the rig has refused, and the end of the
// water that the rig file allows for one session, told before it is reached. Plain functions.
import { waterTrouble } from './alarmWords.ts'
import type { SeenSession } from './watch.ts'

/** Rewards that were refused one after the other, up to now or until the task gave one again; null if there was none */
export interface Refused {
  /** So many in a row, and so many in all */
  count: number
  all: number
  /** The first trial of the row, 0 before the first */
  trial: number
  title: string
  todo: string
  /** The task has given one since: when, and in which trial */
  until: number | null
}
/** What the end of a session has cut off is no trouble of the water, and that of a button is none of the task's */
export function refusedIn({ events, status }: Pick<SeenSession, 'events' | 'status'>): Refused | null {
  let count = 0, until: number | null = null, first: SeenSession['events'][number] | null = null, newest: SeenSession['events'][number] | null = null
  // The newest first
  for (const event of events) {
    if (event.kind === 'warning' && event.code === 'NO_WATER' && !event.isAtEnd && !event.byHand) {
      count++
      first = event
      newest ??= event
    } else if (event.kind === 'reward' && !event.manual) {
      if (count) break
      until = event.trial
    }
  }
  if (!first || !newest) return null
  // The newest says why it is so now
  const { title = waterTrouble('').title, todo = waterTrouble('').todo } = newest
  return { count, all: Math.max(count, status.waterRefused ?? 0), trial: first.trial, title, todo, until }
}

/** What did not come as it should of all the water of a session: '3 refused, 1 cut short', or '' if nothing is known of any */
export const amissIn = ({ waterRefused = 0, waterCut = 0, waterUnsure = 0 }: SeenSession['status']): string =>
  ([[waterRefused, 'refused'], [waterCut, 'cut short'], [waterUnsure, 'not confirmed']] as const).flatMap(([count, how]) => count ? [`${count} ${how}`] : []).join(', ')

export interface WaterLeft {
  /** For how long the valve may still open in this session, and how much of all that is */
  ms: number
  share: number
  /** So many rewards of the last size; null if nobody knows how large one is */
  rewards: number | null
  /** 0 for a tenth of all, 1 for ten rewards, 2 for three, 3 for none: then the rig refuses the next one */
  level: 0 | 1 | 2 | 3
}
/** null as long as there is plenty of it, without a rig that has a limit, and in a rehearsal, where nobody drinks it */
export function waterLeft({ events, status: { waterLimits, reward, valve, rehearsal } }: Pick<SeenSession, 'events' | 'status'>): WaterLeft | null {
  if (!waterLimits || !valve.available || rehearsal) return null
  const { leftMs: ms, mostMs } = waterLimits, last = events.find(({ kind, manual, isCut }) => kind === 'reward' && !manual && !isCut) as { ms: number } | undefined
  // A reward in microlitres opens the valve for as long as the last whole one did
  const size = reward?.ms ?? last?.ms, rewards = size ? Math.floor(ms / size + 1e-6) : null, share = mostMs ? ms / mostMs : 0
  const level = ms <= 0 || rewards === 0 ? 3 : rewards !== null && rewards < 3 ? 2 : rewards !== null && rewards < 10 ? 1 : share < 0.1 ? 0 : null
  return level === null ? null : { ms, share, rewards, level }
}

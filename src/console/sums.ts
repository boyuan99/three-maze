// What the pages work out for themselves of a session as src/console/watch.ts gives it. Plain functions.
//
// Where not everything is known, because the window was opened in the middle of the session, a sum is null: a page
// then leaves it out and does not tell a part of it for the whole.
import type { SessionEvent, SessionStatus, Step } from './sessionLink.js'
import type { SeenSession, Slow, SlowSpan } from './watch.ts'

/**
 * The maze moves by a fixed step for each frame of the stimulus, so its frames a second are the gain between ball and
 * maze: right at 60, over 1 % off to be told, over 10 % off the data are spoilt
 */
const FRAMES = 60, ALLOWED = 0.01, SPOILT = 0.1
export interface Gain { percent: number, slow: boolean, spoilt: boolean }
/** What so many frames a second do to the maze; null if they are right, or if nobody has counted them */
export function gainOf(fps: number | undefined): Gain | null {
  const off = (fps ?? FRAMES) / FRAMES - 1, size = Math.abs(off) - 1e-9
  return size <= ALLOWED ? null : { percent: Math.round(100 * size), slow: off < 0, spoilt: size > SPOILT }
}
/** Times of a wrong rate together: since when, how long in all, and how many frames a second there were on average; null for none */
export function slowOf(spans: readonly SlowSpan[], now: number): Slow | null {
  const long = spans.map(({ from, to }) => Math.max(0, (to ?? now) - from)), lastsMs = long.reduce((sum, ms) => sum + ms, 0)
  if (!spans.length) return null
  const mean = lastsMs ? spans.reduce((sum, { fps }, i) => sum + fps * long[i]!, 0) / lastsMs : spans.at(-1)!.fps
  return { at: spans[0]!.from, lastsMs, fps: Math.round(10 * mean) / 10, isOn: spans.at(-1)!.to === null, spans }
}

/** Those of a session, the oldest first. One that goes on reaches up to now */
export const pausesOf = ({ pauses }: Pick<SeenSession, 'pauses'>, now: number) =>
  pauses.map(pause => ({ ...pause, to: pause.to ?? now, isOpen: pause.to === null }))
/** ms in all */
export const pausedFor = (session: Pick<SeenSession, 'pauses' | 'knowsAll'>, now: number): number | null =>
  session.knowsAll ? pausesOf(session, now).reduce((sum, { from, to }) => sum + Math.max(0, to - from), 0) : null

/** Whether somebody had shut off the water by hand then: a reward that the backend tells of gave none */
export const isDryAt = ({ dry }: Pick<SeenSession, 'dry'>, t: number): boolean => dry.some(({ from, to }) => t >= from && t < (to ?? Infinity))
/** Since when it was shut off at the end of a session; null if it was on then, whatever has become of it afterwards */
export function dryFrom({ dry, endedAt, heardAt }: Pick<SeenSession, 'dry' | 'endedAt' | 'heardAt'>): number | null {
  const last = dry.at(-1), end = endedAt ?? heardAt
  return last && (last.to ?? Infinity) > end ? last.from : null
}

/** What the operator did, one entry for each step, the oldest first; null if some may be missing */
export const handSteps = ({ handed, knowsAll }: Pick<SeenSession, 'handed' | 'knowsAll'>): readonly SessionEvent[] | null => knowsAll ? handed : null
/** When water was last given by hand; undefined if it never was */
export const byHandAt = ({ events }: { events: readonly SessionEvent[] }): number | undefined =>
  events.find(({ kind, manual }) => kind === 'reward' && manual)?.t
/** Steps that nobody has answered: whether they were done is not known. The store corrects them if an answer still comes */
export const openSteps = ({ steps }: { steps: readonly Step[] }, action?: string): Step[] =>
  steps.filter(one => one.outcome === 'unknown' && (!action || one.action === action))

/** The backend is closing the session: it runs, and no step can be done any more */
export const isEnding = ({ state, status }: Pick<SeenSession, 'state' | 'status'>): boolean => state === 'running' && !status.steps.length

/** A setting that holds now */
export const valueOf = ({ settings }: Pick<SessionStatus, 'settings'>, name: string): number | undefined =>
  settings.find(one => one.name === name)?.value

/**
 * Where the animal is, for people: how far ahead of the start, how far to the side, and where it looks. `start`: where
 * the trials begin. Every whole turn of the heading is the same direction
 */
export function placeInWords({ x, z, heading }: Pick<SessionStatus['position'], 'x' | 'z' | 'heading'>, start = { x: 0, z: 0 }) {
  const ahead = Math.round(start.z - z), side = Math.round(x - start.x)
  const degrees = heading * 180 / Math.PI, turn = Math.round(degrees - 360 * Math.round(degrees / 360))
  return {
    along: !ahead && !side ? 'at the start' : `${Math.abs(ahead)} cm ${ahead < 0 ? 'behind' : 'ahead of'} the start`,
    side: side ? `${Math.abs(side)} cm ${side < 0 ? 'left' : 'right'}` : '',
    looks: !turn ? 'looks straight ahead' : Math.abs(turn) === 180 ? 'looks straight back' : `looks ${Math.abs(turn)}\u00b0 ${turn > 0 ? 'left' : 'right'}`
  }
}

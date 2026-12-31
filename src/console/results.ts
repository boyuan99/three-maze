// A session that is over, on its way into the window of its results (src/control/results/): what the control window has seen of it
// (watch.ts) goes there as a text. What a seen session answers by functions stands in it as figures, and is asked in the same way there, so
// that the pages and the words take it as they take the first. Plain functions.
//
//   JSON.stringify(pack(session))      a thousand trials with their paths are some megabytes
//   unpack(JSON.parse(text))           a session as watch.ts gives it, without what it holds only while it runs (its `track`)
import type { IconName } from '../ui/icons.ts'
import type { SessionRecord } from './records.ts'
import type { SessionEvent } from './sessionLink.js'
import type { Fault, SeenSession } from './watch.ts'

/** What can change of a session while its results are shown: what somebody has said of it since, and whether the water is shut off by hand. `record`
 *  is null as long as there is none */
export interface Told { record: SessionRecord | null, waterShutAt: number | null }

type Values = ReturnType<SeenSession['settingsIn']>
export interface Packed extends Omit<SeenSession, 'markOf' | 'signsOf' | 'settingsIn' | 'alarms' | 'handed' | 'track'> {
  /** Most of them are among the events: then by their place there */
  handed: Array<number | SessionEvent>
  /** The number of a mark, by the place of its event */
  marks: Array<[at: number, mark: number]>
  /** By the number of a trial; and the settings from which trial on */
  signs: Array<[trial: number, signs: readonly IconName[]]>
  settings: Array<[from: number, values: Values]>
  /** What went wrong, as it stood at the end */
  faults: Fault[]
}

export function pack({ markOf, signsOf, settingsIn, alarms, handed, track: _, ...session }: SeenSession): Packed {
  const { events, trials, trial, endedAt, heardAt } = session, places = new Map(events.map((event, at) => [event, at]))
  const own = [...trials, ...trial ? [trial] : []].map(({ number }) => number), told = events.flatMap(event => event.action === 'set' ? [event.trial] : [])
  const settings: Packed['settings'] = []
  for (const from of [...new Set([...own, ...told])].sort((a, b) => a - b)) {
    const values = settingsIn(from)
    if (JSON.stringify(values) !== JSON.stringify(settings.at(-1)?.[1])) settings.push([from, values])
  }
  return {
    ...session, settings, faults: alarms(endedAt ?? heardAt),
    handed: handed.map(event => places.get(event) ?? event),
    marks: events.flatMap((event, at) => { const mark = markOf(event); return mark === null ? [] : [[at, mark] as [number, number]] }),
    signs: own.flatMap((number) => { const signs = signsOf(number); return signs.length ? [[number, signs] as [number, readonly IconName[]]] : [] })
  }
}

export function unpack({ handed, marks, signs, settings, faults, ...session }: Packed): SeenSession {
  const { events } = session, markOf = new Map(marks.map(([at, mark]) => [events[at], mark])), signsOf = new Map(signs)
  return {
    ...session, track: { position: null, speed: [], rewards: [] },
    handed: handed.map(one => typeof one === 'number' ? events[one]! : one),
    markOf: event => markOf.get(event) ?? null,
    signsOf: number => signsOf.get(number) ?? [],
    settingsIn: number => (settings.filter(([from]) => from <= number).at(-1) ?? settings[0])?.[1] ?? [],
    alarms: () => faults
  }
}

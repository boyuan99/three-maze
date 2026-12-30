// The summary of a session of which only the record is left: a session as src/console/watch.ts gives it, without paths,
// events and steps, so that the pages and the words of voice.ts take it as they take one that has just ended.
//
//   pastOf(record)   `record`: one of those that the main process keeps
//
// What a record does not have is not known, and stays null here. `isRecord` tells it from a session that this window has
// seen, and `mark` is what went wrong in it. If no window saw its end, `endedBy` is null. That the stimulus window has left
// a record says only since a later version: any other end that was seen counts as that of an operator.
import type { RecordOfV1 } from './records.ts'
import type { Mark, SeenSession, Status } from './watch.ts'

/** What is read of a record */
export interface PastRecord {
  sessionId: string
  experiment: string
  maze: string | null
  isRehearsal: boolean
  startedAt: number
  endedAt: number
  sawEnd: boolean
  endedBy?: 'operator' | 'window' | 'task' | 'program' | null
  trials: number | null
  rewards: number | null
  manualRewards: number | null
  waterMs: number | null
  falls: number | null
  distance: number | null
  settings: ReadonlyArray<{ name: string, label: string, unit: string, value: number }>
  port: string | null
  hadValve: boolean | null
  lateFrames: number | null
  dataFile: string | null
  dataBytes: number | null
  operatorFile: string | null
  mark: Mark | null
  animal?: string | null
  v1?: RecordOfV1
}

const statusOfV1 = ({ waterUl, refused, cut, unsure, lost, licks, simulated, endReason, outcomes, blocks }: RecordOfV1, { animal, trials }: PastRecord): Partial<Status> => ({
  isV1: true, ...(animal && { animal }), ...(waterUl !== null && { waterUl }), ...(refused && { waterRefused: refused }), ...(cut && { waterCut: cut }), ...(unsure && { waterUnsure: unsure }), ...(licks !== null && { licks: { count: licks, level: 0 } }),
  ...(simulated.length && { simulated }), ...(endReason && { endReason }), samples: { count: 0, perSecond: 0, ageMs: null, ...(lost !== null && { lost }) },
  offers: { worlds: [], hasTrials: trials !== null, outcomes, blocks, values: [], buttons: [] }
})

export function pastOf(record: PastRecord): SeenSession {
  const { sessionId, experiment, maze, isRehearsal, startedAt, endedAt, sawEnd, trials, rewards, waterMs, falls, distance, port, dataFile, dataBytes, operatorFile } = record
  const settings = record.settings.map(one => ({ ...one, min: -Infinity, max: Infinity }))
  return {
    state: 'ended', isRecord: true, mark: record.mark, heardAt: endedAt, endedAt, endedBy: sawEnd ? record.endedBy ?? 'operator' : null, askedAt: null, seenSince: endedAt, error: null,
    trial: null, trials: [], ...(record.v1 && { tally: record.v1.tally }), events: [], steps: [], whyNot: {}, track: { position: null, speed: [], rewards: [] },
    grewAt: null, lateAt: null, slow: null, distance, pauses: [], dry: [], handed: [], knowsAll: false,
    markOf: () => null, signsOf: () => [], settingsIn: () => settings, alarms: () => [],
    status: {
      state: 'ended', sessionId, experiment, maze, start: null, startedAt, endedAt, trials, rewards, manualRewards: record.manualRewards ?? 0, waterMs, ...(falls !== null && { falls }),
      samples: { count: 0, perSecond: 0, ageMs: null }, port, valve: { available: record.hadValve ?? false },
      ...(dataFile !== null && { dataFile }), ...(dataBytes !== null && { dataBytes }), ...(operatorFile !== null && { operatorFile }),
      window: { connected: false, ageMs: null, lateFrames: record.lateFrames ?? 0, warnings: [], picture: 'shown' }, position: { x: 0, z: 0, y: 0, heading: 0, speed: 0 },
      frozen: false, blank: false, steps: [], settings, actions: [], ...(isRehearsal && { rehearsal: true, driver: null }),
      ...(record.v1 && statusOfV1(record.v1, record))
    }
  }
}

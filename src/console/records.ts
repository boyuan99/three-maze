// What the control window keeps of a session or a rehearsal: one small record of each, which Electron's main process
// holds (electron/records.cjs). recordOf() makes it of the state of the session's store, readRecords() takes what was
// kept, whatever it is, and changedSince() compares a rehearsal with what would run now. What a person has said of a
// session since is kept apart from it, so that neither overwrites the other: readAdded() takes that, and withAdded()
// puts the two together for the pages. Plain functions without a framework.
import { shortTally } from './outcomes.ts'
import type { Tally } from './outcomes.ts'
import { isJump } from './plan.ts'
import type { PositionRow } from './plan.ts'
import type { SessionStatus } from './sessionLink.js'

export interface SessionRecord {
  sessionId: string
  /** The file in experiments/ */
  experiment: string
  /** The entry of the list that was started (entries.ts); '' if nobody knows, as when it was started without the list */
  entry: string
  /** Its maze, by the name that the list had for it; null if nobody knows, for it need not be the one that the
   *  experiment names */
  maze: string | null
  /** SHA-256 of the experiment's file and of the maze as they were at the start; null if nobody knows */
  experimentHash: string | null
  mazeHash: string | null
  isRehearsal: boolean
  /** Which animal it was, by its name: as somebody has corrected it, or else as it was said at the start; null if nobody has said it */
  animal: string | null
  /** Only where somebody has corrected it: what was said at the start, or null if that was nothing */
  animalAtStart?: string | null
  /** What somebody has written of it since, if anything; and whether it is put away from the list of the sessions */
  note?: string
  isArchived?: boolean
  /** ms since 1970, as endedAt */
  startedAt: number
  /** When it ended, or, if nobody knows that, when it was last heard of: all numbers are those of this moment. Never
   *  before startedAt, also if the clock was set back meanwhile */
  endedAt: number
  /** Whether its end is known: a window saw it, or the backend told it to one that was opened afterwards. false for one
   *  that was lost, or that went on when the window was closed and of which nothing was heard again */
  sawEnd: boolean
  /** What ended it: an operator, or its stimulus window, which has left, and in v1 its task or three-maze itself; null if
   *  the backend was shut down under it. Missing if nobody knows, as of one whose end was not seen, or of one that an older
   *  version has kept */
  endedBy?: EndedBy
  /** null, as the next four: the experiment does not count them */
  trials: number | null
  rewards: number | null
  /** Given by the operator, and not among the rewards */
  manualRewards: number | null
  waterMs: number | null
  falls: number | null
  /** The way of the animal, cm; null if this window does not know all of it, as one that was opened meanwhile */
  distance: number | null
  /** The settings that the experiment offers, with the values with which it ended: for rewardsOf() of plan.ts, too */
  settings: Array<{ name: string, label: string, unit: string, value: number }>
  /** The serial port of the ball; null in a rehearsal */
  port: string | null
  /** Whether a valve answered; null in a rehearsal, with one that is only simulated, and of an experiment that does not say whether there is one */
  hadValve: boolean | null
  /** Of the stimulus window: its last frames a second, and how many frames came late */
  fps: number | null
  lateFrames: number | null
  dataFile: string | null
  dataBytes: number | null
  /** The record of the operator's steps, if there were any */
  operatorFile: string | null
  /** What the backend said of a failure; '' if there was none */
  error: string
  /** What a page wants to say of it in the list of sessions, such as 'stimulus 6 % too slow' */
  mark: Mark | null
  /** What only a session of v1 has */
  v1?: RecordOfV1
}
/** What a person has said of a session since: '' or false, or nothing at all, where that is nothing */
export type Added = Partial<Record<'note' | 'animal', string>> & { isArchived?: boolean }
/** `why`: of a session of v1 the sentences that go with it, for its results */
export interface Mark { tone: 'warned' | 'bad', text: string, why?: string }
export interface RecordOfV1 {
  /** How much water it was, \u00b5l; null for a valve that nobody has calibrated */
  waterUl: number | null
  /** So many rewards of its task the rig has refused, so many pulses were cut short, and of so many nobody knows how much came */
  refused: number
  cut: number
  unsure: number
  /** So many samples never came from the ball, and so often the animal has licked; null if nobody can say */
  lost: number | null
  licks: number | null
  /** What of the rig was only simulated */
  simulated: string[]
  /** Why its task has come to its end, or three-maze has ended it, in words; '' if there is nothing to say */
  endReason: string
  /** How its trials have ended (outcomes.ts), and the outcomes and the blocks that its experiment has, in their order */
  tally: Tally[]
  outcomes: string[]
  blocks: Array<{ id: string, trials: number }>
}
export type EndedBy = 'operator' | 'window' | 'task' | 'program' | null

/** Where a session comes from: what was started, as it was then */
export type Origin = Pick<SessionRecord, 'entry' | 'maze' | 'experimentHash' | 'mazeHash'>

/** What recordOf() reads of the store of the session (src/stores/session.js) */
export interface SessionState {
  state: SessionStatus['state'] | 'none' | 'lost'
  status: SessionStatus | null
  heardAt: number
  trials: ReadonlyArray<{ path: readonly PositionRow[] }>
  /** Of v1; empty in v0.3 */
  tally: readonly Tally[]
  trial: { path: readonly PositionRow[] } | null
  /** Whether this window has known the session since before its first sample */
  sawStart: boolean
}

const MOST_WORDS = 300

/** The record of a session as it stands: at its end, or as good as it can be made before */
export function recordOf(
  session: SessionState & { status: SessionStatus }, origin: Origin, mark: Mark | null = null
): SessionRecord {
  const { state, status, heardAt } = session, isRehearsal = status.rehearsal === true
  return {
    sessionId: status.sessionId,
    experiment: status.experiment,
    ...origin,
    isRehearsal,
    animal: status.animal ?? null,
    startedAt: status.startedAt,
    endedAt: Math.max(status.startedAt, status.endedAt ?? heardAt),
    sawEnd: state === 'ended',
    ...(state === 'ended' && { endedBy: status.endedBy ?? null }),
    trials: status.trials,
    rewards: status.rewards,
    manualRewards: status.manualRewards,
    waterMs: status.waterMs,
    falls: status.falls ?? null,
    distance: distanceOf(session),
    settings: status.settings.map(({ name, label, unit, value }) => ({ name, label, unit, value })),
    port: isRehearsal ? null : status.port,
    hadValve: isRehearsal || status.simulated?.includes('reward') || !(status.valve.available || status.valve.reason) ? null : status.valve.available,
    fps: status.window.fps ?? null,
    lateFrames: status.window.lateFrames,
    dataFile: status.dataFile ?? null,
    dataBytes: status.dataBytes ?? null,
    operatorFile: status.operatorFile ?? null,
    error: (status.error ?? '').slice(0, MOST_WORDS),
    mark,
    ...(status.isV1 && { v1: ofV1(status, session.tally) })
  }
}
const ofV1 = ({ waterUl, waterRefused = 0, waterCut = 0, waterUnsure = 0, samples, licks, simulated = [], endReason = '', offers }: SessionStatus, tally: readonly Tally[]): RecordOfV1 => ({
  waterUl: waterUl ?? null, refused: waterRefused, cut: waterCut, unsure: waterUnsure, lost: samples.lost ?? null, licks: licks?.count ?? null, simulated: [...simulated], endReason: endReason.slice(0, MOST_WORDS),
  tally: shortTally(tally), outcomes: offers?.outcomes ?? [], blocks: offers?.blocks.map(({ id, trials }) => ({ id, trials })) ?? []
})

/** Along the paths that the store has kept, which cut corners by half a centimetre at most */
function distanceOf({ status, trials, trial, sawStart }: SessionState): number | null {
  if (status!.distance !== undefined) return Math.round(status!.distance) // the runtime of v1 has it
  // A window that is opened during a session knows no paths from before, and of a long session the first trials go
  const hasAll = (status!.trials ?? trials.length) === trials.length && trials.every(({ path }) => path.length)
  if (!sawStart || !hasAll) return null
  let sum = 0
  for (const { path } of trial ? [...trials, trial] : trials) {
    for (const [i, row] of path.entries()) {
      const last = path[i - 1]
      if (last && !isJump(last, row)) sum += Math.hypot(row[1] - last[1], row[2] - last[2])
    }
  }
  return Math.round(sum)
}

// ---- reading ----

const textOf = (value: unknown) => typeof value === 'string' ? value : null
const numberOf = (value: unknown) => Number.isFinite(value) ? value as number : null
const blockOf = (value: unknown) => (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
const listOf = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const ENDS: readonly unknown[] = ['operator', 'window', 'task', 'program', null] satisfies EndedBy[]

/** The records in what was kept, the newest first. A version may have kept less than this one does, and a file may
 *  have been damaged: what is not there is not known, and what is no record is left out */
export const readRecords = (kept: unknown): SessionRecord[] => (Array.isArray(kept) ? kept : [])
  .flatMap(one => readRecord(blockOf(one)) ?? []).sort((a, b) => b.startedAt - a.startedAt)

/** What a person has said of them, by their sessions */
export const readAdded = (kept: unknown): Map<string, Added> => new Map(listOf(kept).map(blockOf).flatMap(({ sessionId, added }): Array<[string, Added]> => {
  const { note, animal, isArchived } = blockOf(added), its: Added = { note: textOf(note) ?? '', animal: textOf(animal) ?? '', isArchived: isArchived === true }
  return textOf(sessionId) && Object.values(its).some(Boolean) ? [[textOf(sessionId)!, its]] : []
}))

/** A record as the pages have it. `added`: undefined if nobody has said anything */
export function withAdded(record: SessionRecord, added?: Added): SessionRecord {
  if (!added) return record
  const { note, animal, isArchived } = added
  return { ...record, ...animal && animal !== record.animal && { animal, animalAtStart: record.animal }, ...note && { note }, ...isArchived && { isArchived } }
}

function readRecord(one: Record<string, unknown>): SessionRecord | null {
  const sessionId = textOf(one.sessionId), experiment = textOf(one.experiment), startedAt = numberOf(one.startedAt)
  if (!sessionId || !experiment || startedAt === null) return null
  const mark = blockOf(one.mark), words = textOf(mark.text), why = textOf(mark.why)
  return {
    sessionId,
    experiment,
    entry: textOf(one.entry) ?? '',
    maze: textOf(one.maze),
    experimentHash: textOf(one.experimentHash),
    mazeHash: textOf(one.mazeHash),
    // Whoever takes a session for a rehearsal thinks that the animal had no water
    isRehearsal: one.isRehearsal === true,
    animal: textOf(one.animal),
    startedAt,
    endedAt: Math.max(startedAt, numberOf(one.endedAt) ?? startedAt),
    sawEnd: one.sawEnd === true,
    ...(ENDS.includes(one.endedBy) && { endedBy: one.endedBy as EndedBy }),
    trials: numberOf(one.trials),
    rewards: numberOf(one.rewards),
    manualRewards: numberOf(one.manualRewards),
    waterMs: numberOf(one.waterMs),
    falls: numberOf(one.falls),
    distance: numberOf(one.distance),
    settings: listOf(one.settings).map(blockOf).flatMap((setting) => {
      const name = textOf(setting.name), value = numberOf(setting.value)
      if (!name || value === null) return []
      return { name, label: textOf(setting.label) ?? name, unit: textOf(setting.unit) ?? '', value }
    }),
    port: textOf(one.port),
    hadValve: typeof one.hadValve === 'boolean' ? one.hadValve : null,
    fps: numberOf(one.fps),
    lateFrames: numberOf(one.lateFrames),
    dataFile: textOf(one.dataFile),
    dataBytes: numberOf(one.dataBytes),
    operatorFile: textOf(one.operatorFile),
    error: textOf(one.error) ?? '',
    mark: words ? { tone: mark.tone === 'bad' ? 'bad' : 'warned', text: words, ...(why && { why }) } : null,
    ...(one.v1 !== undefined && { v1: readV1(blockOf(one.v1)) })
  }
}

function readV1(one: Record<string, unknown>): RecordOfV1 {
  const tally = listOf(one.tally).map(blockOf).map(({ block, world, outcome, trials, rewarded, void: count }) =>
    ({ block: textOf(block), world: textOf(world), outcome: textOf(outcome), trials: numberOf(trials) ?? 0, rewarded: numberOf(rewarded) ?? 0, ...(numberOf(count) && { void: numberOf(count)! }) }))
  const texts = (value: unknown) => listOf(value).flatMap(text => textOf(text) ?? [])
  return {
    waterUl: numberOf(one.waterUl), refused: numberOf(one.refused) ?? 0, cut: numberOf(one.cut) ?? 0, unsure: numberOf(one.unsure) ?? 0, lost: numberOf(one.lost), licks: numberOf(one.licks), simulated: texts(one.simulated), endReason: textOf(one.endReason) ?? '',
    tally, outcomes: texts(one.outcomes), blocks: listOf(one.blocks).map(blockOf).flatMap(({ id, trials }) => textOf(id) ? [{ id: textOf(id)!, trials: numberOf(trials) ?? 0 }] : [])
  }
}

// ---- what has changed ----

/**
 * What is different now from what ran then, for a sentence that goes on with 'since the rehearsal of 23 Dec': 'The
 * maze has changed'. '' if nothing is. The hashes are those of now, '' for what cannot be read
 */
export function changedSince({ experimentHash, mazeHash }: SessionRecord, experiment: string, maze: string): string {
  if (!experimentHash || !mazeHash || !experiment || !maze) {
    return 'Nobody knows whether the experiment or the maze has changed'
  }
  const changed = [experimentHash !== experiment && 'experiment', mazeHash !== maze && 'maze'].filter(Boolean)
  if (!changed.length) return ''
  return changed.length === 2 ? 'The experiment and the maze have changed' : `The ${changed[0]} has changed`
}

/** The same for an experiment of v1, whose worlds are in its file */
export const changedDesign = ({ experimentHash }: SessionRecord, experiment: string): string =>
  !experimentHash || !experiment ? 'Nobody knows whether the experiment has changed' : experimentHash === experiment ? '' : 'The experiment has changed'

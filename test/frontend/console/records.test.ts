// The records of past sessions (src/console/records.ts): made of the state of a session's store, read back from
// whatever was kept, and compared with what would run now.
import { describe, expect, it } from 'vitest'
import type { PositionRow } from '../../../src/console/plan.ts'
import { changedSince, readAdded, readRecords, recordOf, withAdded } from '../../../src/console/records.ts'
import type { SessionRecord } from '../../../src/console/records.ts'
import type { SessionStatus } from '../../../src/console/sessionLink.js'

const START = 1766650000000
const ORIGIN = { entry: 'serial_custom_1', maze: 'T', experimentHash: 'e1', mazeHash: 'm1' }

const status = (more: Partial<SessionStatus> = {}): SessionStatus => ({
  state: 'ended', sessionId: 's1', experiment: 'hallway04_experiment.py', maze: 'Hallway04', start: { x: 0, z: 0, heading: 0 }, startedAt: START, endedAt: START + 60_000,
  summary: { numTrials: 2 }, trials: 2, rewards: 2, manualRewards: 1, waterMs: 210, lastTrialAt: START + 50_000, lastRewardAt: START + 50_000,
  samples: { count: 1200, perSecond: 20, ageMs: 40 }, port: 'COM3', valve: { available: true },
  dataFile: 'D:\\three-maze-data\\hallway04_experiment-20261225-090000.txt', dataBytes: 58_000,
  window: { connected: true, ageMs: 30, fps: 60, lateFrames: 3, warnings: ['a warning'], picture: 'shown' },
  position: { x: 0, z: 0, y: 2, heading: 0, speed: 0 }, frozen: false, blank: false, steps: [],
  settings: [
    { name: 'WATER_DURATION_MS', label: 'Reward', unit: 'ms', min: 40, max: 300, value: 70, waiting: 90 },
    { name: 'TRIAL_END_Y', label: 'Trial ends at', unit: 'cm', min: 20, max: 90, value: 60 }
  ],
  actions: [{ name: 'start_probes', label: 'Five trials' }], ...more
})
const row = (s: number, z: number, trial = 1, x = 0): PositionRow => [START + 1000 * s, x, z, 2, 0, trial]
const trial = (...path: PositionRow[]) => ({ path })
const session = (more: Partial<SessionStatus> = {}, rest: object = {}) => ({
  state: 'ended' as const, status: status(more), heardAt: START + 61_000,
  trials: [trial(row(0, 0), row(5, -60)), trial(row(6, 0, 2), row(9, -30, 2, 40))], trial: trial(row(10, 0, 3), row(11, -10, 3)), tally: [], sawStart: true, ...rest
})
const kept = (record: unknown) => JSON.parse(JSON.stringify([record]))

describe('the record of a session', () => {
  const record = recordOf(session(), ORIGIN)

  it('has what the pages ask of it later, and is small', () => {
    expect(record).toEqual({
      sessionId: 's1', experiment: 'hallway04_experiment.py', ...ORIGIN, isRehearsal: false, animal: null,
      startedAt: START, endedAt: START + 60_000, sawEnd: true, endedBy: null, trials: 2, rewards: 2, manualRewards: 1, waterMs: 210, falls: null, distance: 120,
      settings: [{ name: 'WATER_DURATION_MS', label: 'Reward', unit: 'ms', value: 70 }, { name: 'TRIAL_END_Y', label: 'Trial ends at', unit: 'cm', value: 60 }],
      port: 'COM3', hadValve: true, fps: 60, lateFrames: 3, dataFile: 'D:\\three-maze-data\\hallway04_experiment-20261225-090000.txt',
      dataBytes: 58_000, operatorFile: null, error: '', mark: null
    })
    const long = session({}, { trials: Array(2).fill(trial(...Array.from({ length: 100 }, (_, i) => row(i, -i)))) })
    expect(JSON.stringify(recordOf(long, ORIGIN)).length).toBeLessThan(1000)
    expect(recordOf(session({ error: 'x'.repeat(5000), falls: 4, operatorFile: 'x.jsonl' }), ORIGIN, { tone: 'bad', text: 'ended by itself' }))
      .toMatchObject({ error: 'x'.repeat(300), falls: 4, operatorFile: 'x.jsonl', mark: { tone: 'bad', text: 'ended by itself' } })
    expect(recordOf(session({ dataFile: undefined, dataBytes: undefined, window: { connected: false, ageMs: null, lateFrames: 0, warnings: [], picture: 'shown' } }), ORIGIN)).toMatchObject({ dataFile: null, dataBytes: null, fps: null })
  })

  it('says whether its end was seen, and else until when anything was heard of it', () => {
    for (const state of ['running', 'lost', 'failed'] as const) {
      expect(recordOf(session({ endedAt: undefined }, { state }), ORIGIN), state).toMatchObject({ sawEnd: false, endedAt: START + 61_000 })
    }
    // As the link says of a backend that was started again
    expect(recordOf(session({ endedAt: START + 40_000 }, { state: 'failed', heardAt: START + 40_000 }), ORIGIN)).toMatchObject({ sawEnd: false, endedAt: START + 40_000 })
  })

  it('says what ended it, so that one that nobody has ended does not look like the others', () => {
    for (const endedBy of ['operator', 'window'] as const) expect(recordOf(session({ endedBy }), ORIGIN)).toMatchObject({ sawEnd: true, endedBy })
    expect(recordOf(session({}, { state: 'lost' }), ORIGIN)).not.toHaveProperty('endedBy')
  })

  it('never ends before it began, also if the clock was set back meanwhile', () => {
    expect(recordOf(session({ endedAt: START - 3_540_000 }), ORIGIN)).toMatchObject({ startedAt: START, endedAt: START })
    expect(recordOf(session({ endedAt: undefined }, { state: 'lost', heardAt: START - 5 }), ORIGIN).endedAt).toBe(START)
    expect(readRecords(kept({ ...record, endedAt: START - 5 }))[0]!.endedAt).toBe(START)
  })

  it('of a rehearsal names no port and no valve, which it has not touched', () => {
    expect(recordOf(session({ rehearsal: true }), ORIGIN)).toMatchObject({ isRehearsal: true, port: null, hadValve: null })
    expect(recordOf(session({ valve: { available: false, reason: 'no card' } }), ORIGIN)).toMatchObject({ isRehearsal: false, hadValve: false })
    // Without a reason the experiment does not say whether there is one: that none has answered would be made up
    expect(recordOf(session({ valve: { available: false } }), ORIGIN).hadValve).toBeNull()
    // Nor does a simulated one say that the card answers
    expect([['motion', 'reward'], ['motion']].map(simulated => recordOf(session({ simulated }), ORIGIN).hadValve)).toEqual([null, true])
  })

  it('has the way of the animal only if all of it was seen, and never the way back to the start', () => {
    const distance = (...given: Parameters<typeof session>) => recordOf(session(...given), ORIGIN).distance
    expect(distance()).toBe(60 + 50 + 10)
    expect(distance({}, { trial: null })).toBe(110)
    expect(distance({}, { trial: trial(row(10, 0, 3, 3), row(11, 4, 3, 6)) })).toBe(110 + 5)
    expect(distance({}, { trial: trial(row(10, 0, 3), row(12, -30, 3), row(12.05, 0, 3), row(13, -5, 3)) })).toBe(110 + 35) // put back by hand
    expect(distance({}, { trials: [trial(), trial(row(6, 0, 2))] })).toBeNull() // of the first the window knows the time only
    expect(distance({ trials: 5000 })).toBeNull() // of a long session the store drops the first trials
    expect(distance({ trials: 0 }, { trials: [], sawStart: false })).toBeNull() // a window that was opened during the first trial
    expect(distance({ trials: null }, { trials: [] })).toBe(10) // an experiment that does not count them
  })
})

describe('records that were kept', () => {
  it('come back as they were, the newest first', () => {
    const one = recordOf(session({ animal: 'M\u5c0f/0417', error: 'No COM3' }), ORIGIN, { tone: 'warned', text: 'samples missing' }), later = { ...one, sessionId: 's2', startedAt: START + 5 }
    expect(readRecords(JSON.parse(JSON.stringify([one, later])))).toEqual([later, one])
    expect(one.animal).toBe('M\u5c0f/0417')
    expect(readRecords(kept({ ...recordOf(session({ rehearsal: true }), ORIGIN), animal: 7 }))[0]).toMatchObject({ isRehearsal: true, animal: null })
  })

  it('of a session of v1 have besides how its trials ended, its water in microlitres and what its rig refused, and those of v0.3 nothing of it', () => {
    const offers = { worlds: ['maze'], hasTrials: true, outcomes: ['correct', 'error'], blocks: [{ id: 'delay2', trials: 40 }], values: [], buttons: [] }
    const tally = [{ block: 'delay2', world: 'maze', outcome: 'correct', trials: 30, rewarded: 29, void: 2 }, { block: 'delay2', world: 'maze', outcome: 'error', trials: 0, rewarded: 0 }]
    const known = { isV1: true as const, offers, waterUl: 428.2, waterRefused: 1, waterCut: 2, waterUnsure: 3, licks: { count: 663, level: 0 as const }, simulated: ['motion'], endReason: 'all its trials are done', samples: { count: 9, perSecond: 250, ageMs: 4, lost: 3 } }
    const one = recordOf({ ...session(known), tally }, ORIGIN, { tone: 'warned', text: '1 reward refused', why: 'The valve was still open.' })
    expect(one.v1).toEqual({ waterUl: 428.2, refused: 1, cut: 2, unsure: 3, lost: 3, licks: 663, simulated: ['motion'], endReason: 'all its trials are done', tally: [tally[0]], outcomes: offers.outcomes, blocks: offers.blocks })
    expect(readRecords(JSON.parse(JSON.stringify([one])))).toEqual([one])
    expect(recordOf(session({ isV1: true }), ORIGIN).v1).toEqual({ waterUl: null, refused: 0, cut: 0, unsure: 0, lost: null, licks: null, simulated: [], endReason: '', tally: [], outcomes: [], blocks: [] })
    expect(recordOf(session(), ORIGIN)).not.toHaveProperty('v1')
    // What somebody has damaged is not known, and never a figure
    expect(readRecords(kept({ ...one, v1: { tally: [{ outcome: 7, trials: 'x' }, null], blocks: [{}, 'a'], outcomes: [1, 'a'], waterUl: '5' } }))[0]!.v1).toEqual({
      waterUl: null, refused: 0, cut: 0, unsure: 0, lost: null, licks: null, simulated: [], endReason: '', outcomes: ['a'], blocks: [],
      tally: Array(2).fill({ block: null, world: null, outcome: null, trials: 0, rewarded: 0 })
    })
  })

  it('of a version that knew less are read, and what they lack is not known', () => {
    expect(readRecords(kept({ sessionId: 's1', startedAt: START, experiment: 'a.py' }))).toEqual([{
      sessionId: 's1', experiment: 'a.py', entry: '', maze: null, experimentHash: null, mazeHash: null, isRehearsal: false, animal: null,
      startedAt: START, endedAt: START, sawEnd: false, trials: null, rewards: null, manualRewards: null, waterMs: null, falls: null, distance: null,
      settings: [], port: null, hadValve: null, fps: null, lateFrames: null, dataFile: null, dataBytes: null, operatorFile: null, error: '', mark: null
    }])
  })

  it('of a version that did not know what ended a session do not say that nobody has', () => {
    for (const endedBy of ['operator', 'window', null] as const) expect(readRecords(kept({ ...recordOf(session(), ORIGIN), endedBy }))[0]).toMatchObject({ endedBy })
    for (const endedBy of [undefined, 'next', 7, {}]) expect(readRecords(kept({ ...recordOf(session(), ORIGIN), endedBy }))[0]).not.toHaveProperty('endedBy')
  })

  it('of a file that was damaged harm nothing', () => {
    for (const nothing of [null, undefined, {}, 'x', 7]) expect(readRecords(nothing)).toEqual([])
    const good = recordOf(session(), ORIGIN), { sessionId: _, ...nameless } = good
    const damaged = [null, 7, 'x', [], {}, nameless, { ...good, sessionId: 7 }, { ...good, experiment: null }, { ...good, startedAt: '9 o\'clock' }]
    expect(readRecords([...damaged, good])).toEqual([good])
    const odd = Object.fromEntries(Object.keys(good).map(key => [key, { x: 1 }]))
    const [read] = readRecords([{ ...odd, sessionId: 's1', experiment: 'a.py', startedAt: START, settings: [null, { name: 'A' }, { value: 3 }, { name: 'B', value: 5 }] }])
    expect(read).toMatchObject({ trials: null, dataFile: null, isRehearsal: false, mark: null, error: '', endedAt: START, settings: [{ name: 'B', label: 'B', unit: '', value: 5 }] })
  })
})

it('what a person has said of a session stands with it: another name of its animal beside the first one, a note, and that it is put away', () => {
  const record = recordOf(session({ animal: 'M0471' }), ORIGIN), nameless = recordOf(session(), ORIGIN)
  const added = { note: 'Spout moved', animal: 'M0417', isArchived: true }
  expect(withAdded(record, added)).toEqual({ ...record, animal: 'M0417', animalAtStart: 'M0471', note: 'Spout moved', isArchived: true })
  expect(withAdded(nameless, { animal: 'M0417' })).toEqual({ ...nameless, animal: 'M0417', animalAtStart: null })
  // Nothing, or the name that it had
  for (const nothing of [undefined, {}, { note: '', animal: '', isArchived: false }, { animal: 'M0471' }]) expect(withAdded(record, nothing)).toEqual(record)
  expect([...readAdded([{ ...record, added }, { ...nameless, sessionId: 's2' }, { sessionId: 's3', added: { note: 'x' } }])]).toEqual([['s1', added], ['s3', { note: 'x', animal: '', isArchived: false }]])
  // Whatever stands there
  for (const odd of [null, 7, {}, [null, 7, { added }, { sessionId: 's1' }, { sessionId: 's1', added: 'x' }, { sessionId: 's1', added: { note: 7, animal: {}, isArchived: 'yes' } }]]) expect(readAdded(odd).size).toBe(0)
  expect(readRecords([{ ...record, added }])).toEqual([record])
})

it('what has changed since a rehearsal is said in words, also that nobody knows', () => {
  const record = { experimentHash: 'e1', mazeHash: 'm1' } as SessionRecord
  expect([changedSince(record, 'e1', 'm1'), changedSince(record, 'e2', 'm1'), changedSince(record, 'e1', 'm2'), changedSince(record, 'e2', 'm2')])
    .toEqual(['', 'The experiment has changed', 'The maze has changed', 'The experiment and the maze have changed'])
  const unknown = 'Nobody knows whether the experiment or the maze has changed'
  expect(changedSince({ ...record, mazeHash: null }, 'e1', 'm1')).toBe(unknown)
  expect(changedSince({ ...record, experimentHash: null }, 'e1', 'm1')).toBe(unknown)
  expect([changedSince(record, '', 'm1'), changedSince(record, 'e1', '')]).toEqual([unknown, unknown])
})

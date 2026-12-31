// A session of which only the record is left (src/console/past.ts), as the pages and the words take it.
import { expect, it } from 'vitest'
import { pastOf } from '../../../src/console/past.ts'
import type { PastRecord } from '../../../src/console/past.ts'
import { handSteps, pausedFor } from '../../../src/console/sums.ts'
import { verdictOf } from '../../../src/console/voice.ts'
import { START } from './windowRig.ts'

const RECORD: PastRecord = {
  sessionId: 'one', experiment: 'hallway04_experiment.py', maze: 'Hallway04', isRehearsal: false, startedAt: START, endedAt: START + 2_400_000, sawEnd: true,
  trials: 128, rewards: 127, manualRewards: 3, waterMs: 9100, falls: 2, distance: 12_100, settings: [{ name: 'TRIAL_END_Y', label: 'Trial ends at', unit: 'cm', value: 70 }],
  port: 'COM3', hadValve: true, lateFrames: 4, dataFile: 'D:\\three-maze-data\\a.txt', dataBytes: 2_350_000, operatorFile: 'D:\\three-maze-data\\a.operator.jsonl', mark: null
}

it('is one that has ended, with all that its record says', () => {
  const session = pastOf(RECORD), { status } = session
  expect(session).toMatchObject({
    state: 'ended', isRecord: true, mark: null, endedAt: RECORD.endedAt, heardAt: RECORD.endedAt, endedBy: 'operator', error: null, distance: 12_100, trial: null, trials: [], events: []
  })
  expect(status).toEqual({
    state: 'ended', sessionId: 'one', experiment: 'hallway04_experiment.py', maze: 'Hallway04', start: null, startedAt: START, endedAt: START + 2_400_000,
    trials: 128, rewards: 127, manualRewards: 3, waterMs: 9100, falls: 2, port: 'COM3', valve: { available: true }, dataFile: RECORD.dataFile, dataBytes: 2_350_000, operatorFile: RECORD.operatorFile,
    settings: [{ ...RECORD.settings[0], min: -Infinity, max: Infinity }], actions: [], steps: [], frozen: false, blank: false,
    samples: { count: 0, perSecond: 0, ageMs: null }, window: { connected: false, ageMs: null, lateFrames: 4, warnings: [], picture: 'shown' }, position: { x: 0, z: 0, y: 0, heading: 0, speed: 0 }
  })
  expect(session.settingsIn(5)).toMatchObject([{ name: 'TRIAL_END_Y', value: 70 }])
  // Nobody has named one before some version, and nobody has to
  expect([pastOf({ ...RECORD, animal: 'm12' }).status.animal, pastOf({ ...RECORD, animal: null }).status]).toEqual(['m12', status])
})

it('of v1 has the animal, how its trials ended and its water, and says why it has ended', () => {
  const tally = [{ block: 'delay2', world: null, outcome: 'correct', trials: 30, rewarded: 29 }], v1 = { waterUl: 428.2, refused: 2, cut: 1, unsure: 4, lost: 3, licks: 663, simulated: [], endReason: 'all its trials are done', tally, outcomes: ['correct', 'error'], blocks: [{ id: 'delay2', trials: 40 }] }
  const its: PastRecord = { ...RECORD, experiment: 't-maze-alternation.experiment.json', maze: null, animal: 'M0417', endedBy: 'task', settings: [], operatorFile: null, v1 }, session = pastOf(its)
  expect([session.tally, session.endedBy]).toEqual([tally, 'task'])
  expect(session.status).toMatchObject({
    isV1: true, animal: 'M0417', waterUl: 428.2, waterRefused: 2, waterCut: 1, waterUnsure: 4, licks: { count: 663 }, samples: { lost: 3 }, endReason: 'all its trials are done', offers: { hasTrials: true, outcomes: ['correct', 'error'], blocks: [{ id: 'delay2', trials: 40 }] },
  })
  // What nobody has counted is not 0
  const bare = pastOf({ ...its, animal: null, v1: { ...v1, waterUl: null, refused: 0, cut: 0, unsure: 0, lost: null, licks: null, endReason: '' } }).status
  for (const name of ['animal', 'waterUl', 'waterRefused', 'waterCut', 'waterUnsure', 'licks', 'endReason', 'simulated']) expect(bare).not.toHaveProperty(name)
  expect(bare.samples).not.toHaveProperty('lost')
  expect(pastOf(RECORD).status).not.toHaveProperty('isV1')

  const said = (mark: PastRecord['mark']) => verdictOf(pastOf({ ...its, mark }))
  expect(said({ tone: 'bad', text: 'ended by itself', why: 'The ball can no longer be read. Put its cable in again.' })).toMatchObject({ tone: 'bad', text: 'Ended by itself', why: 'The ball can no longer be read. Put its cable in again.' })
  expect(said({ tone: 'warned', text: 'samples missing' })!.why).toBe('So it stands in the record of this session.')
})

it('has nothing for what its record does not know, and no sum of steps and pauses, of which it has none', () => {
  const session = pastOf({
    ...RECORD, isRehearsal: true, sawEnd: false, trials: null, rewards: null, manualRewards: null, waterMs: null, falls: null, distance: null, port: null, hadValve: null, lateFrames: null,
    dataFile: null, dataBytes: null, operatorFile: null
  })
  expect(session).toMatchObject({
    endedBy: null, distance: null, status: { trials: null, rewards: null, waterMs: null, manualRewards: 0, port: null, valve: { available: false }, window: { lateFrames: 0 }, rehearsal: true }
  })
  for (const name of ['falls', 'dataFile', 'dataBytes', 'operatorFile']) expect(session.status).not.toHaveProperty(name)
  expect([pausedFor(session, START), handSteps(session), session.markOf({ t: 0, kind: 'mark', trial: 1 }), session.signsOf(1), session.alarms(START)]).toEqual([null, null, null, [], []])
})

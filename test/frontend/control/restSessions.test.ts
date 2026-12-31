// What a person does with the records of past sessions (src/control/rest/sessions.ts), with the real stores: what the list has and how many, in which words
// it is said what was done, and what is let go of when somebody goes elsewhere. With real keys and presses test/control/hands/records.mjs does the same.
import { afterEach, expect, it } from 'vitest'
import { OWN, restRig } from './restRig.ts'
import type { RestRig } from './restRig.ts'

let rig: RestRig
const DAY = 86_400_000, A = `${OWN}a_experiment.py`
const record = (sessionId: string, daysAgo: number, more: object = {}) => ({
  sessionId, experiment: 'a_experiment.py', entry: A, maze: 'S', startedAt: Date.now() - daysAgo * DAY, endedAt: Date.now() - daysAgo * DAY + 1000, sawEnd: true, endedBy: 'operator', trials: 10, settings: [], isRehearsal: sessionId.startsWith('r'), dataFile: `D:\\x\\${sessionId}.txt`, ...more
})
async function open(...records: object[]): Promise<RestRig['rest']['sessions']> {
  rig = restRig((pc) => {
    pc.experiments = { 'a_experiment.py': { maze: 'S', about: 'A hallway' } }
    pc.ship('S')
    pc.sessions = records
  })
  await rig.open()
  rig.view.lower = 'sessions'
  return rig.rest.sessions
}
afterEach(() => rig.end())
const ids = (sessions: RestRig['rest']['sessions']) => sessions.shown.value.map(({ sessionId }) => sessionId)

it('what is put away is not counted and not shown, but by itself, and is still what ran last', async () => {
  const sessions = await open(record('s1', 1), record('r1', 2), record('s2', 3))
  await sessions.archive(['s1', 'r1'], true)
  expect([ids(sessions), sessions.archived.value, rig.rest.counts.value.sessions, sessions.state.news!.words]).toEqual([['s2'], 2, 1, '1 session and 1 rehearsal are archived.'])
  expect(rig.store.entries[0]).toMatchObject({ lastRun: { sessionId: 's1' }, lastRehearsal: { sessionId: 'r1' } })
  sessions.state.wantsArchive = true
  expect(ids(sessions)).toEqual(['s1', 'r1'])
  await sessions.undo()
  // The list of those that are put away is empty then, and the other one is back
  expect([ids(sessions), sessions.isArchive.value, sessions.state.news!.words]).toEqual([['s1', 'r1', 's2'], false, '1 session and 1 rehearsal are back in the list.'])
  // And it stays there when one is put away again: else that would seem not to go, and all others to have gone
  await sessions.undo()
  expect([sessions.archived.value, ids(sessions)]).toEqual([2, ['s2']])
})

it('names what was done, with the day and the maze of a pair', async () => {
  const at = new Date(2026, 11, 3, 9, 5).getTime(), sessions = await open(record('s1', 0, { startedAt: at }), record('r1', 0, { startedAt: at, entry: 'serial_custom_1', maze: 'T' }), record('r2', 9, { dataFile: null }))
  const [s1, r1, r2] = ['s1', 'r1', 'r2'].map(id => sessions.recordOf(id)!), day = sessions.titleOf(s1!).slice('a, '.length)
  expect(day).toMatch(/^3 Dec( 2026)? 09:05$/)
  expect([[s1], [r1], [r1, r2], [s1, r1, r2], [s1, s1]].map(all => sessions.those(all as [])) ).toEqual([
    `the session of a, ${day}`, `the rehearsal of a in T, ${day}`, '2 rehearsals', '1 session and 2 rehearsals', '2 sessions'
  ])
  await sessions.archive(['s1'], true)
  expect(sessions.state.news!.words).toBe(`The session of a, ${day}, is archived.`)
  // Without a file nothing is in the recycle bin
  sessions.state.asked = ['r2']
  await sessions.discard()
  expect([sessions.state.news!.words, sessions.recordOf('r2')]).toEqual([expect.stringMatching(/^The rehearsal of a, .*, is deleted\.$/), null])
  sessions.state.asked = ['r1']
  await sessions.discard()
  expect(sessions.state.news!.words).toBe(`The rehearsal of a in T, ${day}, is deleted. Its files are in the recycle bin.`)
})

it('says of files that somebody has deleted before that they were not there, and not that they are in the recycle bin', async () => {
  const sessions = await open(record('r1', 1))
  rig.library.filesOfEach = 0
  sessions.state.asked = ['r1']
  await sessions.discard()
  expect(sessions.state.news!.words).toMatch(/ is deleted\. Its files were not there any more\.$/)
})

it('a note is kept whatever it says, and the name that was said at the start corrects nothing', async () => {
  const sessions = await open(record('s1', 1, { animal: 'M0471' })), added = () => (rig.library.sessions[0] as { added?: object }).added
  await sessions.say('s1', 'note', ' M0471 ')
  expect(added()).toEqual({ note: 'M0471' })
  await sessions.say('s1', 'animal', 'M0417')
  expect(sessions.recordOf('s1')).toMatchObject({ animal: 'M0417', animalAtStart: 'M0471' })
  await sessions.say('s1', 'animal', ' M0471')
  expect([added(), sessions.recordOf('s1')!.animalAtStart]).toEqual([{ note: 'M0471', animal: '' }, undefined])
})

it('what is not done is said, and changes nothing', async () => {
  const sessions = await open(record('s1', 1), record('r1', 2))
  rig.library.refuses.add('addToSessionRecords')
  await sessions.archive(['s1'], true)
  expect([ids(sessions), sessions.state.news]).toEqual([['s1', 'r1'], { words: 'It could not be done: the disk did not take it.', isWarned: true }])
  expect([await sessions.say('s1', 'note', 'Spout moved'), sessions.recordOf('s1')!.note]).toEqual(['\u201cSpout moved\u201d is not kept: the disk did not take it.', undefined])
  rig.library.fails.add('discardRehearsals')
  sessions.state.asked = ['r1']
  await sessions.discard()
  expect([ids(sessions), sessions.state.news!.isWarned, sessions.state.news!.words]).toEqual([['s1', 'r1'], true, expect.stringMatching(/^The rehearsal of a, .*, is still there\. EBUSY: resource busy or locked\.$/)])
})

it('what is chosen and asked is let go of when somebody goes to the experiments, or a session begins, and not when something else is shown for a while', async () => {
  const sessions = await open(record('s1', 1), record('r1', 2), record('s2', 3))
  await sessions.archive(['s2'], true)
  const prepare = () => Object.assign(sessions.state, { chosen: new Set(['s1', 'r1']), asked: ['r1'], wantsArchive: true })
  const left = async () => { await rig.settle(); return [sessions.state.chosen.size, sessions.state.asked.length, sessions.isArchive.value] }
  prepare()
  rig.view.page = 'serial'
  expect(await left()).toEqual([2, 1, true])
  rig.view.lower = 'experiments'
  expect(await left()).toEqual([0, 0, false])
  rig.view.lower = 'sessions'
  prepare()
  await rig.runs(A)
  expect([await left(), sessions.state.news]).toEqual([[0, 0, false], null])
  // One that goes on is on no list
  expect(sessions.recordOf(rig.backend.status!.sessionId)).toBeNull()
})

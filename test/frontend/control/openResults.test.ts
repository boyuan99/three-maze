// The results of a session on their way into their window (src/control/results/openResults.ts), with the real stores: what that window is given, what it is
// told while it is open, and what becomes of a note that somebody writes there.
import { afterEach, expect, it } from 'vitest'
import type { Told } from '../../../src/console/results.ts'
import type { Results } from '../../../src/control/results/given.ts'
import { OWN, restRig } from './restRig.ts'
import type { RestRig } from './restRig.ts'

let rig: RestRig
afterEach(() => rig.end())
const DAY = 86_400_000, A = `${OWN}a_experiment.py`
const record = (sessionId: string, daysAgo: number, more: object = {}) => ({
  sessionId, experiment: 'a_experiment.py', entry: A, maze: 'S', startedAt: Date.now() - daysAgo * DAY, endedAt: Date.now() - daysAgo * DAY + 1000, sawEnd: true, endedBy: 'operator', trials: 10, settings: [], isRehearsal: sessionId.startsWith('r'), dataFile: `D:\\x\\${sessionId}.txt`, ...more
})
const PICTURE = `data:image/png;base64,${'x'.repeat(5000)}`

async function open(...records: object[]): Promise<void> {
  rig = restRig((pc) => {
    pc.experiments = { 'a_experiment.py': { maze: 'S' } }
    pc.ship('S')
    pc.sessions = records
  })
  await rig.open()
}
const bridge = (): Partial<ElectronBridge> => window.electron!

it('has of a session of this window its trials, and of one before it what its record has', async () => {
  await open(record('s1', 1, { animal: 'M0471' }))
  const given: Array<{ results: Results, told: Told, isAsked: boolean }> = []
  bridge().openResults = async (text, told, isAsked) => { given.push(structuredClone({ results: JSON.parse(text), told, isAsked })); return true }
  await rig.control.results.open('s1')
  expect(given[0]).toMatchObject({ isAsked: true, told: { record: { sessionId: 's1', animal: 'M0471' }, waterShutAt: null }, results: { name: 'a', maze: 'S', seen: null, scene: null, still: { maze: { name: 'S' }, design: null } } })

  await rig.runs(A, { maze: 'S' })
  const { sessionId } = rig.backend.status!
  rig.backend.happens('trial_end', 1, { durationS: 4, rewarded: true })
  expect(rig.control.results.shownId.value).toBe('') // which goes when one begins
  await rig.ends()
  expect(given).toHaveLength(2)
  expect(given[1]).toMatchObject({ isAsked: false, told: { record: { sessionId } }, results: { name: 'a', maze: 'S', seen: { state: 'ended', status: { sessionId } } } })
  expect(given[1]!.results.seen!.trials).toHaveLength(1)
  await rig.control.results.open('nobody has kept it')
  expect(given).toHaveLength(2)
})

it('does without the images that lie in the maze: only its plan is drawn', async () => {
  await open()
  let text = ''
  bridge().openResults = async (given) => { text = given; return true }
  const scene = { id: A, experimentFile: 'a_experiment.py', rehearsal: false, config: { name: 'S', objects: [{ name: 'wall', material: { map: PICTURE } }] }, basePath: null, size: { width: 16, height: 9 } }
  bridge().shownScene = async () => structuredClone(scene) as never
  await rig.runs(A)
  await rig.ends()
  const { scene: its } = JSON.parse(text) as Results
  expect(JSON.parse(its!)).toMatchObject({ config: { name: 'S', objects: [{ name: 'wall', material: { map: '' } }] } })
  expect(text).not.toContain(PICTURE)
})

it('tells the window what is said of the session in the list, that the water was shut off, and closes it when its rehearsal is deleted', async () => {
  await open(record('r1', 1), record('s1', 2))
  const told: Told[] = [], closed: string[] = []
  Object.assign(bridge(), { openResults: async () => true, tellResults: (what: Told) => { told.push(structuredClone(what)) }, closeResults: () => { closed.push('closed') } } satisfies Partial<ElectronBridge>)
  await rig.control.results.open('r1')
  await rig.rest.sessions.say('s1', 'note', 'Another one')
  await rig.settle()
  await rig.rest.sessions.say('r1', 'note', 'Too dark')
  await rig.settle()
  expect(told.at(-1)!.record).toMatchObject({ sessionId: 'r1', note: 'Too dark' })
  rig.control.answer('water-shut')
  await rig.settle()
  expect([told.at(-1)!.waterShutAt === null, closed]).toEqual([false, []])
  rig.rest.sessions.state.asked = ['r1']
  await rig.rest.sessions.discard()
  await rig.settle()
  expect(closed).toEqual(['closed'])
})

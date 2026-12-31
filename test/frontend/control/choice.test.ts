// The port, the output and the folder that a person chooses for this PC, as the page of an experiment has them (src/control/rest/choice.ts): it asks the
// main process to change them, shows what comes back, and looks at the rig anew at once. What the main process takes and keeps is in ../rigChoice.test.ts,
// and the menus and the fields are worked with real keys in test/control/hands.
import { afterEach, describe, expect, it } from 'vitest'
import { voiceOf } from '../../../src/console/voice.ts'
import { ballCell, dataCell, isShort, waterCell } from '../../../src/control/rest/cells.ts'
import type { Before } from '../../../src/control/rest/cells.ts'
import { rigWith } from '../../../src/control/rest/choice.ts'
import { ballOn, dataOn, lookAt, namesOn, waterOn } from '../../../src/control/rest/onRig.ts'
import type { OnRig } from '../../../src/control/rest/onRig.ts'
import type { Rig } from '../../../src/electron.d.ts'
import { asChosen, choiceOf, NOTHING } from '../../control/standIn/choice.ts'
import type { Chosen } from '../../control/standIn/choice.ts'
import { OWN, restRig } from './restRig.ts'
import type { RestRig } from './restRig.ts'
import { described, rigSaid } from './restSamples.ts'

let rig: RestRig | null = null
afterEach(() => { rig?.end(); rig = null })
const A = `${OWN}a_experiment.py`, DESIGN = 'design:own.experiment.json'
async function open(chosen: Partial<Chosen> = {}, id = A): Promise<RestRig> {
  rig = restRig((pc) => {
    pc.experiments = { 'a_experiment.py': { maze: 'S' }, 'b_experiment.py': { maze: 'S' } }
    pc.ship('S')
    pc.shipped = { 'own.experiment.json': { name: 'Own', content: '{ "worlds": { "grey": {} } }' } }
  }, chosen)
  rig.view.chosen = { kind: 'experiment', id }
  await rig.open()
  return rig
}
/** With what the backend was asked for the experiments of v0.3, one after the other */
const asked = ({ backend }: RestRig) => backend.received.filter(({ type, data }) => type === 'describe' && data.filename).map(({ data }) => data)

describe('of an experiment of v0.3', () => {
  it('what is chosen goes with the question what a start would open', async () => {
    const { settle, view } = await open({ ballPort: 'COM12', dataFolder: 'E:\\mice' })
    expect(asked(rig!)).toEqual([{ filename: 'a_experiment.py', rig: { PORT: 'COM12', DATA_DIR: 'E:\\mice' } }]) // not first without it
    view.chosen = { kind: 'experiment', id: `${OWN}b_experiment.py` }
    await settle()
    expect(asked(rig!).at(-1)).toEqual({ filename: 'b_experiment.py', rig: { PORT: 'COM12', DATA_DIR: 'E:\\mice' } })
  })

  it('without a choice the question is as ever', async () => {
    await open()
    expect(asked(rig!)).toEqual([{ filename: 'a_experiment.py' }])
  })

  it('it stands on the page at once, and what nobody has looked at yet is not known until somebody has', async () => {
    const { rest, settle, says } = await open(), page = () => {
      const { port, output, folder, inFile } = rest.described.value!.description!
      return [port, output, folder.path, rest.look.value?.canWrite, inFile, rest.isAsking.value]
    }
    expect(page()).toEqual(['COM3', 'Dev1/ao0', 'D:\\three-maze-data', true, {}, false])
    says['a_experiment.py'] = { folder: { path: 'E:\\mice', isThere: true, canWrite: true, freeBytes: 5e11 }, inFile: { dataFolder: 'D:\\three-maze-data' } }
    expect(await rest.choice.chooseFolder()).toEqual({ isDone: true, why: '' })
    expect(page()).toEqual(['COM3', 'Dev1/ao0', 'E:\\mice', null, { dataFolder: 'D:\\three-maze-data' }, true])
    await settle()
    expect([page(), rest.known.value.folder, asked(rig!).length]).toEqual([['COM3', 'Dev1/ao0', 'E:\\mice', true, { dataFolder: 'D:\\three-maze-data' }, false], 'E:\\mice', 2])
    delete says['a_experiment.py']
    await rest.choice.choose('dataFolder', null)
    expect(page()).toEqual(['COM3', 'Dev1/ao0', 'D:\\three-maze-data', null, {}, true])
  })

  it('an answer that comes late, of a question from before the choice, takes nothing away from the newer one', async () => {
    const { rest, settle, backend } = await open(), { onAsk } = backend, late: Array<() => void> = [], newer = { folder: { path: 'E:\\mice', isThere: true, canWrite: true, freeBytes: 5e11 }, inFile: { dataFolder: 'D:\\three-maze-data' } }
    // A drive in a network that is gone: Windows takes its time to say so. The window asks when it gets the focus back from the dialog
    backend.onAsk = (asked) => { late.push(() => { onAsk!(asked) }) }
    await rig!.focus()
    backend.onAsk = onAsk
    rig!.says['a_experiment.py'] = newer
    await rest.choice.chooseFolder()
    await settle()
    expect(late).toHaveLength(1)
    delete rig!.says['a_experiment.py']
    late[0]!()
    await settle()
    expect([rest.described.value?.description?.folder, rest.isAsking.value]).toEqual([newer.folder, false])
  })

  it('what is chosen and does not count for an experiment does not stand on its page', async () => {
    const { rest } = await open()
    rig!.says['a_experiment.py'] = { canChoose: { ballPort: false, waterOutput: true, dataFolder: null } }
    await rig!.focus()
    await rest.choice.choose('ballPort', 'COM12')
    await rest.choice.chooseFolder()
    await rest.choice.choose('waterOutput', 'Dev2/ao1')
    expect(rest.described.value?.description).toMatchObject({ port: 'COM3', output: 'Dev2/ao1', folder: { path: 'D:\\three-maze-data', canWrite: true }, inFile: { waterOutput: 'Dev1/ao0' } })
  })

  it('that is refused changes nothing, and says why', async () => {
    const { rest, settle } = await open()
    rig!.refuses = 'This cannot be changed while a session, a rehearsal or a flush is on.'
    expect(await rest.choice.choose('ballPort', 'COM12')).toEqual({ isDone: false, why: rig!.refuses })
    await settle()
    expect([rest.choice.now.value?.ballPort, asked(rig!).length, rest.described.value?.description?.port]).toEqual([null, 1, 'COM3'])
  })

  it('a port that is there makes the page ready that was not', async () => {
    const { rest, settle, says } = await open(), voice = () => voiceOf({ session: null, chosen: rest.chosen.value, look: rest.look.value }, [], Date.now()).text
    rest.animal.goWithout()
    rig!.ports = [{ name: 'COM12', description: 'USB Serial Device (COM12)' }]
    await rig!.focus()
    expect(voice()).toBe('COM3 is not there')
    says['a_experiment.py'] = { port: 'COM12', inFile: { ballPort: 'COM3' } }
    await rest.choice.choose('ballPort', 'COM12')
    await settle()
    expect(voice()).toBe('Ready')
  })
})

it('of one of v1 the rig is looked at anew at once', async () => {
  const { rest, settle } = await open({}, DESIGN)
  expect(namesOn(rest.rig.now.value)).toEqual({ ballPort: 'COM5', waterOutput: 'Dev1/ao0', dataFolder: 'D:\\data' })
  rig!.rigFile = asChosen(rigSaid(), { ...NOTHING, ballPort: 'COM12' })
  await rest.choice.choose('ballPort', 'COM12')
  // At once what will come of it, as far as nobody has to look
  expect(rest.rig.now.value).toEqual(rig!.rigFile)
  await settle()
  expect([namesOn(rest.rig.now.value).ballPort, rest.rig.now.value?.inFile, rest.look.value?.port]).toEqual(['COM12', { ballPort: 'COM5' }, 'COM12'])
})

// ---- the words ----

const NOW = Date.now(), PORTS = [{ name: 'COM3', description: 'USB Serial Device (COM3)' }, { name: 'COM5', description: 'USB Serial Device (COM5)' }]
const before = (description: object, chosen: Partial<Chosen> = {}): Before => ({
  described: { description: described('a_experiment.py', description), why: '' }, ports: PORTS, isAway: false, monitor: '', records: [], lastRun: null, startWith: {}, tries: null, waterShutAt: null, valveOpen: false,
  choice: choiceOf({ ...NOTHING, ...chosen }), now: NOW
})
const ALL = { ballPort: 'COM5', waterOutput: 'Dev2/ao1', dataFolder: 'E:\\mice' }

describe('the cells', () => {
  it('offer another folder where nothing can be written, unless nothing can be chosen', () => {
    const folder = { path: 'D:\\three-maze-data', isThere: false, canWrite: false, freeBytes: null }, full = { ...folder, isThere: true, canWrite: true, freeBytes: 20e6 }
    for (const its of [folder, full]) expect(dataCell(before({ folder: its })).act).toEqual({ run: 'choose-folder', label: 'Choose another folder' })
    expect(dataCell({ ...before({ folder }), choice: null }).act).toBeUndefined() // in a browser
    expect(dataCell(before({ folder, canChoose: { ballPort: true, waterOutput: true, dataFolder: false } })).act).toBeUndefined()
    expect(dataCell(before({})).act).toBeUndefined()
  })

  it('say that what is chosen does not count for an experiment with code of its own, and show what its file says', () => {
    const none = { ballPort: false, waterOutput: false, dataFolder: false }, cells = (canChoose: object, chosen: Partial<Chosen> = ALL) => [ballCell, waterCell, dataCell].map(cell => cell(before({ canChoose }, chosen)))
    const [ball, water, data] = cells(none)
    expect(ball).toMatchObject({ value: 'COM3', tone: 'warned', more: 'COM5, chosen for this PC, does not count here. Windows has it: USB Serial Device.' })
    expect(water).toMatchObject({ value: '70 ms', aside: 'Dev1/ao0', tone: 'warned', more: expect.stringMatching(/^Dev2\/ao1, chosen for this PC, does not count here\. A reward/) })
    expect(data).toMatchObject({ value: 'D:\\three-maze-data', tone: 'warned', more: expect.stringMatching(/^E:\\mice, chosen for this PC, does not count here\. /) })
    expect(isShort(described('a', { canChoose: none }), choiceOf(ALL))).toBe(true)
    expect(cells({ ballPort: null, waterOutput: null, dataFolder: null })[0]!.more).toMatch(/^Whether COM5, chosen for this PC, counts shows at the start\. /)
    // Nothing is chosen, or it counts
    for (const [canChoose, chosen] of [[none, {}], [{ ballPort: true, waterOutput: true, dataFolder: true }, ALL]] as const) {
      expect(cells(canChoose, chosen).map(({ tone }) => tone)).toEqual([undefined, undefined, undefined])
      expect(isShort(described('a', { canChoose }), choiceOf({ ...NOTHING, ...chosen }))).toBe(false)
    }
  })
})

describe('a rig, as soon as something is chosen', () => {
  const two = rigSaid({ valve: 'port COM6, profile v1' })
  it.each([
    ['a ball, a valve on a card and a folder', rigSaid(), {}, ALL], ['back to the file', rigSaid(), ALL, {}], ['another port than the one before', rigSaid(), { ballPort: 'COM9' }, { ballPort: 'COM12' }],
    ['a simulated rig', rigSaid({ ball: 'simulated', valve: 'simulated' }), {}, ALL], ['no valve', rigSaid({ water: null }), {}, ALL], ['a valve on a port of its own', two, { ballPort: 'COM6' }, { ballPort: 'COM12' }]
  ])('is what the checker will say of it: %s', (_, file, was, is) => {
    const last = asChosen(file, { ...NOTHING, ...was })!, next = asChosen(file, { ...NOTHING, ...is })!, { folder, ...now } = rigWith(last, namesOn(last), choiceOf({ ...NOTHING, ...is }))
    expect({ ...now, folder: next.folder }).toEqual(next)
    expect(folder).toEqual(last.dataRoot === next.dataRoot ? last.folder : { isThere: null, canWrite: null, freeBytes: null })
  })
})

describe('the cells of v1', () => {
  const on = (rig: Rig | null): OnRig => ({ rig, rewards: { sizes: [{ ms: 70 }], isOpen: false }, ports: PORTS, monitor: '', tries: null, valveOpen: false, waterShutAt: null, records: [], now: NOW })
  const chosen = (file: Rig, choice: Partial<Chosen>) => asChosen(file, { ...NOTHING, ...choice })!

  it('have what holds: the port, the output and the folder that are chosen', () => {
    const its = on(chosen(rigSaid(), { ...ALL, ballPort: 'COM3' }))
    expect([ballOn(its).value, waterOn(its).aside, dataOn(its).value]).toEqual(['COM3', 'Dev2/ao1', 'E:\\mice'])
  })

  it('a simulated rig has a folder alone', () => {
    const simulated = rigSaid({ ball: 'simulated', valve: 'simulated' }), its = chosen(simulated, ALL)
    expect([namesOn(its), its.inFile]).toEqual([{ ballPort: null, waterOutput: null, dataFolder: 'E:\\mice' }, { dataFolder: 'D:\\data' }])
    expect(ballOn(on(its)).value).toBe('Simulated')
    expect(namesOn(null)).toEqual({ ballPort: null, waterOutput: null, dataFolder: null })
  })

  it('tell before the start that the ball has the port of the valve, and that another one is to be chosen', () => {
    const two = rigSaid({ valve: 'port COM6, profile v1' }), shared = chosen(two, { ballPort: 'COM6' })
    expect(lookAt(shared, PORTS).trouble).toEqual({ tone: 'bad', text: 'Two devices on one port', why: 'The ball and the valve are both on COM6, and only one of them can open it.', isOfPort: true })
    expect(ballOn(on(shared))).toEqual({ value: 'COM6', tone: 'bad', more: 'The valve has this port, too. Choose another one here.' })
    // Whatever else is on a port of its own, and however the file writes that: the file has no mistake
    for (const what of ['port COM6, profile v1', 'port \\\\.\\com6, profile v1']) {
      const licks = { ...shared, devices: [shared.devices[0]!, { name: 'valve', role: 'reward', what: 'device Dev1, channel ao0' }, { name: 'spout', role: 'lick', what }] }
      expect(lookAt(licks, PORTS).trouble).toMatchObject({ text: 'Two devices on one port', why: 'The ball and the lick sensor are both on COM6, and only one of them can open it.', isOfPort: true })
      expect(ballOn(on(licks)).more).toBe('The lick sensor has this port, too. Choose another one here.')
    }
    expect(lookAt(chosen(two, {}), PORTS).trouble).toBeUndefined()
    // One device that is both the ball and the valve has one port
    const one: Rig = { ...two, devices: [{ name: 'ball', role: 'motion', what: 'port COM5, profile v1' }, { name: 'ball', role: 'reward', what: 'port COM5, profile v1' }] }
    expect(lookAt(one, PORTS).trouble).toBeUndefined()
  })
})

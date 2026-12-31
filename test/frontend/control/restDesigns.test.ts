// The page at rest with the experiments of v1 (src/control/rest/rest.ts, rig.ts, animal.ts), with the real stores: what is known before the press on
// Run, what the press asks for first, with which animal a session begins, and what is left when it is over.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Subject } from '../../../src/electron.d.ts'
import { restRig } from './restRig.ts'
import type { RestRig } from './restRig.ts'
import { rigSaid } from './restSamples.ts'

let rig: RestRig
const ROOMS = 'design:rooms.experiment.json', MINE = 'design:D:\\lab\\7 arms (new).experiment.json', BROKEN = 'design:broken.experiment.json', A = 'serial_custom_experiment_a_experiment.py'
const reward = (ms: number) => JSON.stringify({ worlds: { grey: {} }, task: { stateMachine: { initial: 'run', states: { run: { entry: [{ reward: { durationMs: ms } }] } } } } })
/** A window on a PC with an experiment of v0.3 and three of v1, of which one has a mistake; `change` alters it before the window opens */
async function open(chosen = ROOMS, change: (rig: RestRig) => void = () => {}): Promise<void> {
  rig = restRig((pc) => {
    pc.experiments = { 'a_experiment.py': { maze: 'S' } }
    pc.ship('S')
    pc.shipped = { 'rooms.experiment.json': { name: 'Three rooms', worlds: ['grey', 'red', 'blue'], content: reward(70) }, 'broken.experiment.json': { name: 'Broken', problem: 'There is no world "rom".' } }
    pc.disk = { 'D:\\lab\\7 arms (new).experiment.json': { name: 'Seven arms', content: reward(400) } }
    pc.added = Object.keys(pc.disk)
  })
  change(rig)
  await rig.open()
  rig.view.chosen = { kind: 'experiment', id: chosen }
  await rig.settle()
}
afterEach(() => rig.end())
const says = () => { const { tone, text } = rig.control.voice.value; return `${tone}: ${text}` }
const asked = (what: string) => rig.opened.filter(([name]) => name === what).length
/** What was said of the animals to the main process, with each window that was to open */
const given = () => rig.library.asked.filter(([what]) => what === 'openScene').map(([, id, scene]) => [id, scene.subject?.id ?? null])
const M12: Subject = { id: 'm12', sex: 'female', weight_g: 24.1 }
const today = (subject: Subject) => ({ subject, ranAt: Date.now() - 3_600_000 })

describe('what is known before a start', () => {
  it('says the rig file, which is looked at once for the list, and again when an experiment of v1 is chosen', async () => {
    await open(A)
    expect([asked('getRig'), says(), rig.rest.rig.now.value?.name]).toEqual([1, 'plain: Which animal?', 'rig-a'])
    rig.view.chosen = { kind: 'experiment', id: ROOMS }
    await rig.settle()
    expect([asked('getRig'), says(), rig.rest.rewards.value]).toEqual([2, 'warned: COM5 is not there', { sizes: [{ ms: 70 }], isOpen: false }])
    rig.ports = [{ name: 'COM5', description: 'USB Serial Device (COM5)' }]
    await vi.advanceTimersByTimeAsync(3100) // the cable is in
    expect(says()).toBe('plain: Which animal?')
    // The rig is the same for all of them: nothing is asked again on the way along the list
    rig.view.chosen = { kind: 'experiment', id: MINE }
    await rig.settle()
    expect([asked('getRig'), says(), rig.rest.rewards.value!.sizes]).toEqual([2, 'plain: Which animal?', [{ ms: 400 }]])
    // The backend, which knows nothing of these files, is asked for the ports alone
    expect(rig.describes().filter(file => file)).toEqual(['a_experiment.py'])
  })

  it('is looked at again when somebody comes back to the window, after a session, and never while one is on', async () => {
    await open(ROOMS, (rig) => { rig.rigFile = null })
    expect([says(), asked('getRig')]).toEqual(['warned: No rig file is chosen', 2])
    rig.rigFile = { ...rigSaid(), problems: ['/safety/reward: missing'] }
    await rig.focus()
    expect([says(), asked('getRig')]).toEqual(['bad: The rig file is wrong', 3])
    rig.tellRig(rigSaid({ ball: 'simulated' })) // it was looked at for a start
    expect(says()).toBe('plain: Which animal?')
    await rig.runsV1(ROOMS)
    await rig.focus()
    expect(asked('getRig')).toBe(3)
    // When it is over, and once more when its window has gone: before that the main process does not look
    await rig.endsV1()
    expect(asked('getRig')).toBe(5)
  })

  it('is told by the checker for each file, and what it says of one keeps none of the others from running', async () => {
    await open(BROKEN)
    expect([says(), rig.rest.chosen.value!.problem, rig.rest.rewards.value]).toEqual(['bad: Cannot run', 'There is no world "rom".', null])
    expect(rig.store.entries.map(rig.rest.whyNot)).toEqual(['', '', 'There is no world "rom".', ''])
    expect(rig.rest.chosen.value).toMatchObject({ kind: 'experiment', name: 'Broken', maze: null, design: { worlds: ['room'] } })
  })

  it('is another rig as soon as somebody has chosen one', async () => {
    await open(ROOMS, (rig) => { Object.assign(rig, { rigFile: null, nextRig: rigSaid({ ball: 'simulated' }) }) })
    await rig.rest.rig.choose()
    expect([says(), rig.rest.rig.files.value]).toEqual(['plain: Which animal?', ['D:\\rigs\\rig-a.json', 'C:\\three-maze\\rigs\\sim.json']])
    await rig.rest.rig.choose('C:\\three-maze\\rigs\\sim.json')
    expect(rig.opened.filter(([what]) => what === 'chooseRig')).toEqual([['chooseRig'], ['chooseRig', 'C:\\three-maze\\rigs\\sim.json']])
  })

  it('is what a start shows until its runtime tells more: where the data go, and what one reward is', async () => {
    await open(ROOMS, (rig) => { rig.rigFile = null })
    expect(rig.rest.known.value).toEqual({ folder: null, reward: '70 ms' })
    simulated(rig)
    await rig.focus()
    expect(rig.rest.known.value).toEqual({ folder: 'D:\\data', reward: '70 ms' })
    rig.view.chosen = { kind: 'experiment', id: A }
    await rig.settle()
    expect(rig.rest.known.value).toEqual({ folder: 'D:\\three-maze-data', reward: null })
  })

  it('has the screen that is black since the last session', async () => {
    await open()
    expect(rig.rest.black.value).toBeNull()
    rig.tellBlack(2)
    expect(rig.rest.black.value).toBe(2)
  })
})

const simulated = (rig: RestRig) => { rig.rigFile = rigSaid({ ball: 'simulated' }) }
const { type, choose, goWithout } = { type: (name: string, text: string) => rig.rest.animal.type([rig.rest.animal.name, ...rig.rest.animal.others].find(field => field.name === name)!, text), choose: () => rig.rest.animal.choose(rig.rest.animal.known.value[0]!), goWithout: () => rig.rest.animal.goWithout() }

describe('a press on Run', () => {
  it('without a rig file, without an animal or with a slip in it explains, and nothing opens', async () => {
    await open(ROOMS, (rig) => { rig.rigFile = null })
    const press = async () => { await rig.control.run(); await rig.settle(); return [rig.control.message.value, rig.control.session.value, given().length] }
    expect(await press()).toEqual(['First choose the rig file.', null, 0])
    rig.rigFile = { ...rigSaid(), problems: ['/safety/reward: missing.'] }
    await rig.focus()
    expect(await press()).toEqual(['The rig file is wrong. What it is stands beside it.', null, 0])
    simulated(rig)
    await rig.focus()
    expect(await press()).toEqual(['First say which animal it is, or that it is to run without one.', null, 0])
    type('id', 'm12')
    type('weight_g', '24.3x')
    expect(await press()).toEqual(['Weight: it is no number.', null, 0])
    type('weight_g', '24,3')
    await press()
    expect([given(), rig.control.session.value!.state]).toEqual([[[ROOMS, 'm12']], 'starting'])
  })

  it('takes what is said of the animal then: nothing that changes later gets into this session', async () => {
    await open(ROOMS, simulated)
    rig.animals = [today(M12)]
    await rig.rest.animal.read()
    choose()
    let isAsked = () => {}
    const readLibrary = window.electron!.getLibrary!
    window.electron!.getLibrary = async () => { await new Promise<void>((resolve) => { isAsked = resolve }); return readLibrary() }
    void rig.control.run()
    await rig.settle()
    type('id', 'm99') // the page does not offer it while a start is on its way
    isAsked()
    await rig.settle()
    expect(rig.library.asked.filter(([what]) => what === 'openScene').map(([, , scene]) => scene)).toEqual([
      { design: 'C:\\three-maze\\public\\experiments\\rooms.experiment.json', hash: rig.store.entries.find(({ id }) => id === ROOMS)!.design!.hash, subject: M12, allowFailedClock: false }
    ])
    void rig.control.run() // one press too many
    await rig.settle()
    expect(given()).toHaveLength(1)
  })

  it('takes the version of the experiment that stands there: the main process refuses one that somebody has saved since', async () => {
    await open(MINE, simulated)
    goWithout()
    const path = 'D:\\lab\\7 arms (new).experiment.json', { hash } = rig.rest.entry.value!.design!
    void rig.control.run()
    rig.library.disk[path] = { ...rig.library.disk[path]!, version: 2 }
    await rig.settle()
    expect(rig.library.asked.filter(([what]) => what === 'openScene').map(([, , scene]) => scene.hash)).toEqual([hash])
    expect(rig.rest.entry.value!.design!.hash).not.toBe(hash)
  })

  it('that is taken back while the files are read again opens nothing: the rig would be armed, and the session would run', async () => {
    await open(ROOMS, simulated)
    goWithout()
    let answer = () => {}
    const readLibrary = window.electron!.getLibrary!
    window.electron!.getLibrary = async () => { await new Promise<void>((resolve) => { answer = resolve }); return readLibrary() }
    void rig.control.run()
    await rig.settle()
    void rig.control.cancel()
    answer()
    await rig.settle()
    expect([given(), rig.control.session.value]).toEqual([[], null])
    expect(rig.rest.animal.typed.isNobody).toBe(true)
  })

  it('with a start that fails loses nothing of what was typed, and tries again with the same animal', async () => {
    await open(ROOMS, simulated)
    type('id', 'm12')
    type('weight_g', '24.3')
    window.electron!.openScene = async (id, scene) => { rig.library.asked.push(['openScene', id, scene]); return { isOpen: false, why: 'The frame clock has failed its self-test.' } }
    await rig.control.run()
    await rig.settle()
    expect([rig.control.session.value!.state, says()]).toEqual(['failed', 'bad: The frames keep no time'])
    await rig.control.again()
    await rig.settle()
    expect(given()).toEqual([[ROOMS, 'm12'], [ROOMS, 'm12']])
    expect(rig.rest.animal.typed.values).toMatchObject({ id: 'm12', weight_g: '24.3' })
    // Somebody has seen that the screen keeps no time, and wants to try the experiment out all the same
    await rig.control.start(rig.rest.startOf(ROOMS, false, { allowFailedClock: true }))
    expect(rig.library.asked.at(-1)![2]).toMatchObject({ allowFailedClock: true, subject: { id: 'm12' } })
  })

  it('asks once for the weight of the day, and another press starts without it', async () => {
    await open(ROOMS, simulated)
    rig.animals = [{ subject: M12, ranAt: Date.now() - 3 * 86_400_000 }]
    await rig.rest.animal.read()
    choose()
    expect(says()).toBe('plain: Weight today?')
    await rig.control.run()
    expect([rig.control.message.value, given()]).toEqual(['Weight is not said yet. Another press starts without it.', []])
    void rig.control.run()
    await rig.settle()
    expect(rig.library.asked.at(-1)![2].subject).toEqual({ id: 'm12', sex: 'female' })
  })

  it('gives the settings that somebody has chosen, waits for one that cannot be, and the next session begins as the file says', async () => {
    const setting = { label: 'Reward', unit: 'ms', min: 20, max: 300 }, laps = { label: 'Laps', min: 1, max: 8 }
    const content = JSON.stringify({ worlds: { grey: {} }, task: {
      variables: { ms: { initial: 70, setting }, laps: { initial: 2, enum: [1, 2, 4], setting: laps }, own: { initial: 5 } },
      stateMachine: { initial: 'run', states: { run: { entry: [{ reward: { durationMs: { var: 'ms' } } }] } } },
    } })
    await open(MINE, (rig) => { simulated(rig); rig.library.disk['D:\\lab\\7 arms (new).experiment.json'] = { name: 'Seven arms', content } })
    const { start, rewards, known } = rig.rest, shown = () => start.fields.value.map(({ text, aside, isOther, why }) => [text, aside, isOther, why])
    const settings = () => rig.library.asked.filter(([what]) => what === 'openScene').map(([, , scene]) => scene.settings)
    expect(shown()).toEqual([['70', '20 to 300', false, ''], ['2', '', false, '']])
    expect(start.fields.value[1]!.options).toEqual(['1', '2', '4'])
    goWithout()
    start.type('ms', '5')
    expect(shown()[0]).toEqual(['5', '20 to 300', false, 'It can be 20 to 300 ms.'])
    await rig.control.run()
    expect([rig.control.message.value, settings(), says()]).toEqual(['Reward: it can be 20 to 300 ms.', [], 'plain: Check the settings'])
    start.type('ms', ' 50 ms')
    expect([rewards.value!.sizes, known.value.reward]).toEqual([[{ ms: 50 }], '50 ms']) // before the field is left
    start.leave('ms')
    start.type('laps', '4')
    expect(shown()).toEqual([['50', '20 to 300, 70 in the file', true, ''], ['4', '2 in the file', true, '']])
    void rig.control.run()
    await rig.settle()
    expect(settings()).toEqual([{ ms: 50, laps: 4 }])
    expect(rig.control.session.value!.status.settings).toMatchObject([{ name: 'ms', value: 50 }, { name: 'laps', value: 4 }])
    await rig.runsV1(MINE)
    await rig.endsV1()
    await rig.control.run() // the next animal is asked for, and gets nothing that nobody has asked for
    rig.rest.atRest() // as the page does when it comes in the place of the session
    expect(shown()).toEqual([['70', '20 to 300', false, ''], ['2', '', false, '']])
    goWithout()
    void rig.control.run()
    await rig.settle()
    expect(settings()).toEqual([{ ms: 50, laps: 4 }, undefined])
  })

  it('without an animal runs as somebody has said, and says so in the record', async () => {
    await open(ROOMS, simulated)
    goWithout()
    expect(says()).toBe('plain: Ready')
    void rig.control.run()
    await rig.settle()
    expect(given()).toEqual([[ROOMS, null]])
    await rig.runsV1(ROOMS)
    await rig.endsV1()
    expect(rig.store.records[0]).toMatchObject({ entry: ROOMS, experiment: 'rooms.experiment.json', animal: null })
  })

  it('on one that has got a mistake meanwhile explains that', async () => {
    await open(BROKEN, simulated)
    goWithout()
    await rig.control.run()
    expect([rig.control.message.value, given()]).toEqual(['There is no world "rom".', []])
  })
})

describe('a press on Rehearse', () => {
  const setting = { label: 'Reward', unit: 'ms', min: 20, max: 300 }
  const content = JSON.stringify({ worlds: { grey: {} }, task: { variables: { ms: { initial: 70, setting } }, stateMachine: { initial: 'run', states: { run: { entry: [{ reward: { durationMs: { var: 'ms' } } }] } } } } })
  const scenes = () => rig.library.asked.filter(([what]) => what === 'openScene').map(([, , scene]) => scene)

  it('needs neither a rig file nor an animal, and leaves what was typed for the next session as it is', async () => {
    await open(MINE, (rig) => { rig.rigFile = null; rig.library.disk['D:\\lab\\7 arms (new).experiment.json'] = { name: 'Seven arms', content } })
    type('id', 'm12')
    type('weight_g', '24')
    rig.rest.start.type('ms', '50')
    const { path: design, hash } = rig.rest.entry.value!.design!
    void rig.control.run(true)
    await rig.settle()
    // The settings hold for it as for a session. Whose they are the main process does not hear
    expect(scenes()).toEqual([{ design, hash, rehearsal: true, settings: { ms: 50 } }])
    expect(rig.control.session.value!.status).toMatchObject({ state: 'starting', rehearsal: true, settings: [{ name: 'ms', value: 50 }] })
    expect(rig.control.session.value!.status).not.toHaveProperty('animal')
    await rig.runsV1(MINE, null, { rehearsal: true })
    // The walker goes at once, as in v0.3
    expect(rig.control.session.value!.status).toMatchObject({ state: 'running', rehearsal: true, driver: 'walker' })
    await rig.endsV1()
    expect(rig.store.records[0]).toMatchObject({ entry: MINE, isRehearsal: true, animal: null })
    expect(rig.rest.entry.value).toMatchObject({ lastRun: null, lastRehearsal: { sessionId: rig.store.records[0]!.sessionId }, changedSince: '' })
    rig.rest.atRest()
    expect([rig.rest.animal.typed.values, rig.rest.start.fields.value[0]!.text, rig.rest.animal.known.value]).toEqual([{ id: 'm12', weight_g: '24' }, '50', []])
  })

  it('still explains a setting that cannot be, and an experiment with a mistake', async () => {
    await open(MINE, (rig) => { rig.library.disk['D:\\lab\\7 arms (new).experiment.json'] = { name: 'Seven arms', content } })
    rig.rest.start.type('ms', '5')
    await rig.control.run(true)
    expect(rig.control.message.value).toBe('Reward: it can be 20 to 300 ms.')
    rig.view.chosen = { kind: 'experiment', id: BROKEN }
    await rig.control.run(true)
    expect([rig.control.message.value, scenes()]).toEqual(['There is no world "rom".', []])
  })

  it('can be done again after its end, and then the session is run, which asks for what a session needs', async () => {
    await open(ROOMS, simulated)
    void rig.control.run(true)
    await rig.settle()
    await rig.runsV1(ROOMS, null, { rehearsal: true })
    await rig.endsV1()
    void rig.control.again()
    await rig.settle()
    expect(scenes().map(({ rehearsal }) => rehearsal)).toEqual([true, true])
    await rig.runsV1(ROOMS, null, { rehearsal: true })
    await rig.endsV1()
    await rig.control.run()
    expect([rig.control.message.value, scenes().length]).toEqual(['First say which animal it is, or that it is to run without one.', 2])
    goWithout()
    void rig.control.run()
    await rig.settle()
    expect(scenes().at(-1)).toMatchObject({ subject: null, allowFailedClock: false })
    expect(scenes().at(-1)).not.toHaveProperty('rehearsal')
  })
})

it('nothing is left for the next animal of a session so short that a window that hung has heard only of its end', async () => {
  const content = JSON.stringify({ worlds: { grey: {} }, task: { variables: { ms: { initial: 70, setting: { label: 'Reward', unit: 'ms', min: 20, max: 300 } } }, stateMachine: { initial: 'run', states: { run: {} } } } })
  await open(MINE, (rig) => { simulated(rig); rig.library.disk['D:\\lab\\7 arms (new).experiment.json'] = { name: 'Seven arms', content } })
  type('id', 'm12')
  type('weight_g', '24')
  rig.rest.start.type('ms', '50')
  void rig.control.run()
  await rig.settle()
  rig.runtime.isUp = true
  rig.main.start({ experiment: '7 arms (new)', animal: 'm12' })
  rig.runtime.begin()
  rig.runtime.enter('complete', '', 'task')
  await rig.settle()
  rig.rest.atRest()
  expect([rig.control.last.value!.state, rig.rest.animal.typed.values, rig.rest.start.fields.value[0]!.text]).toEqual(['ended', {}, '70'])
})

describe('six animals one after the other', () => {
  it('each get into their own record, and the next one is asked for anew', async () => {
    await open(MINE, simulated)
    for (const [i, id] of ['m1', 'M/2', 'O\u2019Hara', '\u5c0f\u9f20', 'm1', '7 "b"'].entries()) {
      expect([i, says(), rig.control.lastVoice.value?.text]).toEqual([i, 'plain: Which animal?', i ? 'Ended' : undefined])
      await rig.control.run()
      expect([rig.control.session.value, rig.control.message.value]).toEqual([null, 'First say which animal it is, or that it is to run without one.'])
      type('id', id)
      type('weight_g', String(20 + i))
      void rig.control.run()
      await rig.settle()
      const subject = rig.library.asked.filter(([what]) => what === 'openScene').at(-1)![2].subject
      expect(subject).toMatchObject({ id, weight_g: 20 + i })
      await rig.runsV1(MINE, subject)
      expect([rig.control.session.value!.status.animal, rig.control.entry.value, rig.rest.animal.typed.values]).toEqual([id, MINE, {}])
      await rig.endsV1()
      expect(rig.store.records[0]).toMatchObject({ animal: id, entry: MINE, experiment: '7 arms (new).experiment.json' })
    }
    expect(rig.rest.animal.known.value.map(({ subject }) => subject.id)).toEqual(['7 "b"', 'm1', '\u5c0f\u9f20', 'O\u2019Hara', 'M/2'])
    expect(rig.store.records.map(({ animal }) => animal)).toEqual(['7 "b"', 'm1', '\u5c0f\u9f20', 'O\u2019Hara', 'M/2', 'm1'])
  })
})

// What the window knows of the experiments and of the rig while no session is on it (src/control/rest/rest.ts, descriptions.ts), with the real stores:
// what is chosen, what speaks against a start, what a look at the rig says and when it is asked for, and with which settings a session begins.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { maze, sign } from '../console/sampleMazes.ts'
import { OWN, restRig } from './restRig.ts'
import type { RestRig } from './restRig.ts'
import { END, REWARD } from './restSamples.ts'

let rig: RestRig
/** A window on a PC with three experiments, two of them in one maze, and with a maze that nobody uses; `lay` changes that before it opens */
function make(lay: (pc: RestRig['library']) => void = () => {}): void {
  rig = restRig((pc) => {
    pc.experiments = { 'a_experiment.py': { maze: 'S', about: 'A hallway' }, 'b_experiment.py': { maze: 'S' }, 'c_experiment.py': { maze: 'Gone' } }
    pc.ship('S')
    pc.ship('Z')
    lay(pc)
  })
}
/** Somebody wants to try something out, and names no animal: what else there is to say of a start is what these tests are about */
const goWithout = () => rig.rest.animal.goWithout()
async function open(lay?: Parameters<typeof make>[0]): Promise<void> {
  make(lay)
  await rig.open()
  goWithout()
}
afterEach(() => rig.end())

const A = `${OWN}a_experiment.py`, B = `${OWN}b_experiment.py`, C = `${OWN}c_experiment.py`
const record = (experiment: string, more: object = {}) => ({
  sessionId: `${experiment} 1`, experiment: `${experiment}_experiment.py`, entry: `${OWN}${experiment}_experiment.py`, maze: 'S', startedAt: Date.now() - 86_400_000, endedAt: Date.now() - 86_000_000, sawEnd: true, endedBy: 'operator',
  trials: 100, rewards: 100, hadValve: true, port: 'COM3', settings: [{ ...REWARD }, { ...END }], dataFile: 'D:\\three-maze-data\\a.txt', ...more
})
const name = () => rig.rest.chosen.value?.name
function start(id: string, rehearsal = false): Promise<{ isOpen: boolean, why: string }> {
  goWithout()
  return rig.rest.startOf(id, rehearsal)!.open(() => true)
}

describe('what is chosen', () => {
  it('is what ran last as long as nobody has chosen something, and nothing before the files have been read', async () => {
    make((pc) => { pc.sessions = [record('b')] })
    expect([rig.rest.chosen.value, rig.rest.counts.value, rig.rest.isEmpty.value]).toEqual([null, {}, false])
    rig.view.chosen = { kind: 'experiment', id: A }
    expect(rig.rest.chosen.value).toBeNull() // and not that it is not on the list
    rig.view.chosen = { kind: 'experiment', id: '' }
    await rig.open()
    expect([name(), rig.rest.counts.value, rig.rest.isEmpty.value]).toEqual(['b', { experiments: 4, sessions: 1, problems: 0 }, false])
    rig.view.chosen = { kind: 'experiment', id: A }
    expect(name()).toBe('a')
  })

  it('is the first of the list if nothing has run, or if that is gone', async () => {
    await open((pc) => { pc.sessions = [record('gone')] })
    expect(name()).toBe('a')
  })

  it.each([['somebody has chosen', true], ['stood there by itself', false]])('that %s stays when it goes, and says why it cannot run: nothing takes its place', async (_, isByHand) => {
    await open((pc) => { pc.sessions = isByHand ? [] : [record('b')] })
    if (isByHand) rig.view.chosen = { kind: 'experiment', id: B }
    await rig.settle()
    expect(name()).toBe('b')
    delete rig.library.experiments['b_experiment.py']
    await rig.focus()
    expect(rig.rest.chosen.value).toMatchObject({ kind: 'experiment', id: B, name: 'b', maze: null, problem: expect.stringContaining('not on the list any more') })
    expect([rig.rest.what.value, rig.rest.startOf(B, false)]).toEqual([null, null])
  })

  it('has the name of its session if it had gone before this window came', async () => {
    await open((pc) => { pc.sessions = [record('gone')] })
    rig.view.chosen = { kind: 'experiment', id: rig.store.records[0]!.entry }
    await rig.settle()
    expect(rig.rest.chosen.value).toMatchObject({ name: 'gone', problem: expect.stringContaining('not on the list any more') })
  })

  it('is the experiment of a maze once somebody has paired it', async () => {
    await open()
    rig.view.chosen = { kind: 'maze', id: 'Z' }
    expect(rig.rest.chosen.value).toMatchObject({ kind: 'maze', name: 'Z', isImported: false, maze: { name: 'Z', floor: '40\u202f\u00d7\u202f60 cm' } })
    const { id } = await rig.store.pair('Z', 'a_experiment.py')
    expect(rig.rest.chosen.value).toMatchObject({ kind: 'experiment', name: 'a', maze: { name: 'Z' } })
    // Its status will name the maze of the experiment
    expect([rig.rest.mazeOf({ entry: id, name: 'S' })?.name, rig.rest.mazeOf({ name: 'S' })?.name, rig.rest.mazeOf({ name: 'Gone' })]).toEqual(['Z', 'S', null])
  })

  it('has with it what the line below the name tells: the problems of its maze, a change since the rehearsal, and that a maze was imported', async () => {
    await open((pc) => {
      pc.ship('S', maze('S', { objects: [sign('a.png')] }))
      pc.sessions = [record('a', { isRehearsal: true, experimentHash: 'another', mazeHash: 'another' })]
      pc.scenes = { serial_custom_1766500000001: { id: 'serial_custom_1766500000001', config: maze('T', { objects: [sign('b.png')] }), path: 'D:\\T.json' } }
    })
    expect(rig.rest.chosen.value).toMatchObject({ name: 'a', errors: 1, changedSince: expect.stringMatching(/./) })
    rig.view.chosen = { kind: 'maze', id: 'serial_custom_1766500000001' }
    expect([rig.rest.chosen.value, rig.rest.counts.value.problems]).toMatchObject([{ name: 'T', isImported: true }, 1])
  })

  it('can be a scene in code, which knows neither maze nor problem', async () => {
    await open()
    rig.view.chosen = { kind: 'example', id: 'scene1' }
    expect([rig.rest.chosen.value!.kind, rig.rest.entry.value, rig.rest.maze.value, rig.rest.problems.value]).toEqual(['example', null, null, []])
    rig.view.chosen = { kind: 'example', id: 'nothing' }
    expect(rig.rest.chosen.value!.problem).toMatch(/not on the list/)
  })

  it('is empty only once it is known that there is no experiment', async () => {
    make((pc) => { pc.experiments = {} })
    expect(rig.rest.isEmpty.value).toBe(false)
    await rig.open()
    expect([rig.rest.isEmpty.value, rig.rest.chosen.value]).toEqual([true, null])
  })
})

describe('what speaks against a start', () => {
  const why = (id: string) => rig.rest.whyNot(rig.store.entries.find(entry => entry.id === id)!)

  it('is said before the press: a maze that is not there, and a file with a mistake', async () => {
    make()
    rig.says['a_experiment.py'] = 'NameError in a_experiment.py, line 24: name \'x\' is not defined'
    await rig.open()
    expect([why(A), why(B), why(C)]).toEqual(['NameError in a_experiment.py, line 24: name \'x\' is not defined', '', 'There is no maze Gone. Import it, or put it into the folder of the mazes.'])
    expect(rig.rest.chosen.value!.problem).toBe(why(A))
    expect(await start(A)).toEqual({ isOpen: false, why: why(A) })
    expect(rig.library.count('openScene')).toBe(0)
    // Somebody repairs it
    rig.library.experiments['a_experiment.py']!.version = 2
    delete rig.says['a_experiment.py']
    await rig.focus()
    expect(why(A)).toBe('')
    expect(await start(A)).toEqual({ isOpen: true, why: '' })
  })

  it('is that a file names no maze, in the words of the library', async () => {
    await open((pc) => { pc.experiments['d_experiment.py'] = { maze: null } })
    expect(why(`${OWN}d_experiment.py`)).toBe('It names no maze. Set MAZE in its file, or pair a maze with it.')
  })

  it('is a missing sky, without which no session begins, and not a missing image of a wall', async () => {
    await open((pc) => {
      pc.ship('S', maze('S', { skybox: 'sky.exr', objects: [sign('a.png')] }))
      pc.images.add('maze://s/a.png')
    })
    expect(why(A)).toBe('The image of its sky cannot be found, and without that no session begins: sky.exr')
    expect((await start(A)).isOpen).toBe(false)
    rig.library.images = new Set(['maze://s/sky.exr'])
    await rig.focus()
    expect([why(A), rig.rest.entry.value!.errors]).toEqual(['', 1])
    // Of an imported maze whose folder has gone the check speaks of the whole file: only with a sky does no session begin
    for (const [id, more] of [['serial_custom_1766500000001', { skybox: 'sky.exr' }], ['serial_custom_1766500000002', { objects: [sign('a.png')] }]] as const) {
      rig.library.scenes[id] = { id, config: { ...maze(id, more as Parameters<typeof maze>[1]), _basePath: 'maze://t/' }, path: 'D:\\T.json' }
      rig.library.files[id] = { name: 'a_experiment.py', filename: 'a_experiment.py', type: 'python' }
    }
    await rig.focus()
    expect(why('serial_custom_1766500000001')).toMatch(/sky cannot be found/)
    expect([why('serial_custom_1766500000002'), rig.store.entries.find(({ id }) => id.endsWith('2'))!.errors]).toEqual(['', 1])
  })

  it('is not that the backend does not answer, which says nothing of the file', async () => {
    await open()
    rig.backend.onAsk = () => {}
    await rig.focus()
    await vi.advanceTimersByTimeAsync(20_000)
    expect([why(A), rig.rest.described.value!.description!.port]).toEqual(['', 'COM3']) // what was known stays
    rig.library.experiments['a_experiment.py']!.version = 2
    await rig.focus()
    await vi.advanceTimersByTimeAsync(20_000)
    expect(why(A)).toBe('')
  })
})

describe('what a start would give', () => {
  const looks = () => rig.rest.look.value

  it('is asked for with the choice, with the focus and after a session, and never while one is on', async () => {
    await open()
    expect([rig.describes(), looks()]).toEqual([['a_experiment.py'], { port: 'COM3', ports: rig.ports, canWrite: true }])
    rig.view.chosen = { kind: 'experiment', id: B }
    await rig.settle()
    await rig.focus()
    expect(rig.describes()).toEqual(['a_experiment.py', 'b_experiment.py', 'b_experiment.py'])
    await rig.runs(B)
    rig.view.chosen = { kind: 'experiment', id: A }
    await rig.focus()
    rig.library.experiments['a_experiment.py']!.version = 2
    await rig.focus()
    expect([rig.describes().length, rig.rest.isAsking.value]).toEqual([3, false])
    await rig.ends()
    expect(rig.describes()).toEqual(['a_experiment.py', 'b_experiment.py', 'b_experiment.py', 'a_experiment.py'])
  })

  it.each([['begins', 'starting'], ['is no longer heard of', 'lost']])('is not asked for while a session %s', async (_, state) => {
    await open()
    await rig.runs(B, state === 'starting' ? { state } : {})
    if (state === 'lost') await vi.advanceTimersByTimeAsync(10_000) // no status comes any more
    const asked = rig.describes().length
    rig.view.chosen = { kind: 'experiment', id: A }
    await rig.focus()
    expect([rig.control.store.state, rig.describes().length]).toEqual([state, asked])
  })

  it('is asked for only of an experiment, and is on its way only until it is there', async () => {
    await open()
    expect(rig.rest.isAsking.value).toBe(false)
    rig.view.chosen = { kind: 'maze', id: 'Z' }
    await rig.settle()
    expect([rig.rest.isAsking.value, rig.describes()]).toEqual([false, ['a_experiment.py']])
  })

  it('stays on the page while it is asked for again, and is not known of another file or another version', async () => {
    await open()
    const seen: unknown[] = [], { description } = rig.rest.described.value!
    rig.backend.onAsk = ({ answer }) => { seen.push(rig.rest.described.value!.description === description); answer('description', { ...description, port: 'COM9' }) }
    await rig.focus()
    expect([seen, rig.rest.described.value!.description!.port]).toEqual([[true], 'COM9'])
    rig.backend.onAsk = () => {}
    rig.library.experiments['a_experiment.py']!.version = 2
    await rig.focus()
    expect([rig.rest.described.value, rig.rest.isAsking.value]).toEqual([null, true])
  })

  it('does not hold on to ports of which Windows says nothing any more, nor to a question that broke off', async () => {
    await open()
    expect(looks()!.ports).not.toBeNull()
    rig.says['a_experiment.py'] = { ports: null, warnings: ['Windows has not said within 3 s which ports it has'] }
    await rig.focus()
    expect([looks()!.ports, rig.control.voice.value.text]).toEqual([null, 'Can run'])
    // The backend dies with the question
    rig.backend.onAsk = () => rig.backend.breakOff()
    rig.library.experiments['a_experiment.py']!.version = 2
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(300)
    expect(rig.rest.chosen.value!.problem).toBe('')
  })

  it('is asked for once more when the file turns out to be another one after the question', async () => {
    await open()
    const { getLibrary } = window.electron!
    window.electron!.getLibrary = async () => { await new Promise(resolve => setTimeout(resolve, 400)); return getLibrary!() }
    rig.library.experiments['a_experiment.py']!.version = 2
    await rig.focus()
    expect([rig.describes(), rig.rest.described.value?.why]).toEqual([['a_experiment.py', 'a_experiment.py', 'a_experiment.py'], ''])
  })

  it('is not taken from a refusal that is only for the session that has begun meanwhile', async () => {
    await open()
    let refuse = () => {}
    rig.backend.onAsk = ({ answer }) => { refuse = () => answer('describe_error', { error: 'A session is running, and that comes first' }) }
    window.dispatchEvent(new Event('focus'))
    await vi.advanceTimersByTimeAsync(200)
    await rig.runs(A)
    refuse()
    await rig.settle()
    expect(rig.rest.chosen.value!.problem).toBe('')
  })

  it('is not asked for of what somebody passes on the way along the list', async () => {
    await open()
    for (const id of [B, A, B, A, B]) {
      rig.view.chosen = { kind: 'experiment', id }
      await vi.advanceTimersByTimeAsync(10)
    }
    await rig.settle()
    expect(rig.describes().length).toBeLessThan(4)
    expect(rig.describes().at(-1)).toBe('b_experiment.py')
  })

  it('leaves the voice line as it was for a moment, but does not call another experiment ready for long', async () => {
    await open((pc) => { pc.experiments['d_experiment.py'] = { maze: 'S' } })
    rig.view.chosen = { kind: 'experiment', id: B }
    await rig.settle()
    rig.backend.onAsk = () => {}
    rig.view.chosen = { kind: 'experiment', id: `${OWN}d_experiment.py` }
    await vi.advanceTimersByTimeAsync(200)
    expect([looks()?.port, rig.rest.described.value]).toEqual(['COM3', null])
    await vi.advanceTimersByTimeAsync(300)
    expect([looks(), rig.control.voice.value.text]).toEqual([null, 'Looking at the rig'])
  })

  it('says whether the data can be written: as the backend has tried it, else by what Windows says of the disk', async () => {
    const folder = { path: 'D:\\V', isThere: true, canWrite: null, freeBytes: 1e9 }
    await open()
    for (const [says, can] of [
      [folder, true], [{ ...folder, isThere: false }, true], [{ ...folder, isThere: false, freeBytes: null }, false], [{ ...folder, path: null, isThere: null, freeBytes: null }, null],
      [{ ...folder, canWrite: false }, false], [{ ...folder, canWrite: true, isThere: false }, true]
    ] as const) {
      rig.says['a_experiment.py'] = { folder: says }
      await rig.focus()
      expect(looks()?.canWrite, JSON.stringify(says)).toBe(can)
    }
  })

  it('does not say that nothing can be written if Windows does not say whether the folder is there', async () => {
    make()
    rig.says['a_experiment.py'] = { folder: { path: 'D:\\V', isThere: null, canWrite: null, freeBytes: null } }
    await rig.open()
    expect(looks()?.canWrite).toBeNull()
  })

  it('notices a cable that comes out, and that it is in again, while nobody touches the window', async () => {
    await open()
    const says = async () => { await vi.advanceTimersByTimeAsync(3500); return rig.control.voice.value.text }, cable = rig.ports
    rig.ports = [{ name: 'COM1', description: 'Communications Port' }]
    expect([await says(), looks()!.ports!.length]).toEqual(['COM3 is not there', 1])
    rig.ports = cable
    expect(await says()).toBe('Ready')
    expect(rig.describes().filter(Boolean)).toEqual(['a_experiment.py']) // it looks for the ports only: the file does not run each time
    // An older backend knows no such question, and what the last answer said of the ports stays
    rig.backend.onAsk = ({ answer }) => answer('describe_error', { error: 'filename is missing' })
    expect([await says(), looks()!.ports]).toEqual(['Ready', cable])
  })

  it('does not look for ports while a session is on, nobody sees the window, or no port is on the page', async () => {
    await open()
    const looksIn = async (ms: number) => { const asked = rig.describes().length; await vi.advanceTimersByTimeAsync(ms); return rig.describes().length > asked }
    expect(await looksIn(3500)).toBe(true)
    await rig.runs(A)
    expect(await looksIn(30_000)).toBe(false)
    await rig.ends()
    await rig.control.close()
    expect(await looksIn(3500)).toBe(true)
    Object.assign(document, { hidden: true })
    expect(await looksIn(30_000)).toBe(false)
    Object.assign(document, { hidden: false })
    rig.view.chosen = { kind: 'maze', id: 'Z' }
    await rig.settle()
    expect(await looksIn(30_000)).toBe(false)
  })

  it('tells what the backend does not know of the file beside the problems of its maze', async () => {
    make(pc => pc.ship('S', maze('S', { objects: [sign('a.png')] })))
    rig.says['a_experiment.py'] = { warnings: ['a_experiment.py decides PORT in its code, so nobody can say that before a start'] }
    await rig.open()
    expect(rig.rest.problems.value.map(({ severity, pointer }) => [severity, pointer])).toEqual([['error', '/objects/5/material/map'], ['warning', 'a_experiment.py']])
    expect(rig.rest.counts.value.problems).toBe(2)
  })

  it('leaves out of these problems what the experiment takes care of: that an animal can fall', async () => {
    const { objects } = maze('S')
    await open((pc) => {
      pc.ship('S', { ...maze('S'), objects: objects.slice(0, 1) })
      pc.experiments['a_experiment.py']!.isFalling = true
    })
    const falls = () => rig.rest.problems.value.filter(({ message }) => message.includes('FallingHallwayExperiment')).length
    expect(falls()).toBe(0)
    rig.view.chosen = { kind: 'experiment', id: B }
    expect(falls()).toBe(1)
  })

  it('is asked for no more when the window has gone, nor are the files read', async () => {
    await open()
    const asked = [rig.describes().length, rig.library.count('getLibrary')]
    rig.leave()
    await rig.focus()
    await vi.advanceTimersByTimeAsync(10_000)
    expect([rig.describes().length, rig.library.count('getLibrary'), vi.getTimerCount()]).toEqual([...asked, rig.timers])
  })
})

describe('the settings of a start', () => {
  const given = () => rig.library.asked.filter(([what]) => what === 'openScene').map(([, id, scene]) => [id, scene.rehearsal, scene.settings])
  const settings = (id = A) => rig.rest.startOf(id, false)!.settings.map(({ value }) => value)

  it('are those of the file, unless somebody has asked for others, and those for one session only', async () => {
    await open()
    const start_ = vi.spyOn(rig.store, 'start')
    expect(settings()).toEqual([70, 70])
    rig.view.startWith[A] = { WATER_DURATION_MS: 40, TRIAL_END_Y: 70, GONE: 5 }
    expect([settings(), settings(B)]).toEqual([[40, 70], []])
    // A rehearsal does not use them up
    await start(A, true)
    await rig.runs(A, { rehearsal: true })
    await rig.ends()
    rig.rest.atRest()
    expect(settings()).toEqual([40, 70])
    await start(A)
    expect(start_.mock.calls.at(-1)).toEqual([A, { rehearsal: false, settings: { WATER_DURATION_MS: 40 } }])
    expect(settings()).toEqual([40, 70]) // it can still fail
    rig.rest.atRest()
    expect(settings()).toEqual([40, 70])
    await start(A)
    await rig.runs(A)
    await rig.ends()
    rig.rest.atRest() // it has gone from the page
    expect(settings()).toEqual([70, 70])
    rig.view.startWith[A] = { WATER_DURATION_MS: 40 }
    rig.rest.atRest() // nothing has run since
    expect(settings()).toEqual([40, 70])
    delete rig.view.startWith[A]
    await start(A)
    expect(start_.mock.calls.at(-1)).toEqual([A, { rehearsal: false }])
    expect(given().map(([id]) => id)).toEqual([A, A, A, A])
  })

  it('are the same when a session is run again after its end, unless somebody has edited the file since', async () => {
    await open()
    const start_ = vi.spyOn(rig.store, 'start'), asked = () => (start_.mock.lastCall![1] as { settings?: object }).settings
    const run = async (what: () => Promise<unknown>) => { goWithout(); void what(); await rig.settle(); await rig.runs(A, { sessionId: `s${start_.mock.calls.length}` }); await rig.ends() }
    rig.view.chosen = { kind: 'experiment', id: A }
    rig.view.startWith[A] = { WATER_DURATION_MS: 40 }
    await run(rig.control.run)
    for (let i = 0; i < 2; i++) {
      await run(rig.control.again)
      expect(asked()).toEqual({ WATER_DURATION_MS: 40 })
    }
    rig.library.experiments['a_experiment.py']!.version = 2
    await rig.focus()
    for (let i = 0; i < 2; i++) {
      await run(rig.control.again)
      expect(asked()).toBeUndefined()
    }
    // Nor do they wait for the next time when another one is run after it: also one of the same file in another maze
    const { id } = await rig.store.pair('Z', 'a_experiment.py')
    for (const other of [B, id]) {
      rig.view.startWith[A] = { WATER_DURATION_MS: 40 }
      await run(rig.control.again)
      expect(settings(A)).toEqual([40, 70])
      await start(other)
      expect(settings(A)).toEqual([70, 70])
      await start(A)
    }
  })

  it('wait on as long as nothing has run with them: after a start that has failed, and after an edit of the file', async () => {
    await open()
    rig.view.startWith[A] = { WATER_DURATION_MS: 40 }
    await start(A)
    await rig.runs(A)
    await rig.ends()
    await start(A) // once more, and that fails
    rig.rest.atRest()
    expect(settings()).toEqual([40, 70])
    rig.library.experiments['a_experiment.py']!.version = 2
    await rig.focus()
    expect(settings()).toEqual([40, 70])
  })

  it('of one experiment are not touched by what is edited in another', async () => {
    await open()
    await start(A)
    await rig.runs(A)
    await rig.ends()
    rig.view.chosen = { kind: 'experiment', id: B }
    await rig.settle()
    rig.view.startWith[B] = { WATER_DURATION_MS: 40 }
    expect(settings(B)).toEqual([40, 70])
  })

  it('are handed on also if the file has just been edited, and nobody knows yet what it takes', async () => {
    await open()
    const start_ = vi.spyOn(rig.store, 'start')
    rig.view.startWith[A] = { WATER_DURATION_MS: 40 }
    rig.backend.onAsk = () => {}
    rig.library.experiments['a_experiment.py']!.version = 2
    await rig.focus()
    expect(rig.rest.described.value).toBeNull()
    await start(A)
    expect(start_.mock.calls.at(-1)).toEqual([A, { rehearsal: false, settings: { WATER_DURATION_MS: 40 } }])
  })

  it('are never those that the experiment does not take any more', async () => {
    await open()
    rig.view.startWith[A] = { WATER_DURATION_MS: 400, TRIAL_END_Y: 10 }
    expect(settings()).toEqual([70, 70])
  })
})

describe('what runs', () => {
  it.each(['starting', 'running'] as const)('is found in the list by the window of the stimulus, and not by the maze that the experiment names (%s)', async (state) => {
    await open()
    const { id } = await rig.store.pair('Z', 'a_experiment.py')
    expect(rig.rest.startOf(id, true)).toMatchObject({ entry: id, experiment: 'a_experiment.py', maze: 'Z', rehearsal: true })
    await rig.runs(id, { state })
    const status = rig.control.store.status!
    expect([status.maze, rig.rest.entryOf(status), rig.control.entry.value]).toEqual(['Hallway04', id, id])
    // Also when its window has gone: Run again takes the same one
    await rig.ends()
    expect(rig.rest.entryOf(status)).toBe(id)
  })

  it.each(['starting', 'running'] as const)('is what stands on a page that is loaded again meanwhile, and nothing comes next that nobody has chosen (%s)', async (state) => {
    make((pc) => { pc.sessions = [record('a')] })
    rig.library.shown = { id: B, experimentFile: 'b_experiment.py', rehearsal: false }
    rig.backend.begin({ experiment: 'b_experiment.py', maze: 'S', state })
    await rig.open()
    expect([name(), rig.control.next.value, rig.control.entry.value]).toEqual(['b', null, B])
    await rig.ends()
    expect(name()).toBe('b')
    // Nor if nobody knows which one it is
    await rig.store.pair('Z', 'b_experiment.py')
    rig.end()
    make((pc) => { pc.sessions = [record('a')]; pc.scenes = rig.library.scenes; pc.files = rig.library.files })
    rig.backend.begin({ experiment: 'b_experiment.py', maze: 'S' })
    await rig.open()
    expect([rig.rest.chosen.value, rig.control.next.value]).toEqual([null, null])
  })

  it('is not taken for what another window of a stimulus shows', async () => {
    await open()
    const { id } = await rig.store.pair('Z', 'b_experiment.py')
    rig.library.shown = { id, experimentFile: 'b_experiment.py', rehearsal: false }
    rig.backend.begin({ experiment: 'a_experiment.py', maze: 'S' })
    await rig.settle()
    expect(rig.rest.entryOf(rig.control.store.status!)).toBe(A)
  })

  it('is known from its record, and else only if nothing else can be meant', async () => {
    await open((pc) => { pc.sessions = [record('b', { sessionId: 'known', entry: 'somewhere' })] })
    expect(rig.rest.entryOf({ sessionId: 'known', experiment: 'a_experiment.py', maze: 'S' })).toBe('somewhere')
    expect(rig.rest.entryOf({ sessionId: 'x', experiment: 'a_experiment.py', maze: 'S' })).toBe(A)
    expect(rig.rest.entryOf({ sessionId: 'x', experiment: 'a_experiment.py', maze: 'Z' })).toBeNull()
    await rig.store.pair('Z', 'a_experiment.py')
    expect(rig.rest.entryOf({ sessionId: 'x', experiment: 'a_experiment.py', maze: 'S' })).toBeNull()
  })

  it('gets a mark in its record when something went wrong, and none if nothing did', async () => {
    await open()
    await rig.runs(A)
    await rig.ends({ endedBy: 'window' })
    expect(rig.store.records[0]).toMatchObject({ entry: A, mark: { tone: 'bad', text: 'ended by itself' }, endedBy: 'window' })
    await rig.runs(A, { sessionId: 'second' })
    await rig.ends()
    expect(rig.store.records[0]).toMatchObject({ sessionId: 'second', mark: null, endedBy: 'operator' })
    // The program ends with its window, and waits for it: by then the end has to be on the disk
    const file = vi.spyOn(rig.rest, 'file'), onDisk: unknown[] = []
    await rig.runs(A, { sessionId: 'third' })
    rig.backend.say({ state: 'ended', endedAt: Date.now(), endedBy: 'operator' })
    await vi.waitFor(() => expect(file).toHaveBeenCalled())
    await file.mock.results[0]!.value.then(() => onDisk.push(...structuredClone(rig.library.sessions.slice(0, 1))))
    expect(onDisk).toMatchObject([{ sessionId: 'third', sawEnd: true }])
  })
})

describe('the animal of a session of v0.3', () => {
  const M12 = { id: 'm12', sex: 'female', weight_g: 24.3 }
  const says = () => rig.control.voice.value.text, message = () => rig.control.message.value
  const { type } = { type: (name: string, text: string) => rig.rest.animal.type([rig.rest.animal.name, ...rig.rest.animal.others].find(field => field.name === name)!, text) }
  /** What the main process was given of it, with each window that was to open */
  const given = () => rig.library.asked.filter(([what]) => what === 'openScene').map(([, id, scene]) => [id, scene] as const), subjects = () => given().map(([, scene]) => (scene as { subject?: unknown }).subject)
  async function openAndAsk(lay?: Parameters<typeof make>[0]): Promise<void> {
    make(lay)
    await rig.open()
    rig.animals = [{ subject: M12, ranAt: Date.now() }]
    await rig.rest.animal.read()
    rig.view.chosen = { kind: 'experiment', id: A }
    await rig.settle()
  }
  const run = async (rehearsal = false) => { void rig.control.run(rehearsal); await rig.settle() }
  /** The backend has heard of the start, and nothing runs yet */
  async function begins(sessionId: string, maze: string | null = 'S'): Promise<void> {
    const { send } = rig.backend
    rig.backend.send = () => {} // for it would tell that it runs
    rig.backend.begin()
    Object.assign(rig.backend, { send, events: [], status: { ...rig.backend.status!, sessionId, experiment: 'a_experiment.py', maze, state: 'starting', steps: [] } })
    rig.backend.say()
    await rig.settle()
  }

  it('is asked for before a session, and never before a rehearsal', async () => {
    await openAndAsk()
    expect(says()).toBe('Which animal?')
    await run()
    expect([message(), given()]).toEqual(['First say which animal it is, or that it is to run without one.', []])
    type('id', 'm13')
    type('weight_g', '24x')
    await run()
    expect([says(), message(), given()]).toEqual(['Check the animal', 'Weight: it is no number.', []])
    rig.rest.animal.clear()
    await run(true)
    expect([subjects(), rig.control.session.value!.status.animal]).toEqual([[undefined], undefined])
    // Nor does one get what somebody has typed for the next session, or use it up
    await rig.runs(A, { rehearsal: true })
    await rig.ends()
    type('id', 'm13')
    await rig.control.again()
    await rig.settle()
    await rig.runs(A, { rehearsal: true })
    expect([subjects(), rig.rest.animal.typed.values.id]).toEqual([[undefined, undefined], 'm13'])
  })

  it('goes with the start as it stands there, stands on the page and in the record, and nothing of it is left for the next one', async () => {
    await openAndAsk()
    rig.rest.animal.choose(rig.rest.animal.known.value[0]!)
    expect(says()).toBe('Ready')
    await run()
    expect(subjects()).toEqual([M12])
    // Before the backend knows anything of it, too
    expect([rig.control.session.value!.state, rig.control.session.value!.status.animal]).toEqual(['starting', 'm12'])
    await rig.runs(A)
    expect([rig.control.session.value!.status.animal, rig.rest.animal.typed.values]).toEqual(['m12', {}])
    await rig.ends()
    expect(rig.store.records[0]).toMatchObject({ animal: 'm12', entry: A })
    await rig.control.again()
    expect([rig.control.session.value, message(), given().length]).toEqual([null, 'First say which animal it is, or that it is to run without one.', 1])
    expect(rig.rest.entry.value!.lastRun).toMatchObject({ animal: 'm12' })
  })

  it('stays as long as nothing has run with it: after a start that has failed, or that was given up', async () => {
    await openAndAsk()
    rig.rest.animal.choose(rig.rest.animal.known.value[0]!)
    await run()
    await begins('first', null)
    rig.backend.say({ state: 'failed', error: "could not open port 'COM3'" })
    await rig.settle()
    expect([rig.control.session.value!.state, rig.control.session.value!.status.animal, rig.rest.animal.typed.values.id]).toEqual(['failed', 'm12', 'm12'])
    rig.library.shown = null
    await rig.control.again()
    await rig.settle()
    expect(subjects()).toEqual([M12, M12])
    // Its window closes while it starts: the backend tells of an end, and there is no file
    await begins('second')
    await rig.control.cancel()
    await rig.ends()
    expect(rig.rest.animal.typed.values.id).toBe('m12')
  })

  it('is let go also if a window that hung has heard only of the end', async () => {
    await openAndAsk()
    rig.rest.animal.choose(rig.rest.animal.known.value[0]!)
    await run()
    await begins('short')
    await rig.ends({ dataFile: 'D:\\three-maze-data\\a.txt' })
    expect(rig.rest.animal.typed.values).toEqual({})
    // And if nothing was heard for so long that the start counted as lost
    rig.rest.animal.choose(rig.rest.animal.known.value[0]!)
    await run()
    await begins('lost for a while')
    await vi.advanceTimersByTimeAsync(3000)
    expect(rig.control.store.state).toBe('lost')
    await rig.ends({ dataFile: 'D:\\three-maze-data\\a.txt' })
    expect(rig.rest.animal.typed.values).toEqual({})
  })

  it('is not asked for by an experiment that cannot run: that says why', async () => {
    await openAndAsk()
    rig.view.chosen = { kind: 'experiment', id: C }
    await run()
    expect([rig.control.session.value!.state, rig.control.session.value!.error]).toEqual(['failed', 'There is no maze Gone. Import it, or put it into the folder of the mazes.'])
  })

  it('is asked for also if somebody has mended the experiment a moment ago, and nobody knew it yet at the press', async () => {
    await openAndAsk((pc) => { pc.experiments['a_experiment.py']!.problem = 'The file cannot be read' })
    await run()
    expect([rig.control.session.value!.error, given()]).toEqual(['The file cannot be read', []])
    delete rig.library.experiments['a_experiment.py']!.problem
    rig.library.experiments['a_experiment.py']!.version = 2
    // The press on Try again is what gives the window the focus: it reads the files while the start is on its way
    window.dispatchEvent(new Event('focus'))
    await Promise.all([rig.control.again(), rig.settle()])
    expect([rig.control.session.value!.error, given()]).toEqual(['First say which animal it is, or that it is to run without one.', []])
    await rig.control.again()
    expect([rig.control.session.value, says(), given()]).toEqual([null, 'Which animal?', []])
  })

  it('can be none, which the start does not hide', async () => {
    await openAndAsk()
    rig.rest.animal.goWithout()
    await run()
    await rig.runs(A)
    await rig.ends()
    expect([subjects(), rig.store.records[0]!.animal]).toEqual([[undefined], null])
  })
})

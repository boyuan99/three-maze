// The words in the four cells before a start (src/control/rest/cells.ts): what the experiment's file says, what speaks against it, and what nobody
// knows, for which no figure is made up. A start that is refused by the backend, or water that nobody meant, would begin here.
import { describe, expect, it } from 'vitest'
import type { Maze } from '../../../src/console/entries.ts'
import type { SessionRecord } from '../../../src/console/records.ts'
import { ballCell, dataCell, endedWith, isShort, lastFileIn, mazeCells, otherThan, settingsOf, stimulusCell, waterCell } from '../../../src/control/rest/cells.ts'
import type { Before } from '../../../src/control/rest/cells.ts'
import { box, maze as sampleMaze } from '../console/sampleMazes.ts'
import { described, END, REWARD, screen } from './restSamples.ts'

const NOW = new Date(2026, 11, 24, 21, 30).getTime(), FILE = 'D:\\three-maze-data\\a-1.txt'
const record = (more: Partial<SessionRecord> = {}) => ({ sessionId: 's1', isRehearsal: false, startedAt: NOW - 3_600_000, hadValve: true, port: 'COM7', settings: [{ ...REWARD }, { ...END }], dataFile: FILE, ...more }) as SessionRecord
const said = (more: object = {}) => ({ description: described('a_experiment.py', more), why: '' })
const before = (more: Partial<Before> = {}): Before => ({
  described: said(), ports: [{ name: 'COM3', description: 'USB Serial Device (COM3)' }], isAway: false, monitor: '', records: [record()], lastRun: record(), startWith: {}, tries: null, waterShutAt: null, valveOpen: false, now: NOW, ...more
})

describe('the ball', () => {
  const ball = (more: Partial<Before> = {}) => ballCell(before(more))

  it('is on the port that the file names, if Windows has it', () => {
    expect(ball()).toEqual({ value: 'COM3', more: 'Windows has it: USB Serial Device.', act: { run: 'monitor', label: 'Open the serial monitor' } })
    expect(ball({ ports: [{ name: 'COM3', description: 'n/a' }] }).more).toBe('Windows has it: a serial port.')
    expect(ball({ ports: [{ name: 'COM1', description: 'Communications Port' }] })).toMatchObject({ value: 'COM3 is not there', tone: 'warned', more: 'Windows has COM1 (Communications Port). Is the cable in?' })
    expect(ball({ ports: [] }).more).toBe('Windows has no serial port. Is the cable in?')
  })

  it('says what nobody knows, and does not say that a port is there or not', () => {
    expect(ball({ ports: null })).toEqual({ value: 'COM3', more: 'Windows has not said which ports it has.', act: { run: 'monitor', label: 'Open the serial monitor' } })
    expect(ball({ described: said({ port: null }) })).toEqual({ value: null, tone: 'waits', more: 'the experiment\u2019s file does not say which port: it shows at the start' })
    expect(ball({ described: null })).toEqual({ value: null, tone: 'waits', more: '' })
    expect(ball({ described: { description: null, why: 'A mistake' } })).toEqual({ value: null, tone: 'waits', more: '' })
    expect([ball({ isAway: true, described: null }), ball({ isAway: true })].map(({ value, tone }) => [value, tone])).toEqual([['COM7', 'waits'], ['COM3', 'waits']])
  })

  it('tells who has the port: the serial monitor, or another program at the last start', () => {
    expect(ball({ monitor: 'COM3' })).toEqual({ value: 'COM3', tone: 'warned', more: 'The serial monitor has it; Run closes it there' })
    expect(ball({ monitor: 'COM4' }).tone).toBeUndefined()
    const tries = { error: 'could not open port \'COM3\': PermissionError(13, \'Access is denied.\', None, 5)', at: NOW - 60_000, count: 1 }
    expect(ball({ tries })).toMatchObject({ value: 'COM3', tone: 'warned', more: 'was in use at 21:29.', act: { run: 'monitor' } })
    // Of another port that says nothing, nor another failure
    expect([ball({ tries: { ...tries, error: tries.error.replaceAll('COM3', 'COM9') } }).tone, ball({ tries: { ...tries, error: 'NameError' } }).tone]).toEqual([undefined, undefined])
  })
})

describe('the water', () => {
  const water = (more: Partial<Before> = {}) => waterCell(before(more))

  it('is what the file says, with what the valve did last on this rig', () => {
    expect(water()).toEqual({ value: '70 ms', aside: 'Dev1/ao0', more: 'a reward, from the experiment\u2019s file. The valve answered in the last session. Trial ends at 70 cm' })
    expect(water({ described: said({ settings: [], reward: { ms: 70, variable: true } }) }).more).toBe('a reward, or what its own rule gives, from the experiment\u2019s file. The valve answered in the last session')
    const valve = (records: SessionRecord[], lastRun: SessionRecord | null = null) => water({ records, lastRun, described: said({ settings: [] }) }).more.split('file. ')[1]
    expect([valve([]), valve([record({ hadValve: false })], record()), valve([record({ sessionId: 's2' })], record()), valve([record({ isRehearsal: true, hadValve: null }), record()], record())]).toEqual([
      'Whether the valve answers shows at the first start', 'No valve answered in the last session', 'The valve answered today 20:30', 'The valve answered in the last session'
    ])
    // The newest that tells it can be older than the last session, which was one of another experiment
    expect(valve([record({ sessionId: 's3', hadValve: null }), record({ sessionId: 's2', hadValve: false, startedAt: NOW - 86_400_000 })], record())).toBe('No valve answered yesterday 21:30')
  })

  it('offers the settings with which the last session ended, and never takes them by itself', () => {
    const lastRun = record({ settings: [{ ...REWARD, value: 30 }, { ...END, value: 60 }] }), settings = [REWARD, END]
    expect(water({ lastRun })).toMatchObject({ value: '70 ms', other: 'The last session ended with 30 ms, trial ends at 60 cm.', act: { run: 'start-last', label: 'Start with that' } })
    expect(water({ lastRun, startWith: { WATER_DURATION_MS: 30, TRIAL_END_Y: 60 } })).toEqual({
      value: '30 ms', aside: 'Dev1/ao0', more: 'a reward, as the last session ended; the file has 70 ms, trial ends at 70 cm.', act: { run: 'start-file', label: 'Start as in the file' }
    })
    // What the file has anyway, or does not take any more, is nothing that somebody wants otherwise
    expect(water({ startWith: { WATER_DURATION_MS: 70, TRIAL_END_Y: 95 } })).toEqual(water())
    // Another trial end alone leaves the reward
    expect(water({ lastRun, startWith: { TRIAL_END_Y: 60 } })).toMatchObject({ value: '70 ms', more: expect.stringContaining('the file has trial ends at 70 cm') })
    // Not what the file has by now, or does not take any more: with that the backend would refuse the start
    expect(otherThan(settings, endedWith(lastRun))).toEqual({ WATER_DURATION_MS: 30, TRIAL_END_Y: 60 })
    expect(otherThan(settings, { WATER_DURATION_MS: 70, TRIAL_END_Y: 95, GONE: 3 })).toEqual({})
    expect(otherThan(settings, { WATER_DURATION_MS: 29 })).toEqual({})
    expect(endedWith(null)).toEqual({})
  })

  it('that somebody has shut off stands before that, and a valve that may be open before all', () => {
    const shut = water({ waterShutAt: NOW - 26 * 60_000 }), open = water({ waterShutAt: NOW, valveOpen: true })
    expect(shut).toMatchObject({ value: '70 ms', tone: 'warned', more: 'Somebody has shut it off by hand at 21:04, because the valve may be open.', act: { run: 'water-on', label: 'I have turned it on again' } })
    expect([open.tone, open.more, open.act]).toEqual(['bad', 'The valve may be open: the last session could not close it', undefined])
    // Also before the file is known, or when nobody can read it
    for (const described_ of [null, { description: null, why: 'A mistake' }]) expect(water({ waterShutAt: NOW, described: described_ })).toMatchObject({ value: null, tone: 'warned', act: { run: 'water-on' } })
    expect(water({ waterShutAt: NOW - 86_400_000 }).more).toContain('by hand yesterday 21:30,')
  })

  it('does not come with a value with which the valve stays closed', () => {
    const words = 'WATER_DURATION_MS is 400. Above MAX_REWARD_MS, 300 ms, the valve stays closed'
    expect(water({ described: said({ reward: { ms: 400, variable: false }, warnings: ['Something else', words] }) })).toMatchObject({ value: '400 ms', tone: 'warned', more: words })
    expect(water({ described: said({ reward: { ms: null, variable: false }, settings: [{ ...REWARD, value: null }] }) })).toEqual({ value: null, aside: 'Dev1/ao0', more: 'the experiment\u2019s file does not say how much' })
    expect(water({ described: null, isAway: true })).toEqual({ value: null, tone: 'waits', more: 'nobody can read the experiment\u2019s file without the backend' })
    // Nor is the backend blamed for a mistake in the file, or for an answer that is on its way
    expect([{ described: null }, { described: { description: null, why: 'A mistake' }, isAway: true }].map(more => water(more).more)).toEqual(['', ''])
  })

  it('has a setting without a unit as it is', () => {
    const settings = [REWARD, { name: 'PROBES', label: 'Probes', unit: '', min: 0, max: 9, value: 3 }]
    expect(water({ described: said({ settings }) }).more).toBe('a reward, from the experiment\u2019s file. The valve answered in the last session. Probes 3')
  })

  it('leaves out a setting whose value nobody knows', () => {
    expect(settingsOf(described('a', { settings: [REWARD, { ...END, value: null }] })).map(({ name }) => name)).toEqual(['WATER_DURATION_MS'])
    expect(settingsOf(null)).toEqual([])
  })
})

describe('the data', () => {
  const data = (folder: object = {}, more: Partial<Before> = {}) => dataCell(before({ described: said({ folder: { path: 'D:\\three-maze-data', isThere: true, freeBytes: 512e9, ...folder } }), ...more }))

  it('have their folder, how much room there is, and the last file', () => {
    expect(data()).toEqual({ value: 'D:\\three-maze-data', aside: '512 GB free', more: 'the last file is ', file: 'a-1.txt' })
    expect([data({ freeBytes: 2.44e12 }), data({ freeBytes: 300e6 })].map(({ aside }) => aside)).toEqual(['2.4 TB free', '300 MB free'])
    expect(data({}, { records: [] }).more).toBe('there is no file of a session in it yet')
    expect(data({ isThere: false }, { records: [] }).more).toBe('it is not there yet: the start makes it')
    // Windows may not say anything of it
    expect(data({ isThere: null, freeBytes: null })).toEqual({ value: 'D:\\three-maze-data', aside: '', more: 'the last file is ', file: 'a-1.txt' })
  })

  it('warn of a folder that takes no file, and of a disk that is nearly full', () => {
    for (const folder of [{ canWrite: false }, { isThere: false, freeBytes: null }]) expect(data(folder)).toEqual({ value: 'D:\\three-maze-data', tone: 'warned', more: 'It cannot be written to. Is the disk there, and not full?' })
    expect(data({ freeBytes: 20e6 })).toEqual({ value: 'D:\\three-maze-data', tone: 'warned', more: 'Only 20 MB are free on its disk.' })
    // A rig is not simply ready then, nor with a reward with which the valve stays closed
    const short = (more: object) => isShort(described('a_experiment.py', more)), folder = (freeBytes: number | null) => ({ folder: { path: 'D:\\V', isThere: true, freeBytes } })
    expect([folder(20e6), folder(60e6), folder(null), { warnings: ['Above MAX_REWARD_MS, 300 ms, the valve stays closed'] }, { warnings: ['Something else'] }].map(short)).toEqual([true, false, false, true, false])
    expect([isShort(null), isShort(undefined)]).toEqual([false, false])
  })

  it('are known without the backend by the last session only', () => {
    expect(dataCell(before({ described: null, isAway: true }))).toEqual({ value: 'D:\\three-maze-data', more: 'the last file is ', file: 'a-1.txt' })
    expect(dataCell(before({ described: null, isAway: true, records: [] })).value).toBeNull()
    expect(data({ path: null, isThere: null, freeBytes: null })).toEqual({ value: null, tone: 'waits', more: 'the experiment\u2019s file does not say which folder: it shows at the start' })
  })

  it('of a rehearsal, or of another folder, are not the last ones', () => {
    const all = [record({ dataFile: 'D:\\three-maze-data\\rehearsals\\r.txt', isRehearsal: true }), record({ dataFile: 'E:\\Other\\b.txt' }), record({ dataFile: null }), record()]
    expect([lastFileIn(all), lastFileIn(all, 'd:\\three-maze-data\\'), lastFileIn(all, 'F:\\')]).toEqual(['E:\\Other\\b.txt', FILE, ''])
  })
})

describe('the stimulus', () => {
  const how = { number: 2, where: 'left of this one', count: 2 }

  it('opens on a screen that is told by where it stands', () => {
    expect(stimulusCell(screen(2, -1920), how)).toEqual({ value: 'Screen 2', more: 'LG, left of this one, 60 Hz' })
    expect(stimulusCell(null, how).value).toBeNull()
  })

  it('warns if it will cover this window, or runs at a rate at which the maze is wrong', () => {
    expect(stimulusCell(screen(1, 0, { isOwn: true }), { ...how, count: 1 })).toMatchObject({ tone: 'warned', more: expect.stringMatching(/^The only one:/) })
    expect(stimulusCell(screen(1, 0, { isOwn: true }), how)).toMatchObject({ tone: 'warned', more: expect.stringMatching(/^This window is on it:/) })
    expect(stimulusCell(screen(2, 0, { displayFrequency: 144 }), how)).toMatchObject({ tone: 'warned', more: expect.stringContaining('runs at 144 Hz') })
    // 59.94 is written as 59 or 60, and 0 means that Windows does not know it
    expect([50, 59, 59.94, 60, 61, 62].map(displayFrequency => stimulusCell(screen(2, 0, { displayFrequency }), how).tone)).toEqual(['warned', undefined, undefined, undefined, undefined, 'warned'])
    expect(stimulusCell(screen(2, 0, { displayFrequency: 0, name: '' }), how)).toEqual({ value: 'Screen 2', more: 'It, left of this one' })
  })
})

it('a maze without an experiment tells what its file holds', () => {
  const cells = (more: Partial<Maze> = {}) => mazeCells({ name: 'T', floor: '40 \u00d7 60 cm', config: sampleMaze('T', { objects: [box('ball', [1, 2, 1], [0, 1, 0])] }), problems: [], problem: '', isImported: false, path: '', ...more } as Maze)
  expect(cells().map(({ value, more }) => [value, more])).toEqual([['40\u202f\u00d7\u202f60', 'walls up to 10 cm'], ['6', '1 floor, 4 walls, 1 other'], ['none', 'the file was read without one'], ['T.json', 'in public/mazes']])
  expect(cells({ config: { name: 'T', objects: [box('floor', [40, 1, 60], [0, -0.5, 0])] } as Maze['config'] })[0]!.more).toBe('open edges, no wall')
  // A ball hides what is behind it by its radius
  const balls = [1, 4].map(radius => ({ name: 'ball', geometry: { type: 'sphere', radius }, position: { x: 0, y: 0, z: 0 } }))
  expect(cells({ config: { name: 'T', objects: balls } as Maze['config'] }).slice(0, 2).map(({ more }) => more)).toEqual(['walls up to 4 cm', '1 wall, 1 other'])
  expect(cells({ problems: [{ severity: 'warning', pointer: '', message: 'x' }] })[2]).toEqual({ value: '1', tone: 'warned', more: '', act: { run: 'problems', label: 'Read them' } })
  expect(cells({ problems: null })[2]!.tone).toBe('waits')
  expect(cells({ problem: 'It cannot be read', config: null, problems: null, floor: '' }).map(({ value, tone, more }) => [value, tone, more])).toEqual([[null, undefined, ''], [null, undefined, ''], ['cannot be shown', 'bad', 'It cannot be read'], ['T.json', undefined, 'in public/mazes']])
  // The name of a file is not made up
  expect([cells({ isImported: true, path: 'D:\\mazes\\Own.json' })[3], cells({ isImported: true })[3]]).toEqual([{ value: 'Own.json', more: 'imported from D:\\mazes' }, { value: null, more: 'imported by hand; from where is not known' }])
})

// What the page says before a start of an experiment of v1 (src/control/rest/onRig.ts): the ball, the water and the data as the chosen rig file has
// them, what the animal would not get, and what speaks against a start.
import { describe, expect, it } from 'vitest'
import { voiceOf } from '../../../src/console/voice.ts'
import { flushedInWords } from '../../../src/control/rest/flush.ts'
import { ballOn, dataOn, isOdd, longestFlush, lookAt, sizesInWords, troubleOf, waterOn } from '../../../src/control/rest/onRig.ts'
import type { OnRig } from '../../../src/control/rest/onRig.ts'
import type { Flushed, Rig, RigWater } from '../../../src/electron.d.ts'
import { rigSaid } from './restSamples.ts'

const NOW = new Date(2026, 11, 25, 21, 30).getTime()
const COM5 = { name: 'COM5', description: 'USB Serial Device (COM5)' }
const before = (rig: Rig | null | undefined, more: Partial<OnRig> = {}): OnRig =>
  ({ rig, rewards: { sizes: [{ ms: 70 }], isOpen: false }, ports: [COM5], monitor: '', tries: null, valveOpen: false, waterShutAt: null, records: [], now: NOW, ...more })
const broken = { path: 'D:\\rigs\\a.json', name: 'a.json', isSimulated: false, devices: [], problems: ['/safety/reward: missing: a rig with a valve says how much water it may give.', '/motion/displayMode: missing.'] }

describe('the ball', () => {
  it('is that of the rig file, and whether its port is there Windows says', () => {
    expect(ballOn(before(rigSaid()))).toEqual({ value: 'COM5', more: 'Windows has it: USB Serial Device.', act: { run: 'monitor', label: 'Open the serial monitor' } })
    expect(ballOn(before(rigSaid(), { ports: [{ name: 'COM1' }] }))).toEqual({ value: 'COM5', tone: 'warned', more: 'It is not there. Windows has COM1. Is the cable in?' })
    expect(ballOn(before(rigSaid({ ball: 'something new' })))).toMatchObject({ value: 'something new', more: 'Whether it answers shows at the start.' })
  })

  it('that is only simulated is no ball', () => {
    expect(ballOn(before(rigSaid({ ball: 'simulated' })))).toMatchObject({ value: 'Simulated', tone: 'warned' })
  })

  it('nobody knows without a rig file, or with one that has a mistake, which is told', () => {
    expect(ballOn(before(undefined))).toEqual({ value: null, tone: 'waits', more: '' })
    expect(ballOn(before(null))).toEqual({ value: null, tone: 'warned', more: 'The rig file says which one it is.' })
    expect(ballOn(before(broken))).toEqual({ value: null, tone: 'bad', more: 'a.json cannot be used.', act: { run: 'problems', label: 'Read why' } })
  })
})

describe('the water', () => {
  const water = (sizes: Array<{ ms: number } | { ul: number }>, valve: Partial<RigWater> | null = {}, more: Partial<OnRig> = {}, isOpen = false) =>
    waterOn(before(rigSaid({ water: valve }), { rewards: { sizes, isOpen }, ...more }))
  const POINTS: RigWater['points'] = [[30, 1.5], [70, 4], [150, 9]]

  it('is what one reward is, with the limits of the rig and how many of them a session can have', () => {
    expect(water([{ ms: 70 }])).toEqual({ value: '70 ms', aside: 'Dev1/ao0', more: 'a reward. The rig allows 300\u00a0ms at once, 250\u00a0ms apart, 60\u00a0s a session: 857 of them.' })
    expect(water([{ ms: 40 }, { ms: 80 }]).more).toBe('a reward. The rig allows 300\u00a0ms at once, 250\u00a0ms apart, 60\u00a0s a session: 750 of the largest.')
    expect(water([{ ms: 30 }], {}, {}, true).more).toBe('a reward; the task works out more. The rig allows 300\u00a0ms at once, 250\u00a0ms apart, 60\u00a0s a session.')
    expect(water([]).more).toBe('The task gives none by itself. The rig allows 300\u00a0ms at once, 250\u00a0ms apart, 60\u00a0s a session.')
    expect(water([])).toMatchObject({ value: 'none' })
  })

  it('is told in both units where somebody has measured the valve', () => {
    expect(water([{ ms: 70 }], { points: POINTS, date: '2026-12-03' }).more).toMatch(/^a reward, 4 \u00b5l as of 2026-12-03\. The rig/)
    expect(water([{ ul: 4 }], { points: POINTS })).toMatchObject({ value: '4 \u00b5l', more: expect.stringMatching(/^a reward, 70 ms\. .*: 857 of them\.$/) })
    expect(water([{ ms: 20 }], { points: POINTS }).more).toMatch(/^a reward\. The rig/) // nobody has measured so short a pulse
  })

  it('that the rig would refuse is told before the start, with the reason', () => {
    const limits = (maxPulseMs: number, maxTotalMsPerSession = 60_000) => ({ limits: { maxPulseMs, minIntervalMs: 250, maxTotalMsPerSession } })
    const cases: Array<[Parameters<typeof water>, string]> = [
      [[[{ ms: 70 }], limits(60)], 'This rig allows 60 ms at once: the animal gets nothing.'],
      [[[{ ms: 70 }], limits(100, 50)], 'This rig allows 50 ms in a session: the animal gets nothing.'],
      [[[{ ul: 4 }]], 'Nobody has measured how much water this valve gives, and the experiment asks for it in \u00b5l: the animal gets nothing.'],
      [[[{ ul: 12 }], { points: POINTS }], 'This valve is measured from 1.5 to 9 \u00b5l only: the animal gets nothing.'],
      [[[{ ms: 0.0001 }]], 'No valve opens for so short a time: the animal gets nothing.'],
      [[[{ ms: 40 }, { ms: 70 }, { ms: 80 }], limits(60)], 'This rig allows 60 ms at once: the animal does not get those of 70 ms and 80 ms.']
    ]
    for (const [given, words] of cases) expect(water(...given)).toMatchObject({ tone: 'warned', more: words })
  })

  it('does not come from a rig without a valve, from a simulated one, or from one whose cable is out', () => {
    expect(water([{ ms: 70 }], null)).toMatchObject({ value: 'No valve', tone: 'warned', more: expect.stringContaining('the animal gets nothing') })
    expect(waterOn(before(rigSaid({ valve: 'simulated' })))).toMatchObject({ value: '70 ms', tone: 'warned', more: expect.stringContaining('the animal gets nothing') })
    const onPort = rigSaid({ valve: 'port COM6, profile v1' })
    expect(waterOn(before(onPort))).toMatchObject({ aside: 'COM6', tone: 'warned', more: 'The valve is on COM6, which is not there. Is its cable in?' })
    expect(waterOn(before(onPort, { ports: [COM5, { name: 'COM6' }] }))).not.toHaveProperty('tone')
    expect(waterOn(before(onPort, { ports: null }))).not.toHaveProperty('tone') // nobody can tell
  })

  it('of the last session comes before everything else', () => {
    for (const rig of [undefined, null, broken, rigSaid(), rigSaid({ water: null })]) {
      expect(waterOn(before(rig, { valveOpen: true }))).toMatchObject({ value: '70 ms', tone: 'bad', more: expect.stringMatching(/^The valve may be open/) })
      expect(waterOn(before(rig, { waterShutAt: NOW }))).toMatchObject({ tone: 'warned', act: { run: 'water-on' } })
    }
  })

  it('without a rig file is what the experiment asks for, and no more', () => {
    for (const rig of [undefined, null, broken]) expect(waterOn(before(rig))).toEqual({ value: '70 ms', tone: 'waits', more: 'a reward by the experiment; the rig file says which valve there is' })
    expect(waterOn(before(rigSaid(), { rewards: null }))).toEqual({ value: null, tone: 'waits', more: '' })
  })

  it('fills its line only where a real valve is there, may be flushed, and has its water', () => {
    const rig = rigSaid(), longest = (its: Rig | null | undefined, more: Partial<OnRig> = {}) => longestFlush(before(its, more)), allows = (flushMs: number | null) => ({ ...rig, water: { ...rig.water!, flushMs } })
    expect([longest(allows(1500)), longest(allows(null))]).toEqual([1500, null])
    expect([undefined, null, broken, rigSaid({ water: null }), { ...allows(1500), devices: rigSaid({ valve: 'simulated' }).devices }].map(its => longest(its))).toEqual([null, null, null, null, null])
    for (const more of [{ valveOpen: true }, { valveOpen: 'flush' }, { waterShutAt: NOW }] as const) expect(longest(allows(1500), more)).toBeNull()
    const onPort = { ...allows(1500), devices: rigSaid({ valve: 'port COM6, profile v1' }).devices }
    expect([longest(onPort), longest(onPort, { ports: [{ name: 'COM6' }] }), longest(onPort, { ports: null })]).toEqual([null, 1500, 1500])
  })

  it('that was flushed says what came of it', () => {
    const words = (outcome: Flushed['outcome'], ms: number | null, why = '') => flushedInWords({ outcome, ms, why, mayBeOpen: false })
    expect(words('done', 1500)).toEqual({ text: 'The valve was open for 1.5 s.', isBad: false })
    expect(words('done', null).text).toBe('The time is over.') // of a valve that does not say how long it was
    expect(words('refused', null, 'The valve does not answer.')).toEqual({ text: 'The valve was not opened. The valve does not answer.', isBad: true })
    expect(words('failed', null, 'there is no Python environment')).toEqual({ text: 'There is no Python environment.', isBad: true })
  })

  it('has its sizes in words', () => {
    const inWords = (...sizes: Array<{ ms: number } | { ul: number }>) => sizesInWords({ sizes, isOpen: false })
    expect([inWords({ ms: 70 }), inWords({ ms: 40 }, { ms: 60 }, { ms: 80 }), inWords({ ms: 400 }, { ms: 1500 }), inWords({ ul: 2.5 }, { ul: 4 }), inWords({ ms: 40 }, { ul: 4 })])
      .toEqual(['70 ms', '40 to 80 ms', '400 ms to 1.5 s', '2.5 to 4 \u00b5l', '40 ms and 4 \u00b5l'])
  })
})

describe('the data', () => {
  const data = (folder: Partial<NonNullable<Rig['folder']>>, more: Partial<OnRig> = {}, roomNeeded: number | null = 1.3e9) =>
    dataOn(before({ ...rigSaid(), folder: { isThere: true, canWrite: true, freeBytes: 512e9, ...folder }, roomNeeded }, more))

  it('go into the folder of the rig file, with the room on its disk and the last session there', () => {
    expect(data({})).toEqual({ value: 'D:\\data', aside: '512 GB free', more: 'no session is in it yet' })
    expect(data({}, { records: [{ isRehearsal: false, dataFile: 'D:\\data\\ses-20261225T140501_rig-a' }] as unknown as OnRig['records'] })).toMatchObject({ more: 'the last session is in ', file: 'ses-20261225T140501_rig-a' })
    expect(data({ isThere: false, canWrite: null }).more).toBe('it is not there yet: the start makes it')
    expect(data({ isThere: null, canWrite: null, freeBytes: null })).toEqual({ value: 'D:\\data', aside: '', more: 'its disk has not answered yet' })
  })

  it('that would not be taken are told of before the start', () => {
    expect(data({ canWrite: false })).toMatchObject({ tone: 'warned', more: expect.stringMatching(/^It cannot be written to/) })
    expect(data({ freeBytes: 800e6 })).toMatchObject({ tone: 'warned', more: 'Only 800 MB are free on its disk, and a session begins with 1.3 GB or more.', act: { run: 'choose-folder' } })
    expect(data({ freeBytes: 1.12e9 }).more).toBe('Only 1.1 GB are free on its disk, and a session begins with 1.3 GB or more.')
    expect(data({ freeBytes: 800e6 }, {}, null)).not.toHaveProperty('tone') // nobody looks at that
    for (const rig of [undefined, null, broken]) expect(dataOn(before(rig))).toEqual({ value: null, tone: 'waits', more: '' })
  })
})

describe('what speaks against a start', () => {
  const says = (rig: Rig | null, ports: OnRig['ports'] = [COM5], asks = '', rewards: OnRig['rewards'] = null) => {
    const { tone, text } = voiceOf({ session: null, chosen: { kind: 'experiment', id: 'design:a', name: 'A', about: '', design: { worlds: ['room'] }, asks }, look: lookAt(rig, ports, rewards) }, [], NOW)
    return `${tone}: ${text}`
  }
  const withFolder = (folder: object) => ({ ...rigSaid(), folder: { isThere: true, canWrite: true, freeBytes: 512e9, ...folder } })

  it('is said in the first line, the worst first; that nobody has said which animal it is comes last', () => {
    expect(says(null)).toBe('warned: No rig file is chosen')
    expect(says(broken)).toBe('bad: The rig file is wrong')
    expect(says(rigSaid(), [])).toBe('warned: COM5 is not there')
    expect(says(rigSaid({ valve: 'port COM6, profile v1' }))).toBe('warned: COM6 is not there')
    expect(says(withFolder({ canWrite: false }))).toBe('warned: No data can be written')
    expect(says(withFolder({ freeBytes: 8e8 }))).toBe('warned: The disk is nearly full')
    expect(says(withFolder({ canWrite: null }))).toBe('plain: Can run') // nobody knows yet whether it takes a file
    expect([says(null, null, 'Which animal?'), says(rigSaid(), [COM5], 'Which animal?'), says(rigSaid())]).toEqual(['warned: No rig file is chosen', 'plain: Which animal?', 'plain: Ready'])
    // Once the animal is named: an experiment of which the rig would refuse every reward. If it takes one of them, the cell of the water says the rest
    const sizes = (...all: number[]) => ({ sizes: all.map(ms => ({ ms })), isOpen: false })
    expect([says(rigSaid(), [COM5], '', sizes(400)), says(rigSaid(), [COM5], 'Which animal?', sizes(400)), says(rigSaid(), [COM5], '', sizes(70, 400)), says(rigSaid({ valve: 'simulated' }), [COM5], '', sizes(400))])
      .toEqual(['warned: No water for the animal', 'plain: Which animal?', 'plain: Ready', 'plain: Ready'])
    // Without a port to look for everything is known
    expect([says(rigSaid({ ball: 'simulated' }), null), says(rigSaid({ ball: 'simulated', valve: 'port COM6' }), null), says(rigSaid(), null)]).toEqual(['plain: Ready', 'plain: Can run', 'plain: Can run'])
    expect(troubleOf(broken)!.why).toBe('2 mistakes in a.json')
  })

  it('and what makes a session odd although it runs', () => {
    const rewards = { sizes: [{ ms: 70 }, { ms: 400 }], isOpen: false }, small = { sizes: [{ ms: 70 }], isOpen: false }
    expect([isOdd(rigSaid(), small), isOdd(rigSaid(), rewards), isOdd(rigSaid({ water: null }), small), isOdd(rigSaid({ valve: 'simulated' }), small), isOdd(rigSaid({ ball: 'simulated' }), small)]).toEqual([false, true, true, true, true])
    expect([isOdd(null, small), isOdd(undefined, small), isOdd(broken, small), isOdd(rigSaid(), null)]).toEqual([false, false, false, false])
  })
})

// The test of the valve as the page has it (src/control/valve/): which pulses may be given, what the page says of them, what is made of the water that was
// weighed, and what is asked of the main process. What that does is in ../valve.test.ts and ../valveTest.test.ts, and the page is worked with real keys in
// test/control/hands/valve.mjs.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'
import { createFlush } from '../../../src/control/rest/flush.ts'
import { readNumber, whyNot } from '../../../src/control/valve/limits.ts'
import type { InTheWay, Pulses, RigLimits } from '../../../src/control/valve/limits.ts'
import { entryFor, perPulse, rowsOf } from '../../../src/control/valve/points.ts'
import type { Point } from '../../../src/control/valve/points.ts'
import { testFigures, testVoice, timeLeft, troubleOf } from '../../../src/control/valve/said.ts'
import type { TestNow } from '../../../src/control/valve/said.ts'
import { createValveTest } from '../../../src/control/valve/test.ts'
import type { AskedOfValve, Rig, ValveNews, ValveTested } from '../../../src/electron.d.ts'
import { RIGS } from '../../control/standIn/beforeV1.ts'
import valveCases from './valveCases.json' with { type: 'json' }

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..')
const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3')
interface Case { name: string, rig: number[] | null, prime?: number, ms: number, pulses: number, every: number, field: InTheWay['field'] | null, why: string }
const CASES = valveCases.cases as Case[]

// ---- the limits ----

it.each(CASES)('$name: the page says what the program would', ({ rig, prime = null, ms, pulses, every, field, why }) => {
  const limits: RigLimits | null = rig && { limits: { maxPulseMs: rig[0]!, minIntervalMs: rig[1]!, maxTotalMsPerSession: rig[2]! }, flushMs: prime }
  expect(whyNot({ ms, pulses, everyMs: every } satisfies Pulses, limits)).toEqual(field && { field, why })
})

it.each<[string, string, object, object]>([
  ['70', 'ms', {}, { value: 70 }], [' 70 ms ', 'ms', {}, { value: 70 }], ['4,5V', 'V', {}, { value: 4.5 }], ['.5', 'ms', {}, { value: 0.5 }], ['0.00004', 'ms', {}, { why: 'A number above 0 is needed.' }],
  ['', 'ms', {}, { why: 'A number above 0 is needed.' }], ['-5', 'ms', {}, { why: 'A number above 0 is needed.' }], ['0', 'ms', {}, { why: 'A number above 0 is needed.' }], ['1e3', 'ms', {}, { why: 'A number above 0 is needed.' }],
  ['70 s', 'ms', {}, { why: 'A number above 0 is needed.' }], ['2.5', 'pulses?', { isWhole: true }, { why: 'A whole number is needed.' }], ['12 pulses', 'pulses?', { isWhole: true }, { value: 12 }], ['10.1', 'V', { most: 10 }, { why: '10 V at most.' }],
])('%j in %s is what it says, or nothing', (text, unit, more, wanted) => { expect(readNumber(text, unit, more)).toEqual(wanted) })

// ---- what was weighed ----

const point = (ms: number, ul: number, date = '2026-12-20'): Point => ({ of: 'Dev1/ao0', ms, ul, mg: ul * 100, pulses: 100, date })

describe('the points of a valve', () => {
  it('are what one pulse gave', () => { expect([perPulse(310, 100), perPulse(561.44, 100), perPulse(1, 3)]).toEqual([3.1, 5.614, 0.333]) })

  it('stand by their length, each with how far it lies off a straight line, which takes three', () => {
    expect(rowsOf([point(40, 3), point(20, 1)]).map(({ point: { ms }, off, why }) => [ms, off, why])).toEqual([[20, null, ''], [40, null, '']])
    // Their middle is 50 ms and 4.15, and the line goes up by 0.103 a ms
    const rows = rowsOf([point(80, 7), point(40, 3), point(20, 1), point(60, 5.6)])
    expect(rows.map(({ off, isFar }) => [Math.round(off! * 100) / 100, isFar])).toEqual([[-0.06, false], [-0.12, false], [0.42, false], [-0.24, false]])
    expect(rowsOf([point(20, 1), point(40, 2), point(60, 3), point(80, 6.5)]).map(({ isFar }) => isFar)).toEqual([true, true, true, true])
  })

  it('are marked if a longer pulse gave less, or as much, and if a length stands there twice; they do not bend the line of the others', () => {
    const rows = rowsOf([point(20, 1), point(40, 3), point(50, 2), point(60, 5), point(60, 5.1), point(80, 7), point(90, 7)])
    expect(rows.map(({ why }) => why)).toEqual(['', '', '40 ms gave more: weigh both again', '', '60 ms twice: keep one of the two', '', '80 ms gave as much: weigh both again'])
    expect(rows.filter(({ why }) => !why).map(({ off }) => Math.abs(off!) < 1e-9)).toEqual([true, true, true, true])
    expect(entryFor(rows, 'valve')).toBeNull()
    expect(entryFor([], 'valve')).toBeNull()
  })

  it.runIf(fs.existsSync(PYTHON))('come out as the rig file takes them', () => {
    const entry = entryFor(rowsOf([point(80, 6.4), point(20, 1.5, '2026-12-21'), { ...point(40, 3.1), pulses: 50 }]), 'valve')!, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-entry-')), file = path.join(dir, 'rig.json')
    const text = fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8')
    try {
      fs.writeFileSync(file, text.replace('"calibration": {', `"calibration": {\n${entry},`))
      const said = JSON.parse(execFileSync(PYTHON, ['-m', 'threemaze.config.describe', file], { cwd: REPO_ROOT, encoding: 'utf8', windowsHide: true }))
      expect([said.problems, said.water.points, said.water.date]).toEqual([[], [[20, 1.5], [40, 3.1], [80, 6.4]], '2026-12-21'])
      expect(JSON.parse(`{${entry}}`).valve.note).toBe('50 to 100 pulses each, weighed with the valve test')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})

// ---- the test ----

const GIVEN = { given: 0, isCut: false, openMs: 0, leastMs: null, meanMs: null, mostMs: null, timing: null }, T0 = new Date(2026, 11, 24, 21, 29, 40).getTime()
/** The state of the page, with a main process that a test plays */
function page({ kept = {}, outputOfPc = null, isTaken = true, ...more }: { kept?: object | null | Error, rigFile?: Rig | null | undefined, outputOfPc?: string | null, isTaken?: boolean } = {}) {
  const asked: AskedOfValve[] = [], saved: any[] = [], stops = vi.fn(async () => {}), inDoubt = vi.fn(), rig = shallowRef('rigFile' in more ? more.rigFile : RIGS.real), ofPc = ref(outputOfPc), inTheWay = ref('')
  let tell = (_: ValveNews): void => {}, end = (_: ValveTested): void => {}, fail = (_: Error): void => {}
  vi.stubGlobal('window', {
    electron: {
      testValve: (its: AskedOfValve) => { asked.push(its); return new Promise<ValveTested>((resolve, reject) => { end = resolve; fail = reject }) }, stopValveTest: stops,
      onValve: (take: typeof tell) => { tell = take; return () => { tell = () => {} } }, getValveTest: async () => { if (kept instanceof Error) throw kept; return kept }, keepValveTest: async (what: object) => { saved.push(structuredClone(what)); return isTaken },
    } satisfies Partial<ElectronBridge>
  })
  const scope = effectScope(), test = scope.run(() => createValveTest({ rig: () => rig.value, outputOfPc: () => ofPc.value, isInTheWay: () => inTheWay.value, inDoubt }))!
  const now = (): TestNow => test.state.value
  return {
    test, asked, saved, stops, inDoubt, rig, ofPc, inTheWay, scope,
    tell: (news: object) => tell({ what: 'test', ...GIVEN, ...news } as ValveNews),
    async end(its: Partial<ValveTested>) { end({ outcome: 'done', why: '', mayBeOpen: false, ...GIVEN, ...its }); await settle() },
    async fail() { fail(new Error('gone')); await settle() },
    voice: () => { const { tone, text, why } = testVoice(now(), Date.now()); return `${tone} ${text}${why && `: ${why}`}` },
    figures: () => testFigures(now(), Date.now()).map(({ value, unit = '', more }) => `${value ?? '-'}${value ? unit : ''} ${more}`),
    now,
  }
}
const settle = async () => { for (let i = 0; i < 5; i++) await nextTick() }

describe('a test of the valve', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: T0, toFake: ['Date'] })
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('opens nothing before somebody has said that no animal is there, at every visit anew', async () => {
    const { test, asked, saved, end } = page()
    await settle()
    void test.start(false)
    expect(asked).toEqual([])
    test.isClear.value = true
    void test.start(false)
    void test.start(true) // the same moment
    expect(asked).toEqual([{ valve: 'rig', output: 'Dev1/ao0', volts: 5, ms: 70, pulses: 1, everyMs: 1000 }])
    await end({ given: 1 })
    expect(test.leave()).toBe(false)
    test.enter()
    void test.start(false)
    expect([asked.length, test.isClear.value]).toEqual([1, false])
    expect(JSON.stringify(saved)).not.toMatch(/clear|animal/i)
  })

  it('takes the valve of the rig file if there is one, and else the output of this PC, unless somebody has chosen', async () => {
    const of = async (options: Parameters<typeof page>[0]) => { const { test } = page(options); await settle(); const its = test.valve.value; return [test.which.value, its?.name ?? null, its?.isSimulated ?? null] }
    expect(await of({})).toEqual(['rig', 'Dev1/ao0', false])
    expect(await of({ rigFile: RIGS.twoPorts })).toEqual(['rig', 'COM6', false])
    expect(await of({ rigFile: RIGS.simulated })).toEqual(['rig', 'simulated', true])
    expect(await of({ rigFile: undefined })).toEqual([null, null, null]) // nobody has looked yet
    expect(await of({ rigFile: null })).toEqual(['output', 'Dev1/ao0', false])
    expect(await of({ rigFile: RIGS.withoutValve, outputOfPc: 'Dev2/ao1' })).toEqual(['output', 'Dev2/ao1', false])
    expect(await of({ rigFile: RIGS.broken })).toEqual(['output', 'Dev1/ao0', false])
    // What somebody has chosen stays, and the page says why it cannot be: nothing takes its place
    expect(await of({ kept: { valve: 'rig' }, rigFile: null })).toEqual(['rig', null, null])
    expect(await of({ kept: { valve: 'simulated' } })).toEqual(['simulated', 'simulated', true])
  })

  it('says why there is no valve of a rig file', async () => {
    const { test, rig, asked } = page({ kept: { valve: 'rig' } })
    await settle()
    const why = (its: Rig | null | undefined) => { rig.value = its; return test.noRig.value }
    expect([why(undefined), why(null), why(RIGS.withoutValve), why(RIGS.real)]).toEqual(['', 'No rig file is chosen.', 'The rig file has no valve.', ''])
    expect(why(RIGS.broken)).toMatch(/^The rig file cannot be used\. \/safety\/reward: missing/)
    test.isClear.value = true
    void test.start(false)
    expect(asked).toEqual([])
  })

  it('has the limits of the rig file for its valve only, and says the first that is in the way at its field', async () => {
    const { test } = page()
    await settle()
    test.texts.ms = '320'
    expect([test.whys.value.ms, 'asked' in test.one.value, 'asked' in test.series.value]).toEqual(['In a series the rig file allows 300 ms at a time (safety.reward.maxPulseMs).', true, false])
    test.texts.every = 'often'
    expect([test.whys.value.ms, test.whys.value.every]).toEqual(['In a series the rig file allows 300 ms at a time (safety.reward.maxPulseMs).', 'A number above 0 is needed.'])
    test.chosen.value = 'output'
    test.texts.every = '500'
    expect([Object.values(test.whys.value).join(''), 'asked' in test.series.value]).toEqual(['', true])
    test.texts.volts = '0'
    expect([test.whys.value.volts, 'asked' in test.one.value]).toEqual(['A number above 0 is needed.', false])
    test.chosen.value = 'simulated' // which has no volts
    expect('asked' in test.one.value).toBe(true)
  })

  it('does nothing while something else comes first', async () => {
    const { test, asked, inTheWay, voice } = page()
    await settle()
    test.isClear.value = true
    inTheWay.value = 'It belongs to the session that is on. Test it when that is over.'
    void test.start(false)
    expect([asked, voice()]).toEqual([[], 'plain The valve cannot be tested now: It belongs to the session that is on. Test it when that is over.'])
  })

  it('tells how it goes, from the press to the end', async () => {
    const { test, voice, figures, tell, end, now } = page()
    await settle()
    expect(voice()).toBe('plain Is the spout free?: In a test water runs out of it. No animal may be at it.')
    test.isClear.value = true
    expect(voice()).toMatch(/^plain Ready: /)
    void test.start(true)
    expect([voice(), timeLeft(now(), T0)]).toEqual(['plain Opening the valve: Its device may take some seconds to answer.', null])
    vi.setSystemTime(T0 + 1000)
    tell({ pulse: 1, isOpen: true })
    vi.setSystemTime(T0 + 1050)
    expect([voice(), figures()[0], figures()[2]]).toEqual(['plain Pulses, 0:50 left', 'open Dev1/ao0', '0.05s all pulses together'])
    tell({ pulse: 1, isOpen: false, given: 1, openMs: 70.2, leastMs: 70.2, meanMs: 70.2, mostMs: 70.2, timing: 'software' })
    vi.setSystemTime(T0 + 11_000)
    tell({ what: 'flush', pulse: 9, isOpen: true }) // is none of its
    expect([voice(), ...figures()]).toEqual(['plain Pulses, 0:40 left', 'closed Dev1/ao0', '1 of 100, one every 500 ms', '0.07s all pulses together', '70.2ms by the clock of this PC'])
    await end({ given: 100, openMs: 7020, leastMs: 69.9, meanMs: 70.2, mostMs: 70.9, timing: 'software' })
    expect([voice(), ...figures()]).toEqual(['good 100 pulses given: The valve is closed.', 'closed Dev1/ao0', '100 of 100, one every 500 ms', '7.02s all pulses together', '70.2ms 69.9 to 70.9, by the clock of this PC'])
  })

  it('is stopped by whoever leaves the page, and ends with the window', async () => {
    const { test, stops, voice, end, scope } = page()
    await settle()
    test.stop()
    expect(stops).not.toHaveBeenCalled()
    test.isClear.value = true
    void test.start(true)
    expect(test.leave()).toBe(true)
    expect(stops).toHaveBeenCalledTimes(1)
    scope.stop()
    expect(stops).toHaveBeenCalledTimes(2)
    await end({ outcome: 'stopped', given: 36, isCut: true })
    test.isClear.value = true
    expect(voice()).toBe('plain Stopped: After 36 pulses, and one that was cut short. It is closed.')
  })

  it.each<[Partial<ValveTested>, string]>([
    [{ outcome: 'stopped' }, 'plain Stopped: Before the valve was open. It is closed.'],
    [{ outcome: 'stopped', isCut: true }, 'plain Stopped: In the middle of the first pulse. It is closed.'],
    [{ outcome: 'truncated', given: 1, why: 'Its device has closed the valve too early.' }, 'bad Closed too early: Its device has closed the valve too early. Before that it has given 1 pulse.'],
    [{ outcome: 'unresolved', why: 'Its device hangs.', mayBeOpen: true }, 'bad The test has failed: Its device hangs.'],
    // The card has gone behind the last pulse, or between two
    [{ outcome: 'done', given: 100, why: 'Another program could not close the valve.', mayBeOpen: true }, 'bad The test has failed: Another program could not close the valve. Before that it has given 100 pulses.'],
    [{ outcome: 'stopped', given: 3, why: 'Another program could not close the valve.', mayBeOpen: true }, 'bad The test has failed: Another program could not close the valve. Before that it has given 3 pulses.'],
    [{ outcome: 'refused', why: 'A session or a rehearsal is on. End it first.' }, 'bad The valve was not opened: A session or a rehearsal is on. End it first.'],
    [{ outcome: 'failed', why: 'there is no Python environment (X). "node setup/setup-python.js" creates it' }, 'bad A part of three-maze is missing: There is no Python environment (X). "node setup/setup-python.js" creates it.'],
  ])('that comes to %o is told so', async (its, words) => {
    const { test, voice, end, inDoubt } = page()
    await settle()
    test.isClear.value = true
    void test.start(true)
    await end(its)
    expect([voice(), inDoubt.mock.calls.length]).toEqual([words, its.mayBeOpen ? 1 : 0])
  })

  it('of which nobody hears the end leaves a valve that may be open', async () => {
    const { test, fail, inDoubt, figures } = page()
    await settle()
    test.isClear.value = true
    void test.start(false)
    await fail()
    expect([test.came.value?.mayBeOpen, inDoubt.mock.calls.length, test.isOn.value, figures()[0]]).toEqual([true, 1, false, '- Dev1/ao0'])
  })

  it('says when another program has to close the valve', async () => {
    const { test, tell, voice, figures } = page()
    await settle()
    test.isClear.value = true
    void test.start(false)
    tell({ pulse: 1, isOpen: true })
    tell({ isClosing: true })
    expect([voice(), figures()[0]]).toEqual(['bad Closing the valve: The program that had opened it is gone, and another one closes it now. If water runs, shut it off by hand.', 'open? Dev1/ao0'])
  })

  it('says so if a pulse should be over long ago, whatever its program still waits for', async () => {
    const { test, tell, voice } = page()
    await settle()
    test.isClear.value = true
    void test.start(false)
    tell({ pulse: 1, isOpen: true })
    vi.setSystemTime(T0 + 3000)
    expect(voice()).toBe('plain One pulse, 0:00 left')
    vi.setSystemTime(T0 + 3100)
    expect(voice()).toBe('bad The valve has not closed: It should have closed 3 s ago. If water runs, shut it off by hand.')
  })

  it('reckons the time that is left from the last pulse: they come a little late, one after the other', async () => {
    const { test, tell, now } = page()
    await settle()
    test.isClear.value = true
    void test.start(true)
    tell({ pulse: 1, isOpen: true })
    vi.setSystemTime(T0 + 51 * 500 + 2000)
    tell({ pulse: 51, isOpen: true, given: 50 })
    expect(timeLeft(now(), Date.now())).toBe(49 * 500 + 70)
  })

  it('says nothing of another valve than the one that was tested: behind a simulated one the next press may give water', async () => {
    const { test, end, tell, voice, figures } = page({ kept: { valve: 'simulated' } })
    await settle()
    test.isClear.value = true
    void test.start(true)
    tell({ pulse: 1, isOpen: true })
    await end({ given: 100, openMs: 7000, leastMs: 70, meanMs: 70, mostMs: 70, timing: 'hardware' })
    test.chosen.value = 'output'
    expect([voice(), ...figures()]).toEqual([expect.stringMatching(/^plain Ready: Hold a cup/), '- Dev1/ao0', '- none yet', '- ', '- as its device says'])
    test.chosen.value = 'simulated'
    expect([voice(), figures()[1]]).toEqual([expect.stringMatching(/^warned Simulated: 100 pulses/), '100 of 100, one every 500 ms'])
    // ... and the other way round
    test.chosen.value = 'output'
    void test.start(false)
    tell({ pulse: 1, isOpen: true })
    await end({ given: 1 })
    expect(voice()).toMatch(/^good 1 pulse given/)
    test.chosen.value = 'simulated'
    expect(voice()).toBe('warned Simulated: No valve opens, and no water comes.')
  })

  it('with a simulated valve is told apart in every word, and nothing of it can be weighed', async () => {
    const { test, tell, end, voice, now } = page({ kept: { valve: 'simulated' } })
    await settle()
    test.isClear.value = true
    expect(voice()).toBe('warned Simulated: No valve opens, and no water comes.')
    void test.start(true)
    tell({ pulse: 1, isOpen: true })
    expect(voice()).toBe('warned Simulated: pulses, 0:50 left')
    await end({ given: 100, openMs: 7000, leastMs: 70, meanMs: 70, mostMs: 70, timing: 'hardware' })
    expect(voice()).toBe('warned Simulated: 100 pulses: No valve has opened, and no water has come.')
    expect(testFigures(now(), T0).map(({ tone }) => tone)).toEqual(['warned', 'warned', 'warned', 'warned'])
    expect(test.toWeigh.value).toBeNull()
  })

  it('says by whose clock a pulse was so long, that nobody has measured it, and that it is far from what was asked for', async () => {
    const { test, end, tell, now } = page()
    await settle()
    test.isClear.value = true
    const length = async (its: Partial<ValveTested>) => { void test.start(true); tell({ pulse: 1, isOpen: true }); await end({ given: 2, openMs: 140, ...its }); const { value, more, aside, isAsideWarned } = testFigures(now(), T0)[3]!; return [value, more, aside, isAsideWarned] }
    expect(await length({ leastMs: 70, meanMs: 70, mostMs: 70, timing: 'hardware' })).toEqual(['70', 'by the clock of its device', '70 ms asked for', false])
    expect(await length({ timing: 'unreported' })).toEqual([null, 'nobody has measured it', '70 ms asked for', false])
    expect(await length({ openMs: 160, leastMs: 72, meanMs: 80, mostMs: 88, timing: 'software' })).toEqual(['80', '72 to 88, by the clock of this PC', '70 ms asked for', true])
    // One was longer than all others, and the last one was cut short: neither the middle of the two nor the sum by the number is what a pulse was
    expect(await length({ outcome: 'stopped', given: 36, isCut: true, openMs: 2560, leastMs: 70, meanMs: 70.6, mostMs: 90, timing: 'software' })).toEqual(['70.6', '70 to 90, by the clock of this PC', '70 ms asked for', true])
  })

  it('says of the sum what is in it', async () => {
    const { test, end, tell, figures } = page()
    await settle()
    test.isClear.value = true
    const sum = async (its: Partial<ValveTested>) => { void test.start(true); tell({ pulse: 3, isOpen: true, given: 2, openMs: 140, timing: 'software' }); await end({ given: 2, openMs: 140, timing: 'software', ...its }); return figures()[2] }
    expect(await sum({ given: 3, openMs: 210 })).toBe('0.21s all pulses together')
    expect(await sum({ outcome: 'stopped', isCut: true, openMs: 170 })).toBe('0.17s all pulses together')
    for (const outcome of ['unresolved', 'failed'] as const) expect(await sum({ outcome })).toBe('0.14s the last pulse is not in it')
    expect(await sum({ given: 3, openMs: 210, timing: 'unreported' })).toBe('0.21s as asked for: not measured')
  })

  it('offers its output for all experiments only once it was tested, and as long as it is another one', async () => {
    const { test, end, ofPc } = page({ kept: { valve: 'output' } })
    await settle()
    test.texts.output = 'Dev2/ao1'
    test.tidy('output')
    expect(test.otherOutput.value).toBeNull()
    test.isClear.value = true
    void test.start(false)
    await end({ outcome: 'refused' })
    expect(test.otherOutput.value).toBeNull()
    void test.start(false)
    await end({ given: 1 })
    expect(test.otherOutput.value).toBe('Dev2/ao1')
    ofPc.value = 'Dev2/ao1'
    test.followPc()
    expect([test.otherOutput.value, test.valve.value?.name]).toEqual([null, 'Dev2/ao1'])
    ofPc.value = 'Dev3/ao0' // somebody chooses another one on the page of an experiment: the field goes with it
    expect(test.valve.value?.name).toBe('Dev3/ao0')
  })

  it('that was a series can be weighed, once, and the point is kept with its valve', async () => {
    const { test, end, saved } = page()
    await settle()
    test.isClear.value = true
    void test.start(true)
    await end({ given: 100 })
    expect([test.toWeigh.value, test.perPulse.value]).toEqual([{ of: 'Dev1/ao0', ms: 70, pulses: 100, at: T0 }, null])
    test.weighed.value = 'much'
    test.keepPoint()
    expect([test.perPulse.value, test.rows.value.length]).toEqual([{ why: 'A number above 0 is needed.' }, 0])
    test.weighed.value = '0,56142 g'
    expect(test.perPulse.value).toEqual({ ul: 5.614 })
    test.weighed.value = '561.4 mg'
    expect(test.perPulse.value).toEqual({ ul: 5.614 })
    test.keepPoint()
    test.keepPoint()
    expect(test.rows.value.map(({ point }) => point)).toEqual([{ of: 'Dev1/ao0', ms: 70, ul: 5.614, mg: 561.4, pulses: 100, date: '2026-12-24' }])
    await settle()
    expect(saved.at(-1).points).toEqual(test.rows.value.map(({ point }) => point))
    test.chosen.value = 'output'
    test.texts.output = 'Dev2/ao1'
    expect([test.rows.value, test.others.value]).toEqual([[], 1])
  })

  it.each<[string, boolean, Partial<ValveTested>]>([
    ['one pulse', false, { given: 1 }], ['a pulse that was cut short', true, { outcome: 'stopped', given: 36, isCut: true }], ['an end that nobody knows', true, { outcome: 'unresolved', given: 36 }], ['nothing', true, { outcome: 'stopped' }], ['an end behind which the valve may be open', true, { given: 100, mayBeOpen: true }],
  ])('is not weighed after %s', async (_, isSeries, its) => {
    const { test, end } = page()
    await settle()
    test.isClear.value = true
    void test.start(isSeries)
    await end(its)
    expect(test.toWeigh.value).toBeNull()
  })

  it('takes of what was kept only what it understands', async () => {
    const good = point(20, 1.2), { test, saved } = page({ kept: { valve: 'all', texts: { ms: 40, pulses: '50', every: 'x'.repeat(100), own: '1' }, points: [good, null, { ...good, ul: 'much' }, 5, { ms: 1 }] } })
    await settle()
    expect([test.which.value, { ...test.texts }, test.rows.value.map(({ point }) => point)]).toEqual(['rig', { output: '', volts: '5', ms: '70', pulses: '50', every: '500' }, [good]])
    test.texts.ms = '40'
    await settle()
    expect(saved.at(-1)).toEqual({ valve: null, texts: { output: '', volts: '5', ms: '40', pulses: '50', every: '500' }, points: [good] })
    const { test: other } = page({ kept: null })
    await settle()
    expect(other.texts.ms).toBe('70')
  })

  it('overwrites nothing that could not be read, and says what is not kept', async () => {
    const held = page({ kept: new Error('EBUSY') })
    await settle()
    held.test.texts.ms = '40'
    await settle()
    expect([held.saved, held.test.isKept.value]).toEqual([[], false])
    const full = page({ isTaken: false })
    await settle()
    expect(full.test.isKept.value).toBe(true)
    full.test.texts.ms = '40'
    await settle()
    expect([full.saved.length, full.test.isKept.value]).toEqual([1, false])
  })
})

it('a flush of its line says, too, when another program has to close the valve', async () => {
  let tell = (_: ValveNews): void => {}, end = (_: object): void => {}
  vi.stubGlobal('window', { electron: { flushLine: () => new Promise((resolve) => { end = resolve }), onValve: (take: typeof tell) => { tell = take; return () => {} } } })
  const flush = effectScope().run(() => createFlush(() => {}))!
  tell({ what: 'flush', isClosing: true }) // of one that is over
  expect(flush.isClosing.value).toBe(false)
  const came = flush.start(1500)
  tell({ what: 'test', isClosing: true })
  expect(flush.isClosing.value).toBe(false)
  tell({ what: 'flush', isClosing: true })
  expect(flush.isClosing.value).toBe(true)
  end({ outcome: 'unresolved', ms: null, why: 'Another program has closed the valve.', mayBeOpen: false })
  await came
  expect([flush.isClosing.value, flush.said.value]).toEqual([false, { text: 'Another program has closed the valve.', isBad: true }])
  vi.unstubAllGlobals()
})

describe('why the valve was not opened', () => {
  const no = (words: string) => `The valve does not answer: device 'valve': the output Dev2/ao1 cannot be used: ${words}`
  it.each([
    [no('Device identifier is invalid (this computer has Dev1).'), 'The card is not there', 'Is Dev2 plugged in and switched on? This PC has Dev1.'],
    [no('Device identifier is invalid (this computer has no NI-DAQ card).'), 'The card is not there', 'Is Dev2 plugged in and switched on? This PC has no NI-DAQ card.'],
    [no('Physical channel specified does not exist on this device (this computer has Dev2).'), 'The card has no such output', 'It has no ao1. NI MAX shows the outputs of each card.'],
    [no('The specified resource is reserved. The operation could not be completed as specified (this computer has Dev2).'), 'Another program has the output', /^Close Dev2\/ao1 there, such as a test panel of NI MAX/],
    [no('Requested value is not a supported value for this property. The property value may be invalid because it conflicts with another property (this computer has Dev2).'), 'The card does not give that voltage', /^Type fewer volts/],
    [no('Could not find an installation of NI-DAQmx. Please ensure that NI-DAQmx is installed on this machine or contact National Instruments for support.'), 'NI-DAQmx is missing', /Install NI-DAQmx, then try again\.$/],
    ["The valve does not answer: device 'valve': the Python package nidaqmx cannot be loaded: No module named 'nidaqmx'.", 'The library of the card is missing', /"node setup\/setup-python\.js" installs it\.$/],
    ["The valve does not answer: device 'spout': something new.", 'The valve was not opened', 'Something new.'],
  ])('%s', (why, title, advice) => { expect(troubleOf(why, 'Dev2/ao1')).toEqual({ title, advice: typeof advice === 'string' ? advice : expect.stringMatching(advice) }) })
})

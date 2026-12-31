// The valve while no session is on (electron/valve.cjs): the process that opens it for a flush (flush.cjs) or a test (valveTest.cjs), and what the
// main process does if that one is gone, hangs, or could not close the valve. What a test writes stands in the place of the programs of
// threemaze/runtime. What the real ones do on the simulated valve is in flush.test.ts and valveTest.test.ts.
import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python3')
if (!fs.existsSync(PYTHON) && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)
const required = createRequire(import.meta.url), { createValve } = required('../../electron/valve.cjs'), { createFlush } = required('../../electron/flush.cjs'), { createValveTest } = required('../../electron/valveTest.cjs')

let dir: string
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-valve-'))
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20 })
})

/** What a program has written down: it has opened the valve, or was told something */
const noted = (name: string) => fs.existsSync(path.join(dir, name)) ? fs.readFileSync(path.join(dir, name), 'utf8').trim().replaceAll('\r', '') : null
const NOTE = 'def note(name, text): open(name, "a").write(text + "\\n")\n'
const OPENS = `import json, sys, time\n${NOTE}print(json.dumps({"pulse": 2, "isOpen": True, "given": 1, "isCut": False, "openMs": 70.1, "leastMs": 70.1, "meanMs": 70.1, "mostMs": 70.1, "timing": "software"}), flush=True)\nnote("open", "2")\n`
const CLOSES = `import json, sys\n${NOTE}note("closer", " ".join(sys.argv[1:]))\nprint(json.dumps({"isClosed": True, "why": ""}))`
const says = (what: object) => `print(json.dumps(${JSON.stringify(what).replaceAll('true', 'True').replaceAll('false', 'False').replaceAll('null', 'None')}))\n`
const DONE = { outcome: 'done', why: '', mayBeOpen: false, given: 2, isCut: false, openMs: 140.2, leastMs: 70.1, meanMs: 70.1, mostMs: 70.1, timing: 'software' }

/** These programs stand in the place of those of threemaze/runtime. Gives what the control window can ask */
function byHand(programs: Record<string, string>, { limits = {}, interpreter = PYTHON, chosen = { path: 'a rig.json' } as object | null, options = [] as string[], isBusy = false, cannotRead = false } = {}) {
  const folder = path.join(dir, 'threemaze', 'runtime'), handlers = new Map<string, (...args: any[]) => any>(), news: any[] = [], app = Object.assign(new EventEmitter(), { quit: vi.fn() }), powerMonitor = new EventEmitter(), asked: Array<{ message: string, detail: string }> = []
  fs.mkdirSync(folder, { recursive: true })
  for (const file of [path.join(folder, '..', '__init__.py'), path.join(folder, '__init__.py')]) fs.writeFileSync(file, '')
  for (const [name, text] of Object.entries(programs)) fs.writeFileSync(path.join(folder, `${name}.py`), text)
  const dialog = { showMessageBox: async (_: null, options: typeof asked[number]) => { asked.push(options); return { response: 0 } } }
  const valve = createValve({ app, dialog, powerMonitor, python: () => ({ interpreter, detached: false }), checkout: dir }, limits), store = { read: async () => { if (cannotRead) throw new Error('EBUSY'); return { of: 'before' } }, change: vi.fn(async () => true) }
  const hears = { fails: false }, given = {
    ipcMain: { handle: (name: string, handler: () => any) => handlers.set(name, handler) }, valve, rig: { look: async () => chosen }, options: () => options, isBusy: () => isBusy,
    isControlPage: ({ isIt }: { isIt: boolean }) => isIt, tell: (one: object) => { if (hears.fails && 'isClosing' in one) throw new Error('Object has been destroyed'); news.push(one) },
  }
  createFlush(given)
  createValveTest({ ...given, store })
  const ask = (channel: string, ...args: unknown[]) => handlers.get(channel)!({ isIt: true }, ...args)
  return {
    valve, app, powerMonitor, news, store, asked, hears,
    ask, fromElsewhere: (channel: string, ...args: unknown[]) => handlers.get(channel)!({ isIt: false }, ...args),
    test: (more: object = {}) => ask('test-valve', { valve: 'output', output: 'Dev1/ao0', volts: 5, ms: 70, pulses: 3, everyMs: 500, ...more }) as Promise<any>,
    flush: (ms = 30) => ask('flush-line', ms) as Promise<any>,
  }
}

describe.runIf(fs.existsSync(PYTHON))('a program that opens the valve', () => {
  it('that says how it went is believed, and nobody else touches the valve', async () => {
    const { test, news, valve } = byHand({ valve_test: `${OPENS}${says(DONE)}`, close_valve: CLOSES }), came = test()
    expect(valve.isOn()).toBe('test')
    expect(await came).toEqual(DONE)
    expect([valve.isOn(), noted('closer'), news]).toEqual([null, null, [{ what: 'test', pulse: 2, isOpen: true, given: 1, isCut: false, openMs: 70.1, leastMs: 70.1, meanMs: 70.1, mostMs: 70.1, timing: 'software' }]])
  })

  it('that is gone without a word after it has opened the valve has another one close it, with the same valve', async () => {
    const { test, news } = byHand({ valve_test: `${OPENS}sys.exit(3)`, close_valve: CLOSES })
    expect(await test({ volts: 4.5 })).toEqual({
      outcome: 'unresolved', why: 'The program that had opened the valve was gone without a word. Another program has closed the valve.', mayBeOpen: false,
      given: 1, isCut: false, openMs: 70.1, leastMs: 70.1, meanMs: 70.1, mostMs: 70.1, timing: 'software' // what it had said until then
    })
    expect([noted('closer'), news.at(-1)]).toEqual(['--output=Dev1/ao0 --volts=4.5', { what: 'test', isClosing: true }])
  })

  it('a flush, too', async () => {
    const opens = 'import sys\nprint("open", flush=True)\nsys.exit(3)', { flush, news } = byHand({ flush: opens, close_valve: CLOSES }, { options: ['--water-output=Dev2/ao1'] })
    expect(await flush()).toEqual({ outcome: 'unresolved', ms: null, why: expect.stringMatching(/Another program has closed the valve\.$/), mayBeOpen: false })
    expect([noted('closer'), news]).toEqual(['--rig=a rig.json --water-output=Dev2/ao1', [{ what: 'flush', isClosing: true }]])
  })

  it('the valve may be open only if the other one cannot close it either', async () => {
    const gone = `${OPENS}sys.exit(3)`, fails = byHand({ valve_test: gone, close_valve: `import json\n${says({ isClosed: false, why: 'The card has gone.' })}` })
    expect(await fails.test()).toMatchObject({ outcome: 'unresolved', mayBeOpen: true, why: expect.stringMatching(/Another program could not close the valve\. The card has gone\.$/) })
    expect(await byHand({ valve_test: gone, close_valve: 'import nothing_of_this_name' }).test()).toMatchObject({ mayBeOpen: true, why: expect.stringMatching(/No module named 'nothing_of_this_name'/) })
    const hangs = byHand({ valve_test: gone, close_valve: 'import time\ntime.sleep(300)' }, { limits: { closerS: 0.5, closeS: 0.2, killedS: 5 } })
    expect((await hangs.test()).mayBeOpen).toBe(true)
  })

  it('that says itself that the valve may be open is not the last word', async () => {
    const said = { ...DONE, outcome: 'failed', why: 'Nobody knows how much water came.', mayBeOpen: true }
    const { test } = byHand({ valve_test: `${OPENS}${says(said)}`, close_valve: CLOSES })
    expect(await test()).toEqual({ ...said, why: 'Nobody knows how much water came. Another program has closed the valve.', mayBeOpen: false })
  })

  it('is followed by the other one whatever becomes of the page that should hear of it', async () => {
    const { test, hears } = byHand({ valve_test: `${OPENS}sys.exit(3)`, close_valve: CLOSES })
    hears.fails = true
    expect(await test()).toMatchObject({ outcome: 'unresolved', mayBeOpen: false })
    expect(noted('closer')).not.toBeNull()
  })

  it('that was killed in the middle of a line has opened the valve, too', async () => {
    const { test } = byHand({ valve_test: 'import sys\nsys.stdout.write(\'{"pulse": 1, "isOp\')\nsys.stdout.flush()\nsys.exit(1)', close_valve: CLOSES })
    expect(await test()).toMatchObject({ outcome: 'unresolved', mayBeOpen: false })
    expect(noted('closer')).not.toBeNull()
  })

  it('that never got so far has not opened it, and says why', async () => {
    const { test, flush } = byHand({ valve_test: 'import nothing_of_this_name', flush: 'import nothing_of_this_name', close_valve: CLOSES })
    const why = 'ModuleNotFoundError: No module named \'nothing_of_this_name\'. "node setup/setup-python.js" completes the Python environment'
    expect(await test()).toEqual({ outcome: 'failed', why, mayBeOpen: false, given: 0, isCut: false, openMs: 0, leastMs: null, meanMs: null, mostMs: null, timing: null })
    expect(await flush()).toEqual({ outcome: 'failed', ms: null, why, mayBeOpen: false })
    expect(await byHand({}, { interpreter: path.join(dir, 'no python') }).test()).toMatchObject({ outcome: 'failed', why: expect.stringMatching(/^there is no Python environment/), mayBeOpen: false })
    expect(noted('closer')).toBeNull()
  })

  it('that hangs is killed, when somebody stops it and when its time is long over, and another one closes the valve', async () => {
    const programs = { valve_test: `${OPENS}time.sleep(300)`, close_valve: CLOSES }, hangs = byHand(programs, { limits: { closeS: 0.2, killedS: 5 } }), came = hangs.test({ ms: 10_000, pulses: 1 })
    await vi.waitFor(() => { expect(noted('open')).toBe('2') }, { timeout: 20_000 })
    await hangs.ask('stop-flush')
    expect(hangs.valve.isOn()).toBe('test') // it is no flush
    await hangs.ask('stop-valve-test')
    expect(await came).toMatchObject({ outcome: 'unresolved', mayBeOpen: false })
    expect(noted('closer')).not.toBeNull()
    // On a PC that is busy Python has perhaps not begun yet
    expect((await byHand(programs, { limits: { startS: 1, silentS: 0.2, closeS: 0.2, killedS: 5 } }).test({ ms: 10, pulses: 1 })).outcome).toMatch(/^(unresolved|failed)$/)
  })

  it('that stands still in a pulse is noticed when that should be over, however long the series is still to go', async () => {
    const { test } = byHand({ valve_test: `${OPENS}time.sleep(300)`, close_valve: CLOSES }, { limits: { silentS: 0.3, closeS: 0.2, killedS: 5 } }), began = Date.now()
    expect(await test({ ms: 70, pulses: 1000, everyMs: 60_000 })).toMatchObject({ outcome: 'unresolved', mayBeOpen: false })
    expect(noted('closer')).not.toBeNull()
    expect(Date.now() - began).toBeLessThan(15_000)
    // ... and so is a flush
    expect(await byHand({ flush: 'import time\nprint("open", flush=True)\ntime.sleep(300)', close_valve: CLOSES }, { limits: { silentS: 0.3, closeS: 0.2, killedS: 5 } }).flush(50)).toMatchObject({ outcome: 'unresolved', mayBeOpen: false })
  })

  it('has as long as from one pulse to the next, though', async () => {
    const line = (isOpen: boolean) => `print(json.dumps({"pulse": 1, "isOpen": ${isOpen ? 'True' : 'False'}, "given": 1}), flush=True)\n`
    const { test } = byHand({ valve_test: `import json, time\n${line(true)}time.sleep(0.4)\n${line(false)}time.sleep(1.2)\n${says(DONE)}`, close_valve: CLOSES }, { limits: { silentS: 0.5, closeS: 0.1, killedS: 5 } })
    expect(await test({ ms: 300, pulses: 2, everyMs: 1000 })).toEqual(DONE)
  })

  it('that is stopped before it has begun does not begin', async () => {
    const { test, flush, valve, ask } = byHand({ valve_test: OPENS, flush: OPENS }), first = test()
    await ask('stop-valve-test')
    expect(await first).toMatchObject({ outcome: 'stopped', why: '', mayBeOpen: false, given: 0 })
    const second = flush()
    await ask('stop-flush')
    expect([await second, noted('open'), valve.isOn()]).toEqual([{ outcome: 'refused', ms: null, why: 'It was stopped before the valve was open.', mayBeOpen: false }, null, null])
  })

  it.each(['lock-screen', 'suspend'])('is stopped when nobody can do it any more (%s)', async (event) => {
    const ends = `${OPENS}sys.stdin.read()\n${says({ ...DONE, outcome: 'stopped' })}`, { test, powerMonitor } = byHand({ valve_test: ends })
    powerMonitor.emit(event) // nothing is on
    const came = test()
    await vi.waitFor(() => { expect(noted('open')).toBe('2') }, { timeout: 20_000 })
    powerMonitor.emit(event)
    expect(await came).toMatchObject({ outcome: 'stopped', mayBeOpen: false })
  })

  it('holds the end of the program until the valve is closed', async () => {
    const ends = `${OPENS}sys.stdin.read()\nnote("open", "closed")\n${says({ ...DONE, outcome: 'stopped' })}`, { test, app, valve } = byHand({ valve_test: ends, close_valve: CLOSES }), came = test()
    const event = () => ({ preventDefault: vi.fn() }), first = event(), second = event()
    await vi.waitFor(() => { expect(noted('open')).toBe('2') }, { timeout: 20_000 })
    app.emit('before-quit', first)
    app.emit('before-quit', second) // the last window has closed meanwhile
    expect([first, second].map(({ preventDefault }) => preventDefault.mock.calls.length)).toEqual([1, 1])
    expect(app.quit).not.toHaveBeenCalled()
    expect(await came).toMatchObject({ outcome: 'stopped', mayBeOpen: false })
    await vi.waitFor(() => { expect(app.quit).toHaveBeenCalled() })
    expect([noted('open'), valve.isOn()]).toEqual(['2\nclosed', null])
    const last = event()
    app.emit('before-quit', last)
    expect(last.preventDefault).not.toHaveBeenCalled()
  })
})

describe.runIf(fs.existsSync(PYTHON))('a valve that may be open', () => {
  const FAILS = { valve_test: `${OPENS}sys.stdin.read()\nsys.exit(3)`, close_valve: `import json\n${says({ isClosed: false, why: 'The card has gone.' })}` }
  const opened = () => vi.waitFor(() => { expect(noted('open')).toBe('2') }, { timeout: 20_000 })

  it('is told in a window of its own if the page that would say it has gone', async () => {
    const { test, valve, asked } = byHand(FAILS), came = test()
    await opened()
    valve.leave()
    expect((await came).mayBeOpen).toBe(true)
    expect(asked).toEqual([expect.objectContaining({ message: 'The valve may be open', detail: expect.stringMatching(/^Shut off the water by hand now\. .*The card has gone\.$/) })])
  })

  it('is told before the program ends', async () => {
    const { test, app, asked } = byHand(FAILS), came = test()
    await opened()
    const toldBefore = new Promise((resolve) => { app.quit.mockImplementation(() => resolve(asked.length)) })
    app.emit('before-quit', { preventDefault: () => {} })
    await came
    expect(await toldBefore).toBe(1)
  })

  it('is told by the page if that is there, and one that is closed needs no word', async () => {
    const { test, ask, asked } = byHand(FAILS), came = test()
    await opened()
    await ask('stop-valve-test')
    expect([(await came).mayBeOpen, asked]).toEqual([true, []])
    const closes = byHand({ ...FAILS, close_valve: CLOSES }), second = closes.test()
    await opened()
    closes.valve.leave()
    expect([(await second).mayBeOpen, closes.asked]).toEqual([false, []])
  })
})

describe.runIf(fs.existsSync(PYTHON))('what a program is told', () => {
  const ECHO = `import json, sys\n${says({ ...DONE, why: 'ARGS' }).replace('"ARGS"', '" ".join(sys.argv[1:])')}`

  it('is the valve, and the pulses', async () => {
    const { test, flush } = byHand({ valve_test: ECHO, flush: ECHO }, { options: ['--water-output=Dev2/ao1'] })
    expect((await test()).why).toBe('--output=Dev1/ao0 --volts=5 --ms=70 --pulses=3 --every-ms=500')
    expect((await test({ output: ' dev1/AO0 ', volts: 3.3 })).why).toMatch(/^--output=dev1\/ao0 --volts=3\.3 /)
    // ... and what is chosen for this computer in the place of the file's
    expect((await test({ valve: 'rig' })).why).toBe('--rig=a rig.json --water-output=Dev2/ao1 --ms=70 --pulses=3 --every-ms=500')
    expect((await test({ valve: 'simulated' })).why).toBe('--simulated --ms=70 --pulses=3 --every-ms=500')
    expect((await flush(1500)).why).toBe('--rig=a rig.json --water-output=Dev2/ao1 --ms=1500')
  })

  it('is nothing at all if it makes no sense', async () => {
    const { test } = byHand({ valve_test: ECHO }, { chosen: null })
    const why = async (asked: object) => (await test(asked)).why
    expect(await why({ valve: 'rig' })).toBe('No rig file is chosen.')
    expect(await why({ output: 'the first one' })).toMatch(/^An output has the name of its card/)
    expect(await why({ output: undefined })).toBe('Nobody has said which valve.')
    for (const volts of [0, -5, 10.1, NaN, '5']) expect(await why({ volts })).toMatch(/^More than 0 V/)
    for (const wrong of [{ ms: 0 }, { ms: '70' }, { ms: Infinity }, { pulses: 1.5 }, { pulses: 0 }, { everyMs: NaN }]) expect(await why(wrong)).toBe('Nobody has said for how long and how often.')
  })
})

describe.runIf(fs.existsSync(PYTHON))('one thing at a time', () => {
  it('no flush during a test, no test during a flush or a session, and only for the control window', async () => {
    const hangs = 'import sys\nsys.stdin.read()', { test, flush, ask, fromElsewhere, valve } = byHand({ valve_test: hangs, flush: hangs }), first = test()
    expect(await flush()).toMatchObject({ outcome: 'refused', why: 'The valve is being tested. Stop the test first.', mayBeOpen: false })
    expect(await test()).toMatchObject({ outcome: 'refused', why: 'It is being tested already.' })
    await fromElsewhere('stop-valve-test')
    expect(valve.isOn()).toBe('test')
    await ask('stop-valve-test')
    await first
    const second = flush()
    expect(await test()).toMatchObject({ outcome: 'refused', why: 'The line of the valve is being flushed. Test it when that is over.' })
    await ask('stop-flush')
    await second
    expect([await fromElsewhere('test-valve', {}), await fromElsewhere('get-valve-test'), await fromElsewhere('keep-valve-test', {})]).toEqual([null, null, false])
    const busy = byHand({}, { isBusy: true })
    expect(await busy.test()).toMatchObject({ outcome: 'refused', why: 'A session or a rehearsal is on. End it first.' })
  })

  it('keeps what the page gives it, whatever that is, but no endless text', async () => {
    const { ask, store } = byHand({})
    expect(await ask('get-valve-test')).toEqual({ of: 'before' })
    // What cannot be read now is not to be taken for nothing: the page would write over it
    await expect(byHand({}, { cannotRead: true }).ask('get-valve-test')).rejects.toThrow('EBUSY')
    expect(await ask('keep-valve-test', { points: [1] })).toBe(true)
    expect((store.change.mock.calls as any)[0][0]()).toEqual({ points: [1] })
    for (const wrong of [null, 'text', [1], { points: 'x'.repeat(50_000) }]) expect(await ask('keep-valve-test', wrong)).toBe(false)
  })
})

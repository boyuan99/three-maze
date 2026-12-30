// The pretended backend of the states of the control window (test/control/standIn/): a page that is right there has to be right in the program,
// so it tells what docs/operator-console.md says that the backend tells, and nothing else. And its time of day.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createBackend } from '../../control/standIn/backend.ts'
import { experiments, sparse } from '../../control/standIn/experiments.ts'
import type { Experiment } from '../../control/standIn/experiments.ts'
import { LOOKS } from '../../control/standIn/rig.ts'
import { createSession } from '../../control/standIn/session.ts'
import type { Faults, SessionOptions } from '../../control/standIn/session.ts'
import { read } from '../repositoryFiles.ts'

const page = read('docs/operator-console.md')
/** The names in the first column of the table under a heading; those with a question mark may be left out */
function namesUnder(heading: string): { always: string[], sometimes: string[] } {
  const table = page.split(`### ${heading}`)[1]!.split('\n###')[0]!.split('\n').filter(line => /^\| `/.test(line)).map(line => line.split(' | ')[0]!)
  const all = table.flatMap(cell => [...cell.matchAll(/`(\w+)`(\?)?/g)])
  return { always: all.filter(([,, may]) => !may).map(([, name]) => name!), sometimes: all.filter(([,, may]) => may).map(([, name]) => name!) }
}
const START = new Date(2026, 11, 24, 21, 30).getTime()
const floor = { objects: [{ geometry: { type: 'box', width: 60, height: 1, depth: 300 }, position: { x: 0, y: -0.5, z: 0 }, physics: { enabled: true } }] }
const session = (faults: Partial<Faults> = {}, { experiment = experiments()[0]!, ...more }: Partial<SessionOptions> & { experiment?: Experiment } = {}) =>
  createSession({ experiment, maze: floor, askedAt: START, faults, ...more })

describe('the status that it tells', () => {
  const { always, sometimes } = namesUnder('session_status')

  it.each([
    ['starts', session(), 1], ['has failed', session({ fails: { after: 0.5, error: 'No COM3' } }), 1], ['runs', session(), 600], ['has ended', session({}, { endsAt: 300 }), 301],
    ['has no valve', session({ valve: false }), 60], ['is a rehearsal', session({}, { rehearsal: 'walker' }), 60], ['counts nothing', session({}, { experiment: sparse() }), 60],
  ] as const)('of one that %s has the fields that are documented, and no other', (_, one, seconds) => {
    one.advanceTo(START + 1000 * seconds)
    const names = Object.keys(one.statusAt(START + 1000 * seconds))
    expect(always.length).toBeGreaterThan(15)
    expect(always.filter(name => !names.includes(name))).toEqual([])
    expect(names.filter(name => ![...always, ...sometimes].includes(name))).toEqual([])
  })

  it('has only events that are documented', () => {
    const { always: kinds } = namesUnder('session_event'), one = session({ openFrom: 500, slowFrom: 400, clock: 'Slow' }, {
      endsAt: 600, script: [[20, 'reward'], [30, 'teleport'], [40, 'freeze', { on: true }], [50, 'freeze', { on: false }], [60, 'note', { text: 'Spout' }], [70, 'mark'], [80, 'set', { name: 'TRIAL_END_Y', value: 50 }], [90, 'run', { name: 'start_probes' }]],
    })
    const { events, rows } = one.advanceTo(START + 601_000), told = new Set(events.map(({ kind }) => kind))
    expect([...told].filter(kind => !kinds.includes(kind))).toEqual([])
    expect(told.size).toBeGreaterThan(8)
    // Where a trial has ended still belongs to it
    const at50 = rows.filter(([, , z, , , trial], i) => trial > 5 && rows[i + 1] && rows[i + 1]![5] !== trial && Math.abs(z) < 50)
    expect(at50).toEqual([])
    // Twenty positions a second, and the time of none is before the one before
    expect(rows.length / 600).toBeCloseTo(20, 0)
    expect(events.every(({ t }, i) => i === 0 || t >= events[i - 1]!.t)).toBe(true)
  })

  it('says that nothing moves the ball of a rehearsal while no key is held', () => {
    const one = session({}, { rehearsal: 'keys' }), at = START + 60_000, driver = () => one.statusAt(at).driver
    one.advanceTo(at)
    expect(driver()).toBe(null)
    one.held.forward = 1
    expect(driver()).toBe('keys')
    one.drive('walker')
    expect(driver()).toBe('walker')
  })

  it('is the same every time, however one comes to it', () => {
    const at = START + 300_000, [one, other] = [session(), session()]
    one.advanceTo(at)
    for (let t = START; t <= at; t += 700) other.advanceTo(t)
    other.advanceTo(at)
    expect(other.statusAt(at)).toEqual(one.statusAt(at))
    expect(one.statusAt(at).trials).toBeGreaterThan(3)
  })
})

it('says before a start what is documented, and nothing else', async () => {
  const { always } = namesUnder('description'), backend = createBackend(() => LOOKS.good, () => [...experiments(), sparse()])
  /** Since a later version of the backend */
  const LATER = ['start']
  const answer = (data: object) => new Promise<{ type: string, data: object }>((resolve) => {
    const socket = new backend.Socket('')
    socket.onopen = () => socket.send(JSON.stringify({ type: 'describe', data, requestId: 1 }))
    socket.onmessage = ({ data: text }) => resolve(JSON.parse(text))
  })
  expect(always.length).toBeGreaterThan(9)
  for (const { file } of [experiments()[0]!, sparse()]) {
    const { type, data } = await answer({ filename: file })
    expect([type, Object.keys(data).filter(name => !LATER.includes(name)).sort()]).toEqual(['description', [...always].filter(name => !LATER.includes(name)).sort()])
  }
  expect(await answer({})).toMatchObject({ type: 'description', data: { experiment: null, ports: LOOKS.good.ports, warnings: [] } })
  expect(await answer({ filename: 'gone.py' })).toMatchObject({ type: 'describe_error', data: { error: expect.any(String) } })
})

describe('its time of day', () => {
  let clock: typeof import('../../control/standIn/clock.ts').clock
  const real = { now: Date.now, setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout }
  beforeAll(async () => {
    ({ clock } = await import('../../control/standIn/clock.ts'))
    clock.take()
  })
  afterEach(() => {
    clock.stand()
    clock.set(START)
  })
  afterAll(() => {
    Date.now = real.now
    Object.assign(globalThis, { setTimeout: real.setTimeout, clearTimeout: real.clearTimeout })
  })

  it('lets everything happen in its order when it is moved on, at its time', () => {
    clock.set(START)
    const done: string[] = [], note = (name: string) => done.push(`${name} ${Date.now() - START}`)
    setTimeout(() => { note('second'); setTimeout(note, 500, 'third') }, 1000)
    setTimeout(note, 300, 'first')
    clearTimeout(setTimeout(note, 400, 'never'))
    setTimeout(note, 5000, 'late')
    clock.advanceTo(START + 2000)
    expect(done).toEqual(['first 300', 'second 1000', 'third 1500'])
    expect(Date.now()).toBe(START + 2000)
  })

  it('is set by somebody, and what waits does so for as long as before', () => {
    clock.set(START)
    const run = vi.fn(() => Date.now())
    setTimeout(run, 1000)
    clock.advanceTo(START + 400)
    clock.change(START - 3_600_000)
    clock.advanceTo(START - 3_600_000 + 599)
    expect(run).not.toHaveBeenCalled()
    clock.advanceTo(START - 3_600_000 + 601)
    expect(run).toHaveReturnedWith(START - 3_600_000 + 600)
  })

  it('stands until it is let go, but for what is short', async () => {
    clock.set(START)
    const short = vi.fn(), long = vi.fn(() => Date.now())
    setTimeout(long, 250)
    setTimeout(short, 10)
    await new Promise(resolve => real.setTimeout(resolve, 300))
    expect([short.mock.calls.length, long.mock.calls.length, Date.now()]).toEqual([1, 0, START])
    clock.go()
    await vi.waitFor(() => expect(long).toHaveReturnedWith(START + 250), 5000)
  })

  it('does not go on while the PC lets nobody run, or while nobody waits for it', async () => {
    clock.set(START)
    const work = clock.during(async () => {
      const from = performance.now()
      while (performance.now() - from < 100); // busy with something else
      expect(Date.now()).toBe(START)
      await clock.pass(50)
      return Date.now() - START
    })
    expect(await work).toBe(50)
    await new Promise(resolve => real.setTimeout(resolve, 50))
    expect(Date.now()).toBe(START + 50)
  })
})

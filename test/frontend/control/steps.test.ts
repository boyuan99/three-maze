// The operator's steps from the pages (src/control/steps.ts): what is sent for a press, and what the page says of it.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { controlRig } from './controlRig.ts'

let rig: ReturnType<typeof controlRig>
afterEach(() => rig.end())
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
async function running(more = {}) {
  rig = controlRig()
  const control = await rig.connect()
  rig.backend.begin(more)
  await pass(5)
  return control
}
/** The backend answers a step so late, ms */
const answers = (result: object, ms = 0) => { rig.backend.onStep = ({ data, answer }) => { setTimeout(() => answer('operator_done', { action: data.action, result }), ms) } }

describe('a step', () => {
  it('says what came of it for two seconds, and how it is called on the page where no step stands', async () => {
    const { steps, view } = await running()
    answers({ ms: 70, n: 1 })
    void steps.water()
    await pass(5)
    expect(view.outcomes).toEqual({ water: { tone: 'good', text: '70 ms given', name: 'Water' } })
    expect(steps.last!.text).toBe('70 ms given')
    // Done once more, it says so from then on for as long
    await pass(1500)
    void steps.water()
    await pass(1500)
    expect(view.outcomes.water).toBeDefined()
    await pass(600)
    expect(view.outcomes).toEqual({})
  })

  it('that is refused says why for longer, and one that nobody answered that nobody knows', async () => {
    const { steps, view } = await running()
    rig.backend.onStep = ({ answer }) => answer('operator_error', { error: 'At most two rewards a second' })
    void steps.water()
    await pass(5)
    expect(view.outcomes.water).toEqual({ tone: 'warned', text: 'too soon', name: 'Water', why: 'At most two rewards a second' })
    rig.backend.onStep = () => {}
    void steps.water()
    await rig.backend.goOn(5)
    await pass(100)
    expect(view.outcomes.water).toMatchObject({ tone: 'bad', text: 'no answer', why: 'The backend has not answered. Nobody knows whether the valve opened: look before you give more' })
    await pass(3000)
    expect(view.outcomes.water).toBeDefined()
  })

  it('is not made while the end is asked for or under way, nor when nothing runs', async () => {
    const { steps, view, ...control } = await running()
    control.askEnd()
    await Promise.all([steps.water(), steps.back(), steps.mark(), steps.action('one'), steps.pause()])
    control.keep()
    rig.backend.onStep = () => {}
    void control.end()
    await steps.water()
    expect(rig.backend.steps()).toEqual([{ action: 'endSession' }])
    expect(view.outcomes).toEqual({})
  })

  it('gives no water that somebody has shut off by hand', async () => {
    const control = await running()
    control.answer('water-shut')
    await control.steps.water()
    expect(rig.backend.steps().map(({ action }) => action)).toEqual(['note'])
    expect(control.view.outcomes.water).toMatchObject({ tone: 'warned', text: 'shut off' })
  })

  it('gives no water while the valve may be open, but counts it in a rehearsal, which does not reach the valve', async () => {
    const valve = { available: true, mayBeOpen: true }, { steps, view } = await running({ valve })
    await steps.water()
    expect([rig.backend.steps(), steps.whyNoWater(), view.outcomes.water]).toEqual([[], 'The valve may be open', expect.objectContaining({ tone: 'warned', text: 'may be open' })])
    rig.backend.begin({ sessionId: 'a rehearsal', valve, rehearsal: true, driver: 'walker' })
    await pass(5)
    await steps.water()
    expect([rig.backend.steps().map(({ action }) => action), steps.whyNoWater()]).toEqual([['reward'], ''])
  })

  it('is called by its own words in a rehearsal, where water is counted only', async () => {
    const { steps, view } = await running({ rehearsal: true, driver: 'walker' })
    answers({ ms: 70, n: 1 })
    void steps.water()
    await pass(5)
    expect(view.outcomes.water!.text).toBe('counted')
  })
})

describe('a pause', () => {
  it('holds the animal and lets it go on, as the status stands', async () => {
    const { steps } = await running()
    void steps.pause()
    await pass(5)
    rig.backend.say({ frozen: true })
    void steps.pause()
    await pass(5)
    expect(rig.backend.steps()).toEqual([{ action: 'freeze', on: true }, { action: 'freeze', on: false }])
  })

  it('that was black goes on only when the animal sees the maze again', async () => {
    const { steps, view } = await running({ frozen: true, blank: true })
    rig.backend.onStep = ({ answer }) => answer('operator_error', { error: 'No window took it' })
    await steps.pause()
    expect(rig.backend.steps()).toEqual([{ action: 'display', blank: false }])
    expect(view.outcomes.pause).toMatchObject({ tone: 'warned', name: 'The stimulus', why: 'No window took it' })
    answers({})
    void steps.pause()
    await pass(5)
    expect(rig.backend.steps().slice(1)).toEqual([{ action: 'display', blank: false }, { action: 'freeze', on: false }])
  })

  it('and black at once are both meant, though the status does not say yet that it is held', async () => {
    const { steps } = await running()
    answers({}, 30)
    void steps.pause()
    void steps.black()
    await pass(200)
    expect(rig.backend.steps()).toEqual([{ action: 'freeze', on: true }, { action: 'display', blank: true }])
  })

  it('that is over is none for black, however it ended', async () => {
    const { steps } = await running()
    rig.backend.onStep = ({ data, answer }) => { rig.backend.say({ frozen: data.on }); answer('operator_done', { result: {} }) }
    for (const ends of [
      () => rig.backend.say({ frozen: false }), // by somebody else
      () => rig.backend.begin({ sessionId: 'the next' }), // with its session
    ]) {
      await steps.pause()
      ends()
      await pass(5)
      rig.backend.received.length = 0
      expect(await steps.black()).toBe(false)
      expect(rig.backend.steps()).toEqual([])
    }
  })

  it('is not needed to show a black stimulus again', async () => {
    const { steps } = await running({ blank: true })
    void steps.black()
    await pass(5)
    expect(rig.backend.steps()).toEqual([{ action: 'display', blank: false }])
  })

  it('is what black needs: without one, and after one that was refused, nothing is sent', async () => {
    const { steps } = await running()
    await steps.black()
    rig.backend.onStep = ({ answer }) => answer('operator_error', { error: 'Not now' })
    void steps.pause()
    void steps.black()
    await pass(50)
    expect(rig.backend.steps()).toEqual([{ action: 'freeze', on: true }])
  })
})

describe('a note', () => {
  it('is kept without the spaces round it, and its field is empty at once', async () => {
    const { steps, view } = await running()
    view.note = '  Spout moved '
    const kept = steps.keepNote()
    expect(view.note).toBe(null)
    expect(await kept).toBe(true)
    expect(rig.backend.steps()).toEqual([{ action: 'note', text: 'Spout moved' }])
    expect(view.outcomes.note!.text).toMatch(/^kept, \d\d:\d\d:\d\d$/)
  })

  it('that was not taken comes back into its field, unless something else stands there by then', async () => {
    const { steps, view } = await running()
    rig.backend.onStep = ({ answer }) => answer('operator_error', { error: 'Too long' })
    view.note = 'Spout moved'
    expect(await steps.keepNote()).toBe(false)
    expect([view.note, view.outcomes.note!.text, view.outcomes.note!.tone]).toEqual(['Spout moved', 'not kept', 'bad'])
    const second = steps.keepNote()
    view.note = 'Another'
    await second
    expect(view.note).toBe('Another')
  })

  it('stays where it is while nothing can be kept, and an empty one is none', async () => {
    const { steps, view, ...control } = await running()
    view.note = 'Spout moved'
    control.askEnd()
    expect([await steps.keepNote(), view.note]).toEqual([false, 'Spout moved'])
    control.keep()
    view.note = '  '
    expect([await steps.keepNote(), view.note]).toEqual([true, null])
    expect(rig.backend.steps()).toEqual([])
  })
})

it('marks are counted, and an action has the label of the experiment', async () => {
  const { steps, view } = await running({ actions: [{ name: 'start_probes', label: 'Five dry trials' }] })
  rig.backend.onStep = ({ data, answer }) => {
    if (data.action === 'mark') rig.backend.happens('mark', 1)
    answer('operator_done', { result: {} })
  }
  await steps.mark()
  await steps.mark()
  expect(view.outcomes.mark).toMatchObject({ name: 'Set', text: 'mark 2' })
  await steps.action('start_probes')
  expect(steps.last).toEqual({ tone: 'good', name: 'Five dry trials', text: 'done' })
  await steps.mark()
  expect(steps.last!.name).toBe('Set')
})

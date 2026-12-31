// The pretended rig runtime of the states of the control window (test/control/standIn/runtime.ts, sessionV1.ts): a page that is right there has
// to be right in the program. So each of its messages has to be valid by the schemas of the link, its sums are those of its events, and
// withRuntime.test.ts holds its fields to those of the real one.
import { afterEach, describe, expect, it } from 'vitest'
import { createSessionV1, prepare, STARTS } from '../../control/standIn/sessionV1.ts'
import type { OptionsV1, SessionV1 } from '../../control/standIn/sessionV1.ts'
import { linkErrors } from '../../../src/protocol/validate.js'
import type { SessionStateData, ToldEvent } from '../../../src/protocol/linkTypes.ts'
import { shipped } from '../console/bothStandIns.ts'

const made: SessionV1[] = []
afterEach(() => { for (const one of made.splice(0)) one.free() })
async function session(name = 't-maze-alternation', options: Partial<OptionsV1> = {}): Promise<SessionV1> {
  const content = shipped(name), one = createSessionV1(await prepare(content), { name, content, askedAt: Date.UTC(2026, 11, 24, 21, 30), ...options })
  made.push(one)
  return one
}
/** Plays it to a time, and gives the last message. Each has to be valid, with the events that it brings */
function play(one: SessionV1, seconds: number, every = 1): SessionStateData {
  let told = 0, last: SessionStateData = { state: 'idle' }
  for (let t = 0; t <= seconds + 1e-6; t += every) {
    one.advanceTo(t)
    const events = one.events.slice(told)
    told = one.events.length
    last = { ...one.said(t), ...events.length && { events } } as SessionStateData
    expect(linkErrors({ type: 'session.state', t: Math.round(7e9 + 1e6 * t), data: last })).toEqual([])
  }
  return last
}
const eventsOf = (one: SessionV1, kind: string) => one.events.flatMap(({ event }) => event?.kind === kind ? [event as Extract<NonNullable<ToldEvent['event']>, { kind: 'trial_end' }> & { [more: string]: any }] : [])

describe('a pretended session of v1', () => {
  it.each([
    ['t-maze-alternation', ['maze'], 240], ['y-maze-gratings', ['left', 'right', 'leftNegative', 'rightNegative'], 240], ['context-random', ['dots', 'bars'], 600],
  ] as const)('runs the task of %s, and tells it as the link does', async (name, worlds, seconds) => {
    const one = await session(name), { telemetry, state } = play(one, seconds), trials = eventsOf(one, 'trial_end')
    expect([state, telemetry!.trials]).toEqual(['running', trials.length])
    expect(trials.length).toBeGreaterThan(15)
    expect(trials.every(({ world, block, outcome }) => (worlds as readonly string[]).includes(world!) && block && outcome)).toBe(true)
    const given = eventsOf(one, 'output').filter(({ outcome }) => (outcome as string) === 'done')
    expect(telemetry!.water).toEqual({ open_us: given.reduce((sum, { width_us }) => sum + width_us, 0), rewards: given.length, manual: 0 })
    // An animal that errs now and then
    const kinds = new Set(trials.map(({ outcome }) => outcome))
    expect(kinds.size).toBeGreaterThan(1)
  })

  it('goes the same way for one seed', async () => {
    const [a, b, c] = [await session(), await session(), await session('t-maze-alternation', { seed: 9 })]
    for (const one of [a, b, c]) one.advanceTo(200)
    expect(b.events).toEqual(a.events)
    expect(c.events).not.toEqual(a.events)
  })

  it('starts step by step, and no further than somebody lets it', async () => {
    const said = async (at: number, faults = {}) => { const { state, scene } = play(await session('t-maze-alternation', { faults }), at, 0.1); return [state, scene].join(' ') }
    expect(await said(STARTS.configured - 0.2)).toBe('idle ')
    expect([await said(2), await said(3), await said(4), await said(6), await said(10)]).toEqual(['configured absent', 'armed absent', 'armed loading', 'armed ready', 'running ready'])
    expect([await said(30, { hold: 'configured' }), await said(30, { hold: 'loading' }), await said(30, { hold: 'ready' })]).toEqual(['configured absent', 'armed loading', 'armed ready'])
    expect(play(await session('t-maze-alternation', { faults: { fails: { after: 2.4, reason: 'arming failed: no COM3' } } }), 5)).toMatchObject({ state: 'aborted', reason: 'arming failed: no COM3' })
  })

  it('has all that can go wrong', async () => {
    const one = await session('t-maze-alternation', { faults: {
      gaps: [{ from: 30, to: 33 }], lost: [[40, 12]], late: [50, 51], worker: 52, clockFails: 60, openFrom: 300, isCalibrated: true, mostMs: 600, full: 80, breaks: { at: 200, reason: 'the stimulus window was minimised', by: 'launcher' }
    } })
    const last = play(one, 210)
    expect(new Set(one.events.flatMap(({ alarm }) => alarm?.code ?? []))).toEqual(new Set(['samples_silent', 'worker_late', 'frame_clock', 'file_lost', 'reward_not_given']))
    expect(last).toMatchObject({
      state: 'aborted', reason: 'the stimulus window was minimised', ended_by: 'launcher', telemetry: { samples_lost: 12, late_frames: 2, clock_check: 'fail', water: { open_us: 600_000, rewards: 10 }, water_limits: { left_us: 0 } }
    })
    expect(last.telemetry!.water!.refused).toBeGreaterThan(3)
    expect(last.telemetry!.water!.volume_ul).toBeCloseTo(10 * 4.7, 0) // 60 ms each
  })

  it('has a line that waits for the next trial, as long as it is not taken back, and moves then', async () => {
    const one = await session('hallway02', { script: [[20, { set: { trialEndCm: 40 } }], [20.2, { set: { trialEndCm: 70 } }], [20.4, { set: { trialEndCm: 30 } }]] })
    const task = (t: number) => { const { trial, variables, waits } = play(one, t, 0.1).telemetry!.task!; return { trial, at: variables!.trialEndCm, waits } }
    const { trial } = task(20.1)
    expect([task(20.1), task(20.3), task(20.5)]).toEqual([{ trial, at: 70, waits: { trialEndCm: 40 } }, { trial, at: 70, waits: undefined }, { trial, at: 70, waits: { trialEndCm: 30 } }])
    expect(task(60)).toEqual({ trial: expect.any(Number), at: 30, waits: undefined })
    const ends = eventsOf(one, 'trial_end').map(({ values }) => (values as Record<string, number>).trialEndCm)
    expect(ends).toEqual(ends.map((_, i) => i < trial! ? 70 : 30))
  })

  it('is rolled in a rehearsal by the walker, or by a person with the keys, and by nobody else', async () => {
    const one = await session('t-maze-alternation', { rehearsal: true, faults: { noPlace: true } }), answers: unknown[] = []
    const ask = (action: object) => { one.command('monitor-1', 'a', action as never, undefined, (type, data) => { answers.push({ type, ...data }) }) }
    const pose = () => one.said(t).telemetry!.pose!
    let t = 12
    expect(play(one, t, 0.1)).toMatchObject({ state: 'running', rehearsal: true, simulated: ['motion', 'reward'], telemetry: { distance_cm: 0 } })
    expect([one.said(t).driver, one.said(t).port, one.events.flatMap(({ warning }) => warning?.code ?? [])]).toEqual([undefined, undefined, ['data_elsewhere']])
    ask({ walker: { on: true } })
    for (; t < 60; t += 0.1) one.advanceTo(t)
    expect(one.said(t)).toMatchObject({ driver: 'walker', telemetry: { water: { manual: 0 } } })
    expect(one.said(t).telemetry!.water!.rewards).toBeGreaterThan(4)
    // At half the full speed it turns by 60 degrees in a second. A key that is let go moves nothing half a second later
    const { yaw } = pose()
    for (const until = t + 1; t < until; t += 0.1) { ask({ drive: { forward: 0, left: 0, turn: 0.5 } }); one.advanceTo(t) }
    expect(one.said(t).driver).toBe('keys')
    expect(Math.abs(Math.cos(pose().yaw - yaw) - 0.5)).toBeLessThan(0.1)
    one.advanceTo(t += 0.6)
    expect(one.said(t).driver).toBeUndefined()
    // How it rolled is in no record
    expect(one.events.flatMap(({ request }) => request ? Object.keys(request.action) : [])).toEqual(['walker'])

    const real = await session()
    play(real, 12)
    real.command('monitor-1', 'a', { walker: { on: true } } as never, undefined, (type, data) => { answers.push({ type, ...data }) })
    expect(answers.at(-1)).toMatchObject({ type: 'error', message: 'No rehearsal is running, and in a session only the animal rolls the ball.' })
  })

  it('does what an operator asks for, and answers', async () => {
    const one = await session('y-maze-gratings'), answers: unknown[] = [], ask = async (action: object, trial?: number) => {
      let answer: unknown
      one.command('monitor-1', 'a', action as never, trial, (type, data) => { answer = { type, ...data } })
      await Promise.resolve()
      await Promise.resolve()
      if (!answer) { t += 1; one.advanceTo(t) }
      answers.push(answer)
    }
    let t = 40
    play(one, t)
    for (const action of [{ note: { text: 'Spout' } }, { freeze: true }, { switchWorld: 'left' }, { switchWorld: 'attic' }, { set: { pause: 5 } }, { reward: { durationMs: 40 } }, { reward: { durationMs: 900 } }, { reward: { volumeUl: 5 } }]) await ask(action)
    expect(answers).toMatchObject([
      { type: 'ack' }, { type: 'ack' }, { type: 'ack' }, { type: 'error', code: 'refused' }, { type: 'ack' }, { type: 'ack', outcome: 'done', width_us: 40_000 },
      { type: 'error', message: 'A pulse of 900 ms is too long for this rig, whose valve may be open for 300 ms at a time (safety.reward.maxPulseMs).' }, { type: 'error', message: expect.stringMatching(/^The rig file has no calibration/) },
    ])
    expect(play(one, 0) && one.said(t)).toMatchObject({ telemetry: { task: { world: 'left', held_by: expect.arrayContaining(['operator']), variables: { pause: 5 } }, water: { manual: 1 } } })
    one.command('monitor-1', 'b', { endSession: {} }, undefined, () => {})
    expect(one.said(t)).toMatchObject({ state: 'complete', ended_by: 'operator' })
  })
})

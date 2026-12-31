// The control window's end of the link to the rig runtime of v1 (src/console/runtimeLink.ts, runtimeNews.ts, alarmWords.ts) against a
// stand-in for the runtime, in virtual time: how a session of v1 looks in the words of v0.3, what becomes of a connection that
// breaks, and what becomes of a step. sessionRuntime.test.ts has the real runtime.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endWords, inWords, KNOWN_ALARMS, warningOf } from '../../../src/console/alarmWords.ts'
import { createRuntimeLink } from '../../../src/console/runtimeLink.ts'
import { createReader } from '../../../src/console/runtimeNews.ts'
import type { SessionEvent, SessionStatus, Step } from '../../../src/console/sessionLink.js'
import type { PositionRow } from '../../../src/console/plan.ts'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import type { SessionStateData } from '../../../src/protocol/linkTypes.ts'
import { runtimeStandIn, START, TOKEN } from './runtimeStandIn.ts'
import type { AskedCommand, RuntimeStandIn } from './runtimeStandIn.ts'

const FOLDER = 'D:\\data\\ses-20261225T090000_rig-sim'
let runtime: RuntimeStandIn
beforeEach(() => {
  runtime = runtimeStandIn()
  vi.spyOn(console, 'error').mockImplementation((...words) => { throw new Error(words.join(' ')) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** What comes of something when a bit of time goes by */
async function after<T>(promise: Promise<T>, ms = 200): Promise<T> {
  await pass(ms)
  return await promise
}

/** A link, and what it gives on, in order */
async function watching(more: Partial<Parameters<typeof createRuntimeLink>[0]> = {}) {
  const news = { links: [] as string[], states: [] as string[], statuses: [] as SessionStatus[], events: [] as SessionEvent[], rows: [] as PositionRow[], licks: [] as Array<[count: number, t: number]>, steps: [] as Step[] }
  const link = createRuntimeLink({
    url: runtime.url, token: TOKEN, folder: FOLDER, ...more,
    onLink: (state, words) => { news.links.push(words ? `${state}: ${words}` : state) },
    onStatus: (status, state) => { news.states.push(state); news.statuses.push(status) },
    onEvents: (events) => { news.events.push(...events) },
    onPositions: (rows, world) => { expect(rows.every(row => row[6] === world)).toBe(true); news.rows.push(...rows) },
    onLicks: (count, t) => { news.licks.push([count, t]) },
    onStep: (step) => { news.steps.push(step) }
  })
  link.connect()
  await pass(0)
  return {
    link, news, state: () => news.states.at(-1), status: () => news.statuses.at(-1)!, kinds: () => news.events.map(({ kind }) => kind),
    outcomes: () => news.steps.map(({ id, outcome }) => `${id} ${outcome}`)
  }
}

// ---- the session ----

describe('a session of v1', () => {
  it('is told with the fields of v0.3, and what it has besides', async () => {
    const { news, status, state } = await watching()
    expect([news.links, news.states]).toEqual([['connecting', 'observing'], []]) // the runtime has none yet
    runtime.begin({ port: 'COM3', isRunning: false })
    await pass(1000)
    expect([...new Set(news.states)]).toEqual(['starting'])
    expect(status()).toMatchObject({
      isV1: true, state: 'starting', sessionId: 'ses-20261225T090000_rig-sim', experiment: 'context-a-b-a.experiment.json', maze: null, startedAt: START,
      trials: 0, rewards: 0, manualRewards: 0, waterMs: null, samples: { count: 0, perSecond: 0, ageMs: null, lost: 0 }, port: 'COM3', valve: { available: false },
      dataFile: FOLDER, dataBytes: 0, distance: 0, scene: 'absent', window: { connected: false, ageMs: null, lateFrames: 0, warnings: [] },
      position: { x: 0, z: 0, y: 0, heading: 0, speed: 0 }, frozen: false, blank: false, steps: [], settings: [], actions: []
    })
    for (const field of ['endedAt', 'endedBy', 'error', 'world', 'taskState', 'heldBy', 'variables', 'reward', 'whyNot', 'waterUl', 'falls', 'unwritten']) expect(status()).not.toHaveProperty(field)
    await pass(7000)
    runtime.scene = 'loading'
    await pass(100)
    expect(status()).toMatchObject({ scene: 'loading', window: { connected: true } })

    runtime.begin({ session: 'ses-2', port: 'COM3' })
    runtime.trialStart(1, { block: 'main', variables: { laps: 3, side: 'left' } })
    runtime.happens('task_state', { state: 'run', from: null })
    runtime.goes([0, 60], [0, 59], [0, 58])
    Object.assign(runtime.numbers, {
      samples: 2029, samples_lost: 2, sample_age_us: 1870, pose_age_us: 12_100, late_frames: 3, frame_rate_hz: 59.98, distance_cm: 214.7, bytes_on_disk: 1_048_576, falls: 1,
      pose: { seq: 2028, world: 'contextA', x: -0.4, feet_y: 1.5, z: 58, yaw: 0.07 }
    })
    runtime.numbers.task = { ...runtime.numbers.task!, held_by: ['operator', 'task'], black_by: ['task'], reward: { duration_ms: 70 } }
    await pass(100)
    expect(state()).toBe('running')
    expect(status()).toMatchObject({
      isV1: true, state: 'running', sessionId: 'ses-2', experiment: 'context-a-b-a.experiment.json', maze: null, startedAt: START + 8100,
      trials: 0, rewards: 0, manualRewards: 0, waterMs: 0, falls: 1, distance: 214.7, samples: { count: 2029, perSecond: 250, ageMs: 1.9, lost: 2 }, port: 'COM3',
      valve: { available: true }, dataFile: FOLDER, dataBytes: 1_048_576, scene: 'ready', window: { connected: true, ageMs: 12.1, fps: 60, lateFrames: 3, warnings: [] },
      position: { x: -0.4, z: 58, y: 1.5, heading: 0.07, speed: 20 }, frozen: true, blank: false,
      steps: ['reward', 'teleport', 'freeze', 'display', 'run', 'note', 'mark', 'endSession'],
      settings: [], actions: [],
      world: 'contextA', block: 'main', taskState: 'run', heldBy: ['operator', 'task'], blackBy: ['task'], variables: { laps: 3, side: 'left' }, reward: { ms: 70 }
    })
  })

  it('is called as the main process calls it, which knows the file and the animal', async () => {
    const { status } = await watching({ experiment: '7 arms (new)', animal: 'M/0417' })
    runtime.begin({ experiment: 'x_7_arms__new_' })
    await pass(100)
    expect([status().experiment, status().animal]).toEqual(['7 arms (new).experiment.json', 'M/0417'])
    const other = await watching({ animal: null })
    await pass(100)
    expect(other.status().experiment).toBe('x_7_arms__new_.experiment.json')
    expect(other.status()).not.toHaveProperty('animal')
  })

  it('offers what the file says of its task, once that has been read', async () => {
    let read = (_: string) => {}
    const { status } = await watching({ design: () => new Promise<string>((resolve) => { read = resolve }) })
    runtime.begin()
    runtime.trialStart(1, { variables: { choice: 'none', correction: false, laps: 3, pause: 2 } })
    await pass(100)
    // Without it nobody knows what the operator may set
    expect([status().settings, status().steps.includes('set'), status().trials, status().offers]).toEqual([[], false, 0, undefined])
    read(JSON.stringify({ worlds: { a: {} }, task: {
      variables: { pause: { initial: 2, setting: { label: 'Pause', unit: 's', min: 1, max: 9 } }, laps: { initial: 0, resetEachTrial: true }, choice: { enum: ['none', 'left'], initial: 'none', resetEachTrial: true }, correction: { initial: false } },
      stateMachine: { states: { run: { entry: [{ trial: 'start' }, { reward: { durationMs: 45 } }, { trial: { end: 'hit' } }] } } }
    } }))
    await pass(200)
    expect(status()).toMatchObject({ settings: [{ name: 'pause', label: 'Pause', unit: 's', min: 1, max: 9, value: 2 }], reward: { ms: 45 }, offers: { hasTrials: true, outcomes: ['hit'] } })
    expect(status().steps).toContain('set')
    expect(status().actions).toEqual([])
  })

  it('offers the buttons of the file, and presses them by their names: for the trial that the page shows if it is about that', async () => {
    const buttons = { probes: { label: 'Five probes', do: [{ set: { left: 5 } }] }, skip: { label: 'Skip this trial', do: [{ trial: { end: 'skipped' } }] }, away: { label: 'Away', do: [{ switchWorld: 'a' }] } }
    const { link, news, status } = await watching({ design: async () => JSON.stringify({ worlds: { a: {} }, task: { variables: { left: { initial: 0 } }, buttons, stateMachine: { states: {} } } }) })
    runtime.begin()
    runtime.trialStart(4)
    await pass(200)
    expect(status().actions).toEqual([{ name: 'probes', label: 'Five probes' }, { name: 'skip', label: 'Skip this trial' }, { name: 'away', label: 'Away' }])
    for (const name of ['probes', 'skip', 'away']) void link.step('run', { name })
    await pass(100)
    expect(runtime.commands.map(({ action, trial }) => [action, trial])).toEqual([[{ press: 'probes' }, undefined], [{ press: 'skip' }, 4], [{ press: 'away' }, 4]])
    expect(await link.step('run', { name: 'label' })).toMatchObject({ outcome: 'refused', words: 'The experiment offers no action label' })
    // Its event has the name in the file; what stands on it knows the page
    runtime.tell({ request: { client: 'monitor-9', id: 'y', action: { press: 'probes' }, outcome: 'done' } })
    await pass(100)
    expect(news.events.at(-1)).toMatchObject({ kind: 'operator', action: 'run', name: 'probes' })
  })

  it('knows one reward by the setting that says it: a change counts at once, and not only from the next reward on', async () => {
    const { status } = await watching({ design: async () => JSON.stringify({ worlds: { a: {} }, task: {
      variables: { rewardMs: { initial: 70, setting: { label: 'Reward', min: 20, max: 300 } } }, stateMachine: { states: { run: { entry: [{ reward: { durationMs: { var: 'rewardMs' } } }] } } }
    } }) })
    runtime.begin()
    await pass(200)
    expect(status().reward).toEqual({ ms: 70 })
    runtime.trialStart(1, { variables: { rewardMs: 70 } })
    runtime.numbers.task = { ...runtime.numbers.task!, reward: { duration_ms: 70 }, variables: { rewardMs: 120 } }
    await pass(1200)
    expect(status()).toMatchObject({ reward: { ms: 120 }, settings: [{ name: 'rewardMs', unit: '', value: 120 }] })
  })

  it('has what waits for the next trial beside what holds, and says of the step from which trial on it counts', async () => {
    const setting = { label: 'Trial ends at', unit: 'cm', min: 20, max: 90, applies: 'nextTrial' }
    const { status, news } = await watching({ design: async () => JSON.stringify({ worlds: { a: {} }, task: {
      variables: { endCm: { initial: 70, setting }, ms: { initial: 70, setting: { label: 'Reward', min: 20, max: 300 } } }, stateMachine: { states: { run: { entry: [{ trial: 'start' }] } } }
    } }) })
    runtime.begin()
    runtime.trialStart(3, { variables: { endCm: 70, ms: 70 } })
    await pass(200)
    expect(status().settings).toMatchObject([{ name: 'endCm', value: 70, applies: 'nextTrial' }, { name: 'ms', value: 70 }])
    expect(status().settings.some(one => 'waiting' in one)).toBe(false)
    news.events.length = 0
    runtime.numbers.task = { ...runtime.numbers.task!, waits: { endCm: 50 } }
    for (const set of [{ endCm: 50 }, { ms: 90 }] as Array<Record<string, number>>) runtime.tell({ request: { client: 'monitor-9', id: 'x', action: { set }, outcome: 'done' } } as Parameters<typeof runtime.tell>[0])
    await pass(100)
    expect(status().settings[0]).toMatchObject({ value: 70, waiting: 50 })
    expect(news.events).toMatchObject([{ action: 'set', name: 'endCm', value: 50, result: { fromTrial: 4 } }, { action: 'set', name: 'ms', value: 90, result: {} }])
    runtime.trialEnd('hit', 1000)
    runtime.numbers.task = { ...runtime.numbers.task!, waits: undefined }
    runtime.trialStart(4, { variables: { endCm: 50, ms: 90 } })
    await pass(100)
    expect(status().settings).toMatchObject([{ value: 50 }, { value: 90 }])
    expect(status().settings[0]).not.toHaveProperty('waiting')
  })

  it('says of an experiment without a task that nobody counts its trials, and offers nothing to set', async () => {
    const { status } = await watching({ design: async () => '{"worlds": {"a": {}}}' })
    runtime.begin()
    await pass(200)
    expect([status().trials, status().settings, status().steps.includes('set'), status().steps.includes('note')]).toEqual([null, [], false, true])
  })

  it('has the limits of the water, in the units of the page, and the place on which the animal was put', async () => {
    const { status } = await watching()
    runtime.begin()
    runtime.numbers.water_limits = { longest_us: 300_000, gap_us: 250_000, most_us: 60_000_000, left_us: 12_345_600, volumes_ul: [0.9, 13.2] }
    runtime.numbers.water = { open_us: 0, rewards: 4, manual: 0 }
    runtime.numbers.task = { ...runtime.numbers.task!, spawn: 'far' }
    await pass(100)
    expect(status()).toMatchObject({ waterLimits: { longestMs: 300, gapMs: 250, mostMs: 60_000, leftMs: 12_345.6, ul: [0.9, 13.2] }, spawn: 'far' })
  })

  it('counts the water that did not come as it should, and nothing that is as it should be', async () => {
    const { status } = await watching(), no = (more: object) => runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'Too long.', ...more })
    runtime.begin()
    runtime.trialStart(1)
    runtime.pulse(70)
    await pass(100)
    for (const field of ['waterRefused', 'waterCut', 'waterUnsure']) expect(status()).not.toHaveProperty(field)
    no({})
    no({ source: 'operator' }) // whose answer says so
    no({ source: 'operator', button: 'drops' }) // which the animal has not earned
    runtime.pulse(20, { outcome: 'truncated', reason: 'Its device has closed the valve too early.' })
    runtime.pulse(21, { outcome: 'truncated', source: 'operator', reason: 'Its device has closed the valve too early.' })
    runtime.pulse(0, { outcome: 'unresolved', width_us: null })
    runtime.pulse(0, { outcome: 'failed', width_us: null, source: 'operator', button: 'drops' })
    runtime.pulse(0, { outcome: 'failed', width_us: null, source: 'operator' }) // whose step says so
    runtime.happens('trial_void', { trial: 1, reason: 'worker_silent' })
    no({}) // a trial that does not count gets none
    runtime.trialEnd('hit')
    runtime.trialStart(2)
    no({})
    no({ reason: 'The session is ending.' })
    // The runtime counts those as well
    runtime.numbers.water = { ...runtime.numbers.water!, refused: 4 }
    await pass(100)
    expect(status()).toMatchObject({ waterRefused: 2, waterCut: 2, waterUnsure: 2 })
  })

  it('tells of the licks as they come, and not of those from before this window', async () => {
    runtime.begin()
    runtime.numbers.licks = { count: 7, level: 0 }
    const { news, status } = await watching()
    await pass(100)
    expect([status().licks, news.licks]).toEqual([{ count: 7, level: 0 }, []])
    const t = Date.now()
    for (const count of [7, 9, 9, 10]) {
      runtime.numbers.licks = { count, level: 1 }
      await pass(100)
    }
    expect(news.licks).toEqual([[2, t + 200], [1, t + 400]])
  })

  it('says of the valve, the water and the samples what the runtime does, and no more', async () => {
    const { status } = await watching()
    runtime.device = { profile: 'legacy-v0.3', completeness: 'received', integrity: 'parse-only', seq_source: 'host', time_source: 'host', period_us: 50_000, n_axes: 3 }
    runtime.begin({ numbers: { valve: { available: false, reason: 'The card Dev1 does not answer.' } } })
    for (const unknown of ['water', 'samples_lost', 'frame_rate_hz', 'pose_age_us', 'distance_cm', 'bytes_on_disk'] as const) delete runtime.numbers[unknown]
    await pass(1000)
    expect([status().samples, status().ball!.completeness]).toEqual([{ count: 1, perSecond: 250, ageMs: 2 }, 'received']) // its losses nobody can see
    expect(status().window).toMatchObject({ connected: true, ageMs: null, lateFrames: 0, warnings: [] })
    expect(status().window).not.toHaveProperty('fps')
    for (const field of ['distance', 'dataBytes', 'waterUl', 'licks']) expect(status()).not.toHaveProperty(field)
    expect(status()).toMatchObject({ valve: { available: false, reason: 'The card Dev1 does not answer.' }, waterMs: null, rewards: 0 })
    expect(status().steps).not.toContain('reward')
    runtime.numbers.valve = { available: true, open: false, may_be_open: true }
    runtime.numbers.water = { open_us: 210_400, volume_ul: 13.8, rewards: 2, manual: 1, unmeasured: 1 }
    await pass(100)
    expect(status()).toMatchObject({ valve: { available: true, mayBeOpen: true }, waterMs: 210, waterUnmeasured: 1, waterUl: 13.8, rewards: 2, manualRewards: 1 })
    delete runtime.numbers.valve
    await pass(100)
    expect(status().valve).toEqual({ available: false }) // without a reason: it is not known
  })

  it('runs from its first sample on, and is over at its last state, with who ended it and why', async () => {
    const begin = async (session: string) => {
      runtime.begin({ session, isRunning: false })
      await pass(6000)
      runtime.scene = 'ready'
      runtime.enter('running')
      await pass(5000)
    }
    const { status, news } = await watching()
    const last = () => news.events.at(-1)
    await begin('a')
    expect([status().state, status().startedAt]).toEqual(['running', START + 6000])
    runtime.enter('stopping', 'the task has ended (maxTrials)', 'task')
    await pass(100)
    expect(status()).toMatchObject({ state: 'running', steps: [] }) // it is being ended
    runtime.enter('complete')
    await pass(0)
    expect(status()).toMatchObject({ state: 'ended', endedBy: 'task', endReason: 'all its trials are done', endedAt: START + 11_100 })
    expect(status()).not.toHaveProperty('error')
    expect(last()).toEqual({ t: START + 11_100, kind: 'end', trial: 0, endedBy: 'task', endReason: 'all its trials are done' })

    for (const [reason, by, how, wanted] of [
      ['an operator ended the session (monitor-1)', 'operator', 'complete', { endedBy: 'operator' }],
      ['the program was closed', 'launcher', 'complete', { endedBy: 'program', endReason: 'three-maze was closed' }],
      ['the operator ended the session', 'launcher', 'complete', { endedBy: 'operator' }], // from a window that had lost sight of it
      ['the task has ended (maxDuration)', 'task', 'complete', { endedBy: 'task', endReason: 'its time is over' }]
    ] as const) {
      const other = await watching()
      runtime.begin({ session: reason.slice(0, 5).replace(' ', '') + by })
      runtime.enter('stopping', reason, by)
      runtime.enter(how)
      await pass(0)
      const { endedBy, endReason, error } = other.status()
      expect([other.status().state, { ...(endedBy && { endedBy }), ...(endReason && { endReason }), ...(error && { error }) }]).toEqual(['ended', wanted])
    }
    for (const [reason, by, wanted] of [
      ['the scene has gone without a word, as when its window crashes (close code 1006)', 'scene', { endedBy: 'window', error: 'The window of the stimulus has gone', ending: { mark: 'stimulus gone', todo: 'Run it again' } }],
      ['the scene has gone (1000: a frame could not be drawn: x)', 'scene', { endedBy: 'window', error: 'The window of the stimulus has gone: a frame could not be drawn: x' }],
      ['the stimulus window was closed', 'launcher', { endedBy: 'window', error: 'The window of the stimulus was closed' }],
      ['the rig runtime did not answer for 5 s', 'launcher', { endedBy: 'program', error: 'The rig runtime did not answer for 5 s, and three-maze has ended it' }],
      ['the task stopped: A reward cannot have the size 0.', 'task', { endedBy: 'task', error: 'A mistake in the experiment has stopped its task: A reward cannot have the size 0' }]
    ] as const) {
      const other = await watching()
      runtime.begin({ session: `a${wanted.error.length}` })
      runtime.enter('aborted', reason, by)
      await pass(0)
      expect(other.status()).toMatchObject({ state: 'ended', ...wanted })
      expect(other.news.events.at(-1)).toMatchObject({ kind: 'end', ...wanted })
    }
  })

  it('that never ran has failed, with the reason', async () => {
    const { status, news } = await watching()
    runtime.begin({ isRunning: false })
    runtime.enter('aborted', 'arming failed: could not open port COM3')
    await pass(0)
    expect(status()).toMatchObject({ state: 'failed', error: 'Arming failed: could not open port COM3', endedAt: START })
    expect(news.events).toEqual([{ t: START, kind: 'failed', trial: 0, error: 'Arming failed: could not open port COM3' }])
  })

  it('gives a status at once when a person would notice, and once a second otherwise', async () => {
    const { news, status } = await watching()
    runtime.begin()
    runtime.trialStart(1)
    await pass(950)
    const count = () => news.statuses.splice(0).length
    count()
    await pass(5000)
    expect(count()).toBe(5)
    for (const change of [
      () => { runtime.numbers.task = { ...runtime.numbers.task!, black_by: ['task'] } }, () => { runtime.numbers.task = { ...runtime.numbers.task!, world: 'contextB' } },
      () => { runtime.numbers.valve = { available: true, may_be_open: true } }, () => { runtime.numbers.task = { ...runtime.numbers.task!, variables: { laps: 4 } } },
      () => { runtime.happens('fall') }, () => { runtime.scene = 'gone' }
    ]) {
      await pass(300)
      count()
      change()
      await pass(100)
      expect(count()).toBeGreaterThanOrEqual(1)
    }
    // Numbers alone wait. If then nothing more comes, the newest are given all the same
    await pass(1000)
    runtime.numbers.samples = 777
    count()
    await pass(100)
    expect(count()).toBe(0)
    runtime.hang()
    await pass(400)
    expect(status().samples.count).toBe(777)
  })
})

describe('the events', () => {
  it('have the kinds of v0.3, with the trials as the experiment has them', async () => {
    const { news, kinds } = await watching()
    runtime.begin()
    await pass(500)
    runtime.trialStart(1, { block: 'main' })
    runtime.happens('task_state', { state: 'run', from: null })
    await pass(5000)
    runtime.happens('reward', { trial: 1, duration_ms: 70 })
    runtime.trialEnd('hit', 5_004_000)
    await pass(70)
    runtime.pulse(70.21)
    runtime.pulse(null, { volume_ul: 3.1 })
    runtime.pulse(31, { outcome: 'truncated', reason: 'The session has ended.' })
    await pass(100)
    expect(kinds()).toEqual(['start', 'trial_start', 'trial_end', 'reward', 'reward', 'reward'])
    const [start, began, ended, ...water] = news.events
    expect(start).toEqual({ t: START, kind: 'start', trial: 0 })
    expect(began).toEqual({ t: START + 500, kind: 'trial_start', trial: 1, world: 'contextA', block: 'main', params: {}, factors: {} })
    expect(ended).toEqual({
      t: START + 5500, kind: 'trial_end', trial: 1, durationS: 5.004, rewarded: false, outcome: 'hit', world: 'contextA', block: 'main', values: { laps: 1 }
    })
    expect(water).toMatchObject([{ t: START + 5570, trial: 1, ms: 70.2, manual: false }, { ms: 70, isAsked: true, ul: 3.1 }, { ms: 31, isCut: true }])
    expect(water[0]).not.toHaveProperty('isAsked')

    // Water that has come before the end of its trial
    runtime.trialStart(2)
    runtime.pulse(70)
    runtime.trialEnd('hit')
    runtime.trialStart(3)
    runtime.trialEnd(null)
    await pass(100)
    expect(news.events.filter(({ kind }) => kind === 'trial_end').map(({ trial, rewarded, outcome }) => [trial, rewarded, outcome])).toEqual([[1, false, 'hit'], [2, true, 'hit'], [3, false, null]])
    expect(news.statuses.at(-1)).toMatchObject({ trials: 3, rewards: 4, lastTrialAt: START + 5670, lastRewardAt: START + 5670 })
  })

  it('tell of a reward that did not come', async () => {
    const { news } = await watching()
    runtime.begin()
    runtime.trialStart(1)
    runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'The last pulse ended 80 ms ago, and this rig wants 250.' })
    runtime.pulse(0, { outcome: 'unresolved', width_us: null, reason: 'Nobody knows how much water came: its device hangs.' })
    runtime.tell({ alarm: { source: 'reward', code: 'water_unknown', reason: 'Nobody knows how much water came: its device hangs.' } }) // once more
    runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'The session is ending.' }) // which its end has cut off
    runtime.pulse(0, { outcome: 'refused', width_us: null, source: 'operator', reason: 'Too long.' }) // whose answer says so
    runtime.pulse(400, { action: 'prime', source: 'operator' }) // which is no reward
    runtime.pulse(0, { outcome: 'refused', width_us: null, source: 'operator', button: 'drops', reason: 'Too long.' }) // its answer says only that it was pressed
    await pass(100)
    expect(news.events.slice(2)).toMatchObject([
      { kind: 'warning', code: 'NO_WATER', trial: 1, text: 'No water in trial 1: the last pulse ended 80 ms ago, and this rig wants 250' },
      { kind: 'warning', code: 'WATER_UNKNOWN', text: 'Nobody knows how much water came: its device hangs' },
      { kind: 'warning', code: 'NO_WATER', isAtEnd: true, text: 'No water in trial 1: the session was ending' },
      { kind: 'warning', code: 'NO_WATER', trial: 1, text: 'No water in trial 1: too long', byHand: true }
    ])
    expect(news.events).toHaveLength(6)
    expect(news.events[2]).not.toHaveProperty('isAtEnd')

    // Before the first trial
    const other = await watching()
    runtime.begin({ session: 'another' })
    runtime.tell({ event: {
      kind: 'output', seq: 0, epoch: 0, t_dev_us: 0, world: 'contextA', cmd_id: 1, action: 'reward', outcome: 'refused', width_us: null, commanded_us: 70_000, source: 'task', reason: 'Too soon.'
    } })
    await pass(100)
    expect(other.news.events.at(-1)).toMatchObject({ kind: 'warning', code: 'NO_WATER', trial: 0, text: 'No water: too soon' })
  })

  it('tell of each reward that was cut short, and why, though its alarm comes only once', async () => {
    const { news } = await watching(), reason = 'The valve is kept closed as long as nothing is heard of the motion worker.'
    runtime.begin()
    runtime.trialStart(1)
    for (const more of [{}, { source: 'operator' as const, button: 'drops' }, { source: 'operator' as const }]) runtime.pulse(20, { outcome: 'truncated', reason, ...more })
    runtime.tell({ alarm: { source: 'reward', code: 'reward_cut_short', reason: `A reward of the task was cut short: ${reason}` } })
    await pass(100)
    const cut = { kind: 'warning', text: 'A reward was cut short: the valve is kept closed as long as nothing is heard of the stimulus', title: 'A reward was cut short' }, came = { kind: 'reward', ms: 20, isCut: true }
    expect(news.events.slice(2)).toMatchObject([{ ...came, manual: false }, cut, { ...came, manual: true }, { ...cut, byHand: true }, { ...came, manual: true, why: 'The valve is kept closed as long as nothing is heard of the stimulus' }])
    expect(news.events).toHaveLength(7)
  })

  it('book water of the task on no trial if it says that it belongs to none, whichever runs when it comes', async () => {
    const { news } = await watching()
    runtime.begin()
    runtime.trialStart(1)
    runtime.pulse(70, { trial: undefined }) // asked for before the first trial began
    runtime.pulse(40, { source: 'operator' })
    runtime.trialEnd('miss')
    await pass(100)
    expect(news.events.slice(2)).toMatchObject([{ kind: 'reward', trial: 0, manual: false }, { kind: 'reward', trial: 1, manual: true }, { kind: 'trial_end', trial: 1, rewarded: false }])
  })

  it('tell of a trial that does not count, and not once more of the water that it did not get', async () => {
    const { news } = await watching()
    runtime.begin()
    runtime.trialStart(1)
    runtime.happens('trial_void', { trial: 1, reason: 'worker_silent', silent_us: 262_400 })
    runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'Trial 1 does not count: nothing was heard of the motion worker for 0.3 s.' })
    runtime.tell({ alarm: { source: 'reward', code: 'reward_not_given', reason: 'A reward of the task was not given: Trial 1 does not count.' } })
    runtime.trialEnd('hit')
    runtime.trialStart(2)
    runtime.happens('trial_void', { trial: 2, reason: 'samples_silent', silent_us: 1_020_000 })
    await pass(100)
    expect(news.events.slice(2)).toMatchObject([
      { kind: 'trial_void', trial: 1, why: 'the stimulus stood still' }, { kind: 'trial_end', trial: 1, rewarded: false, outcome: 'hit' },
      { kind: 'trial_start', trial: 2 }, { kind: 'trial_void', trial: 2, why: 'no samples came from the ball' }
    ])
  })

  it('tell what an operator did, each step once, and by whom a trial was ended', async () => {
    const { news } = await watching()
    runtime.begin()
    runtime.trialStart(1)
    await pass(100)
    news.events.length = 0
    const by = { source: 'operator' as const }, did = (action: object, waited_us?: number) =>
      runtime.tell({ request: { client: 'monitor-9', id: 'x', action, outcome: 'done', ...(waited_us && { waited_us }) } } as Parameters<typeof runtime.tell>[0])
    runtime.happens('teleport_applied', { ...by, epoch: 1, spawn: 'start', x: 0, feet_y: 0, z: 84, yaw: 0 })
    did({ teleport: 'start' })
    runtime.happens('world_switch', { ...by, epoch: 1, from: 'contextA', to: 'contextB', spawn: 'start', transition: { type: 'cut' }, due_us: null })
    runtime.happens('teleport_applied', { ...by, epoch: 2, world: 'contextB', spawn: 'start', x: 0, feet_y: 0, z: 84, yaw: 0 })
    did({ switchWorld: 'contextB' })
    runtime.happens('teleport_applied', { epoch: 3, spawn: 'start', x: 0, feet_y: 0, z: 84, yaw: 0 }) // the task's own
    did({ freeze: true })
    did({ display: 'blank' })
    did({ set: { laps: 10, side: { add: 1 } } })
    did({ note: { text: '1/2 of the dose' } }, 400_000)
    did({ mark: { label: 'grooming' } })
    did({ reward: { durationMs: 40 } })
    runtime.trialEnd('by_hand', 1000, by)
    did({ trial: { end: 'by_hand' } })
    runtime.tell({ request: { client: 'monitor-9', id: 'y', action: { freeze: false }, outcome: 'refused', reason: 'The session is ending.' } })
    await pass(100)
    expect(news.events.map(({ t: _, trial: __, sentAt: ___, ...event }) => event)).toEqual([
      { kind: 'reset', cause: 'operator' }, { kind: 'operator', action: 'teleport', to: 'start', result: {} },
      { kind: 'world_switch', from: 'contextA', to: 'contextB', spawn: 'start', transition: { type: 'cut' }, byHand: true, isAtStart: true }, // in its first sample
      { kind: 'operator', action: 'run', name: 'Sent to the world contextB', result: {} },
      { kind: 'operator', action: 'freeze', on: true, result: {} }, { kind: 'operator', action: 'display', blank: true, result: {} },
      { kind: 'operator', action: 'set', name: 'laps', value: 10, result: {} }, { kind: 'operator', action: 'set', name: 'side', value: '{"add":1}', result: {} },
      { kind: 'note', text: '1/2 of the dose' }, { kind: 'mark', label: 'grooming' }, { kind: 'operator', action: 'reward', ms: 40, result: {} },
      { kind: 'trial_end', durationS: 0.001, rewarded: false, outcome: 'by_hand', world: 'contextA', block: null, values: { laps: 1 }, byHand: true },
      { kind: 'operator', action: 'run', name: 'Trial ended by hand', result: {} }
    ])
    // What had waited on its way was meant for the moment at which it was sent
    expect(news.events.find(({ kind }) => kind === 'note')).toMatchObject({ t: START - 300, sentAt: START - 300 })
  })

  it('are all there when the window opens in the middle, with the trial that runs', async () => {
    runtime.begin()
    runtime.tell({ warning: { device: 'ball', code: 'surface', message: 'sensor 1 sees no surface' } })
    for (let n = 1; n <= 3; n++) {
      await pass(10_000)
      runtime.trialStart(n)
      if (n < 3) runtime.trialEnd('hit', 9_000_000)
    }
    await pass(1050)
    const { news, kinds, status } = await watching()
    expect(news.links).toEqual(['connecting', 'observing'])
    expect(kinds()).toEqual(['start', 'warning', 'trial_start', 'trial_end', 'trial_start', 'trial_end', 'trial_start'])
    expect(news.events[1]!.text).toBe('The ball says: sensor 1 sees no surface')
    expect([news.events[0]!.t, news.events.at(-1)!.t, status().trials, status().startedAt]).toEqual([START, START + 30_000, 2, START])
  })

  it('stand before the end of the session if they came before it, and behind it if they came after', async () => {
    const { news } = await watching()
    runtime.begin()
    runtime.trialStart(1)
    await pass(100)
    news.events.length = 0
    runtime.hang() // so that all of it comes in one message
    runtime.trialEnd('hit')
    await pass(50)
    runtime.enter('stopping', 'the task has ended (maxTrials)', 'task')
    await pass(20)
    runtime.enter('complete')
    await pass(20)
    runtime.tell({ alarm: { source: 'link', code: 'last_frames_missing', reason: 'the render host sent no frames at the end of the session' } })
    runtime.goOn()
    expect(news.events.map(({ kind, t }) => [kind, t - START])).toEqual([['trial_end', 100], ['end', 170], ['warning', 190]])
  })

  it('are all there that matter if a window comes late to a long session, though the runtime no longer has the rest', async () => {
    runtime.keeps = 3
    runtime.begin()
    runtime.tell({ alarm: { source: 'recorder', code: 'file_lost', reason: 'pose.tsv can no longer be written, its lines from now on are lost: OSError: [Errno 28] No space left on device', about: 'pose.tsv' } })
    for (let n = 1; n <= 3; n++) {
      runtime.trialStart(n, { block: 'main' })
      runtime.pulse(70)
      runtime.trialEnd('hit')
    }
    await pass(1000)
    runtime.trialStart(4)
    for (let i = 0; i < 5; i++) runtime.happens('freeze', { freeze: i % 2 === 0 }) // the start of this trial goes, too
    await pass(1000)
    const { news, kinds, status } = await watching()
    expect(kinds()).toEqual(['start', 'warning', 'reward', 'trial_end', 'reward', 'trial_end', 'reward', 'trial_end', 'trial_start'])
    expect(news.events.filter(({ kind }) => kind === 'trial_end').map(({ trial, outcome, block, rewarded }) => [trial, outcome, block, rewarded])).toEqual([[1, 'hit', 'main', true], [2, 'hit', 'main', true], [3, 'hit', 'main', true]])
    expect(news.events.at(-1)).toMatchObject({ trial: 4, t: START + 1000, world: 'contextA' })
    expect(status().unwritten).toEqual(['pose.tsv is no longer written: the disk is full'])
  })

  it('are told as they are to a window that has heard nothing for a while', async () => {
    runtime.keeps = 3
    const { news } = await watching()
    runtime.begin()
    runtime.trialStart(1)
    await pass(100)
    runtime.breakOff()
    for (let i = 0; i < 8; i++) runtime.happens('freeze', { freeze: i % 2 === 0 })
    runtime.happens('fall')
    runtime.trialEnd('hit')
    await pass(1100)
    expect(news.events.map(({ kind }) => kind)).toEqual(['start', 'trial_start', 'fall', 'trial_end'])
  })

  it('say what an alarm means and what is to be done, for every alarm that the runtime has', () => {
    const page = readFileSync(path.resolve(import.meta.dirname, '../../../docs/data-format-v1.md'), 'utf8')
    const table = page.slice(page.indexOf('**The alarms by their codes.**')).split('\n\n')[1]!
    const codes = table.split('\n').slice(2).flatMap(row => [...row.split('|')[1]!.matchAll(/`(\w+)`/g)].map(([, code]) => code))
    expect(codes.length).toBeGreaterThan(10)
    expect(codes.filter(code => !KNOWN_ALARMS.includes(code!))).toEqual([])
    const told = (code: string, reason: string, about?: string) => warningOf({ source: 'link', code, reason, ...(about && { about }) })
    const words = (code: string, reason: string, about?: string) => { const { text, code: known } = told(code, reason, about); return known ? [text, known] : [text] }
    expect(words('file_lost', 'pose.tsv can no longer be written, its lines from now on are lost: OSError: [Errno 28] No space left on device', 'pose.tsv'))
      .toEqual(['pose.tsv is no longer written: the disk is full', 'DATA_LOST'])
    expect(words('file_lost', 'frames.tsv can no longer be written, its lines from now on are lost: OSError: [WinError 21] The device is not ready', 'frames.tsv'))
      .toEqual(['frames.tsv is no longer written: its disk or folder has gone', 'DATA_LOST'])
    expect(words('disk_nearly_full', 'the data disk is nearly full: it has room for about 14 min more of this session, 231 MB'))
      .toEqual(['The data disk is nearly full: it has room for about 14 min more of this session, 231 MB. Make room on it'])
    expect(words('stream_failed', "the motion device's stream failed: reading the port failed: SerialException: ClearCommError failed (PermissionError(13, 'Access is denied.', None, 5))"))
      .toEqual(["The ball can no longer be read: ClearCommError failed (PermissionError(13, 'Access is denied.', None, 5))", 'BALL_LOST'])
    expect(words('task_fault', 'the task stopped: A reward cannot have the size 0: it needs a number.')).toEqual(['The task has stopped: A reward cannot have the size 0: it needs a number.'])
    for (const code of KNOWN_ALARMS) {
      const { text, title = '', todo = '', rank } = told(code, 'the motion client did something: x', 'attic')
      expect(text).toMatch(/^[A-Za-z][^\n]{5,140}$/)
      expect(text).not.toMatch(/motion client|motion worker|motion device|undefined/)
      // Large on the page, and what to do about it (voice.ts)
      expect([code, title.length > 8 && title.length <= 32, /^[A-Z].{8,}[^.]$/.test(todo), rank !== undefined]).toEqual([code, true, true, true])
    }
    // One of a later version has its own words, and one about the valve is known by them
    expect(warningOf({ source: 'water', reason: 'the motion client waits for the valve.' })).toEqual({ text: 'The stimulus waits for the valve' })
    expect(warningOf({ source: 'water', reason: 'the valve did not answer: it may be open' })).toEqual({ text: 'The valve did not answer: it may be open', code: 'VALVE_MAY_BE_OPEN' })
    expect(inWords("8 requests still wait for the motion worker's answer.")).toBe('8 requests still wait for an answer of the stimulus')
    // Why the program itself ended a session (SHUTDOWN and PIPE_BROKE in the runtime)
    const process = readFileSync(path.resolve(import.meta.dirname, '../../../threemaze/runtime/process.py'), 'utf8')
    for (const [reason, words] of [
      ['the launcher asked the runtime to shut down', 'Three-maze has ended it'], ['the launcher is gone: its pipe to the runtime broke', 'Three-maze has stopped, or it has crashed']
    ] as const) expect([process.includes(`"${reason}"`), inWords(reason)]).toEqual([true, words])
  })

  it('say why a session has ended by itself, for every reason that the program and the runtime write down', () => {
    const files = { 'electron/v1Session.cjs': '', 'electron/runtime.cjs': '', 'electron/main.js': '', 'electron/sceneWindows.cjs': '', 'threemaze/runtime/process.py': '', 'threemaze/link/server.py': '' }
    for (const file of Object.keys(files) as Array<keyof typeof files>) files[file] = readFileSync(path.resolve(import.meta.dirname, '../../..', file), 'utf8').replace(/["'`]\s*\+?\s*\n\s*f?["'`]/g, '')
    for (const [file, inFile, said, mark] of [
      ['electron/v1Session.cjs', 'the stimulus window was minimised', '', 'stimulus minimised'], ['electron/v1Session.cjs', 'the stimulus window was hidden', '', 'stimulus hidden'],
      ['electron/v1Session.cjs', 'the stimulus window was closed', '', 'stimulus closed'], ['electron/v1Session.cjs', 'the screen of the stimulus has gone', '', 'screen gone'],
      ['electron/v1Session.cjs', 'the page of the stimulus window has died (', 'crashed)', 'stimulus crashed'], ['electron/v1Session.cjs', 'the page of the stimulus window could not be loaded (', 'ERR_FAILED)', 'stimulus not loaded'],
      ['electron/v1Session.cjs', 'the stimulus window cannot show the experiment: ', 'Unknown texture.', 'experiment not shown'], ['electron/v1Session.cjs', 'the program was closed', '', 'program closed'],
      ['electron/sceneWindows.cjs', 'the control window was closed', '', 'window closed'], ['electron/main.js', 'Windows was shut down, or its user has logged off', '', 'Windows shut down'],
      ['electron/runtime.cjs', 'the rig runtime did not answer for ', '5 s', 'runtime silent'], ['threemaze/runtime/process.py', 'the launcher asked the runtime to shut down', '', 'program closed'],
      ['threemaze/runtime/process.py', 'the launcher is gone: its pipe to the runtime broke', '', 'program crashed'], ['threemaze/runtime/process.py', 'the task stopped: ', 'A reward of 0.', 'mistake in the experiment'],
      ['threemaze/link/server.py', 'the scene has gone (', '1006)', 'stimulus gone'], ['threemaze/link/server.py', 'the scene has reported fewer than ', '10 frames in 3 s: its picture stands still, or its window is hidden', 'stimulus stood still'],
    ] as Array<[keyof typeof files, string, string, string]>) {
      const { text, mark: its } = endWords(inFile + said)
      expect([inFile, files[file].includes(inFile), its]).toEqual([inFile, true, mark])
      expect(text).not.toMatch(/launcher|motion|\.$|undefined/)
      expect(its.length).toBeLessThanOrEqual(26) // it has room in the list of sessions
    }
    expect(endWords('the stream of the motion device failed: the connection is lost')).toEqual({ text: 'The ball can no longer be read: the connection is lost', mark: 'ball gone', todo: 'Put its cable in again. Then run it again' })
    expect(endWords('something of a later version.')).toEqual({ text: 'Something of a later version', mark: 'ended by itself', todo: '' })
  })

  it('and the clock of the stimulus: its alarm, and as long as the check stands as failed', async () => {
    const { news, status } = await watching()
    runtime.begin()
    runtime.numbers.clock_check = 'fail'
    await pass(100)
    expect(status().window.warnings).toEqual(['The frames do not keep time'])
    runtime.tell({ alarm: { source: 'render', code: 'frame_clock', reason: 'the frame clock did not pass its check: 47 frames per second on a display of 60 Hz' } })
    await pass(100)
    const text = 'The frames do not keep time: 47 frames per second on a display of 60 Hz'
    expect([news.events.at(-1), status().window.warnings]).toEqual([expect.objectContaining({ t: START + 100, kind: 'warning', trial: 0, text, code: 'FRAME_CLOCK' }), [text]])
  })
})

it('positions have the world they are in, and the number of a trial only while it runs', async () => {
  const { news } = await watching()
  runtime.begin()
  runtime.goes([0, 80])
  await pass(100)
  runtime.trialStart(1)
  runtime.goes([0, 78], [0, 77])
  await pass(100)
  runtime.trialEnd('hit')
  runtime.goes([0, 76])
  runtime.numbers.task = { ...runtime.numbers.task!, world: 'contextB' }
  runtime.goes([0, 84])
  await pass(100)
  expect(news.rows).toEqual([
    [START, 0, 80, 0, 0, 0, 'contextA'], [START + 50, 0, 78, 0, 0, 1, 'contextA'], [START + 100, 0, 77, 0, 0, 1, 'contextA'],
    [START + 200, 0, 76, 0, 0, 0, 'contextA'], [START + 200, 0, 84, 0, 0, 0, 'contextB']
  ])
})

describe('the clocks', () => {
  it('let the animal run on evenly, however late the first messages came', async () => {
    runtime.latency = 400 // the window has just been opened
    const { news } = await watching()
    runtime.begin()
    for (let i = 0; i < 100; i++) {
      runtime.goes([0, 80 - 2 * i], [0, 79 - 2 * i])
      await pass(100)
      if (i === 8) runtime.latency = 0
    }
    const { rows } = news, apart = rows.slice(1).map(([t], i) => t - rows[i]![0])
    expect([rows.length, Math.min(...apart) >= 44.9, Math.max(...apart) <= 55.1]).toEqual([200, true, true])
    expect(rows.at(-1)![0]).toBe(START + 9900)
    // Only a clock that was set moves it at once
    vi.setSystemTime(Date.now() - 3_600_000)
    runtime.goes([0, 80])
    await pass(100)
    expect(rows.at(-1)![0] - (START + 10_000 - 3_600_000)).toBeCloseTo(0, 0)
  })

  it.each([['back', -3_600_000], ['on', 3_600_000]])('do not matter to how fast the animal runs, also when that of the computer is set %s', async (_, by) => {
    const { news, status } = await watching(), speeds: number[] = []
    runtime.begin()
    for (let i = 0; i < 300; i++) {
      if (i === 100) vi.setSystemTime(Date.now() + by)
      runtime.goes([0, 80 - 2 * i], [0, 79 - 2 * i])
      await pass(100)
      if (i > 15) speeds.push(status().position.speed)
    }
    expect(new Set(speeds)).toEqual(new Set([20]))
    expect(news.rows).toHaveLength(600)
  })

  it('let no position go back in time when the runtime has a better guess for the clock of the ball', async () => {
    const reader = createReader(), rows: PositionRow[] = []
    for (let i = 0; i < 60; i++) {
      await pass(50)
      reader.hears(runtime.us())
      // It has taken the first two for 170 ms too late
      const position = { t_us: runtime.us() + (i < 2 ? 170_000 : 0), world: 'contextA', x: 0, feet_y: 0, z: 0, yaw: 0 }
      rows.push(...reader.read({ state: 'running', session: 'a', positions: [position] }).positions[0]!.rows)
    }
    const apart = rows.slice(1).map(([t], i) => t - rows[i]![0])
    expect([Math.min(...apart) >= 0, Math.max(...apart) <= 55.1]).toEqual([true, true])
    expect(rows.at(-1)![0]).toBe(Date.now())
  })

  it('are laid on each other by the quickest message, and a moment stays where it is', async () => {
    const random = createSplitMix64(20261225)
    runtime.latency = () => 1 + (random.below(5) ? random.below(3) : random.below(80))
    const { news, status } = await watching()
    runtime.begin()
    await pass(20_000)
    runtime.trialStart(1)
    await pass(1000)
    const [first] = news.statuses
    expect(news.events.at(-1)!.t - (START + 20_000)).toBeGreaterThanOrEqual(0)
    expect(news.events.at(-1)!.t - (START + 20_000)).toBeLessThan(3)
    expect(Math.abs(first!.startedAt - START)).toBeLessThan(90) // before many messages had come
    expect(status().startedAt).toBe(news.statuses.find(({ state }) => state === 'running')!.startedAt)
    // Not by the last one: what is told late happened when it happened
    runtime.latency = 700
    runtime.trialEnd('hit')
    await pass(1000)
    expect(news.events.at(-1)!.t - (START + 21_000)).toBeLessThan(3)
  })

  it.each([['back', -3_600_000], ['on', 3_600_000]])('follow the clock of the computer at once when that is set %s', async (_, by) => {
    const { news } = await watching()
    runtime.begin()
    await pass(3000)
    const { startedAt } = news.statuses.at(-1)!
    for (const change of [by, -by / 2]) {
      vi.setSystemTime(Date.now() + change)
      runtime.trialStart(1)
      runtime.goes([0, 80])
      await pass(100)
      expect([news.events.at(-1)!.t, news.rows.at(-1)![0]]).toEqual([Date.now() - 100, Date.now() - 100])
    }
    expect(news.statuses.at(-1)!.startedAt).toBe(startedAt)
  })

  it('keep their best guess in a window that hears nothing but late messages for long', async () => {
    const { news } = await watching()
    runtime.begin()
    await pass(1000)
    runtime.latency = 6000 // it hangs again and again
    runtime.trialStart(1)
    await pass(30_000)
    runtime.trialEnd('hit')
    await pass(7000)
    expect(news.events.slice(1).map(({ t }) => t - START)).toEqual([1000, 31_000])
  })
})

// ---- the connection ----

describe('a connection', () => {
  it('brings the token in its first message and nowhere else', async () => {
    const { link } = await watching()
    expect(runtime.received).toEqual([{ type: 'hello', t: expect.any(Number), id: 'hello', data: {
      protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'three-maze-control-window', version: expect.any(String) }, operator_token: TOKEN
    } }])
    link.connect() // it is already
    runtime.begin()
    await after(link.step('mark'))
    expect(runtime.sockets.map(({ url }) => url)).toEqual([runtime.url])
    expect(JSON.stringify(runtime.received.slice(1))).not.toContain(TOKEN)
  })

  it('whose token is not taken may only look on, and says so', async () => {
    runtime.begin()
    const { news, state, link } = await watching({ token: 'bad00000000000000000000000000bad' })
    expect([news.links, state()]).toEqual([['connecting', 'refused: This window may only look on: the backend does not take its token'], 'running'])
    expect(await link.step('freeze', { on: true })).toMatchObject({ outcome: 'refused', words: "This monitor may only look on: its hello did not bring the operator's token" })
  })

  it('that breaks is made again every second, and what happened meanwhile comes once', async () => {
    const { news, state, kinds } = await watching()
    runtime.begin()
    runtime.trialStart(1)
    await pass(100)
    runtime.breakOff({ stop: true })
    expect([news.links.at(-1), state()]).toEqual(['down: The backend does not answer', 'running'])
    await pass(2500)
    expect(state()).toBe('lost')
    expect(news.statuses.at(-1)).toBe(news.statuses.at(-2))
    runtime.trialEnd('hit')
    runtime.trialStart(2)
    runtime.isUp = true
    await pass(1100)
    expect([news.links.at(-1), state()]).toEqual(['observing', 'running'])
    expect(kinds()).toEqual(['start', 'trial_start', 'trial_end', 'trial_start'])
    runtime.breakOff()
    await pass(1100)
    expect(kinds()).toHaveLength(4)
    expect(runtime.sockets.length).toBeGreaterThan(3)
  })

  it('to a runtime that hangs shows a lost session until it goes on', async () => {
    const { news, state } = await watching()
    runtime.begin()
    await pass(1000)
    runtime.hang()
    await pass(2350)
    expect(state()).toBe('running')
    await pass(150)
    expect(state()).toBe('lost')
    await pass(2500)
    runtime.goOn()
    expect(state()).toBe('running')
    expect(news.links).toEqual(['connecting', 'observing'])
  })

  it('ends with the session, whose last state stays', async () => {
    const { link, news, state } = await watching()
    runtime.begin()
    runtime.enter('complete')
    await pass(60_000)
    expect([state(), news.links.at(-1)]).toEqual(['ended', 'observing'])
    runtime.breakOff({ stop: true })
    await pass(60_000)
    expect([state(), news.links.at(-1), runtime.sockets.length]).toEqual(['ended', 'off', 1])
    link.connect() // unless somebody wants to
    expect(runtime.sockets.length).toBe(2)
  })

  it('to a runtime that has gone for good leaves the session as over, and nobody knows how', async () => {
    const { link, news, state, status } = await watching()
    runtime.begin()
    await pass(5000)
    runtime.breakOff({ stop: true })
    await pass(1000)
    link.leave()
    link.leave()
    expect(status()).toMatchObject({ state: 'failed', endedAt: START + 5000, error: expect.stringMatching(/^The rig runtime has stopped during this session\./) })
    await pass(60_000)
    expect([state(), news.links.at(-1)]).toEqual(['failed', 'off'])
    // One that was over stays as it was
    runtime.isUp = true
    const other = await watching()
    runtime.begin({ session: 'b' })
    runtime.enter('complete')
    other.link.leave()
    await pass(3000)
    expect([other.state(), other.news.links.at(-1)]).toEqual(['ended', 'off'])
  })

  it('to a runtime that was killed says that the valve may be open: nobody has said that it has closed', async () => {
    const valveOf = async (state: 'armed' | 'running', simulated?: Array<'motion' | 'reward'>, available = true) => {
      runtime = runtimeStandIn()
      const { link, status } = await watching()
      Object.assign(runtime, { simulated })
      runtime.begin()
      runtime.numbers.valve = { available }
      if (state === 'armed') runtime.states = runtime.states.filter(one => one.state !== 'running')
      await pass(1200)
      runtime.breakOff({ stop: true })
      link.leave()
      return [status().state, status().valve]
    }
    expect(await valveOf('running')).toEqual(['failed', { available: true, mayBeOpen: true }])
    // One of a simulated rig is none, and none has opened before the first sample
    expect([await valveOf('running', ['reward']), await valveOf('running', undefined, false)]).toEqual([['failed', { available: true }], ['failed', { available: false }]])
    expect(await valveOf('armed')).toEqual(['failed', { available: true }])
  })

  it('reads the last words of a runtime before it says that nobody knows', async () => {
    const { link, state } = await watching()
    runtime.begin()
    runtime.latency = 500 // as in a window that hung
    runtime.enter('complete')
    link.leave() // the main process tells it sooner
    await pass(400)
    expect(state()).toBe('running')
    await pass(200)
    expect(state()).toBe('ended')
    runtime.breakOff({ stop: true })
    await pass(5000)
    expect(state()).toBe('ended')

    // A connection that stands open all the same is not waited for without end
    runtime = runtimeStandIn()
    const other = await watching()
    runtime.begin()
    runtime.hang()
    other.link.leave()
    await pass(1900)
    expect(other.state()).toBe('running')
    await pass(200)
    expect([other.state(), other.news.links.at(-1)]).toEqual(['failed', 'off'])

    // And from one that breaks nothing more can come
    runtime = runtimeStandIn()
    const last = await watching()
    runtime.begin()
    last.link.leave()
    expect(last.state()).toBe('running')
    runtime.breakOff({ stop: true })
    expect([last.state(), last.news.links]).toEqual(['failed', ['connecting', 'observing', 'off']])
  })

  it('that is refused says why, and tries again', async () => {
    const { news } = await watching()
    runtime.sockets[0]!.push('error', { code: 'refused', message: '8 monitors look on already' }, 'hello')
    runtime.breakOff()
    expect(news.links.at(-1)).toBe('refused: 8 monitors look on already')
    await pass(1100)
    expect(news.links.at(-1)).toBe('observing')
  })
})

// ---- the steps ----

describe('a step', () => {
  it('is a command of the protocol, for the trial that the page shows where that matters', async () => {
    const { link } = await watching()
    runtime.begin()
    const asked = async (action: string, args?: object) => {
      runtime.commands.length = 0
      const { outcome, words } = await Promise.race([link.step(action, args), pass(1000).then(() => ({ outcome: 'none', words: '' }))])
      const [command] = runtime.commands
      return command ? { ...command.action, ...(command.trial !== undefined && { for: command.trial }) } : `${outcome}: ${words}`
    }
    expect(await asked('teleport', { to: 'start' })).toEqual({ teleport: 'start', for: 0 })
    runtime.trialStart(7)
    runtime.numbers.task = { ...runtime.numbers.task!, spawn: 'startNorth' } // where the task has put the animal for this trial
    await pass(100)
    expect(await asked('teleport', { to: 'start' })).toEqual({ teleport: 'startNorth', for: 7 })
    expect(await asked('teleport', { to: 'start', trial: 6 })).toEqual({ teleport: 'startNorth', for: 6 }) // the page was behind
    expect(await asked('freeze', { on: true })).toEqual({ freeze: true })
    expect(await asked('freeze', { on: false })).toEqual({ freeze: false })
    expect(await asked('display', { blank: true })).toEqual({ display: 'blank' })
    expect(await asked('display', { blank: false })).toEqual({ display: 'on' })
    expect(await asked('set', { name: 'laps', value: 10 })).toEqual({ set: { laps: 10 } })
    expect(await asked('mark')).toEqual({ mark: {} })
    expect(await asked('note', { text: ' Licks\r\nwell,\tat 1/2 ' })).toEqual({ note: { text: 'Licks well, at 1/2' } })
    expect(await asked('note', { text: 'x'.repeat(501) })).toBe('refused: A note can have 500 characters, and this one has 501')
    expect(await asked('note', { text: ' \n' })).toBe('refused: A note needs a text')
    expect(await asked('run', { action: { trial: { end: 'by_hand' } } })).toEqual({ trial: { end: 'by_hand' }, for: 7 })
    expect(await asked('run', { action: { switchWorld: 'contextB' } })).toEqual({ switchWorld: 'contextB' })
    expect(await asked('run', { name: 'open_gate' })).toBe('refused: The experiment offers no action open_gate')
    expect(await asked('fly')).toBe('refused: There is no step fly')
  })

  it('gives as much water as the task has given last, and none as long as nobody can say how much that is', async () => {
    const { link, status } = await watching()
    runtime.begin()
    await pass(100)
    const why = 'The task has given no water yet, so nobody knows how much one reward is'
    expect(status().whyNot).toEqual({ reward: why })
    expect(await link.step('reward')).toMatchObject({ outcome: 'refused', words: why })
    runtime.onCommand = ({ action, done }: AskedCommand) => {
      const { reward } = action, ms = reward && 'durationMs' in reward ? reward.durationMs as number : 55
      runtime.pulse(ms + 0.21, { source: 'operator' })
      done({ cmd_id: 9, outcome: 'done', width_us: 1000 * ms + 210 })
    }
    const given = async (args?: object) => {
      const step = link.step('reward', args)
      await pass(100)
      return (await step).result
    }
    expect(await given({ ms: 40 })).toEqual({ ms: 40.2, n: 1 }) // as measured
    runtime.numbers.task = { ...runtime.numbers.task!, reward: { duration_ms: 70 } }
    await pass(100)
    expect([status().reward, status().whyNot]).toEqual([{ ms: 70 }, undefined])
    expect(await given()).toEqual({ ms: 70.2, n: 2 })
    runtime.numbers.task = { ...runtime.numbers.task!, reward: { volume_ul: 4.5 } }
    await pass(100)
    expect([await given(), runtime.commands.at(-1)!.action]).toEqual([{ ms: 55.2, n: 3 }, { reward: { volumeUl: 4.5 } }])
    runtime.onCommand = ({ done }: AskedCommand) => done({ cmd_id: 10, outcome: 'done', width_us: null })
    expect(await given({ ms: 40 })).toEqual({ ms: 40, isAsked: true, n: 3 }) // which nobody has measured
    // How long the valve was open for a volume says what the runtime tells of the pulse; and that it was cut short
    const comes = (width: number | null, more: object) => ({ done }: AskedCommand) => {
      runtime.pulse(width, { source: 'operator', cmd_id: 90, ...more })
      done({ cmd_id: 90, outcome: 'done', width_us: null })
    }
    runtime.onCommand = comes(null, { volume_ul: 4.4 })
    expect(await given({ ul: 4.5 })).toEqual({ ms: 70, ul: 4.4, isAsked: true, n: 4 })
    runtime.onCommand = comes(31, { outcome: 'truncated', reason: 'The session ended during the pulse.' })
    expect(await given({ ms: 70 })).toEqual({ ms: 31, isCut: true, why: 'The session ended during the pulse', n: 5 })
    // If its event does not come the answer says so, too
    runtime.onCommand = ({ done }: AskedCommand) => done({ cmd_id: 12, outcome: 'truncated', width_us: 20_000 })
    expect(await given({ ms: 70 })).toEqual({ ms: 20, isCut: true, n: 5 })
    // Of a pulse that lasts long the answer comes late, and is waited for
    runtime.onCommand = ({ done }: AskedCommand) => { setTimeout(() => done({ cmd_id: 11, outcome: 'done', width_us: 7_000_000 }), 7000) }
    const long = link.step('reward', { ms: 7000 })
    await pass(7200)
    expect(await long).toMatchObject({ outcome: 'done', result: { ms: 7000 } })
  })

  it('is done once the status and the events have what came of it', async () => {
    const { link, news, status, outcomes } = await watching()
    runtime.begin()
    runtime.onCommand = ({ done }) => {
      runtime.numbers.task = { ...runtime.numbers.task!, held_by: ['operator'] }
      done()
    }
    let isDone = false
    const step = link.step('freeze', { on: true })
    void step.then(() => { isDone = true })
    await pass(50)
    expect([isDone, status().frozen, outcomes()]).toEqual([false, false, ['1 sent']])
    await pass(50)
    expect([isDone, status().frozen, news.events.at(-1)!.action]).toEqual([true, true, 'freeze'])
    expect(await step).toEqual({ id: 1, action: 'freeze', args: { on: true }, sentAt: START, outcome: 'done', words: '', result: {} })
    // If nothing comes any more, the answer counts
    const mark = link.step('mark')
    runtime.hang()
    await pass(1000)
    expect(await mark).toMatchObject({ outcome: 'done' })
  })

  it('that is refused says why in words for a person', async () => {
    const { link } = await watching()
    runtime.begin()
    runtime.onCommand = ({ refuse }) => refuse('The motion worker has been silent for 0.7 s, and gets nothing to do until it is back.')
    expect(await link.step('freeze', { on: true })).toMatchObject({ outcome: 'refused', words: 'The stimulus has been silent for 0.7 s, and gets nothing to do until it is back', result: null })
  })

  it('without an answer is unknown and never sent again, and a late answer corrects it', async () => {
    const { link, news, outcomes } = await watching()
    runtime.begin()
    const asked: AskedCommand[] = []
    runtime.onCommand = (command) => { asked.push(command) }
    const step = link.step('freeze', { on: true })
    asked[0]!.noAnswer()
    expect(await step).toMatchObject({ outcome: 'unknown', words: 'The stimulus has not answered within 1 s: nobody knows whether this was done. Look at the events before you repeat it' })
    await pass(3000)
    asked[0]!.late('done')
    await pass(100)
    expect(outcomes()).toEqual(['1 sent', '1 unknown', '1 done'])
    expect(news.events.at(-1)).toMatchObject({ kind: 'operator', action: 'freeze', on: true, sentAt: START })

    const other = link.step('teleport', { to: 'start' })
    asked[1]!.noAnswer()
    asked[1]!.late('refused')
    expect((await other).outcome).toBe('unknown')
    await pass(100)
    expect(news.steps.at(-1)).toMatchObject({ id: 2, outcome: 'refused', words: 'The world "a" has no spawn "roof"' })

    // Not even the runtime answers
    runtime.hang()
    const third = link.step('mark')
    await pass(4999)
    expect(outcomes().at(-1)).toBe('3 sent')
    await pass(1)
    expect(await third).toMatchObject({ outcome: 'unknown', words: expect.stringMatching(/^The backend has not answered\. It may have been done all the same/) })
    runtime.onCommand = ({ done }) => done()
    runtime.goOn()
    await pass(100)
    expect([outcomes().at(-1), runtime.commands.length]).toEqual(['3 done', 3])
  })

  it('whose connection breaks before the answer is unknown, until its event comes on the next one', async () => {
    const { link, outcomes, news } = await watching()
    runtime.begin()
    runtime.onCommand = () => {}
    const steps = ['reward', 'freeze', 'mark'].map(action => link.step(action, action === 'reward' ? { ms: 40 } : { on: true }))
    runtime.breakOff()
    expect((await Promise.all(steps)).map(({ outcome, words }) => [outcome, words.split('.')[0]])).toEqual(Array(3).fill(['unknown', 'The connection broke before the answer came']))
    const [reward, freeze] = runtime.commands
    reward!.record('done')
    freeze!.record('refused', 'The session is ending.')
    // Another monitor has given its request the same name
    runtime.tell({ request: { client: 'monitor-7', id: 's3', action: { mark: {} }, outcome: 'done' } })
    await pass(1100)
    expect(outcomes()).toEqual(['1 sent', '2 sent', '3 sent', '1 unknown', '2 unknown', '3 unknown', '1 done', '2 refused'])
    expect([news.steps.at(-1)!.words, runtime.commands.length]).toEqual(['The session is ending', 3])
    // And a request of the next connection under a name of the last one is another request
    runtime.onCommand = ({ refuse }) => refuse('No.')
    expect(await link.step('mark')).toMatchObject({ id: 4, outcome: 'refused' })
    expect(outcomes().at(-1)).toBe('4 refused')
  })

  it('whose answer was here when the connection broke is done', async () => {
    const { link } = await watching()
    runtime.begin()
    const step = link.step('mark')
    await pass(10)
    runtime.breakOff()
    expect(await step).toMatchObject({ outcome: 'done' })
  })

  it('that ends the session is done when it is over', async () => {
    const { link, state, outcomes } = await watching()
    runtime.begin()
    const step = link.step('endSession')
    runtime.enter('stopping', 'an operator ended the session (monitor-1)', 'operator')
    await pass(8000)
    expect([outcomes(), state()]).toEqual([['1 sent'], 'running'])
    runtime.enter('complete')
    expect(await step).toMatchObject({ outcome: 'done', words: '' })
    expect(state()).toBe('ended')
  })

  it('that ends the session is not done yet when the connection breaks, and unknown if the runtime goes', async () => {
    const { link, state, outcomes } = await watching()
    runtime.begin()
    const step = link.step('endSession')
    runtime.enter('stopping', 'an operator ended the session (monitor-1)', 'operator')
    await pass(300)
    runtime.breakOff()
    await pass(1100)
    expect([outcomes(), state()]).toEqual([['1 sent'], 'running'])
    runtime.enter('complete')
    expect([(await step).outcome, state()]).toEqual(['done', 'ended'])

    const other = await watching()
    runtime.begin({ session: 'another' })
    const end = other.link.step('endSession')
    runtime.enter('stopping', 'an operator ended the session (monitor-3)', 'operator')
    await pass(300)
    runtime.breakOff({ stop: true }) // it was killed
    await pass(100)
    expect(other.outcomes()).toEqual(['1 sent'])
    other.link.leave()
    expect([(await end).outcome, other.outcomes(), other.state()]).toEqual(['unknown', ['1 sent', '1 unknown'], 'failed'])
  })

  it('that ends a session which does not end is unknown after 20 s', async () => {
    const { link } = await watching()
    runtime.begin()
    const step = link.step('endSession')
    runtime.enter('stopping', 'an operator ended the session (monitor-1)', 'operator')
    await pass(20_000)
    expect(await step).toMatchObject({ outcome: 'unknown' })
  })

  it('is refused and not kept for later without a connection', async () => {
    const { link } = await watching()
    runtime.begin()
    runtime.breakOff({ stop: true })
    expect(await link.step('reward', { ms: 40 })).toMatchObject({ outcome: 'refused', words: 'There is no link to the backend' })
    runtime.isUp = true
    await pass(5000)
    expect(runtime.commands).toEqual([])
    await after(link.disconnect())
    expect(await link.step('mark')).toMatchObject({ outcome: 'refused', words: 'There is no link to the backend' })
  })
})

it('tells of a flush of the line, of licks and of a valve that closed after all', () => {
  // Of these a runtime tells as soon as it can do them
  const { read } = createReader(), news = read({
    state: 'running', session: 'a', states: [{ state: 'running', t_us: 1 }], telemetry: { licks: { count: 41, level: 1 } },
    events: [
      { n: 1, t_us: 1, request: { client: 'monitor-1', id: 's1', action: { prime: { durationMs: 3000 } }, outcome: 'done' } },
      { n: 2, t_us: 2, warning: { code: 'valve_closed', message: 'The valve is closed: its device has said so after all' } }
    ]
  } as unknown as SessionStateData)
  expect(news.status!.licks).toEqual({ count: 41, level: 1 })
  expect(news.events.slice(1)).toMatchObject([
    { kind: 'operator', action: 'run', name: 'Water line flushed' }, { kind: 'warning', text: 'The valve is closed: its device has said so after all' }
  ])
})

it('has the rest of the interface of the link of v0.3, which v1 has no use for', async () => {
  const { link } = await watching()
  expect(await link.describe('hallway04_experiment.py')).toEqual({ description: null, words: 'A session is running, and it comes first. Ask again when it is over' })
})

describe('a rehearsal', () => {
  async function rehearsing() {
    const watched = await watching()
    Object.assign(runtime, { rehearsal: true, simulated: ['motion', 'reward'] })
    runtime.begin()
    await pass(100)
    return watched
  }

  it('is told with the fields of one of v0.3: who moves the animal, and not that its devices are simulated', async () => {
    const { link, status, kinds } = await rehearsing()
    expect(status()).toMatchObject({ isV1: true, rehearsal: true, driver: null, state: 'running' })
    expect(status()).not.toHaveProperty('simulated')
    expect(await after(link.walk(true))).toEqual({ outcome: 'done', words: '' })
    expect(status().driver).toBe('walker')
    link.drive({ forward: 0.6, turn: -1 })
    await pass(100)
    expect([status().driver, runtime.drives]).toEqual(['keys', [{ forward: 0.6, left: 0, turn: -1 }]])
    await after(link.walk(false))
    // Neither is a step, and the events have none of it: they are for what happens to the animal
    expect([status().driver, kinds()]).toEqual([null, ['start']])
  })

  it('has a walker that says why it cannot get on: beside the events as long as it tries, and as a warning once it has given up', async () => {
    const { news } = await rehearsing()
    const trouble = (what: string, gave_up: boolean, zone?: string) => runtime.happens('walker', { trouble: what, gave_up, ...(zone && { zone }) })
    trouble('stuck', false, 'reward')
    trouble('no_way', false, 'goalLeft')
    trouble('fell', false)
    trouble('no_way', true)
    trouble('nothing_to_do', true)
    trouble('silent', true)
    await pass(100)
    expect(news.events.slice(1).map(({ kind, text, title }) => [kind, text, title])).toEqual([
      ['walker', 'The walker is stuck on its way to reward', undefined], ['walker', 'The walker finds no way to goalLeft', undefined], ['walker', 'The walker fell off the floor', undefined],
      ['warning', 'The walker finds no way there', 'The walker has given up'], ['warning', 'The walker has nothing to do: the task waits for nothing that an animal could do', 'The walker has given up'],
      ['warning', 'The walker does not answer any more', 'The walker has stopped']
    ])
    // Put back to the start, it would stand there, too
    expect(news.events.slice(-2).map(({ todo }) => todo)).toEqual(['Move the animal with the arrow keys, or put it back to the start', 'Move the animal with the arrow keys, or rehearse again'])
  })

  it('whose data are elsewhere says where: the link carries no path', async () => {
    const folder = 'C:\\three-maze\\data\\rehearsals\\ses-1', { news } = await watching({ folder })
    runtime.rehearsal = true
    runtime.begin()
    runtime.tell({ warning: { code: 'data_elsewhere', message: 'This computer has no place for D: data rehearsals, so no session could start on it. The data of this rehearsal go to C: three-maze data rehearsals' } })
    await pass(100)
    expect(news.events.at(-1)).toMatchObject({ kind: 'warning', title: 'The data go elsewhere', text: expect.stringMatching(/Those of this rehearsal go to C:\\three-maze\\data\\rehearsals$/) })
  })

  it('that its runtime leaves with it open has left no valve open', async () => {
    const { link, status } = await rehearsing()
    runtime.breakOff({ stop: true })
    link.leave()
    await pass(3000)
    expect([status().state, status().valve.mayBeOpen]).toEqual(['failed', undefined])
  })

  it('walk() says what became of it: refused in a session, unknown without an answer, and without a link not sent', async () => {
    const { link } = await watching()
    runtime.begin()
    await pass(100)
    expect(await after(link.walk(true))).toEqual({ outcome: 'refused', words: 'No rehearsal is running, and in a session only the animal rolls the ball' })
    runtime.hang()
    const late = link.walk(true)
    await pass(6000)
    expect((await late).outcome).toBe('unknown')
    const lost = link.walk(true)
    runtime.breakOff({ stop: true })
    expect((await after(lost)).outcome).toBe('unknown')
    link.drive({ forward: 1 }) // nothing hears it
    expect(await link.walk(true)).toMatchObject({ outcome: 'refused' })
  })
})

it('disconnect() leaves the session, of which there is no news then', async () => {
  const { link, news, state } = await watching()
  runtime.begin()
  await pass(100)
  void link.disconnect()
  await pass(60_000)
  expect([runtime.sockets.length, news.links.at(-1), state()]).toEqual([1, 'off', 'lost'])
  link.connect()
  await pass(100)
  expect([runtime.sockets.length, news.links.at(-1), state()]).toEqual([2, 'observing', 'running'])
})

it('in sessions of any course every event comes once and in order, and no step is told otherwise than it was', async () => {
  const random = createSplitMix64(251226)
  for (let round = 0; round < 150; round++) {
    vi.useRealTimers()
    runtime = runtimeStandIn()
    const { link, news, status } = await watching(), did = new Map<number, string>()
    runtime.latency = random.below(3) ? 0 : () => random.below(30)
    runtime.begin({ session: `ses-${round}` })
    const steps: Array<Promise<Step>> = []
    let trial = 0, told = 0
    runtime.onCommand = (command) => {
      const id = Number(command.id.slice(1)), how = random.below(5)
      if (how === 0) {
        did.set(id, 'refused')
        command.refuse('No.')
      } else if (how === 1) {
        command.noAnswer()
        const outcome = random.below(2) ? 'done' : 'refused'
        did.set(id, outcome)
        setTimeout(() => command.late(outcome), random.below(3000))
      } else {
        did.set(id, 'done')
        // Often the connection breaks before the answer
        if (how === 2) {
          command.record('done')
          runtime.breakOff()
        } else setTimeout(() => command.done(), random.below(200))
      }
    }
    for (let i = 0; i < 40; i++) {
      const what = random.below(12)
      if (what < 4) {
        if (runtime.numbers.task!.trial_since_us === undefined) runtime.trialStart(++trial)
        else runtime.trialEnd('hit')
        told++
      } else if (what < 8) steps.push(link.step(['freeze', 'mark', 'display', 'teleport'][random.below(4)]!, { on: true, blank: true, to: 'start' }))
      else if (what === 8) runtime.breakOff()
      else if (what === 9) runtime.isHung ? runtime.goOn() : runtime.hang()
      await pass(random.below(1500))
    }
    if (runtime.isHung) runtime.goOn()
    await pass(12_000)
    // What had been sent but not taken when a connection broke was never done, and nobody knows
    const last = new Map(news.steps.map(step => [step.id, step.outcome]))
    for (const [id, outcome] of last) {
      expect([did.get(id) ?? 'unknown', 'refused']).toContain(outcome)
      if (outcome === 'refused' && did.get(id) === 'done') throw new Error(`step ${id} was done and is told as refused`)
    }
    expect(steps.length).toBe(last.size)
    const trials = news.events.filter(({ kind }) => kind === 'trial_start' || kind === 'trial_end')
    expect(trials.map(({ kind, trial }) => `${kind} ${trial}`)).toEqual(Array.from({ length: told }, (_, i) => `trial_${i % 2 ? 'end' : 'start'} ${(i >> 1) + 1}`))
    expect(news.events.filter(({ kind }) => kind === 'start')).toHaveLength(1)
    const done = runtime.events.flatMap(({ request }) => request?.outcome === 'done' ? [request] : [])
    expect(news.events.filter(({ kind }) => ['operator', 'mark'].includes(kind))).toHaveLength(done.length)
    expect(status()).toMatchObject({ state: 'running', trials: runtime.numbers.trials })
    await after(link.disconnect())
  }
}, 120_000)

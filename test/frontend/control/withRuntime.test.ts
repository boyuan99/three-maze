// The control window (src/control/) on a session of v1 as it is: the real rig runtime on the simulated rig, the code of the motion worker, and an
// animal that knows the task (tools/replay/simulate.ts), with nothing but the picture missing. Every figure that the page has of it is held to the
// session's folder, in the window that has seen all of it and in one that was opened in the middle; and its folder is what the pretended session of
// the states (test/control/standIn/sessionV1.ts) is held to.
//
// It needs the Python environment that npm ci creates (.venv). Without it, it is skipped, but fails in CI.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { effectScope } from 'vue'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { inShort, linesOf } from '../../../src/console/events.ts'
import { kindsOf, tableOf } from '../../../src/console/outcomes.ts'
import { recordOf } from '../../../src/console/records.ts'
import { pack, unpack } from '../../../src/console/results.ts'
import { volume } from '../../../src/console/words.ts'
import { createControl } from '../../../src/control/control.ts'
import { runCells, sumCells } from '../../../src/control/session/cells.ts'
import type { CellWords } from '../../../src/control/session/cells.ts'
import type { SessionStateData, ToldEvent } from '../../../src/protocol/linkTypes.ts'
import { createSessionV1, prepare } from '../../control/standIn/sessionV1.ts'
import { playSession, PYTHON } from '../../../tools/replay/simulate.ts'
import { REPO_ROOT } from '../repositoryFiles.ts'

if (!existsSync(PYTHON) && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)
const NAME = 'two-pulses', FILE = `${NAME}.experiment.json`, PERIOD_US = 4000, SECONDS = 40
const until = (condition: () => unknown, seconds = 60) => vi.waitFor(() => { if (!condition()) throw new Error('not yet') }, { timeout: 1000 * seconds, interval: 10 })

/** The Y-maze that is shipped, in a hurry: its blocks are short, a right choice brings water twice, the second time when the trial is over, and a
 *  wrong one asks for a pulse that the rig refuses */
function experiment(): string {
  const file = JSON.parse(readFileSync(path.join(REPO_ROOT, 'public', 'experiments', 'y-maze-gratings', 'y-maze-gratings.experiment.json'), 'utf8')), { task } = file, { run, interval } = task.stateMachine.states
  task.variables.pause.initial = 0.5
  task.trials.blocks = [{ id: 'first', trials: 3 }, { id: 'second', trials: 4 }, { id: 'third', trials: 90 }]
  const [right] = run.on['enter:upright'], [wrong] = run.on['enter:level']
  right.do[2].set.pause = 0.9
  right.do.push({ timer: { start: 'second', duration: 0.5 } })
  wrong.do[1].set.pause = 0.9
  wrong.do.unshift({ reward: { durationMs: 400 } })
  interval.on['timer:second'] = [{ do: [{ reward: { durationMs: 40 } }] }]
  return JSON.stringify(file)
}

/** What each message has, by its path: 'telemetry.water.rewards number' */
function fieldsOf(value: unknown, at = ''): string[] {
  if (Array.isArray(value)) return value.flatMap(one => fieldsOf(one, `${at}[]`))
  return typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, one]) => fieldsOf(one, `${at}.${key}`)) : [`${at} ${typeof value}`]
}

/** The experiments of v0.3 as they ship in v1, with the line at which their trials end */
const OF_V03 = [['hallway01', 'Trial ends at', 90], ['hallway02', 'Trial ends at', 90], ['hallway04', 'Trial ends at', 90], ['l-corridor', 'Trial ends at x', 65]] as const

describe.skipIf(!existsSync(PYTHON))('the control window and the rig runtime', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'three-maze-control-runtime-')), file = path.join(dir, FILE), content = experiment()
  let shown = { name: NAME, content }
  beforeAll(() => {
    writeFileSync(file, content)
    // The backend of v0.3 is not there, and has nothing to do with it
    vi.stubGlobal('window', Object.assign(new EventTarget(), {
      electron: { getWsPort: async () => 9, getOperatorToken: async () => 'x', shownScene: async () => ({ id: `design:${shown.name}`, experimentFile: `${shown.name}.experiment.json`, rehearsal: false, config: null, basePath: null, size: null, design: { content: shown.content, basePath: '', worlds: [] } }) },
    }))
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} })
    vi.stubGlobal('document', { querySelector: () => null })
    vi.stubGlobal('CSS', { escape: (text: string) => text })
    vi.stubGlobal('HTMLInputElement', class {})
  })
  afterAll(async () => {
    vi.unstubAllGlobals()
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  })

  /** What each cell has: '14; 71 % correct in third; of 97, ...' */
  const wordsOf = (cells: CellWords[]) => Object.fromEntries(cells.map(({ key, value, aside = '', first = '', more = '' }) => [key, [value, aside, first, more].filter(Boolean).join('; ')]))
  /** A control window without its components */
  function open() {
    setActivePinia(createPinia())
    const scope = effectScope(), control = scope.run(createControl)!, { session, last, alarms, now, store } = control
    /** Once it has ended it is on the page no more, and goes as a text to the window of its results */
    const its = () => session.value ?? unpack(JSON.parse(JSON.stringify(pack(last.value!))))
    return {
      control, store,
      get its() { return its() },
      get cells() { return wordsOf(last.value ? sumCells(its()) : runCells(its(), alarms.value, now.value)) },
      get lines() { return inShort(linesOf(its(), now.value)).map(({ text, more }) => `${text}${more && ` | ${more}`}`) },
      async close() { scope.stop(); await store.disconnect() },
    }
  }

  it('shows what the session\u2019s folder has: trials, outcomes by block and world, water, what was refused, and why it has ended', async () => {
    let listens = (_: { url: string, token: string, folder: string }) => {}
    const listening = new Promise<{ url: string, token: string, folder: string }>((resolve) => { listens = resolve }), messages: SessionStateData[] = []
    const played = playSession({
      file, dataRoot: dir, session: 'ses-page', samples: SECONDS * 1e6 / PERIOD_US, periodUs: PERIOD_US, animal: { pace: 90, mistakes: 0.35, seed: 5 }, subject: { id: 'M0417' }, onListen: listens,
      rig: (rig) => { rig.calibration.valve = { points: [[20, 1.2], [70, 5.575], [150, 12.6], [300, 26.1]], date: '2026-12-03' } },
    })
    const access = { ...await listening, experiment: NAME, animal: 'M0417' }, first = open(), { control, store } = first
    const watcher = new WebSocket(access.url)
    watcher.onopen = () => watcher.send(JSON.stringify({ type: 'hello', t: 0, id: 'hello', data: { protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'a-test', version: '1' } } }))
    watcher.onmessage = ({ data }) => { const { type, data: its } = JSON.parse(String(data)); if (type === 'session.state') messages.push(its) }
    store.connectRuntime(access)
    await until(() => store.state === 'running' && store.status!.offers)
    expect(first.its.status).toMatchObject({ isV1: true, animal: 'M0417', offers: { outcomes: ['correct', 'error'], blocks: [{ id: 'first', trials: 3 }, { id: 'second', trials: 4 }, { id: 'third', trials: 90 }] } })
    expect(control.voice.value.text).toBe('Simulated rig')

    // An operator steps in as the page lets him. As much as the task has asked for last can be too much for the rig: then the page says so, and sends nothing
    await until(() => store.trials.some(({ outcome }) => outcome === 'error') && store.trial && store.status!.reward?.ms === 400)
    await control.steps.water()
    expect([control.view.outcomes.water, store.steps.length]).toEqual([expect.objectContaining({ tone: 'warned', text: 'too much' }), 0])
    // Nor would the runtime give it to whoever sent it all the same
    expect(await store.step('reward', { ms: 400 })).toMatchObject({ outcome: 'refused', words: expect.stringMatching(/is too long for this rig/) })
    for (const [amount, ms] of [[{ ms: 60 }, 60], [{ ul: 3 }, 40.6]] as const) {
      control.view.amount = amount
      for (;;) {
        await until(() => store.trial)
        await control.steps.water()
        if (control.view.outcomes.water!.tone === 'good') break
        // So soon after another pulse the rig gives none
        expect(control.view.outcomes.water!.text).toBe('too soon')
        await new Promise(resolve => setTimeout(resolve, 300))
      }
      expect(Math.round(store.steps[0]!.result.ms)).toBe(Math.round(ms))
    }
    await until(() => store.trial)
    const { number } = store.trial!
    await control.steps.endTrial()
    await until(() => store.trials.some(one => one.number === number))
    expect(store.trials.find(one => one.number === number)).toMatchObject({ outcome: 'by_hand' })

    // Another window comes in the middle, and has the same figures at once
    await until(() => store.status!.block === 'third')
    const second = open()
    second.store.connectRuntime(access)
    await until(() => second.store.state === 'running' && second.store.status!.offers)
    const figures = ({ store: { status, tally } }: typeof first) => [status!.trials, status!.rewards, status!.manualRewards, status!.waterUl, status!.waterRefused, [...tally].sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)]
    await until(() => JSON.stringify(figures(first)) === JSON.stringify(figures(second)))

    const folder = await played
    await until(() => first.control.last.value && second.control.last.value)
    watcher.close()

    // ---- what the folder says ----
    const read = (name: string) => readFileSync(path.join(folder, name), 'utf8'), linesIn = (name: string) => read(name).split('\n').filter(Boolean).map(line => JSON.parse(line))
    const record = JSON.parse(read('session.json')), [head, ...rows] = read('trials.tsv').trimEnd().split('\n').map(line => line.split('\t'))
    const trials = rows.map(cells => Object.fromEntries(cells.map((cell, i) => [head![i]!, cell])) as Record<string, string>).filter(({ ended }) => ended === '1')
    const commands = linesIn('commands.jsonl'), asked = commands.filter(({ kind, action }) => kind === 'request' && action === 'reward')
    const pulses = asked.map(({ cmd_id: id, src }) => ({ ...commands.find(one => one.kind === 'outcome' && one.cmd_id === id) as { outcome: string, width_us: number, data?: { volume_ul: number, reason?: string } }, src }))
    const given = pulses.filter(({ outcome }) => outcome === 'done' || outcome === 'truncated'), of = (who: string, all: typeof pulses) => all.filter(({ src }) => src === who).length
    const ul = given.reduce((sum, { data }) => sum + data!.volume_ul, 0), done = pulses.filter(({ outcome }) => outcome === 'done'), rewards = of('motion', done), cut = given.length - done.length, refused = pulses.filter(({ src, outcome, data }) => src === 'motion' && outcome === 'refused' && !/does not count|is ending|has ended/.test(data?.reason ?? '')).length
    // On a busy computer the motion worker can fall silent, and a trial does not count then: it gets no water, and is in no share
    const counted = trials.filter(row => !row.void), voids = trials.length - counted.length, note = voids ? `${voids} ${voids === 1 ? 'does' : 'do'} not count; ` : ''
    expect(trials.length).toBeGreaterThan(8)
    expect([of('operator', given), refused >= counted.filter(({ outcome }) => outcome === 'error').length]).toEqual([2, true])

    for (const { its, cells } of [first, second]) {
      const { status, tally = [] } = its, kinds = kindsOf(tally, status.offers)
      expect([status.trials, status.rewards, status.manualRewards, status.waterRefused]).toEqual([trials.length, rewards, 2, refused])
      expect(status.waterUl).toBeCloseTo(ul, 1)
      expect(status.waterMs).toBeCloseTo(given.reduce((sum, { width_us: us }) => sum + us / 1000, 0), 0)
      // Each outcome in each block, and in each world
      const count = (by: 'block' | 'world', name: string, outcome: string | null) => counted.filter(row => row[by] === name && row.outcome === outcome).length
      for (const by of ['block', 'world'] as const) {
        const { rows: told, all } = tableOf(tally, kinds, by, status.offers)
        expect(told.map(({ name, trials: n, counts }) => [name, n, ...counts])).toEqual(told.map(({ name }) => [name, counted.filter(row => row[by] === name).length, ...kinds.map(({ outcome }) => count(by, name, outcome))]))
        expect([all.trials, all.void]).toEqual([counted.length, voids])
      }
      expect([...kinds].sort((a, b) => a.label < b.label ? -1 : 1).map(({ label }) => label)).toEqual(['by hand', 'correct', 'error'])
      expect(cells.trials).toBe(`${trials.length}; ${note}${kinds.map(({ outcome, label }) => `${Math.round(100 * counted.filter(row => row.outcome === outcome).length / counted.length)} % ${label}`).join(', ')}`)
      // Nothing has come out of a valve that is only simulated. From a real one it would have been
      expect(cells.rewards).toBe(`${rewards}; simulated: counted, not given`)
      expect(wordsOf(sumCells({ ...its, status: { ...status, simulated: ['motion'] } })).rewards).toBe(`${rewards}; ${refused} refused${cut ? `, ${cut} cut short` : ''}; 2 more by hand, ${volume(ul)} of water`)
      // Each trial with its water, which can come after its end
      expect(its.trials.map(one => [one.number, one.outcome, one.block ?? '', one.world, one.durationS!.toFixed(3), one.rewards ?? 0])).toEqual(
        trials.map(row => [Number(row.trial), row.outcome, row.block, row.world, ((Number(row.end_t_dev_us) - Number(row.start_t_dev_us)) / 1e6).toFixed(3), Number(row.rewards_done) + Number(row.rewards_truncated)]))
      expect(status.samples.lost).toBe(record.statistics.samples_lost)
      expect([its.endedBy, control.lastVoice.value!.text]).toEqual(['program', expect.stringMatching(/^Ended/)])
      expect(status.waterCut ?? 0).toBe(cut)
    }
    expect(second.lines).toEqual(first.lines)
    expect(first.lines).toEqual(inShort(linesOf(control.last.value!, control.now.value)).map(({ text, more }) => `${text}${more && ` | ${more}`}`))
    expect(first.lines).toEqual(expect.arrayContaining(['Trial ended by hand', expect.stringMatching(/^Block second \| from trial \d+$/), expect.stringMatching(/^Block third \| from trial \d+$/), 'Session began']))

    // ---- and what is kept of it ----
    const kept = recordOf({ ...store, sawStart: true, status: store.status! }, { entry: '', maze: null, experimentHash: null, mazeHash: null })
    expect(kept).toMatchObject({ animal: record.subject.id, trials: trials.length, rewards, dataFile: folder, v1: { refused, waterUl: store.status!.waterUl } })
    expect(kept.v1!.tally.reduce((sum, one) => sum + one.trials + (one.void ?? 0), 0)).toBe(trials.length)
    await first.close()
    await second.close()

    // ---- the pretended one of the states tells the same things, and none that the real one does not have ----
    const pretended = createSessionV1(await prepare(content), {
      name: NAME, content, askedAt: Date.now(), seed: 5, pace: 60, mistakes: 0.35, simulated: ['motion', 'reward'], faults: { isCalibrated: true },
      script: [[20, { reward: { durationMs: 60 } }], [21, { reward: { durationMs: 400 } }], [22, { reward: { volumeUl: 3 } }], [23, { trial: { end: 'by_hand' } }]], endsAt: 60,
    }), said: SessionStateData[] = []
    for (let t = 0; t <= 61; t += 0.1) {
      pretended.advanceTo(t)
      said.push(pretended.said(t))
      await null // what an operator does is done a moment later
    }
    said.push({ state: 'complete', events: pretended.events } as SessionStateData)
    pretended.free()
    // Nor does it ever stand still
    const isOfASilence = ({ event, alarm }: ToldEvent) => event?.kind === 'trial_void' || alarm?.code === 'worker_late'
    const theirs = new Set(messages.flatMap(one => fieldsOf({ ...one, ...(one.events && { events: one.events.filter(told => !isOfASilence(told)) }) }))), ours = new Set(said.flatMap(one => fieldsOf(one))), without = (those: Set<string>, others: Set<string>) => [...those].filter(one => !others.has(one)).sort()
    // Nothing draws here, and this rig has nothing that notices a lick
    expect(without(ours, theirs)).toEqual(['.telemetry.frame_rate_hz number', '.telemetry.late_frames number', '.telemetry.licks.count number', '.telemetry.licks.level number'])
    // The page reads none of these; a silence there is only on a busy computer
    expect(without(theirs, ours).filter(one => !one.includes('silent_us'))).toEqual(['.device.device_id string', '.events[].request.for_trial number', '.reason string'])
  }, 180_000)

  it.each(OF_V03)('lets an operator do in %s what v0.3 does: settings for the next trial, water of that size, back to the start, a pause, and the end', async (name, label, max) => {
    const its = path.join(REPO_ROOT, 'public', 'experiments', name, `${name}.experiment.json`)
    shown = { name, content: readFileSync(its, 'utf8') }
    let listens = (_: { url: string, token: string, folder: string }) => {}
    const listening = new Promise<{ url: string, token: string, folder: string }>((resolve) => { listens = resolve })
    const played = playSession({ file: its, dataRoot: dir, session: `ses-${name}`, samples: 15_000, animal: { pace: 140, mistakes: 0, seed: 2 }, settings: { trialEndCm: 40 }, onListen: listens })
    const page = open(), { control: { steps }, store } = page
    store.connectRuntime({ ...await listening, experiment: name, animal: '' })
    await until(() => store.state === 'running' && store.status!.offers && store.trial)
    const settings = () => store.status!.settings, start = page.its.trial!.number
    expect(settings()).toEqual([
      expect.objectContaining({ name: 'rewardMs', label: 'Reward', unit: 'ms', min: 40, max: 300, value: 70, applies: 'nextTrial' }),
      expect.objectContaining({ name: 'trialEndCm', label, unit: 'cm', min: 20, max, value: 40, applies: 'nextTrial' }),
    ])

    // What is set waits for the next trial, and water by hand is as much as counts until then
    expect([await steps.set('rewardMs', 120), await steps.set('trialEndCm', 30)]).toEqual([true, true])
    await until(() => settings().every(({ waiting }) => waiting !== undefined) || store.trials.length > 0)
    if (!store.trials.length) expect(settings()).toEqual([expect.objectContaining({ value: 70, waiting: 120 }), expect.objectContaining({ value: 40, waiting: 30 })])
    await until(() => settings()[0]!.value === 120)
    expect(settings()).toEqual([expect.objectContaining({ value: 120 }), expect.objectContaining({ value: 30 })])
    expect(settings().some(one => 'waiting' in one)).toBe(false)
    expect(store.status!.reward).toEqual({ ms: 120 })

    // Back to the start, held there, and let go
    expect([await steps.pause(), await steps.back()]).toEqual([true, true])
    await until(() => store.status!.frozen)
    // Soon after another pulse the rig gives none, and while it is held there is no other
    for (let isGiven = false; !isGiven;) {
      await steps.water()
      isGiven = page.control.view.outcomes.water!.tone === 'good'
      if (!isGiven) await new Promise(resolve => { setTimeout(resolve, 100) })
    }
    expect(store.steps[0]!.result.ms).toBe(120)
    expect(await steps.pause()).toBe(true)
    await until(() => store.trials.length > start + 2)
    expect((await store.step('endSession')).outcome).toBe('done')
    const folder = await played
    await until(() => page.control.last.value)

    // The table of the trials has what each ran with, and its water; the page has the same
    const [head, ...rows] = readFileSync(path.join(folder, 'trials.tsv'), 'utf8').trimEnd().split('\n').map(line => line.split('\t')), of = (key: string) => rows.filter(row => row[head!.indexOf('ended')] === '1').map(row => row[head!.indexOf(key)]!)
    const values = of('values').map(text => JSON.parse(text) as Record<string, number>)
    const first = values.filter(({ rewardMs }) => rewardMs === 70).length
    expect(values).toEqual(values.map((_, i) => ({ rewardMs: i < first ? 70 : 120, trialEndCm: i < first ? 40 : 30, ...name === 'hallway02' && { falls: expect.any(Number) } })))
    expect([first >= start, values.length > first]).toEqual([true, true])
    expect(of('reward_requested_us').map(Number)).toEqual(values.map(({ rewardMs }) => 1000 * rewardMs!))
    expect([page.its.status.manualRewards, page.its.endedBy]).toEqual([1, 'operator'])
    await page.close()
  })
})

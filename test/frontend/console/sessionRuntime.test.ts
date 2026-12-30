// Sessions of v1 as the control window has them, with the real rig runtime on the simulated rig, the real motion worker and a shipped
// experiment (realRuntime.ts): an operator goes through the whole of one, with every step and a second window that opens in the middle, and
// what the window was told is held to what the session's folder has. In others the runtime hangs, or is killed. What the window says at each
// of these moments is told by its plain modules (windowOfV1.ts). Each step waits for what it needs, and holds the animal where that could
// pass by, so that a computer with much to do makes them slower and nothing else.
//
// It needs the Python environment that npm ci creates (.venv). Without it, it is skipped, but fails in CI.
import { createPinia } from 'pinia'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PositionRow, SessionEvent } from '../../../src/console/sessionLink.js'
import { useSessionStore } from '../../../src/stores/session.js'
import { EXPERIMENT, hasPython, realRuntimes, until } from './realRuntime.ts'
import { shipped } from './bothStandIns.ts'
import { TOKEN } from './runtimeStandIn.ts'
import { windowOf } from './windowOfV1.ts'

const FILE = `${EXPERIMENT}.experiment.json`
const run = hasPython ? describe : describe.skip

run('a session of v1 with the real rig runtime', () => {
  let real: Awaited<ReturnType<typeof realRuntimes>>
  beforeAll(async () => { real = await realRuntimes() }, 120_000)
  afterAll(async () => { await real?.remove() }, 60_000)
  beforeEach(() => {
    // The backend of v0.3 is not there, and has nothing to do with it
    const shownScene = async () => ({ design: { content: shipped(EXPERIMENT) } })
    vi.stubGlobal('window', { electron: { getWsPort: async () => 9, getOperatorToken: async () => 'x', shownScene } })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  /** A control window, and what it was told of positions */
  function open() {
    const store = useSessionStore(createPinia()), page = windowOf(store), rows: PositionRow[] = []
    store.onPositions((some: PositionRow[], world?: string) => {
      expect(some.every(row => row[6] === world)).toBe(true)
      rows.push(...some)
    })
    return { store, page, rows, async close() { page.close(); await store.disconnect() } }
  }
  /** Run was pressed, and the session runs */
  async function begin(session: string) {
    const window = open(), { store, page } = window, said: string[] = [], look = () => said.push(page.facts[1]!)
    page.watcher.ask({ file: FILE, maze: null }, Date.now())
    page.look()
    look()
    expect(page.voice).toBe('plain: Starting')
    const runtime = await real.launch(session)
    store.connectRuntime(runtime.access)
    // The program opens the stimulus window once the rig is armed (electron/v1Session.cjs)
    await until(() => store.status?.scene === 'absent' && store.status.isArmed)
    const stimulus = real.openStimulus(runtime)
    await until(() => store.status!.scene === 'loading')
    look()
    stimulus.isReady()
    await until(() => store.status!.scene === 'ready')
    look()
    stimulus.keepsTime()
    await until(() => store.state === 'running')
    return { ...window, runtime, stimulus, said }
  }
  /** What a window was told of a session, without the moments, which another one lays a little differently on its clock */
  const story = (events: readonly SessionEvent[]) => events.map(({ t: _, sentAt: __, ...event }) => event)

  it('goes on to its end with an operator who does every step, and two windows tell what its folder has', async () => {
    const { store, page, rows, runtime, said, close } = await begin('ses-operator')
    expect(said).toEqual(['its rig runtime starts', 'the stimulus loads its pictures', 'it is checked for 5 s whether the frames keep time'])
    expect(store.status).toMatchObject({ isV1: true, sessionId: 'ses-operator', experiment: FILE, maze: null, dataFile: runtime.access.folder, port: null })
    expect(page.voice).toBe('warned: Simulated rig. No ball is read, and no valve opens.')

    // Some trials, and the time after one, in which the task holds the animal in the dark
    await until(() => store.trials.length > 1 && store.status!.blackBy?.[0] === 'task')
    const { length: ended } = store.trials
    expect(store).toMatchObject({ trial: null, status: { trials: ended, heldBy: ['task'], frozen: false, blank: false, world: 'contextA', taskState: 'interval', variables: { laps: ended, rewardMs: 70 }, settings: [{ name: 'rewardMs', label: 'Reward', unit: 'ms', min: 20, max: 300, value: 70 }] } })
    expect(page.allLines.filter(line => line.startsWith('Trial')))
      .toEqual(store.trials.map(({ number }) => expect.stringMatching(new RegExp(`^Trial ${number}: rewarded \\| contextA, 2\\.\\d s`))).reverse())

    page.seen() // also that this runtime gives no water, if it gives none
    expect(page.voice).toBe('good: Running')

    const done = async (action: string, args?: object) => {
      const { outcome, words } = await store.step(action, args)
      expect(`${action} ${outcome} ${words}`).toBe(`${action} done `)
    }
    // As long as it is held no trial ends, neither the one that is open nor the one that begins next
    const now = () => [store.status!.frozen, store.status!.blank, store.status!.world, store.status!.reward]
    await done('freeze', { on: true })
    await until(() => store.trial)
    const { number } = store.trial!
    await done('display', { blank: true })
    expect([page.voice, now()]).toEqual([expect.stringMatching(/^paused: Paused for \d+ s\./), [true, true, 'contextA', { ms: 70 }]])
    await done('teleport', { to: 'start' })
    expect([store.trial!.returns, store.track.position!.slice(1, 3)]).toEqual([1, [0, 84]])
    await done('set', { name: 'rewardMs', value: 120 })
    await done('note', { text: ' Cable came loose,\nfixed at 3/4 of the lap ' })
    await done('mark')
    await done('display', { blank: false })
    expect(now()).toEqual([true, false, 'contextA', { ms: 120 }])
    expect(page.lines.slice(0, 6)).toEqual([
      '*Mark 1', '*Cable came loose, fixed at 3/4 of the lap', '*Set: Reward 120 ms', '*Back to start', expect.stringMatching(/^\*Paused \| \d+ s, black$/),
      expect.stringMatching(/^(?:No water|Trial)/)
    ])

    // Another window opens in the middle, and knows as much. It can do the same
    const other = open()
    other.store.connectRuntime(runtime.access)
    await until(() => other.store.state === 'running')
    expect(story(other.store.events)).toEqual(story(store.events))
    const bare = (trials: typeof store.trials) => trials.map(({ path: _, startedAt: __, endedAt: ___, ...trial }) => trial)
    expect(bare(other.store.trials)).toEqual(bare(store.trials))
    other.page.seen()
    expect([other.store.trial!.number, other.page.voice.split(' for')[0], other.page.session.knowsAll]).toEqual([number, 'paused: Paused', true])
    expect((await other.store.step('mark', { label: 'here' })).outcome).toBe('done')
    await until(() => store.events[0]!.label === 'here')

    // What cannot be done is refused with the reason, and is no event
    const events = store.events.length, why = async (action: string, args?: object) => {
      const { outcome, words } = await store.step(action, args)
      expect(outcome).toBe('refused')
      return words
    }
    expect(await why('run', { action: { switchWorld: 'attic' } })).toMatch(/"attic"/)
    expect(await why('teleport', { to: 'start', trial: 1 })).toBe(`Trial ${number} has started since`)
    expect(await why('note', { text: 'x'.repeat(501) })).toBe('A note can have 500 characters, and this one has 501')
    // Water by hand: as the rig can. A runtime that gives none says why
    const { valve } = store.status!
    if (valve.available) {
      const water = await store.step('reward')
      expect([water.outcome, Math.round(water.result.ms / 10)]).toEqual(['done', 12])
      expect(store.status!.manualRewards).toBe(1)
    } else expect(await why('reward')).toMatch(/^There is no water valve/)
    expect(store.events.slice(0, store.events.length - events).filter(({ kind }) => kind !== 'reward' && kind !== 'operator')).toEqual([])

    await done('run', { action: { switchWorld: 'contextB' } })
    expect(now()).toEqual([true, false, 'contextB', { ms: 120 }])
    await until(() => Date.now() - page.session.pauses[0]!.from > 1100)
    await done('freeze', { on: false })
    expect(store.status!.frozen).toBe(false)
    await until(() => store.trials.some(trial => trial.number === number))
    await done('freeze', { on: true })
    await until(() => store.trial)
    await done('run', { action: { trial: { end: 'by_hand' } } })
    const last = store.trials.at(-1)!
    expect([last.outcome, last.block, page.lines.some(line => line === '*Trial ended by hand')]).toEqual(['by_hand', null, true])
    await done('endSession')
    expect([store.state, page.session.endedBy, page.lines[0]]).toEqual(['ended', 'operator', 'Session ended'])
    expect(page.voice).toBe('warned: Ended, simulated rig. The figures are not those of a real rig.')
    expect(page.facts).toContainEqual(expect.stringMatching(/^paused for \d+ s$/))
    await until(() => other.store.state === 'ended')
    expect(story(other.store.events)).toEqual(story(store.events))
    expect(bare(other.store.trials)).toEqual(bare(store.trials))
    expect(await runtime.shutDown()).toBe(0)

    // ---- what the folder says ----
    const log = runtime.events(), record = JSON.parse(readFileSync(path.join(runtime.access.folder!, 'session.json'), 'utf8'))
    const asked = log.filter(({ src }) => src === 'operator').map(({ data: { client, action, outcome } }) => `${client} ${Object.keys(action)[0]} ${outcome}`)
    const names: Record<string, string> = { run: '' }
    const sent = [...store.steps].reverse().map(({ action, args, outcome }) => [action === 'run' ? Object.keys((args as { action: object }).action)[0] : names[action] ?? action, outcome].join(' '))
    // Those that this window has refused by itself were never sent
    expect(asked.filter(line => !line.endsWith('mark done')).map(line => line.replace(/^\S+ /, ''))).toEqual(sent.filter(line => !/^(?:mark|note refused|reward refused)/.test(line)))
    expect(asked.filter(line => line.endsWith('mark done'))).toHaveLength(2)

    expect(store.trials.map(({ number: n, outcome, world, durationS, rewards }) => [n, outcome, world, durationS, rewards])).toEqual(
      runtime.table('trials.tsv').filter(({ ended }) => ended === '1').map(row =>
        [Number(row.trial), row.outcome, row.world, (Number(row.end_t_dev_us) - Number(row.start_t_dev_us)) / 1e6, Number(row.rewards_done)]))

    // Positions are poses of the session, in their order, at most 20 a second but for those at which a way ends
    const poses = runtime.table('pose.tsv').map(row => [row.x_cm, row.z_cm, row.feet_y_cm, row.yaw_rad].map(Number).concat(Number(row.seq)).join(' ') + ` ${row.world}`)
    let from = 0
    for (const [, x, z, y, yaw, , world] of rows) {
      const at = poses.findIndex((pose, i) => i >= from && pose.startsWith(`${[x, z, y, yaw].join(' ')} `) && pose.endsWith(` ${world}`))
      expect(at).toBeGreaterThanOrEqual(from)
      from = at + 1
    }
    const lasted = (rows.at(-1)![0] - rows[0]![0]) / 1000
    expect(rows.length).toBeGreaterThan(15 * lasted)
    expect(rows.length).toBeLessThan(20 * lasted + 4 * (store.trials.length + 4))
    expect(rows.every(([t], i) => i === 0 || t > rows[i - 1]![0])).toBe(true)
    // The clock of the runtime was laid on that of the computer
    const ran = record.states.find(({ state }: { state: string }) => state === 'running'), ahead = Date.parse(ran.wall_utc) - ran.perf_ns / 1e6
    const ends = log.filter(({ kind }) => kind === 'trial_end').map(({ t_host_ns }) => t_host_ns / 1e6 + ahead)
    for (const [i, t] of [ran.perf_ns / 1e6 + ahead, ...ends].entries()) expect(Math.abs(t - [store.status!.startedAt, ...store.trials.map(({ endedAt }) => endedAt!)][i]!)).toBeLessThan(3000)
    expect(readFileSync(path.join(runtime.access.folder!, 'link.jsonl'), 'utf8') + JSON.stringify(log) + runtime.output()).not.toContain(TOKEN)
    await other.close()
    await close()
  }, 240_000)

  it('is told as lost while its runtime hangs, and then as the runtime says: without heartbeats the stimulus has left', async () => {
    const { store, page, runtime, stimulus, close } = await begin('ses-hangs')
    await until(() => store.trials.length)
    page.seen()
    const goOn = await runtime.hang()
    await until(() => Date.now() - store.heardAt > 700)
    const askedAt = Date.now(), steps = [store.step('freeze', { on: true }), store.step('note', { text: 'It hangs' })]
    await until(() => page.session.state === 'lost') // the window waits a moment longer than the store
    expect(page.voice).toMatch(/^bad: No news for \d+ s\. What stands here is old\. If the rig runtime does not come back, .*end the session\.$/)
    expect([store.whyNot.mark, store.link.state]).toEqual(['There is no news of the session', 'observing'])
    await until(() => Date.now() - askedAt > 3500 && stimulus.statuses.at(-1)!.state === 'fault') // too late for a step
    await goOn()
    await until(() => store.state === 'ended')
    expect([page.session.endedBy, page.voice]).toEqual([
      'window', expect.stringMatching(/^bad: Ended by itself at \d\d:\d\d\. The window of the stimulus has gone\. Run it again\. What was recorded until then is there\.$/)
    ])
    for (const line of [/^No news of the session \| \d+ s \(bad\)$/, /^Ended: the window of the stimulus has gone \(bad\)$/, /^The stimulus has gone, and the session ends \(bad\)$/]) expect(page.lines).toContainEqual(expect.stringMatching(line))
    // Each step is told as the record has it: too late, or after the end
    await Promise.all(steps)
    await until(() => store.steps.every(({ outcome }) => outcome !== 'unknown'))
    await runtime.shutDown()
    const recorded = runtime.events().filter(({ src }) => src === 'operator').map(({ data: { action, outcome } }) => `${Object.keys(action)[0]} ${outcome}`)
    expect(store.steps.map(({ action, outcome }) => `${action} ${outcome}`).sort()).toEqual(recorded.sort())
    expect(store.steps.find(({ action }) => action === 'freeze')!.outcome).toBe('refused')
    await close()
  }, 240_000)

  it('is told as lost when its runtime is killed, as over once the main process knows, and the next one takes its place', async () => {
    const { store, page, runtime, close } = await begin('ses-killed')
    await until(() => store.trials.length)
    page.seen()
    const mark = store.step('mark')
    runtime.kill()
    const { outcome } = await mark
    expect(['done', 'unknown']).toContain(outcome) // nobody may say that it was not done
    await until(() => page.session.state === 'lost') // the window waits a moment longer than the store
    expect([store.link, page.voice]).toEqual([{ state: 'down', words: 'The backend does not answer' }, expect.stringMatching(/^bad: No news for \d+ s\./)])
    const { trials } = store
    store.connectRuntime(null)
    expect([store.state, page.voice, store.trials]).toEqual(['failed', expect.stringMatching(/^bad: Ended, rig runtime lost at \d\d:\d\d\. What happened after that is not known here\./), trials])

    const next = await real.launch('ses-next')
    store.connectRuntime(next.access)
    await until(() => store.state === 'starting')
    expect([store.status!.sessionId, store.trials, store.steps, page.session.state]).toEqual(['ses-next', [], [], 'starting'])
    // It cannot begin: somebody has closed the stimulus window meanwhile
    const stimulus = real.openStimulus(next)
    await until(() => store.status!.scene === 'loading')
    await stimulus.close()
    await until(() => store.state === 'failed')
    expect(page.voice).toBe('bad: It did not start. The stimulus has gone during the start. Try again.')
    // Whoever counts whole sessions has to know that the one before has no end
    expect(store.events).toContainEqual(expect.objectContaining({ kind: 'warning', text: 'The session ses-killed did not end: its runtime stopped while it ran. It is marked as crashed now' }))
    expect(await next.shutDown()).toBe(0)
    await close()
  }, 240_000)
})

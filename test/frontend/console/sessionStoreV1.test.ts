// A session of v1 in the store of the running session (src/stores/session.js, src/console/eitherLink.ts): one session at a time, whichever
// version it is of, and what a page finds in the same fields. In virtual time, with a stand-in for the backend and one for the rig runtime.
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import { rewardIn } from '../../../src/console/designStart.ts'
import type { PositionRow } from '../../../src/console/sessionLink.js'
import { useSessionStore } from '../../../src/stores/session.js'
import { bothStandIns, DESIGN, FOLDER } from './bothStandIns.ts'
import { START } from './runtimeStandIn.ts'
import type { AskedCommand } from './runtimeStandIn.ts'

let rig: ReturnType<typeof bothStandIns>
const begin = () => {
  rig = bothStandIns()
  setActivePinia(createPinia())
}
beforeEach(() => {
  begin()
  // Of a backend that is not there its client tells the console
  vi.spyOn(console, 'error').mockImplementation((...words) => { if (!/WebSocket error/.test(words.join(' '))) throw new Error(words.join(' ')) })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
async function open() {
  const session = useSessionStore()
  session.connect()
  await pass(0)
  return session
}
/** ... with a session of v1 that runs, in its first trial */
async function openRunning() {
  const session = await open(), { main, runtime } = rig
  main.start()
  runtime.begin()
  runtime.trialStart(1, { block: 'a' })
  await pass(200)
  return { session, ...rig }
}

describe('one session at a time', () => {
  it('that of v1 is there from the first word of its runtime on, and stays when it is over', async () => {
    const session = await open(), { backend, runtime, main } = rig
    backend.begin()
    backend.happens('trial_end', 1, { durationS: 3, rewarded: true })
    backend.say({ state: 'ended', trials: 1 })
    main.start()
    await backend.goOn(3) // it tells its last session once a second
    expect([session.state, session.status!.experiment, session.trials.length]).toEqual(['ended', 'hallway04_experiment.py', 1])

    runtime.begin({ isRunning: false })
    await pass(100)
    expect(session).toMatchObject({ state: 'starting', status: { isV1: true, experiment: 'context-a-b-a.experiment.json', dataFile: FOLDER, scene: 'absent' }, trials: [], events: [] })
    await backend.goOn(3)
    expect([session.state, session.status!.isV1]).toEqual(['starting', true])
    runtime.begin()
    runtime.trialStart(1)
    await backend.goOn(3)
    expect([session.state, session.events.map(({ kind }) => kind)]).toEqual(['running', ['trial_start', 'start']])
    runtime.enter('complete')
    main.gone()
    await backend.goOn(30)
    expect([session.state, session.status!.isV1, session.link.state]).toEqual(['ended', true, 'observing'])
  })

  it('and the next one takes its place, of either version', async () => {
    const { session, backend, runtime, main } = await openRunning()
    runtime.enter('complete')
    main.gone()
    backend.begin()
    await backend.goOn(3)
    expect([session.state, session.status!.isV1, session.status!.maze, session.trial!.number]).toEqual(['running', undefined, 'Hallway04', 1])
    expect((await session.step('mark')).outcome).toBe('done')
    expect(backend.steps()).toEqual([{ action: 'mark' }])
    backend.say({ state: 'ended' })

    runtime.isUp = true
    runtime.begin({ session: 'another' })
    main.start({ token: 'a'.repeat(32) })
    await backend.goOn(2)
    expect([session.state, session.status!.sessionId]).toEqual(['running', 'another'])
    runtime.enter('complete')
    main.gone()
    backend.begin()
    backend.say({ state: 'ended' })
    // One that has failed when this window hears of it is news, too
    runtime.isUp = true
    runtime.begin({ session: 'third', isRunning: false })
    runtime.enter('aborted', 'arming failed: could not open port COM3')
    main.start()
    await backend.goOn(2)
    expect([session.state, session.status!.error]).toEqual(['failed', 'Arming failed: could not open port COM3'])
  })

  it('but none that runs is hidden, should there ever be two', async () => {
    const { session, backend, runtime, main } = await openRunning()
    backend.begin()
    await backend.goOn(2)
    expect([session.state, session.status!.isV1]).toEqual(['running', true])
    runtime.enter('complete')
    await backend.goOn(2)
    expect([session.state, session.status!.isV1]).toEqual(['running', undefined])
    main.gone()
    runtime.isUp = true
    runtime.begin({ session: 'another' })
    main.start({ token: 'a'.repeat(32) })
    await backend.goOn(2)
    expect([session.state, session.status!.isV1, (await session.step('mark')).outcome, backend.steps().length]).toEqual(['running', undefined, 'done', 1])
  })

  it('and one that goes on never makes way for one that does not', async () => {
    const random = createSplitMix64(20261225)
    for (let round = 0; round < 40; round++) {
      vi.useRealTimers()
      begin()
      const session = await open(), { backend, runtime, main } = rig
      let going = '', count = 0
      for (let i = 0; i < 25; i++) {
        const isV1 = random.below(2) === 1
        if (going && random.below(2)) {
          // It ends as such sessions end
          if (going.startsWith('v1')) {
            runtime.enter(random.below(3) ? 'complete' : 'aborted', 'the scene has gone')
            if (random.below(2)) main.gone()
          } else backend.say({ state: 'ended' })
          going = ''
        } else if (!going) {
          going = `${isV1 ? 'v1' : 'v0.3'} ${++count}`
          if (isV1) {
            main.gone()
            runtime.isUp = true
            runtime.begin({ session: going.replace(' ', '-') })
            main.start({ token: `${count}`.padStart(32, '0') })
          } else backend.begin({ sessionId: going })
        } else if (random.below(4) === 0) backend.breakOff()
        await backend.goOn(2 + random.below(4))
        if (going) expect([session.state, session.status!.sessionId.replace('-', ' ')]).toEqual(['running', going])
        else expect(session.state).toMatch(/none|ended/)
      }
      void session.disconnect()
      await pass(100)
    }
  }, 60_000)

  it('and what becomes of a runtime that another one has replaced is no news any more', async () => {
    const { session, runtime, main } = await openRunning()
    runtime.begin({ session: 'another' })
    main.start({ token: 'a'.repeat(32) }) // nobody has said that the first one has gone
    const states = new Set<string>()
    for (let i = 0; i < 50; i++) {
      await pass(100)
      states.add(`${session.state} ${session.status!.sessionId}`)
    }
    expect([...states]).toEqual(['running another'])
  })

  it('has the steps, the link and the questions that belong to it', async () => {
    const session = await open(), { backend, runtime, main } = rig, words = 'A session is running, and it comes first. Ask again when it is over'
    main.start()
    await pass(0)
    expect(await session.describe('hallway04_experiment.py')).toEqual({ description: null, words })
    runtime.begin()
    runtime.trialStart(1)
    await pass(100)
    const mark = session.step('mark')
    await pass(200)
    expect([(await mark).outcome, runtime.commands.map(({ action }) => action), backend.steps()]).toEqual(['done', [{ mark: {} }], []])
    const walks = session.walk(true)
    await pass(0)
    expect(await walks).toEqual({ outcome: 'refused', words: 'No rehearsal is running, and in a session only the animal rolls the ball' })

    backend.breakOff({ stop: true }) // which has nothing to do with this session
    expect([session.link.state, session.whyNot.freeze]).toEqual(['observing', ''])
    runtime.breakOff()
    expect([session.link, session.whyNot.freeze]).toEqual([{ state: 'down', words: 'The backend does not answer' }, 'The backend does not answer'])
    await pass(1100)
    expect(session.link.state).toBe('observing')
    runtime.enter('complete')
    await pass(100)
    expect(session.link).toEqual({ state: 'down', words: 'The backend does not answer' })
    main.gone()
    backend.isUp = true
    backend.onAsk = ({ answer }) => answer('description', { experiment: 'hallway04_experiment.py' })
    await pass(3000)
    expect(await session.describe('hallway04_experiment.py')).toEqual({ description: { experiment: 'hallway04_experiment.py' }, words: '' })
  })

  it('and disconnect() leaves both, until connect()', async () => {
    const { session, runtime, main } = await openRunning()
    const done = session.disconnect()
    await pass(3000)
    await done
    expect([main.takers.size, session.link.state, session.state]).toEqual([0, 'off', 'lost'])
    session.connect()
    session.connect()
    await pass(200)
    expect([main.takers.size, session.link.state, session.state, runtime.sockets.length]).toEqual([1, 'observing', 'running', 2])
    main.start() // told once more
    await pass(100)
    expect(runtime.sockets.length).toBe(2)
  })

  it('a runtime that stops leaves its session as over, and nobody knows how it ended', async () => {
    const { session, main } = await openRunning()
    main.gone()
    expect([session.state, session.status!.error]).toEqual(['failed', expect.stringMatching(/^The rig runtime has stopped during this session/)])
    expect([session.link.state, session.trial!.number]).toEqual(['observing', 1])
    // One that has never said a word leaves nothing
    const { status } = session
    rig.runtime.isUp = false
    main.start({ token: 'b'.repeat(32) })
    await pass(5000)
    main.gone()
    await pass(5000)
    expect(session.status).toBe(status)
    rig.backend.onAsk = ({ answer }) => answer('description', { experiment: 'x.py' })
    expect((await session.describe('x.py')).words).toBe('')
  })
})

describe('before a start', () => {
  const RIG = {
    name: 'rig 2', dataRoot: 'E:\\data', problems: [],
    devices: [{ role: 'motion', what: 'port COM3, profile legacy-v0.3' }, { role: 'reward', what: 'device Dev1, channel ao0' }]
  }

  it('an experiment of v1 is described by the rig file and by itself, with the ports that the backend knows', async () => {
    const session = await open(), { backend, main } = rig
    main.rig = async () => RIG
    const ports = [{ name: 'COM3', description: 'USB Serial Device (COM3)' }]
    backend.onAsk = ({ answer }) => answer('description', { experiment: null, ports, warnings: [] })
    const { description, words } = await session.describe(DESIGN)
    expect(words).toBe('')
    expect(description).toMatchObject({
      experiment: DESIGN, maze: null, port: 'COM3', ports, output: 'Dev1/ao0', reward: { ms: 70, variable: false }, settings: [], actions: [],
      folder: { path: 'E:\\data', isThere: null, freeBytes: null }, rehearsal: { available: true }, warnings: []
    })

    // What nobody knows is null, and a rig that is less than one is told
    main.content = null
    backend.onAsk = ({ answer }) => answer('describe_error', { error: 'No file was named' })
    expect((await session.describe(DESIGN)).description).toMatchObject({ ports: null, reward: { ms: null, variable: true } })
    main.rig = async () => ({ ...RIG, devices: RIG.devices.slice(0, 1) })
    expect((await session.describe(DESIGN)).description).toMatchObject({ output: null, warnings: ['This rig has no valve: rewards are recorded, and none is given'] })
    const real = { role: 'reward', what: 'device Dev1, channel ao0' }, isNone = 'This rig has no valve: rewards are recorded, and none is given'
    for (const [devices, port, output, warnings] of [
      [['motion', 'reward'].map(role => ({ role, what: 'simulated' })), null, 'simulated', ['Simulated rig: no ball is read, and no valve opens']],
      [[RIG.devices[0]!, { role: 'reward', what: 'simulated' }], 'COM3', 'simulated', ['Simulated valve: rewards are counted, and no water comes']],
      [[{ role: 'motion', what: 'simulated' }, real], null, 'Dev1/ao0', ['Simulated ball: the real one does not move the animal']],
      [[{ role: 'motion', what: 'simulated' }], null, null, ['Simulated ball: the real one does not move the animal', isNone]]
    ] as const) {
      main.rig = async () => ({ ...RIG, devices })
      expect((await session.describe(DESIGN)).description).toMatchObject({ port, output, warnings })
    }
  })

  it('or it is said why a start would fail', async () => {
    const session = await open(), { backend, main } = rig, why = async () => (await session.describe(DESIGN)).words
    backend.onAsk = ({ answer }) => answer('describe_error', { error: 'No file was named' })
    expect(await why()).toBe('No rig file is chosen. It says where the ball, the valve and the data are')
    main.rig = async () => ({ name: 'rig2.json', problems: ['/motion/displayMode: missing.', '/safety: missing.'] })
    expect(await why()).toBe('The rig file rig2.json cannot be used. /motion/displayMode: missing. /safety: missing.')
    main.rig = async () => { throw new Error('gone') }
    expect(await why()).toBe('The rig file could not be looked at: gone')
    main.rig = async () => RIG
    main.start()
    expect(await why()).toBe('A session is running, and it comes first. Ask again when it is over')
    expect(backend.received.filter(({ type }) => type === 'describe').every(({ data }) => data.filename === undefined)).toBe(true)
  })
})

describe('the trials of v1', () => {
  it('begin when the task says so, and have an outcome, a block, a world and any number of rewards', async () => {
    const { session, runtime } = await openRunning()
    expect(session.trial).toMatchObject({ number: 1, startedAt: START, endedAt: null, block: 'a', world: 'contextA', rewards: 0, path: [] })
    runtime.pulse(70)
    await pass(4800)
    runtime.happens('fall')
    runtime.trialEnd('hit', 5_000_000)
    runtime.pulse(70.4) // the valve closes after the end
    await pass(100)
    expect(session.trial).toBe(null)
    expect(session.trials).toMatchObject([
      { number: 1, startedAt: START, endedAt: START + 5000, durationS: 5, rewarded: true, rewards: 2, waterMs: 140.4, outcome: 'hit', block: 'a', world: 'contextA', values: { laps: 1 }, falls: 1 }
    ])
    expect(session.whyNot.teleport).toBe('')

    await pass(2000)
    runtime.numbers.task!.world = 'contextB'
    runtime.trialStart(2, { block: 'b' })
    runtime.pulse(40, { source: 'operator' })
    runtime.trialEnd(null, 100_000)
    await pass(100)
    expect(session.trials[1]).toMatchObject({ number: 2, outcome: null, rewarded: false, rewards: 0, manualMs: 40, waterMs: 0, block: 'b', world: 'contextB' })
    runtime.pulse(70)
    runtime.trialStart(3, { block: 'b' })
    await pass(100)
    expect(session.trials[1]).toMatchObject({ number: 2, outcome: null, rewarded: true, rewards: 1, waterMs: 70 })
    expect(session.trial).toMatchObject({ number: 3, startedAt: START + 7200 })
    expect(session.track.rewards.map(({ ms, manual }) => [ms, manual])).toEqual([[70, false], [70.4, false], [40, true], [70, false]])
    runtime.enter('complete')
    await pass(0)
    expect(session.trial).toMatchObject({ number: 3, endedAt: null }) // the one in which it ended
  })

  it('are counted by their outcomes, also those whose water comes after their end', async () => {
    const { session, runtime } = await openRunning(), said = () => session.tally.map(({ block, world, outcome, trials, rewarded }) => `${block} ${world} ${outcome} ${trials} ${rewarded}`)
    expect(session.tally).toEqual([])
    runtime.pulse(70)
    runtime.trialEnd('hit')
    await pass(100)
    const before = session.tally
    expect(said()).toEqual(['a contextA hit 1 1'])
    for (const [n, outcome] of [[2, 'miss'], [3, 'hit'], [4, null]] as const) {
      runtime.trialStart(n, { block: n === 4 ? 'b' : 'a' })
      runtime.trialEnd(outcome)
    }
    await pass(100)
    expect(said()).toEqual(['a contextA hit 2 1', 'a contextA miss 1 0', 'b contextA null 1 0'])
    runtime.pulse(70, { trial: 3 })
    runtime.pulse(70, { trial: 3 }) // twice, and it is still one trial
    await pass(100)
    expect(said()).toEqual(['a contextA hit 2 2', 'a contextA miss 1 0', 'b contextA null 1 0'])
    expect(session.tally).not.toBe(before)
    expect(session.tally.reduce((sum, { trials }) => sum + trials, 0)).toBe(session.status!.trials)
  })

  it('have the water in microlitres where the valve is calibrated, and the rewards that were refused', async () => {
    const { session, runtime } = await openRunning()
    runtime.pulse(70, { volume_ul: 5.575 })
    runtime.pulse(70, { volume_ul: 5.575 })
    runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'A pulse of 900 ms is too long for this rig.' })
    runtime.trialEnd('hit')
    runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'The session is ending.' })
    runtime.trialStart(2)
    await pass(100)
    expect([session.trials[0], session.trial]).toMatchObject([{ rewards: 2, waterMs: 140, waterUl: 11.15, refused: 2, rewarded: true }, { rewards: 0, refused: 0 }])
    expect(session.trial!.waterUl).toBeUndefined()
  })

  it('take place in the world that the task has drawn for them as it began them, as trials.tsv has it', async () => {
    const { session, runtime } = await openRunning(), goTo = (to: string, more = {}) => {
      runtime.happens('world_switch', { from: runtime.numbers.task!.world, to, spawn: 'start', transition: { type: 'cut' }, due_us: null, ...more })
      runtime.numbers.task!.world = to
    }
    runtime.trialEnd('hit')
    runtime.seq = 500
    runtime.trialStart(2)
    goTo('contextB')
    await pass(100)
    expect(session.trial).toMatchObject({ number: 2, world: 'contextB' })
    runtime.seq = 900
    goTo('contextA') // in its middle: it stays that of its beginning
    await pass(100)
    expect(session.trial).toMatchObject({ number: 2, world: 'contextB' })
    runtime.trialEnd('hit', 1000, { world: 'contextB' })
    runtime.trialStart(3)
    goTo('contextB', { source: 'operator', button: 'next' }) // with the button that has begun it
    await pass(100)
    expect([session.trials.map(({ world }) => world), session.trial!.world]).toEqual([['contextA', 'contextB'], 'contextB'])
  })

  it('are none before the first, whatever happens then', async () => {
    const session = await open(), { runtime, main } = rig
    main.start()
    runtime.begin()
    runtime.pulse(40, { source: 'operator' })
    runtime.happens('fall')
    runtime.goes([0, 84], [0, 80])
    await pass(100)
    expect([session.trial, session.trials, session.events.map(({ kind }) => kind)]).toEqual([null, [], ['fall', 'reward', 'start']])
    expect(session.track.position).toEqual([START, 0, 80, 0, 0, 0, 'contextA'])
  })

  it('have the way of the animal in them, and no way that lies between them', async () => {
    const { session, runtime } = await openRunning(), taken: Array<[rows: PositionRow[], world: string | undefined]> = []
    session.onPositions((rows: PositionRow[], world?: string) => { taken.push([rows, world]) })
    for (let z = 80; z > 60; z -= 2) {
      runtime.goes([0, z], [0, z - 1])
      await pass(100)
    }
    runtime.trialEnd('hit')
    runtime.goes([0, 59], [0, 58]) // it runs on
    await pass(100)
    const { task } = runtime.numbers
    task!.world = 'contextB'
    runtime.goes([0, 84])
    runtime.trialStart(2)
    runtime.goes([0, 83], [0, 82])
    runtime.numbers.task!.world = 'contextA'
    runtime.goes([0, 82.5])
    await pass(100)
    expect(session.trials[0]!.path.map(([, , z]) => z)).toEqual([80, 61])
    expect(session.trial!.path.map(([, , z, , , , world]) => [z, world])).toEqual([[83, 'contextB'], [82, 'contextB'], [82.5, 'contextA']])
    expect(taken.at(-1)).toEqual([[[expect.any(Number), 0, 82.5, 0, 0, 2, 'contextA']], 'contextA'])
    expect(taken.every(([rows, world]) => rows.every(row => row[6] === world))).toBe(true)
    // It ran at 20 cm/s all the time, also between the trials
    expect(new Set(session.track.speed.map(({ speed }) => Math.round(speed!)))).toEqual(new Set([20]))
  })
})

it('the licks of the last minute are there with their times, and go with it', async () => {
  const { session, runtime } = await openRunning(), changes = session.trackChanges
  runtime.numbers.licks = { count: 0, level: 0 }
  await pass(1000)
  runtime.numbers.licks = { count: 3, level: 1 }
  await pass(100)
  expect([session.track.licks, session.trackChanges > changes]).toEqual([[{ t: START + 1300, count: 3 }], true])
  runtime.numbers.licks = { count: 4, level: 1 }
  await pass(59_900)
  expect(session.track.licks.map(({ count }) => count)).toEqual([3, 1])
  await pass(1000)
  expect(session.track.licks).toEqual([])
})

it('the last minute begins anew when the clock of the computer was set back, and goes on', async () => {
  const { session, runtime } = await openRunning(), { track } = session
  const run = async (tenths: number) => {
    for (let i = 0; i < tenths; i++) {
      runtime.goes([0, 80 - 2 * i], [0, 79 - 2 * i])
      await pass(100)
    }
  }
  await run(30)
  runtime.pulse(70)
  await run(1)
  expect([track.speed.length > 5, track.rewards.length]).toEqual([true, 1])
  vi.setSystemTime(Date.now() - 3_600_000)
  await run(30)
  const [first, ...rest] = track.speed.map(({ speed }) => speed === null ? null : Math.round(speed))
  expect([track.rewards, first, rest.length > 5, new Set(rest)]).toEqual([[], null, true, new Set([20])])
  expect(track.speed.every(({ t }) => Math.abs(Date.now() - t) < 4000)).toBe(true)
})

describe('water by hand', () => {
  it('is as much as one reward by the file, before the task has given any', async () => {
    const { session, runtime } = await openRunning()
    await pass(100)
    expect([session.whyNot.reward, session.status!.reward]).toEqual(['', { ms: 70 }])
    runtime.onCommand = ({ done }: AskedCommand) => {
      runtime.pulse(70.2, { source: 'operator' })
      done({ cmd_id: 1, outcome: 'done', width_us: 70_200 })
    }
    const water = session.step('reward')
    expect(session.whyNot.reward).toBe('The answer to the last one has not come yet')
    await pass(200)
    expect(await water).toMatchObject({ outcome: 'done', result: { ms: 70.2, n: 1 } })
    expect(runtime.commands.map(({ action }) => action)).toEqual([{ reward: { durationMs: 70 } }])
  })

  it('has to be given a size if the file does not say it', async () => {
    rig.main.content = '{"task": [{"reward": {"durationMs": 70}}, {"reward": {"durationMs": 40}}]}'
    const { session, runtime } = await openRunning()
    await pass(100)
    expect(session.whyNot.reward).toBe('The task has given no water yet, so nobody knows how much one reward is')
    expect((await session.step('reward')).outcome).toBe('refused')
    const water = session.step('reward', { ms: 40 })
    await pass(200)
    expect([(await water).outcome, runtime.commands.length]).toEqual(['done', 1])
    runtime.pulse(70)
    await pass(100)
    expect(session.whyNot.reward).toBe('')
  })

  it.each([
    ['{"a": {"reward": {"durationMs": 70}}, "b": [{"reward": {"durationMs": 70}}], "zones": {"reward": {"position": [0, 1, 2]}}}', { ms: 70 }],
    ['{"reward": {"durationMs": 70}, "other": {"durationMs": 5}}', { ms: 70 }], ['{"reward": {"volumeUl": 4.5}}', { ul: 4.5 }], ['{"reward": {"durationMs": {"param": "rewardMs"}}}', undefined],
    ['[{"reward": {"durationMs": 70}}, {"reward": {"volumeUl": 4.5}}]', undefined], ['{"zones": {}}', undefined]
  ])('of an experiment %s', (states, size) => { expect(rewardIn(`{"task": {"stateMachine": ${states}}}`)).toEqual(size ? { reward: size } : {}) })
})

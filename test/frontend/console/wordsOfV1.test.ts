// What the control window says of a session of v1, in the words of its plain modules (watch.ts, voice.ts, events.ts, charts.ts,
// failures.ts): from the press on Run to its results, and for everything that can go wrong. In virtual time, with a stand-in for the rig
// runtime; sessionRuntime.test.ts has a real one.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { recentMedian, timesOf, trialWords } from '../../../src/console/charts.ts'
import { failureOf, shortly } from '../../../src/console/failures.ts'
import { recordOf } from '../../../src/console/records.ts'
import { createReader } from '../../../src/console/runtimeNews.ts'
import { nextOf, restFacts, verdictOf, voiceOf } from '../../../src/console/voice.ts'
import type { Chosen } from '../../../src/console/voice.ts'
import { shortName } from '../../../src/console/words.ts'
import { useSessionStore } from '../../../src/stores/session.js'
import { bothStandIns } from './bothStandIns.ts'
import type { AskedCommand } from './runtimeStandIn.ts'
import { windowOf } from './windowOfV1.ts'

const FILE = 'context-a-b-a.experiment.json'
let rig: ReturnType<typeof bothStandIns>
let store: ReturnType<typeof useSessionStore>
let page: ReturnType<typeof windowOf>
beforeEach(async () => {
  rig = bothStandIns()
  setActivePinia(createPinia())
  store = useSessionStore()
  store.connect()
  await pass(0)
  page = windowOf(store)
})
afterEach(() => {
  page.close()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms)
/** A session that runs, in its first trial */
async function begin(): Promise<void> {
  rig.main.start()
  rig.runtime.begin({ port: 'COM3' })
  rig.runtime.trialStart(1, { block: 'A' })
  await pass(1000)
}
/** So many seconds in which all is well: the files grow */
async function goOn(seconds: number): Promise<void> {
  for (let s = 0; s < seconds; s++) {
    rig.runtime.numbers.bytes_on_disk! += 2000
    await pass(1000)
  }
}
const FACTS = ['Stimulus 60 frames/s', 'Ball 250 samples/s, 0 lost', 'Water ready', 'Data 0.00 MB', 'Runtime connected']
/** An alarm of the runtime, by what it writes into the record */
const alarm = (code: string, reason: string, about?: string) => rig.runtime.tell({ alarm: { source: 'link', code, reason, ...(about && { about }) } })

describe('while it starts', () => {
  it('it says how far it is, and only after 20 s that this takes long', async () => {
    const { runtime, main } = rig, seen: string[][] = []
    const look = () => seen.push([page.voice, page.facts[1]!])
    page.watcher.ask({ file: FILE, maze: null }, Date.now())
    page.look()
    look()
    await pass(1500)
    main.start()
    runtime.enter('configured') // it opens the port, which can take a while
    await pass(1500)
    look()
    runtime.begin({ isRunning: false })
    await pass(1500)
    look()
    for (const scene of ['loading', 'ready'] as const) {
      runtime.scene = scene
      await pass(4000)
      look()
    }
    expect(seen).toEqual([
      ['plain: Starting', 'its rig runtime starts'], ['plain: Starting', 'the ball, the valve and the files are being opened'],
      ['plain: Starting', 'the stimulus window opens'], ['plain: Starting', 'the stimulus loads its pictures'], ['plain: Starting', 'it is checked for 5 s whether the frames keep time']
    ])
    await pass(8000)
    expect(page.voice).toBe('warned: The start takes long. 20 s so far, 10 s are usual. Cancel ends it; then try again.')
    runtime.begin()
    await pass(100)
    expect([page.voice, page.lines]).toEqual(['good: Running', ['Session began']])
  })

  it.each([
    ['arming failed: ball: could not open port \'COM3\': FileNotFoundError(2, \'x\', None, 2)', 'COM3 is not there', 'port', 'Is the cable of the ball in? If it has another port now, choose it on the page of the experiment, beside Ball.'],
    ["arming failed: ball: this computer has no serial port COM3 (it has: COM4). Is the cable in, and is it the right port?", 'COM3 is not there', 'port'],
    ["arming failed: ball: cannot open port 'COM3': could not open port 'COM3': PermissionError(13, 'Access is denied.', None, 5)", 'COM3 is in use', 'port'],
    ['arming failed: ball: another program holds the port COM3. Close it there first: a serial monitor', 'COM3 is in use', 'port'],
    ["arming failed: device 'ball' did not answer hello within 5 s", 'The ball does not answer', 'port'],
    ["arming failed: device 'ball' does not match the rig file: period_us is 4000, not 1000", 'It is another ball', 'port'],
    ["arming failed: [WinError 3] The system cannot find the path specified: 'E: data'", 'No data can be written', 'data', 'Is the disk of the data there? For another folder, choose it on the page of the experiment, beside Data.'],
    ['arming failed: [Errno 28] No space left on device', 'The disk is full', 'data'],
    ['arming failed: the data root D: data has 0.21 GB free, but a session at 1000 samples per second writes about 1.380 GB per hour, and a session is armed only with room for 1 h of its data (1.38 GB)', 'The disk is nearly full', 'data'],
    ["arming failed: device 'valve': the output Dev1 ao0 cannot be used: Device identifier is invalid (this computer has Dev2)", 'Dev1/ao0 cannot be used', 'water', 'Is the card connected? If it has another name here, choose the output beside Water on the page of the experiment.'],
    ['arming failed: the valve does not answer', 'The rig is not ready', null],
    ["starting failed: device 'ball' did not answer start within 1 s", 'The ball does not answer', 'port'],
    ['starting failed: the ball is not at rest', 'The rig is not ready', null],
    ['the frame clock did not pass its self-test: 47 frames per second on a display of 60 Hz', 'The frames keep no time', 'stimulus'],
    ['the self-test of the frame clock has given no result within 15 s: the window hardly draws any frames', 'The frames keep no time', 'stimulus'],
    ['the experiment file was changed while the session was being started: the scene shows another version of it than the session folder has. Start the session again', 'It did not start', null],
    ['the scene has gone without a word, as when its window crashes (close code 1006)', 'It did not start', 'stimulus']
  ])('it says why it did not: %s', async (reason, title, part, advice?: string) => {
    rig.main.start()
    rig.runtime.begin({ port: 'COM3', isRunning: false })
    await pass(3000)
    rig.runtime.enter('aborted', reason)
    await pass(0)
    const { session } = page, failure = failureOf(session.error!, session.status.port)
    expect([session.state, failure.title, failure.part, failure.inFile]).toEqual(['failed', title, part, false])
    if (advice) expect(failure.advice).toBe(advice)
    expect(page.voice).toBe(`bad: ${title}. ${failure.advice}`)
  })

  // What the main process says of a start (electron/v1Session.cjs)
  it.each([
    ['No rig file is chosen. It says where the ball, the valve and the data are. The file sim.json in the folder rigs is that of a simulated rig.', 'No rig file is chosen', null],
    ['The rig file rig2 cannot be used. /motion/displayMode: missing; a session with a picture needs it.', 'The rig file cannot be used', null],
    ['The experiment Context A-B-A cannot run. Its file has an error.', 'The experiment cannot run', null],
    ['The stimulus window cannot show the experiment: Unknown texture.', 'The experiment cannot run', null],
    ['The data folder D:\\data cannot be written: The system cannot find the path specified. Another one can be chosen on the page of the experiment, beside Data.', 'No data can be written', 'data'],
    ['The data folder D:\\data cannot be written: No space left on device. Another one can be chosen on the page of the experiment, beside Data.', 'The disk is full', 'data'],
    ['The stimulus window was closed.', 'It did not start', 'stimulus'], ['The stimulus window was not ready within 60 s.', 'It did not start in time', 'stimulus'],
    ['The rig runtime did not start (exit code 1): No module named threemaze.', 'It did not start', null]
  ])('nor why its window did not open: %s', (why, title, part) => {
    const failure = failureOf(why, null)
    expect([failure.title, failure.part, failure.inFile]).toEqual([title, part, false])
  })
})

describe('while it runs', () => {
  it('it has the trials with their outcomes, the blocks, and what a person did', async () => {
    const { runtime } = rig
    await begin()
    expect([page.voice, page.title, page.facts, page.lines]).toEqual(['good: Running', 'Running 0:01 - three-maze', FACTS, ['Session began']])
    runtime.pulse(70)
    runtime.trialEnd('hit', 3_000_000)
    runtime.pulse(70)
    // Between two trials the task holds the animal in the dark: that is right, and no pause
    for (const what of ['held_by', 'black_by'] as const) runtime.keep(what, 'task', true)
    await pass(1000)
    expect([page.voice, page.session.pauses, page.session.trial]).toEqual(['good: Running', [], null])
    for (const what of ['held_by', 'black_by'] as const) runtime.keep(what, 'task', false)
    for (const n of [2, 3]) {
      runtime.trialStart(n, { block: 'B' })
      runtime.trialEnd(null, 2_000_000)
      if (n === 3) runtime.pulse(70) // the valve closes after the end
    }
    runtime.trialStart(4, { block: 'B' })
    await pass(1000)
    expect(page.lines).toEqual(['Trials 2 to 3 | 1 rewarded (good)', 'Block B | from trial 2', 'Trial 1: hit | contextA, 3.0 s (good)', 'Session began'])
    expect(page.session.trials.map(trialWords)).toEqual(['Trial 1, 3.0 s, hit, 2 rewards, block A', 'Trial 2, 2.0 s, no water, block B', 'Trial 3, 2.0 s, rewarded, block B'])
    const chart = timesOf(page.session, { width: 400, height: 100 })
    expect([chart.last, chart.dots.match(/M/g)!.length, chart.dry.match(/M/g)!.length, recentMedian(page.session.trials)]).toEqual([3, 2, 1, null])

    runtime.onCommand = ({ action, done }: AskedCommand) => {
      if (action.freeze !== undefined) runtime.keep('held_by', 'operator', action.freeze)
      if (action.display) runtime.keep('black_by', 'operator', action.display === 'blank')
      if (action.reward) runtime.pulse(null, { source: 'operator', commanded_us: 70_000 })
      if (action.teleport) runtime.happens('teleport_applied', { source: 'operator', epoch: 1, spawn: 'start', x: 0, feet_y: 0, z: 84, yaw: 0 })
      done()
    }
    for (const [action, args] of [
      ['reward'], ['teleport', { to: 'start' }], ['note', { text: 'Grooms' }], ['mark'], ['set', { name: 'rewardMs', value: 90 }], ['run', { action: { trial: { end: 'by_hand' } } }], ['freeze', { on: true }],
      ['display', { blank: true }]
    ] as Array<[string, object?]>) {
      void store.step(action, args)
      await pass(200)
    }
    await pass(3000)
    expect(page.voice).toBe('paused: Paused for 3 s. The ball does not move the animal. Recording goes on.')
    expect(page.lines.slice(0, 7)).toEqual(['*Paused | 3 s, black', '*Trial ended by hand', '*Set: Reward 90 ms', '*Mark 1', '*Grooms', '*Back to start', '*Water by hand | 70 ms asked for'])
    void store.step('freeze', { on: false })
    await pass(1200)
    expect(page.voice).toBe('good: Running')
    runtime.pulse(31, { source: 'operator', outcome: 'truncated' })
    await pass(100)
    expect(page.lines[0]).toBe('*Water by hand | 31 ms, cut short')
  })

  it('to end it is asked with where its data are, and one of which nothing is heard is that of the rig runtime', async () => {
    await begin()
    Object.assign(page.page, { asking: 'button' })
    expect(page.voice).toBe('plain: End this session?. 0 trials are in its folder. The stimulus closes and COM3 is released.')
    rig.runtime.hang()
    await pass(5000)
    expect(page.voice).toMatch(/^bad: End this session\?\. 0 trials are in its folder\. The stimulus closes\. Whether the valve shuts and COM3 is released nobody can say without the rig runtime\.$/)
    Object.assign(page.page, { asking: '', closing: { since: Date.now(), closesWindow: false } })
    expect(page.voice).toBe('plain: Ending. The stimulus is being closed. The rig runtime does not answer.')
  })

  it('a rate of 144 frames a second is right, and no gain', async () => {
    await begin()
    rig.runtime.numbers.frame_rate_hz = 143.9
    await goOn(25)
    expect([page.voice, page.facts[0], page.session.slow]).toEqual(['good: Running', 'Stimulus 143.9 frames/s', null])
    rig.runtime.numbers.late_frames = 3
    await pass(1000)
    expect(page.facts[0]).toBe('Stimulus 143.9 frames/s, 3 late (warned)')
  })

  it.each([
    [['motion', 'reward'], 'Simulated rig. No ball is read, and no valve opens.', ['Ball 250 samples/s, simulated (warned)', 'Water simulated (warned)'], 'simulated rig'],
    [['reward'], 'Simulated valve. Rewards are counted, and no water comes.', ['Water simulated (warned)'], 'simulated valve'],
    [['motion', 'lick'], 'Simulated ball. The real one does not move the animal.', ['Ball 250 samples/s, simulated (warned)'], 'simulated ball']
  ])('nobody takes a session with a simulated part for one with an animal: %s', async (simulated, words, facts, name) => {
    rig.runtime.simulated = simulated
    await begin()
    expect([page.voice, page.title, page.facts.filter(fact => fact.includes('warned'))]).toEqual([`warned: ${words}`, 'Running 0:01, simulated - three-maze', facts])
    page.seen() // the facts go on saying it
    expect([page.voice, page.facts.slice(0, facts.length)]).toEqual(['good: Running', facts])
    rig.runtime.enter('complete', '', 'operator')
    await pass(1000)
    expect([page.voice, verdictOf(page.session)!.mark]).toEqual([`warned: Ended, ${name}. The figures are not those of a real rig.`, name])
  })

  it('it says what is wrong with the ball, once', async () => {
    const { runtime } = rig
    await begin()
    runtime.numbers.samples_lost = 1
    await pass(1000)
    expect([page.alarms, page.facts[0]]).toEqual([
      ['warned: Samples were lost. 1 sample of the ball never came: what it turned meanwhile is missing. Look at its cable.'], 'Ball 250 samples/s, 1 lost (warned)'
    ])
    page.page.known = { lost: 1 } // seen. One more is no news, and ten are
    runtime.numbers.samples_lost = 9
    await pass(1000)
    expect(page.voice).toBe('good: Running')
    runtime.numbers.samples_lost = 12
    await pass(1000)
    expect(page.voice).toMatch(/^warned: Samples were lost\. 12 samples/)
    // Of a ball whose losses nobody can see one knows at least the lines that made no sense
    delete runtime.numbers.samples_lost
    Object.assign(runtime.numbers, { crc_errors: 100, parse_errors: 23 })
    await pass(1000)
    expect([page.voice, page.facts[0]]).toEqual([
      'warned: Samples were lost. 123 samples of the ball could not be read: what it turned meanwhile is missing. Look at its cable.', 'Ball 250 samples/s, 123 lost (warned)'
    ])
    runtime.numbers.samples_lost = 0

    runtime.numbers.sample_age_us = 1_200_000
    alarm('samples_silent', 'the motion device has sent no sample for 1 s: the agent stands still, and the task\'s timers wait')
    await pass(1000)
    expect(page.alarms).toEqual(['bad: No samples for 2 s. The ball no longer moves the animal, and the task waits. Check the cable of the ball on COM3.'])
    alarm('stream_failed', "the motion device's stream failed: reading the port failed: SerialException: ClearCommError failed (PermissionError(13, 'x', None, 22))")
    runtime.numbers.sample_age_us = 2_200_000
    await pass(1000)
    expect(page.alarms).toEqual(['bad: No samples for 3 s. The ball no longer moves the animal, and the task waits. COM3 is gone. Put its cable in, then end the session and start again.'])
  })

  it('it says what is wrong with the data, the valve and the clock of the stimulus', async () => {
    const { runtime } = rig
    await begin()
    alarm('file_lost', 'frames.tsv can no longer be written, its lines from now on are lost: OSError: [Errno 28] No space left on device', 'frames.tsv')
    await pass(1000)
    expect(page.voice).toBe('bad: The disk is full. frames.tsv is no longer written: the disk is full. What is not written is lost. Make room on D:, then end the session and start again.')
    alarm('file_lost', 'pose.tsv can no longer be written, its lines from now on are lost: OSError: [Errno 28] No space left on device', 'pose.tsv')
    await pass(1000)
    expect([page.voice, page.facts[0]]).toEqual([
      'bad: The disk is full. pose.tsv is no longer written: the disk is full, and so it is with 1 more. What is not written is lost. Make room on D:, then end the session and start again.', 'Data not all is written (bad)'
    ])
    // Also when the event is too far back for the list
    const isListed = () => store.events.some(({ code }) => code === 'DATA_LOST')
    for (let i = 0; isListed() && i < 20; i++) {
      for (let n = 0; n < 1000; n++) runtime.happens('fall')
      await pass(100)
    }
    expect([page.voice.slice(0, 22), isListed()]).toEqual(['bad: The disk is full.', false])
    runtime.numbers.valve = { available: true, may_be_open: true }
    alarm('valve_may_be_open', 'The valve may still be open: its device has not said that it has closed it. Look at it, and shut off the water by hand if it runs')
    await pass(100)
    expect(page.voice).toBe('bad: The valve may be open. Shut off the water by hand now. The rig runtime could not close the valve.')
    expect(page.lines[0]).toBe('The valve may be open (bad)')
    runtime.numbers.valve = { available: true }
    runtime.numbers.clock_check = 'fail'
    alarm('frame_clock', 'the frame clock did not pass its check: 47 frames per second on a display of 60 Hz, and the intervals between them vary by 9 ms (missed, uneven)')
    await pass(1000)
    const clock = 'The frames do not keep time: 47 frames per second on a display of 60 Hz, and the intervals between them vary by 9 ms'
    expect([page.alarms.slice(1), page.lines[0]]).toEqual([[`warned: Frames out of time. ${clock}. Close other programs, and wake every screen. The ball moves the animal all the same.`], `${clock} (warned)`])
  })

  it('it tells of rewards that did not come as of one trouble, and of water that nobody knows of', async () => {
    const { runtime } = rig, reason = 'A pulse of 900 ms is too long for this rig, whose valve may be open for 300 ms at a time (safety.reward.maxPulseMs).'
    await begin()
    for (const n of [1, 2, 3]) {
      if (n > 1) runtime.trialStart(n, { block: 'A' })
      runtime.pulse(0, { outcome: 'refused', width_us: null, reason })
      alarm('reward_not_given', `A reward of the task was not given: ${reason}`)
      runtime.trialEnd('hit')
    }
    runtime.pulse(0, { outcome: 'unresolved', width_us: null, reason: 'Nobody knows how much water came: its device hangs.' })
    await pass(1000)
    expect(page.alarms).toEqual([
      'bad: The reward is too long. 3 rewards were refused one after the other, from trial 1 on, and the animal runs for nothing. Make it shorter, under Task if the experiment has a setting for it, or allow it in the rig file (safety.reward.maxPulseMs).',
      'warned: Water not confirmed. Nobody knows how much water came: its device hangs. Look at the spout, and at the device of the valve. Told at 09:00:01, in trial 3.'
    ])
    expect([page.lines[1], page.facts[0]]).toEqual(['Trial 3: hit | contextA, 1.3 s', 'Water 3 refused (bad)'])
    // One that the end of the session cuts off is no trouble, and the task gives water again
    runtime.pulse(70)
    runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'The session is ending.' })
    await pass(1000)
    expect(page.alarms.at(0)).toBe('warned: Rewards work again. 3 rewards were refused: the reward is too long.')
  })

  it('one reward that is refused is a warning, and says why and what helps', async () => {
    await begin()
    const { runtime } = rig, said = async (reason: string) => {
      runtime.pulse(70)
      runtime.pulse(0, { outcome: 'refused', width_us: null, reason })
      await pass(1000)
      return page.voice
    }
    expect(await said('The rig file has no calibration of the valve, so nobody knows how long 5 \u00b5l take.')).toBe(
      'warned: The valve is not calibrated. A reward was refused in trial 1. The experiment asks for microlitres: measure the valve and write it into the rig file, or give the reward in ms.')
    expect(await said('The valve is not free for another 1.2 s, and by then the animal would no longer know what the water is for.')).toMatch(/^warned: Rewards come too fast\. /)
    expect(await said('It rains.')).toBe('warned: Rewards are refused. A reward was refused in trial 1. The events say why.')
  })

  it('water of a button that is refused is told as such: no reward was missing, and the animal does not run for nothing', async () => {
    await begin()
    const { runtime } = rig, reason = 'A pulse of 900 ms is too long for this rig, whose valve may be open for 300 ms at a time (safety.reward.maxPulseMs).'
    for (let i = 0; i < 2; i++) runtime.pulse(0, { outcome: 'refused', width_us: null, source: 'operator', button: 'drops', reason })
    await pass(1000)
    expect(page.alarms).toEqual([expect.stringMatching(/^warned: The reward is too long\. No water in trial 1: a pulse of 900 ms .*\. Make it shorter, .* Told twice, last at 09:00:01, in trial 1\.$/)])
    runtime.pulse(70)
    runtime.trialEnd('hit', 3_000_000)
    await pass(1000)
    // Nor does it make the trial one that lacks a reward
    expect([page.session.trials.map(trialWords), page.facts]).toEqual([['Trial 1, 3.0 s, hit, rewarded, block A'], FACTS])
  })

  it('a trial that does not count says so, and one of whose water nobody knows does not say that it had none', async () => {
    await begin()
    const { runtime } = rig
    runtime.happens('trial_void', { trial: 1, reason: 'worker_silent' })
    runtime.trialEnd('hit', 3_000_000)
    runtime.trialStart(2, { block: 'A' })
    runtime.pulse(0, { outcome: 'unresolved', width_us: null })
    runtime.trialEnd('hit', 2_000_000)
    await pass(1000)
    expect(page.session.trials.map(trialWords)).toEqual(['Trial 1, 3.0 s, does not count, hit, no water, block A', 'Trial 2, 2.0 s, hit, water not confirmed, block A'])
  })

  it('the end of the water of a session is seen before it is reached', async () => {
    await begin()
    const { runtime } = rig, left = async (ms: number) => {
      runtime.numbers.water_limits = { longest_us: 300_000, gap_us: 250_000, most_us: 60_000_000, left_us: 1000 * ms }
      await pass(1000)
      return page.voice
    }
    runtime.pulse(70)
    expect(await left(6100)).toBe('good: Running')
    expect(await left(5950)).toBe('warned: Little water left. The valve may open for 6.0 s more in this session, which is 85 rewards. Then the rig refuses them: end the session in time.')
    page.page.known = { 'water left': 0 } // seen. It says so again when there are ten rewards, and when there are three
    expect([await left(5000), await left(690), page.facts[0]]).toEqual(['good: Running', expect.stringMatching(/^warned: Little water left\. .* 0\.7 s more .* 9 rewards/), 'Water 9 rewards left (warned)'])
    page.page.known = { 'water left': 1 }
    expect([await left(400), await left(200)]).toEqual(['good: Running', expect.stringMatching(/2 rewards/)])
    expect(await left(69)).toBe('bad: The water is used up. The rig refuses the next reward. End the session: the rig file says how much water there may be in one (safety.reward.maxTotalMsPerSession).')
    runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'The valve may be open for 60 s in a session, of which 69 ms are left (safety.reward.maxTotalMsPerSession).' })
    await pass(1000)
    expect(page.alarms).toEqual(['warned: The water is used up. A reward was refused in trial 1. End the session. The rig file says how much there may be in one (safety.reward.maxTotalMsPerSession).'])
  })

  it('a reward that the rig will refuse is told before the animal has earned one', async () => {
    await begin()
    const { runtime } = rig, gives = async (reward: number) => {
      runtime.numbers.task = { ...runtime.numbers.task!, variables: { laps: 0, rewardMs: reward } } // its setting
      await pass(1000)
      return page.voice
    }
    runtime.numbers.water_limits = { longest_us: 150_000, gap_us: 250_000, most_us: 60_000_000, left_us: 50_000_000 }
    expect(await gives(150)).toBe('good: Running')
    expect(await gives(200)).toBe('warned: The reward is too long. The rig gives 150 ms at most at a time, and would refuse the next reward of 200 ms. Make it shorter, or the animal runs for nothing.')
    expect(await gives(80)).toBe('good: Running')
  })

  it('what is wrong stands in the order in which it matters: the valve, the ball, what was lost, late frames, the disk', async () => {
    await begin()
    const { runtime } = rig
    page.page.known = {}
    alarm('disk_nearly_full', 'The disk E: has room for 12 min more of this session')
    alarm('worker_late', 'nothing was heard of the motion worker for 214 ms')
    alarm('unknown_world', 'the motion client sent poses of the world attic', 'attic')
    runtime.numbers.samples_lost = 5
    runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'It rains.' })
    await pass(1000)
    expect(page.alarms.map(text => text.split('. ')[0])).toEqual([
      'warned: Rewards are refused', 'warned: Samples were lost', 'warned: An unknown world', 'warned: The stimulus fell behind', 'warned: The disk is nearly full'
    ])
    alarm('file_lost', 'pose.tsv can no longer be written: OSError: [Errno 28] No space left on device', 'pose.tsv')
    runtime.numbers.sample_age_us = 4_000_000
    await pass(1000)
    runtime.numbers.valve = { available: true, may_be_open: true }
    await pass(1000)
    expect(page.alarms.filter(text => text.startsWith('bad')).map(text => text.split('. ')[0])).toEqual(['bad: The valve may be open', expect.stringMatching(/^bad: No samples/), 'bad: The disk is full'])
  })

  it('a runtime that hangs and goes on leaves one alarm, and a rig without a valve another', async () => {
    const { runtime } = rig
    await begin()
    runtime.numbers.bytes_on_disk = 1
    runtime.hang()
    await pass(5000)
    expect(page.voice).toBe('bad: No news for 5 s. What stands here is old. If the rig runtime does not come back, shut off the water by hand, then end the session.')
    runtime.goOn()
    await pass(1000)
    expect(page.alarms).toEqual(['warned: The rig runtime is back. Nothing was heard of it for 5 s at 09:00:01.'])
    runtime.numbers.valve = { available: false, reason: 'This rig has no valve: its rig file binds no device to the role reward.' }
    await pass(100)
    expect(page.alarms[0]).toBe('warned: Running without water. Trials are counted and recorded, but nothing is given. This rig has no valve: its rig file binds no device to the role reward.')
  })

  it('a session that writes nothing any more is noticed, also without the name of its folder', async () => {
    rig.main.start({ folder: undefined })
    rig.runtime.begin()
    await pass(1000)
    for (let i = 0; i < 21; i++) {
      rig.runtime.numbers.bytes_on_disk! += i < 5 ? 1000 : 0
      await pass(1000)
    }
    expect(page.voice).toBe('good: Running')
    await pass(5000)
    expect(page.voice).toMatch(/^bad: No data written for 2\d s/)
  })
})

describe('when it is over', () => {
  const end = async (how: 'complete' | 'aborted', reason: string, by?: 'task' | 'operator' | 'launcher' | 'scene') => {
    rig.runtime.enter('stopping', reason, by)
    await pass(100)
    expect(page.voice).toMatch(/^plain: Ending\. |^bad: The valve/)
    rig.runtime.enter(how, how === 'aborted' ? reason : '')
    await pass(1000)
    return [page.voice, page.lines[0], page.session.endedBy]
  }

  it('it says how it ended', async () => {
    await begin()
    rig.runtime.trialEnd('hit')
    rig.runtime.numbers.distance_cm = 214.7
    expect(await end('complete', 'the task has ended (maxTrials)', 'task')).toEqual(['plain: Ended', 'Ended: all its trials are done', 'task'])
    expect(page.facts).toEqual(['09:00 to 09:00', 'all its trials are done', '2.1 m run'])
    expect(page.session).toMatchObject({ state: 'ended', distance: 214.7, knowsAll: true })
  })

  it.each([
    ['complete', 'an operator ended the session (monitor-1)', 'operator', 'plain: Ended', 'Session ended'],
    ['complete', 'the program was closed', 'launcher', 'warned: Ended by itself at 09:00. three-maze was closed. The session is whole until then.', 'Ended: three-maze was closed'],
    ['complete', 'Windows was shut down, or its user has logged off', 'launcher', 'warned: Ended by itself at 09:00. Windows was shut down, or its user has logged off. The session is whole until then.',
      'Ended: Windows was shut down, or its user has logged off'],
    ['aborted', 'the scene has gone without a word, as when its window crashes (close code 1006)', 'scene', 'bad: Ended by itself at 09:00. The window of the stimulus has gone. Run it again. What was recorded until then is there.', 'Ended: the window of the stimulus has gone (bad)'],
    ['aborted', 'the stimulus window was minimised', 'launcher',
      'bad: Ended by itself at 09:00. Somebody minimised the window of the stimulus, and the animal saw nothing any more. That window has to stay in sight as long as a session runs. What was recorded until then is there.',
      'Ended: somebody minimised the window of the stimulus, and the animal saw nothing any more (bad)'],
    ['aborted', 'the task stopped: A reward cannot have the size 0.', 'task',
      'bad: Ended by itself at 09:00. A mistake in the experiment has stopped its task: A reward cannot have the size 0. Mend it in the scene designer. What was recorded until then is there.',
      'Ended: a mistake in the experiment has stopped its task: A reward cannot have the size 0 (bad)'],
    ['aborted', 'the computer was locked', 'launcher',
      'bad: Ended by itself at 09:00. The computer was locked, and the animal saw nothing any more. Switch off in Windows that it locks itself, or do not lock it as long as a session runs. What was recorded until then is there.',
      'Ended: the computer was locked, and the animal saw nothing any more (bad)'],
    ['aborted', 'the motion device has sent no sample for 3 s: the animal ran in front of a picture that stood still', undefined,
      'bad: Ended by itself at 09:00. No samples came from the ball any more, and the animal saw a picture that stood still. Look at the cable of the ball. Then run it again. What was recorded until then is there.',
      'Ended: no samples came from the ball any more, and the animal saw a picture that stood still (bad)'],
    ['aborted', 'ValueError: something else', undefined, 'bad: Ended by itself at 09:00. ValueError: something else. What was recorded until then is there.', 'Ended: ValueError: something else (bad)'],
    // A ball whose stream has failed makes the session incomplete, whoever ends it then
    ['aborted', 'the stream of the motion device failed: the connection to it is lost', 'operator', 'warned: Ended with an error. The ball can no longer be read: the connection to it is lost. Put its cable in again. Then run it again.',
      'Ended: the ball can no longer be read: the connection to it is lost (bad)']
  ] as const)('it says how it ended: %s, %s', async (how, reason, by, voice, line) => {
    await begin()
    expect((await end(how, reason, by)).slice(0, 2)).toEqual([voice, line])
  })

  it('the main process ends one in words by which the page knows who it was: all that it has are here', () => {
    const ELECTRON = path.resolve(import.meta.dirname, '../../../electron')
    /** What a call of end() or lose() in these files gives as the reason. Behind lose() the animal sees nothing any more, as behind 'abort' */
    const said = ['v1Session.cjs', 'runtime.cjs', 'sceneWindows.cjs', 'main.js'].flatMap((file) => {
      const calls = readFileSync(path.join(ELECTRON, file), 'utf8').matchAll(/(?:(\blose)\(\w+, |(?:\bv1\(\)\.|\bv1Session\.|[ (])end\((?:'(abort|shutdown)', )?)(['`])(.+?)\3(?:, '(abort)')?\)/g)
      return [...calls].map(([, lose, before, , words, behind]) => ({ words: words!.replace(/\$\{(?!why)[^}]+\}/g, '5').replace('${why}', 'x'), isAborted: !!lose || before === 'abort' || behind === 'abort' }))
    })
    const told = said.map(({ words, isAborted }) => {
      const states = [{ state: 'configured', t_us: 1 }, { state: 'running', t_us: 2 }, { state: 'stopping', t_us: 3, reason: words }, { state: isAborted ? 'aborted' : 'complete', t_us: 4, ...isAborted && { reason: words } }] as const
      const { status } = createReader().read({ state: states[3].state, session: 'a', states: [...states], ended_by: 'launcher', ...isAborted && { reason: words } })
      return [words, status!.endedBy, status!.ending?.mark ?? '']
    })
    expect(told).toEqual([
      ['the screen of the stimulus has gone', 'window', 'screen gone'],
      ['the stimulus window was minimised', 'window', 'stimulus minimised'],
      ['the stimulus window was hidden', 'window', 'stimulus hidden'],
      ['the stimulus window was closed', 'window', 'stimulus closed'],
      ['the page of the stimulus window has died (5)', 'window', 'stimulus crashed'],
      ['the page of the stimulus window could not be loaded (5)', 'window', 'stimulus not loaded'],
      ['the stimulus window was not ready within 5 s', 'window', 'ended by itself'], // before it runs: failures.ts has words for it
      ['the computer was locked', 'program', 'computer locked'],
      ['the computer went to sleep', 'program', 'computer asleep'],
      ['the stimulus window cannot show the experiment: x', 'window', 'experiment not shown'],
      ['the program was closed', 'program', 'program closed'],
      ['the rig runtime did not answer for 5 s', 'program', 'runtime silent'],
      ['the rig runtime was not ready within 5 s', 'program', 'ended by itself'], // the same
      ['the operator ended the session', 'operator', ''],
      ['the control window was closed', 'program', 'window closed'],
      ['Windows was shut down, or its user has logged off', 'program', 'Windows shut down']
    ])
    for (const words of ['The stimulus window was not ready within 60 s.', 'The rig runtime was not ready within 30 s.']) expect(failureOf(words).inFile).toBe(false)
  })

  it('and the worst that was wrong with it', async () => {
    await begin()
    rig.runtime.numbers.clock_check = 'fail'
    expect((await end('complete', 'the task has ended (maxTrials)', 'task'))[0]).toBe('warned: Ended, frames out of time. The frames do not keep time.')
    rig.runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'It could not be recorded.' })
    await pass(1000)
    expect(page.voice).toBe('warned: Ended, rewards missing. The task asked for water once that the rig did not give. Rewards are refused. The events say why.')
    // The runtime counts those of its end, too, and the page says one figure in all places
    rig.runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'The session is ending.' })
    rig.runtime.numbers.water = { ...rig.runtime.numbers.water!, refused: 2 }
    await pass(1000)
    expect([verdictOf(page.session)!.mark, store.status!.waterRefused]).toEqual(['1 reward refused', 1])
    // It is over: nobody has to end it any more
    rig.runtime.pulse(0, { outcome: 'refused', width_us: null, reason: 'The valve may be open for 5000 ms in a session, of which 20 ms are left.' })
    await pass(1000)
    expect(page.voice).toMatch(/^bad: Ended, rewards missing\. .* The water is used up\. The rig file says how much there may be in one \(safety\.reward\.maxTotalMsPerSession\)\.$/)
    Object.assign(rig.runtime.numbers, { samples: 990, samples_lost: 10 })
    await pass(1000)
    expect(page.voice).toMatch(/rewards missing/) // one in a hundred is not many
    Object.assign(rig.runtime.numbers, { samples: 980, samples_lost: 20 })
    await pass(1000)
    expect([page.voice, page.facts.at(-1)]).toEqual(['warned: Ended, samples missing. 20 of 1000 never came from the ball.', '20 samples lost (warned)'])
    alarm('file_lost', 'pose.tsv can no longer be written, its lines from now on are lost: OSError: [Errno 28] No space left on device', 'pose.tsv')
    await pass(1000)
    expect(page.voice).toBe('bad: Ended, data missing. pose.tsv is no longer written: the disk is full. The events say since when.')
    rig.runtime.numbers.valve = { available: true, may_be_open: true }
    await pass(1000)
    expect(page.voice).toBe('bad: The valve may be open. Shut off the water by hand now. The session is over, but the valve could not be closed.')
  })

  it('also that nobody knows how much water came', async () => {
    await begin()
    rig.runtime.pulse(0, { outcome: 'unresolved', width_us: null })
    await pass(100)
    expect((await end('complete', 'an operator ended the session (monitor-1)', 'operator'))[0]).toBe('warned: Ended, water not confirmed. Of 1 reward nobody knows how much water came. Look at the spout, and at the device of the valve.')
  })

  it('nobody knows how one ended whose runtime has stopped', async () => {
    await begin()
    rig.main.gone()
    await pass(1000)
    expect([page.voice, page.session.endedBy, page.lines]).toEqual([
      'bad: The valve may be open. Shut off the water by hand now. The session is over, but the valve could not be closed.', 'unknown', ['Session began']
    ])
    page.watcher.water('shut', Date.now())
    page.look()
    expect(page.voice).toMatch(/^bad: Ended, rig runtime lost at 09:00\. What happened after that is not known here\./)
  })

  it('one that hung was ended by whoever has closed its stimulus, whatever its runtime says when it is back', async () => {
    await begin()
    rig.runtime.hang()
    await pass(4000)
    expect(page.voice).toMatch(/^bad: No news for /)
    page.watcher.leave(Date.now())
    page.look()
    expect([page.session.state, page.session.endedBy]).toEqual(['ended', 'unknown'])
    rig.runtime.goOn()
    rig.runtime.enter('stopping', 'the launcher asked the runtime to shut down', 'launcher')
    rig.runtime.enter('complete', '')
    await pass(1000)
    expect(page.session.endedBy).toBe('operator')
  })

  it('its record has the way by the runtime, and the settings of the experiment as they were at the end', async () => {
    await begin()
    rig.runtime.numbers.distance_cm = 214.7
    await end('complete', 'the task has ended (maxTrials)', 'task')
    expect(recordOf({ ...store, status: store.status!, sawStart: false }, { entry: '', maze: null, experimentHash: null, mazeHash: null }))
      .toMatchObject({ experiment: FILE, distance: 215, settings: [{ name: 'rewardMs', label: 'Reward', unit: 'ms', value: 70 }], sawEnd: true, dataFile: 'D:\\data\\ses-20261225T090000_rig-sim' })
  })
})

describe('before a start', () => {
  it('an experiment with worlds of its own needs no maze', () => {
    const chosen: Chosen = { kind: 'experiment', id: 'design:x', name: 'Context A-B-A', about: 'Two contexts.', maze: null, design: { worlds: ['a', 'b'] } }
    const state = { session: null, chosen, look: { port: 'COM3', ports: [{ name: 'COM3' }], canWrite: true } }
    expect([voiceOf(state, [], 0).text, voiceOf({ ...state, chosen: { ...chosen, problem: 'It has an error.' } }, [], 0).text]).toEqual(['Ready', 'Cannot run'])
    expect(restFacts(chosen, null, null, 0).map(({ text }) => text)).toEqual(['Two contexts.', '2 worlds', 'never run here', 'not rehearsed yet'])
    const at = new Date(2026, 11, 24, 9).getTime(), rehearsed = { startedAt: at, endedAt: at, trials: 3 }
    expect(restFacts(chosen, null, rehearsed, at).at(-1)!.text).toBe('rehearsed 24 Dec, 3 trials')
    expect(restFacts({ ...chosen, changedSince: 'The experiment has changed' }, null, rehearsed, at).at(-1)).toMatchObject({ text: 'the experiment has changed since the rehearsal of 24 Dec', tone: 'warned' })
    expect(nextOf({ session: {} as never, chosen }, 'design:y')).toBe(chosen)
    expect([shortName(FILE), shortName('hallway04_experiment.py')]).toEqual(['context-a-b-a', 'hallway04'])
  })
})

it('the reasons why a step was not done have room below its button', () => {
  for (const [why, words] of [
    ['The task has given no water yet, so nobody knows how much one reward is', 'size unknown'], ['The valve is busy with another pulse', 'too soon'],
    ['The last pulse has just ended: this rig keeps 250 ms between two (safety.reward.minIntervalMs)', 'too soon'],
    ['A pulse of 900 ms is too long for this rig, whose valve may be open for 300 ms at a time (safety.reward.maxPulseMs)', 'too long'],
    ['The valve may be open for 60 s in a session, of which 0 ms are left (safety.reward.maxTotalMsPerSession)', 'limit reached'],
    ['The valve may still be open from the pulse before: look at it first', 'may be open'], ['This rig has no valve: its rig file binds no device to the role reward', 'no valve'],
    ['The stimulus has been silent for 0.7 s, and gets nothing to do until it is back', 'no answer'], ['This was sent 4.0 s ago. After 3 s a step is not done any more', 'too late'],
    ["This monitor may only look on: its hello did not bring the operator's token", 'looks on only'], ['The session is ending', 'over'],
    ['Trial 3 has started since', 'trial over'], ['No trial is open', 'trial over']
  ] as const) expect([why, shortly(why)]).toEqual([why, words])
})

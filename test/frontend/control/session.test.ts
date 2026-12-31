// What the page of a session says of it (src/control/session/): the four cells from the press on Run to its results, where the animal is, what
// stands over the live view when it is not what the animal sees, and what somebody types for a setting. The words of the voice line, the
// charts and the map have tests of their own in test/frontend/console.
import { beforeEach, describe, expect, it } from 'vitest'
import { failedCells, runCells, startCells, sumCells } from '../../../src/control/session/cells.ts'
import type { CellWords } from '../../../src/control/session/cells.ts'
import { healthOf } from '../../../src/control/session/health.ts'
import { hiddenBy, overOf } from '../../../src/control/session/over.ts'
import { placeOf, placeWords } from '../../../src/control/session/place.ts'
import { countsFrom, nextTrial, readSetting, standing } from '../../../src/control/session/settings.ts'
import { isSparing } from '../../../src/control/session/sparing.ts'
import type { LiveState } from '../../../src/console/liveView.ts'
import type { SessionStatus } from '../../../src/console/sessionLink.js'
import type { Trial } from '../../../src/console/watch.ts'
import { timeOf } from '../../../src/console/words.ts'
import { windowRig } from '../console/windowRig.ts'
import type { WindowRig } from '../console/windowRig.ts'

let rig: WindowRig
beforeEach(() => { rig = windowRig() })
const NO_CARD = { available: false, reason: 'Device identifier is invalid. Device Specified: Dev1. Status Code: -200220' }
/** 'good COM3: it sends its samples' */
const told = (cells: CellWords[]) => cells.map(({ value, tone, first, more }) => `${tone ? `${tone} ` : ''}${value ?? '-'}: ${[first, more].filter(Boolean).join(', ')}`)

it('each cell has its name, by which one finds it across the room', () => {
  const names = (cells: CellWords[]) => cells.map(({ label }) => label).join(), nothing = { screen: null, look: null }
  rig.begin({ rehearsal: true, driver: 'keys' }, false)
  expect(names(startCells(rig.session, { ...nothing, connectedAt: null, now: rig.now }))).toBe('Stimulus,Ball,Water,Data')
  expect(startCells(rig.session, { ...nothing, connectedAt: null, now: rig.now })[1]!.value).toBe('Keys')
  expect(names(failedCells(rig.session, nothing))).toBe('Stimulus,Ball,Water,Data')
  expect(names(sumCells(rig.session))).toBe('Rehearsal,Trials,Rewards,Rewards a minute')
  rig.begin()
  expect(names(runCells(rig.session, [], rig.now))).toBe('Time,Trials,Rewards,Since the last reward')
  expect(names(sumCells(rig.session))).toBe('Time,Trials,Rewards,Rewards a minute')
  // Those that go on by themselves, and are quiet in a pause
  expect(runCells(rig.session, [], rig.now).filter(({ clock }) => clock).map(({ key }) => key)).toEqual(['time', 'since'])
})

describe('the cells of a start', () => {
  const LOOK = { port: 'COM3', ports: [{ name: 'COM3', description: '' }], canWrite: true }
  const start = (connectedAt: number | null = null, more = {}) => startCells(rig.session, { screen: 'Screen 2', look: LOOK, connectedAt, now: rig.now, ...more })

  it('have a tick only at what the backend has told', () => {
    rig.begin({ window: { connected: false }, port: null, valve: { available: false } }, false)
    expect(told(start())).toEqual(['now Screen 2: its window opens', 'waits COM3: then the Teensy wakes up', 'waits 70 ms: a reward', 'waits -: a new file'])
    expect(told(start(null, { folder: 'D:\\three-maze-data' }))[3]).toBe('waits D:\\three-maze-data: a new file')
    const at = rig.now
    rig.now += 500
    expect(told(start(at)).slice(0, 2)).toEqual(['good Screen 2: its window is connected', 'now COM3: the Teensy wakes up, about 2 s'])
    expect(start(at)[1]!.share).toBe(0.25)
    // The line along the cell tells the time: it ends there, and the words say that it takes longer than it should
    rig.now = at + 6000
    expect([start(at)[1]!.share, start(at)[1]!.more]).toEqual([1, 'asked 6 s ago, 2 s are usual'])
    rig.say({ samples: { count: 1 } })
    expect(told(start(at)).slice(1, 3)).toEqual(['good COM3: it sends its samples', 'waits 70 ms: a reward'])
    rig.say({ valve: { available: true } })
    expect(told(start(at))[2]).toBe('good 70 ms: a reward; the valve answers')
    rig.say({ valve: NO_CARD, dataFile: 'D:\\three-maze-data\\a-20261224-213015.txt' })
    expect(told(start(at)).slice(2)).toEqual(['warned 70 ms: no valve answers', 'good D:\\three-maze-data: a-20261224-213015.txt'])
  })

  it('of a rehearsal claim no port and no water', () => {
    rig.begin({ rehearsal: true, driver: 'walker', port: 'stand-in for COM3' }, false)
    expect(told(start(rig.now)).slice(1, 3)).toEqual(['Walker: no port is opened', '70 ms: counted, not given'])
  })

  it('show a dash for what nobody has told', () => {
    rig.begin({ port: null, settings: [] }, false)
    expect(told(start(null, { screen: null, look: null }))).toEqual(['now -: its window opens', 'waits -: then the Teensy wakes up', 'waits -: a reward', 'waits -: a new file'])
  })

  it('that came to nothing name the part that is guilty, and claim nothing of the others', () => {
    rig.begin({ port: null }, false)
    rig.say({ state: 'failed', error: 'could not open port \'COM3\': PermissionError(13, \'Access is denied.\', None, 5)', endedAt: rig.now })
    const failed = () => told(failedCells(rig.session, { screen: 'Screen 2', look: LOOK }))
    expect(failed()).toEqual([
      'waits Screen 2: its window shows the error; Close and Try again close it', 'bad COM3 in use: by another program', 'waits 70 ms: not opened', 'waits -: no file was made',
    ])
    // Of a port whose name nobody knows it says what is wrong all the same
    expect(told(failedCells(rig.session, { screen: null, look: null }))[1]).toBe('bad in use: by another program')
    rig.say({ error: 'KeyError: gate' })
    expect(failed()[1]).toBe('waits COM3: not opened')
    rig.say({ sessionId: '' })
    expect(failed()[0]).toBe('waits Screen 2: its window did not open')
  })

  it('that found no port says which there are, unless that was looked for before the cable came out', () => {
    rig.begin({}, false)
    rig.say({ state: 'failed', error: 'could not open port \'COM3\': FileNotFoundError(2, \'The system cannot find the file specified.\', None, 2)', endedAt: rig.now })
    const ball = (look: typeof LOOK | null) => told(failedCells(rig.session, { screen: 'Screen 2', look }))[1]
    expect(ball({ ...LOOK, ports: [{ name: 'COM4', description: '' }] })).toBe('bad COM3 not there: Windows has COM4')
    expect([ball(LOOK), ball(null)]).toEqual(Array(2).fill('bad COM3 not there: '))
  })
})

describe('the cells of a session that runs', () => {
  const cells = (at = rig.now) => told(runCells(rig.session, rig.alarms, at))

  it('are what one reads from across the room', () => {
    rig.begin()
    rig.endTrial(9)
    const rewarded = timeOf(rig.now)
    rig.pass(4)
    expect(cells()).toEqual([`0:15: since ${timeOf(rig.session.status.startedAt, false)}`, '1: trial 2 for 4 s', '1: 0 ms of water', `0:04: it was at ${rewarded}`])
    rig.say({ falls: 1, waterMs: 7140, manualRewards: 2 })
    expect(cells().slice(1, 3)).toEqual(['1: trial 2 for 4 s, 1 fall', '1: 2 more by hand, 7\u202f140 ms of water'])
  })

  it('say that the time went on in a pause', () => {
    rig.begin()
    rig.does('freeze', { on: true })
    rig.pass(20, { frozen: true })
    expect(cells()[0]).toMatch(/^0:22: since \d\d:\d\d, paused for 20 s$/)
  })

  it('tell of water by hand for ten seconds, and never as given when nobody knows', () => {
    rig.begin()
    rig.does('reward')
    rig.pass(9)
    expect(cells()[3]).toBe('-: water by hand 9 s ago')
    rig.pass(1)
    expect(cells()[3]).toBe('-: none yet')
    rig.sends('reward', 'unknown')
    rig.say({ manualRewards: 1, waterMs: 70 })
    const [,, rewards] = runCells(rig.session, [], rig.now)
    expect(rewards).toMatchObject({ first: '1 by hand, 1 unknown', isFirstWarned: true, more: '70 ms' })
  })

  it('claim no water that is not given', () => {
    rig.begin({ valve: NO_CARD, rewards: 3 })
    expect(cells()[2]).toBe('warned 3: nothing is given')
    rig.begin({ rehearsal: true, rewards: 3, manualRewards: 1 })
    expect(cells().slice(0, 3)).toEqual([expect.stringMatching(/^warned 0:02/), '0: trial 1 for 0 s', '3: counted, not given; 1 more by hand'])
    rig.say({ manualRewards: 0 })
    expect(cells()[2]).toBe('3: counted, not given')
    expect(runCells(rig.session, [], rig.now)[0]!.label).toBe('Rehearsal')
  })

  it('take no reward for water while somebody has shut it off by hand: the backend counts on', () => {
    rig.begin()
    rig.watch.water('shut', rig.now)
    rig.endTrial(9)
    expect(cells().slice(2)).toEqual(['warned 1: nothing is given', '-: the water is shut off'])
    rig.now += 100
    rig.watch.water('on', rig.now)
    expect(cells().slice(2)).toEqual(['1: 0 ms counted', '-: none since the water is on again'])
    rig.endTrial(9)
    expect(cells().slice(2)).toEqual(['2: 0 ms counted', expect.stringMatching(/^0:00: it was at/)])
  })

  it('of an experiment that does not count are dashes that say why', () => {
    rig.begin({ waterMs: null })
    rig.store = { ...rig.store, trial: null }
    expect(cells().slice(1, 3)).toEqual(['0: ', '0: '])
    rig.begin({ trials: null, rewards: null, waterMs: null })
    expect(cells().slice(1)).toEqual(['-: this experiment does not count them', '-: this experiment does not count them', '-: this experiment does not tell'])
  })

  it('take nothing for new that lies ahead, because the clock was set back', () => {
    rig.begin()
    rig.does('reward')
    rig.endTrial(5)
    const rewarded = timeOf(rig.now)
    expect(cells(rig.now - 3_600_000)).toEqual([expect.stringMatching(/^-: since/), '1: trial 2 for 0 s', '1: 0 ms of water', `-: it was at ${rewarded}`])
    // While it is being closed its time stands, and what has just happened lies a little ahead of that
    expect(runCells(rig.session, [], rig.now - 3000)[3]!.value).toBe('0:00')
  })
})

describe('the cells of a session that is over', () => {
  const end = (change = {}) => { rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator', ...change }); return told(sumCells(rig.session)) }

  it('are its sum', () => {
    rig.begin()
    for (const seconds of [9, 11, 20, 18]) rig.endTrial(seconds)
    expect(end({ waterMs: 280, manualRewards: 0 })).toEqual(['1:00: a trial every 15.1 s', '4: half of them under 14.5 s', '4: none by hand, 280 ms of water', '4.0: one every 15 s'])
    expect(end({ manualRewards: 2 })[2]).toBe('4: 2 more by hand, 280 ms of water')
  })

  it('say how fast rewards came one after the other, also if that was within seconds', () => {
    rig.begin()
    for (let trial = 0; trial < 20; trial++) rig.endTrial(0.5)
    end()
    expect(sumCells(rig.session)[3]!.more).toBe('one every 1.1 s')
  })

  it('claim no water that was not given', () => {
    rig.begin({ valve: NO_CARD })
    rig.endTrial(20)
    expect(end()[2]).toBe('warned 1: no valve: nothing was given')
    rig.begin({ rehearsal: true, valve: { available: false } })
    rig.endTrial(20)
    expect([end()[0], end()[2]]).toEqual([expect.stringMatching(/^warned 0:22/), '1: counted, not given'])
    // One of which nobody has said why it has none
    rig.begin({ valve: { available: false } })
    rig.endTrial(20)
    expect(end()[2]).toBe('1: none by hand, 0 ms of water')
  })

  it('claim no water after somebody has shut it off by hand: the backend counts on', () => {
    const water = (what: 'shut' | 'on') => { rig.now += 100; rig.watch.water(what, rig.now) }
    rig.begin()
    rig.endTrial(20)
    water('shut')
    const at = rig.now
    rig.endTrial(20)
    const none = `warned 2: none since ${timeOf(at, false)}, 140 ms counted`
    expect(end({ waterMs: 140, manualRewards: 1 })[2]).toBe(none)
    // That it is on again for the next session changes nothing of this one
    water('on')
    expect(told(sumCells(rig.session))[2]).toBe(none)
    water('shut')
    expect(told(sumCells(rig.session))[2]).toBe(none)
    rig.begin()
    rig.endTrial(20)
    expect(end()[2]).toBe('warned 1: shut off by hand: nothing was given')
    rig.begin()
    water('on')
    rig.endTrial(20)
    expect(end({ waterMs: 70, manualRewards: 1 })[2]).toBe('1: 1 more by hand, 70 ms counted')
  })

  it('make up nothing: without trials, without counts, or with an end before the start', () => {
    rig.begin()
    expect(end()).toEqual(['0:02: no trial ended', '0: ', '0: none by hand, 0 ms of water', '0.0: '])
    expect(end({ trials: null, rewards: null, waterMs: null })).toEqual(['0:02: ', '-: this experiment does not count them', '-: this experiment does not count them', '-: '])
    rig.begin()
    rig.endTrial(10)
    expect(end({ endedAt: rig.now - 3_600_000 })).toEqual(['-: ', '1: it took 10.0 s', '1: none by hand, 0 ms of water', '-: '])
  })
})

describe('the cells of a session of v1', () => {
  const V1 = { isV1: true as const, experiment: 'delay-blocks.experiment.json', maze: null, start: null, settings: [], dataFile: 'D:\\three-maze\\M0417\\20261224-213012_delay-blocks' }
  const OFFERS = { worlds: ['delay2', 'delay5'], hasTrials: true, outcomes: ['correct', 'wrong', 'noChoice'], blocks: [{ id: 'delay2', trials: 20 }, { id: 'delay5', trials: 30 }], mostTrials: 50, mostS: 3600, values: [], buttons: [] }
  const of = (cells: CellWords[], key: string) => { const { aside = '', isAsideWarned, value, first = '', more, tone } = cells.find(one => one.key === key)!; return { aside, isAsideWarned, value, first, more, tone } }
  const run = () => runCells(rig.session, rig.alarms, rig.now)
  const tally = (block: string, outcome: string, trials: number, rewarded = 0) => ({ block, world: block, outcome, trials, rewarded })

  it('open the ball, the valve and the files first, and then the stimulus', () => {
    const LOOK = { port: 'COM5', ports: null, canWrite: true }, start = (connectedAt: number | null = null, more = {}) => told(startCells(rig.session, { screen: 'Screen 2', look: LOOK, connectedAt, now: rig.now, ...more }))
    // From the press on until its runtime is there nothing is opened, and what was known before the press stands there
    rig.begin({ ...V1, sessionId: '', port: null, dataFile: undefined, scene: 'absent' }, false)
    expect(start(null, { folder: 'E:\\data', reward: '40 to 80 ms' })).toEqual(['waits Screen 2: once the rig is ready', 'waits COM5: once its runtime is there', 'waits 40 to 80 ms: once its runtime is there', 'waits E:\\data: a new folder'])
    rig.begin({ ...V1, port: null, dataFile: undefined, reward: { ul: 5.6 }, scene: 'absent' }, false)
    expect(start()).toEqual(['waits Screen 2: once the rig is ready', 'now COM5: it is being opened', 'now 5.6\u202f\u00b5l: it is being opened', 'waits -: a new folder'])
    rig.say({ isArmed: true, valve: { available: true }, dataFile: V1.dataFile })
    expect(start()).toEqual(['now Screen 2: its window opens', 'good COM5: it has answered', 'good 5.6\u202f\u00b5l: the valve has answered', 'good D:\\three-maze\\M0417: 20261224-213012_delay-blocks'])
    rig.say({ scene: 'loading' })
    expect(start()[0]).toBe('now Screen 2: it loads its pictures')
    rig.say({ scene: 'ready' })
    const at = rig.now
    rig.now += 2500
    expect(start(at)[0]).toBe('now Screen 2: its frames are checked for 5 s')
    expect(startCells(rig.session, { screen: null, look: null, connectedAt: at, now: rig.now })[0]!.share).toBe(0.5)
    rig.say({ scene: 'gone', valve: { available: false, reason: 'no_valve' } })
    expect([start()[0], start()[2]]).toEqual(['bad Screen 2: its window has gone', 'warned 5.6\u202f\u00b5l: no valve answers'])
  })

  it('claim no ball and no water of a rig that is simulated', () => {
    rig.begin({ ...V1, isArmed: true, simulated: ['motion', 'reward'], valve: { available: true } }, false)
    expect(told(startCells(rig.session, { screen: null, look: null, connectedAt: null, now: rig.now })).slice(1, 3)).toEqual(['warned Simulated: no ball is read', 'warned -: simulated: counted, not given'])
    rig.begin({ ...V1, simulated: ['reward'], rewards: 4, waterMs: 160, manualRewards: 1 })
    expect(of(run(), 'rewards')).toMatchObject({ value: 4, first: 'simulated', more: 'counted, not given; 1 more by hand' })
    expect(of(sumCells(rig.session), 'rewards')).toMatchObject({ value: 4, more: 'simulated: counted, not given', tone: 'warned' })
  })

  it('of a rehearsal say who moves the animal, that no water is given, and that nothing of the rig is opened', () => {
    const cells = () => told(startCells(rig.session, { screen: null, look: null, connectedAt: null, now: rig.now }))
    rig.begin({ ...V1, rehearsal: true, driver: null, isArmed: false, dataFile: undefined }, false)
    expect(cells().slice(1, 3)).toEqual(['Keys: no port is opened', '-: counted, not given'])
    rig.say({ isArmed: true, driver: 'walker', valve: { available: true }, port: 'COM9' })
    expect(cells().slice(1, 3)).toEqual(['Walker: no port is opened', '-: counted, not given'])
    rig.say({ state: 'failed', error: 'The stimulus window was closed', endedAt: rig.now })
    expect(told(failedCells(rig.session, { screen: 'Screen 2', look: null })).slice(1, 3)).toEqual(['waits COM9: not opened', 'waits -: not opened'])
    rig.begin({ ...V1, rehearsal: true, driver: 'walker', rewards: 4, waterMs: 160, manualRewards: 1, waterLimits: { longestMs: 300, gapMs: 250, mostMs: 200, leftMs: 40 } })
    expect(of(run(), 'rewards')).toMatchObject({ value: 4, aside: '', first: '', more: 'counted, not given; 1 more by hand' })
    expect(of(run(), 'time')).toMatchObject({ tone: 'warned' })
    expect(of(sumCells(rig.session), 'rewards')).toMatchObject({ value: 4, more: 'counted, not given' })
  })

  it('that came to nothing do not say what was opened, which nobody knows', () => {
    rig.begin({ ...V1, port: 'COM5', dataFile: undefined }, false)
    rig.say({ state: 'failed', error: 'Arming failed: the ball did not answer', endedAt: rig.now })
    expect(told(failedCells(rig.session, { screen: 'Screen 2', look: null }))).toEqual(['waits Screen 2: closed', 'bad COM5 does not answer: its port is open', 'waits -: closed', 'waits -: no folder was made'])
    rig.say({ dataFile: V1.dataFile })
    expect(told(failedCells(rig.session, { screen: null, look: null }))[3]).toBe('waits D:\\three-maze\\M0417: 20261224-213012_delay-blocks')
  })

  it('say how often the trials end as they should in the block that runs, and when the task will end', () => {
    rig.begin({ ...V1, offers: OFFERS, block: 'delay5', trials: 28 })
    rig.store = { ...rig.store, trial: rig.trial(29), tally: [tally('delay2', 'correct', 18, 18), tally('delay2', 'wrong', 2), tally('delay5', 'correct', 5, 5), tally('delay5', 'wrong', 2), tally('delay5', 'noChoice', 1)] }
    rig.pass(9)
    expect(of(run(), 'trials')).toMatchObject({ value: 28, aside: '63 % correct in delay5', more: 'of 50, trial 29 for 9 s' })
    expect(of(run(), 'time').more).toBe(`of 60 min, since ${timeOf(rig.session.status.startedAt, false)}`)
    rig.store = { ...rig.store, trial: null }
    expect(of(run(), 'trials').more).toBe('of 50, between two trials')
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator' })
    expect(of(sumCells(rig.session), 'trials')).toMatchObject({ aside: '', more: '82 % correct, 14 % wrong, 4 % noChoice' })
  })

  it('say how many trials do not count, which are in no share', () => {
    rig.begin({ ...V1, offers: OFFERS, block: 'delay2', trials: 13 })
    rig.store = { ...rig.store, trial: rig.trial(14), tally: [{ ...tally('delay2', 'correct', 9, 9), void: 2 }, { ...tally('delay2', 'wrong', 1), void: 1 }] }
    expect(of(run(), 'trials')).toMatchObject({ value: 13, aside: '90 % correct in delay2', first: '3 do not count', more: 'of 50, trial 14 for 0 s' })
    rig.store = { ...rig.store, tally: [{ ...tally('delay2', 'correct', 12, 12), void: 1 }] }
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator' })
    expect(of(sumCells(rig.session), 'trials')).toMatchObject({ value: 13, first: '1 does not count' })
  })

  it('tell of a pulse that was cut short, which is among neither the rewards nor the water by hand, and of one of which nobody knows', () => {
    rig.begin({ ...V1, rewards: 9, manualRewards: 0, waterMs: 650, waterCut: 1 })
    expect(of(run(), 'rewards')).toMatchObject({ value: 9, first: '1 cut short', more: '650 ms' })
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator', waterRefused: 2, waterUnsure: 3 })
    expect(of(sumCells(rig.session), 'rewards')).toMatchObject({ value: 9, first: '2 refused, 1 cut short, 3 not confirmed', more: 'none by hand, 650 ms of water' })
  })

  it('of an experiment whose trials all end alike say what those of v0.3 say', () => {
    rig.begin({ ...V1, offers: { ...OFFERS, outcomes: ['done'], mostTrials: undefined, mostS: undefined } })
    rig.store = { ...rig.store, tally: [tally('delay2', 'done', 1, 1)] }
    rig.endTrial(9)
    expect(of(run(), 'trials')).toMatchObject({ aside: '', more: 'trial 2 for 0 s' })
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator' })
    expect(of(sumCells(rig.session), 'trials').more).toBe('it took 9.0 s')
  })

  it('tell the water as a volume where the valve is calibrated, and what the rig has refused', () => {
    const refuse = () => rig.happens('warning', { text: 'No water in trial 1', code: 'NO_WATER', title: 'The valve was still open.', todo: '' })
    rig.begin({ ...V1, rewards: 90, manualRewards: 2, waterMs: 7140, waterUl: 507.4 })
    expect(of(run(), 'rewards')).toMatchObject({ value: 90, first: '2 more by hand', more: '507\u202f\u00b5l of water', aside: '' })
    rig.say({ waterUnmeasured: 3 })
    expect(of(run(), 'rewards').more).toBe('about 507\u202f\u00b5l of water')
    refuse()
    rig.say({ waterUnmeasured: 0, waterRefused: 3 })
    expect(of(run(), 'rewards')).toMatchObject({ first: '3 refused', more: '2 more by hand, 507\u202f\u00b5l' })
    rig.say({ waterUl: undefined })
    expect(of(run(), 'rewards').more).toBe('2 more by hand, 7\u202f140 ms')
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator' })
    expect(of(sumCells(rig.session), 'rewards')).toMatchObject({ first: '3 refused', more: '2 more by hand, 7\u202f140 ms of water' })
  })

  it('say how much water the rig still allows before it is used up', () => {
    const limits = (leftMs: number) => ({ waterLimits: { longestMs: 300, gapMs: 100, mostMs: 10_000, leftMs } })
    rig.begin({ ...V1, valve: { available: true }, reward: { ms: 100 }, ...limits(5000) })
    const water = (leftMs: number) => { rig.say(limits(leftMs)); return of(run(), 'rewards') }
    expect(water(5000).aside).toBe('')
    expect(water(950)).toMatchObject({ aside: 'water for 9 more', isAsideWarned: true })
    expect(water(90)).toMatchObject({ aside: 'no water left', isAsideWarned: true })
    // Without a size nobody can count them
    rig.say({ reward: undefined })
    expect(water(900)).toMatchObject({ aside: '900 ms left', isAsideWarned: false })
    // One in microlitres opens the valve for as long as the last whole one did, not as long as one that was cut short
    rig.say({ reward: { ul: 5 } })
    rig.happens('reward', { ms: 100, manual: false })
    rig.happens('reward', { ms: 20, manual: false, isCut: true })
    expect(water(250).aside).toBe('water for 2 more')
  })
})

describe('the place of the animal', () => {
  const START = { x: 10, z: 40, heading: Math.PI / 2 }

  it('is that of the start before anything has moved', () => {
    rig.begin({ start: START }, false)
    expect(placeOf(rig.session)).toEqual([rig.now, 10, 40, 2, Math.PI / 2, 0])
    expect(placeWords(rig.session)).toEqual(['at the start', 'looks straight ahead'])
    // From then on it is where the backend says, and the last position is newer than the last status
    rig.say({ state: 'running', position: { x: 1, z: 2, y: 3, heading: 0, speed: 0 } })
    expect(placeOf(rig.session)).toEqual([rig.now, 1, 2, 3, 0, 0])
    rig.store.track = { ...rig.store.track, position: [5, 6, 7, 8, 9, 1] }
    expect(placeOf(rig.session)).toEqual([5, 6, 7, 8, 9, 1])
  })

  it('is in v1 where the experiment has its start, until the first position comes', () => {
    rig.begin({ isV1: true, start: null, position: { x: 0, z: 0, y: 0, heading: 0, speed: 0 } }, false)
    expect(placeOf(rig.session, [0, 0, 101, 0, 0.5, 0])).toEqual([0, 0, 101, 0, 0.5, 0])
    expect(placeWords(rig.session, [0, 0, 101, 0, 0.5, 0])).toEqual(['at the start', 'looks straight ahead'])
    rig.say({ state: 'running', position: { x: 1, z: 2, y: 3, heading: 0, speed: 0 } })
    expect(placeOf(rig.session, [0, 0, 101, 0, 0.5, 0])).toEqual([rig.now, 1, 2, 3, 0, 0])
    // It counts from there, too
    rig.say({ position: { x: -10, z: 35, y: 0, heading: Math.PI / 2, speed: 0 } })
    expect(placeWords(rig.session, [0, 10, 40, 0, Math.PI / 2, 0])).toEqual(['20 cm ahead of the start', '5 cm right', 'looks straight ahead'])
    expect(placeWords(rig.session)[0]).toBe('x \u221210 cm')
  })

  it('counts from where the trials begin, ahead being where the animal looks there', () => {
    // At this start it looks to where x falls
    rig.begin({ start: START, position: { x: -10, z: 35, y: 0, heading: Math.PI / 2 + Math.PI / 6, speed: 0 } })
    expect(placeWords(rig.session)).toEqual(['20 cm ahead of the start', '5 cm right', 'looks 30\u00b0 left'])
    rig.say({ start: { x: 0, z: 0, heading: 0 }, position: { x: -3, z: 12, y: 0, heading: 0, speed: 0 } })
    expect(placeWords(rig.session)).toEqual(['12 cm behind the start', '3 cm left', 'looks straight ahead'])
  })

  it('is that in the maze if the experiment does not say where its trials begin', () => {
    rig.begin({ start: null, position: { x: -3.4, z: 12, y: 0, heading: 0, speed: 0 } })
    expect(placeWords(rig.session)).toEqual(['x \u22123 cm', 'z 12 cm', 'looks straight ahead'])
  })
})

describe('over the live view', () => {
  const LIVE: LiveState = { isLive: true, isOn: true, words: '' }
  const over = (view: LiveState | null = LIVE) => { const what = overOf(rig.session, rig.alarms, view, rig.now); return what && `${what.state}: ${what.title}. ${what.words}` }
  /** The last position is so old, ms */
  const placed = (ago: number) => { rig.store.track = { ...rig.store.track, position: [rig.now - ago, 0, 0, 0, 0, 1] } }

  it('nothing stands while it is what the animal sees', () => {
    rig.begin()
    placed(100)
    expect(over()).toBe(null)
  })

  it('stands that it is old, before all else, as soon as nothing new comes', () => {
    rig.begin()
    placed(1001)
    expect(over()).toBe('old: Not live. No position for 1 s')
    placed(100)
    rig.pass(4, { window: { connected: false }, blank: true })
    expect(rig.alarms[0]!.id).toBe('closed')
    expect(over()).toMatch(/^old: Not live\. No position for 4 s/)
    rig.begin()
    rig.silence(4)
    expect(over()).toBe('old: Not live. No position yet')
  })

  it('stands that the screen is black: the picture is lost, or somebody has made it so', () => {
    rig.begin({ blank: true, frozen: true })
    expect(over()).toBe('black: Black. The animal sees nothing until you go on')
    rig.say({ window: { picture: 'lost' } })
    expect(over()).toBe('black: Black. The stimulus has lost its picture, and the animal sees nothing')
  })

  it('stands in v1 that the task has made the screen black, also in a pause', () => {
    rig.begin({ isV1: true, blackBy: ['task'] })
    placed(100)
    expect(over({ isLive: false, isOn: true, words: 'The stimulus is black' })).toBe('black: Black. The task shows the animal nothing')
    rig.say({ frozen: true })
    expect(over()).toBe('black: Black. The task shows the animal nothing, and the ball does not move it')
  })

  it('stands that it is held: then no position comes, and the animal sees this all the same', () => {
    rig.begin({ frozen: true })
    placed(60_000)
    expect(over()).toBe('held: Paused. The animal still sees this, and the ball does not move it')
  })

  it('stands in a pause, too, that nothing comes any more: how old the last position is says nothing then', () => {
    rig.begin({ frozen: true })
    placed(60_000)
    for (const id of ['samples', 'window', 'closed', 'news'] as const) {
      expect(overOf(rig.session, [{ id, level: 0, part: null, tone: 'bad', text: '', why: '' }], LIVE, rig.now)).toMatchObject({ state: 'old', words: 'No position for 1:00 min' })
    }
  })

  it('stands why there is no picture, and that it can be drawn all the same if it only makes way', () => {
    rig.begin()
    placed(100)
    expect(over(null)).toBe('quiet: No picture. Which maze the stimulus shows is not known here')
    const off = { isLive: false, isOn: false, words: 'Switched off' }
    expect(overOf(rig.session, [], off, rig.now)).toEqual({ state: 'quiet', title: 'Switched off', words: 'because the stimulus had late frames', canGoOn: true })
    expect(over({ isLive: false, isOn: true, words: 'Loading the maze' })).toBe('quiet: Not live. Loading the maze')
  })

  it('says below it what the animal sees instead', () => {
    rig.begin()
    expect(hiddenBy(rig.alarms)).toBe('')
    const [alarm] = [{ level: 0, part: null, tone: 'warned' as const, text: '', why: '' }]
    expect(hiddenBy([{ ...alarm!, id: 'covered' }])).toBe('What the animal would see: this window covers the stimulus')
    expect(hiddenBy([{ ...alarm!, id: 'samples' }, { ...alarm!, id: 'minimised' }])).toBe('What the animal would see: the stimulus is minimised')
  })
})

describe('Health', () => {
  const health = (waterShutAt: number | null = null, isNarrow = false) =>
    Object.fromEntries(healthOf(rig.session, rig.now, { waterShutAt, isNarrow }).map(({ id, value, more }) => [id, [value, more].filter(Boolean).join(': ')]))
  const well = { window: { fps: 60 }, dataBytes: 1_420_000 }

  it('says of each part how it is', () => {
    rig.begin({}, false)
    expect(healthOf(rig.session, rig.now, { waterShutAt: null, isNarrow: false }).map(({ name, line }) => [name, line].filter(Boolean).join(' '))).toEqual(['Stimulus stimulus', 'Ball ball', 'Water', 'Data', 'Backend'])
    expect(health()).toMatchObject({ ball: 'no sample yet: COM3', data: 'no file yet' })
    rig.begin()
    expect(health()).toEqual({ stimulus: 'not measured yet: its window counts for 6 s', ball: '20 samples/s: 0.03 s ago, COM3', water: 'ready', data: '0.00 MB: written 0 s ago', backend: 'connected' })
    rig.does('mark')
    rig.pass(8, { ...well, operatorFile: 'D:\\three-maze-data\\a-20261224-213015.operator.jsonl' })
    expect(health()).toMatchObject({ stimulus: '60 frames/s: 0 late, clock right', data: '1.42 MB: written 7 s ago', steps: '1 entry: what you did' })
    rig.say({ animal: 'm12' })
    expect(health().steps).toBe('1 entry: and the animal')
    expect(health(null, true).ball).toBe('20 samples/s: 0.03 s ago')
    rig.say({ samples: { ageMs: 3300, perSecond: 0 } })
    expect(health().ball).toBe('0 samples/s: 3.3 s ago, COM3')
  })

  it('judges the rate of the stimulus itself, also if its clock says nothing', () => {
    rig.begin()
    const at = (fps: number, more = {}) => { rig.say({ window: { fps, ...more } }); return health().stimulus }
    expect([at(56.5), at(66, { lateFrames: 3 }), at(60, { warnings: ['The display refreshes at 59 Hz'] })]).toEqual(['56.5 frames/s: 0 late, 6 % too slow', '66 frames/s: 3 late, 10 % too fast', '60 frames/s: 3 late, clock warns'])
  })

  it('calls no stimulus right that the animal does not see', () => {
    rig.begin()
    rig.pass(2, well)
    rig.say({ window: { picture: 'lost' } })
    expect(health().stimulus).toBe(`black: since ${timeOf(rig.now)}`)
    rig.say({ window: { picture: 'shown' } })
    for (const ageMs of [1000, 2000, 3000]) rig.pass(1, { ...well, window: { ...well.window, ageMs } })
    expect(health().stimulus).toMatch(/^frozen: since \d\d:\d\d:\d\d$/)
    rig.pass(1, well)
    expect(health().stimulus).toBe('60 frames/s: 0 late, clock right')
    rig.say({ window: { connected: false } })
    expect(health().stimulus).toBe('closed')
  })

  it('claims no water that does not come', () => {
    rig.begin({ valve: { available: true, mayBeOpen: true } })
    expect([health().water, health(rig.now).water]).toEqual(['may be open', 'shut off by hand'])
    rig.say({ valve: NO_CARD })
    expect(health().water).toBe('no valve: The card Dev1 does not answer: is it plugged in and switched on?')
    rig.say({ valve: { available: false } })
    expect(health().water).toBe('not known: the experiment does not tell')
    rig.begin({ rehearsal: true, driver: 'walker' })
    expect(health()).toMatchObject({ ball: 'walker: no port is open', water: 'shut: counted, not given' })
    rig.say({ driver: null })
    expect(health().ball).toBe('keys: no port is open')
  })

  it('says of a v1 session what its runtime knows: samples that never came, the calibration, what the water still allows, the licks', () => {
    const limits = { longestMs: 300, gapMs: 100, mostMs: 60_000, leftMs: 48_200, ul: [1, 40] as [number, number] }
    rig.begin({ isV1: true, waterLimits: limits, licks: { count: 1204, level: 0 }, samples: { lost: 3, unread: 2, perSecond: 250 }, window: { fps: 56 } })
    expect(health()).toMatchObject({
      stimulus: '56 frames/s: 0 late, clock right', ball: '250 samples/s: 3 lost, 2 unreadable, 0.03 s ago, COM3', water: 'ready: calibrated, 48 s of 1:00 min left', licks: '1\u202f204: counted, with their times',
    })
    expect(healthOf(rig.session, rig.now, { waterShutAt: null, isNarrow: false }).map(({ name }) => name)).toEqual(['Stimulus', 'Ball', 'Water', 'Licks', 'Data', 'Runtime'])
    rig.say({ waterLimits: { ...limits, ul: undefined }, licks: { count: 1205, level: 1 }, unwritten: ['The file samples.tsv is no longer written: the disk is full'] })
    expect(health()).toMatchObject({ water: 'ready: not calibrated, 48 s of 1:00 min left', licks: '1\u202f205: touches the spout now', data: 'not all is written: The file samples.tsv is no longer written: the disk is full' })
    rig.say({ simulated: ['motion', 'reward'] })
    expect(health()).toMatchObject({ ball: 'simulated: no ball is read', water: 'simulated: counted, not given' })
    // A ball that does not number its samples: nobody can say that none is missing
    rig.begin({ isV1: true, ball: { completeness: 'received' } as SessionStatus['ball'] })
    expect(health().ball).toBe('20 samples/s: lost ones would not be seen, 0.03 s ago, COM3')
  })

  it('counts nothing on from the last word while nothing is heard', () => {
    rig.begin()
    rig.pass(4, well)
    const { grewAt, heardAt } = rig.session
    rig.silence(60)
    expect(health()).toMatchObject({ ball: '20 samples/s: COM3', data: `1.42 MB: written at ${timeOf(grewAt!)}`, backend: `silent: last heard at ${timeOf(heardAt)}` })
  })
})

it('beside the stimulus less is drawn for a minute after a late frame', () => {
  expect([null, 0, -59_999, -60_000].map(ago => isSparing({ lateAt: ago === null ? null : 100_000 + ago }, 100_000))).toEqual([false, true, true, false])
})

describe('a setting', () => {
  const REWARD = { name: 'WATER_DURATION_MS', label: 'Reward', unit: 'ms', min: 30, max: 300, value: 70 }

  it('is read as people write it, and only within its limits', () => {
    const read = (text: string, one = REWARD) => { const what = readSetting(one, text); return 'value' in what ? what.value : what.reason }
    expect(['50', ' 50 ms ', '50ms', '62,5', '3e2'].map(text => read(text))).toEqual([50, 50, 50, 62.5, 300])
    expect(['', ' ', 'ms', '5o', '1,5,2', 'Infinity', '--5'].map(text => read(text))).toEqual(Array(7).fill('not a number'))
    expect(['29.9', '301', '-50'].map(text => read(text))).toEqual(Array(3).fill('30 to 300 ms'))
    expect(read('9', { ...REWARD, unit: '', min: 0, max: 5 })).toBe('0 to 5')
  })

  it('shows what will count, not what counts now', () => {
    expect([standing(REWARD), standing({ ...REWARD, waiting: 50 })]).toEqual([70, 50])
  })

  it('counts from the next trial on where that is so, and says which one that is, also between two of them', () => {
    const later = { ...REWARD, applies: 'nextTrial' as const }
    expect([countsFrom([REWARD], false), countsFrom([later, later], true)]).toEqual(Array(2).fill('a change counts from the next trial'))
    expect([countsFrom([REWARD], true), countsFrom([REWARD, later], true)]).toEqual(['a change counts at once', 'a change counts at once or from the next trial'])
    const trial = (number: number) => ({ number }) as Trial
    expect(nextTrial({ trial: trial(5), trials: [trial(4)] })).toBe(6)
    expect(nextTrial({ trial: null, trials: [trial(4), trial(5)] })).toBe(6)
    expect(nextTrial({ trial: null, trials: [] })).toBe(1)
  })
})

// What walk mode says and offers: times, headings, rewards and outcomes in words (src/designer/walk/
// events.ts, reading.ts), the figures of the strip (src/designer/ui/walk/figures.ts) and its menus
// (menus.ts), whose entries do what they say.
import { describe, expect, it } from 'vitest'
import type { TrialMark } from '../../../../src/designer/walk/session.ts'
import type { TrialRunSummary } from '../../../../src/designer/walk/trialRun.ts'
import { clockText, endText, eventsText, outcomeTone } from '../../../../src/designer/walk/events.ts'
import type { WalkEvent } from '../../../../src/designer/walk/events.ts'
import { awaitedZones, headingDegrees, readWalk, rewardSum } from '../../../../src/designer/walk/reading.ts'
import {
  distanceWords, eventTip, headingWords, markTip, placeText, rewardedOf, runEnd, runFacts, shareText, speedTrace, spotText,
  stateShare, stateWords, trialTip,
} from '../../../../src/designer/ui/walk/figures.ts'
import { beginMenu, paceMenu, paceNow, rateMenu, shownMenu, walkerMenu } from '../../../../src/designer/ui/walk/menus.ts'
import type { WalkState, WalkUi } from '../../../../src/designer/ui/walk/useWalk.ts'
import { isAction } from '../../../../src/ui/parts/menu.ts'
import type { MenuAction, MenuItem } from '../../../../src/ui/parts/menu.ts'
import type { Transition, World } from '../../../../src/experiment/types.ts'
import { compiled, go, hall, maze, RAPIER, walk } from './fixture.ts'

describe('the words of a walk', () => {
  it('for times, headings and rewards', () => {
    expect([0, 9.96, 60, 148.14, 3748.1].map(clockText)).toEqual(['0:00.0', '0:09.9', '1:00.0', '2:28.1', '1:02:28.1'])
    const turns = [0, 0.1, Math.PI, -Math.PI, 7.5 * Math.PI]
    expect(turns.map(headingDegrees).map(headingWords)).toEqual([0, 6, 180, 180, '\u221290'].map(d => `heading ${d}\u00b0`))
    expect(rewardSum([])).toEqual({ count: 0, amount: '', text: 'No reward yet' })
    const both = rewardSum([{ amount: { durationMs: 70 } }, { amount: { volumeUl: 2.5 } }])
    expect(both).toEqual({ count: 2, amount: '70 ms, 2.5 \u00b5L', text: '2 rewards, 70 ms, 2.5 \u00b5L in all' })
  })

  it('for outcomes: a reward is good, a word for an error bad, the rest neither', () => {
    const cases = [['error', true], ['error', false], ['falseAlarm', false], ['timeout', false], [null, false]] as const
    const tones = cases.map(([outcome, rewarded]) => outcomeTone(outcome, rewarded))
    expect(tones).toEqual(['good', 'bad', 'bad', 'plain', 'plain'])
    expect([endText('maxTrials', 1), endText('maxTrials', 9)]).toEqual(['its one trial is done', 'its 9 trials are done'])
  })

  it('for what a state waits for', () => {
    const { task } = maze('tMaze').ir!
    expect(['choose', 'betweenTrials'].map(state => awaitedZones(task!, state))).toEqual([['goalLeft', 'goalRight'], []])
  })

  it('for how long a state may last: until a timer that ends it, not one that only does something in it', async () => {
    await RAPIER.init()
    const timer = (start: string, duration: number) => ({ timer: { start, duration } })
    const read = (on: Record<string, Transition[]>, zones: World['zones'] = {}) => {
      const states = { wait: { entry: [timer('tick', 1), timer('limit', 60)], on }, end: {} }
      const session = walk(compiled(hall({ zones }, { stateMachine: { initial: 'wait', states } })))
      go(session, 0.5, 0)
      const { until, atMost } = readWalk(session).state!
      return [until, atMost]
    }
    const tick: Transition[] = [{ do: [{ reward: { durationMs: 20 } }, timer('tick', 1)] }], limit: Transition[] = [{ goto: 'end' }]
    expect(read({ 'timer:tick': tick, 'timer:limit': limit })).toEqual([60, false])
    expect(read({ 'timer:tick': tick, 'timer:limit': [{ do: [{ endSession: {} }] }] })).toEqual([60, false])
    // Zones that end it, and zones that only count
    const zones = { goal: { position: [0, 5, -20], size: [6, 10, 6] } } satisfies World['zones']
    expect(read({ 'timer:tick': tick, 'timer:limit': limit, 'enter:goal': [{ goto: 'end' }] }, zones)).toEqual([60, true])
    expect(read({ 'timer:tick': tick, 'timer:limit': limit, 'enter:goal': [{ do: [{ reward: { durationMs: 9 } }] }] }, zones))
      .toEqual([60, false])
  })

  it('for a whole walk without a task, and its list as a table', async () => {
    await RAPIER.init()
    const session = walk(compiled(hall({ zones: { near: { position: [0, 5, -10], size: [10, 10, 4] } } })))
    go(session, 0.5, 20)
    expect(readWalk(session)).toMatchObject({
      state: null, trial: null, marks: [], zones: ['near'], speed: expect.closeTo(20, 6), heading: 0, ended: null, dark: false,
    })
    expect(eventsText(session.events)).toBe('time\tevent\tstate\tdetail\n0:00.3\tEnters near\t\t')
  })
})

describe('the figures of the strip', () => {
  const state = { name: 'wait', seconds: 3.74, until: 60, atMost: true, over: false }
  const mark = (trial: number, rewards: number): TrialMark =>
    ({ trial, outcome: rewards ? 'correct' : null, rewards, seconds: 4.62, tone: 'plain', world: 'maze', values: {} })

  it('say how long a state has lasted and may last', () => {
    expect(stateWords(state)).toBe('3.7 s of at most 60 s')
    expect(stateWords({ ...state, atMost: false, until: 2.5 })).toBe('3.7 s of 2.5 s')
    expect(stateWords({ ...state, until: null })).toBe('for 3.7 s')
    // As the clock: a state that began with the session is as old as it
    expect([0, 0.05, 6.45, 9.95, 2.3].map(seconds => [clockText(seconds), stateWords({ ...state, until: null, seconds })])).toEqual([
      ['0:00.0', 'for 0.0 s'], ['0:00.0', 'for 0.0 s'], ['0:06.4', 'for 6.4 s'], ['0:09.9', 'for 9.9 s'], ['0:02.3', 'for 2.3 s'],
    ])
    expect(stateWords({ ...state, over: true })).toBe('when the session ended')
    expect([stateShare({ ...state, seconds: 15 }), stateShare({ ...state, until: 2.5 }), stateShare({ ...state, until: null })])
      .toEqual([0.25, 1, null])
  })

  it('count trials and rewards', () => {
    expect([rewardedOf([]), rewardedOf([mark(1, 0)]), rewardedOf([mark(1, 1), mark(2, 0), mark(3, 2)])])
      .toEqual(['', 'in 0 of 1 trial', 'in 2 of 3 trials'])
    expect([markTip(mark(7, 1)), markTip(mark(8, 0))]).toEqual(['Trial 7: correct, 4.6 s', 'Trial 8: no outcome, 4.6 s'])
    expect(markTip({ ...mark(9, 1), values: { choice: 'left', delay: 2.5, side: null } }))
      .toBe('Trial 9: correct, 4.6 s; recorded: choice left, delay 2.5, side nothing')
    const trial = { number: 2, of: 9, words: 'main, side left', ended: null }
    expect(trialTip({ trial, variables: { laps: 4 } })).toBe('main, side left, laps: 4')
  })

  it('say a line of the events in full', () => {
    const line: WalkEvent = {
      n: 1, seconds: 0, before: 'Enters', name: 'goal', after: '', detail: '', tone: 'plain', state: '', minor: false,
    }
    expect(eventTip(line)).toBe('Enters goal')
    expect(eventTip({ ...line, state: 'judge' })).toBe('Enters goal, then the state judge')
    const start = { ...line, before: 'Trial', name: '3', after: 'starts', detail: 'shaping' }
    expect(eventTip(start)).toBe('Trial 3 starts: shaping')
  })

  it('say where something is', () => {
    expect([distanceWords(83.44), distanceWords(Infinity)]).toEqual(['in 83.4\u00a0cm', 'cannot be reached'])
    expect(placeText({ x: -3.14, z: 20 })).toBe('x \u22123.1, z 20 cm')
    const spot = { reason: 'stuck', seconds: 9, world: 'maze', x: 0, z: 0, zone: 'goalLeft' } as const
    expect([spotText({ ...spot, times: 3 }), spotText({ ...spot, reason: 'fell', zone: null, times: 1 })])
      .toEqual(['It is stuck on its way to goalLeft, 3 times', 'It fell off the floor'])
  })

  it('sum up a run of many trials', () => {
    const run = {
      seconds: 656.1, perTrial: { median: 4.6, shortest: 3.8, longest: 5.5 }, apart: 6.6, switches: 0,
      rewards: { count: 92, durationMs: 6440, volumeUl: 0 }, worlds: [{ world: 'maze', trials: 100 }],
    } as TrialRunSummary
    expect(runFacts(run)).toEqual([
      ['Session time', '10:56.1'], ['A trial takes', '4.6 s, from 3.8 to 5.5 s'], ['From start to start', '6.6 s on average'],
      ['Rewards', '92, together 6440 ms'],
    ])
    const both = { count: 10, durationMs: 600, volumeUl: 12.5 }
    expect(runFacts({ ...run, rewards: both }).at(-1)).toEqual(['Rewards', '10, together 600 ms and 12.5 \u00b5L'])
    const worlds = [{ world: 'a', trials: 1 }, { world: 'b', trials: 2 }], rewards = { count: 0, durationMs: 0, volumeUl: 0 }
    expect(runFacts({ ...run, perTrial: null, apart: null, rewards, worlds, switches: 3 })).toEqual([
      ['Session time', '10:56.1'], ['Rewards', 'none'], ['Worlds', 'a 1 trial, b 2 trials; 3 changes'],
    ])
  })

  it('say how far a run got, and why it ended before that', () => {
    const run = (trials: number, open: number | null, ended: string) => runEnd({ trials: Array(trials).fill(mark(1, 1)), open, ended })
    expect(run(100, null, '')).toBe('100 trials')
    expect(run(45, null, 'its 45 trials are done')).toBe('Ended after 45 trials: its 45 trials are done')
    expect(run(7, 8, 'its time is up')).toBe('Ended in trial 8: its time is up')
    expect(run(0, null, 'it was stopped')).toBe('Ended before the first trial: it was stopped')
    // The parts of a whole make up the whole
    expect([895, 105].map(count => shareText(count, 1000))).toEqual(['89.5 %', '10.5 %'])
    expect([shareText(1, 3), shareText(45, 45), shareText(0, 0)]).toEqual(['33.3 %', '100 %', '0 %'])
    // One of thousands is not rounded away
    expect([1999, 1, 2000, 0].map(count => shareText(count, 2000))).toEqual(['99.95 %', '0.1 %', '100 %', '0 %'])
    expect([9999, 1].map(count => shareText(count, 10_000))).toEqual(['99.99 %', '0.01 %'])
  })

  it('draw the speed as a line that stays in its box', () => {
    expect(speedTrace([12], 104, 14)).toBeNull()
    const { d, x, y } = speedTrace([0, 10, 40], 104, 14)!
    expect([d, x, y]).toEqual(['M0.0 12.5L50.0 9.8L100.0 1.5', 100, 1.5])
  })
})

describe('the menus of the strip', () => {
  /** An interface that notes what it is asked to do. */
  function made(state: Partial<WalkState> = {}, worlds = ['maze']) {
    const asked: unknown[][] = []
    const note = (name: string) => (...values: unknown[]) => { asked.push([name, ...values]) }
    const walk = {
      hands: { paces: [5, 15, 40, 90] }, walker: { errand: { kind: 'task' } }, send: note('send'),
      setWalker: note('setWalker'), stage: { host: { camera: { fov: 75, aspect: 2 }, eyeHeight: 1.65 } },
    }
    const now = {
      rate: 1, leader: 'author', pace: 15, walkerPace: 30, mistakes: 0.1, canRepeat: true, shape: 0, zones: false, ...state,
    }
    const ui = {
      worlds, state: now, walk: { value: walk }, setRate: note('setRate'), setPace: note('setPace'),
      beginIn: note('beginIn'), watch: note('watch'), toggleWalker: note('toggleWalker'), act: note('act'),
    } as unknown as WalkUi
    return { ui, asked }
  }
  const actions = (menu: readonly MenuItem[]): MenuAction[] => menu.filter(isAction)
  const find = (menu: readonly MenuItem[], label: string): MenuAction => {
    const found = actions(menu).find(item => item.label.startsWith(label))
    if (!found) throw new Error(`there is no ${label}`)
    return found
  }
  const chosen = (menu: readonly MenuItem[]) => actions(menu).filter(item => item.on).map(item => item.label)

  it('set the speed of time', () => {
    const { ui, asked } = made({ rate: 2 })
    expect(chosen(rateMenu(ui))).toEqual(['Faster, 2\u00d7'])
    find(rateMenu(ui), 'Slower, 0.25').run!()
    expect(asked).toEqual([['setRate', 0.25]])
  })

  it('begin again, in a world of one\'s choice where there is one', () => {
    const one = made({ canRepeat: false }), two = made({}, ['maze', 'other'])
    expect(actions(beginMenu(one.ui, false)).map(item => item.label)).not.toContain('maze')
    expect(find(beginMenu(one.ui, false), 'This trial').disabled).toBe(true)
    // Begun from the view: the start of the only world is somewhere else
    expect(find(beginMenu(one.ui, true), 'maze').hint).toBe('')
    const menu = beginMenu(two.ui, false)
    expect([find(menu, 'maze').hint, find(menu, 'other').hint]).toEqual(['first', 'being edited'])
    for (const label of ['This trial', 'From the very', 'other', 'Watch']) find(menu, label).run!()
    expect(two.asked).toEqual([['act', 'again'], ['act', 'restart'], ['beginIn', 'other'], ['watch']])
  })

  it('tell the walker what to do', () => {
    const { ui, asked } = made({ leader: 'walker' }), menu = walkerMenu(ui, ['goal'], { task: true, trials: true })
    expect(chosen(menu)).toEqual(['Runs the task by itself'])
    find(find(menu, 'Goes to').items!, 'goal').run!()
    find(find(menu, 'Its mistakes').items!, '30 %').run!()
    expect(asked).toEqual([['send', { kind: 'go', to: { zone: 'goal' } }], ['setWalker', { mistakes: 0.3 }]])
    find(menu, 'Run many trials').run!()
    expect(ui.state.trials).toBe(true)
    const bare = walkerMenu(ui, [], { task: false, trials: false })
    expect(['Goes from zone to zone', 'Goes to'].map(label => find(bare, label).disabled)).toEqual([true, true])
    expect(find(walkerMenu(ui, ['goal'], { task: false, trials: false }), 'Goes from zone').disabled).toBe(false)
    expect(actions(bare).some(item => item.label.startsWith('Run many'))).toBe(false)
  })

  it('set the pace of whoever walks', () => {
    const author = made(), walker = made({ leader: 'walker', walkerPace: 40 })
    expect([paceNow(author.ui), paceNow(walker.ui)]).toEqual([15, 40])
    expect(actions(paceMenu(author.ui)).map(item => item.hint))
      .toEqual(['', 'a mouse walks', 'a mouse runs', 'top speed of the rig'])
    for (const { ui } of [author, walker]) find(paceMenu(ui), '90 cm/s').run!()
    expect([author.asked, walker.asked]).toEqual([[['setPace', 90]], [['setWalker', { pace: 90 }]]])
  })

  it('say how much of the world the picture shows', () => {
    const { ui } = made(), menu = shownMenu(ui)
    expect(chosen(menu)).toEqual(['As the window'])
    expect([find(menu, 'As the window').hint, find(menu, '16 : 9').hint]).toEqual(['114\u00b0 across', '108\u00b0 across'])
    find(menu, '4 : 3').run!()
    expect(chosen(shownMenu(ui))).toEqual(['4 : 3'])
    expect(menu.at(-1)).toEqual({ title: 'The eye is 1.65 cm above the feet, as on the rig' })
  })
})

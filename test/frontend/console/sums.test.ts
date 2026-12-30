// What the pages work out for themselves of a session (src/console/sums.ts).
import { beforeEach, describe, expect, it } from 'vitest'
import { byHandAt, gainOf, handSteps, isEnding, openSteps, pausedFor, pausesOf, placeInWords, valueOf } from '../../../src/console/sums.ts'
import { windowRig } from './windowRig.ts'
import type { WindowRig } from './windowRig.ts'

let rig: WindowRig
beforeEach(() => {
  rig = windowRig()
  rig.begin()
})

it('the frames a second are the gain: right to 1 %, spoilt over 10 %, and not known before they are counted', () => {
  expect([undefined, 60, 59.4, 60.6].map(gainOf)).toEqual([null, null, null, null])
  expect(gainOf(59.3)).toEqual({ percent: 1, slow: true, spoilt: false })
  expect([gainOf(54), gainOf(53.9), gainOf(66.1), gainOf(120)]).toEqual([
    { percent: 10, slow: true, spoilt: false }, { percent: 10, slow: true, spoilt: true }, { percent: 10, slow: false, spoilt: true }, { percent: 100, slow: false, spoilt: true }
  ])
})

describe('pauses', () => {
  it('go on up to now, and are added up', () => {
    rig.pass(5)
    rig.does('freeze', { on: true })
    rig.pass(10)
    rig.does('freeze', { on: false })
    rig.pass(5)
    rig.does('freeze', { on: true })
    rig.pass(3)
    expect(pausesOf(rig.session, rig.now).map(({ from, to, isOpen }) => [to - from, isOpen])).toEqual([[10_000, false], [3000, true]])
    expect(pausedFor(rig.session, rig.now)).toBe(13_000)
    rig.now -= 3_600_000 // the clock was set back
    expect(pausedFor(rig.session, rig.now)).toBe(10_000)
  })

  it('and steps have no sum if some may be missing', () => {
    rig.does('mark')
    expect(handSteps(rig.session)).toHaveLength(1)
    const { store } = rig
    rig = windowRig()
    rig.store = { ...store, events: store.events.slice(0, 1) }
    expect([pausedFor(rig.session, rig.now), handSteps(rig.session)]).toEqual([null, null])
  })
})

it('steps without an answer stay open, and water by hand has a time', () => {
  rig.sends('reward', 'done')
  rig.sends('reward', 'unknown')
  rig.sends('note', 'unknown')
  rig.sends('mark', 'sent')
  expect([openSteps(rig.session), openSteps(rig.session, 'reward')].map(steps => steps.map(({ action, outcome }) => `${action} ${outcome}`)))
    .toEqual([['note unknown', 'reward unknown'], ['reward unknown']])
  expect(byHandAt(rig.session)).toBeUndefined()
  rig.endTrial(5)
  expect(byHandAt(rig.session)).toBeUndefined()
  rig.does('reward')
  const { now } = rig
  rig.pass(3)
  expect(byHandAt(rig.session)).toBe(now)
})

it('a session that takes no steps any more is ending; one that is lost is not', () => {
  expect(isEnding(rig.session)).toBe(false)
  rig.pass(1, { steps: [] })
  expect(isEnding(rig.session)).toBe(true)
  rig.silence(4)
  expect(isEnding(rig.session)).toBe(false)
})

it('a setting has the value that holds now', () => {
  expect([valueOf(rig.session.status, 'TRIAL_END_Y'), valueOf(rig.session.status, 'OTHER')]).toEqual([70, undefined])
})

it('the place of the animal is told from the start, and every whole turn is the same direction', () => {
  const told = (x: number, z: number, degrees: number, ...start: Array<{ x: number, z: number }>) =>
    Object.values(placeInWords({ x, z, heading: degrees * Math.PI / 180 }, ...start)).filter(Boolean).join(', ')
  expect(told(0.3, -0.4, 0.2)).toBe('at the start, looks straight ahead')
  expect(told(-3.7, -30.3, -9)).toBe('30 cm ahead of the start, 4 cm left, looks 9\u00b0 right')
  expect(told(2, 12, 93)).toBe('12 cm behind the start, 2 cm right, looks 93\u00b0 left')
  expect(told(9, 0, 1)).toBe('0 cm ahead of the start, 9 cm right, looks 1\u00b0 left')
  expect([told(0, 0, 360 * 7 + 20), told(0, 0, -350), told(0, 0, 190), told(0, 0, 180), told(0, 0, -540)]).toEqual([
    'at the start, looks 20\u00b0 left', 'at the start, looks 10\u00b0 left', 'at the start, looks 170\u00b0 right', 'at the start, looks straight back', 'at the start, looks straight back'
  ])
  expect(told(20, -50, 0, { x: 20, z: -30 })).toBe('20 cm ahead of the start, looks straight ahead')
})

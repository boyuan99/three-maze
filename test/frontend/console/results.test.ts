// A session that is over, on its way into the window of its results (src/console/results.ts): there it has to say the same as here, word for word.
import { describe, expect, it } from 'vitest'
import { inShort, linesOf } from '../../../src/console/events.ts'
import { pack, unpack } from '../../../src/console/results.ts'
import { sumFacts, troublesOf, verdictOf, voiceOf } from '../../../src/console/voice.ts'
import type { SeenSession } from '../../../src/console/watch.ts'
import { sumCells } from '../../../src/control/session/cells.ts'
import { windowRig } from './windowRig.ts'
import type { WindowRig } from './windowRig.ts'

const sent = (session: SeenSession): SeenSession => unpack(JSON.parse(JSON.stringify(pack(session))))
/** All that the window says of it */
const said = (session: SeenSession, now: number) => {
  const voice = voiceOf({ session }, [], now), numbers = [...session.trials.map(({ number }) => number), 0, 99]
  return {
    voice, facts: sumFacts(session, voice, now), cells: sumCells(session), troubles: troublesOf(session, session.endedAt!), verdict: verdictOf(session), lines: linesOf(session, now), short: inShort(linesOf(session, now)),
    signs: numbers.map(number => session.signsOf(number)), settings: numbers.map(number => session.settingsIn(number)), handed: session.handed, faults: session.alarms(now)
  }
}
const ends = (rig: WindowRig, more = {}) => rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator', steps: [], ...more })

describe('a session says the same once it has been sent', () => {
  it('with what an operator has done, settings that changed, marks, and gaps of the ball', () => {
    const rig = windowRig()
    rig.begin()
    rig.endTrial(9, { path: [[rig.now, 0, 0, 1, 0, 1], [rig.now + 900, 0, -70, 1, 0, 1]] })
    rig.does('set', { name: 'WATER_DURATION_MS', value: 50 }, { fromTrial: 3 })
    rig.does('mark')
    rig.endTrial(8, { rewarded: false })
    rig.does('note', { text: 'Licks again' })
    rig.does('mark')
    rig.does('reward')
    rig.endTrial(7)
    rig.does('freeze', { on: true })
    rig.pass(14, { frozen: true })
    rig.does('freeze', { on: false })
    rig.does('set', { name: 'WATER_DURATION_MS', value: 70 }, { fromTrial: 4 })
    rig.gap(20)
    rig.endTrial(6)
    ends(rig)
    const { session } = rig, there = sent(session)
    expect(said(there, rig.now)).toEqual(said(session, rig.now))
    // They do not hold for want of anything to say
    expect(session.settingsIn(3)).not.toEqual(session.settingsIn(2))
    expect([said(there, rig.now).lines.filter(({ text }) => /^Mark [12]$/.test(text)).length, there.signsOf(2), there.alarms(rig.now).length > 0]).toEqual([2, expect.arrayContaining(['bookmark-simple']), true])
    expect(there.trials.map(({ path }) => path)).toEqual(session.trials.map(({ path }) => path))
    expect(there.track).toEqual({ position: null, speed: [], rewards: [] })
  })

  it.each([
    ['that ended by itself', { endedBy: 'window' }], ['whose backend was shut down', { endedBy: undefined }], ['whose valve may be open', { valve: { available: true, mayBeOpen: true } }], ['before its first trial', {}]
  ])('%s', (_, more) => {
    const rig = windowRig()
    rig.begin()
    rig.pass(3)
    ends(rig, more)
    expect(said(sent(rig.session), rig.now)).toEqual(said(rig.session, rig.now))
  })

  it('of which the first events are gone', () => {
    const rig = windowRig()
    rig.begin()
    rig.does('mark')
    rig.endTrial(9)
    rig.endTrial(9)
    rig.store = { ...rig.store, events: rig.store.events.slice(0, 2) }
    ends(rig)
    // The operator's step is not among them any more, and is counted all the same
    expect([rig.session.handed.length, said(sent(rig.session), rig.now)]).toEqual([1, said(rig.session, rig.now)])
  })
})

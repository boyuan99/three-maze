// How things stand, in words (src/console/voice.ts): the voice line, the facts, the title of the window and the verdict,
// for every state of a session and everything that can be wrong with it, also with what a status may leave out.
import { beforeEach, describe, expect, it } from 'vitest'
import { linesOf } from '../../../src/console/events.ts'
import { pastOf } from '../../../src/console/past.ts'
import { warningOf } from '../../../src/console/alarmWords.ts'
import { alarmsOf, canBeSmall, clockWords, nextOf, partsOf, restFacts, signOf, startFacts, sumFacts, titleOf, verdictOf, voiceOf, worstOf } from '../../../src/console/voice.ts'
import type { Chosen, WindowState } from '../../../src/console/voice.ts'
import { timeOf } from '../../../src/console/words.ts'
import { START, windowRig } from './windowRig.ts'
import type { WindowRig } from './windowRig.ts'

let rig: WindowRig
beforeEach(() => {
  rig = windowRig()
  rig.begin()
})
const voice = () => { const { tone, text, why = '' } = rig.voice; return why ? `${tone}: ${text}. ${why}` : `${tone}: ${text}` }
const ids = () => rig.alarms.map(({ id }) => id)
const stuck = () => ({ dataBytes: rig.store.status!.dataBytes })
const seen = () => { rig.page.known = { ...rig.page.known, [rig.voice.id!]: rig.alarms.find(({ id }) => id === rig.voice.id)!.level } }
const VALVE = { available: true, mayBeOpen: true }
const NO_CARD = { available: false, reason: 'Device identifier is invalid.\nDevice Specified: Dev1\n\nStatus Code: -200220' }
const BLACK = { text: 'The stimulus has lost its picture: it is black, while trials and water go on', code: 'PICTURE_LOST' }
const RATE = (hz: number, display = 60) => [
  `Frames run at ${hz.toFixed(1)} Hz, not 60 Hz: VR gain is ${(hz / 60).toFixed(3)}x`,
  ...(display === hz ? [] : [`Frames run at ${hz.toFixed(1)} Hz but the display refreshes at ${display} Hz: make sure the rendering GPU drives the primary display and no monitor is asleep`])
]

describe('a session that runs', () => {
  it('is good, and rests on five parts', () => {
    rig.pass(8, { window: { fps: 60 } })
    expect([voice(), signOf(rig.voice), rig.title]).toEqual(['good: Running', 'check-circle', 'Running 0:10 - three-maze'])
    expect(rig.facts).toEqual(['Stimulus 60 frames/s', 'Ball 20 samples/s', 'Water ready', 'Data 0.01 MB', 'Backend connected'])
    // For how long nobody can say after the clock was set back: 0:00 would mean that it has just begun
    rig.now -= 3_600_000
    expect(titleOf(rig.state, rig.voice, rig.now)).toBe('Running - three-maze')
  })

  it('invents nothing that the status leaves out', () => {
    rig.begin({
      trials: null, rewards: null, waterMs: null, port: null, valve: { available: false }, dataFile: undefined, dataBytes: undefined,
      samples: { count: 0, perSecond: 0, ageMs: null }, window: { ageMs: null }
    })
    expect(voice()).toBe('good: Running')
    expect(rig.facts).toEqual(['Stimulus not measured yet', 'Ball no sample yet', 'Water not known', 'Data no file yet', 'Backend connected'])
    rig.page.asking = 'button'
    expect(voice()).toBe('plain: End this session?. The stimulus closes.')
    rig.page.asking = ''
    rig.pass(4, { samples: { count: 0, perSecond: 0, ageMs: null }, dataBytes: undefined })
    expect(voice()).toBe('bad: No samples for 6 s. The ball no longer moves the animal. Check the USB cable and the Teensy.')
  })

  it('is asked whether it shall end, with what comes of it', () => {
    rig.pass(5)
    rig.page.asking = 'button'
    expect(voice()).toBe('plain: End this session?. 0 trials are in the data file. The stimulus closes and COM3 is released.')
    expect([rig.voice.asks, signOf(rig.voice), rig.title]).toEqual([true, '', 'End this session - three-maze'])
    rig.endTrial(3)
    Object.assign(rig.page, { asking: 'window', note: ' Spout blocked ' })
    expect(rig.voice.why).toBe('1 trial is in the data file. The note is kept, too. The stimulus closes, COM3 is released, then this window closes.')
    rig.silence(4)
    expect([rig.voice.tone, rig.voice.why]).toEqual([
      'bad', '1 trial is in the data file. The note is kept, too. The stimulus closes, then this window closes. Whether the valve shuts and COM3 is released nobody can say without the backend.'
    ])
    rig.begin({ rehearsal: true, trials: null })
    Object.assign(rig.page, { asking: 'button', note: null })
    expect(voice()).toBe('plain: End this rehearsal?. What was recorded is in the data file. The stimulus closes.')
    // Of what has neither valve nor port nobody asks what becomes of them
    for (const change of [{ rehearsal: true as const }, { valve: { available: false }, port: null }]) {
      rig.begin(change)
      rig.silence(4)
      expect(rig.voice.why).toBe('0 trials are in the data file. The stimulus closes.')
    }
  })

  it('is ending, also if another window has ended it', () => {
    rig.page.closing = {}
    expect([voice(), rig.title]).toEqual(['plain: Ending. The valve, the port and the file are being closed.', 'Ending - three-maze'])
    rig.silence(3)
    expect(rig.voice.why).toBe('The stimulus is being closed. The backend does not answer.')
    rig.begin({ rehearsal: true })
    expect(rig.voice.why).toBe('The file is being closed.')
    rig.page.closing = null
    rig.begin()
    rig.pass(1, { steps: [], window: { connected: false } })
    expect([rig.voice.text, ids(), rig.title]).toEqual(['Ending', [], 'Ending - three-maze'])
  })
})

it('what the page does not tell is not taken for a trouble', () => {
  rig.pass(5)
  expect([alarmsOf({ session: rig.session }, rig.now), alarmsOf({ session: null }, rig.now), partsOf({ session: null }, [], rig.now)]).toEqual([[], [], []])
})

describe('what is wrong', () => {
  it('with the ball: no samples, and the port that has gone', () => {
    rig.pass(5)
    const at = timeOf(rig.now)
    for (let s = 1; s < 4; s++) rig.pass(1, { samples: { ageMs: 1000 * s }, window: { ageMs: 1000 * s }, ...stuck() })
    expect(voice()).toBe('bad: No samples for 3 s. The ball no longer moves the animal. Check the USB cable and the Teensy on COM3.')
    expect([rig.facts[0], rig.title, signOf(rig.voice)]).toEqual([`Ball no samples since ${at} (bad)`, 'No samples for 3 s - three-maze', 'warning-octagon'])
    rig.happens('warning', { text: "Serial read error: ClearCommError failed (PermissionError(13, 'x', None, 22))" })
    expect(rig.voice.why).toBe('The ball no longer moves the animal. COM3 is gone. Put its cable in, then end the session and start again.')
    expect(ids()).toEqual(['samples'])
    rig.pass(600, { samples: { ageMs: 600_000 }, ...stuck() })
    expect(ids()).toEqual(['samples'])
    rig.pass(1, { samples: { ageMs: 601_000 }, port: null }) // an experiment need not name it
    expect(rig.voice.why).toBe('The ball no longer moves the animal. Its port is gone. Put its cable in, then end the session and start again.')
  })

  it('takes no other warning, and none of long ago, for the port that has gone', () => {
    const LOST = "Serial read error: ClearCommError failed (PermissionError(13, 'x', None, 22))"
    rig.pass(5)
    rig.happens('warning', { text: LOST })
    rig.pass(20)
    rig.happens('warning', { text: 'Bottle low' })
    rig.pass(2, { samples: { ageMs: 2000 } })
    expect(rig.voice.why).toBe('The ball no longer moves the animal. Check the USB cable and the Teensy on COM3.')
    // It is told by itself where no gap in the samples was near it, before or after, nor a stimulus that stood still
    expect(ids().filter(id => id.startsWith('told'))).toEqual(['told Bottle low', expect.stringContaining('Serial read error')])
    rig.begin()
    rig.pass(5)
    rig.gap(2)
    rig.pass(10)
    rig.happens('warning', { text: LOST })
    rig.pass(4)
    expect(ids()).toEqual(['samples back', expect.stringContaining('Serial read error')])
    rig.begin()
    rig.pass(5)
    rig.happens('warning', { text: LOST })
    for (let s = 1; s < 5; s++) rig.pass(1, { window: { ageMs: 1000 * s } })
    expect(ids()).toEqual(['window', expect.stringContaining('Serial read error')])
  })

  it('does not tell the port that has gone twice, also in the second before the samples are missed', () => {
    rig.pass(5)
    rig.happens('warning', { text: "Serial read error: ClearCommError failed (PermissionError(13, 'x', None, 22))" })
    expect(ids()).toEqual([])
    rig.happens('warning', { text: "Serial read error: 'utf-8' codec can't decode byte 0xff in position 0: invalid start byte" })
    expect(rig.voice.text).toBe('Serial read error')
    rig.pass(5) // the samples went on all the same
    expect(rig.alarms).toHaveLength(2)
  })

  it('with the stimulus: closed, frozen', () => {
    rig.pass(5)
    rig.pass(1, { window: { connected: false, ageMs: 900 } })
    expect(voice()).toBe('bad: The stimulus window is closed. The animal sees no maze, and no trial can end. End the session and start again.')
    expect(rig.facts[0]).toBe('Stimulus window closed (bad)')
    rig.pass(1, { window: { connected: true } })
    const at = timeOf(rig.now)
    for (let s = 1; s < 4; s++) rig.pass(1, { window: { ageMs: 1000 * s }, ...stuck() })
    expect(voice()).toBe('bad: Stimulus frozen for 3 s. The animal sees the last picture, and no trial can end. End the session and start again.')
    expect(rig.facts[0]).toBe(`Stimulus frozen since ${at} (bad)`)
    rig.pass(1, { window: { connected: false, ageMs: 4000 } })
    expect(ids()).toEqual(['closed'])
  })

  it('with the picture of the stimulus, which has gone: it is black, and the animal runs on', () => {
    const lose = () => rig.happens('warning', BLACK), at = rig.now
    lose()
    rig.pass(2, { window: { picture: 'lost' } })
    expect(voice()).toBe('bad: The stimulus is black. Its window has lost its picture, while trials and water go on. If it stays black, end the session and start again.')
    expect([rig.facts[0], ids()]).toEqual([`Stimulus black since ${timeOf(at)} (bad)`, ['picture']])
    rig.pass(1, { frozen: true, window: { picture: 'lost' }, valve: VALVE })
    expect(ids().slice(0, 2)).toEqual(['valve-open', 'picture'])
    // It has drawn one again. That it was gone stays until somebody has seen it
    rig.pass(2, { frozen: false, window: { picture: 'shown' }, valve: { available: true } })
    expect(voice()).toBe(`warned: The stimulus is back. It was black for 4 s at ${timeOf(at)}, and trials went on meanwhile.`)
    seen()
    expect(rig.voice.text).toBe('Running')
    const again = rig.now
    lose()
    rig.pass(1, { window: { picture: 'lost' } })
    rig.pass(1, { window: { picture: 'shown' } })
    expect(rig.voice.why).toBe(`It was black twice, last for 2 s at ${timeOf(again)}, and trials went on meanwhile.`)
    // Of a window that is closed there is no picture to lose
    rig.pass(1, { window: { picture: 'lost', connected: false } })
    expect(ids()).toEqual(['closed'])
    rig.begin({ rehearsal: true, window: { picture: 'lost' } })
    expect([rig.voice.why, rig.facts[0]]).toEqual(['Its window has lost its picture, while trials go on. If it stays black, end the rehearsal and start again.', `Stimulus black since ${timeOf(rig.now)} (bad)`])
  })

  it('with the data: the file does not grow', () => {
    rig.pass(5)
    const at = timeOf(rig.now)
    rig.pass(21, stuck())
    expect(voice()).toBe('bad: No data written for 21 s. Is the disk full, or D: gone? What is not written is lost.')
    expect(rig.facts[0]).toBe(`Data not growing since ${at} (bad)`)
    // Whoever is asked now shall not believe that all of it is there
    rig.page.asking = 'button'
    expect(rig.voice.why).toBe(`What was written until ${at} is in the data file. The stimulus closes and COM3 is released.`)
  })

  it('with the data: the backend says at once that the disk is full, and the page before the file has stood still for long', () => {
    rig.pass(5)
    for (const text of ['Error in the backend: [Errno 28] No space left on device', "The operator's steps cannot be written: [Errno 28] No space left on device"]) {
      rig.pass(1, stuck())
      rig.happens('warning', { text })
    }
    const FULL = 'bad: The disk is full. What is not written is lost, and no trial can end. Make room on D:.'
    expect([voice(), rig.facts[0], ids()]).toEqual([FULL, `Data disk full since ${timeOf(rig.now)} (bad)`, ['data']])
    rig.pass(21, stuck())
    expect([voice(), ids()]).toEqual([FULL, ['data']])
    rig.happens('warning', { text: 'Bottle low' }) // which it does not hide
    expect(ids()).toEqual(['data', 'told Bottle low'])
    rig.pass(1, { dataFile: '\\\\nas\\mice\\x.txt', ...stuck() })
    expect(rig.voice.why).toBe('What is not written is lost, and no trial can end. Make room on its disk.')
    // With room again the file goes on, and what was said of it stays until somebody has seen it
    rig.pass(1)
    expect(ids()).toEqual(['data back', 'told Bottle low', expect.stringMatching(/^told The operator's steps/), expect.stringMatching(/^told Error in the backend/)])
    rig.pass(21, stuck())
    expect(rig.voice.why).toBe('Is the disk full, or the folder gone? What is not written is lost.')
    // An experiment without a file of its own has none that could end
    rig.begin({ dataFile: undefined, dataBytes: undefined })
    rig.happens('warning', { text: 'Cannot write to C:/notes.csv: [Errno 28] No space left on device' })
    expect(ids()).toEqual([expect.stringMatching(/^told Cannot write/)])
  })

  it('with the backend: nothing is heard, and all that stands there is old', () => {
    rig.pass(8, { window: { fps: 60 } })
    const at = timeOf(rig.now)
    rig.silence(5)
    expect(voice()).toBe('bad: No news for 5 s. What stands here is old. If the backend does not come back, shut off the water by hand, then end the session.')
    expect(rig.facts).toEqual([`Backend last heard at ${at} (bad)`, 'Stimulus 60 frames/s (old)', 'Ball 20 samples/s (old)', 'Water ready (old)', 'Data 0.01 MB (old)'])
    expect(rig.title).toBe('No news for 5 s - three-maze')
    const END = 'What stands here is old. If the backend does not come back, end the session.'
    rig.watch.water('shut', rig.now) // which needs to be done once
    expect(rig.voice.why).toBe(END)
    rig.watch.water('on', rig.now)
    for (const [change, words, water] of [[{ rehearsal: true }, END.replace('session', 'rehearsal'), 'shut'], [{ valve: { available: false } }, END, 'not known'], [{ valve: NO_CARD }, END, 'none']] as const) {
      rig.begin(change)
      rig.silence(4)
      expect([rig.voice.why, rig.facts[3]]).toEqual([words, `Water ${water} (old)`])
    }
  })

  it('with the rate of the stimulus: yellow over 1 %, red over 10 %, and what helps', () => {
    const at = (fps: number, warnings: string[]) => { rig.pass(1, { window: { fps, warnings } }); return `${voice()} [${rig.alarms.find(({ id }) => id === 'gain')?.level}] ${rig.facts[0]}` }
    expect(at(56.5, RATE(56.5))).toBe('warned: Stimulus too slow. The maze moves 6 % too slowly. Close other programs, wake every screen. [3] Stimulus 56.5 frames/s (warned)')
    expect(at(31, RATE(31))).toBe('bad: Stimulus too slow. The maze moves 48 % too slowly. Close other programs, or end the session. [24] Stimulus 31 frames/s (bad)')
    expect(at(120, RATE(120, 120)))
      .toBe('bad: Stimulus too fast. The maze moves 100 % too fast. Its screen does not run at 60 Hz: set that in Windows, or end the session. [50] Stimulus 120 frames/s (bad)')
    expect(at(60, [])).toMatch(/^warned: Stimulus right again\. .* \[undefined\] Stimulus 60 frames\/s$/)
    rig.begin()
    // A screen of 59 Hz is a little off for good, which can wait for the end of the session. Frames that are left out are not the screen's
    expect(at(59, RATE(59, 59))).toMatch(/^warned: Stimulus too slow\. The maze moves 2 % too slowly\. Its screen does not run at 60 Hz: set that in Windows\. /)
    expect(at(54.5, ['30 of 330 frames were dropped: VR gain is 0.909x'])).toMatch(/too slowly\. Close other programs, wake every screen\. /)
    // One count that is wrong is a hitch
    rig.begin()
    rig.pass(5, { window: { fps: 54 } })
    expect([ids(), rig.facts[0]]).toEqual([[], 'Stimulus 54 frames/s'])
  })

  it('with the clock of the stimulus, though the rate is right: each of its warnings once', () => {
    const [, asleep] = RATE(59.9, 75), other = 'Stimulus display (60 Hz) is not the primary display (120 Hz); frames are paced by the primary display'
    for (const text of [asleep, other]) rig.happens('warning', { text })
    rig.pass(1, { window: { warnings: [asleep!, other] } })
    expect([ids().length, rig.facts[0]]).toEqual([2, 'Stimulus its clock warns (warned)'])
    rig.pass(1, { window: { fps: 60, warnings: [asleep!, other] } })
    expect(voice()).toBe(`warned: Stimulus clock. ${asleep}`)
    expect(rig.facts[0]).toBe('Stimulus 60 frames/s, clock warns (warned)')
    seen()
    expect(voice()).toBe(`warned: Stimulus clock. ${other}`)
    seen()
    expect(voice()).toBe('good: Running')
    // It says it again with other figures
    rig.pass(1, { window: { fps: 60.1, warnings: [asleep!.replace('59.9', '60.1'), other] } })
    expect(voice()).toBe('good: Running')
  })

  it('with late frames is news for a minute, and only a fact', () => {
    rig.pass(8, { window: { fps: 60 } })
    rig.pass(5, { window: { fps: 59.6, lateFrames: 2 } })
    expect([voice(), rig.facts[0]]).toEqual(['good: Running', 'Stimulus 59.6 frames/s, 2 late (warned)'])
    rig.pass(54, { window: { fps: 60, lateFrames: 2 } })
    expect(rig.facts[0]).toBe('Stimulus 60 frames/s, 2 late (warned)')
    rig.pass(6, { window: { fps: 60, lateFrames: 2 } })
    expect(rig.facts[0]).toBe('Stimulus 60 frames/s')
  })

  it('with the water: no valve answers, or somebody has shut it off', () => {
    rig.pass(1, { valve: NO_CARD })
    const WITHOUT = 'warned: Running without water. Trials are counted and recorded, but nothing is given. The card'
    expect(voice()).toBe(`${WITHOUT} Dev1 does not answer: is it plugged in and switched on? The card is looked for only at a start.`)
    expect([rig.facts[0], rig.title]).toEqual(['Water no valve (warned)', 'Running 0:03, no water - three-maze'])
    rig.pass(1, { valve: { available: false, reason: 'It is Monday' } })
    expect(voice()).toBe(`${WITHOUT} is looked for only at a start.`)
    rig.begin()
    rig.watch.water('shut', rig.now)
    const at = timeOf(rig.now, false)
    expect(voice()).toBe(`warned: Running without water. Somebody has shut it off by hand at ${at}, because the valve may be open.`)
    expect([rig.facts[0], rig.voice.act]).toEqual([`Water shut off at ${at} (warned)`, { label: 'I have turned it on again', run: 'water-on' }])
  })

  it('with the water: the card does not take the pulse of a trial, or the experiment cannot say how long it shall be', () => {
    const NO_DEVICE = 'Water delivery error: Device identifier is invalid.\nDevice Specified: Dev1\n\nStatus Code: -200220'
    const fails = (text: string | null) => { if (text) { rig.happens('warning', { text }); rig.happens('warning', { text: 'Water delivery failed' }) } rig.endTrial(5, { rewarded: false }) }
    rig.endTrial(5)
    fails(NO_DEVICE)
    expect(voice()).toBe('warned: Rewards fail. That of trial 2 did not work. The card Dev1 does not answer: is it plugged in and switched on?')
    expect([rig.facts[0], rig.title]).toEqual(['Water failed in trial 2 (warned)', expect.stringMatching(/^Running 0:1\d, rewards fail - three-maze$/)])
    // Seen or not, somebody has to come if the next one fails as well. The backend does not say the same again within 10 s
    seen()
    fails(null)
    expect(voice()).toBe('bad: Rewards fail. That of trial 2 did not work, and none has since. The card Dev1 does not answer: is it plugged in and switched on? End the session and start again.')
    // Water by hand says that the card works, and not the task
    rig.does('reward')
    expect(rig.voice.tone).toBe('bad')
    rig.endTrial(5)
    expect([voice(), rig.facts[1]]).toEqual(['good: Running', 'Ball 20 samples/s']) // somebody has seen that it began
    fails("Water delivery error: name 'dose' is not defined")
    expect(voice()).toBe("warned: Rewards fail. That of trial 5 did not work. Name 'dose' is not defined.")
    fails(null)
    rig.endTrial(5)
    expect([voice(), rig.facts.find(fact => fact.startsWith('Water'))]).toEqual(['warned: Rewards work again. No reward worked from trial 5 to 6.', 'Water ready'])
    seen()
    expect(voice()).toBe('good: Running')
    fails(NO_DEVICE)
    rig.endTrial(5)
    expect(rig.voice.why).toBe('The reward of trial 8 failed.')
    // Whoever has shut off the water knows that none comes, and has to be able to say that it is on again
    fails(NO_DEVICE)
    fails(null)
    rig.watch.water('shut', rig.now)
    expect([rig.voice.text, rig.voice.act?.run, ids()]).toEqual(['Running without water', 'water-on', ['shut']])
  })

  it('with the picture: this window covers it, or, which is worse, it is minimised', () => {
    const act = { label: 'Show the stimulus', run: 'show-stimulus', kind: 'primary', keys: 'Ctrl+Enter', tip: 'Alt Tab does the same, and brings this window back' }
    rig.watch.cover(true, rig.now, 'covered')
    expect(voice()).toBe('warned: Stimulus covered. A window of three-maze lies over it, and the animal sees that.')
    expect([rig.facts[0], rig.voice.act]).toEqual(['Stimulus covered (warned)', act])
    rig.watch.cover(true, rig.now, 'minimised')
    expect(voice()).toBe('bad: Stimulus minimised. The animal does not see it, and the ball hardly moves the animal: a minimised window draws one frame a second or none.')
    expect([rig.facts[0], rig.voice.act, ids()]).toEqual(['Stimulus minimised (bad)', act, ['minimised']])
    // One that draws none stands still, and what helps is to show it, not to end the session
    for (let s = 1; s < 5; s++) rig.pass(1, { window: { ageMs: 1000 * s } })
    expect([rig.voice.text, ids()]).toEqual(['Stimulus minimised', ['minimised', 'window']])
    rig.watch.cover(false, rig.now, null)
    rig.pass(1)
    expect(ids()).toEqual(['window back'])
  })
})

describe('the valve that may be open', () => {
  const OPEN = 'bad: The valve may be open. Shut off the water by hand now. The backend could not close the valve.'
  it('stands before everything else, in a pause and a rehearsal, while it ends, and on a silent backend', () => {
    rig.pass(30, { valve: VALVE, frozen: true, samples: { ageMs: 5000 }, ...stuck() })
    expect([voice(), ids().slice(0, 2), rig.title]).toEqual([OPEN, ['valve-open', 'samples'], 'The valve may be open - three-maze'])
    expect(rig.facts.slice(0, 2)).toEqual(['Water may be open (bad)', expect.stringMatching(/^Ball no samples since/)])
    rig.page.closing = {}
    expect(voice()).toBe(OPEN)
    rig.page.closing = null
    // A question that somebody has left open does not hide it
    rig.page.asking = 'button'
    expect(voice()).toMatch(/^bad: End this session\?\. The valve may be open: shut off the water by hand now\. 0 trials are in the data file\./)
    rig.page.asking = ''
    expect(rig.voice.act!.tip).toBe('It is written into the record. The alarm stays small until you turn it on again')
    rig.silence(4)
    rig.store = { ...rig.store, whyNot: { note: 'There is no news of the session' } }
    expect([voice(), ids()]).toEqual([OPEN, ['valve-open', 'news']])
    expect(rig.voice.act!.tip).toBe('The alarm stays small until you turn it on again')
  })

  it('cannot be made small, and does not go by itself', () => {
    rig.pass(1, { valve: VALVE })
    expect(canBeSmall(rig.state, rig.voice)).toBe(false)
    rig.page.known = { 'valve-open': 99 }
    rig.pass(3600)
    expect(voice()).toBe(OPEN)
    expect(rig.voice.act).toMatchObject({ label: 'I have shut off the water', run: 'water-shut' })
    rig.watch.water('shut', rig.now)
    const at = timeOf(rig.now, false)
    expect(voice()).toBe(`warned: Running without water. Somebody has shut it off by hand at ${at}, because the valve may be open.`)
    rig.watch.water('on', rig.now)
    expect(voice()).toBe(OPEN)
    // With the card plugged in again the valve closes after the next pulse, and the animal can have its water
    rig.watch.water('shut', rig.now)
    rig.pass(120, { valve: { available: true } })
    expect(voice()).toMatch(new RegExp(`^warned: Running without water\\. Somebody has shut it off by hand at ${at}\\. The backend could close the valve at \\d\\d:\\d\\d: turn the water on again\\.$`))
    expect(rig.voice.act?.run).toBe('water-on')
  })

  it('stands after the end, at rest, over a failed start and the start of the next session', () => {
    rig.pass(1, { valve: VALVE })
    rig.say({ state: 'ended', endedAt: rig.now })
    expect(voice()).toBe('bad: The valve may be open. Shut off the water by hand now. The session is over, but the valve could not be closed.')
    expect(verdictOf(rig.session)).toEqual({
      tone: 'bad', id: 'valve-open', text: 'The valve may be open', why: 'Shut off the water by hand now. The session is over, but the valve could not be closed.',
      mark: 'valve may be open', act: { label: 'I have shut off the water', run: 'water-shut' }
    })
    expect(verdictOf(rig.session, rig.now)?.text).not.toBe('The valve may be open') // it is shut off now
    const LAST = 'bad: The valve may be open. Shut off the water by hand now. The last session could not close the valve.'
    const at = (state: Partial<WindowState>) => {
      const all = { ...rig.state, ...state }, said = voiceOf(all, alarmsOf(all, rig.now), rig.now)
      return [`${said.tone}: ${said.text}. ${said.why}`, titleOf(all, said, rig.now)]
    }
    expect(at({ session: null })).toEqual([LAST, 'The valve may be open - three-maze'])
    rig.begin({}, false)
    expect(voice()).toBe(LAST)
    rig.say({ state: 'failed', error: 'x', endedAt: rig.now })
    expect(voice()).toBe(LAST)
    rig.begin()
    expect([voice(), rig.facts[0]]).toEqual([LAST, 'Water may be open (bad)'])
    rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'window' })
    rig.watch.water('shut', rig.now)
    expect(rig.voice.text).toBe('Ended by itself at 21:30')
  })
})

describe('what is over', () => {
  it('stays yellow until somebody has seen it, and is large again when it comes once more', () => {
    rig.pass(5)
    const at = timeOf(rig.now)
    rig.gap(3)
    expect(voice()).toBe(`warned: Samples are back. None came for 3 s at ${at}. Look at the cable of the ball.`)
    expect(rig.title).toMatch(/^Running 0:\d\d, samples are back - three-maze$/)
    rig.pass(600)
    expect([rig.voice.text, rig.facts[0], canBeSmall(rig.state, rig.voice)]).toEqual(['Samples are back', 'Ball 20 samples/s, 1 gap (warned)', true])
    seen()
    expect([voice(), rig.facts[1]]).toEqual(['good: Running', 'Ball 20 samples/s, 1 gap'])
    const again = timeOf(rig.now)
    rig.gap(2)
    expect(voice()).toBe(`warned: Samples are back. 2 gaps so far, the last of 2 s at ${again}. Look at the cable of the ball.`)
    rig.pass(1, { samples: { ageMs: 2000 } })
    expect([rig.voice.text, ids()]).toEqual(['No samples for 2 s', ['samples']])
  })

  it('is told of each part', () => {
    rig.pass(5)
    const stopped = timeOf(rig.now)
    for (let s = 1; s < 5; s++) rig.pass(1, { window: { ageMs: 1000 * s } })
    rig.pass(1)
    expect(voice()).toBe(`warned: The stimulus is back. It stood still for 5 s at ${stopped}, and no trial could end.`)
    seen()
    const still = timeOf(rig.now)
    rig.pass(25, stuck())
    rig.pass(1)
    expect(voice()).toBe(`warned: Data is written again. The file did not grow for 26 s from ${still} on.`)
    seen()
    const gone = timeOf(rig.now)
    rig.silence(9)
    rig.pass(1)
    expect(voice()).toBe(`warned: The backend is back. Nothing was heard of it for 10 s at ${gone}.`)
    expect(rig.facts).toEqual(['Stimulus not measured yet', 'Ball 20 samples/s', 'Water ready', expect.stringMatching(/^Data 0\.\d\d MB$/), 'Backend connected'])
    rig.begin({ rehearsal: true })
    rig.gap(3)
    expect(rig.voice.why).toMatch(/^None came for 3 s at \d\d:\d\d:\d\d\.$/) // no cable is in it
  })
})

it('of a stimulus that has spoilt the data for a while a line stays until somebody has seen it', () => {
  const rates = (seconds: number, fps: number) => rig.pass(seconds, { window: { fps, ...fps === 60 ? { warnings: [] } : { warnings: RATE(fps) } } })
  rig.pass(5)
  rates(8, 56.5) // which spoils nothing
  rates(5, 60)
  expect(voice()).toBe('good: Running')
  const at = timeOf(rig.now + 1000), WORDS = `warned: Stimulus right again. The maze moved 50 % too slowly for 20 s from ${at} on. The data of that time are spoilt.`
  rates(20, 30)
  expect(voice()).toMatch(/^bad: Stimulus too slow/)
  rates(1, 60)
  expect([voice(), rig.facts[0], canBeSmall(rig.state, rig.voice)]).toEqual([WORDS, 'Stimulus 60 frames/s', true])
  rates(1, 56.5)
  expect(ids()).toEqual(['gain', 'gain back'])
  rates(1, 60)
  seen()
  expect(voice()).toBe('good: Running')
  rates(3, 30)
  expect(ids()).toEqual(['gain'])
  rates(1, 60)
  expect(rig.voice.text).toBe('Stimulus right again')
})

describe('a warning that somebody has seen', () => {
  it('is told by the facts alone, until it gets worse', () => {
    const at = (fps: number) => { rig.pass(1, { window: { fps, warnings: RATE(fps) } }); return [rig.voice.text, rig.facts[0]] }
    at(56.5)
    seen()
    expect(at(56.5)).toEqual(['Running', 'Stimulus 56.5 frames/s (warned)'])
    expect(rig.title).toMatch(/^Running 0:0\d - three-maze$/)
    expect(at(57)[0]).toBe('Running')
    expect(at(55)[0]).toBe('Stimulus too slow')
    seen()
    expect(at(31)[0]).toBe('Stimulus too slow')
    expect(canBeSmall(rig.state, rig.voice)).toBe(false)
  })

  it('makes room for the next one, and a red one stands before all yellow ones', () => {
    rig.watch.cover(true, rig.now)
    rig.pass(1, { valve: NO_CARD, window: { fps: 56.5, warnings: RATE(56.5) } })
    // That the animal does not see the maze is worse than a maze that is a little too slow
    expect(ids()).toEqual(['covered', 'gain', 'valve'])
    expect(worstOf(rig.alarms, {})!.id).toBe('covered')
    expect(worstOf(rig.alarms, { covered: 0, gain: 3 })!.id).toBe('valve')
    expect(worstOf(rig.alarms, { gain: 3, valve: 0, covered: 0 })).toBeNull()
    rig.pass(3, { valve: NO_CARD, samples: { ageMs: 3000 }, window: { fps: 56.5, warnings: RATE(56.5) } })
    expect(rig.voice.id).toBe('samples')
    rig.pass(1, { valve: NO_CARD, window: { fps: 31, warnings: RATE(31) } })
    expect(ids()).toEqual(['gain', 'covered', 'valve', 'samples back'])
  })

  it('cannot be one with a button of its own', () => {
    rig.watch.cover(true, rig.now)
    expect(canBeSmall(rig.state, rig.voice)).toBe(false)
  })
})

describe('what the experiment or the backend warns of', () => {
  it('has its first words for a title, and when it was told', () => {
    rig.pass(5)
    const at = (text: string) => { rig.happens('warning', { text }, 106); return voice().replace(timeOf(rig.now), 'TIME') }
    expect(at('The water bottle is nearly empty: about 3 ml are left')).toBe('warned: The water bottle is nearly empty. About 3 ml are left. Told at TIME, in trial 106.')
    expect(at('Cue lamp broken.')).toBe('warned: Cue lamp broken. Told at TIME, in trial 106.')
    expect(at('The experiment has found something odd in the calibration of this ball'))
      .toBe('warned: A warning at 21:30. The experiment has found something odd in the calibration of this ball. Told at TIME, in trial 106.')
    expect(at('Error in the backend: [Errno 28] No space left\non device')).toBe('warned: Error in the backend. [Errno 28] No space left on device. Told at TIME, in trial 106.')
    expect(at('The spout is dry, or it is clogged. Look at it!')).toBe('warned: The spout is dry. Or it is clogged. Look at it! Told at TIME, in trial 106.')
  })

  it('is found among thousands at once: the page looks at them with each event', () => {
    rig.store = { ...rig.store, events: Array.from({ length: 20_000 }, (_, n) => ({ t: rig.now, kind: 'warning', trial: 1, text: `Lick after ${n} ms` })) }
    const { state } = rig, from = performance.now()
    expect(alarmsOf(state, rig.now)).toMatchObject([{ text: 'Lick after 0 ms', level: 20_000 }])
    expect(performance.now() - from).toBeLessThan(150) // ms
  })

  it('says once what to do, also if its sentence ends with that', () => {
    rig.happens('warning', { ...warningOf({ source: 'runtime', code: 'falls_on', reason: 'the agent has been falling for 2 s' }) })
    expect(rig.voice.why).toMatch(/^The animal falls on and on: it has run off an open edge of the maze\. Put it back to the start\. Told at /)
  })

  it('has a title also without words', () => {
    rig.pass(5)
    rig.happens('warning', { text: '' })
    expect([rig.voice.text, linesOf(rig.session, rig.now)[0]!.text]).toEqual(['A warning without words', 'A warning without words'])
  })

  it('stays until somebody has seen it, and is one alarm however often it comes', () => {
    rig.pass(5)
    rig.happens('warning', { text: 'Bottle low: 3 ml left' })
    rig.pass(600)
    rig.happens('warning', { text: 'Bottle low: 2.5 ml left' })
    expect(rig.alarms).toHaveLength(1)
    expect(voice()).toBe(`warned: Bottle low: 2.5 ml left. Told twice, last at ${timeOf(rig.now)}, in trial 1.`)
    seen()
    expect(voice()).toBe('good: Running')
    rig.happens('warning', { text: 'Bottle low: 2 ml left' })
    expect(rig.voice.why).toMatch(/^Told 3 times/)
    for (const byte of ['0xff', '0x8a']) rig.happens('warning', { text: `Serial read error: 'utf-8' codec can't decode byte ${byte} in position 12: invalid start byte` })
    expect(rig.alarms).toHaveLength(2)
  })

  it('is not told twice: what a fact or another alarm says already', () => {
    for (const text of [
      'DAQ not available: Device identifier is invalid', 'DAQ not available for water delivery', 'Water delivery failed', 'The valve could not be closed: it may still be open!',
      RATE(56.5)[0], '3 of 303 frames were dropped: VR gain is 0.990x'
    ]) {
      rig.happens('warning', { text, code: 'x' })
    }
    expect(rig.alarms).toEqual([])
  })
})

describe('a pause and a rehearsal', () => {
  it('say so, and what is wrong behind it', () => {
    rig.pass(4)
    rig.does('freeze', { on: true })
    rig.pass(42, { frozen: true })
    expect([voice(), signOf(rig.voice), rig.title]).toEqual(['paused: Paused for 42 s. The ball does not move the animal. Recording goes on.', 'pause-fill', 'Paused for 42 s - three-maze'])
    rig.pass(1, { frozen: true, valve: NO_CARD })
    expect(voice()).toMatch(/^warned: Paused, no water\. For 43 s\. Trials are counted/)
    rig.pass(1, { frozen: true, samples: { ageMs: 4000 } })
    expect(rig.voice.text).toBe('No samples for 4 s')
  })

  it('that began before this window was opened has no length', () => {
    rig.store = { ...rig.store, events: [] }
    rig.pass(1, { frozen: true })
    expect(rig.voice.text).toBe('Paused')
    rig.pass(1, { frozen: true, valve: NO_CARD })
    expect(rig.voice.why).toMatch(/^Trials are counted and recorded/)
  })

  it('of a rehearsal is yellow, and says what it does not do', () => {
    rig.begin({ rehearsal: true, driver: 'walker' })
    rig.pass(5, { window: { fps: 60 } })
    expect(voice()).toBe('warned: Rehearsal. The walker moves the animal. The valve stays shut, no port is open, and nothing counts as data.')
    expect([signOf(rig.voice), rig.title, canBeSmall(rig.state, rig.voice)]).toEqual(['person-simple-walk', 'Rehearsal 0:07 - three-maze', false])
    expect(rig.facts.slice(1, 3)).toEqual(['Ball walker', 'Water shut'])
    rig.pass(1, { driver: null }) // no key is held
    expect([rig.voice.why, rig.facts[1]]).toEqual([expect.stringMatching(/^The arrow keys move the animal\./), 'Ball keys'])
    rig.pass(1, { window: { fps: 56.5, warnings: RATE(56.5) } })
    expect([rig.voice.text, rig.title]).toEqual(['Rehearsal, stimulus too slow', 'Rehearsal 0:09, stimulus too slow - three-maze'])
    rig.pass(3, { samples: { ageMs: 3000 } })
    expect(rig.voice.why).toBe('Nothing moves the animal any more. End the rehearsal and start again.')
  })
})

describe('a start', () => {
  const place = 'on screen 2'
  it('says what it waits for, and when it takes too long', () => {
    rig = windowRig()
    rig.watch.ask({ file: 'hallway04_experiment.py', maze: 'Hallway04' }, START)
    expect([voice(), rig.title, startFacts(rig.session, rig.now, place).map(({ text }) => text)])
      .toEqual(['plain: Starting', 'Starting - three-maze', ['in Hallway04', place, 'the first sample comes about 2.5 s after the press']])
    rig.now += 5900
    expect(voice()).toBe('plain: Starting')
    rig.now += 200
    expect(rig.voice.text).toBe('The stimulus window says nothing')
    rig.now += 5900
    expect([voice(), startFacts(rig.session, rig.now, place)[2]!.text])
      .toEqual(['warned: The stimulus window says nothing. It was opened 12 s ago. Cancel closes it; then try again.', 'waiting for the stimulus window for 12 s'])
    rig.begin({ rehearsal: true, maze: null }, false)
    expect([voice(), startFacts(rig.session, rig.now, place).map(({ text }) => text)])
      .toEqual(['warned: The start takes long. 12 s so far, 2.5 s are usual. Cancel closes the window; then try again.', [place, 'the backend was asked for it 12 s ago']])
    rig.now += 29_000
    expect(rig.voice.text).toBe('The start takes long')
    rig.now += 2000
    expect(voice()).toBe('bad: It did not start in time. The stimulus window has waited for 30 s and has given up. Cancel closes it; then try again.')
    rig.page.backend = false
    expect(voice()).toBe('bad: The backend does not answer. Nothing can run until it does. Close three-maze and open it again.')
    rig.page.backend = true
    rig.begin({ rehearsal: true }, false)
    expect(voice()).toBe('plain: Starting the rehearsal')
    rig.begin({}, false)
    rig.now += 7000
    expect(startFacts(rig.session, rig.now, place)[2]!.text).toBe('the ball and the valve were asked for 7 s ago')
    // v1 starts a runtime for it first
    const step = (change: object) => { rig.begin({ isV1: true, ...change }, false); return startFacts(rig.session, rig.now, place)[1]!.text }
    expect([step({ sessionId: '' }), step({}), step({ isArmed: true, scene: 'loading' })]).toEqual(['its rig runtime starts', 'the ball, the valve and the files are being opened', 'the stimulus loads its pictures'])
  })

  it('that failed says why, and how often', () => {
    rig.begin({}, false)
    rig.say({ state: 'failed', error: "could not open port 'COM3': PermissionError(13, 'Access is denied.', None, 5)", endedAt: rig.now })
    expect(voice()).toBe('bad: COM3 is in use. Another program has the port open. Close it there, then try again.')
    rig.page.tries = { count: 2, at: rig.now }
    expect(rig.voice.why).toBe(`Another program has the port open. Close it there, then try again. Tried twice, last at ${timeOf(rig.now)}.`)
  })
})

describe('a session that is over', () => {
  const end = (change: object = {}) => { rig.say({ state: 'ended', endedAt: rig.now, endedBy: 'operator', ...change }); return voice() }
  const mark = () => verdictOf(rig.session)?.mark
  it('was clean, or the headline names the worst that happened', () => {
    rig.pass(60)
    expect([end(), mark(), rig.title]).toEqual(['plain: Ended', undefined, 'Ended - three-maze'])

    rig.begin()
    rig.pass(5)
    const words = `bad: Ended by itself at ${timeOf(rig.now, false)}. The stimulus window was closed. The data file is complete until then.`
    expect([end({ endedBy: 'window' }), mark()]).toEqual([words, 'ended by itself'])
    rig.now += 600_000
    rig.say() // the backend goes on to tell of it
    expect(voice()).toBe(words)
    // Whoever has closed the program has not lost the backend: it has told the end, and closed the valve and the file
    rig.begin()
    expect([end({ endedBy: undefined }), mark()]).toEqual([expect.stringMatching(/^bad: Ended by itself at .* The backend was shut down\. The data file is complete until then\.$/), 'ended by itself'])

    rig.begin()
    rig.pass(5)
    const heard = timeOf(rig.now, false)
    rig.silence(90)
    rig.watch.leave(rig.now)
    expect([voice(), mark()]).toEqual([`bad: Ended, backend lost at ${heard}. What happened after that is not known here. See that the water is shut off.`, 'backend lost'])
    expect(sumFacts(rig.session, rig.voice, rig.now).filter(({ tone }) => tone)).toEqual([]) // the headline says it
    for (const change of [{ rehearsal: true as const }, { valve: { available: false } }]) {
      rig.begin(change)
      rig.silence(4)
      rig.watch.leave(rig.now)
      expect(voice()).toMatch(/: (?:Rehearsal ended|Ended), backend lost at \d\d:\d\d\. What happened after that is not known here\.$/)
    }

    rig.begin()
    rig.pass(5)
    const stopped = timeOf(rig.now)
    rig.pass(25, stuck())
    expect([end(), mark()]).toEqual([`bad: Ended, data missing. Nothing was written after ${stopped}.`, 'data missing'])

    rig.begin()
    rig.pass(5)
    const froze = timeOf(rig.now)
    for (let s = 1; s < 5; s++) rig.pass(1, { window: { ageMs: 1000 * s } })
    expect([end(), mark()]).toEqual([`bad: Ended, stimulus frozen. It stood still from ${froze} on.`, 'stimulus frozen'])

    // The file is closed at the end, and what was not written by then is lost
    rig.begin()
    rig.pass(5)
    rig.happens('warning', { text: 'Error closing data file: [Errno 28] No space left on device' })
    const CUT = 'The file could not be closed, and its last rows are missing.'
    expect([end(), mark()]).toEqual([`bad: Ended, data missing. ${CUT}`, 'data missing'])
    expect(end({ endedBy: 'window' })).toBe(`bad: Ended by itself at ${timeOf(rig.now, false)}. The stimulus window was closed. ${CUT}`)
    rig.begin()
    rig.pass(5)
    const still = timeOf(rig.now)
    rig.pass(25, stuck())
    expect(end({ endedBy: 'window' })).toMatch(new RegExp(`The stimulus window was closed\\. Nothing was written after ${still}\\.$`))
    rig.begin({ dataFile: undefined })
    expect(end({ endedBy: 'window' })).toMatch(/The stimulus window was closed\.$/)

    rig.begin()
    expect([end({ valve: NO_CARD }), mark()]).toEqual(['warned: Ended, no water given. No valve answered. The trials were counted and recorded.', 'no water given'])
    expect(canBeSmall(rig.state, rig.voice)).toBe(false) // it stays as long as the summary
    rig.begin({ rehearsal: true })
    expect(end({ valve: NO_CARD })).toMatch(/^warned: Rehearsal ended\. Nothing was given/)
    rig.begin()
    rig.pass(30, { window: { fps: 120, warnings: RATE(120, 120) } })
    expect([end(), mark()]).toEqual([expect.stringMatching(/^bad: Ended, stimulus too fast\. From .* on the maze moved 100 % too fast for the animal\.$/), 'stimulus 100 % too fast'])
    rig.begin()
    expect([end({ error: 'cannot close\nthe file' }), mark()]).toEqual(['warned: Ended with an error. cannot close the file', 'an error at the end'])
    // Whether there was a valve, this experiment does not say
    rig.begin()
    expect(end({ valve: { available: false } })).toBe('plain: Ended')
  })

  it('gave no water after somebody had shut it off by hand, though its rewards are counted', () => {
    rig.pass(5)
    rig.watch.water('shut', rig.now)
    const at = timeOf(rig.now, false)
    rig.pass(600)
    expect(end()).toBe(`warned: Ended, water shut off. Somebody shut it off by hand at ${at}, and none came after that.`)
    expect(verdictOf(rig.session, rig.look().waterShutAt)!.mark).toBe('water shut off')
    // For the next animal it is on again: that changes nothing of this session
    rig.now += 60_000
    rig.watch.water('on', rig.now)
    expect(voice()).toMatch(/^warned: Ended, water shut off/)
    rig.begin()
    rig.watch.water('shut', rig.now)
    rig.pass(30)
    rig.watch.water('on', rig.now)
    rig.pass(200)
    expect([end(), mark()]).toEqual(['warned: Ended, water was shut off. None came for 30 s in all: somebody had shut it off by hand. Those rewards are only counted.', 'water was shut off'])
    // A mistake of a moment is none
    rig.begin()
    rig.watch.water('shut', rig.now)
    rig.pass(5)
    rig.watch.water('on', rig.now)
    expect(end()).toBe('plain: Ended')
    rig.watch.water('shut', rig.now)
    // It stays shut until somebody says otherwise. A rehearsal gives none anyway, and after the end it was in time
    rig.begin()
    expect(end()).toMatch(/^warned: Ended, water shut off/)
    rig.begin({ rehearsal: true })
    expect(end()).toMatch(/^warned: Rehearsal ended\. Nothing was given/)
    rig.watch.water('on', rig.now)
    rig.begin()
    rig.pass(5)
    end()
    rig.watch.water('shut', rig.now)
    expect(voice()).toBe('plain: Ended')
  })

  it('in which no reward worked any more says so, and one that failed is no more than a fact', () => {
    rig.endTrial(5)
    rig.happens('warning', { text: 'Water delivery error: The card is on fire' })
    rig.endTrial(5, { rewarded: false })
    const fact = () => sumFacts(rig.session, rig.voice, rig.now).at(-1)!.text
    expect([end(), fact()]).toEqual(['plain: Ended', 'no reward worked from trial 2 on'])
    rig.say({ state: 'running' })
    rig.endTrial(5, { rewarded: false })
    expect([end(), mark()]).toEqual(['bad: Ended, rewards failed. None worked from trial 2 on. The card is on fire.', 'rewards failed'])
    rig.watch.water('shut', rig.session.status.startedAt)
    expect(mark()).toBe('rewards failed')
    expect(rig.voice.text).toBe('Ended, water shut off')
    rig.watch.water('on', rig.now)
    rig.say({ state: 'running' })
    rig.endTrial(5)
    expect([end(), fact()]).toEqual([expect.stringMatching(/^warned: Ended, water was shut off\. /), 'no reward worked from trial 2 to 3'])
  })

  it('counts what was wrong only if it was long enough to matter', () => {
    const slow = { window: { fps: 54, warnings: RATE(54) } }
    rig.pass(100)
    rig.pass(9, slow)
    expect(end()).toBe('plain: Ended')
    rig.begin()
    rig.pass(100)
    const at = timeOf(rig.now + 1000, false)
    rig.pass(20, slow)
    expect([end(), mark()]).toEqual([`warned: Ended, stimulus too slow. From ${at} on the maze moved 10 % too slowly for the animal.`, 'stimulus 10 % too slow'])
    // Two wrong counts, one after the other, are two hitches
    rig.begin()
    rig.pass(5)
    rig.pass(11, slow)
    rig.pass(30, { window: { fps: 60 } })
    expect(end()).toBe('plain: Ended')
    rig.begin()
    rig.pass(15, slow)
    rig.pass(30, { window: { fps: 60 } })
    rig.pass(11, slow)
    expect(end()).toMatch(/Ended, stimulus too slow\. For 25 s in all, from/) // up to the end, but not all the time
    // Three in a row are none either, nor are some pairs of them. A computer that is busy for a while in every minute is something else
    const nowAndThen = (many: number, apart: number, seconds: number, wrong = slow) => {
      rig.begin()
      for (let i = 0; i < many; i++) { rig.pass(apart, { window: { fps: 60, warnings: [] } }); rig.pass(seconds, wrong) }
      rig.pass(1, { window: { fps: 60, warnings: [] } })
      return end()
    }
    expect([nowAndThen(1, 200, 15), nowAndThen(3, 200, 9), nowAndThen(1, 200, 18), nowAndThen(3, 50, 9)])
      .toEqual(['plain: Ended', 'plain: Ended', expect.stringMatching(/too slow\. For 18 s in all/), expect.stringMatching(/too slow\. For 27 s in all/)])
    // What spoils the data for so long is no hitch
    expect(nowAndThen(1, 200, 15, { window: { fps: 30, warnings: RATE(30) } })).toMatch(/^bad: Ended, stimulus too slow\. For 15 s in all/)

    // Of a rate that is always a little off, half a minute that was far off does not say how far; what was spoilt for longer counts alone
    const rates = (seconds: number, fps: number) => rig.pass(seconds, { window: { fps, warnings: RATE(fps) } })
    const mostly = (seconds: number) => { rig.begin(); rates(900, 56.5); rates(seconds, 30); rates(900, 56.5); return end() }
    expect(mostly(10)).toMatch(/^warned: Ended, stimulus too slow\. From \d\d:\d\d on the maze moved 6 % too slowly for the animal\.$/)
    expect(mostly(120)).toMatch(/^bad: Ended, stimulus too slow\. For 2:00 min in all, from \d\d:\d\d on, the maze moved 50 % too slowly for the animal\.$/)

    // 20 s are little in two hours
    const long = (seconds: number) => { rig.begin({ startedAt: rig.now - 7_200_000 }); rig.gap(seconds); rig.pass(5); return end() }
    expect([long(20), long(90)]).toEqual(['plain: Ended', expect.stringMatching(/^warned: Ended, samples missing/)])
    rig.now += 36_000_000
    rig.say() // the summary has stood there over night
    expect(mark()).toBe('samples missing')

    rig.begin()
    rig.pass(100)
    rig.gap(4)
    expect(end()).toBe('plain: Ended')
    rig.begin()
    rig.pass(100)
    const first = timeOf(rig.now)
    rig.gap(7)
    rig.pass(60)
    rig.gap(5)
    expect([end(), mark()]).toEqual([`warned: Ended, samples missing. None came for 12 s in all, from ${first} on.`, 'samples missing'])
  })

  it('names a stimulus that was black, also for a moment: it is red if that was long, or at the end', () => {
    const lose = (seconds: number) => {
      const at = timeOf(rig.now)
      rig.happens('warning', BLACK)
      rig.pass(seconds, { window: { picture: 'lost' } })
      rig.pass(1, { window: { picture: 'shown' } })
      return at
    }
    rig.pass(5)
    const first = lose(3)
    rig.pass(60)
    expect([end(), mark()]).toEqual([`warned: Ended, stimulus was black. Its window had no picture for 4 s at ${first}.`, 'stimulus was black'])
    rig.begin()
    const at = lose(2)
    lose(8)
    expect(end()).toBe(`bad: Ended, stimulus was black. Its window had no picture for 12 s in all, twice, first at ${at}.`)
    rig.begin()
    const last = timeOf(rig.now)
    rig.happens('warning', BLACK)
    rig.pass(5, { window: { picture: 'lost' } })
    expect(end()).toBe(`bad: Ended, stimulus was black. Its window had no picture for 5 s at ${last}, and none at the end.`)
  })

  it('has a line of facts, in which each kind of trouble stands once', () => {
    rig.pass(100)
    for (const seconds of [2, 3]) {
      rig.gap(seconds)
      rig.pass(10)
    }
    rig.does('freeze', { on: true })
    rig.pass(20, { frozen: true })
    rig.does('freeze', { on: false })
    rig.watch.cover(true, rig.now)
    const covered = timeOf(rig.now, false)
    rig.pass(6, { window: { lateFrames: 3 } })
    rig.watch.cover(false, rig.now)
    rig.pass(70, { falls: 1, window: { fps: 54, warnings: RATE(54) } })
    end({ endedBy: 'window' })
    const facts = () => sumFacts(rig.session, rig.voice, rig.now).map(({ text, tone }) => `${text}${tone ? ` (${tone})` : ''}`)
    expect(facts()).toEqual([
      `21:30 to ${timeOf(rig.now, false)}`, 'in Hallway04', '0.0 m run', 'paused for 20 s', '1 fall', '3 late frames',
      'no samples twice, 5 s in all (bad)', `stimulus covered for 6 s at ${covered} (bad)`, 'stimulus 10 % too slow for 1:09 min (bad)'
    ])
    // What the headline says is not told again. The backend goes on to tell of it, and of another day the line says which
    const [first] = facts()
    rig.now += 600_000
    rig.say({ endedBy: 'operator' })
    expect([rig.voice.text, facts()[0], ids()]).toEqual(['Ended, stimulus too slow', first, []])
    expect(facts().slice(-2)).toEqual(['no samples twice, 5 s in all (warned)', `stimulus covered for 6 s at ${covered} (warned)`])
    rig.now += 86_400_000
    expect(facts()[0]).toBe(`24 Dec, ${first}`)
  })

  it('tells of a trouble that went on at its end, and of nothing that nobody knows', () => {
    rig.pass(100, { maze: null })
    const at = timeOf(rig.now, false)
    for (let s = 1; s < 4; s++) rig.pass(1, { samples: { ageMs: 1000 * s } })
    expect(end()).toBe('plain: Ended')
    expect(sumFacts(rig.session, rig.voice, rig.now).map(({ text }) => text)).toEqual([`21:30 to ${timeOf(rig.now, false)}`, '0.0 m run', `no samples for 3 s at ${at}`])
  })

  it('tells of a backend that was silent for a while', () => {
    rig.pass(5)
    const at = timeOf(rig.now, false)
    rig.silence(9)
    rig.pass(5)
    rig.happens('warning', { text: 'Bottle low' })
    expect([end(), ids()]).toEqual(['plain: Ended', []])
    expect(sumFacts(rig.session, rig.voice, rig.now).at(-1)!.text).toBe(`no news of the session for 10 s at ${at}`)
  })

  it('that this window has not seen from the start has no sum of what it does not know', () => {
    rig.endTrial(20)
    const { store, now } = rig
    rig = windowRig()
    Object.assign(rig, { now, store: { ...store, events: store.events.slice(0, 2) } })
    rig.look()
    end()
    expect(sumFacts(rig.session, rig.voice, rig.now).map(({ text }) => text)).toEqual(['21:30 to 21:30', 'in Hallway04'])
  })

  it('of a rehearsal gave nothing, and counts for nothing', () => {
    rig.begin({ rehearsal: true })
    rig.pass(5)
    expect([end({ valve: { available: true } }), signOf(rig.voice)]).toEqual(['warned: Rehearsal ended. Nothing was given, and nothing counts as data.', 'person-simple-walk'])
    rig.begin({ rehearsal: true })
    expect(end({ endedBy: 'window' })).toMatch(/^bad: Rehearsal ended by itself at/)
  })

  it('of which only the record is left has the words of that', () => {
    const record = {
      sessionId: 's', experiment: 'hallway01_experiment.py', maze: 'Hallway01', isRehearsal: false, startedAt: START, endedAt: START + 600_000, sawEnd: true,
      trials: 30, rewards: 30, manualRewards: 1, waterMs: 2170, falls: null, distance: 7300, settings: [{ name: 'TRIAL_END_Y', label: 'Trial ends at', unit: 'cm', value: 60 }],
      port: 'COM3', hadValve: true, lateFrames: 0, dataFile: 'D:\\x.txt', dataBytes: 10, operatorFile: null, mark: null
    }
    const of = (more: object) => { const session = pastOf({ ...record, ...more }), state = { session }; return { session, said: voiceOf(state, alarmsOf(state, rig.now), rig.now) } }
    expect(of({}).said).toEqual({ tone: 'plain', text: 'Ended' })
    expect(sumFacts(of({}).session, of({}).said, START).map(({ text }) => text)).toEqual(['21:30 to 21:40', 'in Hallway01', '73 m run'])
    expect(of({ mark: { tone: 'bad', text: 'ended by itself' } }).said).toMatchObject({ tone: 'bad', text: 'Ended by itself', why: 'So it stands in the record of this session.' })
    expect(of({ mark: { tone: 'warned', text: 'stimulus 6 % too slow' } }).said.text).toBe('Ended, stimulus 6 % too slow')
    expect(of({ sawEnd: false }).said).toMatchObject({ tone: 'warned', text: 'Its end was not seen', why: 'The figures are those of 21:40, when it was heard of last.' })
    // It ended by itself, and no page that was open has said so
    expect(of({ endedBy: 'window' }).said).toMatchObject({ tone: 'bad', text: 'Ended by itself at 21:40', why: 'The stimulus window was closed. The data file is complete until then.' })
    for (const endedBy of ['operator', null, undefined]) expect(of({ endedBy }).said.text).toBe('Ended')
    expect(of({ isRehearsal: true }).said.text).toBe('Rehearsal ended')
    expect(of({}).session.status).toMatchObject({ trials: 30, valve: { available: true }, settings: [{ name: 'TRIAL_END_Y', value: 60 }], dataFile: 'D:\\x.txt' })
    expect('operatorFile' in of({}).session.status).toBe(false)
  })
})

describe('at rest', () => {
  const entry: Chosen = { kind: 'experiment', id: 'a', name: 'hallway04', about: 'A hallway', maze: { name: 'Hallway04', floor: '40 \u00d7 200 cm' }, problem: '', errors: 0 }
  const look = { port: 'COM3', ports: [{ name: 'COM3' }], canWrite: true }
  const rest = (state: Partial<WindowState>) => { const { tone, text } = voiceOf({ session: null, chosen: entry, look, ...state }, [], rig.now); return `${tone}: ${text}` }
  it('is ready only if somebody has looked at the port and the folder', () => {
    expect(rest({})).toBe('plain: Ready')
    expect(rest({ look: { ...look, ports: [{ name: 'COM1' }, { name: 'COM3' }] } })).toBe('plain: Ready')
    expect(rest({ look: null })).toBe('plain: Looking at the rig')
    expect(rest({ look: { ...look, ports: [{ name: 'COM4' }] } })).toBe('warned: COM3 is not there')
    expect(rest({ look: { ...look, canWrite: false } })).toBe('warned: No data can be written')
    expect(rest({ chosen: { ...entry, errors: 2 } })).toBe('warned: Ready')
    // What nobody can tell is not said
    for (const unknown of [{ port: null }, { ports: null }, { canWrite: null }]) expect(rest({ look: { ...look, ...unknown } })).toBe('plain: Can run')
  })

  it('says what keeps a choice from running, and what is none', () => {
    expect(rest({ chosen: { ...entry, maze: null } })).toBe('bad: Cannot run')
    expect(rest({ chosen: { ...entry, problem: 'The file is gone' } })).toBe('bad: Cannot run')
    expect(rest({ chosen: { ...entry, kind: 'maze' } })).toBe('plain: No experiment')
    expect(rest({ chosen: { ...entry, kind: 'example' } })).toBe('plain: Example')
    expect(rest({ chosen: null })).toBe('plain: ')
    expect(rest({ backend: false })).toBe('bad: The backend does not answer')
    expect(voiceOf({ session: null, backend: false }, [], 0).why).toBe('Nothing can run until it does. Close three-maze and open it again.')
    expect(rest({ backend: false, chosen: { ...entry, maze: null, design: { worlds: ['maze'] } } })).toBe('plain: Ready') // it is not the backend that runs it
    expect([rest({ cancelledAt: rig.now - 3900 }), rest({ cancelledAt: rig.now - 4000 })]).toEqual(['plain: Start cancelled', 'plain: Ready'])
    expect(titleOf({ session: null }, { tone: 'plain', text: 'Ready' }, 0)).toBe('three-maze')
  })

  it('has facts of a choice: what it does, where, and what ran', () => {
    const now = new Date(2026, 11, 24, 22).getTime(), ran = { startedAt: new Date(2026, 11, 23, 21, 12).getTime(), endedAt: new Date(2026, 11, 23, 21, 53).getTime(), trials: 112 }
    const facts = (chosen: Chosen, ...given: Array<typeof ran | null>) => restFacts(chosen, given[0] ?? null, given[1] ?? null, now).map(({ text, tone }) => `${text}${tone ? ` (${tone})` : ''}`)
    expect(facts(entry)).toEqual(['A hallway', 'in Hallway04, 40 \u00d7 200 cm', 'never run here', 'not rehearsed yet'])
    expect(facts({ ...entry, maze: { name: 'T', floor: '' } })[1]).toBe('in T')
    expect(facts(entry, ran, { ...ran, trials: 1 })).toEqual(['A hallway', 'in Hallway04, 40 \u00d7 200 cm', 'last run yesterday 21:12: 112 trials in 41 min', 'rehearsed 23 Dec, 1 trial'])
    expect(facts({ ...entry, changedSince: 'The maze has changed' }, ran, ran).at(-1)).toBe('the maze has changed since the rehearsal of 23 Dec (warned)')
    expect(facts(entry, { ...ran, trials: null as never }, { ...ran, trials: null as never }).slice(2)).toEqual(['last run yesterday 21:12: 41 min', 'rehearsed 23 Dec'])
    expect(facts({ ...entry, maze: null, problem: 'There is no maze T.' })).toEqual(['There is no maze T. (bad)', 'never run here'])
    expect([facts({ ...entry, maze: null })[0], facts({ ...entry, problem: 'Line 12 is wrong.' }).slice(0, 2)])
      .toEqual(['It names no maze. (bad)', ['Line 12 is wrong. (bad)', 'in Hallway04, 40 \u00d7 200 cm']])
    expect([facts({ ...entry, kind: 'maze' }), facts({ ...entry, kind: 'maze', isImported: true })].map(all => all[1])).toEqual(['no experiment names it', 'imported by hand'])
    expect(facts({ ...entry, kind: 'example' })).toEqual(['A hallway', 'a scene in code, from the beginnings of the program'])
  })

  it('knows what was prepared for the next animal', () => {
    const next = (chosen: Chosen, running: string | null = 'b') => nextOf({ session: rig.session, chosen }, running)
    expect(next(entry)).toBe(entry)
    expect([next(entry, 'a'), next({ ...entry, problem: 'x' }), next({ ...entry, maze: null }), next({ ...entry, kind: 'maze' }), nextOf({ session: null, chosen: entry }, 'b')])
      .toEqual([null, null, null, null, null])
  })
})

it('the clock of the stimulus speaks of the VR gain; the window says what the maze does', () => {
  expect(clockWords(RATE(56.5)[0]!)).toBe('Stimulus at 56.5 frames/s: the maze moves 6 % too slowly')
  expect(clockWords('30 of 330 frames were dropped: VR gain is 0.909x')).toBe('Stimulus at 54.5 frames/s: the maze moves 9 % too slowly')
  expect(clockWords('Something else')).toBe('Something else')
})

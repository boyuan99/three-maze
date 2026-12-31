// Valve test, which stands among the experiments: at rest, while the valve is open, and all that can come of a test.
import type { Hands, State } from '../state.ts'
import { RIGS } from '../standIn/beforeV1.ts'
import { clock } from '../standIn/clock.ts'
import type { World } from '../standIn/world.ts'
import { at, LONG, REST, running } from './play.ts'

/** What somebody has weighed on other days: a valve that takes 6 ms to open */
const point = (ms: number, ul: number, date = '2026-12-22', of = 'Dev1/ao0', pulses = 100) => ({ of, ms, ul, mg: Math.round(ul * pulses * 10) / 10, pulses, date })
const POINTS = [point(20, 1.204), point(40, 2.958), point(150, 12.52, '2026-12-23')]
const texts = { output: '', volts: '5', ms: '70', pulses: '100', every: '500' }
/** What the page has kept: a valve, what was typed, and what was weighed */
const kept = (w: World, valve: 'rig' | 'output' | 'simulated', its: Partial<typeof texts> = {}, points: object[] = []): void => { w.valve.kept = { valve, texts: { ...texts, ...its }, points } }

const go = async (hands: Hands): Promise<void> => {
  hands.control.choose({ kind: 'tool', id: 'valve' })
  for (let i = 0; i < 4; i++) await hands.settle()
}
/** Somebody has said that no animal is there */
async function clear(hands: Hands): Promise<void> {
  // Vue leaves out a press that is no later than the button
  clock.set(REST - 60_000)
  await go(hands)
  clock.set(REST - 59_000)
  hands.control.valve.isClear.value = true
  await hands.settle()
}
/** ... and has pressed one of the two buttons `ms` ago */
async function tested(hands: Hands, which: 'one' | 'series', ms: number): Promise<void> {
  await clear(hands)
  clock.set(REST - ms)
  void hands.control.valve.start(which === 'series')
  await hands.settle()
  clock.advanceTo(REST)
  for (let i = 0; i < 3; i++) await hands.settle()
}
const series = (ms: number, then?: State['then']): Pick<State, 'then'> => ({ then: async (hands) => { await tested(hands, 'series', ms); await then?.(hands) } })
const one = (ms: number): Pick<State, 'then'> => ({ then: hands => tested(hands, 'one', ms) })
/** From the press until the valve is closed: what the program needs to start, and the pulses */
const DONE = 900 + 99 * 500 + 70 + 200
const refused = (words: string) => (w: World): void => { kept(w, 'output', { output: 'Dev2/ao1' }); w.valve.refuses = `The valve does not answer: device 'valve': the output Dev2/ao1 cannot be used: ${words}` }
async function weigh({ settle }: Hands, mg: string): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('[data-key="valve weighed"] input')!
  input.value = mg
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
}

const group = 'Valve test'
export const VALVE_STATES: Record<string, State> = {
  'valve-test-rest': { group, words: 'At rest: nobody has said yet that no animal is there', then: go },
  'valve-test-ready': { group, words: 'Ready for a pulse', then: clear },
  'valve-test-opening': { group, words: 'Pressed, and the program opens the card', ...series(300) },
  'valve-test-open': { group, words: 'In a series, the valve open', ...series(900 + 36 * 500 + 40) },
  'valve-test-between': { group, words: 'In a series, between two pulses', ...series(900 + 36 * 500 + 300) },
  'valve-test-long': { group, words: 'One pulse of 10 s', world: (w) => { kept(w, 'output', { ms: '10000' }) }, ...one(4200) },
  'valve-test-fast': { group, words: 'Pulses that follow each other too fast to be seen', world: (w) => { kept(w, 'output', { ms: '20', every: '80' }) }, ...series(3000) },
  'valve-test-done': { group, words: 'A series is over, and its water can be weighed', ...series(DONE) },
  'valve-test-weighing': { group, words: 'What it weighs is typed', world: (w) => { kept(w, 'rig', {}, POINTS) }, ...series(DONE, hands => weigh(hands, '561.4')) },
  'valve-test-one-done': { group, words: 'One pulse was given', ...one(2000) },
  'valve-test-stopped': { group, words: 'Stopped in the middle of a pulse', ...series(900 + 36 * 500 + 40, async ({ control, settle }) => { control.valve.stop(); await settle(); await settle() }) },
  'valve-test-measured': { group, words: 'What was weighed on other days', world: (w) => { kept(w, 'rig', {}, [...POINTS, point(70, 5.62), point(70, 7.1, '2026-12-01', 'Dev2/ao1')]) }, then: go },
  'valve-test-weighed-wrong': { group, words: 'A longer pulse gave less, and another lies off the line', world: (w) => { kept(w, 'rig', {}, [...POINTS, point(70, 2.4), point(100, 11.3), point(40, 3.01, '2026-12-24')]) }, then: go },
  'valve-test-not-kept': { group, words: 'The disk does not take what was weighed', world: (w) => { kept(w, 'rig', {}, POINTS); w.valve.isDiskFull = true }, then: async (hands) => { await go(hands); hands.control.valve.texts.ms = '80'; await hands.settle(); await hands.settle() } },
  'valve-test-unmeasured': { group, words: 'A device that does not say how long its pulses were', world: (w) => { w.rigFile = RIGS.twoPorts; w.valve.timing = 'unreported' }, ...one(2000) },
  'valve-test-off': { group, words: 'The pulses are much longer than they should be', world: (w) => { w.valve.late = [18, 42, 25] }, ...series(900 + 36 * 500 + 300) },
  'valve-test-other-output': { group, words: 'Another output than that of this PC was tested', world: (w) => { kept(w, 'output', { output: 'Dev2/ao1' }) }, ...one(2000) },
  'valve-test-simulated': { group, words: 'A simulated valve, in a series', world: (w) => { kept(w, 'simulated') }, ...series(900 + 36 * 500 + 40) },
  'valve-test-simulated-rest': { group, words: 'A simulated valve, at rest', world: (w) => { kept(w, 'simulated') }, then: go },
  'valve-test-simulated-done': { group, words: 'A simulated valve, after a series', world: (w) => { kept(w, 'simulated') }, ...series(DONE) },
  'valve-test-simulated-before': {
    group, words: 'A real valve is chosen behind a simulated one', world: (w) => { kept(w, 'simulated') }, ...series(DONE, async ({ control, settle }) => { control.valve.chosen.value = 'rig'; await settle() })
  },
  'valve-test-no-card': { group, words: 'The card is not there', world: refused('Device identifier is invalid (this computer has Dev1).'), ...one(1500) },
  'valve-test-no-library': { group, words: 'The driver of the card is missing', world: refused('Could not find an installation of NI-DAQmx. Please ensure that NI-DAQmx is installed on this machine or contact National Instruments for support.'), ...one(1500) },
  'valve-test-reserved': { group, words: 'Another program has the output', world: refused('The specified resource is reserved. The operation could not be completed as specified (this computer has Dev1, Dev2).'), ...one(1500) },
  'valve-test-volts': { group, words: 'The card does not give that voltage', world: (w) => { refused('Requested value is not a supported value for this property. The property value may be invalid because it conflicts with another property (this computer has Dev1, Dev2).')(w); kept(w, 'output', { output: 'Dev2/ao1', volts: '10' }) }, ...one(1500) },
  'valve-test-late': { group, words: 'A pulse should be over long ago, and nobody has said that the valve is closed', world: (w) => { w.valve.hangsAt = 37 }, ...series(900 + 36 * 500 + 4300) },
  'valve-test-closing': { group, words: 'The program that had opened the valve is gone, and another one closes it', world: (w) => { w.valve.diesAt = 37 }, ...series(900 + 36 * 500 + 900) },
  'valve-test-closed-after-all': { group, words: '... and has closed it', world: (w) => { w.valve.diesAt = 37 }, ...series(900 + 36 * 500 + 4000) },
  'valve-test-may-be-open': { group, words: '... and could not close it', world: (w) => { Object.assign(w.valve, { diesAt: 37, staysOpen: true }) }, ...series(900 + 36 * 500 + 4000) },
  'valve-test-too-much': { group, words: 'What the limits do not allow, said at the fields', world: (w) => { kept(w, 'rig', { ms: '320', pulses: '20.5', every: 'often' }) }, then: clear },
  'valve-test-too-near': { group, words: 'The rig file wants more time between two pulses', world: (w) => { kept(w, 'rig', { every: '300' }) }, then: clear },
  'valve-test-no-rig': { group, words: 'That of a rig file was chosen, and there is none now', world: (w) => { w.rigFile = null; kept(w, 'rig') }, then: go },
  'valve-test-rig-simulated': { group, words: 'The valve of the rig file is a simulated one', world: (w) => { w.rigFile = RIGS.simulated }, then: clear },
  'valve-test-water-shut': { group, words: 'Somebody has shut off the water by hand', then: async (hands) => { at(hands).valveOpen = 'test'; hands.control.answer('water-shut'); await clear(hands) } },
}

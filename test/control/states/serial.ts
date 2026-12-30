// The page of the serial monitor, with the band of a session above it.
import type { Hands, State } from '../state.ts'
import { clock } from '../standIn/clock.ts'
import { LOOKS } from '../standIn/rig.ts'
import { at, LONG, REST, run, running } from './play.ts'
import { GONE, REHEARSAL } from './session.ts'

/** The serial monitor, whose port was opened, and to which the start line was sent so many seconds ago; or null, and it was opened `before` */
export const openPort = (seconds: number | null, then?: State['then'], before = seconds === null ? 6 : seconds + 9): Pick<State, 'then'> => ({
  async then(hands) {
    // Vue leaves out a press that is no later than the button
    clock.set(REST - 1000 * before - 1)
    at(hands).page = 'serial'
    await hands.settle()
    clock.advanceTo(REST - 1000 * before)
    await hands.press('port-open')
    if (seconds !== null) {
      clock.advanceTo(REST - 1000 * seconds - 40)
      await hands.press('send')
    }
    await comeBack(hands, REST)
    await then?.(hands)
  },
})
/** Whoever comes back to the page finds what has come until then */
async function comeBack(hands: Hands, time: number): Promise<void> {
  at(hands).page = 'experiments'
  clock.advanceTo(time)
  hands.world.backend.tell()
  await hands.settle()
  at(hands).page = 'serial'
  await hands.settle()
}
const noise = (k: number) => Array.from({ length: 24 }, (_, i) => '\ufffd\u0000\u001b#~\ufffd\u00c3k\u0007'[(k * 7 + i * i) % 9]).join('')
const columns: State['then'] = () => document.querySelectorAll<HTMLElement>('[data-key="lines-as"] button')[1]!.click()

export const SERIAL_STATES: Record<string, State> = {
  'serial-closed': { group: 'Serial monitor', words: 'Port closed', then: (hands) => { at(hands).page = 'serial' } },
  'serial-missing': { group: 'Serial monitor', words: 'The port is not there; those that are stand in its list', world: (w) => { w.rig = LOOKS.moved }, ...openPort(null, ({ press }) => press('port'), 0) },
  'serial-busy': { group: 'Serial monitor', words: 'Another program has the port', world: (w) => { w.backend.isPortBusy = true }, ...openPort(null, undefined, 4) },
  'serial-silent': { group: 'Serial monitor', words: 'Port open, the start line not sent', ...openPort(null) },
  'serial-open': { group: 'Serial monitor', words: 'Lines arriving, as they were sent', ...openPort(38.4) },
  'serial-stopped': { group: 'Serial monitor', words: 'Lines that came and have stopped', world: (w) => { w.backend.device.stopsAt = REST - 5200 }, ...openPort(38.4) },
  'serial-in-vain': { group: 'Serial monitor', words: 'The start line was sent again, and nothing comes any more', world: (w) => { w.backend.device.stopsAt = REST - 5200 }, ...openPort(38.4, async (hands) => { hands.world.backend.device.perSecond = 0; await hands.press('send'); await comeBack(hands, REST + 3200) }) },
  'serial-columns': { group: 'Serial monitor', words: 'The same lines in columns', ...openPort(38.4, columns) },
  'serial-held': { group: 'Serial monitor', words: 'The list stands still, and the lines go on coming', ...openPort(38.4, async (hands) => { await hands.press('hold'); await comeBack(hands, REST + 3200) }) },
  'serial-opening': { group: 'Serial monitor', words: 'A driver that takes long to open its port', world: (w) => { w.backend.isPortLate = true }, ...openPort(null) },
  'serial-no-answer': { group: 'Serial monitor', words: 'The start line was sent, and nothing comes', world: (w) => { w.backend.device.perSecond = 0 }, ...openPort(8) },
  'serial-noise': { group: 'Serial monitor', words: 'What comes is no text, as at a wrong baud rate', world: (w) => { w.backend.device.line = noise }, ...openPort(5.2) },
  'serial-flood': { group: 'Serial monitor', words: 'A device that writes a thousand lines a second', world: (w) => { w.backend.device.perSecond = 1000 }, ...openPort(38.4) },
  'serial-gone': { group: 'Serial monitor', words: 'Its cable was pulled out: the last lines stay', ...openPort(38.4, async (hands) => { hands.world.backend.unplug(); await hands.settle() }) },
  'serial-no-list': { group: 'Serial monitor', words: 'Windows does not say which ports it has: the name can be written', world: (w) => { w.rig = { ports: null, canWrite: true } }, then: (hands) => { at(hands).page = 'serial' } },
  'serial-no-backend': { group: 'Serial monitor', words: 'The backend does not answer', world: (w) => { w.backend.isUp = false }, then: (hands) => { at(hands).page = 'serial'; clock.advanceTo(REST + 12_000); clock.set(REST) } },
  'serial-given-back': { group: 'Serial monitor', words: 'Run was pressed while the port was open: the monitor gives it back first, and says so', ...openPort(38.4, async (hands) => { void hands.control.run(); await hands.settle(); clock.advanceTo(REST + 900); await hands.settle() }) },
  'serial-in-rehearsal': { group: 'Serial monitor', words: 'A rehearsal opens no port: the monitor keeps its own', ...openPort(38.4, async (hands) => { await run(hands, 96, REHEARSAL); await comeBack(hands, clock.now()) }) },
  'serial-running': { group: 'Serial monitor', words: 'While a session has the port', ...running(LONG, {}, (hands) => { at(hands).page = 'serial' }) },
  'serial-alarm': { group: 'Serial monitor', words: 'While no samples come', ...running(LONG, { faults: GONE, seed: 17 }, (hands) => { at(hands).page = 'serial' }) },
  'serial-valve-open': { group: 'Serial monitor', words: 'While the valve may be open', ...running(LONG, { faults: { openFrom: LONG - 4 } }, (hands) => { at(hands).page = 'serial' }) },
  'serial-stop': { group: 'Serial monitor', words: 'Asked to end the session from here', ...running(LONG, {}, (hands) => { at(hands).page = 'serial'; hands.control.askEnd() }) },
}

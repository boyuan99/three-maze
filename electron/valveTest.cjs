'use strict'
// Testing the valve while no session is on: one pulse, or a series that can be weighed. Valve test, in the list of the control
// window asks for it (src/control/valve), and threemaze/runtime/valve_test.py gives the pulses, in a process of its own
// (valve.cjs), and holds them to the limits. Which valve: that of the rig file, that on an output of an NI-DAQ card, or a
// simulated one, which gives no water.
//
// A test is no water of an animal, and is in no record. What is kept on this PC are the fields of the page and the points
// that somebody has weighed (electron/stores.cjs): the page has typed them, and reads them again.
//
// No side effects on require: electron/main.js hands in Electron's parts.
const { readOutput } = require('./rigChoice.cjs')

/** What the page keeps can be so long, letters of JSON: some hundred points */
const LONGEST = 50_000
const isAbove0 = (one) => typeof one === 'number' && Number.isFinite(one) && one > 0

/** The options that say which valve it is, or why it is none. The rig file is the chosen one, whatever the page has seen */
async function valveIn ({ valve, output, volts }, rig, options) {
  if (valve === 'simulated') return { which: ['--simulated'] }
  if (valve === 'rig') {
    const chosen = await rig.look()
    return chosen ? { which: [`--rig=${chosen.path}`, ...options()] } : { why: 'No rig file is chosen.' }
  }
  const { value, why } = typeof output === 'string' ? readOutput(output) : { why: 'Nobody has said which valve.' }
  if (why) return { why }
  return isAbove0(volts) && volts <= 10 ? { which: [`--output=${value}`, `--volts=${volts}`] } : { why: 'More than 0 V open the valve, and 10 V at most.' }
}

/**
 *   valve             electron/valve.cjs
 *   rig               electron/rig.cjs
 *   options()         what is chosen for this computer in the place of the rig file's (electron/rigChoice.cjs)
 *   isBusy()          whether a session or a rehearsal is on
 *   store             keeps what the page gives it (electron/stores.cjs)
 *   tell(news)        to the page of the control window, what there is to say meanwhile
 */
function createValveTest ({ ipcMain, valve, rig, options, isBusy, store, isControlPage, tell }) {
  const NOTHING = { given: 0, isCut: false, openMs: 0, leastMs: null, meanMs: null, mostMs: null, timing: null }

  /** asked: { valve: 'rig' | 'output' | 'simulated', output, volts, ms, pulses, everyMs }. Resolves to what valve_test.py says last */
  async function test (asked) {
    const refused = (why) => ({ ...NOTHING, outcome: 'refused', why, mayBeOpen: false })
    const { ms, pulses, everyMs } = asked ?? {}
    if (![ms, pulses, everyMs].every(isAbove0) || !Number.isInteger(pulses)) return refused('Nobody has said for how long and how often.')
    if (valve.isOn()) return refused(valve.isOn() === 'flush' ? 'The line of the valve is being flushed. Test it when that is over.' : 'It is being tested already.')
    if (isBusy()) return refused('A session or a rehearsal is on. End it first.')
    return valve.open('test', {
      nothing: NOTHING,
      stopped: { outcome: 'stopped', why: '' },
      prepare: async () => ({
        ...await valveIn(asked, rig, options), module: 'valve_test', args: [`--ms=${ms}`, `--pulses=${pulses}`, `--every-ms=${everyMs}`], ms, everyMs
      }),
      tell: news => tell({ what: 'test', ...news })
    })
  }

  ipcMain.handle('test-valve', (event, asked) => isControlPage(event) ? test(asked) : null)
  ipcMain.handle('stop-valve-test', (event) => { if (isControlPage(event)) valve.stop('test') })
  ipcMain.handle('get-valve-test', (event) => isControlPage(event) ? store.read() : null)
  ipcMain.handle('keep-valve-test', (event, what) => {
    if (!isControlPage(event) || typeof what !== 'object' || what === null || Array.isArray(what) || JSON.stringify(what).length > LONGEST) return false
    return store.change(() => what).catch(() => false)
  })
}

module.exports = { createValveTest }

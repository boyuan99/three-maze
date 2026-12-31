// The test of the valve in the real program, on a desktop that nobody sees (lib/own_desktop.py): a person opens the page, says that no animal is at the
// spout, and gives pulses with the mouse and stops them in every way there is. Page, main process and the programs that open the valve are the program's own.
// The card is the simulated one of ../sim, which writes down when it was given each voltage: by that, and not by what the page says, the valve was open or
// closed. The program is started three times with the same user-data folder. The first start ends in the middle of a pulse because the program is quit, the
// second one because its window is closed, and so does the third, whose card has gone: then nobody can close the valve. Runs in the program's main process
// (designer/hook.cjs).
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const ROOMS = 'three-rooms', OUTPUT = 'Dev1/ao0', OTHER = 'Dev2/ao1'
const LONG_MS = 60_000

/** Every change of an output: [{ t in s, volts, channel }]. The clock is one for all processes of the computer */
function changes () {
  const file = path.join(process.env.THREEMAZE_SIM_DIR, 'daq.jsonl')
  if (!fs.existsSync(file)) return []
  const writes = fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line)).filter(({ event }) => event === 'write').sort((a, b) => a.t - b.t)
  return writes.filter(({ value, channel }, i) => i === 0 || value !== writes[i - 1].value || channel !== writes[i - 1].channel).map(({ t, value, channel }) => ({ t, volts: value, channel }))
}
/** What the valve has done since there were so many changes: how long it was open each time, ms, and how it is now */
function since (count) {
  const all = changes().slice(count), widths = []
  for (const [i, { t, volts }] of all.entries()) if (volts > 0) widths.push(all[i + 1] ? 1000 * (all[i + 1].t - t) : Infinity)
  return { widths, begins: all.filter(({ volts }) => volts > 0).map(({ t }) => 1000 * t), volts: all.filter(({ volts }) => volts > 0).map(({ volts }) => volts), isClosed: (changes().at(-1)?.volts ?? 0) === 0 }
}
const isOpen = () => changes().at(-1)?.volts > 0
const round = (widths) => widths.map(width => Math.round(10 * width) / 10)

/** The processes of the program that opens the valve: that of the venv, which stands on the command line, and the Python that it has started */
function testers (root) {
  const all = JSON.parse(execFileSync('powershell', ['-NoProfile', '-Command', 'Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, CommandLine | ConvertTo-Json -Compress'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1e8 }))
  const own = all.filter(({ CommandLine: line }) => line?.includes('threemaze.runtime.valve_test') && line.includes(root))
  return [...own, ...all.filter(({ ParentProcessId: parent }) => own.some(({ ProcessId: id }) => id === parent))].map(({ ProcessId: id }) => id)
}

/** Ends the programs that have the valve open, and nobody asks them */
function killTesters (root) {
  const killed = testers(root)
  for (const id of killed) try { process.kill(id, 'SIGKILL') } catch { /* it has gone with the other one */ }
  return killed
}
/** The card has gone for every program that starts from now on */
const pullOut = () => { process.env.THREEMAZE_SIM_DAQ = 'missing' }

export default async function scenario ({ answer, app, check, dialogs, fact, pageOf, sleep, until, windows }) {
  const root = app.getAppPath()
  const [control] = await until('the control window', () => windows().length && windows()[0].isVisible() && windows())
  const page = pageOf(control)
  await page.painted()
  const bridge = new Proxy({}, { get: (_, name) => (...args) => page.evaluate((name, args) => window.electron[name](...args), name, args) })
  const state = () => page.text('.voice__state'), figure = name => page.text(`[data-key="cell ${name}"] .cell__value`), says = (what, words) => until(what, async () => words.test(await state()), LONG_MS)
  const settled = () => sleep(600) // a button that has just come takes no press
  const press = async (key) => { await page.click(`[data-key="valve ${key}"]`) }
  const isOff = key => page.evaluate(key => document.querySelector(`[data-key="valve ${key}"]`)?.disabled ?? null, key)
  async function type (name, text) {
    const field = `[data-key="valve ${name}"] input`
    await page.click(field)
    await page.evaluate(field => { document.querySelector(field).select() }, field)
    await page.type(text)
    await page.press('Enter')
  }
  /** The page, and what has to be said at every visit */
  async function visit () {
    await page.click('[data-key="page experiments"]')
    await page.click('[data-key="row tool valve"]')
    await settled()
    await press('clear')
    await says('the answer', /^Ready|given$|^Stopped/)
    await settled()
  }
  /** Begins a pulse of 10 s, and waits until the valve is open */
  async function long () {
    const count = changes().length
    await press('one')
    await until('the valve to open', isOpen, LONG_MS)
    return count
  }
  /** What has become of a pulse of 10 s that was ended from outside */
  const wasCut = (count) => { const { widths, isClosed } = since(count); return { ok: widths.length === 1 && widths[0] < 9000 && isClosed, widths: round(widths), isClosed } }

  if (process.env.START === 'third') {
    let count = 0
    await page.atTheFront(async () => {
      await page.click('[data-key="row tool valve"]')
      await until('the page', async () => await state() === 'Is the spout free?')
      await visit()
      count = await long()
    })
    pullOut()
    killTesters(root)
    answer('three-maze', 'I have shut off the water')
    app.once('will-quit', () => {
      const [asked] = dialogs
      check('a_valve_that_nobody_can_close_is_told_although_the_window_has_gone', isOpen() && since(count).widths.length === 1 && dialogs.length === 1 && asked.message === 'The valve may be open', { isOpen: isOpen(), dialogs })
    })
    control.close()
    return until('the program to quit', () => false, LONG_MS)
  }
  if (process.env.START === 'second') {
    const kept = await bridge.getValveTest()
    check('fields_and_points_are_there_at_the_next_start', kept.texts.ms === '10000' && kept.texts.volts === '4.5' && kept.points.length === 1 && kept.points[0].ms === 40, kept)
    check('but_not_that_no_animal_was_there', !JSON.stringify(kept).match(/clear|animal/i))
    let count = 0
    await page.atTheFront(async () => {
      await page.click('[data-key="row tool valve"]')
      await until('the page', async () => await state() === 'Is the spout free?')
      await visit()
      count = await long()
    })
    app.once('will-quit', () => {
      const { ok, ...its } = wasCut(count)
      check('valve_is_closed_before_the_program_ends_with_its_window', ok, its)
    })
    control.close()
    return until('the program to quit', () => false, LONG_MS)
  }

  await page.atTheFront(async () => {
    // ---- one pulse ----
    await page.click('[data-key="row tool valve"]')
    await until('the page', async () => await state() === 'Is the spout free?')
    await settled()
    check('without_a_rig_file_it_is_the_output_of_this_computer', await page.evaluate(() => document.querySelector('[data-key="valve output"] input')?.value) === OUTPUT && await isOff('one'))
    await press('one')
    await sleep(1000)
    check('nothing_opens_before_somebody_has_said_that_no_animal_is_there', !changes().length)
    await press('clear')
    await settled()
    const at = await page.find('[data-key="valve one"]')
    for (let i = 0; i < 3; i++) { // an impatient hand
      control.webContents.sendInputEvent({ type: 'mouseDown', x: Math.round(at.x), y: Math.round(at.y), button: 'left', clickCount: i + 1 })
      control.webContents.sendInputEvent({ type: 'mouseUp', x: Math.round(at.x), y: Math.round(at.y), button: 'left', clickCount: i + 1 })
      await sleep(90)
    }
    await says('the pulse', /^1 pulse given$/)
    const one = since(0), first = changes()[0]
    check('three_quick_presses_give_one_pulse_of_70_ms', one.widths.length === 1 && Math.abs(one.widths[0] - 70) < 15 && one.isClosed && one.volts[0] === 5, { ...one, widths: round(one.widths) })
    check('the_output_was_closed_before_it_opened_at_all', first.volts === 0 && first.channel === OUTPUT, first)

    // ---- a series, and what it weighs ----
    await type('ms', '40')
    await type('pulses', '20')
    await type('every', '150')
    let count = changes().length
    await press('series')
    await says('the series', /^20 pulses given$/)
    const series = since(count), apart = series.begins.slice(1).map((t, i) => t - series.begins[i])
    check('a_series_gives_as_many_pulses_as_were_asked_for', series.widths.length === 20 && series.widths.every(width => width > 38 && width < 80) && series.isClosed, round(series.widths))
    check('and_never_one_too_soon', apart.every(ms => ms >= 149), round(apart))
    const told = Number((await figure('open')).replace('s', '')), was = series.widths.reduce((sum, ms) => sum + ms, 0) / 1000
    check('page_says_how_long_the_valve_really_was_open', Math.abs(told - was) < 0.05 && await figure('pulses') === '20' && await figure('valve') === 'closed', { told, was })
    fact(`pulses of 40 ms: ${round([Math.min(...series.widths), Math.max(...series.widths)]).join(' to ')} ms at the card`)
    await type('weighed', '62')
    await until('the point', async () => await page.count('.point:not(.is-head)') === 1)
    check('water_that_was_weighed_gives_a_point', /3\.1\s?µl/.test(await page.text('.point:not(.is-head)')), await page.text('.point:not(.is-head)'))

    // ---- stopped in the middle ----
    await type('ms', '10000')
    count = await long()
    const design = path.join(root, 'public', 'experiments', ROOMS, `${ROOMS}.experiment.json`), meanwhile = [
      await bridge.openScene(`design:${ROOMS}.experiment.json`, { design }), await bridge.openScene('serial_custom_experiment_hallway04_experiment.py', { config: {}, experimentFile: 'hallway04_experiment.py' }),
      await bridge.openScene('serial_custom_experiment_hallway04_experiment.py', { config: {}, experimentFile: 'hallway04_experiment.py', rehearsal: true })
    ]
    check('no_session_and_no_rehearsal_begins_while_the_valve_is_tested', meanwhile.every(({ isOpen, why }) => !isOpen && /^The valve is being tested/.test(why)) && windows().length === 1, meanwhile)
    check('nor_a_flush_nor_another_output', (await bridge.flushLine(30)).outcome === 'refused' && !(await bridge.chooseForRig('waterOutput', OTHER)).isDone)
    await press('stop')
    await says('Stop', /^Stopped$/)
    let cut = wasCut(count)
    check('stop_closes_the_valve_in_the_middle_of_a_pulse', cut.ok, cut)
    fact(`Stop: open for ${cut.widths[0]} ms of 10 s`)
    await settled()
    count = await long()
    await page.press('Escape')
    await says('Escape', /^Stopped$/)
    cut = wasCut(count)
    check('escape_does_from_the_keyboard', cut.ok, cut)
    await settled()
    count = await long()
    await page.click('[data-key="page serial"]')
    await until('the valve to close', () => !isOpen())
    cut = wasCut(count)
    check('leaving_the_page_does', cut.ok, cut)
    await until('the end of the test', () => page.evaluate(() => document.title === 'three-maze'))

    // ---- a program that dies, and a card that refuses ----
    await visit()
    count = await long()
    const killed = killTesters(root), leftOpen = isOpen()
    await says('the closing', /^The test has failed$/)
    cut = wasCut(count)
    check('another_program_closes_what_a_killed_one_has_left_open', killed.length > 0 && leftOpen && cut.ok, { killed, leftOpen, ...cut })
    check('and_the_page_says_so_without_the_alarm', /Another program has closed the valve/.test(await page.text('.voice__why')) && await page.count('[data-key="water-shut"]') === 0, await page.text('.voice__why'))
    await settled()
    await long()
    pullOut()
    killTesters(root)
    await until('the alarm', async () => await page.count('[data-key="water-shut"]') === 1 && await state() === 'The valve may be open', LONG_MS)
    check('if_the_card_has_gone_too_it_is_the_alarm_of_the_program', isOpen() && await figure('valve') === 'open?' && await isOff('one'), await page.text('.voice__why'))
    delete process.env.THREEMAZE_SIM_DAQ
    await settled()
    await page.click('[data-key="water-shut"]')
    await until('the end of the alarm', async () => await page.count('[data-key="water-shut"]') === 0)
    await type('ms', '70')
    count = changes().length
    await settled()
    await press('one')
    await says('the pulse', /^1 pulse given$/)
    check('the_next_test_closes_it_before_it_opens_it', isDeepStrictEqual(changes().slice(count).map(({ volts }) => volts), [0, 5, 0]), changes().slice(count))
    await type('volts', '10')
    count = changes().length
    await press('one')
    await says('the card', /^The card does not give that voltage$/)
    check('a_voltage_that_the_card_refuses_opens_nothing', !since(count).widths.length && since(0).isClosed)

    // ---- another output ----
    await type('volts', '4.5')
    await type('output', OTHER)
    count = changes().length
    await settled()
    await press('one')
    await says('the pulse', /^1 pulse given$/)
    check('another_output_gets_the_voltage_that_was_typed', since(count).widths.length === 1 && changes().at(-1).channel === OTHER && since(count).volts[0] === 4.5, changes().slice(-3))
    await settled()
    await press('for all')
    await until('the choice', async () => (await bridge.getRigChoice()).waterOutput === OTHER)
    check('it_can_be_taken_for_all_experiments', (await bridge.getRigChoice()).constants.DAQ_DEVICE === 'Dev2')

    // ---- of all that nothing is recorded ----
    check('nothing_of_it_is_a_record', isDeepStrictEqual(await bridge.getSessionRecords(), []) && !fs.existsSync(path.join(root, 'data')) && !fs.existsSync(path.join(process.env.THREEMAZE_SIM_DIR, 'three-maze-data')))

    // ---- the program is quit in the middle ----
    await type('ms', '10000')
    await settled()
    count = await long()
    app.once('will-quit', () => {
      const { ok, ...its } = wasCut(count)
      check('valve_is_closed_before_the_program_that_is_quit_ends', ok, its)
    })
  })
  app.quit()
  await until('the program to quit', () => false, LONG_MS)
}

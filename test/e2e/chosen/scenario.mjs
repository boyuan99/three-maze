// A PC with another port, another card and without the drive that the files name, in the real program, on a desktop that nobody sees
// (lib/own_desktop.py): the operator chooses all three on the page of an experiment, as a person does, and runs sessions of v0.3 and of v1 with them.
// Backend, rig runtime, stimulus windows and pages are the program's own. The Teensy and the card are the simulated ones of ../sim, which write down
// what was opened, and by which name; no drive D: is there for the experiments. The results of each session come in a window of their own, which is looked
// at, too: its trials, a note that is written there, its ends, and what becomes of it when the next one begins and when the program ends. The program is
// started twice with the same user-data folder: what was chosen is there at the second start, and goes when somebody wants it as in the file. Runs in the
// program's main process (designer/hook.cjs).
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { screen } from 'electron'

const HALLWAY = 'hallway04_experiment.py', ROOMS = 'three-rooms'
const PORT = 'COM12', OUTPUT = 'Dev2/ao1'
const START_MS = 60_000

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'))
/** Of a log of the simulated rig one field of all events of a kind, in the order in which they came */
function all (log, event, field) {
  const file = path.join(process.env.THREEMAZE_SIM_DIR, log)
  if (!fs.existsSync(file)) return []
  return fs.readFileSync(file, 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line)).filter(line => line.event === event).map(line => line[field])
}
const ports = () => all('serial.jsonl', 'open', 'port'), outputs = () => all('daq.jsonl', 'add_channel', 'channel')
const isOnly = (those, one) => those.length > 0 && those.every(its => its === one)

export default async function scenario ({ answer, app, check, dir, fact, pageOf, shot, sleep, until, windows }) {
  const root = app.getAppPath(), mice = path.join(dir, '..', 'saved', '小鼠 data')
  const [control] = await until('the control window', () => windows().length && windows()[0].isVisible() && windows())
  const page = pageOf(control)
  await page.painted()
  const bridge = new Proxy({}, { get: (_, name) => (...args) => page.evaluate((name, args) => window.electron[name](...args), name, args) })
  await page.evaluate(() => {
    window.runtimes = []
    window.electron.onRuntime(one => { window.runtimes.push(one) })
  })
  const isOfResults = window => window.webContents.getURL().endsWith('#/results')
  const stimulus = () => windows().find(window => window !== control && !isOfResults(window) && !window.webContents.getURL().startsWith('data:'))
  /** The window of the results, once it is seen with what it shows */
  const resultsOf = words => until(`the results of ${words}`, () => windows().find(window => isOfResults(window) && window.isVisible() && window.getTitle().startsWith(words)), START_MS)
  const isClosed = window => until('the window of the results to close', () => window.isDestroyed())
  const state = () => page.text('.voice__state'), cell = name => page.text(`[data-key="cell ${name}"]`)
  const says = (what, words) => until(what, async () => words.test(await state()), START_MS)
  const settled = () => sleep(600) // a button that has just come takes no press
  /** Presses one of the lines of a menu */
  async function pick (menu, label) {
    await settled()
    await page.click(`[data-key="${menu}"]`)
    await page.click('.menu__item', label)
  }
  /** Types into the field that stands in the place of the menu then */
  async function type (what, text) {
    const field = `input[data-key="own ${what}"]`
    await page.find(field)
    await page.evaluate(field => { document.querySelector(field).select() }, field)
    await page.type(text)
    await page.press('Enter')
    await until(`${what} to be ${text}`, async () => (await bridge.getRigChoice())[what] === text)
  }
  const choose = row => page.click(`[data-key="row experiment ${row}"]`), V03 = `serial_custom_experiment_${HALLWAY}`, V1 = `design:${ROOMS}.experiment.json`

  if (process.env.START === 'second') {
    const kept = await bridge.getRigChoice()
    check('what_was_chosen_is_there_at_the_next_start', isDeepStrictEqual([kept.dataFolder, kept.ballPort, kept.waterOutput], [mice, PORT, OUTPUT]), kept)
    await page.atTheFront(async () => {
      await choose(V03)
      await until('the chosen port', async () => (await cell('Ball'))?.includes(PORT))
      check('and_it_is_marked_on_the_page', /chosen here/.test(await cell('Ball')) && /chosen here/.test(await cell('Data')), await cell('Data'))
      await pick('own ballPort', 'As in the file (COM3)')
      await until('the port of the file', async () => /^Ball\s*COM3/.test(await cell('Ball')))
      check('one_of_them_goes_back_to_the_file', (await bridge.getRigChoice()).ballPort === null && !/chosen here/.test(await cell('Ball')) && /chosen here/.test(await cell('Data')), await cell('Ball'))
    })
    app.quit()
    return until('the program to quit', () => false, START_MS)
  }

  // ---- v0.3, as the operator does it on the page ----
  await page.atTheFront(async () => {
    await choose(V03)
    await until('what the backend says of it', async () => /three-maze-data/.test(await cell('Data')))
    if (fs.existsSync('D:\\')) fact('this PC has a drive D:, so the page does not say that no data can be written')
    else check('page_says_that_no_data_can_be_written', await state() === 'No data can be written' || /is not there$/.test(await state()), await state())
    answer('Choose the folder of the data', mice)
    fs.mkdirSync(mice, { recursive: true })
    await settled()
    if (await page.count('[data-key="act choose-folder"]')) await page.click('[data-key="act choose-folder"]')
    else await pick('own dataFolder', 'Choose another folder')
    await until('the chosen folder', async () => (await cell('Data')).includes('小鼠 data') && /free/.test(await cell('Data')))
    check('the_folder_that_was_chosen_can_be_written', !/cannot be written/.test(await cell('Data')) && await state() !== 'No data can be written', [await state(), await cell('Data')])
    await pick('own ballPort', 'Another port')
    await type('ballPort', PORT)
    await pick('own waterOutput', 'Another output')
    await type('waterOutput', OUTPUT)
    check('nothing_has_been_opened_for_all_that', !ports().length && !outputs().length)
    await page.click('[data-key="animal none"]') // else Run asks which one it is
    await settled()
    await page.click('[data-key="run"]')
    await says('the session', /^Running/)
  })
  const refused = await bridge.chooseForRig('ballPort', 'COM13')
  check('nothing_changes_while_a_session_runs', !refused.isDone && /while a session/.test(refused.why) && refused.choice.ballPort === PORT, refused)
  await until('a reward', () => all('daq.jsonl', 'write', 'value').some(volts => volts > 0), START_MS)
  const dataOf = () => {
    const files = fs.readdirSync(mice), data = files.find(name => /^hallway04_experiment-\d{8}-\d{6}\.txt$/.test(name))
    return { files, data, rows: data ? fs.readFileSync(path.join(mice, data), 'utf8').trimEnd().split('\n') : [] }
  }
  await until('some rows of data', () => dataOf().rows.length > 40) // the first reward can come after two seconds
  await bridge.closeStimulusWindow(HALLWAY)
  await until('the page to say so', async () => /^Ended by itself/.test(await page.text('[data-key="ended"] .voice__state')), START_MS)
  check('session_of_v03_has_opened_the_chosen_port_and_no_other', isOnly(ports(), PORT), ports())
  check('and_the_chosen_output_and_no_other', isOnly(outputs(), OUTPUT), outputs())
  const { files, data, rows } = dataOf()
  check('its_data_lie_in_the_chosen_folder', rows.length > 40 && rows.every(row => row.split('\t').length === 8), { files, rows: rows.length })
  fact(`v0.3: ${rows.length} rows in ${data}`)
  await until('the record of the session', async () => (await bridge.getSessionRecords()).some(one => one.dataFile === path.join(mice, data ?? '')))

  // ---- its results, in a window of their own ----
  const noteOf = async () => (await bridge.getSessionRecords()).find(one => one.dataFile === path.join(mice, data))?.added?.note
  const results = await resultsOf('hallway04, '), shown = pageOf(results)
  await shown.painted()
  await shown.find('.frame')
  const area = screen.getDisplayMatching(control.getBounds()).workArea, at = results.getBounds()
  check('results_come_by_themselves_in_an_ordinary_window_and_leave_the_keyboard', !results.isFocused() && results.getParentWindow() === null && results.isMinimizable() && results.isMaximizable() && results.isClosable() && results.isResizable() &&
    results.getContentBounds().y > at.y + 20 && at.x >= area.x && at.y >= area.y && at.x + at.width <= area.x + area.width && at.y + at.height <= area.y + area.height && control.isVisible(), { at, area, title: results.getTitle() })
  const has = await shown.evaluate(() => ({
    state: document.querySelector('.voice__state').textContent.trim(), name: document.querySelector('h1.name, .fact.is-name').textContent.trim(), trials: Number(document.querySelector('[data-key="cell trials"] .cell__value').textContent),
    frames: document.querySelectorAll('.frame .plan__way').length, ways: document.querySelectorAll('.sum .map__past').length, tabs: [...document.querySelectorAll('[role=tab]')].map(one => one.dataset.key).join()
  }))
  check('they_have_its_trials_with_their_ways', /^Ended by itself/.test(has.state) && has.name === 'hallway04' && has.trials >= 1 && has.frames >= has.trials && has.ways >= 1 && has.tabs === 'tab trials,tab events', has)
  await shot(results, 'results')
  await shot(control, 'ended')
  check('the_page_of_the_control_window_is_at_rest', await page.count('[data-key="sheet"], .sum') === 0 && await page.count('[data-key="animal id"] input') === 1 && await page.evaluate(() => [...document.querySelectorAll('[role=tab]')].map(one => one.dataset.key).join()) === 'tab experiments,tab sessions', await state())
  const may = await shown.evaluate(async () => ({
    node: [typeof require, typeof process].join(), results: await window.electron.openResults('{}', {}, true), records: await window.electron.getSessionRecords(), token: await window.electron.getOperatorToken(), scene: (await window.electron.openScene('hallway', {})).isOpen
  }))
  check('their_page_has_no_node_and_no_way_to_the_valve', isDeepStrictEqual(may, { node: 'undefined,undefined', results: false, records: null, token: null, scene: false }), may)
  await shown.evaluate(() => {
    window.open('http://127.0.0.1:1/')
    location.href = 'http://127.0.0.1:1/'
  })
  await sleep(300)
  check('nothing_leads_out_of_it', windows().length === 2 && isOfResults(results), windows().map(window => window.webContents.getURL()))
  await page.click('[data-key="tab sessions"]')
  await shown.atTheFront(async () => {
    await shown.click('[data-key="write-note"]')
    await shown.find('.line.is-note input')
    await shown.type('Ran well')
    await shown.press('Enter')
    await until('the note', async () => await shown.text('[data-key="note-text"]') === 'Ran well')
  })
  check('a_note_that_is_written_there_is_in_the_list_and_on_the_disk', await until('the list', async () => await page.text('.lines > .row .note') === 'Ran well') && await noteOf() === 'Ran well', await noteOf())
  // Its X while somebody still types
  await shown.atTheFront(async () => {
    await shown.click('[data-key="write-note"]')
    await shown.find('.line.is-note input')
    await shown.evaluate(() => { document.activeElement.select() })
    await shown.type('Ran away')
    results.close()
    await isClosed(results)
  })
  check('its_x_closes_it_alone_and_what_is_being_typed_is_kept', !control.isDestroyed() && control.isVisible() && await until('the note', async () => await noteOf() === 'Ran away'), await noteOf())
  await page.click('.lines > .row .row__name')
  const again = await resultsOf('hallway04, ')
  await pageOf(again).painted()
  await pageOf(again).find('.frame')
  check('a_press_on_its_line_opens_them_again_with_the_trials_and_the_note', again.isFocused() && await pageOf(again).text('[data-key="note-text"]') === 'Ran away' && await pageOf(again).count('.frame .plan__way') === has.frames, { focused: again.isFocused(), note: await pageOf(again).text('[data-key="note-text"]') })
  await pageOf(again).press('Escape')
  await isClosed(again)
  await sleep(200)
  check('escape_closes_it_alone_and_gives_the_keyboard_back', !control.isDestroyed() && windows().length === 1 && control.isFocused(), { focused: control.isFocused() })

  // ---- a rehearsal opens nothing, and its data lie below the folder. It begins with the results of the session open ----
  await page.click('.lines > .row .row__name')
  const open = await resultsOf('hallway04, '), [portsBefore, outputsBefore] = [ports().length, outputs().length]
  let isGone = null
  app.once('browser-window-created', () => { isGone = open.isDestroyed() })
  await page.atTheFront(async () => {
    await settled()
    await page.click('[data-key="close-ended"]')
    await page.click('[data-key="tab experiments"]')
    await choose(V03) // the pointer leaves the place in which the next button comes
    await settled()
    await page.click('[data-key="rehearse"]')
    await says('the rehearsal', /^Rehearsal/)
  })
  check('they_go_before_the_next_stimulus_opens', isGone === true && !windows().some(isOfResults), { isGone })
  await until('its data', () => fs.existsSync(path.join(mice, 'rehearsals')) && fs.readdirSync(path.join(mice, 'rehearsals')).some(name => name.startsWith('rehearsal_hallway04')))
  await bridge.closeStimulusWindow(HALLWAY)
  await until('its end', () => !stimulus())
  const rehearsed = await resultsOf('Rehearsal of hallway04, ')
  check('and_those_of_the_rehearsal_come_in_their_place', isDeepStrictEqual(rehearsed.getBounds(), at) && windows().filter(isOfResults).length === 1, { now: rehearsed.getBounds(), at })
  check('rehearsal_opens_neither_the_port_nor_the_output', ports().length === portsBefore && outputs().length === outputsBefore, [ports(), outputs()])

  // ---- v1, with the rig file of another PC ----
  const free = 'QRSTUVWXYZ'.split('').find(letter => !fs.existsSync(`${letter}:\\`)), rigFile = path.join(root, 'rigs', 'other-pc.json')
  const { $schema: _, ...example } = readJson(path.join(root, 'rigs', 'example-v03-rig.json'))
  fs.writeFileSync(rigFile, JSON.stringify({ ...example, name: 'other-pc', dataRoot: `${free}:/three-maze-data`, safety: { reward: { maxPulseMs: 300, minIntervalMs: 100, maxTotalMsPerSession: 60_000 }, prime: { maxPulseMs: 2000 } } }))
  const bytes = fs.readFileSync(rigFile)
  answer('Choose the rig file', rigFile)
  const rig = await bridge.chooseRig()
  check('rig_file_is_told_with_what_is_chosen', rig.dataRoot === mice && rig.folder?.canWrite && isDeepStrictEqual(rig.problems, []) && isDeepStrictEqual(rig.inFile, { dataFolder: `${free}:\\three-maze-data`, ballPort: 'COM3', waterOutput: 'Dev1/ao0' }), rig)
  await page.atTheFront(async () => {
    await page.find('[data-key="close-ended"]')
    await choose(V1)
    await until('the cells of its rig', async () => (await cell('Ball'))?.includes(PORT) && (await cell('Data')).includes('小鼠 data'))
    check('page_of_v1_shows_the_same_choice', [await cell('Ball'), await cell('Data'), await cell('Water')].every(words => /chosen here/.test(words)), [await cell('Ball'), await cell('Water')])
  })
  const flushed = await bridge.flushLine(40)
  check('flush_opens_the_chosen_output', flushed.outcome === 'done' && outputs().length > outputsBefore && isOnly(outputs(), OUTPUT), flushed)
  const design = path.join(root, 'public', 'experiments', ROOMS, `${ROOMS}.experiment.json`)
  const ran = await until('the session of v1', () => bridge.openScene(V1, { design, allowFailedClock: true }), START_MS)
  const runtime = (await page.evaluate(() => window.runtimes)).at(-1)
  check('session_of_v1_runs', ran.isOpen && runtime !== null, ran)
  await until('some samples', () => fs.readFileSync(path.join(runtime.folder, 'samples.tsv'), 'utf8').split('\n').length > 30, START_MS)
  await bridge.closeStimulusWindow(`${ROOMS}.experiment.json`)
  await until('its end', async () => (await page.evaluate(() => window.runtimes)).at(-1) === null)
  const { status, rig: its, devices } = readJson(path.join(runtime.folder, 'session.json'))
  check('its_data_lie_in_the_chosen_folder_too', status === 'complete' && path.dirname(runtime.folder) === mice && its.data_root === mice, { status, folder: runtime.folder })
  check('its_record_has_what_held_and_what_the_file_has', devices.ball.port === PORT && devices.valve.output === OUTPUT && isDeepStrictEqual(its.replaced, [
    { pointer: '/dataRoot', file: `${free}:/three-maze-data`, value: mice }, { pointer: '/devices/ball/port', file: 'COM3', value: PORT },
    { pointer: '/devices/valve/device', file: 'Dev1', value: 'Dev2' }, { pointer: '/devices/valve/channel', file: 'ao0', value: 'ao1' }
  ]), { replaced: its.replaced, port: devices.ball.port, output: devices.valve.output })
  check('the_rig_file_is_as_it_was_and_so_is_its_copy', bytes.equals(fs.readFileSync(rigFile)) && bytes.equals(fs.readFileSync(path.join(runtime.folder, 'rig.json'))))
  check('it_has_opened_the_chosen_port_and_no_other', ports().length > portsBefore && isOnly(ports(), PORT) && isOnly(outputs(), OUTPUT), [ports(), outputs()])

  // ---- the end of the program, with the results of that session open ----
  const last = await resultsOf('Three rooms, ')
  app.once('will-quit', () => { check('they_go_with_the_control_window', last.isDestroyed() && control.isDestroyed()) })
  control.close()
  await until('the program to quit', () => false, START_MS)
}

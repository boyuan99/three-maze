// Sessions of v1 in the real program, on a desktop that nobody sees (lib/own_desktop.py): the operator chooses the rig
// file, says which animal it is, runs an experiment of the scene designer from the list, and ends it in every way there is. The rig is the
// simulated one of rigs/sim.json; the rig runtime, the stimulus window, its motion worker and the picture are the
// program's own. What each session has written down is read from its folder afterwards. The program is started three
// times with the same user-data folder: each start finds what the first one has chosen, and the session that ran when the
// last one ended, with its control window or by a kill. Runs in the program's main process (designer/hook.cjs) and asks as
// the pages do, through window.electron.
//
// The frames on this desktop follow a timer of Chromium and not the screen, so the frame clock fails its self-test here.
// The first start is asked about that, and the later ones say beforehand that they are to run all the same. With two
// screens that are awake the frames can follow the screen, and nobody is asked: --software-gl keeps them on the timer.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { screen } from 'electron'
import { E2E_DIR, PYTHON, runToEnd } from '../lib/proc.mjs'

/** Three rooms, one behind the other. The simulated ball runs straight ahead, and is in the third after 13 s */
const ROOMS = 'three-rooms'
const DURATION_S = 15
/** From the press on Run to the first sample: the frame clock alone takes 5 s */
const START_MS = 60000
const QUESTION = 'three-maze'
/** Neither a file nor a command line can have its name as it is */
const ANIMAL = { id: "Tom's 小白/7", sex: 'female', birth: '2026-08-31', weight_g: 23.4, notes: 'only for this bench' }

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
/** The rows of a table of a session, by the names of its columns (docs/data-format-v1.md) */
function table (folder, name) {
  const [head, ...rows] = fs.readFileSync(path.join(folder, name), 'utf8').trimEnd().split('\n').filter(line => !line.startsWith('#'))
  return rows.map(row => Object.fromEntries(row.split('\t').map((value, i) => [head.split('\t')[i], value])))
}
const isRunning = (pid) => {
  try { return process.kill(pid, 0) } catch { return false }
}

export default async function scenario ({ answer, app, check, dialogs, dir, expect, fact, kill, pageOf, shot, sleep, until, windows }) {
  const root = app.getAppPath(), left = path.join(dir, '..', 'left-behind.json')
  const sim = path.join(root, 'rigs', 'sim.json'), shipped = path.join(root, 'public', 'experiments', ROOMS, `${ROOMS}.experiment.json`)
  const [control] = await until('the control window', () => windows().length && windows()[0].isVisible() && windows())
  const page = pageOf(control)
  await page.painted()
  await page.find('[data-key="page experiments"]')
  const bridge = new Proxy({}, { get: (_, name) => (...args) => page.evaluate((name, args) => window.electron[name](...args), name, args) })
  await page.evaluate(() => {
    window.runtimes = []
    window.rigs = []
    window.electron.onRuntime(one => { window.runtimes.push(one) })
    window.electron.onRigChanged(one => { window.rigs.push(one) })
  })
  // The control window looks for the backend of v0.3, and nobody answers. And the motion worker may send a last heartbeat while the
  // runtime, whose session is over, closes the link
  expect('WebSocket')
  const runtimes = () => page.evaluate(() => window.runtimes)
  const chooseRig = (file) => { answer('Choose the rig file', file); return bridge.chooseRig() }

  /** What tells of a busy computer only. A processor that draws in the place of a graphics card can be too slow for the last frames */
  const busy = ['worker_late', ...(/software/.test(app.getGPUFeatureStatus().webgl) ? ['last_frames_missing'] : [])]
  /** What a session has written down, and what is left of it */
  function record (runtime) {
    const { status, states, alarms, build, render, runtime: { pid }, task, subject, rig_info: info } = readJson(path.join(runtime.folder, 'session.json'))
    const reasons = states.flatMap(({ reason }) => reason ?? [])
    return { status, reasons, alarms: alarms.filter(({ data }) => !busy.includes(data?.code)).map(({ reason }) => reason), build, render, task, subject, info, isLeft: isRunning(pid), samples: table(runtime.folder, 'samples.tsv').length }
  }
  // The black one that covers the animal's screen after a session is no window of a scene
  const isBlack = (window) => window.webContents.getURL().startsWith('data:')
  const isOfResults = (window) => window.webContents.getURL().endsWith('#/results')
  const stimulus = () => windows().find(window => window !== control && !isBlack(window) && !isOfResults(window)), black = () => windows().find(isBlack)

  /** Runs an experiment and gives its runtime, once it runs */
  async function run (design, more = {}) {
    const began = Date.now(), before = (await runtimes()).length
    const answered = page.evaluate((design, more) => window.electron.openScene('design:bench', { design, ...more }), design, more)
    const { isOpen, why } = await until('the session', () => answered, START_MS)
    const all = (await runtimes()).slice(before).filter(Boolean)
    return { isOpen, why, runtime: all.at(-1), all, seconds: (Date.now() - began) / 1000 }
  }
  const allowed = { allowFailedClock: true }
  const ended = () => until('the end of the session', async () => (await runtimes()).at(-1) === null && !stimulus(), START_MS)
  /** Whether a session ended as it is to: what its record says last, and that nothing is left */
  function endedAs (name, runtime, status, reason) {
    const { build, render, task, info, ...its } = record(runtime)
    check(name, its.status === status && reason.test(its.reasons.at(-1)) && !its.isLeft && !stimulus(), its)
  }

  /** A rehearsal without a rig file, as a person does it on the page: from the press to the list of the sessions */
  async function rehearse () {
    const row = `[data-key="row experiment design:${ROOMS}.experiment.json"]`, voice = () => page.text('.voice__state')
    await page.atTheFront(async () => {
      await page.click(row)
      await until('the experiment to be chosen', async () => await voice() === 'No rig file is chosen')
      await sleep(600) // a button that has just come takes no press
      await page.click('[data-key="rehearse"]')
      await until('the rehearsal', async () => /^Rehearsal/.test(await voice()), START_MS)
    })
    const rehearsal = (await runtimes()).at(-1), rehearsed = () => fs.existsSync(path.join(rehearsal.folder, 'trials.tsv')) ? table(rehearsal.folder, 'trials.tsv') : []
    check('rehearsal_runs_without_a_rig_file_in_a_folder_apart', path.dirname(rehearsal.folder) === path.join(root, 'data', 'rehearsals') && rehearsal.animal === null, rehearsal.folder)
    const its = stimulus(), isBeside = screen.getAllDisplays().length === 1
    check('its_stimulus_is_beside_the_control_window_or_on_a_screen_of_its_own', its.isFullScreen() === !isBeside && its.isVisible(), { bounds: its.getBounds(), isBeside })
    const driver = async () => (await page.text('[data-key="fact ball"]')).trim()
    check('walker_moves_the_animal', /walker$/.test(await driver()), await driver())
    await until('the walker to earn two rewards', () => rehearsed().filter(({ rewards_done: done }) => Number(done) > 0).length >= 2, START_MS)
    await shot(control, 'rehearsal')
    await shot(its, 'rehearsal-stimulus')
    await page.atTheFront(async () => {
      await page.press('Left')
      await until('the keys to take over', async () => /keys$/.test(await driver()))
    })
    const events = fs.readFileSync(path.join(rehearsal.folder, 'events.jsonl'), 'utf8')
    check('and_gives_way_to_the_keys', !events.includes('"drive"') && events.includes('"walker":{"on":true}'))
    await page.atTheFront(async () => {
      await page.click('[data-key="ask-end"]')
      await page.find('[data-key="end"]')
      await sleep(600)
      await page.click('[data-key="end"]')
      await until('the page to say so', async () => /ended/.test(await page.text('[data-key="ended"]') ?? ''), START_MS)
    })
    // Here the frames can keep time (see above)
    const isOutOfTime = /^Rehearsal ended, frames out of time/.test(await page.text('[data-key="ended"]'))
    await ended()
    const { status, alarms, isLeft } = record(rehearsal), { rehearsal: isOne, devices, rig: { name } } = readJson(path.join(rehearsal.folder, 'session.json'))
    check('its_record_says_that_it_was_one', status === 'complete' && isOne === true && !isLeft && name === 'sim' && Object.values(devices).every(({ driver }) => driver === 'simulated'), { status, isOne, name, isLeft })
    check('failed_frame_clock_is_told_and_stops_no_rehearsal', isOutOfTime ? alarms.length === 1 && /a rehearsal runs all the same$/.test(alarms[0]) : !alarms.length, { isOutOfTime, alarms })
    check('no_screen_stays_black_after_it', !black() && !dialogs.length, dialogs)
    const [kept] = await bridge.getSessionRecords()
    check('it_is_among_the_sessions_as_a_rehearsal', kept?.isRehearsal === true && kept.dataFile === rehearsal.folder && kept.animal === null && kept.rewards >= 2 && kept.experimentHash?.length === 64, kept)
    const results = await until('its results', () => windows().find(window => isOfResults(window) && window.isVisible() && window.getTitle().startsWith('Rehearsal of Three rooms, ')), START_MS)
    const isInFront = results.isFocused()
    await pageOf(results).painted()
    await pageOf(results).click('[data-key="tab trials"]')
    check('its_results_are_in_a_window_of_their_own', !isInFront && await until('its trials', async () => await pageOf(results).count('.frame .plan__way') >= 2), results.getTitle())
    await shot(results, 'rehearsal-results')
    await page.atTheFront(async () => {
      await page.find('[data-key="run"]')
      check('it_can_be_rehearsed_again_by_the_same_key_or_run', /Rehearse\s*Ctrl\s*Enter/.test(await page.text('[data-key="rehearse"]')) && !/Ctrl/.test(await page.text('[data-key="run"]')), [await page.text('[data-key="rehearse"]'), await page.text('[data-key="run"]')])
      await page.click('[data-key="close-ended"]')
      await until('the list to know of it', async () => !/not yet/.test(await page.text(`${row} .rehearsed`)))
    })
  }

  if (process.env.START === 'second') {
    const { runtime, own } = readJson(left)
    endedAs('session_that_ran_when_the_window_was_closed_is_complete', runtime, 'complete', /^the control window was closed$/)
    const rig = await bridge.getRig()
    check('rig_file_is_still_chosen', rig?.path === sim && rig.problems.length === 0, rig)
    const { designs } = await bridge.getLibrary()
    check('added_experiment_is_still_on_the_list', designs.at(-1).path === own && designs.at(-1).problem === '', designs.at(-1))

    // A rehearsal on a rig whose ball is on a port, and whose valve is on a card: neither is there, and nobody looks for them
    const real = path.join(root, 'rigs', 'real.json'), v03 = readJson(path.join(root, 'rigs', 'example-v03-rig.json'))
    fs.writeFileSync(real, JSON.stringify({
      ...v03, name: 'real', dataRoot: '../data', devices: { ...v03.devices, ball: { ...v03.devices.ball, port: 'COM250' } }, safety: { reward: { maxPulseMs: 200, minIntervalMs: 50, maxTotalMsPerSession: 60000 } }
    }))
    await chooseRig(real)
    const { isOpen, why, runtime: rehearsed } = await run(shipped, { rehearsal: true })
    check('rehearsal_opens_no_device_of_the_rig', isOpen && rehearsed.folder.startsWith(path.join(root, 'data', 'rehearsals')), { isOpen, why, folder: rehearsed?.folder })
    await until('its first samples', () => table(rehearsed.folder, 'samples.tsv').length > 3)
    await bridge.closeStimulusWindow(`${ROOMS}.experiment.json`)
    await ended()
    const { rehearsal, devices, rig: { name } } = readJson(path.join(rehearsed.folder, 'session.json'))
    check('and_says_so_in_its_record', rehearsal === true && name === 'real' && devices.ball.driver === 'simulated' && devices.ball.profile === 'legacy-v0.3' && devices.valve.driver === 'simulated', { rehearsal, name, devices })
    await chooseRig(sim)

    // Nobody has to walk about in it by keys: that is the scene designer's, and tested there
    await bridge.openDesigner({ file: own, walk: true })
    const designer = pageOf(await until('the scene designer', stimulus))
    await designer.find('.walk__canvas:not(.is-waiting)')
    designer.window.close()
    await until('the scene designer to close', () => !stimulus())

    // The program is killed in the middle of a session: its rig runtime goes on for a moment without it
    fs.writeFileSync(left, JSON.stringify({ runtime: (await run(shipped, allowed)).runtime }))
    kill()
  }
  if (process.env.START === 'third') {
    endedAs('session_that_ran_when_the_program_was_killed_is_aborted', readJson(left).runtime, 'aborted', /^the launcher is gone/)

    // The program is quit in the middle of a session
    const { runtime: last } = await run(shipped, allowed)
    app.once('will-quit', () => endedAs('session_that_ran_when_the_program_was_quit_is_complete', last, 'complete', /^the program was closed$/))
    app.quit()
    return until('the program to quit', () => false, START_MS)
  }

  // ---- the rig file ----
  check('no_rig_file_is_chosen_at_first', await bridge.getRig() === null)
  const none = await run(shipped)
  check('nothing_runs_without_a_rig_file', !none.isOpen && /^No rig file is chosen/.test(none.why) && !none.runtime, none)

  await rehearse()

  const broken = path.join(root, 'rigs', 'broken.json')
  fs.writeFileSync(broken, JSON.stringify({ ...readJson(sim), devices: { ...readJson(sim).devices, ball: { driver: 'simulated', periodUs: 0 } } }))
  const rig = await chooseRig(broken)
  check('broken_rig_file_says_what_is_wrong_and_where', isDeepStrictEqual(rig.problems, ['/devices/ball/deviceId: missing (required)', '/devices/ball/periodUs: 0 is less than the minimum of 1']), rig)
  const refused = await run(shipped)
  check('nothing_runs_with_a_broken_rig_file', !refused.isOpen && /^The rig file broken\.json cannot be used\. \/devices\/ball\/deviceId/.test(refused.why) && !refused.runtime && !stimulus() && isDeepStrictEqual(fs.readdirSync(path.join(root, 'data')), ['rehearsals']), refused)
  fs.writeFileSync(sim, JSON.stringify({ ...readJson(sim), safety: { ...readJson(sim).safety, prime: { maxPulseMs: 60000 } } }))
  const chosen = await chooseRig(sim)
  check('simulated_rig_says_that_it_is_one', chosen.isSimulated && chosen.name === 'sim' && chosen.problems.length === 0 && (await page.evaluate(() => window.rigs)).length === 2, chosen)

  // ---- the line of the valve, before the first animal ----
  const flushed = await bridge.flushLine(40)
  check('line_of_the_valve_can_be_flushed', flushed.outcome === 'done' && flushed.ms >= 40 && !flushed.mayBeOpen, flushed)
  const long = bridge.flushLine(60000), meanwhile = await run(shipped)
  check('nothing_runs_while_it_is', !meanwhile.isOpen && /is being flushed/.test(meanwhile.why) && !meanwhile.runtime, meanwhile)
  await bridge.stopFlush()
  const { outcome, mayBeOpen } = await long
  check('and_it_ends_when_somebody_stops_it', ['truncated', 'refused'].includes(outcome) && !mayBeOpen, { outcome, mayBeOpen })

  // ---- from the list to its end ----
  const { designs } = await bridge.getLibrary(), entry = designs.find(({ file }) => file === `${ROOMS}.experiment.json`)
  check('experiment_is_on_the_list_with_its_worlds', entry?.path === shipped && entry.isShipped && entry.problem === '' && entry.worlds.length === 3, entry)
  // An edit that the next start reads from the file
  const text = fs.readFileSync(shipped, 'utf8')
  const edited = JSON.parse(text)
  edited.task.end.maxDuration = DURATION_S
  // It ships with a setting, the size of its rewards, and without a button
  edited.task.buttons = { drops: { label: 'Two drops', do: [{ reward: { durationMs: 30 } }, { reward: { durationMs: 30 } }] } }
  fs.writeFileSync(shipped, JSON.stringify(edited, null, 2))

  answer(QUESTION, 'Do not run')
  const first = await run(entry.path)
  const [{ message: asked } = {}] = dialogs.slice(-1)
  check('failed_frame_clock_is_asked_about', asked === 'The frames of the stimulus do not keep time.' && !first.isOpen && /^The frame clock did not pass its self-test: /.test(first.why), { asked, ...first })
  const it = record(first.runtime)
  check('and_the_session_has_ended_before_its_first_sample', it.status === 'aborted' && it.samples === 0 && !it.isLeft && !stimulus(), it)

  answer(QUESTION, 'Run all the same')
  const whole = await run(entry.path, { subject: ANIMAL })
  check('it_runs_all_the_same_if_the_operator_says_so', whole.isOpen && whole.all.length === 2, { isOpen: whole.isOpen, why: whole.why, sessions: whole.all.length })
  fact(`from the press on Run to the first sample: ${(whole.seconds - first.seconds).toFixed(1)} s`)
  const window = stimulus()
  const own = screen.getDisplayMatching(control.getBounds()), on = screen.getAllDisplays().find(({ id }) => id !== own.id) ?? own
  check('stimulus_fills_its_screen', window.isFullScreen() && isDeepStrictEqual(window.getBounds(), on.bounds), { bounds: window.getBounds(), on: on.bounds })
  check('keyboard_stays_with_the_operator', on === own || control.isFocused())
  const shown = await bridge.shownScene()
  check('control_window_knows_what_runs', shown.design?.path === shipped && shown.design.content.includes(`"maxDuration": ${DURATION_S}`) && shown.experimentFile === entry.file, { ...shown, design: shown.design?.name })
  // Whoever has the token can open the valve
  const { token } = whole.runtime
  const commands = execFileSync('powershell', ['-NoProfile', '-Command', '(Get-CimInstance Win32_Process).CommandLine'], { encoding: 'utf8', windowsHide: true, maxBuffer: 1e8 })
  const places = { commands, address: window.webContents.getURL(), log: fs.readFileSync(path.join(dir, 'main.log'), 'utf8') }
  check('token_stands_nowhere', /threemaze\.runtime\.process/.test(commands) && Object.values(places).every(text => !text.includes(token)), Object.keys(places).filter(place => places[place].includes(token)))
  // Which animal it is every user of the computer could read there
  const told = [ANIMAL.id, ANIMAL.notes, '小白'], handover = path.join(app.getPath('userData'), 'handover')
  const read = Object.keys(places).flatMap(place => told.filter(words => places[place].includes(words)).map(words => `${place}: ${words}`))
  check('animal_stands_on_no_command_line_and_in_no_log', !read.length && whole.runtime.animal === ANIMAL.id, { read, animal: whole.runtime.animal })
  check('nothing_is_left_of_what_the_runtime_was_told', !fs.existsSync(handover), fs.existsSync(handover) && fs.readdirSync(handover))
  await ended()
  const { status, reasons, alarms, isLeft, samples, build, render, task, subject, info } = record(whole.runtime)
  check('session_runs_to_the_end_of_its_task', status === 'complete' && /^the task has ended \(maxDuration\)$/.test(reasons[0]) && !isLeft && !stimulus(), { status, reasons, isLeft })
  check('its_record_says_that_the_clock_had_failed_and_that_this_was_allowed', alarms.length === 1 && /^the frame clock did not pass .*the launcher has allowed that/.test(alarms[0]), alarms)
  check('record_has_the_animal_as_it_was_said', isDeepStrictEqual(subject, { ...subject, ...ANIMAL }), subject)
  check('and_the_displays_and_graphics_cards_of_this_computer', info?.displays?.length === screen.getAllDisplays().length && info.gpu?.devices?.length > 0, info)
  check('animal_is_offered_again', (await bridge.getAnimals()).animals[0]?.subject.id === ANIMAL.id && record(first.runtime).subject === null)
  const poses = table(whole.runtime.folder, 'pose.tsv'), trials = table(whole.runtime.folder, 'trials.tsv'), frames = table(whole.runtime.folder, 'frames.tsv')
  check('every_sample_has_its_pose', samples > 100 && poses.length === samples, { samples, poses: poses.length })
  check('its_trials_lead_through_its_worlds', isDeepStrictEqual(trials.map(({ world }) => world), ['greyRoom', 'blueRoom', 'redRoom']), trials)
  check('its_frames_are_recorded', frames.length > 300 && new Set(frames.map(({ world }) => world)).size === 3, frames.length)
  check('picture_has_the_settings_of_the_rig_file', render?.settings?.displayMode === 'smooth' && render.settings.eyeHeight === 3.7, render?.settings)
  check('record_names_the_experiment_and_the_build', JSON.stringify(task).includes(ROOMS) && build.kind === 'rig' && /^[0-9a-f]{64}$/.test(build.dist_sha256), { task, build })
  fact(`${samples} samples, ${frames.length} frames`)

  // ---- the screen of the animal, once the session is over ----
  if (on !== own) {
    const cover = black()
    // By a pixel or two Windows makes it larger, where a screen is not scaled by a whole number
    const { x, y, width, height } = cover?.getBounds() ?? {}, isWhole = x === on.bounds.x && y === on.bounds.y && [width - on.bounds.width, height - on.bounds.height].every(more => more >= 0 && more <= 3)
    check('screen_of_the_animal_stays_black', cover?.isVisible() && cover.isAlwaysOnTop() && isWhole, { cover: { x, y, width, height }, on: on.bounds })
    check('and_that_is_no_session', await bridge.shownScene() === null && !(await bridge.getSceneWindowState()).open && control.isFocused())
    const { bounds } = on, next = await run(entry.path, allowed)
    check('next_stimulus_takes_its_place', next.isOpen && !black() && isDeepStrictEqual(stimulus().getBounds(), bounds), { isOpen: next.isOpen, why: next.why, isBlack: Boolean(black()) })
    await bridge.closeStimulusWindow(entry.file)
    check('it_is_black_again_after_an_end_from_the_page', Boolean(black()) && !stimulus())
    await bridge.freeScreen()
    check('operator_can_give_it_free', !black() && windows().every(window => window === control || isOfResults(window)), windows().length)
  } else fact('one screen only: that it stays black after a session was not tried')

  // ---- as the operator does it, on the page ----
  const field = (name) => `[data-key="animal ${name}"] input`, state = () => page.text('.voice__state')
  const settled = () => sleep(600) // a button that has just come takes no press
  await page.atTheFront(async () => {
    await page.find('[data-key="close-ended"]')
    await settled()
    await page.click('[data-key="close-ended"]')
    await page.click(`[data-key="row experiment design:${ROOMS}.experiment.json"]`)
    await until('the question', async () => await state() === 'Which animal?')
    await page.click(field('id'))
    await page.type('M0417')
    await page.press('Enter')
    await page.click(field('weight_g'))
    await page.type('24,6')
    await page.press('Enter')
    const setting = '[data-key="start rewardMs"] input'
    await page.evaluate(setting => { document.querySelector(setting).select() }, setting)
    await page.click(setting)
    await page.evaluate(setting => { document.querySelector(setting).select() }, setting)
    await page.type('45')
    await page.press('Enter')
    await until('the page to be ready', async () => /^(Ready|Simulated)/.test(await state()))
    await settled()
    await page.press('Control+Enter')
    // Nobody is asked by a dialog: what helps stands where it is said why
    await page.find('[data-key="run anyway"]')
    check('page_says_why_a_start_has_failed_and_offers_what_helps', dialogs.at(-1).message === asked, await page.text('.voice'))
    await settled()
    await page.click('[data-key="run anyway"]')
    await until('the start on the page', async () => await state() === 'Starting')
    // The path of the data is longer than its cell here, as on most computers
    const wide = await page.evaluate(() => [...document.querySelectorAll('.cells .cell__value')].filter(value => value.scrollWidth > value.clientWidth + 1).map(value => value.textContent))
    check('what_a_start_opens_stays_in_its_cells', !wide.length && /data$/.test(await page.text('[data-key="cell Data"] .cell__value')), wide)
    await until('the session to run', async () => (await runtimes()).at(-1) !== null && await state() !== 'Starting' && stimulus(), START_MS)
  })
  const byHand = (await runtimes()).at(-1)
  await until('the first samples', () => record(byHand).status === 'running' && record(byHand).samples > 0, START_MS)
  await page.atTheFront(async () => {
    await page.find('[data-key="action drops"], [data-key="actions-menu"]')
    await settled()
    await page.press('Control+Shift+1')
    await until('what came of the button', async () => await page.count('[data-key="module events"]') && /Two drops/.test(await page.text('[data-key="module events"]')))
  })
  // While it runs the last line may be half written
  const linesOf = (name) => fs.readFileSync(path.join(byHand.folder, name), 'utf8').split('\n').slice(0, -1).map(line => JSON.parse(line))
  await until('its water', () => linesOf('commands.jsonl').filter(({ kind }) => kind === 'outcome').length >= 2)
  await bridge.closeStimulusWindow(entry.file)
  await ended()
  const pressed = linesOf('events.jsonl').filter(({ src, data }) => src === 'operator' && data?.action?.press).map(({ data }) => [data.action.press, data.outcome])
  const drops = linesOf('commands.jsonl').filter(({ data }) => data?.button === 'drops').map(({ width_us: width }) => width)
  check('button_of_the_experiment_gives_what_it_says', isDeepStrictEqual(pressed, [['drops', 'done']]) && isDeepStrictEqual(drops, [30000, 30000]), { pressed, drops })
  check('session_begins_with_the_setting_that_was_typed', isDeepStrictEqual(readJson(path.join(byHand.folder, 'session.json')).settings, { rewardMs: 45 }))
  const { subject: typed, status: itsEnd } = record(byHand)
  check('record_has_the_animal_that_was_typed_on_the_page', itsEnd === 'complete' && typed?.id === 'M0417' && typed.weight_g === 24.6, { typed, itsEnd })

  // ---- the other ends ----
  const byOperator = await run(entry.path, allowed)
  const acked = await page.evaluate(({ url, token }) => new Promise((resolve, reject) => {
    const link = new WebSocket(url)
    const send = (type, id, data) => link.send(JSON.stringify({ type, t: Math.round(performance.now() * 1000), id, data }))
    link.onopen = () => send('hello', 'h1', { protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'three-maze-bench', version: '0' }, operator_token: token })
    link.onmessage = ({ data }) => {
      const { type, re } = JSON.parse(data)
      if (re === 'h1') send('command', 'c1', { action: { endSession: {} } })
      if (re === 'c1') resolve(type)
    }
    link.onerror = () => reject(new Error('no link to the rig runtime'))
  }), byOperator.runtime)
  await ended()
  check('operator_can_end_it_over_the_link', acked === 'ack', acked)
  endedAs('session_that_the_operator_has_ended_is_complete', byOperator.runtime, 'complete', /^an operator ended the session/)

  const closed = await run(entry.path, allowed)
  stimulus().focus()
  await runToEnd('Alt + F4', PYTHON, [path.join(E2E_DIR, 'lib', 'alt_f4.py'), String(stimulus().getNativeWindowHandle().readUInt32LE(0))])
  await ended()
  endedAs('session_whose_window_was_closed_is_aborted', closed.runtime, 'aborted', /^the stimulus window was closed$/)

  const small = await run(entry.path, allowed)
  stimulus().minimize()
  await ended()
  endedAs('session_whose_window_was_minimised_is_aborted', small.runtime, 'aborted', /^the stimulus window was minimised$/)

  // ---- an experiment from somewhere else on the disk ----
  const lab = path.join(dir, '..', 'saved', '实验 设计'), mine = path.join(lab, '迷宫 第一版.experiment.json')
  fs.cpSync(path.dirname(shipped), lab, { recursive: true })
  fs.renameSync(path.join(lab, `${ROOMS}.experiment.json`), mine)
  check('experiment_from_elsewhere_comes_to_the_list', isDeepStrictEqual(await bridge.addDesign(mine), { isDone: true, why: '' }) && (await bridge.getLibrary()).designs.at(-1).path === mine)
  fs.writeFileSync(mine, text.replace('"initialWorld": "greyRoom"', '"initialWorld": "gryRoom"'))
  const wrong = await run(mine, allowed)
  check('one_with_a_mistake_is_refused_in_words', !wrong.isOpen && /^The experiment Three rooms cannot run\. .*gryRoom/.test(wrong.why) && !wrong.runtime, wrong)
  // Only the motion worker notices this, before it has joined the session
  const astray = JSON.parse(text)
  astray.worlds.greyRoom.spawns.start.position = [0, 0, 9999]
  fs.writeFileSync(mine, JSON.stringify(astray))
  const nowhere = await run(mine, allowed)
  check('one_whose_animal_cannot_start_is_refused_at_once_with_the_reason', !nowhere.isOpen && /^The stimulus window cannot show the experiment: .* has no floor/.test(nowhere.why) && nowhere.seconds < 30 && !stimulus(), nowhere)
  fs.writeFileSync(mine, text)
  const last = await run(mine, allowed)
  check('experiment_from_elsewhere_runs', last.isOpen, last)
  await sleep(500)

  // ---- the window is closed in the middle of it, and with it the program ends ----
  fs.writeFileSync(left, JSON.stringify({ runtime: last.runtime, own: mine }))
  page.evaluate(() => { window.electron.closeWindow() }).catch(() => {}) // the page is gone before it hears the answer
  await until('the program to quit', () => false, START_MS)
}

// The control window and the stimulus window in the real program, on a desktop that nobody sees
// (lib/own_desktop.py): the windows are really shown there, one of them has the keyboard, the menu's keys act, and
// the stimulus is full screen. A session is a stimulus window here, whose page finds no backend: what the operator
// presses in both windows, the X of the control window, a page of it that hangs, one that dies. That a session runs
// its page is told in the place of the backend. The program is started twice with the same user-data folder: the
// second start finds the window, its theme and the records as the first one has left them. Runs in the program's main
// process (designer/hook.cjs) and asks as the pages do, through window.electron.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { app, nativeTheme, screen } from 'electron'
import { childEnv, E2E_DIR, PYTHON, runToEnd } from '../lib/proc.mjs'

const EXPERIMENT = 'hallway04_experiment.py'
const ID = `serial_custom_experiment_${EXPERIMENT}`
const RECORD = { sessionId: 'hallway04_experiment-1766650000000', startedAt: 1766650000000, trials: 112 }
const GONE = 12345 // no screen has this id
/** What lies in the recycle bin of Windows under a name that no other file has, since a moment: the file, and its note of where it came from */
function inTheBin (name, since) {
  const bin = path.join(path.parse(app.getPath('userData')).root, '$Recycle.Bin'), found = []
  for (const user of fs.readdirSync(bin)) {
    let notes = []
    try { notes = fs.readdirSync(path.join(bin, user)).filter(one => one.startsWith('$I')).map(one => path.join(bin, user, one)) } catch { /* that of somebody else */ }
    for (const note of notes) {
      // What the person at this computer has thrown away before is not looked at
      if (fs.statSync(note, { throwIfNoEntry: false })?.mtimeMs >= since && fs.readFileSync(note).includes(Buffer.from(name, 'utf16le'))) found.push(note.replace(/\$I(?=[^\\]*$)/, '$R'), note)
    }
  }
  return found
}
/** What is there as soon as the page of the control window is */
const BAR = '[data-key="page experiments"]'
/** What the backend would tell of the session, as far as its page asks for it */
const STATUS = {
  state: 'running', sessionId: 'hallway04_experiment-1766660000000', experiment: EXPERIMENT, maze: 'Hallway04', startedAt: 1766660000000,
  trials: 3, rewards: 3, manualRewards: 0, waterMs: 210, samples: { count: 900, perSecond: 20, ageMs: 40 }, port: 'COM3', valve: { available: true },
  window: { connected: true, ageMs: 20, fps: 60, lateFrames: 0, warnings: [] }, position: { x: 0, z: 0, y: 0.5, heading: 0, speed: 0 },
  frozen: false, blank: false, steps: ['endSession'], settings: [], actions: []
}
/** Those of the menu that Electron gives every window, and Alt + F, which opens it */
const KEYS = ['Control+R', 'Control+Shift+R', 'F5', 'Control+F5', 'Control+W', 'Control+Plus', 'Control+-', 'Control+0', 'Control+M', 'F11', 'Alt+F']

export default async function scenario ({ answer, check, dialogs, dir, expect, fact, opened, pageOf, sleep, until, windows }) {
  const left = path.join(dir, '..', 'left-behind.json')
  expect('WebSocket') // the pages of both windows look for the backend, and nobody answers
  const [control] = await until('the control window', () => windows().length && windows()[0].isVisible() && windows())
  const page = pageOf(control)
  await page.painted()
  await page.find(BAR)
  /** What the page can ask of the main process, asked from here: bridge.getTheme() is its window.electron.getTheme() */
  const bridge = new Proxy({}, { get: (_, name) => (...args) => page.evaluate((name, args) => window.electron[name](...args), name, args) })
  const ground = (of = page) => of.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const isDark = (of = page) => of.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const place = () => { const { x, y, width, height } = control.getBounds(); return [x, y, width, height] }
  /** Alt + F4 as Windows sends it to a window */
  const altF4 = async (window) => {
    window.focus()
    await runToEnd('Alt + F4', PYTHON, [path.join(E2E_DIR, 'lib', 'alt_f4.py'), String(window.getNativeWindowHandle().readUInt32LE(0))])
    await sleep(200)
  }

  if (process.env.START === 'second') {
    const { place: last, primary } = JSON.parse(fs.readFileSync(left, 'utf8'))
    check('window_is_where_it_was_and_as_large', isDeepStrictEqual(place(), last), { now: place(), last })
    check('theme_is_kept', await bridge.getTheme() === 'dark' && await isDark() && await ground() === 'rgb(19, 18, 17)', await ground())
    // Beside that of the session of which the page was told
    const records = await bridge.getSessionRecords()
    check('records_are_kept', records.some(one => isDeepStrictEqual(one, RECORD)), records)
    // The chosen screen is gone: as without a choice
    const { id, isOwn } = await bridge.stimulusDisplay()
    check('a_screen_that_is_gone_is_no_place_for_a_stimulus', await bridge.getPreferredDisplay() === GONE && isOwn === (screen.getAllDisplays().length === 1), { id, isOwn, primary })
    check('no_file_was_damaged', isDeepStrictEqual(await bridge.getStoreProblems(), []))
    control.close()
    return until('the program to quit without a question', () => false)
  }

  // ---- the window ----
  const { workArea: area } = screen.getPrimaryDisplay()
  const [width, height] = [Math.min(1440, area.width), Math.min(900, area.height)]
  const middle = [area.x + Math.round((area.width - width) / 2), area.y + Math.round((area.height - height) / 2), width, height]
  check('opens_in_the_middle_of_the_main_screen', isDeepStrictEqual(place(), middle), { now: place(), middle })
  const bar = await page.evaluate(() => ({ isVisible: navigator.windowControlsOverlay.visible, height: navigator.windowControlsOverlay.getTitlebarAreaRect().height }))
  check('buttons_of_the_system_lie_over_the_bar_of_the_page', bar.isVisible && bar.height === 43, bar)
  const own = screen.getDisplayMatching(control.getBounds())
  const told = (await bridge.getDisplays()).map(({ id, isOwn, pixels: { width, height } }) => [id, isOwn, width % 2 + height % 2])
  check('page_knows_the_screens', isDeepStrictEqual(told, screen.getAllDisplays().map(({ id }) => [id, id === own.id, 0])), told)
  const system = await bridge.getTheme()
  await bridge.setTheme('light')
  const light = [await isDark(), await ground()]
  await bridge.setTheme('dark')
  check('theme_is_that_of_the_page', system === 'system' && isDeepStrictEqual([...light, await isDark(), await ground()], [false, 'rgb(251, 251, 250)', true, 'rgb(19, 18, 17)']), light)

  // ---- the keys of the hidden menu, while no session runs ----
  let loads = 0
  control.webContents.on('did-finish-load', () => { loads++ })
  /** What a key has done to a window: one that is to do nothing has 150 ms for it, one that `acts` as long as a busy PC takes */
  const doneBy = async (window, key, { acts = false } = {}) => {
    const state = () => ({
      loads, zoom: window.webContents.getZoomLevel(), isClosed: window.isDestroyed(), isFull: window.isFullScreen(), isSmall: window.isMinimized(),
      size: window.getContentSize()
    })
    window.focus()
    const before = state()
    const changes = () => Object.entries(window.isDestroyed() ? { isClosed: true } : state()).filter(([what, now]) => !isDeepStrictEqual(now, before[what])).map(([what]) => `${key}: ${what}`)
    await pageOf(window).press(key)
    await (acts ? until(`${key} to act`, () => changes().length) : sleep(150))
    return changes()
  }
  const zoomed = [...await doneBy(control, 'Control+Plus', { acts: true }), ...await doneBy(control, 'Control+0', { acts: true })]
  await page.press('Control+R')
  await until('the page to load again', () => loads)
  check('keys_of_the_menu_act_while_no_session_runs', isDeepStrictEqual(zoomed, ['Control+Plus: zoom', 'Control+0: zoom']), zoomed)
  await page.find(BAR)

  // ---- a session ----
  const { experiments, mazes } = await bridge.getLibrary()
  const { maze } = experiments.find(({ file }) => file === EXPERIMENT)
  const { content, basePath } = mazes.find(({ name }) => name === maze)
  const given = { config: { ...JSON.parse(content), _basePath: basePath }, basePath, experimentFile: EXPERIMENT }
  expect('Backend connection error')
  const starts = await page.evaluate((id, given) => Promise.all([
    window.electron.openScene(id, given), window.electron.openScene('serial_custom_2', { ...given, config: { name: 'Another', objects: [] }, rehearsal: true })
  ]), ID, given)
  check('one_of_two_starts_opens_a_window', isDeepStrictEqual(starts, [
    { isOpen: true, why: '' }, { isOpen: false, why: `The window of a session is open already (${EXPERIMENT}). Close it first.` }]), starts)
  const stimulusOf = () => windows().find(window => window !== control)
  const stimulus = stimulusOf()
  await until('the stimulus', () => stimulus.isVisible())
  await sleep(500)
  const screens = screen.getAllDisplays()
  const isAlone = screens.length > 1
  const on = screens.find(({ id }) => id !== own.id) ?? own
  check('stimulus_fills_the_screen_that_the_control_window_is_not_on', stimulus.isFullScreen() && isDeepStrictEqual(stimulus.getBounds(), on.bounds), { bounds: stimulus.getBounds(), on: on.bounds })
  check('keyboard_stays_with_the_operator', isAlone ? control.isFocused() : stimulus.isFocused(), { control: control.isFocused(), stimulus: stimulus.isFocused(), screens: screens.length })
  const picture = pageOf(stimulus)
  const size = await picture.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const shown = await bridge.shownScene()
  check('control_window_knows_what_the_stimulus_was_given', isDeepStrictEqual(shown, { id: ID, ...given, rehearsal: false, settings: null, size }), { ...shown, config: shown?.config.name, size })

  /** Frames that the stimulus draws in a second */
  const rate = () => picture.evaluate(() => new Promise(resolve => {
    const from = performance.now()
    let frames = 0
    const count = (now) => now - from < 2000 ? (frames++, requestAnimationFrame(count)) : resolve(frames / (now - from) * 1000)
    requestAnimationFrame(count)
  }))
  control.focus()
  await sleep(200)
  const behind = await rate()
  stimulus.focus()
  await sleep(200)
  const front = await rate()
  fact(`stimulus: ${behind.toFixed(1)} frames/s while the control window has the keyboard, ${front.toFixed(1)} while it has it itself`)
  check('stimulus_is_drawn_as_fast_without_the_keyboard', behind > 0.8 * front, { behind, front })

  // ---- the keys, while the session runs ----
  let pictures = 0
  stimulus.webContents.on('did-start-navigation', () => { pictures++ })
  const done = []
  for (const window of [stimulus, control]) for (const key of KEYS) if (!window.isDestroyed()) done.push(...await doneBy(window, key))
  check('no_key_of_the_menu_does_anything_during_a_session', done.length === 0 && pictures === 0, { done, pictures })
  check('nor_can_the_stimulus_be_zoomed_by_the_wheel', await (async () => {
    stimulus.webContents.sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: 0, deltaY: 240, wheelTicksY: 2, canScroll: true, modifiers: ['control'] })
    await sleep(150)
    return stimulus.webContents.getZoomLevel() === 0
  })())

  // ---- a page that is led away, one that dies, and the X, while the session runs ----
  await page.evaluate(() => {
    window.open('http://127.0.0.1:1/')
    location.href = 'http://127.0.0.1:1/'
  })
  await sleep(300)
  check('nothing_leads_out_of_the_program', windows().length === 2 && await bridge.getOperatorToken() !== null, windows().map(window => window.webContents.getURL()))
  const again = () => new Promise(resolve => control.webContents.once('did-finish-load', () => resolve(Date.now())))
  let loaded = again()
  answer('three-maze', 'Keep running')
  const died = Date.now()
  control.webContents.forcefullyCrashRenderer()
  control.close() // a dead page cannot say that it has heard, and the next one is not asked
  const back = await until('the page again', () => loaded) - died
  await page.find(BAR)
  fact(`a dead page of the control window is there again after ${back} ms`)
  check('page_that_dies_is_loaded_again_at_once', back < 3000, back)
  const goesOn = async () => !stimulus.isDestroyed() && isDeepStrictEqual(await bridge.shownScene(), shown) && (await bridge.getSceneWindowState()).open
  check('session_goes_on_and_the_new_page_finds_it', await goesOn())
  await until('the question of the main process', () => dialogs.length === 1)
  await sleep(300)
  check('keep_running_keeps_both_windows', !control.isDestroyed() && await goesOn())

  await page.evaluate((status) => {
    window.WebSocket = class {
      readyState = 1
      constructor () { setTimeout(() => { this.onopen(); this.tell('connected', {}) }) }
      tell (type, data, requestId) { this.onmessage({ data: JSON.stringify({ type, data, requestId }) }) }
      send (text) {
        const { type, requestId } = JSON.parse(text)
        if (type === 'observe') this.tell('observing', { session: status, events: [] }, requestId)
      }
      close () {}
    }
  }, STATUS)
  await page.find('[data-key="ask-end"]')
  const asks = () => page.count('[data-key="keep"]')
  control.close()
  await sleep(2500)
  check('page_asks_when_the_x_is_pressed_during_a_session', !control.isDestroyed() && await asks() === 1 && dialogs.length === 1)
  await page.press('Escape')
  await until('the question to go', async () => !await asks())
  await altF4(control)
  check('alt_f4_asks_as_the_x_does', !control.isDestroyed() && await asks() === 1)

  await page.evaluate(() => { setTimeout(() => { for (;;); }, 0) }) // it hangs
  await sleep(200)
  answer('three-maze', 'Load the window again')
  loaded = again()
  const pressed = Date.now()
  control.close()
  await until('the question of the main process', () => dialogs.length === 2)
  const silence = Date.now() - pressed
  await until('the page again', () => loaded.then(() => true))
  await page.find(BAR)
  check('main_process_asks_for_a_page_that_hangs', silence >= 2000 && silence < 4000 && dialogs[1].message === 'This window does not answer.', { silence, ...dialogs[1] })
  check('a_page_that_hung_is_loaded_again_beside_the_session', await goesOn())

  // ---- both windows on one screen ----
  check('stimulus_window_closes', await bridge.closeStimulusWindow(EXPERIMENT) && stimulus.isDestroyed() && await bridge.shownScene() === null)
  await page.evaluate((own) => {
    window.electron.setPreferredDisplay(own)
    window.covered = []
    window.electron.onStimulusCovered((is, how) => { window.covered.push([is, how]) })
  }, own.id)
  await bridge.openScene(ID, given)
  const second = stimulusOf()
  await until('the stimulus', () => second.isVisible() && second.isFocused())
  control.focus()
  await sleep(200)
  const isShown = await bridge.showStimulus()
  await sleep(200)
  const covered = await page.evaluate(() => window.covered)
  check('says_when_it_hides_the_stimulus', isShown && second.isFocused() && isDeepStrictEqual(covered, [[true, 'covered'], [false, null]]), { covered, focused: second.isFocused() })
  second.minimize()
  await until('news of the minimised stimulus', () => page.evaluate(() => window.covered.at(-1)[1] === 'minimised'))
  const small = (await bridge.shownScene()).size
  await bridge.showStimulus()
  await until('the stimulus', () => second.isVisible() && second.isFocused())
  check('stimulus_comes_back_full_screen', second.isFullScreen() && isDeepStrictEqual(second.getBounds(), own.bounds), second.getBounds())
  check('minimised_stimulus_keeps_its_size', isDeepStrictEqual(small, { width: own.bounds.width, height: own.bounds.height }), small)
  await altF4(second)
  check('alt_f4_closes_the_stimulus_without_a_question', second.isDestroyed() && control.isFocused() && dialogs.length === 2)
  await bridge.openScene(ID, given)
  const third = stimulusOf()
  await until('the stimulus', () => third.isVisible())

  // ---- the program started once more, while it runs ----
  control.minimize()
  const elsewhere = path.join(dir, 'started-again') // it would write over the notes of this one
  fs.mkdirSync(elsewhere)
  const twin = await runToEnd('the program', process.execPath, ['-r', path.join(E2E_DIR, 'designer', 'hook.cjs'), app.getAppPath()], { env: childEnv({ OUT_DIR: elsewhere }), timeoutMs: 20000 })
  await until('the control window', () => control.isVisible() && control.isFocused())
  check('a_second_start_ends_and_shows_the_window_of_the_first', twin.code === 0 && windows().length === 2 && !third.isDestroyed(), { code: twin.code, windows: windows().length })

  // ---- what is asked of the system ----
  await page.evaluate(() => {
    window.moved = []
    window.electron.onDisplaysChanged(displays => { window.moved.push(displays.find(({ isOwn }) => isOwn).id) })
  })
  const place1 = control.getBounds()
  control.setBounds({ ...place1, x: on.workArea.x + 50 })
  await sleep(200)
  control.setBounds(place1)
  await sleep(200)
  const moved = await page.evaluate(() => window.moved)
  check('page_hears_of_another_screen', isDeepStrictEqual(moved, isAlone ? [on.id, own.id] : []), moved)
  check('folders_open', await bridge.openFolder('mazes') && await bridge.openFolder('experiments') && !await bridge.openFolder('electron') &&
    isDeepStrictEqual(opened.map(folder => path.relative(app.getAppPath(), folder)), [path.join('public', 'mazes'), 'experiments']), opened)
  control.focus()
  check('no_attention_is_asked_for_a_window_that_has_it', await bridge.askAttention(true))

  // ---- a rehearsal that is deleted: its files are in the recycle bin of Windows, and those beside them where they were ----
  const name = `rehearsal_${randomUUID()}-20251225-090000`, folder = path.join(dir, 'three-maze-data', 'rehearsals')
  // As a path is of which somebody has written the beginning by hand, with slashes: Electron itself takes none of these
  const rehearsal = { ...RECORD, sessionId: 'rehearsal', isRehearsal: true, dataFile: path.join(folder, `${name}.txt`).replaceAll('\\', '/') }
  const began = Date.now() - 2000
  fs.mkdirSync(folder, { recursive: true })
  for (const file of [`${name}.txt`, `${name}.renderer.jsonl`, 'rehearsal_of_another-20251225-090000.txt']) fs.writeFileSync(path.join(folder, file), 'made up')
  await bridge.keepSessionRecord(rehearsal)
  const gone = await bridge.discardRehearsals(['rehearsal']), binned = inTheBin(name, began)
  check('rehearsal_goes_to_the_recycle_bin', isDeepStrictEqual(gone, [{ sessionId: 'rehearsal', isGone: true, files: 2, why: '' }]) && isDeepStrictEqual(fs.readdirSync(folder), ['rehearsal_of_another-20251225-090000.txt']) &&
    !(await bridge.getSessionRecords()).some(({ sessionId }) => sessionId === 'rehearsal'), { gone, left: fs.readdirSync(folder) })
  check('and_can_be_put_back_from_there', binned.length === 4 && binned.filter(file => fs.readFileSync(file).equals(Buffer.from('made up'))).length === 2, binned.map(file => path.basename(file)))
  // One of v1 is a folder, which goes as a whole
  const v1 = `ses-20251225T090000_rig-${randomUUID()}`
  fs.mkdirSync(path.join(folder, v1, 'video'), { recursive: true })
  fs.writeFileSync(path.join(folder, v1, 'samples.tsv'), 'made up')
  await bridge.keepSessionRecord({ ...rehearsal, sessionId: v1, dataFile: path.join(folder, v1) })
  const [whole] = await bridge.discardRehearsals([v1]), itsFolder = inTheBin(v1, began)
  check('rehearsal_of_v1_goes_there_with_its_folder', whole.isGone && !fs.existsSync(path.join(folder, v1)) && itsFolder.length === 2 && fs.existsSync(path.join(itsFolder[0], 'samples.tsv')), { whole, inTheBin: itsFolder.map(file => path.basename(file)) })
  for (const file of [...binned, ...itsFolder]) fs.rmSync(file, { recursive: true }) // these and no others
  // A file that another program has open stays, and so does its record, without a question of Windows
  const held = path.join(folder, 'held-20251225-090000.txt')
  fs.writeFileSync(held, 'made up')
  const holder = spawn(PYTHON, ['-c', 'import sys; file = open(sys.argv[1]); print("open", flush=True); sys.stdin.read()', held], { env: childEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  await new Promise(resolve => holder.stdout.once('data', resolve))
  await bridge.keepSessionRecord({ ...rehearsal, sessionId: 'held', dataFile: held })
  const [refused] = await bridge.discardRehearsals(['held'])
  check('what_another_program_has_open_stays_with_its_record', !refused.isGone && /could not be moved to the recycle bin/.test(refused.why) && fs.existsSync(held) && (await bridge.getSessionRecords()).some(({ sessionId }) => sessionId === 'held'), refused)
  holder.stdin.end()
  await new Promise(resolve => holder.once('exit', resolve))

  // ---- what the second start has to find ----
  check('record_is_on_the_disk', await bridge.keepSessionRecord(RECORD) && fs.existsSync(path.join(app.getPath('userData'), 'sessions', '2025-12.json')))
  await page.evaluate((id) => { window.electron.setPreferredDisplay(id) }, GONE)
  control.setBounds({ x: own.workArea.x + 33, y: own.workArea.y + 44, width: 1111, height: 666 })
  check('smaller_than_960_x_600_is_not_possible', (() => {
    const { x, y, width, height } = control.getBounds()
    control.setBounds({ x, y, width: 500, height: 300 })
    const [least, low] = control.getSize()
    control.setBounds({ x, y, width, height })
    return least >= 960 && low >= 600
  })())
  app.once('will-quit', () => {
    check('closing_the_control_window_ends_the_session_with_it', third.isDestroyed() && control.isDestroyed())
  })
  control.once('close', () => { fs.writeFileSync(left, JSON.stringify({ place: place(), primary: screen.getPrimaryDisplay().id, isDark: nativeTheme.shouldUseDarkColors })) })
  page.evaluate(() => { window.electron.closeWindow() }).catch(() => {}) // the page is gone before it hears the answer
  await until('the program to quit', () => false)
}

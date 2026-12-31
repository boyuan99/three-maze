// The window of Look in the real program, on a desktop that nobody sees (lib/own_desktop.py): somebody presses Look in the
// control window, looks round a maze, an experiment of v1 and one that lies elsewhere, all in one window, and closes it
// with Escape, its X and Alt + F4, while the control window stays. A session and a rehearsal begin beside it, and the
// program ends with it: by the X of the control window in the first start, and by quitting in the second, which finds the
// window where the first has left it. Whether something is really drawn is read from the picture of the window. Runs in the
// program's main process (designer/hook.cjs).
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { screen } from 'electron'
import { E2E_DIR, PYTHON, runToEnd } from '../lib/proc.mjs'

const EXPERIMENT = 'hallway04_experiment.py', ID = `serial_custom_experiment_${EXPERIMENT}`, ROOMS = 'design:three-rooms.experiment.json'
const NOT_NOW = 'A session or a rehearsal is still on. Press Look again when it is over.'

/**
 * What a picture is made of, but for the strip at its foot, whose height is 53 CSS pixels of the page: the share of it that
 * is not black, and how many colours it has, to 16 steps of each part
 */
async function pictureOf (window) {
  const image = await window.webContents.capturePage(), { width, height } = image.getSize(), bitmap = image.toBitmap()
  const above = Math.floor(height * (1 - 60 / window.getContentSize()[1])), colours = new Set()
  let lit = 0
  for (let at = 0; at < 4 * width * above; at += 4) {
    const [blue, green, red] = [bitmap[at], bitmap[at + 1], bitmap[at + 2]]
    if (red + green + blue > 30) lit++
    colours.add((red >> 4 << 8) | (green >> 4 << 4) | blue >> 4)
  }
  return { lit: lit / (width * above), colours: colours.size, sum: bitmap.subarray(0, 4 * width * above).reduce((sum, byte) => (31 * sum + byte) | 0, 0) }
}

export default async function scenario ({ app, check, dir, expect, fact, pageOf, shot, sleep, until, windows }) {
  const root = app.getAppPath(), left = path.join(dir, '..', 'left-behind.json')
  expect('WebSocket') // the page of the control window looks for the backend, and nobody answers
  expect('Backend connection error')
  const [control] = await until('the control window', () => windows().length && windows()[0].isVisible() && windows())
  const page = pageOf(control)
  await page.painted()
  const bridge = new Proxy({}, { get: (_, name) => (...args) => page.evaluate((name, args) => window.electron[name](...args), name, args) })
  const isLook = (window) => window.webContents.getURL().endsWith('#/look')
  const looks = () => windows().filter(isLook)
  const row = (id) => `[data-key="row experiment ${id}"]`

  /** Presses Look with what is chosen, until its picture is there, in the place of an earlier one. Gives the window */
  async function pressLook () {
    if (looks()[0]) await pageOf(looks()[0]).evaluate(() => { document.querySelector('.look canvas').className = 'earlier' })
    await sleep(500) // what has just come takes no press yet
    await page.click('[data-key="look"]')
    const window = await until('the window of Look', () => looks()[0]?.isVisible() && looks()[0])
    await until('the next picture', () => pageOf(window).evaluate(() => document.querySelector('.look canvas:not(.earlier)') !== null))
    await drawn(window)
    return window
  }
  async function drawn (window) {
    const its = pageOf(window)
    await its.find('.look canvas')
    await until('its picture', () => its.evaluate(() => !document.querySelector('.look [aria-busy]') && document.querySelector('.look__words').textContent === ''))
    await sleep(300)
  }
  const stays = () => !control.isDestroyed() && control.isVisible()

  if (process.env.START === 'second') {
    const { place, primary } = JSON.parse(fs.readFileSync(left, 'utf8'))
    await page.click(row(ID))
    const look = await pressLook()
    check('it_opens_where_it_was_and_as_large', isDeepStrictEqual(look.getBounds(), place), { now: look.getBounds(), place, primary })
    app.once('will-quit', () => { check('quitting_takes_it_along', look.isDestroyed() && control.isDestroyed()) })
    app.quit()
    return until('the program to quit without a question', () => false)
  }

  // ---- a maze ----
  await page.click(row(ID))
  const before = control.getBounds(), look = await pressLook(), its = pageOf(look)
  const own = screen.getDisplayMatching(before), area = own.workArea, at = look.getBounds()
  check('it_is_an_ordinary_window_with_a_title_and_an_x', look.getParentWindow() === null && !look.isFullScreen() && look.isMinimizable() && look.isMaximizable() && look.isClosable() && look.isResizable() &&
    look.getContentBounds().y > at.y + 20 && look.getTitle() === 'Hallway04 - Look', { title: look.getTitle(), at, content: look.getContentBounds() })
  check('it_lies_on_the_screen_of_the_control_window_and_both_are_seen', at.x >= area.x && at.y >= area.y && at.x + at.width <= area.x + area.width && at.y + at.height <= area.y + area.height &&
    (at.x > before.x + 100 || at.x + at.width < before.x + before.width - 100) && at.y > before.y + 43, { at, before, area })
  check('it_has_the_keyboard_and_the_control_window_stays', look.isFocused() && stays() && isDeepStrictEqual(control.getBounds(), before))
  const hallway = await pictureOf(look)
  await shot(look, 'maze')
  fact(`Hallway04 from outside: ${(100 * hallway.lit).toFixed(0)} % of the picture is not black, ${hallway.colours} colours`)
  check('the_maze_is_really_drawn', hallway.lit > 0.05 && hallway.colours > 8, hallway)
  for (const type of ['keyDown', 'keyUp']) {
    look.webContents.sendInputEvent({ type, keyCode: 'Left' })
    await sleep(250)
  }
  const turned = await pictureOf(look)
  await its.click('.look .word', 'At the start')
  await sleep(400)
  const start = await pictureOf(look)
  await shot(look, 'maze-start')
  check('one_can_turn_it_and_stand_at_the_start', new Set([hallway.sum, turned.sum, start.sum]).size === 3 && start.lit > 0.05 && start.colours > 8, { hallway, turned, start })

  // ---- what its page may do ----
  const may = await its.evaluate(async () => ({
    node: [typeof require, typeof process].join(), look: await window.electron.openLook({ name: 'Mine' }), scene: await window.electron.openScene('hallway', {}), token: await window.electron.getOperatorToken()
  }))
  check('its_page_has_no_node_and_opens_nothing', isDeepStrictEqual(may, { node: 'undefined,undefined', look: null, scene: { isOpen: false, why: 'Only the control window opens scenes.' }, token: null }), may)
  await its.evaluate(() => {
    window.open('http://127.0.0.1:1/')
    location.href = 'http://127.0.0.1:1/'
  })
  await sleep(300)
  check('nothing_leads_out_of_it', windows().length === 2 && isLook(look), windows().map(window => window.webContents.getURL()))

  // ---- something else, while it is open ----
  await bridge.setTheme('dark')
  await until('the dark theme', () => its.evaluate(() => document.documentElement.dataset.theme === 'dark'))
  await page.click(row(ROOMS))
  check('another_one_is_shown_in_the_same_window', await pressLook() === look && looks().length === 1 && look.isFocused() && look.getTitle() === 'Three rooms - greyRoom - Look', look.getTitle())
  const grey = await pictureOf(look)
  await shot(look, 'world')
  fact(`Three rooms from outside: ${(100 * grey.lit).toFixed(0)} % of the picture is not black, ${grey.colours} colours`)
  check('the_world_is_really_drawn', grey.lit > 0.05 && grey.colours > 8 && grey.sum !== start.sum, grey)
  await its.click('[data-key="world"]')
  await its.click('.list__option', 'blueRoom')
  await drawn(look)
  const blue = await pictureOf(look)
  check('one_can_go_to_another_world', look.getTitle() === 'Three rooms - blueRoom - Look' && blue.sum !== grey.sum && blue.lit > 0.05, { title: look.getTitle(), grey, blue })

  // As on another screen that Windows shows twice as large: the page has the size that it had, and more px. It draws two for
  // each of the page at most (src/console/look.ts), which counts if this screen is a scaled one already
  const sharpness = () => its.evaluate(() => { const { width, clientWidth } = document.querySelector('.look canvas'); return width / clientWidth / Math.min(2, devicePixelRatio) })
  await its.evaluate(() => { document.querySelector('.look__view').style = 'flex: none; width: 400px; height: 300px' })
  await sleep(300)
  const usual = await sharpness()
  look.webContents.setZoomFactor(2 * look.webContents.getZoomFactor())
  await sleep(600)
  const scaled = await sharpness()
  check('it_is_as_sharp_on_a_screen_of_another_scale', Math.abs(usual - 1) < 0.01 && Math.abs(scaled - 1) < 0.01, { usual, scaled })
  look.webContents.setZoomFactor(look.webContents.getZoomFactor() / 2)
  await its.evaluate(() => { document.querySelector('.look__view').removeAttribute('style') })

  const folder = path.join(dir, '实验 1'), file = path.join(folder, 'rooms.experiment.json'), shipped = path.join(root, 'public', 'experiments', 'three-rooms')
  fs.cpSync(shipped, folder, { recursive: true })
  const text = JSON.parse(fs.readFileSync(path.join(folder, 'three-rooms.experiment.json'), 'utf8'))
  fs.writeFileSync(file, JSON.stringify({ ...text, meta: { ...text.meta, title: 'Elsewhere' } }))
  const added = await bridge.addDesign(file)
  control.focus() // it reads the list again
  await page.click('.row', 'Elsewhere')
  await pressLook()
  const elsewhere = await pictureOf(look)
  await shot(look, 'elsewhere')
  check('one_that_lies_elsewhere_is_drawn_with_its_images', added.isDone && look.getTitle() === 'Elsewhere - greyRoom - Look' && elsewhere.sum === grey.sum, { added, title: look.getTitle(), elsewhere, grey })

  // Somebody saves another image under the same name: the file of the experiment says what it has said before
  const assets = path.join(folder, 'assets'), papers = fs.readdirSync(assets).filter(name => name.startsWith('terrazzo'))
  for (const paper of papers) fs.copyFileSync(path.join(assets, 'stripes-h-4cm-50pct-ece9e2-3c3b38.png'), path.join(assets, paper))
  await pressLook()
  const papered = await pictureOf(look)
  await shot(look, 'papered')
  check('pressed_once_more_it_shows_the_images_as_they_are_now', papers.length === 3 && papered.lit > 0.05 && papered.sum !== elsewhere.sum, { papers, papered, elsewhere })

  // ---- its ends ----
  const closed = (window) => until('the window of Look to close', () => window.isDestroyed())
  const put = { x: area.x + 60, y: area.y + 70, width: 900, height: 620 }
  look.setBounds(put) // as Windows arranges one at the edge of the screen: nobody has moved it
  const arranged = look.getBounds()
  look.focus()
  await its.press('Escape')
  await closed(look)
  await sleep(200)
  check('escape_closes_it_alone_and_gives_the_keyboard_back', stays() && windows().length === 1 && control.isFocused(), { focused: control.isFocused() })
  const second = await pressLook()
  check('and_it_opens_where_it_was', isDeepStrictEqual(second.getBounds(), arranged), { now: second.getBounds(), arranged })
  second.close()
  await closed(second)
  await sleep(200)
  check('its_x_closes_it_alone_and_gives_the_keyboard_back', stays() && windows().length === 1 && control.isFocused(), { focused: control.isFocused() })
  const third = await pressLook()
  third.focus()
  await runToEnd('Alt + F4', PYTHON, [path.join(E2E_DIR, 'lib', 'alt_f4.py'), String(third.getNativeWindowHandle().readUInt32LE(0))])
  await closed(third)
  check('so_does_alt_f4', stays() && windows().length === 1)
  const fourth = await pressLook()
  fourth.webContents.forcefullyCrashRenderer()
  await closed(fourth)
  check('so_does_a_page_that_dies', stays() && windows().length === 1)

  // ---- a session and a rehearsal that begin beside it ----
  const { experiments, mazes } = await bridge.getLibrary(), { maze } = experiments.find(({ file }) => file === EXPERIMENT), { content, basePath } = mazes.find(({ name }) => name === maze)
  const given = { config: { ...JSON.parse(content), _basePath: basePath }, basePath, experimentFile: EXPERIMENT }
  for (const rehearsal of [false, true]) {
    const what = rehearsal ? 'rehearsal' : 'session', open = await pressLook(), pid = open.webContents.getOSProcessId()
    let isGone = null
    app.once('browser-window-created', () => { isGone = open.isDestroyed() })
    const started = await bridge.openScene(ID, { ...given, rehearsal })
    const stimulus = await until('the stimulus', () => windows().find(window => window !== control && window.isVisible()))
    check(`it_goes_before_the_stimulus_of_a_${what}_opens`, started.isOpen && isGone === true && looks().length === 0, { started, isGone })
    const refused = await bridge.openLook({ name: 'Hallway04', aspect: 1, maze: given.config })
    check(`and_does_not_open_beside_a_${what}`, isDeepStrictEqual(refused, { isOpen: false, why: NOT_NOW }) && looks().length === 0 && (await bridge.shownScene()).id === ID, refused)
    await until('its process to end', () => !app.getAppMetrics().some(one => one.pid === pid && one.type === 'Tab'))
    await bridge.closeStimulusWindow(EXPERIMENT)
    await until('the stimulus to close', () => stimulus.isDestroyed())
  }

  // ---- the end of the program, with it open ----
  const last = await pressLook(), place = { x: area.x + 40, y: area.y + 50, width: 800, height: 600 }
  last.setBounds(place)
  await sleep(300)
  app.once('will-quit', () => { check('the_x_of_the_control_window_ends_the_program_with_it', last.isDestroyed() && control.isDestroyed()) })
  fs.writeFileSync(left, JSON.stringify({ place: last.getBounds(), primary: screen.getPrimaryDisplay().id }))
  control.close()
  await until('the program to quit', () => false)
}

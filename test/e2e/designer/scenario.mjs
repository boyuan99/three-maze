// The scene designer in the real program, as a person meets it: opened from the control window, a ready-
// made maze changed and saved into a folder with a Chinese name, closed, and opened again from the list
// of recent files. On the way, what the rest of the program must not notice (the size of the interface),
// what must not lead out of the window, and what must not lose work: a page that dies, and closing with
// changes that are not saved. Runs in the program's main process (hook.cjs).
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'

const DESIGN = 't-maze-alternation'
const WALL = 'stemEnd' // the wall behind the start, 12 cm high
/** The way to it in the bar of the control window */
const WAY = '[data-key="designer"]'

export default async function scenario ({ answer, app, backend, check, dir, expect, fact, pageOf, requests, shot, sleep, until, windows }) {
  const lab = path.join(dir, 'saved', '实验 设计')
  const file = path.join(lab, '迷宫 第一版.experiment.json')
  fs.mkdirSync(lab, { recursive: true })
  const wallIn = (experiment) => {
    const nodes = (list) => list.flatMap(node => node.children ? nodes(node.children) : [node])
    return nodes(Object.values(experiment.worlds)[0].objects).find(node => node.id === WALL)
  }
  const read = (path) => JSON.parse(fs.readFileSync(path, 'utf8'))
  const drafts = () => {
    const folder = path.join(app.getPath('userData'), 'designerDrafts')
    return fs.existsSync(folder) ? fs.readdirSync(folder).filter(name => name.endsWith('.json')) : []
  }

  // ---- the control window ----
  expect('WebSocket') // its page looks for the backend, and nobody answers
  const [controlWindow] = await until('the control window', () => windows().length && windows()[0].isVisible() && windows())
  const control = pageOf(controlWindow)
  await control.painted()
  await control.find(WAY)

  /** Opens the designer as a person does, and waits until its window is there with its first page */
  const comes = []
  async function open () {
    await control.click(WAY)
    const window = await until('the designer\'s window', () => windows().find(w => w !== controlWindow))
    const page = pageOf(window)
    await until('the window to come', () => window.isVisible())
    // Without its first page there is only the program's own empty one, which must not be seen
    comes.push(await page.count('.start') === 1)
    await page.find('.start__title')
    return page
  }
  const openDesign = async (page) => {
    await page.click(`[data-id="${DESIGN}"]`)
    await page.click('.panel__open')
    await page.find(`[data-key="object:${WALL}"]`)
    await until('the drawing', () => page.count('.plate__canvas'))
  }
  const change = async (page, height) => {
    await page.click(`[data-key="object:${WALL}"] .entry__name`)
    await page.click('.sheet [role="spinbutton"][aria-label="Height"]')
    await page.type(height)
    await page.press('Enter')
    await page.find('.file__unsaved')
  }
  /** What the bar says once the checks have looked at the maze and its images have been read */
  const verdict = async (page) => {
    await until('the checks', () => page.count('.checks:not(.is-checking)'))
    await sleep(500)
    return page.text('.checks')
  }
  const gone = (page, what) => until(what, () => page.window.isDestroyed())

  let page = await open()
  const loaded = requests.filter(r => r.window === controlWindow.webContents.id).map(r => new URL(r.url).pathname)
  check('control_window_loads_nothing_of_the_designer', loaded.length > 0 && !loaded.some(p => /designer|experiments\/|skies\//i.test(p)), loaded)
  await control.click(WAY)
  await sleep(300)
  check('second_press_opens_no_second_window', windows().length === 2)

  // ---- a small change to a ready-made maze, saved under a Chinese name ----
  await openDesign(page)
  const first = await verdict(page)
  check('ready_made_maze_has_no_problems', first === 'No problems', first)
  // The bar is the window's title bar: where it does not say otherwise, a press moves the window
  const deaf = await page.evaluate(() => [...document.querySelectorAll('.bar button')].filter(button => getComputedStyle(button).webkitAppRegion !== 'no-drag').map(button => button.ariaLabel ?? button.textContent.trim()))
  check('buttons_in_the_title_bar_take_the_mouse', deaf.length === 0, deaf)
  await change(page, '18')
  await shot(page.window, 'changed')
  answer('Save the experiment', file)
  await page.press('Control+S')
  await until('the saved file', async () => fs.existsSync(file) && !await page.count('.file__unsaved'))
  const wanted = read(path.join(app.getAppPath(), 'dist', 'experiments', DESIGN, `${DESIGN}.experiment.json`))
  wallIn(wanted).height = 18
  check('file_has_the_change_and_nothing_else', isDeepStrictEqual(read(file), wanted), wallIn(read(file)))
  const images = [...new Set([...fs.readFileSync(file, 'utf8').matchAll(/"image": "([^"]+)"/g)].map(([, image]) => image))]
  check('images_beside_the_file', images.length > 1 && images.every(image => fs.existsSync(path.join(lab, image))), images)
  check('no_unfinished_file', !fs.readdirSync(lab).some(name => name.endsWith('.tmp')), fs.readdirSync(lab))

  // ---- on the list from which sessions start ----
  await page.click('.file button')
  await page.click('[role=menuitem]', 'Use it in the program')
  await page.find('.message', 'It is on the program\'s list now')
  const added = (await control.evaluate(() => window.electron.getLibrary())).designs.filter(design => !design.isShipped)
  check('goes_on_the_list_of_the_program', added.length === 1 && added[0].path === file && !added[0].problem, added.map(({ path, problem }) => [path, problem]))

  // ---- closed and opened again from the list ----
  page.window.close()
  await gone(page, 'the window to close without a question')
  page = await open()
  check('window_comes_with_its_page', comes.length === 2 && comes.every(Boolean), comes)
  check('in_the_recent_list', await page.count('.recent') === 1 && (await page.text('.recent')).includes('迷宫 第一版'), await page.text('.recent'))
  await page.click('.recent__open')
  await page.find(`[data-key="object:${WALL}"]`)
  check('opens_under_its_name', (await page.text('.file'))?.startsWith('迷宫 第一版'), await page.text('.file'))
  await page.click(`[data-key="object:${WALL}"] .entry__name`)
  const height = await until('the wall\'s height', () => page.text('.sheet [role="spinbutton"][aria-label="Height"]'))
  check('opens_with_the_change', parseFloat(height) === 18, height)
  const second = await verdict(page)
  check('opens_with_its_images', second === 'No problems', second)
  await shot(page.window, 'opened-again')

  // ---- asked for by another window of the program, to be walked through at once ----
  await control.evaluate(file => window.electron.openDesigner({ file, walk: true }), file)
  await page.find('.walk__canvas:not(.is-waiting)')
  check('a_design_opens_in_walk_mode', windows().length === 2)
  await sleep(500)
  await shot(page.window, 'walked')

  // ---- one light or dark for both windows, but walk mode is dark ----
  const isDark = (window) => window.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)
  /** Of the control window, and of the designer: its theme and the ground of its window */
  const looks = async () => [await isDark(control), await page.evaluate(() => document.documentElement.dataset.theme), page.window.getBackgroundColor()]
  const choose = (theme) => control.evaluate(theme => window.electron.setTheme(theme), theme)
  const usual = await control.evaluate(() => window.electron.getTheme())
  for (const theme of ['dark', 'light']) {
    await choose(theme)
    await until(`a ${theme} program`, async () => await isDark(page) === (theme === 'dark'))
    await sleep(200)
  }
  check('walk_mode_stays_dark', isDeepStrictEqual(await looks(), [false, 'dark', '#131211']), await looks())
  await page.press('Escape')
  await page.find(`[data-key="object:${WALL}"]`)
  await page.press('Control+K')
  await page.type('dark appearance')
  await page.press('Enter')
  await until('a dark control window', () => isDark(control))
  await sleep(200)
  check('dark_in_one_window_is_dark_in_the_other', isDeepStrictEqual(await looks(), [true, 'dark', '#131211']), await looks())
  await choose('light')
  await until('a light designer', async () => (await looks())[1] === 'light')
  await sleep(200)
  check('and_light_as_well', isDeepStrictEqual(await looks(), [false, 'light', '#FBFBFA']), await looks())
  await choose(usual)
  await page.click(`[data-key="object:${WALL}"] .entry__name`)

  // ---- closed in the middle of typing ----
  await page.atTheFront(async () => {
    await page.click('.sheet [role="spinbutton"][aria-label="Height"]')
    await page.type('19')
    const unsaved = await page.count('.file__unsaved')
    answer('Unsaved changes', 'Cancel')
    page.window.close()
    await until('the question', () => page.window.isDestroyed() || page.count('.file__unsaved'))
    await sleep(300)
    check('what_is_being_typed_is_asked_about', unsaved === 0 && !page.window.isDestroyed(), unsaved)
  })
  await page.press('Control+Z')
  await until('the height as it was saved', async () => !await page.count('.file__unsaved'))

  // ---- the rest of the program does not notice ----
  const zoomed = (window) => window.webContents.getZoomFactor() !== 1
  await page.press('Control+=')
  await until('a larger interface', () => zoomed(page.window))
  check('interface_size_is_the_designers_own', !zoomed(controlWindow), controlWindow.webContents.getZoomFactor())
  await page.press('Control+-')
  await until('the usual size', () => !zoomed(page.window))

  // ---- beside a scene window, which is for the animal, the designer draws less often ----
  /** How many pictures a second the window paints while its view is turned without a pause */
  const turned = async () => {
    const { x, y } = await page.find('.plate__canvas'), { webContents } = page.window, painted = []
    const mouse = (type, by = 0) => webContents.sendInputEvent({ type, x: Math.round(x + by), y: Math.round(y), button: 'right', clickCount: 1, modifiers: ['rightButtonDown'] })
    const note = () => { painted.push(Date.now()) }
    webContents.on('paint', note)
    mouse('mouseDown')
    const from = Date.now()
    while (Date.now() < from + 2500) {
      mouse('mouseMove', 200 * Math.sin((Date.now() - from) / 300))
      await sleep(8)
    }
    mouse('mouseUp')
    webContents.off('paint', note)
    // With its first picture it asks whether there is a scene window
    return painted.filter(at => at > from + 500 && at <= from + 2500).length / 2
  }
  const alone = await turned()
  const { mazes: [{ content, basePath }] } = await control.evaluate(() => window.electron.getLibrary())
  await control.evaluate(config => window.electron.openScene('gallery_custom_beside', { config }), { ...JSON.parse(content), _basePath: basePath })
  const scene = await until('the scene', () => windows().find(window => window !== controlWindow && window !== page.window && window.isVisible()))
  const beside = await turned()
  fact(`3D view turned: ${alone} pictures/s alone, ${beside} beside a scene window`)
  check('designer_draws_less_often_beside_a_scene', beside > 0 && beside < 30, { alone, beside })
  scene.close()
  await until('the scene to close', () => windows().length === 2)

  // ---- nothing leads out of the window ----
  const address = page.window.webContents.getURL()
  await page.evaluate(() => { location.href = 'https://example.org/' })
  await page.evaluate(() => { window.open('https://example.org/') })
  await sleep(500)
  check('nothing_leads_out_of_the_window', page.window.webContents.getURL() === address && windows().length === 2, page.window.webContents.getURL())

  // ---- the page dies: what was not saved comes back ----
  await change(page, '20')
  await until('the draft', () => drafts().length === 1)
  answer('Scene designer', 'Open it again')
  const again = new Promise(resolve => page.window.webContents.once('did-finish-load', resolve))
  page.window.webContents.forcefullyCrashRenderer()
  await until('the page again', () => again.then(() => true))
  await page.click('.draft .link')
  await page.find(`[data-key="object:${WALL}"]`)
  await page.click(`[data-key="object:${WALL}"] .entry__name`)
  const rescued = await until('the wall\'s height', () => page.text('.sheet [role="spinbutton"][aria-label="Height"]'))
  check('work_is_back_after_a_crash', parseFloat(rescued) === 20 && await page.count('.file__unsaved') === 1, rescued)
  check('and_a_second_crash_would_not_lose_it', drafts().length === 1, drafts())

  // ---- closing with changes that are not saved, and quitting with the last window ----
  answer('Unsaved changes', 'Cancel')
  page.window.close()
  await sleep(500)
  check('cancel_keeps_window_and_work', !page.window.isDestroyed() && await page.count('.file__unsaved') === 1)
  app.once('will-quit', () => {
    check('given_up_work_is_kept_nowhere', drafts().length === 0 && wallIn(read(file)).height === 18, drafts())
    check('backend_stopped_at_the_quit', isDeepStrictEqual(backend, ['told: shutdown']), backend)
  })
  await control.press('Escape')
  await sleep(300)
  check('escape_closes_nothing', windows().length === 2)
  controlWindow.close()
  await until('the control window to close', () => controlWindow.isDestroyed())
  check('designer_stays_without_the_control_window', !page.window.isDestroyed())
  answer('Unsaved changes', "Don't save")
  page.window.close()
  await until('the program to quit', () => false)
}

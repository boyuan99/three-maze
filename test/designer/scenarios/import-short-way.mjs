// From the scene designer into the program without a file dialog. 'Use it in the program' in the File menu saves the
// experiment and puts its file on the control window's list; 'Use it with a Python experiment' adds each of its worlds
// to the mazes there. Another window of the program has the list open at that moment: they must be there at once, and
// after a restart.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron' // only a path in Node, where the harness reads the options

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const options = { size: '1300x850', files: path.join(ROOT, 'public', 'experiments', 'three-rooms'), timeout: 90 }

/** In a page of the program: opens the store of the list (src/stores/library.ts), and gives the names of its mazes and the files of the experiments that somebody has added. */
async function onTheList (isFirst) {
  const { useLibraryStore } = await import('/src/stores/library.ts'), library = useLibraryStore()
  if (isFirst) library.open()
  return { mazes: library.mazes.map(({ name }) => name), files: library.entries.flatMap(({ design }) => design && !design.isShipped ? [design.path] : []) }
}

export default async ({ page, shot, check, sleep }) => {
  const program = new electron.BrowserWindow({
    show: false, width: 1300, height: 850, webPreferences: { offscreen: true, preload: path.join(ROOT, 'electron', 'preload.cjs') }
  })
  /** What the list of a window has, once it is as it is wanted */
  const listOf = async (webContents, isAsWanted, isFirst) => {
    const look = (isFirst) => webContents.executeJavaScript(`(${onTheList})(${isFirst})`)
    let there = await look(isFirst)
    for (let i = 0; i < 100 && !(there.mazes.length && isAsWanted(there)); i++) {
      await sleep(100)
      there = await look(false)
    }
    return there
  }
  try {
    await program.loadURL(`${process.env.APP_URL}/#/nothing`) // an address without a page
    const { mazes: before } = await listOf(program.webContents, () => true, true)

    await page.goto('/designer')
    await page.waitFor('.designer')
    await page.sleep(300)
    page.answerDialog('three-rooms.experiment.json')
    await page.press('Control+o')
    await page.waitFor('.plate__canvas', { timeout: 20000 })
    // Something that is not saved yet
    await page.press('Control+a')
    await page.press('ArrowRight')
    await page.waitFor('.file__unsaved')
    await page.click('.file button')
    await page.waitFor('[role=menuitem]')
    await shot('menu')
    const says = words => page.waitFor(words => [...document.querySelectorAll('.message')].some(message => message.textContent.includes(words)), { args: [words], timeout: 20000, what: 'the message' })
    await page.click('[role=menuitem]>>text=Use it in the program')
    await says('It is on the program\'s list now')
    check('the experiment is saved', (await page.count('.file__unsaved')) === 0)
    const file = path.join(page.filesDir, 'three-rooms.experiment.json')
    const { files } = await listOf(program.webContents, ({ files }) => files.length > 0)
    check('its file is on the list that was open', files.length === 1 && files[0] === file, files)

    await page.click('.file button')
    await page.click('[role=menuitem]>>text=Use it with a Python experiment')
    await says('Added to the program\'s list: 3 mazes, one for each world')
    await page.waitFor('.dialog')
    check('and what the program shows otherwise is said', (await page.text('.dialog')).includes('into the Python experiment'), await page.text('.dialog'))
    await shot('added')

    const { meta, worlds } = JSON.parse(fs.readFileSync(path.join(options.files, 'three-rooms.experiment.json'), 'utf8'))
    const wanted = Object.keys(worlds).map(world => `${meta.title} - ${world}`), after = [...before, ...wanted].sort()
    const hasAll = ({ mazes }) => wanted.every(name => mazes.includes(name))
    const { mazes: there } = await listOf(program.webContents, hasAll)
    check('the worlds are on the list that was open', JSON.stringify([...there].sort()) === JSON.stringify(after), there)
    await page.goto('/nothing', { blank: true })
    const again = await listOf(page.webContents, hasAll, true)
    check('and after a restart', JSON.stringify([...again.mazes].sort()) === JSON.stringify(after) && again.files[0] === file, again)
  } finally {
    program.destroy()
  }
}

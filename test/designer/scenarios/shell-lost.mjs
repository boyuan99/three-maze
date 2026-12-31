// Ways to lose work without noticing: a number that is still being typed when another file is asked for, two
// files asked for at once, two worlds exported under one name, work that is brought back and never saved, a
// picture that another program has changed, places of states that cannot be written.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DESIGN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'experiments', 'context-a-b-a')
export const options = { size: '1440x900', files: DESIGN }

export default async ({ page, shot, check }) => {
  const at = (...parts) => path.join(page.filesDir, ...parts)
  const says = words => page.waitFor(
    text => [...document.querySelectorAll('.message')].some(message => message.textContent.includes(text)),
    { args: [words], what: `the message "${words}"` }
  )
  const command = async (words) => {
    await page.press('Control+k')
    await page.waitFor('.palette')
    await page.type(words)
    await page.press('Enter')
  }
  const name = () => page.text('.file__name')
  /** The main process asks for a file, as when it is opened from another window. */
  const askFor = file => page.webContents.send('designer:open-file', at(file), { walk: false })
  const HEIGHT = '.page__sheet [role=spinbutton][aria-label="Height"]'
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.plate__canvas')

  // Typed, and not finished with Enter
  await page.click('.entry>>text=stemLeft')
  await page.click(HEIGHT)
  await page.type('33')
  askFor('context-a-b-a.experiment.json')
  await page.waitFor('.dialog')
  check('it is asked about, and said that there is no file yet', (await page.text('.dialog')).includes('It is in no file yet'), await page.text('.dialog'))
  await shot('asked')
  await page.click('.dialog__foot .button>>text=Cancel')
  check('what was typed is in the maze', (await page.text(HEIGHT)) === '33', await page.text(HEIGHT))

  // The first file takes long to be read, the second one does not: the last one asked for is the one to open
  fs.copyFileSync(at('context-a-b-a.experiment.json'), at('late.experiment.json'))
  const { readFile } = fs.promises
  fs.promises.readFile = async (file, ...how) => {
    if (String(file).includes('late')) await page.sleep(700)
    return readFile(file, ...how)
  }
  await page.goto('/designer')
  await page.waitFor('.start')
  askFor('late.experiment.json')
  await page.sleep(60)
  askFor('context-a-b-a.experiment.json')
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  await page.sleep(1200)
  check('of two files the one that was asked for last is open', (await name()) === 'context-a-b-a', await name())

  // Somebody goes on working while the file is being read
  askFor('late.experiment.json')
  await page.sleep(60)
  await page.click('[data-key="object:endWall"]')
  await page.press('Delete')
  await page.waitFor('.dialog')
  await page.click('.dialog__foot .button>>text=Cancel')
  fs.promises.readFile = readFile
  check('what was changed meanwhile is not lost', (await name()) === 'context-a-b-a' && (await page.count('.file__unsaved')) === 1, await name())
  await page.press('Control+z')

  // Each world is a maze of its own
  fs.mkdirSync(at('exported'))
  for (const world of ['contextA', 'contextB']) {
    await page.click(`.worlds__one>>text=${world}`)
    page.answerDialog('exported')
    await command('Export for an older program')
    await says('Exported to')
    await page.press('Escape')
    await page.evaluate(() => { for (const button of document.querySelectorAll('.message [aria-label="Close"]')) button.click() })
  }
  const mazes = fs.readdirSync(at('exported')).sort()
  const texts = mazes.map(maze => fs.readFileSync(at('exported', maze, `${maze}.json`), 'utf8'))
  check('two worlds are two mazes', mazes.join() === 'context-a-b-a-contextA,context-a-b-a-contextB' && texts[0] !== texts[1], mazes)

  // Changed, and the page goes away: brought back, it says what of it is not in the file
  await page.click('[data-key="object:endWall"]')
  await page.press('Delete')
  await page.waitFor('.file__unsaved')
  await page.sleep(5600)
  await page.goto('/designer')
  await page.click('.draft .link')
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  await page.press('Alt+3')
  await page.waitFor('.change')
  const changed = await page.text('.change')
  check('what is not saved is listed', changed.includes('removed') && (await page.count('.file__unsaved')) === 1, changed)
  await shot('brought-back')
  await page.click('.sheet__restore')
  await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved version' })
  check('and one can go back to what is on the disk', (await page.count('.change')) === 0)

  // The folder has another picture than the window shows: "Saved" alone would not be true
  await page.press('Alt+1')
  const { worlds, initialWorld } = JSON.parse(fs.readFileSync(at('context-a-b-a.experiment.json'), 'utf8'))
  const [picture, other] = [...new Set(Object.values(worlds[initialWorld].textures).map(({ image }) => image))]
  fs.copyFileSync(at(other), at(picture))
  await page.press('Control+s')
  await says('another program has changed')
  const warned = (await page.text('.message.is-bad')).replaceAll('\u200b', '') // where a path may be broken
  check('it is said that the picture is not the one that is shown', warned.includes(picture), warned)
  await shot('another-picture')
  page.answerDialog('context-a-b-a.experiment.json')
  await page.press('Control+o')
  await page.waitFor(() => !document.querySelector('.message'), { what: 'the file opened again' })
  await page.press('Control+s')
  await says('Saved')
  const said = await page.text('.message')
  check('opened again, it is saved as it is shown', said.startsWith('Saved') && !said.includes('changed'), said)

  // The file takes the save, what belongs beside it does not: nobody is led away from what is nowhere yet
  const { ipcMain } = await import('electron')
  /** The page saves because the window is about to close; whether it may. */
  const savedForClosing = () => {
    const answer = new Promise(resolve => { ipcMain.once('designer:saved-for-closing', (event, isSaved) => resolve(isSaved)) })
    page.webContents.send('designer:save-for-closing')
    return answer
  }
  const beside = at('context-a-b-a.designer.json')
  fs.rmSync(beside)
  fs.mkdirSync(beside) // a folder has its name
  await page.press('Alt+2')
  const { x, y } = await page.point('[data-state] .state__name')
  await page.drag({ x, y }, { x: x + 130, y: y + 90 })
  await page.waitFor('.file__unsaved')
  askFor('late.experiment.json')
  await page.click('.dialog__foot .button>>text=Save')
  await says('not where the states stand')
  check('the experiment stays with what could not be saved', (await name()) === 'context-a-b-a' && (await page.count('.file__unsaved')) === 1, await name())
  check('and so does the window', await savedForClosing() === false)
  fs.rmdirSync(beside)
  check('until all of it is saved', await savedForClosing() === true)
}

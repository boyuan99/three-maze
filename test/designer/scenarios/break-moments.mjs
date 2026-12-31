// Things done at the wrong moment: another file opened while a number is held, a save on top of a save.
// What was opened is what is open, no other experiment is written into it, and the last change counts.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02')
export const options = { size: '1280x800', files: MAZE }

export default async ({ page, shot, check }) => {
  const at = name => path.join(page.filesDir, name)
  /** Waits until something is said at the bottom of the window. */
  const says = words => page.waitFor(
    text => [...document.querySelectorAll('.message')].some(message => message.textContent.includes(text)),
    { args: [words], what: `the message "${words}"` }
  )
  const name = () => page.text('.file')
  /** Waits until the list on the left has something. */
  const lists = thing => page.waitFor(
    text => document.querySelector('.page__contents')?.textContent.includes(text), { args: [thing], what: thing })
  const height = async () => {
    await page.click('.entry>>text=stemLeft')
    return page.waitFor(() => {
      const row = [...document.querySelectorAll('.page__sheet .row')]
        .find(row => row.querySelector('.row__label')?.textContent.trim() === 'Height')
      const box = row?.querySelector('.number__field')?.getBoundingClientRect()
      return box && { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) }
    }, { what: 'the height of the wall' })
  }
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.plate__canvas')
  page.answerDialog('maze.experiment.json')
  await page.press('Control+s')
  await says('Saved')

  // The hand on the mouse drags a number, the other one presses Ctrl+O
  const field = await height()
  await page.drag(field, { x: field.x + 60, y: field.y }, { hold: true, steps: 8 })
  page.answerDialog('Hallway02.experiment.json')
  await page.press('Control+o')
  await page.waitFor('.dialog')
  // Not with the mouse, which still holds the number
  await page.evaluate(() => {
    [...document.querySelectorAll('.dialog__foot .button')].find(button => button.textContent.includes('Do not save')).click()
  })
  await lists('mainFloor')
  await page.release()
  check('the other experiment is open under its own name', (await name()).startsWith('Hallway02'), await name())
  check('and nothing of it is changed', (await page.count('.file__unsaved')) === 0)
  await shot('opened')
  const before = JSON.parse(fs.readFileSync(at('Hallway02.experiment.json'), 'utf8'))
  await page.press('Control+s')
  await page.sleep(500)
  const after = JSON.parse(fs.readFileSync(at('Hallway02.experiment.json'), 'utf8'))
  const isSame = JSON.stringify(after.worlds) === JSON.stringify(before.worlds)
  check('a save writes it and not the one before', isSame, Object.keys(after.worlds))

  // Ctrl+S pressed again and again while something is changed
  page.answerDialog('maze.experiment.json')
  await page.press('Control+o')
  await lists('stemLeft')
  for (let i = 0; i < 8; i++) {
    const number = await height()
    await page.click(number)
    await page.type(String(20 + i))
    await page.press('Enter', { settle: 0 })
    await page.press('Control+s', { hold: 5, settle: 0 })
    await page.press('Control+s', { hold: 5, settle: 5 * i })
  }
  await page.sleep(600)
  // On a busy machine the disk takes longer; a question would keep the save from ending
  await page.waitFor(() => !document.querySelector('.file__unsaved') || !!document.querySelector('.dialog'), { timeout: 10000, what: 'the last save' })
  check('nobody else has changed the file', (await page.count('.dialog')) === 0, await page.text('.dialog'))
  check('the last height is on the disk', fs.readFileSync(at('maze.experiment.json'), 'utf8').includes('"height": 27'))
  check('and nothing is unsaved', (await page.count('.file__unsaved')) === 0)
}

// Writing the experiment as text: a zone typed line by line, undo in the text and across workspaces,
// slips and their repair, folded objects, search, Chinese input, and what is on the disk in the end.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const options = { size: '1440x900', files: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02') }

export default async ({ page, shot, check }) => {
  const text = () => page.evaluate(() => document.querySelector('.text__area').value)
  const caretAt = (words, offset = 0, length = 0) => page.evaluate((words, offset, length) => {
    const area = document.querySelector('.text__area'), at = area.value.indexOf(words) + offset
    area.focus()
    area.setSelectionRange(at, at + length)
  }, words, offset, length)
  const unreadable = async () => (await page.count('.notice.is-bad')) === 1
  const settle = () => page.sleep(350)

  // A wall taken away in the world, before anybody has looked at the text
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.plate__canvas')
  await page.click('.entry>>text=stemLeft')
  await page.press('Delete')
  await page.press('Alt+3')
  await page.waitFor('.text__area')
  await page.waitFor('.change')
  check('what was changed elsewhere is listed too', (await page.text('.change'))?.includes('stemLeft'), await page.text('.change'))
  await page.press('Control+z')
  await page.waitFor(() => !document.querySelector('.change'), { what: 'the wall to be there again' })
  const first = await text()

  // A zone, written as a person does
  await caretAt('"goalRight": {')
  await page.press('End')
  await page.sleep(60)
  await page.type(',')
  await page.press('Enter')
  await page.type('"middle": {')
  await page.press('Enter')
  await settle()
  check('half of it cannot be read, and the text says where', (await page.text('.notice.is-bad'))?.includes('Line 94: the { that opens here is not closed'), await page.text('.notice.is-bad'))
  const below = await page.evaluate(() => {
    const line = document.querySelector('.gutter__row.is-here')?.getBoundingClientRect()
    return line ? document.querySelector('.text__window').getBoundingClientRect().bottom - line.bottom : null
  })
  check('the remark under the text does not cover the line being written', below >= 0 && below !== null, below)
  await shot('half')
  await page.type('"position": [0, 5, 50], "size": [10, 10, 10]')
  await page.press('Enter')
  await page.type('}')
  await settle()
  check('all of it can', !(await unreadable()))
  check('the closing bracket stands under the line that opened', /\n {8}"middle": \{\n {10}"position".*\n {8}\}\n/.test(await text()), (await text()).slice(-2600, -2300))
  check('the list of changes says what is new', (await page.text('.change'))?.includes('middle'), await page.text('.change'))
  await page.press('Control+z')
  await settle()
  check('one undo takes it back', (await text()) === first)
  await page.press('Control+Shift+Z')
  await settle()
  check('redo brings it again', (await text()).includes('"middle"'))

  // Undo in another workspace is the same history
  await page.press('Alt+1')
  await page.waitFor('.plate__canvas')
  await page.press('Control+z')
  await page.press('Alt+3')
  await page.waitFor('.text__area')
  await page.sleep(200)
  check('the text follows an undo in the world', (await text()) === first)

  // A slip, and the repair at hand
  await caretAt('"height": 10,', 12, 1)
  await page.press('Delete')
  await settle()
  check('a missing comma is named', (await page.text('.notice.is-bad'))?.includes('comma is missing'), await page.text('.notice.is-bad'))
  await page.click('.notice .link>>text=Put the comma')
  await settle()
  check('and put', (await text()) === first)

  // Folded objects
  await page.click('.caption__button>>text=Fold all')
  await page.sleep(150)
  check('objects are folded', (await page.count('.line__hidden')) > 3)
  await caretAt('"heading": 0', 11, 1)
  await page.sleep(60)
  await page.type('90')
  await settle()
  await shot('folded')
  await page.click('.caption__button>>text=Open all')
  await page.sleep(150)
  check('typing in the folded text changes only that', (await text()) === first.replace('"heading": 0', '"heading": 90'))

  // Finding
  await page.press('Control+f')
  await page.type('stemWalls')
  await page.sleep(150)
  check('three places', (await page.text('.find__number')) === '1/3', await page.text('.find__number'))
  await page.press('Enter')
  check('Enter goes to the next', (await page.text('.find__number')) === '2/3', await page.text('.find__number'))
  await page.press('Escape')

  // An input method composes, then commits
  await caretAt('"title": "', 10)
  await page.sleep(60)
  const { debugger: cdp } = page.webContents
  cdp.attach('1.3')
  await cdp.sendCommand('Input.imeSetComposition', { text: 'mi gong', selectionStart: 7, selectionEnd: 7 })
  await settle()
  await cdp.sendCommand('Input.insertText', { text: '\u8ff7\u5bab ' })
  cdp.detach()
  await settle()
  check('Chinese words arrive whole', (await text()).includes('"title": "\u8ff7\u5bab T-maze"'), (await text()).slice(60, 130))

  page.answerDialog('written.experiment.json')
  await page.press('Control+s')
  await page.waitFor(() => [...document.querySelectorAll('.message')].some(m => m.textContent.includes('Saved')), { what: 'the message "Saved"' })
  const saved = fs.readFileSync(path.join(page.filesDir, 'written.experiment.json'), 'utf8')
  const shown = await text(), differs = [...saved].findIndex((sign, i) => sign !== shown[i])
  check('the disk has what the text shows', saved === shown, [saved.length, shown.length, saved.slice(differs - 40, differs + 40), shown.slice(differs - 40, differs + 40)])
  check('nothing has changed since', (await page.count('.change')) === 0 && (await page.count('.gutter__changed')) === 0)

  // Saving in the very moment after the last key
  await caretAt('"heading": 90', 11, 2)
  await page.sleep(60)
  await page.type('45', { delay: 0 })
  await page.press('Control+s')
  await page.waitFor(() => document.querySelectorAll('.message').length === 0 || [...document.querySelectorAll('.message')].some(m => m.textContent.includes('Saved')), { what: 'the message "Saved"' })
  await page.sleep(300)
  check('nothing typed is left behind', fs.readFileSync(path.join(page.filesDir, 'written.experiment.json'), 'utf8').includes('"heading": 45'))
}

// Repeating things in a row, a ring and a grid: the copies stand in the 3D view while one still
// chooses, the view can be turned meanwhile, nothing else can be touched, and one step takes it back.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1440x900', files: MAZE }

const NAME = 'field.experiment.json'

export default async ({ page, shot, check }) => {
  const field = label => `.repeat [role="spinbutton"][aria-label="${label}"]`
  const type = async (label, text) => {
    await page.click(field(label))
    await page.type(text)
    await page.press('Enter')
  }
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return Object.values(JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8')).worlds)[0]
  }
  const open = async () => {
    await page.press('Control+k')
    await page.waitFor('.palette')
    await page.type('repeat')
    await page.press('Enter')
    await page.waitFor('.repeat')
  }
  await page.goto('/designer?maze=openField')
  await page.waitFor('.contents__line', { timeout: 20000 })
  page.answerDialog(NAME)
  const [first] = await page.evaluate(() => [...document.querySelectorAll('.contents__line')].map(e => e.dataset.key).filter(key => /^object:.*(ue|illar|anel|andmark)/.test(key)))
  await page.click(`[data-key="${first}"]`)
  const before = (await saved()).objects

  await open()
  await shot('row')
  await page.click('.repeat .word>>text=Ring')
  await type('In all', '5')
  check('the button says what will be made', (await page.text('.repeat__make')) === 'Make 4 copies', await page.text('.repeat__make'))
  check('and they stand there already', (await page.count('.contents .entry.is-selected')) === 5, await page.count('.contents .entry.is-selected'))
  const number = await page.point(field('In all'), { at: [0.8, 0.5] })
  await page.drag(number, { x: number.x + 40, y: number.y }, { hold: true, steps: 8 })
  const during = await page.text(field('In all'))
  await page.press('Escape')
  await page.release()
  const after = await page.text(field('In all'))
  check('Escape puts back a number that is being dragged, and the panel stays', during !== '5' && after === '5', [during, after])
  await page.drag({ x: 700, y: 500 }, { x: 780, y: 470 }, { button: 'right' })
  await page.click({ x: 700, y: 400 })
  await page.press('Delete')
  check('the rest of the page waits', (await page.count('.repeat')) === 1 && (await page.count('.contents .entry.is-selected')) === 5)
  await shot('ring')
  await page.press('Escape')
  await page.waitFor(() => !document.querySelector('.repeat'), { what: 'the closed panel' })
  check('Escape leaves nothing behind', JSON.stringify((await saved()).objects) === JSON.stringify(before))

  await open()
  await page.click('.repeat .word>>text=Grid')
  await type('Across', '3')
  await type('Deep', '2')
  await type('Every, across', '20')
  await page.click('.repeat .word>>text=On')
  await shot('grid')
  await page.press('Control+Enter')
  await page.waitFor(() => !document.querySelector('.repeat'), { what: 'the closed panel' })
  const made = (await saved()).objects
  const group = made.find(node => node.type === 'group' && node.children.length === 6)
  check('six in a group of their own', !!group, made.map(node => node.id))
  await shot('made')
  await page.press('Control+z')
  check('one step takes it back', JSON.stringify((await saved()).objects) === JSON.stringify(before))
}

// The largest interface in the smallest window: the drawing, the task and the text are still there to work
// in, and nothing one needs lies outside of the window. In a large window it is as large as was asked for.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02')
export const options = { size: '960x600', files: MAZE }

export default async ({ page, shot, check }) => {
  /** Where a thing is in the window, CSS pixels; null if there is none. */
  const box = selector => page.evaluate((selector) => {
    const found = document.querySelector(selector)?.getBoundingClientRect()
    return found ? { left: found.left, right: found.right, width: found.width, room: innerWidth } : null
  }, selector)
  const isInside = ({ left, right, room }) => left >= 0 && right <= room + 1
  await page.goto('/designer')
  await page.click('.design')
  await page.waitFor('.start__panel')
  const [search, title] = [await box('.search'), await box('.start__title')]
  check('beside an open panel the first page is all there', search.right <= title.right + 1, [search, title])
  await shot('panel')
  await page.evaluate(() => localStorage.setItem('three-maze-designer-workbench-1', JSON.stringify({ scale: 1.75 })))
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.page__contents')
  await page.sleep(700)
  const middles = [['Alt+1', 'world', '.plate__canvas'], ['Alt+2', 'task', '.page__middle'], ['Alt+3', 'file', '.text__window']]
  for (const [keys, name, middle] of middles) {
    await page.press(keys)
    await page.sleep(500)
    await shot(name)
    const at = await box(middle)
    check(`${name}: there is something to work in`, at?.width >= 250 && isInside(at), at)
    const sheet = await box('.page__sheet')
    check(`${name}: the data sheet is all there`, isInside(sheet), sheet)
  }
  check('Walk can be pressed', isInside(await box('.bar__end')), await box('.bar__end'))
  await page.press('Alt+1')
  await page.press('Control+k')
  await page.waitFor('.palette')
  await shot('commands')
  check('the list of commands is all there', isInside(await box('.palette')), await box('.palette'))
  await page.press('Escape')
  await page.press('Control+Enter')
  await page.sleep(2000)
  await shot('walk')
  await page.press('Escape')

  await page.resize(1600, 1000)
  await page.sleep(300)
  const size = page.webContents.getZoomFactor()
  check('a large window has the size that was asked for', Math.abs(size - 1.75) < 0.01, size)
  await shot('large')

  await page.evaluate(() => localStorage.removeItem('three-maze-designer-workbench-1'))
  await page.resize(1920, 1080)
  await page.goto('/designer?example=/experiments/s-track/s-track.experiment.json')
  await page.waitFor('.page__contents .entry__name')
  const cut = await page.evaluate(() => [...document.querySelectorAll('.page__contents .entry__name')].filter(name => name.scrollWidth > name.clientWidth).map(name => name.textContent))
  check('in a very large one the names of the list have room', !cut.length, cut)
  await shot('very-large')
}

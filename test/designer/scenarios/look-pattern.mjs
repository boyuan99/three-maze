// The pattern editor from the keyboard and the mouse: a new landmark for two walls, then another
// pattern on one of them only; the picture of the corridor, sharp and as an animal resolves it.
import { fileURLToPath } from 'node:url'
import { enter, field, openDesigner, saved } from './_hands.mjs'

export const options = { files: fileURLToPath(new URL('../../../public/skies/previews', import.meta.url)) }
const dialog = { within: '.dialog' }
const closed = page => page.waitFor(() => !document.querySelector('.dialog'), { what: 'the dialog to close' })

export default async ({ page, shot, check }) => {
  await openDesigner(page, '/designer?maze=tMaze')
  await page.click('.entry>>text=leftArmEnd')
  await page.click('.entry>>text=rightArmEnd', { modifiers: ['control'] })
  await page.click('.materials__action>>text=Pattern')
  await page.waitFor('.kinds')
  for (let i = 0; i < 5; i++) await page.press('ArrowRight')
  check('the arrow keys go through the kinds', (await page.text('.kind.is-on')) === 'Rings', await page.text('.kind.is-on'))
  await page.move('.kind>>text=Dots')
  await page.waitFor('.tip')
  await page.move('.kind.is-on')
  await page.sleep(700)
  check('what stands under the kinds about the chosen one covers nothing as a tooltip', (await page.count('.tip')) === 0, await page.text('.tip'))
  await enter(page, 'Period', '10', dialog)
  await enter(page, 'Contrast', '60', dialog)
  await shot('rings')
  await page.click('.words .word>>text=mouse resolves it')
  await shot('as-a-mouse')
  await page.click('.dialog .name input')
  await page.press('Control+A')
  await page.type('goal rings')
  await page.click('.button>>text=Use on the 2 selected')
  await closed(page)
  let now = await saved(page)
  check('both ends wear it under the name that was typed', now.wears('leftArmEnd') === 'goalRings' && now.wears('rightArmEnd') === 'goalRings', [now.wears('leftArmEnd'), now.wears('rightArmEnd')])
  check('one undo step', (await page.evaluate(() => document.querySelector('[aria-label^="Undo"]').getAttribute('aria-label'))) === 'Undo: goalRings on the 2 selected')

  // Two presses on its sample open it again; the change is for one of the two walls
  await page.click('.entry>>text=leftArmEnd')
  await page.click('.sample>>text=goalRings', { count: 2 })
  await page.waitFor('.kinds')
  await page.click('.kind>>text=Dots')
  const diameter = await field(page, 'Diameter', dialog)
  await page.drag(diameter, { x: diameter.x + 16, y: diameter.y }, { hold: true, steps: 8 })
  await shot('dragging')
  await page.release()
  const size = await page.evaluate(() => [...document.querySelectorAll('.dialog .row')].find(r => r.textContent.startsWith('Diameter')).querySelector('.number__value').textContent)
  check('dragging makes the dots larger', Number(size) > 2.5, size)
  await page.click('.button>>text=Only on leftArmEnd')
  await closed(page)
  now = await saved(page)
  const [left, right] = ['leftArmEnd', 'rightArmEnd'].map(id => now.world.textures[now.world.materials[now.wears(id)].texture].image)
  check('one has dots now, the other its rings still', left.includes(`/dots-${size}cm`) && right.includes('/rings-2-10cm'), [left, right])
  check('no image is left over on the disk', now.strays.every(at => at.startsWith('checker-10cm')), now.strays)

  // A number that a tile cannot hold is brought into range, and the form says so
  await page.click('.sample>>text=goalRings2', { count: 2 })
  await page.waitFor('.kinds')
  await enter(page, 'Diameter', '0.2', dialog)
  await page.waitFor('.dialog .message')
  check('too many dots are said', (await page.text('.dialog .message')).startsWith('One tile holds at most 1000 dots'), await page.text('.dialog .message'))
  await shot('too-many')
  await page.press('Escape')
  await closed(page)
}

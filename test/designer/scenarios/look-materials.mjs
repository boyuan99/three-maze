// The materials of a maze as a person changes them: from the tray onto walls, in the wall's own sheet
// by dragging a number, for one wall only, and what is left over taken away. What counts is the file.
import { fileURLToPath } from 'node:url'
import { carry, enter, field, linesOf, openDesigner, saved } from './_hands.mjs'

export const options = { files: fileURLToPath(new URL('../../../public/skies/previews', import.meta.url)) }

export default async ({ page, shot, check }) => {
  await openDesigner(page, '/designer?maze=tMaze')
  await shot('tray')
  const samples = await linesOf(page, '.sample__words')
  check('the name of a material and how many wear it stand on one line', samples.every(([[, name], [, uses]]) => name === uses), samples)

  // Two walls, then a material: it is offered to them
  await page.click('.entry>>text=leftArmNear')
  await page.click('.entry>>text=leftArmFar', { modifiers: ['control'] })
  await page.click('.sample>>text=rightArmWalls')
  check('the material is offered to what was selected', (await page.text('.sample.is-selected .sample__give')) === 'Give it to the 2 selected', await page.text('.sample.is-selected'))
  await page.click('.sample__give')
  await page.waitFor('.sample.is-unused')
  await shot('given')

  // Another one, dragged onto a wall of the drawing: whichever wall is there
  const at = await page.point('canvas', { at: [0.37, 0.5] })
  await page.click(at)
  const wall = await page.text('.entry.is-selected .entry__name')
  check('something stands there', !!wall, wall ?? 'nothing')
  await carry(page, '.sample>>text=goalWalls', at, () => shot('carried'))

  // Back to the bars, then their period with the mouse: the walls follow, and the file has one image at the end
  await page.press('Control+Z')
  await page.click(at)
  const period = await field(page, 'Period')
  await page.drag(period, { x: period.x + 24, y: period.y }, { hold: true, steps: 12 })
  await shot('dragged')
  await page.release()
  const cm = Number(await page.evaluate(() => [...document.querySelectorAll('.page__sheet .row')].find(r => r.textContent.startsWith('Period')).querySelector('.number__value').textContent))
  check('dragging makes the bars wider', cm > 4, cm)
  await page.click('.link>>text=Only here')
  const first = await saved(page)
  const own = first.wears(wall)
  check('the walls wear what they were given', first.wears('leftArmNear') === 'rightArmWalls' && first.wears('leftArmFar') === 'rightArmWalls', [first.wears('leftArmNear'), first.wears('leftArmFar')])
  check('the dragged pattern has a material of its own on this wall', /2$/.test(own ?? '') && own !== first.wears('stemRight'), own)
  const texture = first.world.textures[first.world.materials[own].texture]
  check('the period is the one the field showed', texture.period[0] === cm && texture.image === `assets/grating-v-${cm}cm.png`, texture)
  check('the image holds its recipe', first.image(texture.image).includes('three-maze pattern'))
  check('no image is left over on the disk', first.strays.length === 0, first.strays)

  // What nothing wears any more
  await page.click('.materials__action>>text=unused')
  await page.waitFor(() => !document.querySelector('.sample.is-unused'), { what: 'the unused materials to go' })
  const last = await saved(page)
  check('what was unused is gone, with its texture', !last.world.materials.leftArmWalls && !Object.keys(last.world.textures).some(id => id.startsWith('dots')), Object.keys(last.world.textures))
  await shot('end')

  // A remark about one pattern is not said of the next material
  await page.click('.entry>>text=stemRight')
  await enter(page, 'Orientation', '5')
  await page.waitFor('.page__sheet .message')
  await page.click('.page__sheet [aria-label="Material"]')
  await page.press('ArrowDown')
  await page.press('Enter')
  check('what is said about one material goes with it', (await page.count('.page__sheet .message')) === 0, await page.text('.page__sheet .message'))

  // The patterns are still there when the window has another size
  await page.resize(1000, 760)
  const blank = []
  for (const { id, ...place } of await page.evaluate(() => [...document.querySelectorAll('.sample canvas')].map((canvas) => {
    const { left, top, width, height } = canvas.getBoundingClientRect(), { bottom } = document.querySelector('.materials__samples').getBoundingClientRect()
    return { id: canvas.closest('.sample').dataset.id, x: Math.round(left), y: Math.round(top), width: Math.round(width), height: Math.round(Math.min(bottom - top, height)) }
  }).filter(({ height }) => height > 20))) {
    const pixels = (await page.webContents.capturePage(place)).toBitmap(), greens = pixels.filter((_, i) => i % 4 === 1)
    if (Math.max(...greens.subarray(0, 9000)) - Math.min(...greens.subarray(0, 9000)) < 9) blank.push(id)
  }
  check('no pattern turns blank when the window changes its size', blank.length === 0, blank)
  await page.click('.sample>>text=stemWalls')
  await page.waitFor('[aria-label="Kind of shading"]')
  const kind = await page.evaluate(() => {
    const { textContent, scrollWidth, clientWidth } = document.querySelector('[aria-label="Kind of shading"] .clip')
    return [textContent, scrollWidth, clientWidth]
  })
  check('its sheet, narrow now, still says in full how it is lit', kind[1] <= kind[2], kind)
}

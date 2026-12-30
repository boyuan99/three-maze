// An experiment with two worlds that differ in their looks: a copy of the maze gets other bars, other
// dots and a sky of its own, then loses a material. The first world must stay as it was, and keep the
// images it shares with the copy.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { enter, field, openDesigner, saved } from './_hands.mjs'

export const options = { files: path.join(fileURLToPath(new URL('../../../public', import.meta.url)), 'skies', 'previews') }

const closed = page => page.waitFor(() => !document.querySelector('.panorama, .veil'), { what: 'the dialog to close', timeout: 15000 })
const images = world => Object.values(world.textures).map(texture => texture.image)

export default async ({ page, shot, check }) => {
  await openDesigner(page, '/designer?maze=tMaze')
  const first = JSON.stringify((await saved(page)).experiment.worlds.maze)
  await page.press('Control+K')
  await page.type('Duplicate this world')
  await page.press('Enter')
  await page.waitFor(() => [...document.querySelectorAll('.entry__name')].some(name => name.textContent.trim() === 'maze2'), { what: 'the second world' })

  await page.click('.entry>>text=stemLeft')
  const period = await field(page, 'Period')
  await page.drag(period, { x: period.x + 40, y: period.y }, { steps: 12 })
  await page.click('.entry>>text=leftArmFar')
  await enter(page, 'Diameter', '4')
  await page.click('.entry>>text=maze2')
  await page.click(await field(page, 'Sky', { part: 'button' }))
  await page.waitFor('.photo')
  await page.click('.photo>>text=Overcast')
  await page.waitFor(() => !!document.querySelector('.photo.is-on') && !document.querySelector('.button.is-primary[disabled]'), { what: 'the photograph' })
  await page.click('.button>>text=Use this sky')
  await closed(page)
  await shot('second')

  let now = await saved(page)
  let { maze, maze2 } = now.experiment.worlds
  check('the first world is as it was', JSON.stringify(maze) === first)
  check('only the second one has the sky', !maze.environment?.skybox && maze2.environment?.skybox?.image === 'assets/overcast.exr', maze2.environment)
  check('its bars and dots are its own', !images(maze2).includes(maze.textures[maze.materials.stemWalls.texture].image)
    && !images(maze2).includes(maze.textures[maze.materials.leftArmWalls.texture].image), images(maze2))
  check('the images of both are on the disk', [...images(maze), ...images(maze2)].every(image => now.image(image).length > 0))
  check('no image is left over', now.strays.length === 0, now.strays)

  await page.click('.sample>>text=goalWalls')
  await page.click('.page__sheet button[aria-label="Delete"]')
  await page.click('.dialog .button>>text=Delete')
  await closed(page)
  now = await saved(page)
  ;({ maze, maze2 } = now.experiment.worlds)
  const shared = maze.textures[maze.materials.goalWalls.texture].image
  check('a material goes in one world only', !maze2.materials.goalWalls && JSON.stringify(maze) === first)
  check('and its image stays for the other', !images(maze2).includes(shared) && now.image(shared).length > 0, shared)
}

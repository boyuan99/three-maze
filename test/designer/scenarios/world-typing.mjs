// Numbers typed the way people type them: from field to field with Tab, with Enter and then a key for the
// view, with Alt+3 for another page right after a change. Each of the three once wrote a number into
// the experiment that nobody had typed, and nothing on the page said so; the saved file is what counts.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builder } from './_hands.mjs'

export const options = { size: '1440x900', files: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02') }

export default async ({ page, shot, check }) => {
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('[data-key="object:stemLeft"]', { timeout: 20000 })
  const b = builder(page, 'typing.experiment.json')
  const field = label => `.page__sheet [role="spinbutton"][aria-label="${label}"]`
  const all = nodes => nodes.flatMap(node => node.children ? all(node.children) : [node])
  const wall = async () => {
    const [world] = Object.values((await b.saved()).worlds)
    const { from, to, height, thickness } = all(world.objects).find(node => node.id === 'stemLeft')
    return { length: Math.hypot(to[0] - from[0], to[1] - from[1]), height, thickness }
  }
  const same = (what, value, wanted) => check(what, JSON.stringify(value) === JSON.stringify(wanted), { value, wanted })

  await b.line('object:stemLeft')
  await page.click(field('Length'))
  for (const text of ['80', '12', '2']) {
    await page.type(text)
    await page.press('Tab')
  }
  same('Tab goes on to the next field', await wall(), { length: 80, height: 12, thickness: 2 })

  // The field was opened with the mouse, so after Enter the next key is for the view
  await b.enter('Height', '17')
  await page.press('1')
  await page.waitFor(() => document.querySelector('.head__group .is-on')?.textContent.trim() === 'Top', { what: 'the view from above' })
  await page.press('4')
  same('Enter gives the keys back to the view', (await wall()).height, 17)

  // Opened with the keyboard it keeps them: the arrows step the number
  await page.evaluate(selector => document.querySelector(selector).focus(), field('Height'))
  await page.press('Enter')
  await page.type('14')
  await page.press('Enter')
  await page.press('ArrowUp')
  same('a field opened with a key keeps the keyboard', (await wall()).height, 15)

  await page.press('Alt+3')
  await page.waitFor('.text__area', { what: 'the File page' })
  await shot('file')
  await page.press('Alt+1')
  await page.waitFor(field('Height'))
  same('Alt+3 goes to File and types nothing', (await wall()).height, 15)
}

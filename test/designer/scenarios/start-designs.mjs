// The start screen as somebody uses it who looks for a ready-made design: searching, the families, the
// animal's view, the arrow keys, the panel with the plan, and opening one with Enter.
import { serveSamples } from '../../frontend/designer/ui/start/samples.mjs'

export const options = { size: '1440x900' }

export default async ({ page, shot, check }) => {
  await page.goto('/designer')
  await page.waitFor('.start')
  // With the designs there really are, whose families fill a line: the search field ends with the line, or before
  await page.waitFor('.design')
  const beyond = []
  for (const width of [960, 1100, 1280, 1366, 1440, 1600, 1920]) {
    await page.resize(width, 900)
    beyond.push(await page.evaluate(() => {
      const edge = document.querySelector('.start__plates').getBoundingClientRect().right
      return Math.max(0, Math.round(document.querySelector('.search').getBoundingClientRect().right - edge))
    }))
  }
  check('nothing over the designs reaches beyond them, however wide the window is', beyond.every(px => !px), beyond)
  await page.resize(1440, 900)
  await serveSamples(page, 7)
  await page.goto('/designer')
  await page.waitFor('.design')
  await page.waitFor(() => document.querySelectorAll('.design__picture.is-shown').length > 2, { what: 'the pictures' })
  check('all designs are there', (await page.count('.design')) === 7)
  await shot('designs')

  await page.press('Control+f')
  await page.type('foraging')
  await page.waitFor(() => document.querySelectorAll('.design').length === 2, { what: 'two designs for "foraging"' })
  await page.press('Escape')
  check('Escape empties the search', (await page.count('.design')) === 7)
  await page.evaluate(() => { document.querySelector('.start__page').scrollTop = 1400 })
  await page.press('Control+f')
  await page.type('back')
  await page.waitFor(() => {
    const [first] = document.querySelectorAll('.design'), title = document.querySelector('.chapter').getBoundingClientRect()
    return first.textContent.includes('Hallway') && first.getBoundingClientRect().top >= title.bottom && first.getBoundingClientRect().top < innerHeight / 2
  }, { what: 'the first design found, in view after a search from below' })
  await page.press('Escape')
  await page.evaluate(() => { document.querySelector('.start__page').scrollTop = 0 })
  const tracks = await page.point('.word>>text=Tracks')
  await page.click(tracks)
  check('a family shows its own', (await page.count('.design')) === 2, await page.count('.design'))
  const under = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y).textContent.trim(), tracks)
  check('and stays under the pointer beside the longer count', under === 'Tracks', under)
  await page.click('.word>>text=All')

  await page.click('[data-id="hallway"]')
  await page.waitFor('.panel .plan svg')
  const plan = () => page.text('.panel .plan')
  check('the plan of the file has its lengths', (await plan()).includes('200 cm') && (await plan()).includes('10 cm'), await plan())
  await page.click('.panel .word>>text=What the animal sees')
  await page.waitFor(() => /view/.test(document.querySelector('.panel__picture.is-shown')?.src ?? ''), { what: "the animal's view" })
  await shot('chosen')

  await page.evaluate(() => document.querySelector('.design.is-chosen').focus())
  await page.press('ArrowRight')
  await page.waitFor(() => document.querySelector('.panel__name')?.textContent === 'Eight arms', { what: 'the next design' })
  await page.press('ArrowLeft')
  await page.press('ArrowLeft')
  await page.waitFor(() => document.querySelector('.panel__name')?.textContent === 'T-maze alternation', { what: 'the first design' })
  await page.press('Enter')
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  check('the design is open', /^(tMaze|T-maze)/.test(await page.text('.file')), await page.text('.file'))

  // A double press opens at once, although the panel that the first one opens moves the plates, and
  // however long the page stands still over it
  await page.goto('/designer')
  await page.waitFor('.design')
  await page.evaluate(() => addEventListener('click', () => { for (const end = performance.now() + 900; performance.now() < end;); }, { once: true }))
  await page.click('[data-id="arms"]', { count: 2 })
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  check('a double press opens', /^(radialArm|Radial)/.test(await page.text('.file')), await page.text('.file'))

  // The smallest window: the plate one goes to stands between the titles that stay at the edges, and
  // what makes the worlds change is there to read
  await page.resize(960, 600)
  await page.goto('/designer')
  await page.waitFor('.design')
  await page.evaluate(() => document.querySelector('.design').focus())
  const hidden = []
  for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowUp', 'ArrowUp']) {
    await page.press(key)
    hidden.push(await page.evaluate(() => {
      const plate = document.activeElement, [above, below] = [...document.querySelectorAll('.chapter')].map(title => title.getBoundingClientRect())
      const from = plate.querySelector('.design__frame').getBoundingClientRect().top, to = plate.querySelector('.design__facts').getBoundingClientRect().bottom
      return from < above.bottom || to > below.top ? plate.dataset.id : ''
    }))
  }
  check('no plate one goes to hides behind a title', hidden.every(id => !id), hidden)
  const cut = await page.evaluate(() => [...document.querySelectorAll('.design__facts')].filter(line => line.scrollWidth > line.clientWidth + 1).map(line => line.textContent))
  check('what makes the worlds change stands there whole', cut.length === 0 && (await page.count('.design__worlds')) > 0, cut)
  await shot('small')
}

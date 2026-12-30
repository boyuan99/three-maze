// A maze with a mistake in it, a wall that somebody forgot in the right arm: the walker says that no way leads
// there and goes to the other side, a run of many trials says how often and where, and a click leads to the
// place. Where the stem itself is closed it can do nothing and gives up; put behind the wall it goes on.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DESIGN = 't-maze-alternation'
export const options = {
  size: '1440x900', timeout: 90, files: fileURLToPath(new URL(`../../../public/experiments/${DESIGN}`, import.meta.url)),
}

export default async ({ page, shot, check, sleep }) => {
  /** Saves the design with one more wall under another name, opens it and walks into it. */
  const walkWith = async (name, from, to) => {
    const file = JSON.parse(fs.readFileSync(path.join(page.filesDir, `${DESIGN}.experiment.json`), 'utf8'))
    file.worlds.maze.objects.push({ type: 'wall', id: 'forgotten', from, to, height: 12, material: 'plainWalls' })
    fs.writeFileSync(path.join(page.filesDir, `${name}.experiment.json`), JSON.stringify(file))
    page.answerDialog(`${name}.experiment.json`)
    await page.press('Control+O')
    await page.waitFor(n => document.title.includes(n), { args: [name], what: name, timeout: 15000 })
    await sleep(400)
    await page.press('F5', { settle: 0 })
    await page.waitFor('.strip:not(.is-idle)', { timeout: 15000 })
    await page.press('g')
  }
  const notice = () => page.text('.notice .clip')
  const next = () => page.evaluate(() => [...document.querySelectorAll('.cell.is-zone .next span')].map(e => e.textContent).join(' '))

  await page.goto('/designer')
  await page.waitFor(() => document.querySelector('.designer')?.textContent.includes('Open'), { timeout: 15000, what: 'the start screen' })
  await sleep(400)

  await walkWith('arm-closed', [20, -7], [20, 7])
  await page.press(']')
  await page.press(']')
  await page.waitFor('.notice', { timeout: 40000 })
  await page.waitFor('.cell.is-zone .next')
  const said = [await notice(), await next()]
  check('it says where no way leads and that it goes elsewhere', said[0] === 'The walker finds no way to goalRight: it goes elsewhere', said)
  check('and where it goes instead', /^to goalLeft in \d+\.\d.cm$/.test(said[1]), said)
  await shot('no-way')

  await page.click('.controls .menu-button[aria-label="Walker"]')
  await page.click('.menu__item>>text=Run many trials')
  await page.waitFor('.dialog')
  await page.click('.dialog__foot button>>text=Run 100')
  await page.waitFor('.outcomes', { timeout: 60000 })
  const stuck = await page.text('.stuck li')
  check('a run says how often, and the nearest one gets to it', /^It finds no way to goalRight, \d\d times\s*x 1\d\.\d, z .*Look there$/.test(stuck), stuck)
  await page.move('.dialog .row .clip>>text=on average')
  await sleep(700)
  check('what is to be read in full needs no tooltip', (await page.count('.tip')) === 0)
  await shot('run')
  await page.click('.stuck .link')
  await page.waitFor('.bar')
  await sleep(800)
  await shot('place')
  const told = await page.count('.message')

  await walkWith('stem-closed', [-7, 60], [7, 60])
  await page.waitFor('.notice', { timeout: 10000 })
  check('what the editor said does not lie over the picture', told > 0 && (await page.count('.message')) === 0, told)
  const none = [await notice(), await next()]
  check('where it can go nowhere it does not say that it does', /^The walker finds no way to goal(Left|Right)$/.test(none[0]), none)
  check('and how far it is is not a number', none[1] === 'goalLeft cannot be reached', none)
  await page.waitFor(() => document.querySelector('.notice .link'), { timeout: 12000, what: 'the walker to give up' })
  await shot('given-up')
  await page.click('.notice .link>>text=This trial again')
  await sleep(300)
  check('from the start of the trial it tries again', (await page.count('.notice')) === 1 && (await page.count('.notice .link')) === 0)
  await page.click('.plan svg', { at: [0.5, 0.08], modifiers: ['alt'] })
  await page.waitFor('.marks .mark', { timeout: 15000, what: 'the end of a trial behind the wall' })
  check('behind the wall it gets on, and nothing is said any more', (await page.count('.notice')) === 0)
  await shot('behind')
}

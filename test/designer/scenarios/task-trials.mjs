// The trials of a session under the state machine: the figures of the blocks typed in their table, a
// block more, a value for each block, a waiting time drawn for every trial with its seed, what the
// strip says about a trial, how a session ends; checked in the saved file.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1280x800', files: MAZE }

const NAME = 'tmaze.experiment.json'

export default async ({ page, shot, check }) => {
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8')).task
  }
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const choose = text => page.click(`.popover [role^="menuitem"]>>text=${text}`)
  const type = async (label, text, within = '.trials') => {
    await page.click(`${within} [role="spinbutton"][aria-label="${label}"]`)
    await page.type(text)
    await page.press('Enter')
  }
  const length = () => page.text('.trials__end')

  await page.goto('/designer?maze=tMaze&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  page.answerDialog(NAME)
  await page.waitFor('.trials__length')
  const before = await length()

  // A block is longer, and there is one more
  await type('Trials of shaping', '30')
  await page.click('.trials [aria-label="Add a block"]')
  await page.waitFor(() => document.querySelectorAll('.trials .table__block').length === 3, { what: 'a third block' })
  let task = await saved()
  same('three blocks', task.trials.blocks.map(block => block.trials).slice(0, 2), [30, 100])
  await shot('three-blocks')
  await page.waitFor(was => document.querySelector('.trials__end')?.textContent !== was, {
    args: [before], what: 'the new length of the session',
  })
  check('the session is longer now', (await length()) !== before, [before, await length()])

  // Another word for one block only
  await page.click('.trials tbody tr:nth-child(2) .picker')
  await shot('a-value-for-a-block')
  await page.click('.popover [role="option"]>>text=either')
  same('one block has another rule', (await saved()).trials.blocks.map(block => block.params.rule).slice(0, 2), [
    'either', 'either',
  ])
  await page.press('Control+z')

  // A waiting time that is drawn for every trial, and the seed that comes with it
  await page.click('.trials [aria-label="Add a factor"]')
  await choose('A number from a range')
  await page.waitFor('.page__sheet [aria-label="Lowest"]')
  await type('Highest', '6', '.page__sheet')
  await shot('drawn-for-every-trial')
  task = await saved()
  same('the factor is there, with a seed', [task.trials.factors, Number.isInteger(task.trials.seed)], [
    { delay: { uniform: [2, 6] } }, true,
  ])
  await page.click('.trials__title')
  await page.click('.page__sheet [aria-label="Draw another seed"]')
  check('another seed is drawn', (await saved()).trials.seed !== task.trials.seed, task.trials.seed)

  // The strip says what a trial is
  await page.move('.trials__holder svg', { at: [0.5, 0.3] })
  await page.waitFor('.trials__read')
  check(
    'a trial, its block and what is drawn for it',
    /^\s*\d+\s+alternation/.test(await page.text('.trials__read')) && (await page.text('.trials__read')).includes('delay'),
    await page.text('.trials__read')
  )
  await shot('one-trial')

  // In a small window everything has its place, and what is wider than the page can be scrolled to
  await page.click('.head .word>>text=Table')
  await page.resize(960, 600)
  const wide = await page.evaluate(() => ['.trials__head', '.table-view', '.trials__table'].map((selector) => {
    const { scrollWidth, clientWidth } = document.querySelector(selector), { overflowX } = getComputedStyle(document.querySelector(selector))
    return scrollWidth <= clientWidth || /auto|scroll/.test(overflowX)
  }))
  same('nothing is out of reach at the side', wide, [true, true, true])
  await shot('in-a-small-window')
  await page.resize(1280, 800)
  await page.click('.head .word>>text=Graph')

  // How a session ends
  await page.click('.trials__title')
  await page.click('.page__sheet .link>>text=Set a time')
  await type('After a time', '45', '.page__sheet')
  same('it ends after a time, too', (await saved()).end, { maxDuration: 2700 })
  await shot('how-it-ends')
}

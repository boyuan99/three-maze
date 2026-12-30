// In which order the trials come: every session draws its own once anything is drawn, and has the one of the file if
// that is wanted, as the data sheet, the strip and the sheet of a factor say; a factor that has no value more than so
// many times in a row, on its sheet and where worlds change by chance, and what is left of both when a rule is changed.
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
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8'))
  }
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const type = async (label, text, within = '.page__sheet') => {
    await page.click(`${within} [role="spinbutton"][aria-label="${label}"]`)
    await page.type(text)
    await page.press('Enter')
  }
  const said = async selector => (await page.text(selector)).replace(/\s+/g, ' ').trim()
  /** The longest row of marks at one height on the sheet of a factor: how often a value comes one after the other. */
  const longestRun = () => page.evaluate(() => {
    const heights = [...document.querySelector('.page__sheet .drawn path').getAttribute('d').matchAll(/M\S+ (\S+?)v/g)].map(match => match[1])
    let run = 0
    return Math.max(...heights.map((height, i) => (run = height === heights[i - 1] ? run + 1 : 1)))
  })
  /** Whether the sheet asks in which order the trials of a session come. */
  const asks = () => [...document.querySelectorAll('.page__sheet .word')].some(word => word.textContent.trim() === 'A new order')
  /** The seed and the wish as the file has them, and its version. */
  const order = ({ version, task: { trials: { seed, seedPerSession } } }) => [version, Number.isInteger(seed), seedPerSession]

  await page.goto('/designer?maze=tMaze&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  page.answerDialog(NAME)
  same('without anything that is drawn there is neither a seed nor a choice', [order(await saved()), await page.evaluate(asks)], [['1.0', false, undefined], false])

  // The first factor: nobody has to think of the order
  await page.click('.trials [aria-label="Add a factor"]')
  await page.click('.popover [role^="menuitem"]>>text=Each value equally often')
  await page.waitFor('.page__sheet .drawn')
  let file = await saved()
  same('with the first factor every session draws its own order', order(file), ['1.1', true, true])
  check('its sheet says that a session has another one than this', /for rehearsals\. Every session draws another one\.$/.test(await said('.page__sheet .note')), await said('.page__sheet .note'))
  check('and so does the strip', /a new order every session/.test(await said('.trials__sum')), await said('.trials__sum'))
  same('where no die asks to be pressed', await page.count('.trials [aria-label="Draw another seed"]'), 0)
  const free = await longestRun()
  await shot('a-factor')

  // No long rows
  await page.click('.page__sheet .link>>text=Set a number')
  await page.waitFor('.page__sheet [aria-label="At most in a row"]')
  same('three in a row to begin with', (await saved()).task.trials.factors, { side: { balancedShuffle: ['left', 'right'], maxRun: 3 } })
  check('the marks show it', free > 3 && await longestRun() === 3, [free, await longestRun()])
  await shot('three-in-a-row')
  await type('At most in a row', '2')
  same('or two', [(await saved()).task.trials.factors.side.maxRun, await longestRun()], [2, 2])
  await page.click('.page__sheet [aria-label="Add a value"]')
  await page.waitFor(() => document.querySelectorAll('.page__sheet .value').length === 3, { what: 'a third value' })
  same('a third value leaves it', (await saved()).task.trials.factors.side, { balancedShuffle: ['left', 'right', 'value3'], maxRun: 2 })
  await page.press('Control+z')
  await page.waitFor(() => document.querySelectorAll('.page__sheet .value').length === 2, { what: 'the two values of before' })
  // Its field waits for what it is to be, a word as well as a number
  await page.click('.page__sheet [aria-label="Add a value"]')
  await page.waitFor('.page__sheet [aria-label="Value 3"]')
  await page.type('middle')
  await page.press('Enter')
  same('a new value can be typed at once', (await saved()).task.trials.factors.side.balancedShuffle, ['left', 'right', 'middle'])
  await page.press('Control+z')
  await page.press('Control+z')
  await page.move('.trials .is-factors tbody .is-figure')
  await page.waitFor('.tip')
  same('the table under the drawing says it, too', await said('.tip'), 'equally often, at most 2 in a row: left, right')
  await shot('in-the-table')
  await page.click('.page__sheet [aria-label="No limit"]')
  same('and no limit again', (await saved()).task.trials.factors, { side: { balancedShuffle: ['left', 'right'] } })

  // One order for every session, and back
  await page.click('.trials__title')
  await page.waitFor(asks, { what: 'the choice of an order' })
  check('the sheet of the trials says what the seed is for', /^This seed is for rehearsals/.test(await said('.page__sheet .note')), await said('.page__sheet .note'))
  await shot('a-new-order')
  const { seed } = file.task.trials
  await page.click('.page__sheet .word>>text=This order')
  file = await saved()
  same('every session has the order of the seed, in a file as it was before', [order(file), file.task.trials.seed], [['1.0', true, undefined], seed])
  same('the strip has the seed and its die', [await said('.trials__sum'), await page.count('.trials [aria-label="Draw another seed"]')], [`110 in 2 blocks, seed ${seed}`, 1])
  await shot('this-order')
  await page.press('Control+z')
  same('undo takes it back', order(await saved()), ['1.1', true, true])

  // The world of every trial by chance is drawn in the same way
  await page.click('.trials .table__block>>text=side')
  await page.click('.page__sheet [aria-label="Delete"]')
  await page.click('.workspace>>text=World')
  await page.click('.page__sheet button>>text=Switch worlds')
  await page.click('.dialog .way>>text=Duplicate')
  await page.waitFor('.dialog .pair')
  await page.click('.dialog .word>>text=For every trial')
  await page.click('.dialog .word>>text=By chance')
  const rehearsed = () => page.waitFor('.result:not(.is-outdated) .result__said', { timeout: 8000 })
  await page.click('.dialog .link>>text=Set a number')
  await type('At most in a row', '1', '.dialog')
  await rehearsed()
  same('the rule in words', await said('.result__rule'), 'every trial in maze or maze2, equally often, at most 1 in a row')
  check('and what a session does', /^Rehearsed: 1 trial in maze2?, 1 trial in maze2?, .* Every session draws another order\.$/.test(await said('.result__said')), await said('.result__said'))
  await shot('worlds-by-chance')
  await page.click('.dialog button>>text=Add the rule')
  await page.waitFor('.page__sheet .rule')
  const { task: { trials } } = await saved()
  same('the factor of the rule has it', [trials.seedPerSession, trials.factors], [true, { context: { balancedShuffle: ['maze', 'maze2'], maxRun: 1 } }])

  // Another fade is no reason for another order
  await page.click('.page__sheet .rule__words')
  await page.waitFor('.dialog [aria-label="At most in a row"]')
  await page.click('.dialog .word>>text=Fade')
  await rehearsed()
  await page.click('.dialog button>>text=Change the rule')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the closed dialog' })
  file = await saved()
  same('a rule that is changed leaves the order as it was', file.task.trials, trials)
  check('and has its fade', JSON.stringify(file.task).includes('"fade"'), file.task)
}

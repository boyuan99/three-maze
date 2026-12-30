// The values of a parameter on its data sheet, world by world: a number that is dragged is one step of undo, and
// Escape puts it back, also in a world that is not the one being edited; a world without one gets one, and the block
// gives way to it. What is typed into the list of a factor is a number if it looks like one.
import { linesOf } from './_hands.mjs'

export const options = { size: '1280x800' }

export default async ({ page, shot, check }) => {
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const values = () => page.evaluate(
    () => [...document.querySelectorAll('.page__sheet [role="spinbutton"]')].map(field => Number(field.getAttribute('aria-valuenow')))
  )
  /** The right end of the number of the last world. */
  const last = () => page.waitFor(() => {
    const box = [...document.querySelectorAll('.page__sheet [role="spinbutton"]')].at(-1)?.getBoundingClientRect()
    return box && { x: Math.round(box.right - 8), y: Math.round(box.top + box.height / 2) }
  }, { what: 'the number of the last world' })

  await page.goto('/designer?example=/experiments/longer-corridor/longer-corridor.experiment.json&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  await page.click('.contents [data-key="state:run"]')
  await page.waitFor('.page__sheet .operand__source')
  const lines = (await linesOf(page, '.page__sheet .action')).filter(line => line.some(([words]) => words === 'rewardMs'))
  check('the name of a value stands on one line with the words beside it', lines.length === 1 && new Set(lines[0].map(([, at]) => at)).size === 1, lines)
  await page.click('.contents [data-key="parameter:rewardMs"]')
  const before = await values(), at = await last()
  same('every world has its own reward', before, [40, 55, 70])

  await page.drag(at, { x: at.x + 80, y: at.y }, { steps: 10 })
  const after = await values()
  check('it is more in the last world only', after[2] > 70 && after[0] === 40 && after[1] === 55, after)
  await shot('more-in-one-world')
  await page.press('Control+z')
  same('one step of undo takes all of the drag back', await values(), before)

  await page.drag(at, { x: at.x + 80, y: at.y }, { steps: 10, hold: true })
  await page.press('Escape')
  await page.release()
  same('Escape puts it back', await values(), before)
  check('and leaves nothing to undo', await page.evaluate(() => document.querySelector('.bar [aria-label^="Undo"]').disabled))

  // A new parameter of the blocks is none of the worlds until one gives it a value
  await page.click('.contents [data-key="section:parameters"] [aria-label="Add a parameter"]')
  await page.click('.popover [role^="menuitem"]>>text=A number')
  await page.waitFor('.page__sheet .in__world')
  await page.click('.page__sheet .in .link')
  same('the block and one world have a value', await values(), [1, 1])
  await page.move('.page__sheet .in')
  await shot('a-value-that-nobody-reads')
  await page.click('.page__sheet .cross[aria-label^="Remove"]')
  same('only the world has one now', await values(), [1])
  check('it is a parameter of the worlds', (await page.text('.page__sheet')).startsWith('Parameter of the worlds'), await page.text('.page__sheet'))

  // Three waiting times, each equally often, typed over the words that stand there
  await page.click('.trials [aria-label="Add a factor"]')
  await page.click('.popover [role^="menuitem"]>>text=Each value equally often')
  for (const [i, seconds] of ['2', '4'].entries()) {
    await page.click(`.page__sheet input[aria-label="Value ${i + 1}"]`)
    await page.press('Control+a')
    await page.type(seconds)
    await page.press('Enter')
  }
  await page.click('.page__sheet [aria-label="Add a value"]')
  same('a factor of numbers', await values(), [2, 4, 5])

  // Of two designs that decide by names, among several conditions and in a group: what is compared can be read
  for (const [id, state] of [['hidden-goal-arena', 'setOut'], ['y-maze-gratings', 'changeWorld']]) {
    await page.goto(`/designer?example=/experiments/${id}/${id}.experiment.json&workspace=task`)
    await page.click(`.contents [data-key="state:${state}"]`)
    await page.waitFor('.page__sheet .part__right')
    same(`no value of a condition is cut in ${id}`, await page.evaluate(() => [...document.querySelectorAll('.page__sheet .part .picker__value')]
      .filter(value => value.scrollWidth > value.clientWidth).map(value => value.textContent)), [])
  }
  await page.click('.contents [data-key="factor:side"]')
  await page.move('.page__sheet .use__words')
  await page.waitFor('.tip')
  same('a use that has no room is told in full', await page.text('.tip'), 'if side is left and isNegative is false')
}

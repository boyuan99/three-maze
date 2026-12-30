// Sessions that go from one world into another: the only world is duplicated, a rule is made in words, with
// a number that is dragged and put back, and found again on the sheet of the world, in the drawing of the
// task and under its trials; a second one through a zone, from the sheet of that zone; a rule is changed
// and removed. The task in the saved file says what the words said, and is as before when no rule is left.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1600x1000', files: MAZE }

const NAME = 'tmaze.experiment.json'

export default async ({ page, shot, check }) => {
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8'))
  }
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const switches = ({ task }) => JSON.stringify(task).split('"switchWorld"').length - 1
  /** The dialog has run the task with the rule as it stands. */
  const rehearsed = () => page.waitFor('.result:not(.is-outdated) .result__said', { timeout: 8000 })
  const type = async (label, text) => {
    await page.click(`.dialog [role="spinbutton"][aria-label="${label}"]`)
    await page.type(text)
    await page.press('Enter')
  }
  const said = () => page.text('.result__rule')

  await page.goto('/designer?maze=tMaze')
  await page.waitFor('[data-key="object:stemLeft"]', { timeout: 20000 })
  page.answerDialog(NAME)
  const before = await saved()

  // With one world there is nowhere to go: a second one is offered first
  await page.click('.page__sheet button>>text=Switch worlds')
  await page.waitFor('.dialog .way')
  await shot('one-world')
  await page.click('.dialog .way>>text=Duplicate')
  await page.waitFor('.dialog .pair')
  const every = await page.point('.dialog .word>>text=For every trial'), when = await page.point('.dialog .word>>text=When something happens')
  await page.click(every)
  await page.waitFor('.dialog .block')
  await page.click(when)
  await page.waitFor('.dialog .pair')
  same('the words stay under the pointer in a window that gets shorter and longer', await page.point('.dialog .word>>text=For every trial'), every)
  await type('Trials', '15')
  await page.click('.dialog .word>>text=Fade')
  await rehearsed()
  await shot('a-rule')
  same('the rule in words', (await said()).replace(/\s+/g, ' ').trim(), 'in maze, after 15 trials, go to maze2 with a fade of 1 s')
  // Between two trials this task shows black
  check(
    'it is said that nobody will see that fade', (await page.text('.result__said')).includes('nothing is seen of the fade'),
    await page.text('.result__said')
  )
  const takes = '.dialog [role="spinbutton"][aria-label="How long the switch takes"]'
  const seconds = () => page.evaluate(selector => Number(document.querySelector(selector).getAttribute('aria-valuenow')), takes)
  await page.waitFor(takes)
  const { x, y } = await page.point(takes)
  await page.drag({ x, y }, { x: x + 60, y }, { steps: 10, hold: true })
  check('a number of the dialog can be dragged', await seconds() > 1, await seconds())
  await page.press('Escape')
  await page.release()
  same('and Escape puts it back', await seconds(), 1)
  await rehearsed()
  await page.press('Control+Enter')
  await page.waitFor('.page__sheet .rule')
  let file = await saved()
  same(
    'the file has two worlds and one switch, in the format that has them',
    [Object.keys(file.worlds), switches(file), file.version], [['maze', 'maze2'], 1, '1.1']
  )
  await page.waitFor('.page__sheet .rule__unseen')
  check('the sheet of the world says so, too', (await page.text('.page__sheet .rule')).includes('nothing is seen of the fade'), await page.text('.page__sheet .rule'))
  await shot('on-the-sheet-of-the-world')
  await page.click('.worlds__one>>text=maze2')
  await page.waitFor('.page__sheet .into')
  same('where a rule only leads into a world nothing stands before its words', await page.text('.page__sheet .into'), 'Into it')
  await page.click('.worlds__one>>text=maze')

  // The zone at the end of an arm: what the task does there, and a way into the other world
  await page.click('[data-key="zone:goalLeft"]')
  await shot('a-zone')
  await page.click('.page__sheet button>>text=Switch the world here')
  await page.waitFor('.dialog .pair')
  await rehearsed()
  await shot('through-a-zone')
  await page.click('.dialog button>>text=Add the rule')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the closed dialog' })
  file = await saved()
  same('there are two switches now', switches(file), 2)

  // Both in the drawing and as bars under the trials
  await page.click('.workspace>>text=Task')
  await page.waitFor('.graph .state', { timeout: 10000 })
  await page.waitFor(() => ![...document.querySelectorAll('.graph .view')].some(view => view.classList.contains('is-waiting')), {
    timeout: 15000, what: 'what the animal sees in each state',
  })
  await page.waitFor('.trials__names', { timeout: 8000 })
  await shot('in-the-task')
  const [names, bars] = await page.evaluate(() => ['.trials__names .trials__name', '.trials .run g'].map(
    selector => [...document.querySelectorAll(selector)].map((row) => {
      const { top, height } = (row.querySelector('.run__bar') ?? row).getBoundingClientRect()
      return Math.round(top + height / 2)
    })
  ))
  check(
    'every world stands beside its own bars',
    names.length === 2 && bars.length === 2 && names.every((y, i) => Math.abs(y - bars[i]) <= 3), { names, bars }
  )
  check(
    'a switch is written in its state', await page.count('.graph .is-switch') + await page.count('.graph .line__crossing') === 2,
    [await page.count('.graph .is-switch'), await page.count('.graph .line__crossing')]
  )

  // The rule that waits for trials has a fade, the one of the zone has none
  await page.waitFor('.graph .is-switch .does__unseen')
  same('one of them has a fade that is not seen', await page.count('.graph .is-switch .does__unseen'), 1)
  await page.move('.graph .is-switch:has(.does__unseen)')
  await page.waitFor('.tip')
  check('its tooltip says why', (await page.text('.tip')).endsWith('nothing is seen of the fade.'), await page.text('.tip'))
  await shot('a-fade-that-is-not-seen')

  // From the transition to its rule, and another number
  await page.click('.graph .is-switch:has(.does__unseen)')
  await page.waitFor('.page__sheet .switch__unseen')
  await page.sleep(500)
  same('the tooltip does not come back after the press', await page.count('.tip'), 0)
  await shot('on-the-sheet-of-the-transition')
  await page.click('.page__sheet .flow__rule')
  await page.waitFor('.dialog .pair')
  await rehearsed()
  await type('Trials', '8')
  await rehearsed()
  await page.click('.dialog button>>text=Change the rule')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the closed dialog' })
  file = await saved()
  check(
    'the count it waits for is another one',
    JSON.stringify(file.task).includes('"ge":8') || JSON.stringify(file.task).includes('"eq":8'), file.task
  )

  // Without its rules the task is what it was: one goes by its cross, the other from its window, which
  // must lead out also when the world it names is gone
  await page.click('.workspace>>text=World')
  await page.press('Escape')
  await page.waitFor('.page__sheet .rule')
  await page.move('.page__sheet .rule')
  await page.click('.page__sheet .rule [aria-label="Remove this rule"]')
  await page.click('.worlds__one>>text=maze2', { button: 'right' })
  await page.click('[role="menuitem"]>>text=Remove')
  await page.waitFor(() => !document.querySelector('.worlds'), { what: 'one world only' })
  await page.click('.page__sheet .rule__words')
  await page.waitFor('.dialog .way')
  await shot('a-rule-left-over')
  await page.click('.dialog__foot .button>>text=Remove the rule')
  await page.waitFor(() => !document.querySelector('.page__sheet .rule'), { what: 'a sheet without rules' })
  same('the task is as it was', (await saved()).task, before.task)
  await shot('without-rules')

  // Forty trials in three blocks are forty still
  await page.goto('/designer?example=/experiments/familiar-novel/familiar-novel.experiment.json')
  await page.click('.page__sheet .foot button')
  await page.click('.dialog .word>>text=For every trial')
  await page.waitFor('.dialog .block')
  same('the blocks have as many trials as the session', await page.evaluate(
    () => [...document.querySelectorAll('.dialog .block [role="spinbutton"]')].map(field => Number(field.getAttribute('aria-valuenow')))
  ), [13, 14, 13])
}

// A criterion over the last trials: a rule that goes on to the next world once enough of them ended well,
// made in words, changed, and taken away again without a trace; then a variable of one's own that counts
// them, with what it counts and which trials count chosen on its sheet, asked for in a condition, begun
// anew by an action and recorded; checked in the saved file.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1280x800', files: MAZE }

const NAME = 'criterion.experiment.json'

export default async ({ page, shot, check }) => {
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8')).task
  }
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const plain = async selector => (await page.text(selector)).replace(/\s+/g, ' ').trim()
  const line = key => page.click(`.contents [data-key="${key}"]`)
  const type = async (label, text, within) => {
    await page.click(`${within} [role="spinbutton"][aria-label="${label}"]`)
    await page.type(text)
    await page.press('Enter')
  }
  /** One of the things in the menu or the list that is open, by its own words alone. */
  const choose = async (words, role = 'menuitem') => page.click(await page.waitFor((words, role) => {
    const found = [...document.querySelectorAll(`.popover [role^="${role}"]`)]
      .find(one => (one.querySelector('.menu__label, .list__label') ?? one).textContent.trim() === words)
    if (!found) return null
    found.scrollIntoView({ block: 'nearest' })
    const { left, top, width, height } = found.getBoundingClientRect()
    return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) }
  }, { args: [words, role], what: `"${words}"` }))

  // ---- a rule for the worlds ----

  await page.goto('/designer?maze=tMaze')
  await page.waitFor('[data-key="object:stemLeft"]', { timeout: 20000 })
  page.answerDialog(NAME)
  const before = await saved()
  await page.click('.page__sheet button>>text=Switch worlds')
  await page.click('.dialog .way>>text=Duplicate')
  await page.waitFor('.dialog .pair')
  const rehearsed = () => page.waitFor('.result:not(.is-outdated) .result__said', { timeout: 8000 })
  await rehearsed()
  await shot('conditions')
  await page.click('.dialog .when__radio>>text=When enough of the last trials ended well')
  await rehearsed()
  await shot('enough-of-the-last')
  same('the rule in words', await plain('.result__rule'), 'in maze, when 8 of the last 10 trials ended with correct, go to maze2')
  check(
    'it is tried with an animal that does well: its eighth trial is enough',
    (await plain('.result__said')).startsWith('Rehearsed with an animal that makes no mistakes: 8 trials in maze and'), await plain('.result__said')
  )
  const rows = await page.evaluate(() => [...document.querySelectorAll('.dialog .when')].map(row => Math.round(row.getBoundingClientRect().height)))
  check('its fields stand in one line', new Set(rows).size === 1, rows)

  await type('Last trials', '5', '.dialog')
  await page.waitFor('.dialog .result__problem')
  same('what cannot be reached is said', await plain('.dialog .result__problem'), 'There are only 5 trials to count.')
  await shot('more-than-there-are')
  await type('Trials that ended well', '4', '.dialog')
  await rehearsed()
  await page.click('.dialog button>>text=Add the rule')
  await page.waitFor('.page__sheet .rule')
  await shot('on-the-sheet-of-the-world')
  let task = await saved()
  same('a variable counts by itself', task.variables.ofTheLast, { countOf: 'correct', inLast: 5 })
  check('it is asked for', JSON.stringify(task).includes('{"var":"ofTheLast","ge":4}'), task.stateMachine)
  check('and begins anew', JSON.stringify(task).includes('"ofTheLast":0'), task.stateMachine)
  await page.click('.page__sheet .rule__words')
  await page.waitFor('.dialog .pair')
  await page.click('.dialog .outcome>>text=error')
  await rehearsed()
  await shot('a-rule-changed')
  await page.click('.dialog button>>text=Change the rule')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the closed dialog' })
  same('it counts both outcomes now', (await saved()).variables.ofTheLast, { countOf: ['correct', 'error'], inLast: 5 })
  await page.move('.page__sheet .rule')
  await page.click('.page__sheet .rule [aria-label="Remove this rule"]')
  await page.waitFor(() => !document.querySelector('.page__sheet .rule'), { what: 'a sheet without rules' })
  // The worlds have names in the task as long as there are two of them
  same('without the rule nothing is left of it', (await saved()).variables, before.variables)

  // The next world of three: what a rule offers first leads on, and it is tried with an animal that gets there
  await page.click('.page__sheet button>>text=Add a rule')
  await page.waitFor('.dialog .pair')
  await page.click('.dialog .when__radio>>text=When enough of the last trials ended well')
  await page.click('.dialog button>>text=Add the rule')
  await page.waitFor('.page__sheet .rule')
  await page.click('.worlds__one>>text=maze2')
  await page.click('.page__sheet [aria-label="More"]')
  await choose('Duplicate')
  await page.waitFor(() => document.querySelectorAll('.worlds__one').length === 3, { what: 'the third world' })
  await page.click('.worlds__one>>text=maze2')
  await page.click('.page__sheet button>>text=Add a rule')
  await page.waitFor('.dialog .pair')
  await rehearsed()
  same('it goes on to the world that no rule leads to yet', await plain('.result__rule'), 'in maze2, after 20 trials, go to maze3')
  same('after the eight that lead there', await plain('.result__said'),
    'Rehearsed with an animal that makes no mistakes: 8 trials in maze, 20 trials in maze2 and 82 trials in maze3.')
  await shot('the-next-of-three')
  await page.press('Escape')
  for (let i = 0; i < 2; i++) await page.press('Control+z')
  await page.waitFor(() => document.querySelectorAll('.worlds__one').length === 2, { what: 'the two worlds of before' })

  // ---- a variable of one's own ----

  await page.click('.workspace>>text=Task')
  await page.waitFor('.graph .state', { timeout: 10000 })
  await page.click('.contents [aria-label="Add a variable"]')
  await page.waitFor('.popover [role="menuitem"]')
  await shot('kinds-of-variables')
  await choose('A count over the last trials')
  await page.waitFor('.page__sheet .says')
  same('its sheet says what it is', await plain('.page__sheet .says'), 'How many of the last 10 trials ended with correct.')
  await shot('a-count')
  await type('Of the last', '20', '.page__sheet')
  await page.click('.page__sheet .word>>text=Only some')
  await page.waitFor(() => document.querySelectorAll('.page__sheet .outcomes').length === 2, { what: 'the trials that count' })
  same('what it counts is always among them', await page.evaluate(() =>
    [...document.querySelectorAll('.page__sheet .outcomes')].map(row => [...row.querySelectorAll('.outcome')].map(one => one.disabled))), [[true, false], [true, false]])
  await shot('a-count-of-some')
  await page.click('.page__sheet .word>>text=All')
  await page.waitFor(() => document.querySelectorAll('.page__sheet .outcomes').length === 1, { what: 'all trials' })
  await page.click('.page__sheet .picker[aria-label="What it holds"]')
  await page.waitFor('.popover [role="option"]')
  await shot('what-it-holds')
  await page.press('Escape')
  await page.click('.page__sheet [aria-label="Recorded with every trial"] .word>>text=On')
  await shot('a-count-recorded')
  const [name] = Object.keys((await saved()).variables).filter(id => !(id in before.variables))
  task = await saved()
  same('the file has it', [name, task.variables[name], task.record.perTrial.includes(name)], ['goodLately', { countOf: 'correct', inLast: 20 }, true])

  // Asked for in a condition of its own, where it is a number, and begun anew by an action
  await page.click('.contents [aria-label="Add a condition"]')
  await page.waitFor('.page__sheet .part')
  await page.click('.page__sheet .part__left')
  await choose(name, 'option')
  await shot('in-a-condition')
  await line('state:judge')
  await page.click('.page__sheet .actions [aria-label="Add an action"]')
  await page.waitFor('.kinds')
  await page.type('set a var')
  await page.press('Enter')
  await page.waitFor(() => !document.querySelector('.kinds'), { what: 'the closed list' })
  await page.click('.page__sheet .set .picker[aria-label="Variable"]')
  await choose(name, 'option')
  await page.waitFor('.page__sheet .set')
  await shot('begins-anew')
  check('an action can only begin it anew', (await plain('.page__sheet .set')).includes('begins anew'), await plain('.page__sheet .set'))
  task = await saved()
  same('which sets it to 0', task.stateMachine.states.judge.entry?.at(-1), { set: { [name]: 0 } })

  // The operator has no number to set there, but a button can do what the action does
  await line(`variable:${name}`)
  await page.waitFor('.page__sheet .says')
  check('it is offered to nobody as a setting', !(await plain('.page__sheet')).includes('For the operator'), await plain('.page__sheet'))
  await page.click('.contents [aria-label="Add a button"]')
  await page.waitFor('.popover [role="menuitem"]')
  await choose('Set a variable')
  await page.waitFor('.page__sheet .set')
  await page.click('.page__sheet .set .picker[aria-label="Variable"]')
  await choose(name, 'option')
  await page.waitFor('.page__sheet .set__anew')
  await shot('a-button-begins-it-anew')
  same('and a button has it so', (await saved()).buttons, { set: { label: 'Set a variable', do: [{ set: { [name]: 0 } }] } })
  check('nothing is wrong with it', !/error/i.test(await page.text('.checks')), await page.text('.checks'))
}

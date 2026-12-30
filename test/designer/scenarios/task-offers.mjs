// What an experiment offers the person who runs it, written down in the Task workspace: the size of the reward becomes a
// setting with a name, a unit and limits, and a button in the list of the task gets something to do and something to
// say. Both are in the saved file as they were meant, and every step can be undone.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1280x800', files: MAZE }

const NAME = 'offers.experiment.json'

export default async ({ page, shot, check }) => {
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8'))
  }
  const line = key => page.click(`.contents [data-key="${key}"]`)
  const choose = text => page.click(`.popover [role^="menuitem"]>>text=${text}`)
  const sheet = async () => (await page.text('.page__sheet')).replace(/\s+/g, ' ')
  const write = async (label, text) => {
    await page.click(`.page__sheet input[aria-label="${label}"]`)
    await page.press('Control+a')
    await page.type(text)
    await page.press('Enter')
  }
  const number = async (label, text) => {
    await page.click(`.page__sheet [role="spinbutton"][aria-label="${label}"]`)
    await page.type(text)
    await page.press('Enter')
  }
  const word = (row, text) => page.click(`.page__sheet [role="radiogroup"][aria-label="${row}"] .word>>text=${text}`)

  await page.goto('/designer?maze=tMaze&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  page.answerDialog(NAME)

  // The reward, where it stands
  await line('state:judge')
  same('the states around it are named to the last letter', await page.evaluate(() =>
    [...document.querySelectorAll('.near__name')].filter(name => name.scrollWidth > name.clientWidth).map(name => name.textContent)), [])
  await page.click('.page__sheet [aria-label="Reward: where the value comes from"]')
  await page.waitFor('.popover [role^="menuitem"]')
  await shot('where-a-value-comes-from')
  await choose('A new setting')
  await page.waitFor('.page__sheet .operand__source')
  await page.click('.page__sheet .operand__source')
  await page.waitFor('.page__sheet [aria-label="What the operator reads"]')
  await shot('a-setting')
  same('a reward begins with the limits of all rewards', (await saved()).task.variables.reward, {
    initial: 70, setting: { label: 'Reward', unit: 'ms', min: 20, max: 300 }
  })
  same('its start value has the unit that its limits have', await page.evaluate(() =>
    ['Start value', 'Lowest value', 'Highest value'].map(name =>
      document.querySelector(`.page__sheet [role="spinbutton"][aria-label="${name}"]`).closest('.row__value').textContent.trim())), ['70ms', '20ms', '300ms'])
  await write('What the operator reads', 'Water for a correct choice')
  await number('Lowest value', '40')
  // What lies beyond them is not taken
  await number('Highest value', '30')
  await number('Start value', '500')
  same('the limits hold for each other and for the start value', (await saved()).task.variables.reward, {
    initial: 70, setting: { label: 'Water for a correct choice', unit: 'ms', min: 40, max: 70 }
  })
  await page.press('Control+z')
  await write('What the operator reads', 'x'.repeat(41))
  check('a name that is too long says so', (await sheet()).includes('At most 40 characters'), await sheet())
  await shot('too-long')
  await page.press('Escape')
  check('every trial cannot set it back', await page.evaluate(() => [...document.querySelectorAll('.page__sheet .word')]
    .find(word => word.textContent.trim() === 'Starts anew').disabled))

  // A variable that is there already
  await line('variable:choice')
  check('only a number is for the operator', !(await sheet()).includes('For the operator'), await sheet())
  await page.click('.contents [data-key="section:variables"] [aria-label="Add a variable"]')
  await choose('A number')
  await word('Whether the operator can change it', 'Yes')
  await page.waitFor('.page__sheet [aria-label="What the operator reads"]')
  await word('Whether the operator can change it', 'No')
  await page.waitFor(() => !document.querySelector('.page__sheet [aria-label="What the operator reads"]'), { what: 'the shorter sheet' })
  same('one that it is not says nothing of it', (await saved()).task.variables.count, { initial: 0 })

  // A button
  await page.click('.contents [data-key="section:buttons"] [aria-label="Add a button"]')
  await page.waitFor('.popover [role^="menuitem"]')
  await shot('a-button-that')
  await choose('Set a variable')
  await page.waitFor('.page__sheet [aria-label="What the button says"]')
  await write('What the button says', 'Five trials without water')
  await page.click('.page__sheet .actions [aria-label="Add an action"]')
  await page.waitFor('.kinds')
  await page.type('teleport')
  await page.press('Enter')
  await page.waitFor(() => document.querySelectorAll('.page__sheet .actions .action').length === 2, { what: 'the second action' })
  await line('button:set')
  await page.press('F2')
  await page.waitFor('.line__input input, input.line__input')
  await page.type('probes')
  await page.press('Enter')
  await page.waitFor('.contents [data-key="button:probes"]')
  await shot('a-button')
  // It sets the first variable of the task until somebody says which one
  await page.click('.page__sheet .set .picker[aria-label="Variable"]')
  await page.click('.popover [role="option"]>>text=count')
  await number('Value of count', '5')
  same('it does both, one after the other', (await saved()).task.buttons, {
    probes: { label: 'Five trials without water', do: [{ set: { count: 5 } }, { teleport: 'start' }] }
  })
  const cut = await page.evaluate(() => [...document.querySelectorAll('.page__sheet .section__title .clip')]
    .filter(words => words.scrollWidth > words.clientWidth).map(words => words.textContent))
  same('the titles of its sheet are there to the last letter', cut, [])
  const says = await page.evaluate(() => {
    const field = document.querySelector('.page__sheet input[aria-label="What the button says"]')
    return [field.scrollWidth - field.clientWidth, field.value]
  })
  same('and so is what the button says', says, [0, 'Five trials without water'])

  // As with all parts of a task
  await page.press('Control+d')
  await page.waitFor('.contents [data-key="button:probes2"]')
  await page.press('Delete')
  await page.waitFor(() => !document.querySelector('.contents [data-key="button:probes2"]'), { what: 'the copy to go' })
  await page.press('Control+z')
  await page.waitFor('.contents [data-key="button:probes2"]')
  await page.press('Control+z')
  same('a copy that comes and goes leaves nothing behind', Object.keys((await saved()).task.buttons), ['probes'])
  await line('variable:count')
  check('a variable says which button sets it', (await sheet()).includes('probes, when pressed'), await sheet())
  await shot('who-sets-it')
  const file = await saved()
  same('the file says which version it needs', file.version, '1.1')
}

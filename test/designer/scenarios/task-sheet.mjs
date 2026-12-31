// The data sheets of the Task workspace: a reward typed and then read from a block's parameter, an
// action from the list of all actions, a condition of two parts, transitions put in another order by
// dragging, names that reach every place they are used in, a variable that something needs taken away;
// checked in the saved file.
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
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8')).task
  }
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const line = key => page.click(`.contents [data-key="${key}"]`)
  /** Chooses in the menu or the list that is open. */
  const choose = text => page.click(`.popover [role^="menuitem"]>>text=${text}`)
  const pick = async (label, text) => {
    await page.click(`.page__sheet .picker[aria-label="${label}"]`)
    await page.waitFor('.popover [role="option"]')
    // 'all of these hold' is part of 'not all of these hold', too
    await page.click(await page.evaluate((words) => {
      const { left, top, width, height } = [...document.querySelectorAll('.popover [role="option"]')]
        .find(option => option.textContent.trim() === words).getBoundingClientRect()
      return { x: left + width / 2, y: top + height / 2 }
    }, text))
  }

  await page.goto('/designer?maze=tMaze&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  page.answerDialog(NAME)

  // The reward: another figure, then one for each block
  await line('state:judge')
  await page.click('.page__sheet [role="spinbutton"][aria-label="Reward"]')
  await page.type('90')
  await page.press('Enter')
  await shot('state')
  same('a typed reward', (await saved()).stateMachine.states.judge.always[0].do[0], { reward: { durationMs: 90 } })
  await page.click('.page__sheet [aria-label="Reward: where the value comes from"]')
  await shot('where-a-value-comes-from')
  await choose('A new parameter')
  await page.waitFor('.page__sheet .operand__source')
  await shot('a-reward-for-each-block')
  let task = await saved()
  same('the reward is read from the block', task.stateMachine.states.judge.always[0].do[0], {
    reward: { durationMs: { param: 'reward' } }
  })
  same('every block has it, with what it was', task.trials.blocks.map(block => block.params.reward), [90, 90])

  // One of all the actions, found by a word
  await page.click('.page__sheet .flow [aria-label="Add an action"]')
  await page.waitFor('.kinds')
  await shot('all-actions')
  await page.type('timer')
  await page.press('Enter')
  await page.waitFor(() => !document.querySelector('.kinds'), { what: 'the closed list' })
  task = await saved()
  same('a new timer is started', task.stateMachine.states.judge.always[0].do.at(-1), { timer: { start: 'wait', duration: 2 } })

  // The way that is tried first: dragged by its number
  const [first, second] = await page.evaluate(() => [...document.querySelectorAll('.page__sheet .flow__number')].map(
    (el) => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 } }
  ))
  await page.drag(second, { x: first.x, y: first.y - 14 }, { hold: true, steps: 12 })
  await shot('dragging-a-transition')
  await page.release()
  task = await saved()
  same('the second way is the first now', task.stateMachine.states.judge.always.map(way => way.if ?? null), [null, 'correct'])
  await page.press('Control+z')

  // A condition with two parts, one of them in a group of its own
  await line('guard:correct')
  await shot('condition')
  await page.click('.page__sheet [aria-label="Add to this group"]')
  await choose('A comparison')
  await shot('condition-with-one-more')
  await pick('How they are joined', 'all of these hold')
  task = await saved()
  same(
    'the condition has one part more, and all have to hold', [Object.keys(task.guards.correct), task.guards.correct.all?.length],
    [['all'], 4]
  )

  // A new name goes everywhere; what needs a variable goes with it, and the message says so
  await line('variable:lastChoice')
  await shot('variable')
  await page.press('F2')
  await page.waitFor('.line__input input, input.line__input')
  await page.type('previous')
  await page.press('Enter')
  task = await saved()
  check(
    'no place has the old name',
    !JSON.stringify(task).includes('lastChoice') && JSON.stringify(task).split('previous').length > 3, task.variables
  )
  await line('variable:previous')
  await page.press('Delete')
  await page.waitFor(() => [...document.querySelectorAll('.message')].some(message => message.textContent.includes('previous')), {
    what: 'the message that says what else is gone'
  })
  await shot('without-the-variable')
  task = await saved()
  check('nothing asks for a variable that is gone', !JSON.stringify(task).includes('previous'), task)

  // Several at once
  await line('state:choose')
  await page.click('.contents [data-key="state:judge"]', { modifiers: ['shift'] })
  await page.click('.page__sheet button>>text=Freeze')
  task = await saved()
  same(
    'all of them freeze the animal when they begin',
    ['choose', 'judge'].map(id => task.stateMachine.states[id].entry.some(action => action.freeze === true)), [true, true]
  )
  await shot('two-states')
}

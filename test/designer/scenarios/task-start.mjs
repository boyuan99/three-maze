// An experiment without a task: the workspace says what a task is and offers a few made for the zones
// that are there. Each of them runs as it is; one is taken, taken back, and another begun from nothing.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1440x900', theme: 'dark', files: MAZE }

const NAME = 'tmaze.experiment.json'

export default async ({ page, shot, check }) => {
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8')).task
  }
  await page.goto('/designer?maze=tMaze&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  page.answerDialog(NAME)

  await page.click('.page__sheet button>>text=Remove the task')
  await page.waitFor('.starters')
  await shot('no-task', { settle: 300 })
  check('the file has none', await saved() === undefined)
  const count = await page.count('.starter:not(:disabled)')
  check('there are at least three to begin with', count >= 3, count)

  // Each of them is a task without a remark that takes an animal through its trials
  for (let i = 1; i <= count; i++) {
    const title = await page.text(`.starters li:nth-child(${i}) .starter__title`)
    await page.click(`.starters li:nth-child(${i}) .starter`)
    await page.waitFor('.graph .state')
    await page.waitFor(() => !document.querySelector('.checks')?.textContent.match(/warning|error/), {
      timeout: 6000, what: `no problems in "${title}"`,
    })
    await page.waitFor(
      () => ![...document.querySelectorAll('.graph .view')].some(view => view.classList.contains('is-waiting')),
      { timeout: 15000, what: 'what the animal sees in each state' }
    )
    await shot(`task-${i}`, { settle: 400 })
    check(
      `"${title}" comes to its end`,
      await page.count('.page__sheet .figure') === 3 && !(await page.count('.trials__length.is-warned')),
      await page.text('.trials__end')
    )
    await page.press('Control+z')
    await page.waitFor('.starters')
  }

  // From nothing: one state, a transition out of it from the '+' of the list
  await page.click('.start__foot button>>text=Begin with one empty state')
  await page.waitFor('.graph .state')
  await page.click('.find [aria-label="Add something"]')
  await shot('what-can-be-added')
  await page.press('Escape')
  await page.press('Escape')
  await page.click('.plate .head button>>text=State')
  const { stateMachine } = await saved()
  check('there are two states', Object.keys(stateMachine.states).length === 2, stateMachine)
  await shot('from-nothing', { settle: 300 })
}

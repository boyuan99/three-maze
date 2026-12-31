// The state machine as a picture to work on: a state put somewhere else, a transition drawn from its
// grip and led to another state by its end, a frame around states, a state added on the paper, names
// that take their references and their place along, the same task as a table with its keys; checked in
// the saved file and in its sidecar.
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
  const places = () =>
    JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME.replace('.experiment.json', '.designer.json')), 'utf8')).states
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const boxOf = id => page.evaluate((name) => {
    const { left, top, width, height } = document.querySelector(`.graph [data-state="${name}"]`).getBoundingClientRect()
    return { x: left, y: top, width, height }
  }, id)
  const lines = () => page.count('.graph .line[data-flow]')
  const still = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 1

  await page.goto('/designer?maze=tMaze&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  await page.waitFor(() => ![...document.querySelectorAll('.graph .view')].some(view => view.classList.contains('is-waiting')), {
    timeout: 15000, what: 'what the animal sees in each state',
  })
  await shot('graph')
  page.answerDialog(NAME)

  // A state is put somewhere else, back, and there again
  const before = await boxOf('betweenTrials')
  await page.drag('[data-state="betweenTrials"] .state__name', { x: 500, y: 560 }, { hold: true, steps: 14 })
  await shot('dragging')
  await page.release()
  const after = await boxOf('betweenTrials')
  check('a state goes where it is dragged', after.x < before.x - 200, { before, after })
  await page.press('Control+z')
  check('undo puts it back', still(await boxOf('betweenTrials'), before), await boxOf('betweenTrials'))
  await page.press('Control+Shift+z')
  check('redo puts it there again', still(await boxOf('betweenTrials'), after), await boxOf('betweenTrials'))

  // Its new name goes into every transition that leads to it, and it stays where it is
  await page.click('.graph .state__name>>text=betweenTrials', { count: 2 })
  await page.waitFor('.graph .state__input')
  await page.type('pause')
  await page.press('Enter')
  await page.waitFor('[data-state="pause"]')
  let task = await saved()
  same('the transitions follow a renamed state', task.stateMachine.states.judge.always.map(way => way.goto), ['pause', 'pause'])
  check('it stays where it was put', still(await boxOf('pause'), after) && Array.isArray(places().pause), places())

  // A transition is drawn from the grip on an edge; a menu asks what it waits for
  const count = await lines()
  const grip = '[data-grip="right"][data-of="choose"]'
  await page.move('[data-state="choose"] .state__name')
  await page.waitFor(grip)
  await page.drag(grip, '[data-state="pause"] .state__name', { hold: true, steps: 14 })
  await shot('drawing-a-transition')
  await page.release()
  await page.waitFor('.popover .menu__item')
  await shot('what-it-waits-for')
  await page.click('.popover .menu__item>>text=After a time')
  await page.waitFor(n => document.querySelectorAll('.graph .line[data-flow]').length === n + 1, {
    args: [count], what: 'the new line',
  })
  await shot('drawn', { settle: 350 })
  task = await saved()
  same(
    'a timer was made for it', [task.stateMachine.states.choose.entry.at(-1), task.stateMachine.states.choose.on['timer:wait']],
    [{ timer: { start: 'wait', duration: 2 } }, [{ goto: 'pause' }]]
  )
  await page.press('Control+z')
  check(
    'undo takes both away', await lines() === count && !JSON.stringify((await saved()).stateMachine).includes('timer:wait'),
    await lines()
  )

  // The end of a transition is taken to another state; a frame selects the states it touches
  await page.click('.graph .flow>>text=enters goalLeft')
  await page.waitFor('.grip.is-end')
  await page.drag('.grip.is-end', '[data-state="pause"] .state__name', { hold: true, steps: 12 })
  await shot('taking-an-end')
  await page.release()
  same('the transition leads elsewhere', (await saved()).stateMachine.states.choose.on['enter:goalLeft'][0].goto, 'pause')
  await page.press('Control+z')
  const [first, second] = [await boxOf('choose'), await boxOf('judge')]
  await page.drag({ x: first.x - 20, y: first.y - 20 }, { x: second.x + second.width + 20, y: second.y + 60 }, { steps: 10 })
  same('a frame selects two states', await page.count('.graph .state.is-selected'), 2)

  // Pressed twice, the paper gets a state; Delete takes it away
  await page.click({ x: 1130, y: 560 }, { count: 2 })
  await page.waitFor('.graph .state__input')
  await page.type('reward')
  await page.press('Enter')
  await page.waitFor('[data-state="reward"]')
  await shot('added')
  await page.press('Delete')
  check('Delete removes the selected state', await page.count('[data-state="reward"]') === 0)

  // The same as a table: the keys go line by line, and what leads to a removed state goes with it
  await page.click('.word>>text=Table')
  await page.press('Escape')
  for (let i = 0; i < 3; i++) await page.press('ArrowDown')
  await shot('table')
  check(
    'the third line is the second way out of the first state', (await page.text('.page__sheet')).includes('goalRight'),
    await page.text('.page__sheet')
  )
  await page.click('.state-cell__name>>text=judge')
  await page.press('Delete')
  await shot('table-without-a-state')
  task = await saved()
  same(
    'no transition leads to nothing',
    [Object.keys(task.stateMachine.states), JSON.stringify(task.stateMachine).includes('judge')], [['choose', 'pause'], false]
  )
  await page.press('Control+z')
  same('undo brings all of it back', Object.keys((await saved()).stateMachine.states), ['choose', 'judge', 'pause'])

  // Far away the names are what counts
  await page.click('.word>>text=Graph')
  await page.wheel('[data-state="choose"]', 900)
  await shot('from-far', { settle: 300 })
  await page.press('Control+0')
  await page.press('Control+a')
  await shot('all-selected', { settle: 350 })
  same('all states are selected', await page.count('.graph .state.is-selected'), 3)
}

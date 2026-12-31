// A delayed alternation as an experimenter builds it, from one empty state and on the data sheets alone:
// states made where a transition leads to them, a choice remembered, a condition of three parts with a
// name, a pause drawn for every trial, a longer one after an error, two blocks with another rule. The
// saved file has the task that was meant, nothing is wrong with it, and rehearsed it comes to its end.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1600x1000', files: MAZE, timeout: 120 }

const NAME = 'alternation.experiment.json'

export default async ({ page, shot, check }) => {
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  /** The middle of the last thing with exactly these words; `part`: where in it the words are. */
  const named = (selector, words, part) => page.waitFor((selector, words, part) => {
    const found = [...document.querySelectorAll(selector)]
      .filter(el => (part ? el.querySelector(part) : el)?.textContent.trim() === words && el.getBoundingClientRect().width > 0).at(-1)
    if (!found) return null
    found.scrollIntoView({ block: 'nearest' })
    const { left, top, width, height } = found.getBoundingClientRect()
    return { x: Math.round(left + width / 2), y: Math.round(top + height / 2) }
  }, { args: [selector, words, part], what: `${selector} "${words}"` })
  const menu = async words => page.click(await named('.popover [role^="menuitem"]', words, '.menu__label'))
  const option = async words => page.click(await named('.popover [role="option"]', words, '.list__label'))
  const line = key => page.click(`.contents [data-key="${key}"]`)
  /** Types a name that is not in the list that is open. */
  const fresh = async (name) => {
    await page.click('.popover .new__field')
    await page.type(name)
    await page.press('Enter')
  }
  const rename = async (key, name) => {
    await line(key)
    await page.press('F2')
    await page.waitFor('.line__input input, input.line__input')
    await page.press('Control+a')
    await page.type(name)
    await page.press('Enter')
  }
  /** One of all the actions, found by a word; `where`: the list on the sheet it is added to. */
  const action = async (what, where = '.page__sheet .actions') => {
    await page.click(`${where} [aria-label="Add an action"]`)
    await page.waitFor('.kinds')
    await page.type(what)
    await page.press('Enter')
    await page.waitFor(() => !document.querySelector('.kinds'), { what: 'the closed list' })
  }
  const transition = async (words) => {
    await page.click('.page__sheet [aria-label="Add a transition"]')
    await menu(words)
  }
  /** The ways out on the sheet of a state, in their order. */
  const way = async (n) => {
    await page.waitFor(n => document.querySelectorAll('.page__sheet .flow').length > n, { args: [n], what: `the way ${n}` })
    await page.evaluate(() => { document.querySelectorAll('.page__sheet .flow').forEach((el, i) => { el.dataset.nth = i }) })
    return `.page__sheet .flow[data-nth="${n}"]`
  }
  const part = async (n) => {
    await page.evaluate(() => {
      document.querySelectorAll('.page__sheet .part:not(.is-join)').forEach((el, i) => { el.dataset.nth = i })
    })
    return `.page__sheet .part[data-nth="${n}"]`
  }
  const leadsTo = async (n, name, isNew = false) => {
    await page.click(`${await way(n)} .flow__target`)
    await (isNew ? fresh(name) : option(name))
  }

  await page.goto('/designer?maze=tMaze&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  page.answerDialog(NAME)
  await page.click('.page__sheet button>>text=Remove the task')
  await page.click('.start__foot button>>text=Begin with one empty state')
  await page.waitFor('.graph .state')

  // Running to one of two sides
  await rename('state:run', 'choose')
  await action('start a trial')
  await transition('Enters goalLeft')
  await leadsTo(0, 'judge', true)
  await transition('Enters goalRight')
  await leadsTo(1, 'judge')
  await page.click('.contents [aria-label="Add a variable"]')
  await menu('One of several words')
  await page.click('.page__sheet .word>>text=Starts anew')
  await page.press('Control+d')
  await rename('variable:choice2', 'lastChoice')
  await page.click('.page__sheet .word>>text=Kept')
  await line('state:choose')
  for (const [n, side] of [[0, 'left'], [1, 'right']]) {
    await action('set a var', await way(n))
    await page.click(`${await way(n)} .set__value .picker`)
    await option(side)
  }
  await shot('a-choice')

  // Right or wrong
  await line('state:judge')
  await transition('At once')
  await transition('At once')
  await page.click(`${await way(0)} [aria-label="Add a condition"]`)
  await menu('A comparison')
  await page.click(`${await part(0)} .part__left`)
  await option('lastChoice')
  await page.click(`${await part(0)} .part__is`)
  await option('is not')
  await page.click(`${await part(0)} .part__right .operand__switch`)
  await menu('choice')
  await action('reward', await way(0))
  for (const [n, outcome, next] of [[0, 'correct', 'pause'], [1, 'error', 'timeOut']]) {
    await action('end the trial', await way(n))
    await page.click(`${await way(n)} .picker[aria-label="Outcome"]`)
    await fresh(outcome)
    await leadsTo(n, next, true)
  }
  await shot('right-or-wrong', { settle: 400 })

  // Two pauses: a random time after a right choice, a longer one after a wrong one
  for (const [state, timer] of [['pause', 'delay'], ['timeOut', 'penalty']]) {
    await line(`state:${state}`)
    for (const what of ['set a var', 'blank', 'freeze', 'teleport', 'start a timer']) await action(what)
    await page.click('.page__sheet .set .picker[aria-label="Variable"]')
    await option('lastChoice')
    await page.click('.page__sheet .set__value .operand__switch')
    await menu('choice')
    await page.click('.page__sheet .picker[aria-label="Timer"]')
    await fresh(timer)
    if (state === 'pause') {
      await page.click('.page__sheet [aria-label="Time: where the value comes from"]')
      await menu('A new factor')
      await line(`state:${state}`)
    } else {
      await page.click('.page__sheet [role="spinbutton"][aria-label="Time"]')
      await page.type('8')
      await page.press('Enter')
    }
    await transition(timer)
    await action('show', await way(0))
    await action('unfreeze', await way(0))
    await leadsTo(0, 'choose')
  }
  await shot('two-pauses', { settle: 400 })

  // The condition gets a name and two more parts, one of them another rule in every block
  await line('state:judge')
  await page.click(`${await way(0)} [aria-label="More about this transition"]`)
  await menu('Give the condition a name')
  await page.waitFor('.line__input input, input.line__input')
  await page.press('Control+a')
  await page.type('correct')
  await page.press('Enter')
  await page.click('.page__sheet [aria-label="Add a condition"]')
  await menu('A comparison')
  await page.click('.page__sheet .picker[aria-label="How they are joined"]')
  await option('any of these holds')
  await page.click(`${await part(1)} .part__left`)
  await option('lastChoice')
  await rename('block:main', 'shaping')
  await page.click('.trials [role="spinbutton"][aria-label="Trials of shaping"]')
  await page.type('10')
  await page.press('Enter')
  await page.click('.trials [aria-label="Add a block"]')
  await rename('block:block', 'alternation')
  await page.click('.trials [aria-label="Add a parameter"]')
  await menu('A word')
  await line('guard:correct')
  await page.click('.page__sheet [aria-label="Add to this group"]')
  await menu('A comparison')
  await page.click(`${await part(2)} .part__left`)
  await option('rule')
  await page.click('.trials tbody tr:nth-child(2) .picker')
  await fresh('alternate')
  await page.waitFor('.trials__length:not(.is-warned)', { timeout: 8000 })
  await line('state:choose')
  await shot('the-whole-task', { settle: 500 })

  check('nothing is wrong with it', (await page.text('.checks')).trim() === 'No problems', await page.text('.checks'))
  check('rehearsed it comes to its end', /^expected: about \d+ min$/.test((await page.text('.trials__length')).trim()), await page.text('.trials__length'))
  await page.press('Control+s')
  await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
  const { task } = JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8'))
  const { choose, judge, pause, timeOut } = task.stateMachine.states
  same('its states', [task.stateMachine.initial, Object.keys(task.stateMachine.states).sort()], [
    'choose', ['choose', 'judge', 'pause', 'timeOut'],
  ])
  same('a choice is remembered', [choose.entry, choose.on], [[{ trial: 'start' }], {
    'enter:goalLeft': [{ do: [{ set: { choice: 'left' } }], goto: 'judge' }],
    'enter:goalRight': [{ do: [{ set: { choice: 'right' } }], goto: 'judge' }],
  }])
  same('only a right one is rewarded', judge.always, [
    { if: 'correct', do: [{ reward: { durationMs: 70 } }, { trial: { end: 'correct' } }], goto: 'pause' },
    { do: [{ trial: { end: 'error' } }], goto: 'timeOut' },
  ])
  same('what is right', task.guards.correct.any.map(one => [one.var ?? one.param, one.ne ?? one.eq]), [
    ['lastChoice', { var: 'choice' }], ['lastChoice', 'none'], ['rule', 'either'],
  ])
  const back = [{ do: [{ display: 'on' }, { freeze: false }], goto: 'choose' }]
  const rest = [{ set: { lastChoice: { var: 'choice' } } }, { display: 'blank' }, { freeze: true }, { teleport: 'start' }]
  same('a pause of a random time', [pause.entry, pause.on], [
    [...rest, { timer: { start: 'delay', duration: { factor: Object.keys(task.trials.factors)[0] } } }], { 'timer:delay': back },
  ])
  same('a longer one after an error', [timeOut.entry, timeOut.on], [
    [...rest, { timer: { start: 'penalty', duration: 8 } }], { 'timer:penalty': back },
  ])
  same('two blocks with another rule', task.trials.blocks.map(({ id, trials, params }) => [id, trials, params.rule]), [
    ['shaping', 10, 'either'], ['alternation', 20, 'alternate'],
  ])
}

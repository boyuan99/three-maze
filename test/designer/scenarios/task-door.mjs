// A world that changes around the animal, built as the guide says it (docs/scene-designer-guide.md, "a door that opens
// when the mouse comes near"): a track with a zone, a copy of it, a wall across the zone of the first one, and two rules
// that leave the animal where it is. The file says so, the rehearsal of the rule and the task's page too, the checks
// find nothing; then the zone lies so that the door is where the animal is when it shuts, and they do. The walker runs
// through the open door.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builder } from './_hands.mjs'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway01')
export const options = { size: '1280x800', files: MAZE }

export default async ({ page, shot, check }) => {
  const b = builder(page, 'door.experiment.json')
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const words = async selector => (await page.text(selector)).replace(/\s+/g, ' ').trim()
  const choose = async (label, option, within = '.dialog') => {
    await page.click(`${within} .picker[aria-label="${label}"]`)
    await page.waitFor('.list__options')
    await page.click(`.list__option>>text=${option}`)
    await page.waitFor(() => !document.querySelector('.list__options'), { what: 'the closed list' })
  }
  const problems = () => page.evaluate(() => [...document.querySelectorAll('.problem__words')].map(line => line.textContent))
  /** What the checks say in the bar, once they have looked at everything */
  const checks = wanted => page.waitFor(text => {
    const button = document.querySelector('.checks:not(.is-checking)')
    return button && new RegExp(text).test(button.ariaLabel) ? button.ariaLabel : null
  }, { args: [wanted], timeout: 10000, what: `the checks to say ${wanted}` })
  const rename = async (line, to) => {
    await page.click(`${line} .entry__name`, { count: 2 })
    await page.waitFor('.world__input input, input.world__input')
    await page.type(to)
    await page.press('Enter')
    await page.waitFor(() => !document.querySelector('.world__input'), { what: `the name ${to}` })
  }

  await page.goto('/designer')
  await page.click('.maze>>text=Linear track')
  await page.waitFor('.panel__form')
  if (await page.count('.panel__form .picker[aria-label="Reward zones"]')) await choose('Reward zones', 'At the far end', '.panel__form')
  else await page.click('.panel__form .word>>text=At the far end')
  await page.click('.panel__open')
  await page.waitFor('[data-key="object:nearWall"]', { timeout: 20000 })
  await rename('.world', 'shut')
  await b.view('Top')
  let at = await b.plan()
  await page.press('z')
  await page.click(at(0, 0))
  await page.waitFor('[data-key="zone:zone"]')
  await b.enter('Size along z', 20)
  await page.press('Escape')
  await page.press('Escape')

  // The copy is the world in which the door is open
  await page.click('.page__sheet [aria-label="More"]')
  await page.click('[role="menuitem"]>>text=Duplicate')
  await page.waitFor('.worlds__one.is-current')
  await rename('.worlds__one.is-current', 'open')
  await page.click('.worlds__one>>text=shut')
  await b.view('Top')
  at = await b.plan()
  await page.press('w')
  await page.click(at(-5.5, 0))
  await page.click(at(5.5, 0), { count: 2 })
  await page.press('Escape')
  await page.press('Escape')
  await page.waitFor('[data-key="object:wall"]')
  await b.rename('object:wall', 'door')
  await page.press('Escape')
  await shot('1-the-shut-door')

  // The rule that opens it: the row under the list of spawn points says that the animal stays
  await page.click('.page__sheet button>>text=Add a rule')
  await page.waitFor('.dialog .pair')
  await page.click('.dialog .when__radio>>text=When the animal enters or leaves a zone')
  await choose('Zone', 'zone')
  await page.click('.dialog .picker[aria-label="Where the animal appears"]')
  await page.waitFor('.list__options')
  const offered = await page.evaluate(() => [...document.querySelectorAll('.list__option')].map(one => one.textContent.trim()))
  same('"Arrives at" offers the place where the animal is, and the spawn point', offered, ['Where it is', 'start'])
  await shot('2-arrives-at')
  await page.press('ArrowUp')
  await page.press('Enter')
  await page.waitFor('.result:not(.is-outdated) .result__said', { timeout: 8000 })
  same('the rule says it', await words('.result__rule'), 'in shut, when the animal enters zone, go to open in the same place')
  await shot('3-the-rule')
  await page.click('.dialog .word>>text=Fade')
  await page.waitFor('.dialog [role="spinbutton"][aria-label="How long the switch takes"]')
  const running = () => words('.dialog [aria-label="Running meanwhile"] [aria-checked="true"]')
  same('and a fade lets it run on', await running(), 'Goes on')
  const [row, result] = await page.evaluate(() => [
    document.querySelector('.dialog [aria-label="Running meanwhile"]').getBoundingClientRect().bottom,
    document.querySelector('.dialog__result').getBoundingClientRect().top,
  ])
  check('what a fade asks for is in view', row <= result, { row, result })
  await shot('4-with-a-fade')
  await page.click('.dialog .word>>text=At once')
  await choose('Where the animal appears', 'start')
  await page.click('.dialog .word>>text=Fade')
  await page.waitFor('.dialog [aria-label="Running meanwhile"]')
  const held = await running()
  await choose('Where the animal appears', 'Where it is')
  same('whichever of the two is chosen first', [held, await running()], ['Has no effect', 'Goes on'])
  await page.click('.dialog .word>>text=At once')
  await page.click('.dialog button>>text=Add the rule')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the closed dialog' })

  // The far end is behind the door, but the animal gets there after it has opened
  await checks('No problems')

  // And the one that shuts it, in the other world
  await page.click('.worlds__one>>text=open')
  await page.click('.page__sheet button>>text=Add a rule')
  await page.waitFor('.dialog .pair')
  await page.click('.dialog .when__radio>>text=When the animal enters or leaves a zone')
  await choose('Enters or leaves', 'leaves')
  await choose('Zone', 'zone')
  await choose('Where the animal appears', 'Where it is')
  await page.click('.dialog button>>text=Add the rule')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the closed dialog' })
  await page.waitFor('.page__sheet .rule')
  await shot('5-the-rules-on-the-sheet')
  let file = await b.saved()
  const run = file.task.stateMachine.states.run.on
  const rule = (from, to) => [{ if: { param: 'world', eq: from }, do: [{ switchWorld: { world: to, keep: 'pose' } }] }]
  same('the file has both, with "keep"', [file.version, run['enter:zone'], run['exit:zone']], ['1.1', rule('shut', 'open'), rule('open', 'shut')])
  await checks('No problems')

  // A plan for every trial beside the door sends the animal back as soon as that has opened: the window says so
  await page.click('.page__sheet .rule__words')
  await page.waitFor('.dialog .pair')
  await page.click('.dialog .word>>text=For every trial')
  await page.waitFor('.result:not(.is-outdated) .result__said', { timeout: 15000 })
  check('a session that goes round for ever does not come to its end', /The session does not come to its end: \d+ of \d+ trials\./.test(await words('.result__said')), await words('.result__said'))
  await page.press('Escape')

  // The task's own page
  await page.click('.workspace>>text=Task')
  await page.waitFor('.graph .state', { timeout: 10000 })
  await page.waitFor(() => ![...document.querySelectorAll('.graph .view')].some(view => view.classList.contains('is-waiting')), { timeout: 15000, what: 'the pictures' })
  await page.waitFor('.trials__names', { timeout: 8000 })
  await shot('6-in-the-task')
  same('the strip of the worlds has both, though every trial begins in the first', await page.evaluate(() =>
    [...document.querySelectorAll('.trials .run g')].map(row => row.querySelectorAll('.run__bar').length > 1)), [true, true])
  const top = () => page.evaluate(() => document.querySelector('.graph .is-switch').getBoundingClientRect().top)
  const stood = await top()
  await page.click('.graph .is-switch')
  await page.waitFor('.page__sheet .passage')
  same('its lines stay where they are when it is picked', await top(), stood)
  await shot('7-the-action')
  check('the sheet of the transition says it, too', (await words('.page__sheet')).includes('Where it is'))

  // The zone moves on, so that the animal can leave it where the door shuts: the checks say at how many places, and what
  // is in the way
  await page.click('.workspace>>text=World')
  await page.click('.worlds__one>>text=open')
  await b.line('zone:zone')
  await b.enter('Position z', -12)
  same('one note comes of it', await checks('note|warning|error'), '1 note')
  await page.press('Escape')
  await page.click('.checks')
  await page.waitFor('.problem')
  const said = await problems()
  check('the checks say at how many of the places the door is in the way', said.some(line => /At \d+ % of the places where the animal can be when "open" changes into "shut", "door" is in its way, so it is put on spawn point "start"/.test(line)), said)
  await shot('8-what-the-checks-say')
  await page.press('Escape')
  await page.press('Control+z')
  await checks('No problems')
  file = await b.saved()

  // Walk: up to the door, and through it
  await page.press('F5', { settle: 0 })
  await page.waitFor('.strip:not(.is-idle)', { timeout: 15000 })
  const world = async () => (await page.text('.cell.is-zone .world')).replace('in ', '')
  same('the walk begins at the shut door', await world(), 'shut')
  await page.press('g')
  await page.waitFor(() => document.querySelector('.cell.is-zone .world')?.textContent.includes('open'), { timeout: 15000, what: 'the open door' })
  await page.press('Space')
  await page.sleep(200)
  await shot('9-the-door-has-opened')
  same('and nothing warns of a way that opens', await page.count('.notice'), 0)
  const events = await page.text('.walk')
  check('the list of what happened says that the animal stayed', events.includes('open'), events.slice(0, 200))
  await page.press('Space')
  await page.waitFor(() => /^2/.test(document.querySelector('.cell.is-trial .cell__value')?.textContent ?? ''), { timeout: 20000, what: 'the second trial' })
  await shot('10-the-next-trial')

  // A state that is met after the change is seen from the animal's place, though its world has no zone there
  const { run: { on, ...rest } } = file.task.stateMachine.states
  file.task.stateMachine.states.run = { ...rest, on: { ...on, 'enter:zone': [{ ...on['enter:zone'][0], goto: 'through' }] } }
  file.task.stateMachine.states.through = { on: { 'exit:beyond': [{ goto: 'run' }] } }
  file.worlds.open.zones = { beyond: { position: [0, 5, -30], size: [10, 10, 10] } }
  fs.writeFileSync(path.join(page.filesDir, 'beyond.experiment.json'), JSON.stringify(file, null, 2))
  await page.press('Escape')
  await page.waitFor('.bar')
  page.answerDialog('beyond.experiment.json')
  await page.press('Control+o')
  await page.waitFor(() => document.title.includes('beyond'), { what: 'the other file' })
  await page.click('.workspace>>text=Task')
  await page.waitFor(() => {
    const views = [...document.querySelectorAll('.graph .view')]
    return views.length > 2 && !views.some(view => view.classList.contains('is-waiting')) && views.every(view => view.classList.contains('is-there'))
  }, { timeout: 15000, what: 'a picture in every state' })
  await shot('11-a-state-behind-the-door')
}

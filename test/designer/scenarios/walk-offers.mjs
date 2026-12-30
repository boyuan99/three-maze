// What an experiment offers its operator, tried in walk mode as an operator will use it: a setting that is typed or
// dragged in the panel over the strip counts for the next reward; a button does what it says, in a pause too, where the
// picture shows it at once; the list says both in the operator's words; the walk walked again does the same; and once
// the session is over there is nothing to press any more. An experiment that offers nothing has no such panel.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const options = { size: '1280x800', files: path.join(root, 'public', 'mazes', 'Hallway01') }

const LONG = 'Ten runs with half of the reward or none'
const wall = (id, from, to) => ({ type: 'wall', id, from, to, height: 10, material: 'walls' })
/** A corridor 60 cm long with a reward at its end, for five runs. */
const experiment = {
  format: 'three-maze-experiment', version: '1.1', meta: { title: 'A corridor with a choice for the operator' }, units: { length: 'cm' }, initialWorld: 'corridor',
  worlds: {
    corridor: {
      fall: 'none', environment: { background: '#dfe9ee' }, materials: { walls: { color: '#2e7fb3' }, floor: { color: '#8a8a8a' } },
      objects: [
        { type: 'box', id: 'floor', size: [12, 1, 62], position: [0, -0.5, -30], material: 'floor' },
        wall('left', [-5.5, 1], [-5.5, -61]), wall('right', [5.5, 1], [5.5, -61]), wall('end', [-6, -60.5], [6, -60.5]), wall('back', [-6, 0.5], [6, 0.5]),
      ],
      spawns: { start: { position: [0, 0, -5] } }, zones: { goal: { position: [0, 5, -55], size: [10, 10, 10] } },
    },
  },
  task: {
    variables: {
      rewardMs: { initial: 70, setting: { label: 'Reward', unit: 'ms', min: 40, max: 300 } },
      pauseS: { initial: 1, setting: { label: 'Pause between two runs of the animal', unit: 's', min: 0.5, max: 10 } },
      dry: { initial: 0 },
    },
    buttons: {
      probes: { label: 'Five trials without water', do: [{ set: { dry: 5 } }] },
      home: { label: 'Back to the start, in the dark', do: [{ teleport: 'start' }, { display: 'blank' }] },
      half: { label: LONG, do: [{ set: { dry: 10 } }] },
    },
    stateMachine: { initial: 'run', states: {
      run: {
        entry: [{ trial: 'start' }, { display: 'on' }],
        on: { 'enter:goal': [
          { if: { var: 'dry', gt: 0 }, do: [{ set: { dry: { add: -1 } } }, { trial: { end: 'dry' } }], goto: 'pause' },
          { do: [{ reward: { durationMs: { var: 'rewardMs' } } }, { trial: { end: 'found' } }], goto: 'pause' },
        ] },
      },
      pause: { entry: [{ teleport: 'start' }, { timer: { start: 'pause', duration: { var: 'pauseS' } } }], on: { 'timer:pause': [{ goto: 'run' }] } },
    } },
    end: { maxTrials: 5 },
  },
}

export default async ({ page, shot, check, sleep }) => {
  fs.writeFileSync(path.join(page.filesDir, 'offers.experiment.json'), JSON.stringify(experiment, null, 2))
  fs.writeFileSync(path.join(page.filesDir, 'plain.experiment.json'), JSON.stringify({ ...experiment, version: '1.0', task: undefined }, null, 2))
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const cell = (name, part = 'value') => page.text(`.cell.is-${name} .cell__${part}`)
  const events = () => page.evaluate(() => [...document.querySelectorAll('.event .event__text')].map(line => line.textContent.replace(/\s+/g, ' ').trim()))
  const until = (what, fn, ...args) => page.waitFor(fn, { args, timeout: 20000, what })
  const setting = label => page.evaluate(label => Number(document.querySelector(`.offers [aria-label="${label}"]`).getAttribute('aria-valuenow')), label)
  const panel = async () => {
    await page.click('.controls [aria-label="For the operator"]')
    await page.waitFor('.offers')
  }
  const open = async (name) => {
    page.answerDialog(`${name}.experiment.json`)
    await page.press('Control+O')
    await page.waitFor(n => document.title.includes(n), { args: [name], what: name })
    await sleep(300)
    await page.press('F5', { settle: 0 })
    await page.waitFor('.strip:not(.is-idle)', { timeout: 15000 })
    await sleep(300)
  }
  /** How light the picture is, 0 to 255. */
  const light = async () => {
    const pixels = (await page.webContents.capturePage({ x: 200, y: 100, width: 600, height: 300 })).toBitmap()
    let sum = 0
    for (let i = 0; i < pixels.length; i += 404) sum += pixels[i]
    return sum / Math.ceil(pixels.length / 404)
  }

  await page.goto('/designer')
  await page.waitFor(() => document.querySelector('.designer')?.textContent.includes('Open'), { timeout: 10000, what: 'the start screen' })
  await sleep(800)
  await open('plain')
  check('where nothing is offered there is no panel', (await page.count('.controls [aria-label="For the operator"]')) === 0)
  await page.press('?')
  await page.press('?')
  await shot('nothing-offered')
  await page.press('Escape')
  await page.waitFor('.bar')
  await open('offers')
  await page.press('?')
  await page.press('?')

  await panel()
  same('the panel has the settings and the buttons, in the order of the file', [
    await page.evaluate(() => [...document.querySelectorAll('.offers .row__label')].map(label => label.textContent.trim())),
    await page.evaluate(() => [...document.querySelectorAll('.offers .button')].map(button => button.textContent.trim())),
  ], [['Reward', 'Pause between two runs of the animal'], ['Five trials without water', 'Back to the start, in the dark', LONG]])
  check('and lies in the window', await page.evaluate(() => {
    const { left, top, right, bottom } = document.querySelector('.popover').getBoundingClientRect()
    return left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight
  }))
  await shot('panel')
  await page.click('.offers [role="spinbutton"][aria-label="Reward"]')
  await page.type('500')
  await page.press('Enter')
  same('a number stays within the limits', await setting('Reward'), 300)
  const at = await page.point('.offers [role="spinbutton"][aria-label="Reward"]')
  await page.drag(at, { x: at.x - 120, y: at.y }, { steps: 10, hold: true })
  // One for every 4 px, but for the first 4, which tell a drag from a click
  const dragged = 300 - (120 - 4) / 4
  await until('the last of the drag', value => Number(document.querySelector('.offers [aria-label="Reward"]').getAttribute('aria-valuenow')) === value, dragged)
  const told = async () => (await events()).filter(line => line.startsWith('Set Reward'))
  same('a drag shows where it is, and sets it when it is over', await told(), ['Set Reward to 300 ms'])
  await page.release()
  await until('the line of the drag', () => [...document.querySelectorAll('.event')].filter(line => line.textContent.includes('Set')).length === 2)
  same('once', await told(), ['Set Reward to 300 ms', `Set Reward to ${dragged} ms`])
  await shot('set')

  // With the walker at it: the next reward is as large as it was set
  await page.press('Escape')
  check('the panel closes, and the walk goes on', (await page.count('.offers')) === 0 && (await page.count('.strip')) === 1)
  await page.press('g')
  await page.press(']')
  await until('the reward', () => document.querySelectorAll('.event.is-good').length >= 2)
  same('the reward is the one that was set', (await events()).find(line => line.startsWith('Reward')), `Reward ${dragged} ms`)

  // A button, for the trials to come, and one in a pause
  await until('the second trial', () => document.querySelector('.cell.is-trial .cell__value').textContent.startsWith('2'))
  await panel()
  await page.click('.offers .button>>text=Five trials without water')
  await until('a trial without water', () => [...document.querySelectorAll('.event')].some(line => line.textContent.includes('dry')))
  check('there is no water in it', (await cell('rewards')).startsWith('1'), await cell('rewards'))
  await page.press('Escape')
  await until('the third trial', () => document.querySelector('.cell.is-trial .cell__value').textContent.startsWith('3'))
  await sleep(400)
  await page.press('Space')
  await sleep(200)
  const lit = await light()
  await panel()
  await page.click('.offers .button>>text=Back to the start')
  await sleep(300)
  same('in a pause the button does it at once', [(await events()).at(-1), await cell('time', 'label')], ['Pressed Back to the start, in the dark', 'Paused'])
  const dark = await light()
  check('and the picture shows it', dark < lit / 4, [lit, dark])
  await shot('pressed')
  await page.press('Escape')

  // On to the end, where nothing can be done any more
  await page.press('Space')
  await page.press(']')
  await until('the end of the session', () => document.querySelector('.notice')?.textContent.includes('The session is over'))
  await panel()
  check('nothing can be pressed after the end', await page.evaluate(() => [...document.querySelectorAll('.offers .button')].every(button => button.disabled)
    && [...document.querySelectorAll('.offers [role="spinbutton"]')].every(field => field.getAttribute('aria-disabled') === 'true')))
  await shot('over')
  await page.press('Escape')

  // Walked again
  const before = [await events(), await cell('rewards'), await cell('trial')]
  await page.click('.controls .menu-button[aria-label="Begin again"]')
  await page.click('.menu__item>>text=Watch this walk')
  await until('the end of the replay', () => document.querySelector('.cell.is-time .cell__label').textContent === 'Paused')
  same('the walk walked again is the same', [await events(), await cell('rewards'), await cell('trial')], before)
}

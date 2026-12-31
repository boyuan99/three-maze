// The world as a whole, when nothing is selected: background, fog, what happens at an edge, the
// experiment's title and text; several worlds, each entered, named, ordered and removed; and the
// values a world gives the task.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builder } from './_hands.mjs'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1440x900', files: MAZE }

const NAME = 'tmaze.experiment.json'

export default async ({ page, shot, check }) => {
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8'))
  }
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const worlds = () => page.evaluate(() => [...document.querySelectorAll('.worlds__one')].map(e => `${e.classList.contains('is-current') ? '>' : ''}${e.querySelector('.entry__name').textContent}${e.querySelector('.worlds__first') ? '*' : ''}`).join(' '))
  const inMenu = async (words) => {
    await page.waitFor('.menu')
    await page.click(`.menu__item>>text=${words}`)
  }

  await page.goto('/designer?maze=tMaze')
  await page.waitFor('[data-key="object:stemLeft"]', { timeout: 20000 })
  page.answerDialog(NAME)
  await page.waitFor('.plan svg')
  await shot('world')

  // Around it
  await page.click('.sheet .word>>text=Linear')
  await page.waitFor('.sheet [aria-label="Fog begins"]')
  await page.click('.sheet [role="spinbutton"][aria-label="Fog is complete"]')
  await page.type('60')
  await page.press('Enter')
  await page.click('.sheet .word>>text=Falls')
  await page.click('.sheet [aria-label="Background"]')
  await page.press('Control+a')
  await page.type('#808080')
  await page.press('Enter')
  await shot('fog')
  let file = await saved()
  same('fog, edge and background are in the world', [file.worlds.maze.fall, file.worlds.maze.environment], ['gravity', { background: '#808080', fog: { type: 'linear', color: '#2b2b2b', near: 11, far: 60 } }])
  await page.click('.sheet [aria-label="Fog"] .word>>text=Off')
  same('no fog leaves nothing behind', (await saved()).worlds.maze.environment, { background: '#808080' })

  // The experiment
  await page.click('.sheet [aria-label="Title"]')
  await page.press('Control+a')
  await page.type('Alternation in a T-maze')
  await page.press('Enter')
  same('its title', (await saved()).meta.title, 'Alternation in a T-maze')

  // Several worlds
  await page.click('.world', { button: 'right' })
  await inMenu('Duplicate')
  await page.waitFor('.worlds')
  same('the copy is the one being edited', await worlds(), 'maze* >maze2')
  await page.waitFor(() => !document.querySelector('.checks.is-checking'), { what: 'the checks' })
  check('two worlds are no mistake', await page.evaluate(() => !document.querySelector('.checks.is-bad')), await page.text('.checks'))
  await page.click('.worlds__one.is-current', { count: 2 })
  await page.waitFor('.world__input input')
  await page.type('dark maze')
  await page.press('Enter')
  same('it has a name of its own', await worlds(), 'maze* >darkMaze')
  await shot('two-worlds')
  await page.click('.worlds__one>>text=maze')
  same('a press enters the other', await worlds(), '>maze* darkMaze')
  await page.click('.worlds__one>>text=darkMaze', { button: 'right' })
  await inMenu('Start sessions here')
  await page.click('.worlds__one>>text=darkMaze', { button: 'right' })
  await inMenu('Move up')
  same('the order and the first world, without leaving the one being edited', await worlds(), 'darkMaze* >maze')
  file = await saved()
  same('in the file', [Object.keys(file.worlds), file.initialWorld, file.version], [['darkMaze', 'maze'], 'darkMaze', '1.1'])
  await page.click('.worlds__one>>text=darkMaze', { button: 'right' })
  await inMenu('Remove')
  await page.waitFor('.world')
  file = await saved()
  same('one is left, and sessions start in it', [Object.keys(file.worlds), file.initialWorld, file.version], [['maze'], 'maze', '1.0'])

  // What the task reads while the animal is in a world: this one gives no value of its own yet
  const give = { ...file, version: '1.1', worlds: { maze: file.worlds.maze, dim: { ...file.worlds.maze, taskParams: { rewardMs: 40 } } } }
  fs.writeFileSync(path.join(page.filesDir, NAME), JSON.stringify(give))
  page.answerDialog(NAME)
  await page.press('Control+o')
  await page.waitFor('.worlds')
  await page.click('.sheet .link>>text=Give it a value')
  await page.click('.sheet [role="spinbutton"][aria-label="rewardMs"]')
  await page.type('70')
  await page.press('Enter')
  await shot('values')
  file = await saved()
  same('each world gives its own', Object.values(file.worlds).map(world => world.taskParams), [{ rewardMs: 70 }, { rewardMs: 40 }])

  // A number of a rule that is being made is dragged, and let go with Escape
  await builder(page, NAME).command('Switch worlds when')
  const trials = '.dialog [role="spinbutton"][aria-label="Trials"]'
  const at = await page.point(trials, { at: [0.8, 0.5] })
  await page.drag(at, { x: at.x + 60, y: at.y }, { hold: true, steps: 8 })
  const during = await page.text(trials)
  await page.press('Escape')
  await page.release()
  check('Escape puts the number back, and the dialog stays', during !== '20' && (await page.text(trials)) === '20', [during, await page.text(trials)])
}

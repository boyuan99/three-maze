// The contents list of the World workspace, used as a person would: finding, selecting with mouse and
// keys, giving names, dragging into groups, hiding and locking; and what is in the file afterwards.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1440x900', files: MAZE }

const NAME = 'tmaze.experiment.json'

export default async ({ page, shot, check }) => {
  const line = ref => `[data-key="${ref}"]`
  const chosen = () => page.evaluate(() => [...document.querySelectorAll('.contents .entry.is-selected .entry__name, .contents .found.is-selected')].map(e => e.textContent).join(' '))
  const is = async (what, expected) => check(what, (await chosen()) === expected, await chosen())
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return Object.values(JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8')).worlds)[0]
  }
  const tree = nodes => nodes.map(n => n.children ? `${n.id}(${tree(n.children)})` : n.id).join(' ')
  /** From the left part of one line to a place in another; `depth`: levels to the right. */
  const dragLine = async (from, to, { down = 0, depth = 0, hold = false } = {}) => {
    const a = await page.point(line(from)), b = await page.point(line(to))
    await page.drag({ x: 90, y: a.y }, { x: 90 + 14 * depth, y: b.y + down }, { hold })
  }

  await page.goto('/designer?maze=tMaze')
  await page.waitFor(line('object:stemLeft'), { timeout: 20000 })
  page.answerDialog(NAME)
  await shot('begin')

  // The mouse: one, a range, one more
  await page.click(line('object:stemLeft'))
  await is('a press selects', 'stemLeft')
  await page.click(line('object:stemEnd'), { modifiers: ['shift'] })
  await is('Shift takes everything between', 'stemLeft stemRight stemEnd')
  await page.click(line('object:stemRight'), { modifiers: ['control'] })
  await is('Ctrl takes one away', 'stemLeft stemEnd')
  await page.click(line('zone:goalLeft'), { modifiers: ['control'] })
  await is('and adds one of another kind', 'stemLeft stemEnd goalLeft')

  // The keys: they move in the list and never nudge what is selected
  await page.click(line('object:stemLeft'))
  await page.press('ArrowDown')
  await page.press('Shift+ArrowDown')
  await is('arrows move, Shift extends', 'stemRight stemEnd')
  await page.press('ArrowLeft')
  await page.press('ArrowLeft')
  check('Left goes up to the group and folds it', (await page.count(line('object:stemLeft'))) === 0)
  await is('the group is selected', 'stem')
  await page.press('ArrowRight')
  check('Right opens it again', (await page.count(line('object:stemLeft'))) === 1)
  await shot('keys')

  // Finding
  await page.press('Control+f')
  await page.type('left arm')
  check('finds by parts of the name', (await page.evaluate(() => [...document.querySelectorAll('.contents__line')].map(e => e.dataset.key).join(' ')))
    .startsWith('object:leftArm object:leftArmNear object:leftArmFar object:leftArmEnd'))
  await shot('finding')
  await page.press('ArrowDown')
  await page.press('Control+a')
  await is('everything found can be selected at once', 'leftArm leftArmNear leftArmFar leftArmEnd')
  await page.press('Control+f')
  await page.press('Escape')
  await page.press('Escape')

  // Names
  await page.click(line('object:junctionWall'), { count: 2 })
  await page.waitFor('.line__input input')
  await page.type('stem left')
  await page.press('Enter')
  check('a name that is taken is refused with the reason', (await page.text('.line__input [role="alert"]')) === 'There is an object stemLeft already', await page.text('.line__input'))
  check('and all of the reason can be read', await page.evaluate(() => {
    const reason = document.querySelector('.line__input [role="alert"]')
    return reason.scrollWidth <= reason.clientWidth
  }))
  await shot('name-taken')
  await page.press('Control+a')
  await page.type('middle wall')
  await page.press('Enter')
  await page.waitFor(line('object:middleWall'))
  check('the 3D view and the sheet follow', (await page.text('.sheet .head__name')) === 'middleWall', await page.text('.sheet .head__name'))

  // Dragging: into a group, then to a place between two lines in another group
  await dragLine('object:middleWall', 'object:leftArm', { hold: true })
  await shot('into-a-group')
  check('the hand says what it would do', (await page.text('.hand')) === 'middleWall into leftArm', await page.text('.hand'))
  await page.release()
  await dragLine('object:stemEnd', 'object:rightArmFar', { down: 9, hold: true })
  await shot('between-two')
  check('between two lines of another group it comes into that', (await page.text('.hand')) === 'stemEnd into rightArm', await page.text('.hand'))
  await page.release()
  await dragLine('object:rightArmEnd', 'object:rightArmFar', { down: -9, hold: true })
  check('in its own group it only changes its place', (await page.text('.hand')) === 'rightArmEnd here', await page.text('.hand'))
  await page.press('Escape')
  await page.release()
  await dragLine('object:leftArm', 'object:leftArmFar', { hold: true })
  check('a group cannot go into itself', (await page.text('.hand'))?.includes('cannot go into itself'), await page.text('.hand'))
  await page.press('Escape')
  await page.release()
  const world = await saved()
  check('everything is where it was dropped', tree(world.objects)
    === 'floors(stemFloor armsFloor) stem(stemLeft stemRight) leftArm(leftArmNear leftArmFar leftArmEnd middleWall) rightArm(rightArmFar stemEnd rightArmNear rightArmEnd)', tree(world.objects))
  check('and where it was in the world', JSON.stringify(world.objects[3].children[1].from) === '[5,105.5]', world.objects[3].children[1])

  // Hiding and locking stay out of the experiment
  await page.move(line('zone:goalRight'))
  await page.click(`${line('zone:goalRight')} button[aria-label^="Hide"]`)
  await page.move(line('object:floors'))
  await page.click(`${line('object:floors')} button[aria-label^="Lock"]`)
  await page.move({ x: 720, y: 860 })
  check('a hidden thing is set quiet', (await page.count(`${line('zone:goalRight')} .is-faint`)) === 1)
  check('a lock on a group holds for what is in it', (await page.count(`${line('object:stemFloor')} button[aria-label="Unlock"]`)) === 1)
  await shot('hidden-and-locked')
  // Its sheet goes with a thing that is hidden, so the eye of the sheet says where it is now
  await page.click(line('object:middleWall'))
  await page.click('.sheet button[aria-label="Hide while building"]')
  await page.waitFor(() => [...document.querySelectorAll('.message')].some(e => e.textContent.includes('1 thing hidden here')), { what: 'the message' })
  check('the eye of the sheet hides it too', (await page.count(`${line('object:middleWall')} .is-faint`)) === 1)
  await page.click(line('object:middleWall'))
  await page.move('.sheet button[aria-label="Show"]')
  await page.waitFor('.tip')
  check('Show names the key that hid it', (await page.text('.tip')) === 'ShowH', await page.text('.tip'))
  await page.press('h')
  check('which shows it again', (await page.count(`${line('object:middleWall')} .is-faint`)) === 0 && (await page.text('.sheet .head__name')) === 'middleWall')
  check('nothing of it is in the file', JSON.stringify(await saved()) === JSON.stringify(world))
  // What comes into a locked group is locked with it, and its sheet knows
  const isOff = () => page.evaluate(() => document.querySelector('.sheet [role="spinbutton"][aria-label="Height"]').getAttribute('aria-disabled') === 'true')
  await page.click(line('object:stemLeft'))
  check('its fields can be changed', !await isOff())
  await dragLine('object:stemLeft', 'object:floors')
  check('in the locked group they are off, and the sheet says why', await isOff() && (await page.count('.sheet .head__locked')) === 1)
  await page.press('Control+z')
  check('taken back, they can be changed again', !await isOff())

  // What is selected in the view comes into the list
  await page.click(`${line('object:stem')} .entry__fold`)
  check('stem is folded', (await page.count(line('object:stemLeft'))) === 0)
  await page.press('Control+k')
  await page.waitFor('.palette')
  await page.type('stemRight')
  await page.press('Enter')
  await page.waitFor(line('object:stemRight'))
  await is('its group opens', 'stemRight')

  // The menu of a world hangs on its line: the pointer has to leave that for it
  await page.move('.world-line')
  await page.click('.world__more')
  const { x, y } = await page.point('.world-line', { at: [0.5, 1] })
  await page.move({ x, y: y + 60 }, { steps: 12 })
  await page.click('[role="menuitem"]>>text=Duplicate')
  await page.waitFor(() => document.querySelectorAll('.worlds__one').length === 2, { what: 'the second world' })
  await page.move({ x: 720, y: 860 })
  await shot('two-worlds')
}

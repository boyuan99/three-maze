// The data sheets of the World workspace: figures typed and dragged, what stays in place when one of
// them changes, many things at once, a repair, the heading's dial; checked in the saved file.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1440x900', files: MAZE }

const NAME = 'tmaze.experiment.json'

export default async ({ page, shot, check }) => {
  const line = (ref, more) => page.click(`[data-key="${ref}"]`, more)
  const field = label => `.sheet [role="spinbutton"][aria-label="${label}"]`
  const type = async (label, text, end = 'Enter') => {
    await page.click(field(label))
    await page.type(text)
    if (end) await page.press(end)
  }
  const pull = async (label, dx, more = {}) => {
    const at = await page.point(field(label), { at: [0.8, 0.5] })
    await page.drag(at, { x: at.x + dx, y: at.y }, more)
  }
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    const world = Object.values(JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8')).worlds)[0]
    const all = nodes => nodes.flatMap(n => n.children ? all(n.children) : [n])
    return { ...world, node: id => all(world.objects).find(n => n.id === id) }
  }
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)

  await page.goto('/designer?maze=tMaze')
  await page.waitFor('[data-key="object:stemLeft"]', { timeout: 20000 })
  page.answerDialog(NAME)

  // A wall: 99 cm long from z = 105 to z = 6
  await line('object:stemLeft')
  await page.waitFor(field('Length'), { what: 'the sheet of the wall' })
  await shot('wall')
  await type('Length', '80')
  const { y } = await page.point(field('Height'))
  await type('Height', '60')
  same('a number stays where it is while the drawing over it changes', (await page.point(field('Height'))).y, y)
  await type('Height', '10*1.5')
  await pull('Thickness', 40, { hold: true })
  await shot('dragging-a-number')
  await page.release()
  let world = await saved()
  same('a wall grows and shrinks at its end', [world.node('stemLeft').from, world.node('stemLeft').to], [[-5.5, 105], [-5.5, 25]])
  same('sums are taken', world.node('stemLeft').height, 15)
  check('dragging sideways steps the number', world.node('stemLeft').thickness > 1.5 && Number.isInteger(10 * world.node('stemLeft').thickness), world.node('stemLeft').thickness)
  await page.press('Control+z')
  same('a drag is one step to take back', (await saved()).node('stemLeft').thickness, undefined)

  // What was typed belongs to the wall it was typed for, also if another is pressed next
  await type('From x', '-7', null)
  await line('object:stemRight')
  world = await saved()
  same('typed, then left by selecting something else', [world.node('stemLeft').from, world.node('stemRight').from], [[-7, 105], [5.5, 5]])

  // A floor keeps its top
  await line('object:stemFloor')
  await type('Thickness', '3')
  await shot('floor')
  world = await saved()
  same('a floor keeps its top', [world.node('stemFloor').size, world.node('stemFloor').position], [[12, 3, 100], [0, -1.5, 56]])

  // Several: 'mixed' where they differ, and one figure for all
  await line('object:leftArmNear')
  await line('object:leftArmEnd', { modifiers: ['shift'] })
  check('their lengths differ', (await page.text(field('Length'))) === 'mixed', await page.text(field('Length')))
  await shot('three-walls')
  await type('Height', '12')
  world = await saved()
  same('one height for all', ['leftArmNear', 'leftArmFar', 'leftArmEnd'].map(id => world.node(id).height), [12, 12, 12])

  // A group of three walls: turned about its middle, so that turning it back brings it back
  const place = ({ objects }) => (objects.find(node => node.id === 'leftArm').position ?? [0, 0, 0]).map(v => Math.round(1000 * v) / 1000 || 0)
  const before = place(world)
  await line('object:leftArm')
  await type('Turned', '30')
  const turned = place(await saved())
  await type('Turned', '0')
  await shot('group')
  world = await saved()
  check('turning a group moves its place about its middle', JSON.stringify(turned) !== JSON.stringify(before), turned)
  same('and back', place(world), before)

  // A zone the animal can miss, repaired from its sheet
  await line('zone:goalLeft')
  await type('Size along x', '4')
  await page.waitFor('.remark__repair') // it pushes the fields down when it comes
  await type('Position x', '-20')
  await page.waitFor('.remark__repair')
  await shot('zone-too-thin')
  await page.press('Control+l')
  check('no repair is offered while the zone is locked', (await page.count('.remark')) === 1 && (await page.count('.remark__repair')) === 0)
  await page.press('Control+l')
  await page.press('Control+3')
  await page.waitFor('.problem')
  check('the list of problems offers it, too', (await page.text('.problem .link')) === 'Make it 7.05 cm deep', await page.text('.problem'))
  await page.press('Control+3')
  await page.click('.remark__repair')
  await page.waitFor(() => /Make it 7.05 cm deep.*Undo/.test(document.querySelector('.messages').textContent), { what: 'the word on what was repaired' })
  await page.waitFor(() => !document.querySelector('.remark'), { what: 'a sheet without remarks' })
  same('it is as deep as the animal runs between two samples', (await saved()).zones.goalLeft, { position: [-20, 5, 0], size: [7.05, 10, 10] })

  // The start turned with the dial, in steps of 15 degrees
  await line('spawn:start')
  const dial = await page.point('.sheet .dial')
  await page.drag({ x: dial.x, y: dial.y - 28 }, { x: dial.x - 21, y: dial.y - 20 }, { hold: true })
  await shot('dial')
  await page.release()
  same('the dial turns it to the left', (await saved()).spawns.start.heading, 45)

  // A locked thing says so and keeps its figures
  await line('object:rightArmEnd')
  await page.press('Control+l')
  check('its fields are off', (await page.evaluate(() => document.querySelector('.sheet [aria-label="Height"]').getAttribute('aria-disabled'))) === 'true')
  await shot('locked')
}

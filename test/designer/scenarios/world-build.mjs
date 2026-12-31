// A whole maze built by hand, as somebody does who builds mazes all day: two rooms of 60 x 40 cm with a
// doorway between them, cue panels in a row, zones, spawn points, lamps and materials, with the list,
// the sheets, the tools, repeating, mirroring and groups. Every number in the saved file is checked, all
// of it is undone and done again, and copied into another experiment that is written in millimetres.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builder } from './_hands.mjs'

export const options = { size: '1600x1000', timeout: '150', files: path.join(fileURLToPath(new URL('../../../public', import.meta.url)), 'skies', 'previews') }

export default async ({ page, shot, check }) => {
  const b = builder(page, 'two-rooms.experiment.json')
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), { is: value, should: expected })
  const world = async () => Object.values((await b.saved()).worlds)[0]
  const all = list => list.flatMap(node => node.children ? [node, ...all(node.children)] : [node])
  const line = node => node && [...node.from, ...node.to]
  await page.goto('/designer')
  await page.waitFor('.start__side', { timeout: 20000 })
  await page.click('.start__side button>>text=Empty world')
  await page.waitFor('.plate__canvas', { timeout: 15000 })
  const nothing = JSON.stringify(await b.saved())

  // The floor that is there becomes that of two rooms, with a wall of 1 cm between them
  await b.line('object:floor')
  await b.enter('Size along x', '60*2+1')
  await b.enter('Size along z', '400 mm')
  await b.view('Top')
  let P = await b.plan()
  await page.press('w')
  for (const [x, z] of [[-61, -20.5], [61, -20.5], [61, 20.5], [-61, 20.5]]) {
    await page.move(P(x, z), { steps: 4 })
    await page.click(P(x, z))
  }
  await page.move(P(-60.8, -20.2), { steps: 4 })
  await page.click(P(-61, -20.5))
  await page.press('Escape')
  // Half of the wall between them, 15 long, then its mirrored other half and the piece over the doorway
  await page.press('w')
  await page.click(P(0, -20))
  await page.move(P(0, -10), { steps: 4 })
  await page.type('15')
  await page.press('Enter')
  await page.press('Enter')
  await page.press('v')
  // Exactly from the face of the outer wall, wherever the tool joins the two
  await b.enter('From z', '-20')
  await b.enter('To z', '-5')
  await b.command('Mirror a copy front to back')
  await page.press('w')
  await page.click(P(0, -5))
  await page.move(P(0, 1), { steps: 4 })
  await page.click(P(0, 5))
  await page.press('Enter')
  await page.press('v')
  let { objects } = await world()
  same('the floor keeps its top at 0', [objects[0].size, objects[0].position], [[121, 1, 40], [0, -0.5, 0]])
  same('walls around the floor and between the rooms', objects.slice(1).map(line), [
    [-60.5, -20.5, 61.5, -20.5], [61, -20, 61, 21], [60.5, 20.5, -61.5, 20.5], [-61, 20, -61, -21], [0, -20, 0, -5], [0, 20, 0, 5], [0, -5, 0, 5]
  ])
  await shot('walls')

  const names = ['northWall', 'eastWall', 'southWall', 'westWall', 'doorNorth', 'doorSouth', 'lintel']
  for (const [i, name] of names.entries()) await b.rename(`object:wall${i ? i + 1 : ''}`, name)
  await b.line('object:northWall')
  await b.line('object:lintel', { modifiers: ['shift'] })
  await b.enter('Height', '15')
  await b.line('object:lintel')
  await b.enter('Height', '5')
  await b.enter('Base', '10')
  ;({ objects } = await world())
  same('all walls 15 high, the lintel from 10 to 15', objects.slice(1).map(({ id, height, base = 0 }) => [id, height, base]), names.map(id => id === 'lintel' ? [id, 5, 10] : [id, 15, 0]))

  // Cues on the north wall: one from the list's menu, three in a row, and the same in the other room
  await b.view('Perspective')
  await page.press('p')
  await page.click(await page.waitFor(() => { const r = document.querySelector('.plate__canvas').getBoundingClientRect(); return { x: Math.round(r.left + 0.32 * r.width), y: Math.round(r.top + 0.24 * r.height) } }))
  await page.press('v')
  same('a panel hangs somewhere', await b.chosen(), ['panel'])
  await b.enter('Width', '10')
  await b.enter('Height', '10')
  await b.enter('Position x', '-48')
  await b.enter('Position z', '-19.95')
  await b.enter('Turned', '0')
  await b.enter('Base', '2.5')
  await b.command('Repeat in a row')
  await page.waitFor('.repeat')
  await b.enter('Every', '18', '.repeat')
  await shot('repeating')
  await page.click('.repeat .word>>text=On')
  await page.click('.repeat__make')
  await page.waitFor(() => !document.querySelector('.repeat'), { what: 'the closed panel' })
  await b.rename('object:panels', 'westCues')
  await b.command('Mirror a copy to the other side')
  ;({ objects } = await world())
  const cues = side => all(objects).find(node => node.id === side)?.children?.map(({ position, size, yaw = 0 }) => [...position, ...size, yaw])
  same('three cues along the wall', cues('westCues'), [-48, -30, -12].map(x => [x, 7.5, -19.95, 10, 10, 0]))
  same('and their mirror images, called after the other side', cues('eastCues'), [48, 30, 12].map(x => [x, 7.5, -19.95, 10, 10, 0]))

  // Zones, where the animal begins, and a lamp over each room
  await b.view('Top')
  P = await b.plan()
  await page.press('z')
  await page.drag(P(-5, -5), P(5, 5))
  await page.press('v')
  await b.rename('zone:zone', 'doorway')
  await page.press('z')
  await page.drag(P(-60.5, -10), P(-50, 10)) // from the face of the wall to a line of the grid
  await page.press('v')
  await b.rename('zone:zone', 'westGoal')
  await b.command('Mirror a copy to the other side')
  await b.line('spawn:start')
  await b.enter('Position x', '-40')
  await b.enter('Heading', '-90')
  await page.press('l')
  await page.click(P(-30, 10))
  await page.press('v')
  await b.enter('Reach', '1.2 m')
  await b.enter('Height', '30')
  await b.command('Mirror a copy to the other side')
  let now = await world()
  same('zones', now.zones, {
    doorway: { position: [0, 5, 0], size: [10, 10, 10] }, westGoal: { position: [-55.25, 5, 0], size: [10.5, 10, 20] }, eastGoal: { position: [55.25, 5, 0], size: [10.5, 10, 20] }
  })
  same('the start', now.spawns, { start: { position: [-40, 0, 0], heading: -90 } })
  same('two lamps', now.lights.map(({ type, position, distance }) => [type, position, distance]), [['point', [-30, 30, 10], 120], ['point', [30, 30, 10], 120]])

  // A new colour on the floor, matt, so that the lamps light it
  await b.line('object:floor')
  await page.click('.page__sheet .picker')
  await page.click('.foot__item>>text=New colour')
  await page.waitFor('.page__sheet [aria-label="Open its data sheet"]')
  await b.enter('Light', '32')
  await page.click('.page__sheet [aria-label="Open its data sheet"]')
  await page.click('.page__sheet [aria-label="Kind of shading"]')
  await page.click('.list__option>>text=Matt')
  await page.sleep(150)
  now = await world()
  same('the floor wears it', [now.objects[0].material, now.materials], ['colour', { colour: { shading: 'lambert', color: '#999999' } }])
  check('nothing is wrong with the maze', (await page.text('.checks')) === 'No problems', await page.text('.checks'))
  await b.view('Perspective')
  await shot('maze')

  // Everything back, everything again
  const made = JSON.stringify(await b.saved())
  let steps = 0
  const canUndo = () => page.evaluate(() => !document.querySelector('[aria-label^="Undo"]').disabled)
  await page.evaluate(() => document.activeElement?.blur())
  while (steps < 100 && await canUndo()) {
    await page.press('Control+z', { settle: 30 })
    steps++
  }
  same('undone step by step it is the empty world', JSON.stringify(await b.saved()), nothing)
  for (let i = 0; i < steps; i++) await page.press('Control+Shift+Z', { settle: 30 })
  same('done again it is the same maze', JSON.stringify(await b.saved()), made)

  // Copied into an experiment in millimetres: everything has its size, one step of the grid aside
  await page.press('Control+a')
  await page.press('Control+c')
  await b.command('Close the experiment')
  await page.waitFor('.start__side')
  await page.click('.start__side button>>text=Empty world')
  await page.waitFor('.plate__canvas', { timeout: 15000 })
  b.name = 'copy.experiment.json'
  await b.line('object:floor')
  await page.press('Delete')
  await b.command('Write lengths in millimetres')
  await page.press('Control+v')
  await page.waitFor('[data-key="object:lintel"]')
  const copy = await b.saved(), there = Object.values(copy.worlds)[0], mm = v => Number((10 * v).toFixed(4)) + 0
  /** The cues where they stand in the world: their group has a place of its own after it was moved. */
  const standing = list => list.filter(node => node.children).flatMap(({ position: [x, y, z] = [0, 0, 0], children }) =>
    children.map(({ position, size }) => [position[0] + x, position[1] + y, Number((position[2] + z).toFixed(4)), ...size]))
  same('the unit of the other experiment', copy.units, { length: 'mm' })
  same('its walls', there.objects.filter(node => node.type === 'wall').map(node => [node.id, ...line(node), node.height, node.base ?? 0]),
    now.objects.filter(node => node.type === 'wall').map(node => [node.id, ...line(node).map(v => mm(v + 1)), mm(node.height), mm(node.base ?? 0)]))
  same('its cues', standing(there.objects), standing(now.objects).map(([x, y, z, ...size]) => [mm(x + 1), mm(y), mm(z + 1), ...size.map(mm)]))
  same('its zones', Object.values(there.zones).map(zone => [...zone.position, ...zone.size]),
    Object.values(now.zones).map(({ position: [x, y, z], size }) => [mm(x + 1), mm(y), mm(z + 1), ...size.map(mm)]))
  same('the material came along', [there.objects.find(node => node.id.startsWith('floor')).material, there.materials], ['colour', now.materials])
  await b.view('Perspective')
  await shot('copied')
}

// A small maze from an empty world, with the drawing tools alone and by the mouse: a floor, four walls
// in one chain that is closed on its first corner, a cue panel, a goal zone, a second start, a light. The
// file must hold round numbers that mean what one sees: walls that stand beside the floor and fill each
// corner once, a panel in the middle of the wall one sees. Then everything is undone and done again.
import { at, node, open, same, settled, toolNow, world } from './tools-select.mjs'

const EMPTY = {
  format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, initialWorld: 'main',
  worlds: { main: { fall: 'none', objects: [], spawns: { start: { position: [0, 0, 0] } } } },
}

export default async ({ page, shot, check }) => {
  await open(page)
  await page.evaluate(file => window.lab.model.create(file), EMPTY)
  await settled(page)
  const P = (x, y, z) => at(page, x, y, z)
  const text = () => page.evaluate(() => window.lab.model.text())
  const states = [await text()]
  const keep = async (name) => {
    await settled(page)
    const now = await text()
    check(`${name}: one undo step`, now !== states.at(-1))
    states.push(now)
    await shot(name)
  }
  await shot('empty')

  await page.press('f')
  await page.drag(await P(-20, 0, -20), await P(20, 0, 20), { steps: 8 })
  check('a floor from corner to corner', same(await node(page, 'floor'), {
    type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0],
  }), await node(page, 'floor'))
  await keep('floor')
  await page.press('Home')
  await page.sleep(400)

  // Pointing at the edge of the floor, as one does; the last click is a little off the first
  await page.press('w')
  for (const [x, z] of [[-20, -20], [20, -20], [20, 20], [-20, 20]]) {
    await page.move(await P(x, 0, z), { steps: 4 })
    await page.click(await P(x, 0, z))
  }
  await page.move(await P(-20, 0, -5), { steps: 4 })
  await shot('chain')
  await page.click(await P(-20, 0, -19.6))
  await settled(page)
  const walls = (await world(page)).objects.filter(o => o.type === 'wall').map(o => [...o.from, ...o.to])
  check('four walls beside the floor, each of which fills one corner', same(walls, [
    [-20, -20.5, 21, -20.5], [20.5, -20, 20.5, 21], [20, 20.5, -21, 20.5], [-20.5, 20, -20.5, -21],
  ]), walls)
  await keep('walls')
  await page.press('Escape')
  await page.press('Escape')

  await page.press('p')
  await page.click(await P(0.4, 5.2, -20))
  const panel = await node(page, 'panel')
  check('a panel in the middle of the wall one sees', same(panel.position, [0, 5, -19.95]), panel)
  await keep('panel')

  await page.press('z')
  await page.drag(await P(-8, 0, -19.8), await P(8, 0, -8))
  const { zones } = await world(page)
  check('a zone that goes to the wall', same(zones.zone, { position: [0, 5, -14], size: [16, 10, 12] }), zones)
  await keep('zone')

  await page.press('n')
  await page.drag(await P(0, 0, 12), await P(0, 0, 4))
  const { spawns } = await world(page), { position, heading = 0 } = spawns.spawn
  check('a start that looks where the drag went', same([position, heading], [[0, 0, 12], 0]), spawns)
  await keep('spawn')

  await page.press('l')
  await page.click(await P(10, 0, 0))
  const { lights } = await world(page)
  check('a light above it', same(lights[0].position, [10, 20, 0]), lights)
  await keep('light')
  check('and the select tool again', (await toolNow(page)) === 'select')

  for (let i = states.length - 2; i >= 0; i--) await page.press('Control+z')
  check('all of it undone', (await text()) === states[0])
  await shot('undone')
  const again = []
  for (let i = 1; i < states.length; i++) {
    await page.press('Control+Shift+Z')
    if ((await text()) !== states[i]) again.push(i)
  }
  check('and done again, step by step', again.length === 0, again)
  await shot('done-again')
}

// Every drawing tool with the real mouse and keys, in perspective: what is shown while a thing is drawn,
// and what is in the file afterwards.
import { at, by, node, open, same, selection, setup, toolNow, undoLabel, world } from './tools-select.mjs'

export const options = { timeout: '110' }

export default async ({ page, shot, check }) => {
  await open(page)
  const P = (x, y, z) => at(page, x, y, z)
  const tool = name => setup(page, { tool: name })
  /** One step of undo, with this name, and the thing selected before it. */
  const ended = async (what, ref, label) => {
    const [chosen, undo, now] = [await selection(page), await undoLabel(page), await toolNow(page)]
    check(`${what}: selected, one undo step, back to the select tool`, same(chosen, [ref]) && undo === label && now === 'select', { chosen, undo, now })
  }

  await tool('box')
  await page.move(await P(20, 0, 40))
  await shot('box-0-hover')
  const corner = await P(38, 0, 62)
  await page.drag(await P(20, 0, 40), corner, { hold: true })
  await shot('box-1-footprint')
  await page.release()
  await page.move(by(corner, 3, -50), { steps: 5 })
  await shot('box-2-height')
  await page.type('7.5')
  await page.press('Enter')
  await shot('box-3-done')
  check('a box as drawn, with the typed height', same(await node(page, 'box'), { type: 'box', id: 'box', size: [18, 7.5, 22], position: [29, 3.75, 51] }), await node(page, 'box'))
  await ended('box', 'object:box', 'Draw a box')

  await tool('floor')
  await page.drag(await P(-20, 0, 40), await P(-50, 0, 70), { hold: true })
  await shot('floor')
  await page.release()
  check('a floor has its top at 0', same((await node(page, 'floor')).position, [-35, -0.5, 55]), await node(page, 'floor'))
  await ended('floor', 'object:floor', 'Draw a floor')

  await tool('cylinder')
  await page.drag(await P(-30, 0, 50), await P(-26, 0, 50), { hold: true })
  await shot('cylinder')
  await page.release()
  check('a cylinder stands on the floor', same(await node(page, 'cylinder'), { type: 'cylinder', id: 'cylinder', radius: 4, height: 10, position: [-30, 5, 50] }), await node(page, 'cylinder'))
  await ended('cylinder', 'object:cylinder', 'Draw a cylinder')

  await tool('sphere')
  await page.drag(await P(-42, 0, 60), await P(-38, 0, 63), { hold: true })
  await shot('ball')
  await page.type('4')
  await page.press('Enter')
  await page.release()
  check('a ball of the typed radius', same(await node(page, 'ball'), { type: 'sphere', id: 'ball', radius: 4, position: [-42, 4, 60] }), await node(page, 'ball'))

  await tool('panel')
  await page.move(await P(-20, 5, -5))
  await shot('panel-0-hover')
  await page.drag(await P(-30, 2, -5), await P(-14, 8, -5), { hold: true })
  await shot('panel-1-drag')
  await page.release()
  const panel = await node(page, 'panel')
  check('a panel lies before the wall and faces out of it', same(panel, { type: 'plane', id: 'panel', size: [16, 6], position: [-22, 5, -4.95] }), panel)
  await ended('panel', 'object:panel', 'Hang a panel')

  await tool('zone')
  await page.drag(await P(-4.4, 0, 60), await P(4.6, 0, 40), { hold: true })
  await shot('zone-1-drag')
  await page.release()
  const { zone } = (await world(page)).zones
  check('a zone goes from wall to wall', zone.size[0] === 10 && zone.position[0] === 0 && zone.size[1] === 10, zone)
  await ended('zone', 'zone:zone', 'Draw a zone')
  await tool('zone')
  await page.click(await P(20, 0, 0))
  await shot('zone-2-click')
  check('and by a click fills the corridor', same((await world(page)).zones.zone2, { position: [20, 5, 0], size: [10, 10, 10] }), (await world(page)).zones.zone2)

  await tool('spawn')
  await page.move(await P(0.4, 0, 90))
  await shot('spawn-0-hover')
  await page.drag(await P(0.4, 0, 30), await P(-12, 0, 18), { hold: true })
  await shot('spawn-1-drag')
  await page.release()
  check('a spawn looks where the drag went', same((await world(page)).spawns.spawn, { position: [0, 0, 30], heading: 45 }), (await world(page)).spawns.spawn)
  await ended('spawn', 'spawn:spawn', 'Place a spawn')

  await tool('light')
  await page.move(await P(20, 0, 75))
  await shot('light')
  await page.click(await P(20, 0, 75))
  check('a light hangs ten above the walls', same((await world(page)).lights[0].position, [20, 20, 75]), (await world(page)).lights)
  await ended('light', 'light:0', 'Place a light')

  await tool('measure')
  await page.click(await P(-6, 0, 6))
  await page.move(await P(-45, 0, 32), { steps: 5 })
  await shot('measure')
  await page.click(await P(-45, 0, 32))
  check('measuring changes nothing', (await undoLabel(page)) === 'Place a light' && (await toolNow(page)) === 'measure')
  await page.press('Escape')
  await page.press('Escape')
  check('Escape goes back to the select tool', (await toolNow(page)) === 'select')

  // Shift stays in the tool; Escape in the middle leaves nothing behind
  await tool('box')
  await page.drag(await P(50, 0, 20), await P(60, 0, 30), { hold: true })
  await page.press('Escape')
  await page.release()
  check('Escape drops what was begun', (await node(page, 'box2')) === null && (await toolNow(page)) === 'box')
}

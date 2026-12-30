// Walls: a chain with angles, exact lengths, corners taken back, closing on the first corner; undo in
// the middle; walls around a floor from above; a panel that slides from one wall to the next.
import { add, at, by, handles, node, open, same, select, selection, settled, setup, toolNow, undoLabel, view, world } from './tools-select.mjs'

export default async ({ page, shot, check }) => {
  await open(page)
  const P = (x, y, z) => at(page, x, y, z)
  const walls = async () => (await world(page)).objects.filter(n => n.type === 'wall' && n.id.startsWith('wall')).map(n => [...n.from, ...n.to])
  await setup(page, { tool: 'wall' })
  await page.click(await P(-20, 0, 25))
  await page.move(await P(-45, 0, 26), { steps: 4 })
  await shot('1-first')
  await page.click(await P(-45, 0, 26))
  await page.move(await P(-45.3, 0, 40), { steps: 4 })
  await page.type('25')
  await page.press('Enter')
  await page.move(await P(-32, 0, 63), { steps: 4 })
  await shot('2-angle')
  await page.click(await P(-32, 0, 63))
  await page.press('Backspace')
  await page.move(await P(-20, 0, 51), { steps: 4 })
  await shot('3-back')
  await page.click(await P(-20, 0, 51))
  await page.move(await P(-20.3, 0, 26), { steps: 4 })
  await shot('4-closing')
  await page.click(await P(-20.2, 0, 25.4))
  check('four walls, closed, each 25 long and filling one corner', same(await walls(), [[-20.5, 25, -45.5, 25], [-45, 25.5, -45, 50.5], [-44.5, 50, -19.5, 50], [-20, 49.5, -20, 24.5]]), await walls())
  check('one undo step, all selected, still the wall tool', (await undoLabel(page)) === 'Draw 4 walls' && (await selection(page)).length === 4 && (await toolNow(page)) === 'wall')
  await shot('5-closed')
  // Close by, in the look of the paper: corners without notches, tops side by side
  await setup(page, { tool: 'select' })
  await page.press('Escape')
  for (let i = 0; i < 6; i++) await page.wheel(await P(-20, 10, 50), -240)
  await settled(page)
  await page.move({ x: 1500, y: 60 })
  await shot('5-corner')
  await page.press('Home')
  await settled(page)
  await setup(page, { tool: 'wall' })

  // Ctrl+Z in a chain takes a corner back, not what was done before
  await page.click(await P(20, 0, 30))
  await page.click(await P(40, 0, 30))
  await page.press('Control+z')
  await page.move(await P(20, 0, 45), { steps: 3 })
  await page.click(await P(20, 0, 45), { count: 2 })
  check('undo takes back a corner, a double-click ends', same((await walls()).slice(4), [[20, 30, 20, 45]]), await walls())

  // Around a floor that is still selected, from above: beside its edges, and its lengths out of the way
  await setup(page, { tool: 'select' })
  await add(page, [{ type: 'box', id: 'way', size: [30, 1, 20], position: [29, -0.5, 80] }])
  await view(page, 'top')
  await select(page, 'object:way')
  await setup(page, { tool: 'wall' })
  for (const [x, z] of [[14.2, 69.8], [43.9, 70.1], [44.2, 89.8], [13.8, 90.2]]) {
    await page.move(await P(x, 0, z), { steps: 4 })
    await page.click(await P(x, 0, z))
  }
  check('what was selected steps aside', (await selection(page)).length === 0, await selection(page))
  await page.move(await P(13.9, 0, 70), { steps: 4 })
  await shot('6-around-a-floor')
  await page.click(await P(13.6, 0, 69.6))
  check('walls stand beside the floor, and each fills one corner', same((await walls()).slice(-4), [[14, 69.5, 45, 69.5], [44.5, 70, 44.5, 91], [44, 90.5, 13, 90.5], [13.5, 90, 13.5, 69]]), (await walls()).slice(-4))
  await page.press('Escape')

  // A panel slides over its wall and on to the next
  await view(page, 'perspective')
  await add(page, [{ type: 'plane', id: 'cue', size: [8, 6], position: [-20, 5, -4.95] }])
  await select(page, 'object:cue')
  const { move } = await handles(page)
  await page.drag(move, by(move, 80, 25), { hold: true })
  await shot('7-panel-slides')
  await page.move(await P(-44.9, 5, 0), { steps: 10, modifiers: ['leftButtonDown'] })
  await shot('8-panel-turns')
  await page.release()
  const cue = await node(page, 'cue')
  check('a panel goes on to the next wall and turns with it', cue.yaw === 90 && Math.abs(cue.position[0] + 44.95) < 1e-6, cue)
}

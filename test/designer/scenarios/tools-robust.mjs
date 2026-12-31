// What goes wrong at a desk: a second button in the middle of a drag, the wheel, a pointer that leaves
// the window, a thing deleted while it is pointed at, another tool or another world in the middle of
// something. Afterwards the document must take changes again and nothing may be left on the plate.
import { add, at, by, handles, node, open, same, select, selection, settled, setup, toolNow, undoLabel, world } from './tools-select.mjs'

export default async ({ page, shot, check }) => {
  await open(page)
  await add(page, [{ type: 'box', id: 'block', size: [14, 12, 8], position: [28, 6, 50] }, { type: 'box', id: 'other', size: [6, 6, 6], position: [50, 3, 60] }])
  const send = event => page.webContents.sendInputEvent(event)
  const P = (x, y, z) => at(page, x, y, z)
  /** The document takes a change: no gesture was left open. */
  const free = what => page.evaluate(() => {
    try { window.lab.model.doc.edit('Probe', ({ world }) => { world.fall = world.fall === 'none' ? 'gravity' : 'none' }); window.lab.model.doc.undo(); return true } catch { return false }
  }).then(ok => check(`${what}: the document is free`, ok))
  /** What the tools draw at the moment, apart from handles. */
  const ghosts = () => page.evaluate(() => window.lab.stage.previews.children.filter(part => part.visible).length)

  // A second button, and the wheel, in the middle of a drag
  await select(page, 'object:block')
  const { move } = await handles(page), to = by(move, 60, 70)
  await page.drag(move, to, { hold: true })
  send({ type: 'mouseDown', x: to.x, y: to.y, button: 'right', clickCount: 1, modifiers: ['leftButtonDown'] })
  await page.move(by(to, 30, 0), { steps: 3, modifiers: ['leftButtonDown', 'rightButtonDown'] })
  send({ type: 'mouseUp', x: to.x + 30, y: to.y, button: 'right', clickCount: 1, modifiers: ['leftButtonDown'] })
  check('a second button does not end the drag', (await undoLabel(page)) === 'Add')
  await page.wheel(by(to, 30, 0), -240, { modifiers: ['leftButtonDown'] })
  await page.move(by(to, 31, 0), { modifiers: ['leftButtonDown'] })
  await shot('wheel-in-a-drag')
  await page.release()
  const moved = await node(page, 'block')
  check('and it ends as one step', (await undoLabel(page)) === 'Move' && moved.position[1] === 6 && !same(moved.position, [28, 6, 50]), moved.position)
  await free('after the drag')
  await page.press('Control+z')

  // Out of the window and back
  const again = (await handles(page)).move
  await page.drag(again, { x: 1590, y: again.y }, { hold: true })
  await page.move({ x: 1720, y: again.y + 40 }, { steps: 4, modifiers: ['leftButtonDown'] })
  await page.move(by(again, 40, 40), { steps: 4, modifiers: ['leftButtonDown'] })
  await page.release()
  check('a drag that left the window goes on', (await undoLabel(page)) === 'Move' && !same((await node(page, 'block')).position, [28, 6, 50]), (await node(page, 'block')).position)
  await page.press('Control+z')

  // Deleted while it is pointed at
  await select(page, 'object:other')
  await page.move(await P(49, 6, 62))
  await page.press('Delete')
  await settled(page)
  check('it is gone, with its handles', (await node(page, 'other')) === null && Object.keys(await handles(page)).length === 0)
  await page.move(await P(49, 6, 60))
  await page.press('Control+z')

  // Another tool in the middle of a drag
  await select(page, 'object:block')
  const third = (await handles(page)).move
  await page.drag(third, by(third, 90, 40), { hold: true })
  await setup(page, { tool: 'wall' })
  await page.release()
  check('another tool puts the thing back', same((await node(page, 'block')).position, [28, 6, 50]))
  await free('after another tool')

  // Another world in the middle of a chain of walls, and in the middle of a box
  await page.click(await P(20, 0, 20))
  await page.click(await P(40, 0, 20))
  await page.move(await P(40, 0, 32), { steps: 3 })
  check('a chain is on the plate', (await ghosts()) > 0)
  await page.evaluate(() => { window.lab.run('world-duplicate') })
  await settled(page)
  check('it is not in the next world', (await ghosts()) === 0 && (await world(page)).objects.every(n => n.type !== 'wall' || n.id !== 'wall'), await ghosts())
  await setup(page, { tool: 'box' })
  await page.drag(await P(20, 0, 20), await P(40, 0, 32))
  await page.evaluate(() => { const { doc } = window.lab.model; doc.enter(Object.keys(doc.file.worlds)[0]) })
  await settled(page)
  await shot('another-world')
  check('nor is the box that was rising', (await ghosts()) === 0 && (await node(page, 'box')) === null && (await toolNow(page)) === 'box')
  await free('after another world')
  await page.press('Escape')
  check('Escape goes back to the select tool, a second one clears the selection', (await toolNow(page)) === 'select')
  await select(page, 'object:block')
  await page.press('Escape')
  check('cleared', (await selection(page)).length === 0)
}

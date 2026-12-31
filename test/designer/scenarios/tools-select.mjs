// The select tool of the 3D view with real mouse and keys: clicking, frames, groups, the thing behind,
// moving with snapping, copies, exact distances, putting back. The other scenarios of the tools
// (tools-*.mjs) take their helpers from here.
//
// Where a handle or a point of the world is in the window, the tools' own modules say: `lab.stage` is
// the stage they work with, caught when a tool is made.
export async function open (page, query = 'maze=tMaze') {
  await page.goto(`/test/designer/pages/viewport.html?${query}`)
  await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 15000, what: 'the page' })
  await page.evaluate(async () => {
    const [{ TOOL_FACTORIES }, { layHandles }, { subjectOf }] = await Promise.all([
      import('/src/designer/viewport/tools/index.ts'), import('/src/designer/viewport/tools/handles.ts'), import('/src/designer/viewport/tools/subject.ts')])
    const { lab } = window, make = TOOL_FACTORIES.measure, before = lab.bench.tool
    TOOL_FACTORIES.measure = stage => make(lab.stage = stage)
    lab.set({ tool: 'measure' })
    for (let i = 0; i < 200 && !lab.stage; i++) await new Promise(resolve => setTimeout(resolve, 10))
    TOOL_FACTORIES.measure = make
    lab.set({ tool: before })
    lab.handles = () => {
      const subject = subjectOf(lab.stage)
      return Object.fromEntries((subject ? layHandles(lab.stage, subject) : []).map(({ id, x, y }) => [id, { x: Math.round(x), y: Math.round(y) }]))
    }
  })
  await settled(page)
}
/** Until the next picture has been drawn. */
export const settled = page => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)))))
export const add = async (page, objects) => { await page.evaluate(list => { window.lab.model.doc.edit('Add', ({ world }) => { world.objects.push(...list) }) }, objects); await settled(page) }
export const select = async (page, ...refs) => { await page.evaluate(list => window.lab.model.doc.select(list), refs); await settled(page) }
export const setup = async (page, change) => { await page.evaluate(c => window.lab.set(c), change); await settled(page) }
export const view = async (page, name) => { await setup(page, { view: name }); await page.evaluate(() => window.lab.viewport.frame(undefined, { animate: false })); await settled(page) }
/** Where a point of the world is in the window. */
export const at = (page, x, y, z) => page.evaluate(p => { const s = window.lab.stage.toScreen(p); return { x: Math.round(s.x), y: Math.round(s.y) } }, [x, y, z])
export const handles = page => page.evaluate(() => window.lab.handles())
export const by = ({ x, y }, dx, dy) => ({ x: x + dx, y: y + dy })
export const world = page => page.evaluate(() => window.lab.model.doc.world)
export const selection = page => page.evaluate(() => window.lab.model.doc.selection)
export const undoLabel = page => page.evaluate(() => window.lab.model.doc.undoLabel)
export const toolNow = page => page.evaluate(() => window.lab.bench.tool)
export const node = (page, id) => page.evaluate((wanted) => {
  const find = list => { for (const n of list) { const found = n.id === wanted ? n : n.children && find(n.children); if (found) return found } return null }
  return find(window.lab.model.doc.world.objects)
}, id)
export const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

const BLOCKS = [
  { type: 'box', id: 'low', size: [14, 6, 10], position: [26, 3, 40] }, { type: 'box', id: 'tall', size: [8, 16, 8], position: [44, 8, 40] },
  { type: 'group', id: 'pair', children: [{ type: 'cylinder', id: 'left', radius: 3, height: 12, position: [24, 6, 66] }, { type: 'cylinder', id: 'right', radius: 3, height: 12, position: [38, 6, 66] }] }
]

export default async ({ page, shot, check }) => {
  await open(page)
  await add(page, BLOCKS)
  const center = { low: await at(page, 21, 6, 43), tall: await at(page, 42, 16, 42), left: await at(page, 23, 12, 67) }

  await page.move(center.low)
  await shot('hover')
  await page.click(center.low)
  check('a click selects', same(await selection(page), ['object:low']), await selection(page))
  await page.click(center.tall, { modifiers: ['shift'] })
  check('Shift adds', same(await selection(page), ['object:low', 'object:tall']), await selection(page))
  await shot('two')
  await page.click(center.tall, { modifiers: ['shift'] })
  check('Shift takes away', same(await selection(page), ['object:low']))
  await page.click(center.left, { count: 2 })
  check('a double-click takes the group', same(await selection(page), ['object:pair']), await selection(page))
  await shot('group')
  await page.click({ x: 60, y: 60 })
  check('a click on nothing clears', (await selection(page)).length === 0)

  // Frames: from nothing, to the right and to the left
  const [a, b] = [by(await at(page, 12, 0, 40), 0, 115), by(await at(page, 36, 6, 30), 24, -40)]
  await page.drag(a, b, { hold: true })
  await shot('frame-right')
  check('to the right a frame takes what is wholly in it', same(await selection(page), ['object:low']), await selection(page))
  await page.release()
  await page.click({ x: 60, y: 60 })
  await page.drag(b, a, { hold: true })
  await shot('frame-left')
  check('to the left also what it touches', (await selection(page)).length > 1, await selection(page))
  await page.release()

  // Moving: snaps to the face of the other block, with a guide
  await page.click(center.low)
  const from = await at(page, 21, 6, 43), to = await at(page, 28.2, 6, 47.1)
  await page.drag(from, to, { hold: true })
  await shot('move-guide')
  await page.release()
  check('a face meets a face', same((await node(page, 'low')).position, [33, 3, 44]), (await node(page, 'low')).position)
  check('one undo step', (await undoLabel(page)) === 'Move')
  await page.press('Control+z')
  check('undone', same((await node(page, 'low')).position, [26, 3, 40]))

  // Shift counts as soon as it goes down and until it goes up, also while the mouse rests
  const shift = async (type, modifiers = []) => {
    page.webContents.sendInputEvent({ type, keyCode: 'Shift', modifiers: ['leftButtonDown', ...modifiers] })
    await settled(page)
    return (await node(page, 'low')).position
  }
  await page.drag(from, by(from, 90, 60), { hold: true })
  const free = (await node(page, 'low')).position, held = await shift('keyDown', ['shift']), after = await shift('keyUp')
  check('Shift keeps a drag to one axis at once', free[0] !== 26 && free[2] !== 40 && (held[0] === 26) !== (held[2] === 40) && same(after, free), [free, held, after])
  await page.press('Escape')
  await page.release()

  // An exact distance, then a copy, then putting everything back
  await page.drag(from, by(from, 60, 40), { hold: true })
  await page.type('12.5')
  await shot('move-typed')
  await page.press('Enter')
  await page.release()
  const typed = (await node(page, 'low')).position
  check('a typed distance is exact', Math.abs(Math.hypot(typed[0] - 26, typed[2] - 40) - 12.5) < 1e-5, typed)
  await page.press('Control+z')
  await page.drag(from, by(from, 0, 160), { modifiers: ['control'], hold: true })
  await shot('copy')
  await page.release({ modifiers: ['control'] })
  check('Ctrl moves a copy and selects it', same(await selection(page), ['object:low2']) && same((await node(page, 'low')).position, [26, 3, 40]), await selection(page))
  await page.press('Control+z')
  await page.click(center.tall)
  await page.drag(center.tall, by(center.tall, 90, 90), { hold: true })
  await page.press('Escape')
  await page.release()
  check('Escape puts it back', same((await node(page, 'tall')).position, [44, 8, 40]) && (await undoLabel(page)) === 'Add')
}

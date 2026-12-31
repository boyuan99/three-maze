// Moving the camera of the 3D view with the real mouse: turning about what is under the pointer, moving
// it, coming nearer, the flat views, and the camera of each world, which is found again.
const open = async (page, query) => {
  await page.goto(`/test/designer/pages/viewport.html?${query}`)
  await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
}

export const options = { size: '1600x1000' }

export default async ({ page, shot, check }) => {
  await open(page, 'maze=tMaze')
  const camera = () => page.evaluate(() => window.lab.viewport.camera())
  const pick = at => page.evaluate(({ x, y }) => window.lab.viewport.pick(x, y), at)
  const set = change => page.evaluate(change => window.lab.set(change), change)
  const close = (a, b, by = 1e-6) => a.every((v, i) => Math.abs(v - b[i]) < by)
  const direction = ({ position, target }) =>
    position.map((v, i) => (v - target[i]) / Math.hypot(...position.map((p, j) => p - target[j])))
  const first = await camera()
  await shot('first')

  // A long way round and back, over the top and down to the floor
  const at = { x: 1000, y: 330 }, held = { modifiers: ['rightButtonDown'] }
  await page.drag(at, { x: 1500, y: 900 }, { button: 'right', steps: 16, hold: true })
  await shot('from-above')
  let lowest = Infinity
  for (const [x, y] of [[300, 20], [1500, 10], [100, 900], [1590, 400], [900, 5]]) {
    await page.move({ x, y }, { steps: 14, ...held })
    lowest = Math.min(lowest, (await camera()).position[1])
  }
  await shot('from-the-floor')
  await page.move(at, { steps: 10, ...held })
  await page.release({ button: 'right' })
  check('the camera never went below the floor', lowest > 0, lowest)
  check(
    'a turn that comes back leaves the camera where it was', close((await camera()).position, first.position),
  )

  // The wheel, notch after notch, over the right goal
  const goal = { x: 1335, y: 370 }, seen = await pick(goal)
  for (let i = 0; i < 9; i++) await page.wheel(goal, -120, { settle: 30 })
  await page.sleep(300)
  await shot('near')
  check('the wheel goes to what is under the pointer', seen !== null && (await pick(goal)) === seen, seen)
  for (let i = 0; i < 60; i++) await page.wheel({ x: 800, y: 500 }, 240, { settle: 0, delay: 0 })
  await page.sleep(300)
  await shot('far')
  await page.evaluate(() => window.lab.viewport.frame())
  await page.sleep(400)
  check('framing everything is the first view again', close((await camera()).position, first.position, 0.01))

  // Moving: with the middle button, and with Space and the left one, by as much as the pointer
  const wall = { x: 560, y: 560 }, name = await pick(wall)
  await page.drag(wall, { x: wall.x + 200, y: wall.y - 90 }, { button: 'middle' })
  check(
    'the middle button moves the picture with the pointer',
    name !== null && (await pick({ x: wall.x + 200, y: wall.y - 90 })) === name, name,
  )
  await page.press(' ', { hold: 0, settle: 0 })
  page.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Space' })
  await page.drag({ x: wall.x + 200, y: wall.y - 90 }, wall)
  page.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Space' })
  await page.sleep(60)
  check(
    'and Space with the left button moves it back', close((await camera()).position, first.position, 0.6),
    (await camera()).position,
  )
  check('without selecting anything', (await page.evaluate(() => window.lab.model.doc.selection.length)) === 0)

  // The flat views show the same place
  await page.evaluate(() => window.lab.viewport.frame(['zone:goalLeft'], { animate: false }))
  const corner = await camera()
  await set({ view: 'top' })
  await page.sleep(400)
  await shot('goal-from-above')
  const top = await camera()
  check(
    'the view from above looks at what one looked at',
    top.kind === 'top' && close(top.target, corner.target, 0.01), [top.target, corner.target],
  )
  await page.drag({ x: 800, y: 500 }, { x: 900, y: 560 }, { button: 'right' })
  const moved = await camera()
  check(
    'the right button moves a flat view',
    moved.kind === 'top' && Math.abs(moved.zoom - top.zoom) < 1e-9 && moved.target[0] < top.target[0]
      && moved.target[2] < top.target[2],
  )
  await set({ view: 'right' })
  await page.sleep(400)
  await shot('goal-from-the-right')
  await set({ view: 'perspective' })
  await page.sleep(400)
  const back = await camera()
  check('and the perspective looks the way it did', close(direction(back), direction(corner)), [back, corner])
  await set({ view: 'top' })
  await page.sleep(400)
  await page.drag({ x: 800, y: 500 }, { x: 830, y: 420 }, { button: 'right', modifiers: ['shift'] })
  check(
    'turned with Shift, a flat view becomes a perspective, and says so',
    (await page.evaluate(() => window.lab.bench.view)) === 'perspective'
      && (await camera()).kind === 'perspective',
  )

  // Each world has a camera of its own
  const here = await camera()
  await page.evaluate(async () => {
    const { addWorld, emptyWorld } = await import('/src/designer/core/worlds.ts')
    window.lab.model.doc.edit(
      'Add a world', ({ file }) => addWorld(file, emptyWorld(), 'second'), { whole: true },
    )
  })
  await page.sleep(100)
  await shot('another-world')
  const now = await camera()
  check('a new world is seen from the front right and above', close(direction(now), direction(first)), now)
  const worlds = await page.evaluate(() => Object.keys(window.lab.model.doc.file.worlds))
  await page.evaluate(id => window.lab.model.doc.enter(id), worlds[0])
  await page.sleep(100)
  const again = await camera()
  check('and the first one as it was left', close(again.position, here.position, 0.01), [worlds, again, here])

  // A key for another view while the button is down: the hand does not bring back the view that it was moving
  for (const [view, next] of [['top', 'perspective'], ['perspective', 'front']]) {
    await set({ view })
    await page.sleep(400)
    await page.drag({ x: 800, y: 500 }, { x: 860, y: 540 }, { button: 'right', hold: true })
    await set({ view: next })
    await page.sleep(400)
    const there = await camera()
    await page.move({ x: 700, y: 300 }, { steps: 5, ...held })
    const still = await camera()
    await page.release({ button: 'right' })
    check(
      `a key takes the camera out of the hand that moves it: ${view}, ${next}`,
      still.kind === next && close(still.position, there.position), [there, still],
    )
  }
}

// Building with the view cube at hand, as somebody does who has turned models by one for years: straight from
// the drawing to a triangle, pressing twice out of habit, turning the view in the middle of a wall and of a
// measurement, looking at what is selected and at what one has zoomed in on from other sides. The system
// asks for less motion here, as it does where the animations of Windows are off: the camera is there at
// once, and the second half of a double-click falls on a cube that has turned already.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builder } from './_hands.mjs'
import { cubeOf } from './view-cube.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const options = {
  size: '1600x1000', files: path.join(ROOT, 'public', 'mazes', 'Hallway02'), timeout: 100
}

export default async ({ page, shot, check, sleep }) => {
  const { at, on, says, press, motion, closeUp, parts } = cubeOf(page, shot)
  const b = builder(page, 'work.experiment.json')
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.vp-cube', { timeout: 20000 })
  await motion('reduce')
  await sleep(300)
  const status = () => page.text('.caption__hint')
  const plate = await at('.plate')
  /** A place of the drawing, as shares of its width and height. */
  const inside = (x, y) =>
    ({ x: Math.round(plate.left + plate.width * x), y: Math.round(plate.top + plate.height * y) })
  const key = async (chord) => { await page.press(chord, { settle: 60 }) }
  /** What is written over the drawing, and where. */
  const texts = () => page.evaluate(() => [...document.querySelectorAll('.vp-notes .vp-item')].map((e) => {
    const { left, top, right, bottom } = e.getBoundingClientRect()
    return { text: e.textContent, x: (left + right) / 2, y: (top + bottom) / 2, left, top, right, bottom }
  }))
  const textOf = async part => (await texts()).find(({ text }) => text.includes(part))

  // ---- straight from the drawing to a sign, without passing over the cube ----
  const ways = [
    ['left', [-35, 0], [-190, 20]], ['right', [35, 0], [51, 120]], ['back', [0, -35], [-130, -36]],
    ['front', [0, 35], [-60, 170]]
  ]
  const missed = []
  for (const [side, [dx, dy], [fx, fy]] of ways) {
    await key('1')
    await page.move(inside(0.5, 0.6))
    await page.move(await on(fx, fy))
    await page.move(await on(dx, dy))
    await sleep(40)
    const said = await status()
    await page.click(await on(dx, dy), { settle: 60 })
    const now = await says(), isAnnounced = said.startsWith(`Press to look from the ${side}`)
    if (!isAnnounced || !now.startsWith(`Looks from the ${side},`)) missed.push([side, said, now])
  }
  check('each triangle takes a press from who comes straight from the drawing', missed.length === 0, missed)

  // ---- twice where once would do ----
  const home = async () => {
    await page.evaluate(() => document.querySelector('.vp-cube').focus())
    await key('Home')
    await page.move(inside(0.5, 0.6))
  }
  const astray = []
  let presses = 0
  await key('4')
  await home()
  const all = await parts(33, 37)
  for (const [dx, dy] of [[0, 0], [2, -2], [-3, 2]]) {
    for (const { region, x, y } of all) {
      await page.move({ x: x + dx, y: y + dy })
      await sleep(30)
      const [, aim] = /^Press to look (.*?)Drag/.exec(await status()) ?? []
      if (!aim) continue // a pixel beside the cube
      await page.click({ x: x + dx, y: y + dy }, { count: 2, settle: 60 })
      presses++
      if (!(await says()).startsWith(`Looks ${aim},`)) astray.push({ region, dx, dy, aim, now: await says() })
      await home()
    }
  }
  check('a double-click leads where a click does, whatever lies under the pointer by then',
    presses > 30 && astray.length === 0, astray.slice(0, 4))
  await press(-14, 12, 60)
  for (let i = 0; i < 2; i++) await page.click(await on(35, 0), { settle: 40 })
  check('but a triangle may be pressed as fast as one likes',
    (await says()) === 'Looks from the back, flat', await says())

  // ---- the other button, the wheel, Escape ----
  await home()
  await b.line('object:rightArmFar')
  await page.click(await on(-14, 12), { button: 'right' })
  check('a right click on the cube is not for what lies under it',
    (await page.count('.menu')) === 0 && (await b.chosen()).join() === 'rightArmFar', await b.chosen())
  await page.click(inside(0.55, 0.85), { button: 'right' })
  check('beside it there is the menu', (await page.count('.menu')) === 1)
  await page.press('Escape')
  await b.line('object:rightArmFar')
  await page.move(await on(-14, 12))
  await sleep(60)
  await page.evaluate(() => {
    window.touched = []
    new MutationObserver(list => window.touched.push(...list.map(({ target, attributeName }) =>
      `${target.getAttribute('class')} ${attributeName}`))).observe(
      document.querySelector('.vp-cube'), { attributes: true, subtree: true })
  })
  const before = await status()
  await motion('no-preference')
  for (let i = 0; i < 4; i++) await page.wheel(await on(-14, 12), 120, { settle: 30 })
  await sleep(300)
  await motion('reduce')
  check('while one zooms on it nothing on it flickers',
    (await page.evaluate(() => window.touched)).length === 0 && (await status()) === before,
    [await page.evaluate(() => window.touched), await status()])
  await page.evaluate(() => document.querySelector('.vp-cube').focus())
  await key('Escape')
  const active = await page.evaluate(() => document.activeElement.className)
  check('Escape leads from the cube back to the drawing, with what is selected',
    active === 'plate__canvas' && (await b.chosen()).join() === 'rightArmFar', [active, await b.chosen()])

  // ---- what is selected stays in the view ----
  await key('.')
  await press(-14, 12, 60)
  await shot('selected-front')
  const length = await textOf('41')
  check('a wall that was in the view as a whole is so from the front, with its length',
    length && (await textOf('rightArmFar')) && length.left > plate.left + 70, length)
  const handles = await page.evaluate(() => {
    // Both ends of the line with the length lie on the free part of the drawing
    const { left } = document.querySelector('.plate').getBoundingClientRect()
    const d = document.querySelector('.vp-tick').getAttribute('d')
    return [...d.matchAll(/M(\S+) \S+L(\S+) /g)].map(([, a, b]) => left + (Number(a) + Number(b)) / 2)
  })
  check('from end to end',
    Math.min(...handles) > plate.left + 80 && Math.max(...handles) < plate.left + plate.width - 20, handles)
  await press(-45, -45, 60)
  await page.click(inside(0.1, 0.9)) // nothing selected any more

  // ---- what one has zoomed in on in a flat view ----
  await key('2')
  await key('Home')
  const goal = inside(0.87, 0.5)
  for (let i = 0; i < 9; i++) await page.wheel(goal, -120, { settle: 30 })
  await page.drag(goal, inside(0.5, 0.5), { button: 'middle' })
  await shot('zoomed-front')
  const lost = []
  for (const [name, dx, dy] of [['corner', 24, -24], ['top', 2, -27], ['left', -35, 0]]) {
    await press(dx, dy, 100)
    const { x, y } = (await textOf('goalRight')) ?? { x: 0, y: 0 }
    const share = [(x - plate.left) / plate.width, (y - plate.top) / plate.height]
    if (share.some(v => v < 0.06 || v > 0.9)) lost.push({ name, share, now: await says() })
    await shot(`zoomed-${name}`)
  }
  check('the goal one has zoomed in on from the front is to be seen from every side', lost.length === 0, lost)

  // ---- in the middle of a wall ----
  await key('1')
  await key('Home')
  /** How far the walls being drawn reach on the screen, and the figures beside them. */
  const figures = async () => (await texts()).map(({ text }) => text).filter(text => /\d cm|°/.test(text))
  await page.press('w')
  await page.click(inside(0.7, 0.45))
  await page.click(inside(0.9, 0.45))
  await page.move(inside(0.85, 0.6))
  const drawing = await figures()
  await page.move(await on(2, 2), { steps: 4 })
  await sleep(60)
  const paused = await figures()
  await shot('wall-pointer-at-the-cube')
  check('on the way to the cube the piece that follows the pointer goes, the one that stands stays',
    drawing.length === 2 && paused.length === 1 && paused[0] === drawing.find(text => !text.includes('°')),
    [drawing, paused])
  await press(24, 24, 100)
  check('and does not stray over the maze when that turns',
    (await figures()).join() === paused.join(), await figures())
  await shot('wall-from-the-corner')
  await page.drag(await on(-10, 10), await on(10, 14), { steps: 6 })
  await page.move(inside(0.5, 0.75))
  await sleep(40)
  check('it goes on where the pointer is again', (await figures()).length === 2, await figures())
  await page.type('20')
  await page.press('Enter')
  await page.press('Enter')
  await page.press('v')
  const walls = Object.values((await b.saved()).worlds)[0].objects
    .filter(({ type, id }) => type === 'wall' && /^wall/.test(id))
  const [first, second] = walls, size = ({ from, to }) => Math.hypot(to[0] - from[0], to[1] - from[1])
  check('both walls are there, the second as long as was typed after all that',
    walls.length === 2 && Math.abs(first.from[1] - first.to[1]) < 0.01 && Math.abs(size(second) - 20) < 0.6, walls)

  // ---- a measurement, seen from the side, where its lines lie on each other ----
  await key('1')
  await key('Home')
  await page.click(inside(0.1, 0.9))
  await page.press('m')
  await page.click(inside(0.3, 0.3))
  await page.click(inside(0.42, 0.75))
  await page.move(await on(0, 0), { steps: 3 })
  await press(35, 0, 100)
  const written = (await texts()).filter(({ text }) => /\d cm/.test(text))
  const overlap = written.some((a, i) => written.slice(i + 1).some(b =>
    a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1))
  await shot('measured-from-the-side')
  check('its three figures stand beside each other', written.length === 3 && !overlap, written)
  await page.press('Escape')
  await page.press('v')
  await page.move(await on(0, 4))
  await sleep(200)
  await closeUp('cube-right')
}

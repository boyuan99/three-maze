// The view cube in the whole program, with a real mouse and real keys: every part of it that one sees from
// several sides, the house, the triangles and a drag, the words above the drawing, the status line and the
// Tab key; the views from the back and from the left with a wall drawn, moved and pushed in each, and the
// same on a plan that is turned; and that nothing lies under the cube, at any size of the window. How one
// builds with it at hand is in view-cube-work.mjs, what the camera does to the last digit in
// view-cube-camera.mjs. Look at the pictures: at the letters above all.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builder } from './_hands.mjs'

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const MAZE = path.join(ROOT, 'public', 'mazes', 'Hallway02')
export const options = { size: '1600x1000', files: MAZE, timeout: 120 }

/** The hands and eyes of somebody at the cube; places are CSS pixels from its middle. */
export function cubeOf (page, shot) {
  const at = selector => page.evaluate((selector) => {
    const { left, top, width, height } = document.querySelector(selector).getBoundingClientRect()
    return { x: left + width / 2, y: top + height / 2, left, top, width, height }
  }, selector)
  const on = async (dx, dy) => {
    const { x, y } = await at('.vp-cube')
    return { x: Math.round(x + dx), y: Math.round(y + dy) }
  }
  return {
    at,
    on,
    /** What it says of itself: from where one looks. */
    says: () => page.evaluate(() => document.querySelector('.vp-cube').getAttribute('aria-valuetext')),
    press: async (dx, dy, settle = 420) => { await page.click(await on(dx, dy), { settle }) },
    /** With less motion the camera is there at once. */
    motion: value => page.webContents.debugger.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value }]
    }),
    async closeUp (name) {
      const { left, top, width, height } = await at('.vp-cube')
      const [x, y, w, h] = [left - 4, top - 4, width + 8, height + 8].map(Math.round)
      await shot(name, { clip: { x, y, width: w, height: h } })
    },
    /** The parts one sees from a direction (degrees): where each is, and where it leads. */
    parts: (yaw, pitch) => page.evaluate(async (yaw, pitch) => {
      const cube = await import('/src/designer/viewport/cube.ts')
      const { REGIONS, patchesOf, eyeOf, isSame, regionAt, viewOf, wordsOf, lookFrom } = cube
      const { axesFrom } = await import('/src/designer/viewport/framing.ts')
      const { left, top, width, height } = document.querySelector('.vp-cube').getBoundingClientRect()
      const half = width > 90 ? 26.5 : 19.5, middle = { x: left + width / 2, y: top + height / 2 }
      const axes = axesFrom(yaw * Math.PI / 180, pitch * Math.PI / 180), eye = eyeOf(axes, half)
      return REGIONS.flatMap((region) => {
        // Pressed in the middle of what one sees of it on one of its faces
        for (const { face, corners } of patchesOf(region)) {
          if (eye.facing(face) < 0.05) continue
          const [x, y] = eye.at([0, 1, 2].map(i => corners.reduce((sum, p) => sum + p[i] / 4, 0)))
          const place = { x: Math.round(middle.x + x), y: Math.round(middle.y + y) }
          if (!isSame(regionAt(axes, half, place.x - middle.x, place.y - middle.y), region)) continue
          const look = lookFrom(region), { forward } = axesFrom(look.yaw, look.pitch)
          const [round, up] = [look.yaw, look.pitch].map(v => Math.round(v * 180 / Math.PI))
          const words = wordsOf(region), view = viewOf(region)
          return [{ ...place, region: region.join(), view, words, round: (round + 360) % 360, up, forward }]
        }
        return []
      })
    }, yaw, pitch)
  }
}

export default async ({ page, shot, check, sleep }) => {
  const { at, on, says, press, motion, closeUp, parts } = cubeOf(page, shot)
  const b = builder(page, 'cube.experiment.json')
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.vp-cube', { timeout: 20000 })
  await sleep(300)
  /** The words for the views, with a star at the one that is lit. */
  const words = () => page.evaluate(() => {
    const isOn = word => word.getAttribute('aria-checked') === 'true'
    return [...document.querySelectorAll('.head__group:first-child .word')]
      .map(word => `${word.textContent.trim()}${isOn(word) ? '*' : ''}`).join(' ')
  })
  const word = async (text) => { await page.click(`.head__group .word>>text=${text}`); await sleep(420) }
  const status = () => page.text('.caption__hint')
  const FIRST = 'Looks from the front right and above, 33\u00b0 round to the right, 37\u00b0 up'
  const atFirst = [await says(), await words()]
  check('the cube says from where one looks, and so do the words',
    atFirst.join() === `${FIRST},Perspective* Top Front Right`, atFirst)
  await shot('first')

  // ---- every part that one sees, from three sides ----
  await motion('reduce')
  const wrong = [], reached = new Set()
  for (const quarters of [0, 1, 2]) {
    const start = async () => {
      await page.evaluate(() => document.querySelector('.vp-cube').focus())
      await page.press('Home', { settle: 30 })
      for (let i = 0; i < quarters; i++) await page.press('Shift+ArrowRight', { settle: 30 })
    }
    await start()
    for (const { region, x, y, view, words: where, round, up } of await parts(33 + 90 * quarters, 37)) {
      await page.move({ x: x - 160, y: y + 90 })
      await page.move({ x, y })
      await sleep(30)
      const said = await status()
      await page.click({ x, y }, { settle: 50 })
      const now = await says(), shown = await words(), turned = `${round}\u00b0 round to the right, ${up}\u00b0 up`
      const expected = `Looks ${where}, ${view ? 'flat' : turned}`
      const name = view ? view[0].toUpperCase() + view.slice(1) : 'Perspective'
      const isRight = now === expected && shown.includes(`${name}*`) && said.startsWith(`Press to look ${where}`)
      if (!isRight) wrong.push({ quarters, region, now, expected, said, shown })
      reached.add(region)
      await start()
    }
  }
  check('every part leads where the status line says, from every side, and the words follow',
    wrong.length === 0, wrong.slice(0, 4))
  check('all seventeen were pressed', reached.size === 17, [...reached])
  await motion('no-preference')

  // ---- the house, the triangles, a drag ----
  await press(-45, -45)
  check('the house goes back to the first look', (await says()) === FIRST, await says())
  await press(-14, 12)
  await closeUp('cube-front')
  const round = []
  for (const [dx, dy] of [[35, 0], [35, 0], [0, -35], [0, 35]]) {
    await press(dx, dy)
    round.push(await words())
  }
  check('the triangles lead to the faces beside', round.join('; ') === [
    'Perspective Top Front Right*', 'Perspective Top Back* Right', 'Perspective Top* Front Right',
    'Perspective Top Front* Right'
  ].join('; '), round)
  await page.drag(await on(0, 0), await on(130, 60), { steps: 10, hold: true })
  const dragging = [await words(), await status()]
  check('a drag goes on beyond the cube',
    dragging[0] === 'Perspective* Top Front Right' && dragging[1].startsWith('Drag to turn'), dragging)
  await shot('dragging')
  await page.release()

  // ---- the words, the status line, the Tab key ----
  await page.press('2', { settle: 420 })
  await word('Front')
  const again = [await words(), await says()]
  check('Front, pressed again, is Back',
    again.join() === 'Perspective Top Back* Right,Looks from the back, flat', again)
  await page.press('Shift+3', { settle: 420 })
  const left = [await words(), await says()]
  check('Shift+3 looks from the left', left.join() === 'Perspective Top Front Left*,Looks from the left, flat', left)
  await page.press('Shift+2', { settle: 420 })
  check('Shift+2 from the back', (await says()) === 'Looks from the back, flat', await says())
  await page.move({ x: 700, y: 640 })
  await sleep(80)
  const away = await status()
  check('away from the cube the status line is the tool\'s again', away.startsWith('Click a thing'), away)
  await page.click('.head__group:last-child .word.is-on')
  const focused = () => page.evaluate(() =>
    document.activeElement?.closest('[aria-label]')?.getAttribute('aria-label'))
  await page.press('Tab')
  const stops = [await focused()]
  await closeUp('cube-focus')
  await page.press('Tab')
  stops.push(await focused())
  await page.press('Shift+Tab')
  await page.press('Shift+Tab')
  stops.push(await focused())
  check('the cube is one stop for Tab, between the words and the legend, both ways',
    stops.join() === 'View cube,Layers,Look', stops)

  // ---- a wall from the back and from the left ----
  const walls = async () => Object.values((await b.saved()).worlds)[0].objects
    .filter(({ type, id }) => type === 'wall' && /^wall/.test(id))
  const plate = await at('.plate')
  /** Where the pointer is on the floor or on the plane one sees, as the line below says it: x, z. */
  const read = async (point) => {
    await page.move(point)
    await sleep(60)
    return page.evaluate(() => [...document.querySelectorAll('.caption__at b')]
      .map(e => Number(e.textContent.replace('\u2212', '-'))))
  }
  const near = (a, b, by) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < by)
  for (const [name, key, axis, right] of [['back', 'Shift+2', 0, -1], ['left', 'Shift+3', 1, 1]]) {
    await page.press(key)
    await page.press('Home', { settle: 500 })
    const y = Math.round(plate.top + plate.height * 0.25)
    const [x0, x1] = [plate.left + 200, plate.left + 700].map(Math.round)
    await page.press('w')
    const [from, to] = [(await read({ x: x0, y }))[axis], (await read({ x: x1, y }))[axis]]
    const more = right > 0 ? 'more z' : 'less x'
    check(`from the ${name} there is ${more} to the right`, Math.sign(to - from) === right, [from, to])
    await page.click({ x: x0, y })
    await page.move({ x: x1, y }, { steps: 6 })
    await shot(`wall-from-the-${name}`)
    await page.click({ x: x1, y })
    await page.press('Enter')
    await page.press('v')
    await sleep(80)
    const wall = (await walls()).at(-1), ends = [wall.from, wall.to].map(p => p[axis])
    check(`a wall drawn from the ${name} is where it was drawn`, near(ends, [from, to], 1.01), [wall, from, to])
    const middle = { x: Math.round((x0 + x1) / 2) + 60, y: y - 12 }, far = 100 * Math.abs(to - from) / (x1 - x0)
    await page.drag(middle, { x: middle.x + 100, y: middle.y }, { steps: 8 })
    await sleep(80)
    const dragged = (await walls()).at(-1), by = [dragged.from, dragged.to].map((p, i) => p[axis] - ends[i])
    check('dragged to the right it goes there, as far as the pointer',
      near(by, [right * far, right * far], 1.01) && Math.abs(by[0] - by[1]) < 1e-6, [by, far])
    await page.press('ArrowRight')
    const pushed = (await walls()).at(-1)
    check('and the arrow key to the right pushes it there',
      Math.abs(pushed.from[axis] - dragged.from[axis] - right) < 1e-6, [dragged.from, pushed.from])
    await shot(`selected-from-the-${name}`)
    await page.press('Delete')
  }

  // ---- the same on a plan that is turned ----
  const sidecar = path.join(page.filesDir, 'cube.designer.json')
  const remembered = () => JSON.parse(fs.readFileSync(sidecar, 'utf8')).worlds.maze.view
  await page.press('1')
  await page.press('Home', { settle: 500 })
  await word('Top')
  check('Top, pressed again, stays as it is', (await words()) === 'Perspective Top* Front Right', await words())
  await page.press('Shift+1', { settle: 420 })
  const [p, q] = [300, 600].map(x => ({ x: Math.round(plate.left + x), y: Math.round(plate.top + 200) }))
  const [a, c] = [await read(p), await read(q)]
  check('Shift+1 turns the plan: to the right is north',
    c[1] < a[1] - 10 && Math.abs(c[0] - a[0]) < 0.2, [a, c])
  await page.press('w')
  await page.click(p)
  await page.move(q, { steps: 6 })
  await shot('wall-on-the-turned-plan')
  await page.click(q)
  await page.press('Enter')
  await page.press('v')
  await sleep(80)
  const lying = (await walls()).at(-1)
  check('a wall lies as it was drawn there', near([...lying.from, ...lying.to], [...a, ...c], 1.01), [lying, a, c])
  await page.press('ArrowRight')
  await page.press('ArrowUp')
  const pushed = (await walls()).at(-1), way = pushed.from.map((v, i) => v - lying.from[i])
  check('and arrow keys go the way they point', near(way, [-1, -1], 1e-6), [lying, pushed])
  await shot('selected-on-the-turned-plan')
  await page.press('Delete')
  await b.saved()
  const kept = remembered()
  check('the file beside the experiment remembers how it lies', kept.kind === 'top' && kept.turn === 90, kept)
  await page.press('3', { settle: 500 })
  await page.press('w') // something to save
  await page.press('v')
  await b.line('object:junctionWall')
  await page.press('ArrowUp')
  await b.saved()
  check('and calls the view from the right as it always did', remembered().kind === 'side', remembered())
  await page.press('Control+z')
  await page.press('4', { settle: 500 })
  await page.press('Home', { settle: 500 })

  // ---- room: long names, lengths and handles, all sizes, the tray, a larger interface ----
  await b.rename('zone:goalRight', 'aZoneWithTheLongestNameOneCouldThinkOfHere')
  await b.rename('zone:goalLeft', 'anotherZoneWhoseNameTakesUpHalfOfThePlate')
  const results = []
  const lookRound = async (name) => {
    for (const key of ['Home', '1', 'Shift+3', '4']) {
      await page.press(key, { settle: 420 })
      const found = await page.evaluate(async () => {
        const { legendOn } = await import('/src/designer/viewport/framing.ts')
        const box = (e) => {
          const { left: x0, top: y0, right: x1, bottom: y1 } = e.getBoundingClientRect()
          return { x0, y0, x1, y1 }
        }
        const cube = box(document.querySelector('.vp-cube')), isShown = cube.x1 > cube.x0
        const meets = (a, b) => a.x0 < b.x1 - 1 && a.x1 > b.x0 + 1 && a.y0 < b.y1 - 1 && a.y1 > b.y0 + 1
        const [texts, words] = ['.vp-notes .vp-item', '.head__group']
          .map(selector => [...document.querySelectorAll(selector)])
        const things = [...texts, ...words, ...document.querySelectorAll('.legend, .tools, .message')]
        const under = [
          ...isShown ? things.filter(e => meets(box(e), cube)) : [],
          ...texts.filter(e => words.some(word => meets(box(e), box(word))))
        ]
        // Where the legend is, and where the camera takes it to be
        const [plate, legend] = ['.plate', '.legend'].map(selector => box(document.querySelector(selector)))
        const told = legendOn(plate.x1 - plate.x0, plate.y1 - plate.y0)
        const air = [legend.x0 - plate.x0 - told.x0, legend.y0 - plate.y0 - told.y0]
        return { isShown, under: under.map(e => e.textContent.trim().slice(0, 30)), air }
      })
      results.push({ name, key, ...found })
      if (found.under.length) await shot(`under-${name}-${key.replace('+', '')}`)
    }
  }
  for (const [w, h] of [[1600, 1000], [1280, 800], [960, 600]]) {
    await page.resize(w, h)
    await lookRound(`${w}`)
    await shot(`room-${w}`)
    await page.press('Control+4', { settle: 150 })
    await lookRound(`${w}-tray`)
    await shot(`room-${w}-tray`)
    await page.press('Control+4', { settle: 150 })
  }
  await page.resize(1280, 800)
  for (let i = 0; i < 2; i++) await page.press('Control+=', { settle: 250 })
  await lookRound('1280-at-125')
  await shot('room-1280-at-125')
  await page.press('4', { settle: 420 })
  await page.evaluate(() => document.querySelector('.vp-cube').focus())
  await page.press('Home', { settle: 420 })
  await press(-9, 9)
  const larger = [await page.evaluate(() => devicePixelRatio), await says()]
  await press(26, 0)
  larger.push(await says())
  check('in a larger interface a press finds the part and the triangle under it, too',
    larger.join() === '1.25,Looks from the front, flat,Looks from the right, flat', larger)
  await page.press('Control+0', { settle: 250 })
  const bad = results.filter(({ under }) => under.length)
  check('no name, length, word or sign lies under the cube, and no name under the words, at any size',
    bad.length === 0, bad.slice(0, 4))
  const astray = results.filter(({ air }) => air.some(v => v < 6 || v > 12))
  check('the camera knows how large the legend is, at any size', astray.length === 0, astray.slice(0, 4))
  const without = results.filter(({ isShown }) => !isShown)
  check('and it was there each time', without.length === 0, without)
  await page.resize(700, 560)
  await sleep(200)
  check('where there is really no room it goes, not the drawing',
    (await at('.vp-cube')).width === 0 && (await at('.plate__canvas')).width > 0)
  await page.resize(1280, 800)

  await page.press('F5')
  await page.waitFor(() => document.querySelector('.designer.is-walk'), { timeout: 20000, what: 'walk mode' })
  check('there is none in walk mode', (await page.count('.vp-cube')) === 0)
}

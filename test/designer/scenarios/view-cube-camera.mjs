// The view cube and the camera, to the last digit, in the 3D view alone: each press keeps what is in the
// middle there or the whole maze in view, a drag comes back to where it began, the cube turns in the very
// frame of the camera and is touched by nothing else, the arrow keys, the curved arrows, Fusion 360's
// mouse beside the present one, no cube in a picture of the view, and a camera that belongs to one world
// also when another is entered in the middle of a turn. The whole program is in view-cube.mjs, from where
// the hands come.
import { cubeOf } from './view-cube.mjs'

export const options = { size: '1600x1000', timeout: 90 }

const DEG = Math.PI / 180
const near = (a, b, by = 1e-3) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < by)
/** Which way a camera looks, unit length. */
const direction = ({ position, target }) => {
  const way = target.map((v, i) => v - position[i]), length = Math.hypot(...way)
  return way.map(v => v / length)
}

/** Runs in the page: whether the whole maze is on the plate, worked out anew from the camera. */
async function holdsAll () {
  const { refBounds } = await import('/src/designer/core/commands.ts')
  const { walkNodes } = await import('/src/designer/core/tree.ts')
  const { width, height } = document.querySelector('#view').getBoundingClientRect(), { doc } = window.lab.model
  const { kind, position: p, target: t, zoom } = window.lab.viewport.camera()
  const dot = (a, b) => a.reduce((sum, v, i) => sum + v * b[i], 0)
  const way = t.map((v, i) => v - p[i]), f = way.map(v => v / Math.hypot(...way))
  const level = Math.hypot(f[0], f[2]), r = level > 1e-6 ? [-f[2] / level, 0, f[0] / level] : [1, 0, 0]
  const up = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
  const things = [...walkNodes(doc.world.objects)].filter(({ node }) => node.type !== 'group')
  return things.flatMap(({ node: { id } }) => {
    const { min, max } = refBounds(doc.scope, `object:${id}`)
    return [0, 1, 2, 3, 4, 5, 6, 7].map(corner => [0, 1, 2].map(i => (corner >> i & 1 ? min : max)[i]))
  }).every((q) => {
    const v = q.map((c, i) => c - p[i]), far = height / (2 * Math.tan(9.5 * Math.PI / 180))
    const k = kind === 'perspective' ? far / dot(v, f) : zoom
    return Math.abs(dot(v, r) * k) < width / 2 && Math.abs(dot(v, up) * k) < height / 2
  })
}

export default async ({ page, shot, check, sleep }) => {
  const { on, says, press, motion, closeUp, parts } = cubeOf(page, shot)
  await page.goto('/test/designer/pages/viewport.html?maze=tMaze')
  await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
  const camera = () => page.evaluate(() => window.lab.viewport.camera())
  const setCamera = saved => page.evaluate(saved => window.lab.viewport.setCamera(saved), saved)
  const set = change => page.evaluate(change => window.lab.set(change), change)
  const viewNow = () => page.evaluate(() => window.lab.bench.view)
  const first = await camera()

  // ---- presses ----
  await motion('reduce')
  const { target } = first, awayFrom = ({ position, target }) => Math.hypot(...position.map((v, i) => v - target[i]))
  const away = awayFrom(first), wrong = [], wholes = new Set()
  for (const [yaw, pitch, nearer] of [[33, 37, 1.1], [130, 30, 0.3], [-140, 50, 1.6], [-50, 12, 0.5]]) {
    const level = Math.cos(pitch * DEG)
    const way = [Math.sin(yaw * DEG) * level, Math.sin(pitch * DEG), Math.cos(yaw * DEG) * level]
    const position = target.map((v, i) => v + away * nearer * way[i])
    const start = { kind: 'perspective', target, zoom: 1, position }
    await setCamera(start)
    await sleep(50)
    const isWhole = await page.evaluate(holdsAll)
    wholes.add(isWhole)
    for (const { region, x, y, view, forward } of await parts(yaw, pitch)) {
      await page.click({ x, y }, { settle: 60 })
      const now = await camera(), distance = view ? 1000 / (2 * Math.tan(9.5 * DEG) * now.zoom) : awayFrom(now)
      const isThere = now.kind === (view ?? 'perspective') && near(direction(now), forward)
      // The whole maze, or the same place in the middle and as large as it was
      const size = distance / (away * nearer)
      const isKept = isWhole
        ? await page.evaluate(holdsAll)
        : near(now.target, target, 25) && Math.abs(size - 1) < 0.25
      if (!isThere || !isKept) wrong.push({ region, yaw, pitch, isWhole, isThere, isKept, now, size })
      await setCamera(start)
      await sleep(20)
    }
  }
  check('a press looks from there, at the whole maze if it was in the view, else at the same place as large',
    wrong.length === 0, wrong.slice(0, 3))
  check('both were tried', wholes.size === 2)
  await motion('no-preference')
  await setCamera(first)

  // ---- in the frame of the camera, and only then ----
  await page.move({ x: 700, y: 500 })
  await sleep(80)
  /** When the cube changed on the way to a view, ms after it was asked for. */
  const wayTo = async (view) => {
    const frames = await page.evaluate(view => new Promise((resolve) => {
      const cube = document.querySelector('.vp-cube-edges'), seen = []
      window.lab.set({ view })
      const began = performance.now()
      const look = () => {
        const passed = performance.now() - began
        seen.push([Math.round(passed), cube.getAttribute('d')])
        if (passed < 500) requestAnimationFrame(look)
        else resolve(seen)
      }
      requestAnimationFrame(look)
    }), view)
    return frames.filter(([, d], i) => i && d !== frames[i - 1][1]).map(([passed]) => passed)
  }
  const isFollowed = way => way.length > 3 && way.at(-1) > 200 && way.at(-1) < 460
  const turned = await wayTo('front')
  check('the way takes a third of a second, and the cube goes all of it', isFollowed(turned), turned)
  await motion('reduce')
  const jump = await wayTo('back')
  check('and no time where Windows shows no animations', jump.length <= 1, jump)
  await set({ smooth: true })
  const asked = await wayTo('front')
  check('unless one has asked for it in the program', isFollowed(asked), asked)
  await set({ smooth: false })
  await motion('no-preference')
  const isSame = await page.evaluate(async (saved) => {
    const cube = document.querySelector('.vp-cube-edges'), before = cube.getAttribute('d')
    window.lab.viewport.setCamera(saved)
    // Asked for after the view has asked for its frame: it comes right after that, before anything is shown
    await new Promise(resolve => requestAnimationFrame(resolve))
    return before !== cube.getAttribute('d')
  }, first)
  check('it turns in the frame of the camera', isSame)
  await sleep(100)
  const touched = await page.evaluate(() => new Promise((resolve) => {
    const seen = []
    const observer = new MutationObserver(list => seen.push(...list.map(({ attributeName }) => attributeName)))
    observer.observe(document.querySelector('.vp-cube'), { attributes: true, subtree: true, childList: true })
    setTimeout(() => { observer.disconnect(); resolve(seen) }, 400)
  }))
  check('nothing of it is touched while nothing moves', touched.length === 0, touched)

  // ---- dragging ----
  await page.drag(await on(0, 0), await on(-500, 300), { steps: 24, hold: true })
  const far = await camera()
  check('a drag goes on far beyond the cube, and never below the floor',
    !near(direction(far), direction(first), 0.1) && far.position[1] > 0, far)
  await page.move(await on(0, 0), { steps: 17, modifiers: ['leftButtonDown'] })
  await page.release()
  const back = await camera()
  check('and leaves the camera where it was when it comes back',
    near(back.position, first.position, 1e-6), [back, first])
  await set({ view: 'front' })
  await sleep(420)
  await page.drag(await on(0, 0), await on(18, 10), { hold: true, steps: 5 })
  await closeUp('cube-dragged')
  await page.release()
  const dragged = await camera(), [x, y, z] = direction(dragged).map(v => -v)
  check('a flat view that is dragged is a perspective, and says so',
    dragged.kind === 'perspective' && (await viewNow()) === 'perspective')
  // The middle of the front goes with the pointer, right and down: one looks from the left and above
  check('the face goes with the pointer', x < -0.5 && x > -0.8 && y > 0.25 && y < 0.5 && z > 0.4, [x, y, z])

  // ---- the house and the curved arrows ----
  await page.move({ x: 700, y: 500 })
  const house = () => page.evaluate(() =>
    Number(getComputedStyle(document.querySelector('.vp-cube-sign--line')).opacity))
  await sleep(200)
  const hidden = await house()
  await page.move(await on(0, 0))
  await sleep(200)
  check('the house comes with the pointer', hidden === 0 && (await house()) === 1, [hidden, await house()])
  await press(-45, -45)
  check('and goes to the first look', near((await camera()).position, first.position))
  await set({ view: 'top' })
  await sleep(420)
  const north = await camera()
  await page.move(await on(0, 4))
  await sleep(200)
  await closeUp('cube-top')
  await press(45, -45)
  const east = await camera()
  check('a curved arrow turns the plan by a quarter, and that is remembered',
    east.turn === 90 && north.turn === undefined && near(east.target, north.target, 30), [north, east])
  await shot('plan-turned')
  await press(28, -45)
  await press(28, -45)
  check('the other one turns it back and on', (await camera()).turn === 270, await camera())
  await press(45, -45)
  check('and it lies as at first', (await camera()).turn === undefined)

  // ---- Fusion's mouse ----
  await setCamera(first)
  await page.drag({ x: 800, y: 500 }, { x: 900, y: 460 }, { button: 'middle', modifiers: ['shift'] })
  const orbited = await camera()
  check('Shift with the middle button turns the view',
    orbited.kind === 'perspective' && !near(direction(orbited), direction(first), 0.05))
  // Right after the first, from the same place: two strokes are no double press
  await page.drag({ x: 800, y: 500 }, { x: 900, y: 460 }, { button: 'middle' })
  const moved = await camera(), way = moved.position.map((v, i) => v - orbited.position[i])
  const ahead = way.reduce((sum, v, i) => sum + v * direction(orbited)[i], 0)
  check('without Shift it moves it across the view, as before',
    near(direction(moved), direction(orbited), 1e-6) && Math.hypot(...way) > 1 && Math.abs(ahead) < 1e-6,
    [ahead, moved, orbited])
  await page.click({ x: 820, y: 520 }, { button: 'middle', count: 2, settle: 400 })
  const whole = await camera()
  check('pressed twice, the wheel shows everything',
    near(direction(whole), direction(orbited), 1e-6) && !near(whole.position, moved.position, 1), whole)
  await page.evaluate(() => window.lab.viewport.frame(undefined, { animate: false }))
  check('as Home does', near((await camera()).position, whole.position))
  await set({ view: 'top' })
  await sleep(420)
  await page.click({ x: 820, y: 520 }, { button: 'middle', modifiers: ['shift'] })
  check('a click with it leaves a flat view alone', (await camera()).kind === 'top')
  await page.drag({ x: 800, y: 500 }, { x: 830, y: 420 }, { button: 'middle', modifiers: ['shift'] })
  check('a drag turns it out of the plane', (await camera()).kind === 'perspective')
  await setCamera(first)
  await sleep(50)
  await page.drag(await on(0, 0), await on(-120, 60), { button: 'right' })
  const [before, after] = [first, await camera()].map(direction)
  check('the other buttons go through the cube: the right one turns as beside it',
    !near(after, before, 0.05) && Math.abs(after[0] - before[0]) < 0.7, [before, after])
  await page.evaluate(() => {
    window.pressed = []
    for (const type of ['pointerdown', 'mousedown']) {
      addEventListener(type, ({ button, defaultPrevented }) => {
        window.pressed.push(`${type} ${button} ${defaultPrevented}`)
      })
    }
  })
  for (const place of [{ x: 800, y: 500 }, await on(0, 0)]) await page.click(place, { button: 'middle' })
  const pressed = await page.evaluate(() => window.pressed)
  check('Windows never gets to scroll with the middle one',
    ['pointerdown 1 true', 'mousedown 1 true'].every(type => pressed.includes(type)) &&
    !pressed.includes('mousedown 1 false'), pressed)

  // ---- the keyboard ----
  await setCamera(first)
  await page.evaluate(() => document.querySelector('.vp-cube').focus())
  const yaw = async () => { const [x, , z] = direction(await camera()); return Math.atan2(-x, -z) / DEG }
  await page.press('ArrowRight', { settle: 420 })
  check('an arrow turns by 15 degrees', Math.abs(await yaw() - 48) < 0.01, await yaw())
  const said = await says()
  check('and the cube says so',
    said === 'Looks from the front right and above, 48\u00b0 round to the right, 37\u00b0 up', said)
  await page.press('ArrowRight', { settle: 20 })
  await page.press('ArrowRight', { settle: 420 })
  check('two in a hurry by 30', Math.abs(await yaw() - 78) < 0.01, await yaw())
  await page.press('Shift+ArrowLeft', { settle: 420 })
  check('with Shift by a quarter', Math.abs(await yaw() + 12) < 0.01, await yaw())
  for (let i = 0; i < 8; i++) await page.press('ArrowUp', { settle: 40 })
  await sleep(420)
  // What is remembered stands off by a hair, to say what is up in the picture
  check('up to straight above and no farther', near([direction(await camera())[1]], [-1], 1e-5), await camera())
  for (let i = 0; i < 9; i++) await page.press('ArrowDown', { settle: 40 })
  await sleep(420)
  const low = await camera()
  check('down to the floor, and the camera stays above it',
    near([direction(low)[1]], [0], 1e-6) && low.position[1] > 0, low)
  await page.press('Enter', { settle: 420 })
  check('Enter goes to the nearest flat view', (await camera()).kind === 'front', await camera())
  await page.press('Shift+ArrowRight', { settle: 420 })
  check('from there an arrow with Shift goes to the side', (await camera()).kind === 'right')
  await page.press('Home', { settle: 420 })
  check('Home to the first look', near((await camera()).position, first.position), await camera())
  check('the keys turned the view and moved nothing',
    (await page.evaluate(() => window.lab.model.doc.undoLabel)) === null)

  // ---- what is written keeps off it: lengths of what is selected, wherever that lies, and a tool's ----
  const covered = () => page.evaluate(() => {
    const cube = document.querySelector('.vp-cube').getBoundingClientRect()
    return [...document.querySelectorAll('.vp-notes .vp-item')].filter((e) => {
      const b = e.getBoundingClientRect()
      return b.left < cube.right - 1 && b.right > cube.left + 1 &&
        b.top < cube.bottom - 1 && b.bottom > cube.top + 1
    }).map(e => e.textContent)
  })
  const under = []
  await page.evaluate(() => window.lab.model.doc.select(['object:rightArmFar']))
  for (const view of ['top', 'back', 'perspective']) {
    await set({ view })
    await sleep(420)
    // Over the plate from the left to the right, and down, with the thing under the cube in between
    const start = await camera(), size = start.kind === 'perspective' ? 0.12 : 1 / start.zoom
    for (let i = 0; i < 40; i++) {
      const [across, up] = [(-1250 + 65 * (i % 10)) * size, (-620 + 90 * Math.floor(i / 10)) * size]
      const shift = view === 'top' ? [across, 0, -up] : view === 'back' ? [-across, up, 0] : [across, up, 0]
      const [position, target] = [start.position, start.target].map(p => p.map((v, k) => v + shift[k]))
      await setCamera({ ...start, position, target })
      await page.evaluate(() => new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve))
      }))
      const texts = await covered()
      if (texts.length) under.push({ view, i, texts })
    }
    await setCamera(start)
  }
  check('the name and the lengths of a wall never lie under the cube, wherever the wall is',
    under.length === 0, under.slice(0, 5))
  await page.evaluate(() => window.lab.model.doc.select([]))
  await setCamera(first)
  await set({ tool: 'wall' })
  await page.click({ x: 1100, y: 420 })
  const beside = [], around = [
    [-75, -40], [-70, 0], [-65, 45], [-60, 62], [-20, 70], [20, 68], [50, 75], [54, 62], [-58, 58],
    [-100, 56], [0, 90], [58, 100]
  ]
  for (const [dx, dy] of around) {
    await page.move(await on(dx, dy))
    await sleep(40)
    const texts = await covered()
    if (texts.length) beside.push({ dx, dy, texts })
  }
  await shot('figures-beside-the-cube')
  check('nor what a tool writes beside the pointer', beside.length === 0, beside)
  await page.press('Escape')
  await set({ tool: 'select' })

  // ---- another world, entered in the middle of a turn ----
  await setCamera(first)
  await page.evaluate(async () => {
    const { addWorld, emptyWorld } = await import('/src/designer/core/worlds.ts')
    const { doc } = window.lab.model
    window.home = doc.worldId
    doc.edit('Add a world', ({ file }) => addWorld(file, emptyWorld(), 'second'), { whole: true })
  })
  await sleep(100)
  const second = await camera()
  await page.evaluate(() => new Promise((resolve) => {
    window.lab.set({ view: 'front' })
    requestAnimationFrame(() => requestAnimationFrame(() => {
      window.lab.model.doc.enter(window.home)
      resolve()
    }))
  }))
  await sleep(450)
  const again = await camera()
  check('it is seen as it was left, not as the camera of the other one was about to stand',
    again.kind === 'perspective' && near(again.position, first.position, 1e-6), again)
  await page.evaluate(() => window.lab.model.doc.enter('second'))
  await sleep(100)
  check('and so is that one', near((await camera()).position, second.position, 1e-6), [await camera(), second])
}

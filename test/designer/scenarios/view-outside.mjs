// What the view leaves out so that one sees a maze from outside, in both looks: the walls between the
// camera and a corridor, and fog. Neither may be missing where an animal can be, which
// view-stimulus.mjs compares with the render host. And what goes at once when it means nothing any more:
// another world that does not compile shows no maze, a pointer that has left the plate no preview; Shift,
// Ctrl and Alt count when they are pressed, not only when the mouse is moved again.
import { at, open, settled, setup } from './tools-select.mjs'

/** Runs in the page: what the view draws now, without what is written over it. */
async function look () {
  const canvas = document.querySelector('#view')
  window.lab.set({}) // asks for a picture, which is read as soon as it is there
  const image = await new Promise(done => requestAnimationFrame(() => done(createImageBitmap(canvas))))
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d')
  context.drawImage(image, 0, 0)
  const { data } = context.getImageData(0, 0, image.width, image.height)
  const ratio = image.width / canvas.clientWidth
  window.colourAt = (x, y) => {
    const i = 4 * (Math.round(y * ratio) * image.width + Math.round(x * ratio))
    return [data[i], data[i + 1], data[i + 2]]
  }
  const colours = new Set()
  for (let i = 0; i < data.length; i += 16) colours.add(data[i] << 16 | data[i + 1] << 8 | data[i + 2])
  return colours.size
}

export default async ({ page, shot, check }) => {
  const send = event => page.webContents.sendInputEvent(event)
  const pick = ({ x, y }) => page.evaluate((x, y) => window.lab.viewport.pick(x, y), x, y)
  const plain = { grid: false, zones: false, spawns: false, labels: false, dimensions: false }
  await open(page)
  await setup(page, { overlays: { ...await page.evaluate(() => window.lab.bench.overlays), ...plain } })

  const first = await page.evaluate(() => window.lab.viewport.camera())

  // The upper part of a near wall: behind it there is the corridor and its far wall
  const upper = await at(page, 25, 8, 6)
  for (const shading of ['studio', 'stimulus']) {
    await setup(page, { shading, cutaway: true })
    await page.sleep(400)
    check(`${shading}: a near wall is cut`, (await pick(upper)) !== 'object:rightArmNear', await pick(upper))
    await page.evaluate(look)
    const cut = await page.evaluate(({ x, y }) => window.colourAt(x, y), upper)
    await shot(`${shading}-cut`)
    await setup(page, { cutaway: false })
    check(`${shading}: and whole when asked`, (await pick(upper)) === 'object:rightArmNear', await pick(upper))
    await page.evaluate(look)
    const whole = await page.evaluate(({ x, y }) => window.colourAt(x, y), upper)
    check(`${shading}: which one can see`, cut.some((v, i) => Math.abs(v - whole[i]) > 6), [cut, whole])
    await shot(`${shading}-whole`)
  }
  await setup(page, { cutaway: true })

  // In thick fog an animal sees 40 cm; from outside one sees the maze
  await page.evaluate(() => {
    window.lab.model.doc.edit('Fog', ({ world }) => {
      world.environment = { background: '#c0c4c8', fog: { type: 'linear', color: '#c0c4c8', near: 5, far: 40 } }
    })
  })
  await settled(page)
  const outside = await page.evaluate(look)
  await shot('fog-from-outside')
  check('fog does not hide the maze from outside', outside > 60, outside)
  await page.evaluate(() => {
    const eye = { position: [0, 3.7, 100], target: [0, 3.7, 0] }
    window.lab.viewport.setCamera({ kind: 'perspective', ...eye, zoom: 1 })
  })
  await page.evaluate(look)
  const ahead = await page.evaluate(() => window.colourAt(800, 495))
  await shot('fog-inside')
  const isFog = ahead.every((v, i) => Math.abs(v - [0xc0, 0xc4, 0xc8][i]) < 3)
  check('but the end of the corridor from inside', isFog, ahead)
  await page.evaluate((camera) => { window.lab.model.doc.undo(); window.lab.viewport.setCamera(camera) }, first)
  await setup(page, { shading: 'studio' })

  // The pointer leaves the plate: neither a hover nor a preview stays
  const shown = () => page.evaluate(() => {
    const { handles, previews } = window.lab.stage
    return [...handles.children, ...previews.children].filter(part => part.visible).length
  })
  await setup(page, { tool: 'panel' })
  const wall = await at(page, 0, 5, -5)
  await page.move(wall, { steps: 3 })
  await settled(page)
  check('a panel follows the pointer', (await shown()) > 0)
  send({ type: 'mouseLeave', x: wall.x, y: wall.y })
  await settled(page)
  check('and is gone when the pointer has left', (await shown()) === 0, await shown())
  await setup(page, { tool: 'select' })

  // Alt while the pointer rests: the second corner of a wall lets go of the grid and of the angle
  await setup(page, { tool: 'wall' })
  await page.click(await at(page, 30, 0, 20))
  await page.move(await at(page, 52.3, 0, 21.2), { steps: 3 })
  await settled(page)
  const written = () => page.evaluate(() => document.querySelector('#labels').textContent)
  const snapped = await written()
  send({ type: 'keyDown', keyCode: 'Alt', modifiers: ['alt'] })
  await settled(page)
  const free = await written()
  send({ type: 'keyUp', keyCode: 'Alt' })
  await settled(page)
  check('Alt counts as soon as it is pressed', snapped !== free, [snapped, free])
  check('and no longer when it is released', (await written()) === snapped, await written())
  await page.press('Escape')
  await page.press('Escape')

  // A world that cannot be compiled is not the world before it
  await page.evaluate(() => {
    const { doc } = window.lab.model
    doc.edit('Another world', ({ file }) => {
      file.worlds.other = { fall: 'none', objects: [], spawns: { start: { position: [0, 0, 0] } } }
    }, { whole: true })
    doc.edit('Break it', ({ world }) => { world.objects[0].size = [-1, 1, 1] })
  })
  await settled(page)
  const middle = await at(page, 0, 0, 50)
  check('a broken world keeps its last picture', (await pick(middle)) !== null)
  await page.evaluate(() => window.lab.model.doc.enter('other'))
  await settled(page)
  const [there, colours] = [await pick(middle), await page.evaluate(look)]
  check('another one that does not compile is empty', there === null && colours < 20, [there, colours])
  await shot('nothing-known')
  await page.evaluate(() => { window.lab.model.doc.undo(); window.lab.model.doc.enter('maze') })
  await settled(page)
  check('and the first is back', (await page.evaluate(look)) > 60)
}

// The two looks on experiment files: the mazes that come with the program (pictures, sky, fog), and
// worlds at the limits: an empty one, a grain of a millimetre, a block of two metres, tilted and round
// shapes in glass, black, grey and white. Look at the pictures.
const world = (objects, more = {}) => ({
  format: 'three-maze-experiment', version: '1.0', meta: { title: 'At the limits' }, units: { length: 'cm' },
  worlds: { odd: { fall: 'gravity', objects, spawns: { start: { position: [0, 0, 0] } }, ...more } },
  initialWorld: 'odd',
})
const FLOOR = { type: 'box', id: 'floor', size: [60, 1, 60], position: [0, -0.5, 0] }
const SHAPES = world([
  FLOOR, { type: 'sphere', id: 'ball', radius: 6, position: [10, 6, 0] },
  { type: 'cylinder', id: 'lying', radius: 3, height: 20, position: [-12, 3, 5], rotation: [0, 0, 90] },
  { type: 'cylinder', id: 'tilted', radius: 2, height: 16, position: [-8, 9, -15], rotation: [30, 0, 40] },
  { type: 'box', id: 'beam', size: [30, 2, 4], position: [5, 14, -20], rotation: [0, 30, 20] },
  { type: 'box', id: 'glass', size: [16, 12, 1], position: [8, 6, 18], material: 'glass' },
  { type: 'box', id: 'black', size: [6, 8, 6], position: [-20, 4, 20], material: 'black' },
  { type: 'box', id: 'grey', size: [6, 8, 6], position: [-10, 4, 22], material: 'grey' },
  { type: 'box', id: 'white', size: [6, 8, 6], position: [0, 4, 24] },
], {
  materials: {
    glass: { color: '#80c0ff', opacity: 0.3 }, black: { color: '#000000' }, grey: { color: '#808080' },
  },
  spawns: { start: { position: [20, 0, 20], heading: 30 } },
})

export const options = { size: '1600x1000' }

export default async ({ page, shot, check }) => {
  for (const file of [
    'Example01', 'Hallway01/Hallway01', 'Hallway02/Hallway02', 'Hallway04/Hallway04',
    'HallwaySerialMigrated/HallwaySerialMigrated', 'Hallway_fog/Hallway_fog',
  ]) {
    const name = file.split('/').at(-1)
    await page.goto(`/test/designer/pages/viewport.html?file=/mazes/${file}.experiment.json`)
    await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
    await shot(name)
    await page.evaluate(() => window.lab.set({ shading: 'stimulus' }))
    // Pictures come in by and by, a sky last; the view draws a frame with each
    const hasSky = await page.evaluate(() => Boolean(window.lab.model.doc.world.environment?.skybox))
    let blue = false
    for (let i = 0; hasSky && !blue && i < 100; i++) {
      await page.sleep(50)
      const [b, , r] = (await page.webContents.capturePage({ x: 20, y: 20, width: 2, height: 2 })).toBitmap()
      blue = b > 60 && r < 200
    }
    if (hasSky) check(`${name} has its sky`, blue)
    await shot(`${name}-stimulus`, { settle: 300 })
  }
  /** A file with something of it selected, once it is checked: remarks are counted beside the names. */
  const create = async (file, selected) => {
    const isShown = await page.evaluate((file, selected) => {
      window.lab.set({ shading: 'studio' })
      window.lab.model.create(file)
      window.lab.model.doc.select(selected)
      return window.lab.model.scene.ir !== null
    }, file, selected)
    await page.waitFor(() => !window.lab.model.checking, { what: 'the checks to end' })
    return isShown
  }
  check('an empty world is shown', await create(world([]), []))
  await shot('empty')
  await create(
    world([{ type: 'box', id: 'grain', size: [0.1, 0.1, 0.1], position: [0, 0.05, 0] }], { spawns: {
      start: { position: [0.3, 0, 0.3] },
    } }),
    ['object:grain'],
  )
  await shot('grain')
  await page.evaluate(() => window.lab.viewport.frame(['object:grain'], { animate: false }))
  await shot('grain-near')
  const box = await page.evaluate(() => {
    const { left, top, width, height } = document.querySelector('#view').getBoundingClientRect()
    return window.lab.viewport.pick(left + width / 2, top + height / 2)
  })
  check('a grain of a millimetre can be framed and picked', box === 'object:grain', box)
  await create(
    world([{ type: 'box', id: 'block', size: [200, 200, 200], position: [0, 100, 0], material: 'red' }], {
      materials: { red: { color: '#c03020' } }, spawns: { start: { position: [150, 0, 0], heading: 90 } },
    }),
    ['object:block'],
  )
  await shot('block')
  await create(SHAPES, ['object:ball'])
  await shot('shapes')
  await page.evaluate(() => window.lab.model.doc.select(['object:lying']))
  await shot('shapes-lying-cylinder')
  await page.evaluate(() => window.lab.model.doc.select(['object:beam']))
  await page.evaluate(() => window.lab.set({ shading: 'stimulus' }))
  await shot('shapes-stimulus')

  // A file that is no experiment for a moment, as while its text is edited: what was there stays, and
  // the mistake is marked beside its thing
  const labels = on => page.evaluate(
    on => window.lab.set({ shading: 'studio', overlays: { ...window.lab.bench.overlays, labels: on } }), on,
  )
  const grab = async () => (await page.webContents.capturePage()).toBitmap()
  // A graphics card rounds a pixel now one way, now the other
  const same = (a, b) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 3)
  /** The view once it stands still, however busy the machine is. */
  const atRest = async () => {
    for (let last = null, i = 0; ; i++) {
      // What was asked for is drawn in the next frame of the page and shown in the one after
      await page.evaluate(() => new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 60)))
      }))
      const now = await grab()
      if ((last && same(last, now)) || i > 50) return now
      last = now
    }
  }
  await page.evaluate(() => window.lab.model.doc.select([]))
  await labels(false)
  const whole = await atRest()
  await page.evaluate(() => {
    window.lab.model.doc.edit('Break it', ({ world }) => { world.objects[0].size = 'large' })
  })
  const broken = await atRest()
  await labels(true)
  await shot('broken')
  check('a broken file leaves the drawing as it was', same(broken, whole))
  await page.drag({ x: 800, y: 500 }, { x: 900, y: 520 }, { button: 'right' })
  check('and the camera still turns', !same(await atRest(), whole))
}

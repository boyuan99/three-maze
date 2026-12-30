// What the 3D view shows of the selection and of what is pointed at, in both looks; the overlays; and
// what is found under the pointer: walls seen edge-on, things behind walls that are cut away, nothing
// that is hidden or locked. Look at the pictures: names and lengths belong beside things, never on
// each other.

export const options = { size: '1600x1000' }

export default async ({ page, shot, check }) => {
  const open = async (query) => {
    await page.goto(`/test/designer/pages/viewport.html?${query}`)
    await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
  }
  const select = (...refs) => page.evaluate(refs => window.lab.model.doc.select(refs), refs)
  const set = change => page.evaluate(change => window.lab.set(change), change)
  const pick = (x, y) => page.evaluate((x, y) => window.lab.viewport.pick(x, y), x, y)
  const overlays = change =>
    page.evaluate(change => window.lab.set({ overlays: { ...window.lab.bench.overlays, ...change } }), change)
  await open('maze=tMaze')
  await page.sleep(300) // the patterns of the walls come after the maze

  for (const [name, refs] of Object.entries({
    wall: ['object:stemLeft'], zone: ['zone:goalRight'], spawn: ['spawn:start'],
    several: ['object:rightArmNear', 'object:stemRight', 'zone:goalLeft'], floor: ['object:armsFloor'],
  })) {
    await select(...refs)
    await shot(name)
  }
  const { group, material } = await page.evaluate(() => {
    const { world } = window.lab.model.doc
    return { group: world.objects.find(o => o.type === 'group')?.id, material: Object.keys(world.materials)[1] }
  })
  if (group) {
    await select(`object:${group}`)
    await shot('group')
  }
  await select(`material:${material}`)
  await shot('material')
  await select()
  await page.evaluate(() => window.lab.viewport.setHover('object:leftArmFar'))
  await shot('hover-from-a-list')
  await page.evaluate(() => window.lab.viewport.setHover('spawn:start'))
  await shot('hover-spawn')
  await page.evaluate(() => window.lab.viewport.setHover(null))

  // Over the stimulus nothing is tinted
  await set({ shading: 'stimulus' })
  await select('object:stemLeft')
  await shot('stimulus-wall')
  await select('object:rightArmNear', 'object:stemRight')
  await shot('stimulus-several')
  await overlays({ colliders: true, walkable: true })
  await select()
  await page.sleep(300)
  await shot('stimulus-overlays')
  await set({ shading: 'studio' })
  await page.sleep(100)
  await shot('overlays')
  await overlays({ colliders: false, walkable: false, zones: false, spawns: false, labels: false, grid: false })
  await shot('nothing-over-it')
  await overlays({ zones: true, spawns: true, labels: true, grid: true })

  // Under the pointer
  const at = ref => page.evaluate(async (ref) => {
    const { refBounds } = await import('/src/designer/core/commands.ts')
    const { min, max } = refBounds(window.lab.model.doc.scope, ref)
    return min.map((v, i) => (v + max[i]) / 2)
  }, ref)
  await set({ view: 'top' })
  await page.sleep(400)
  const { target, zoom } = await page.evaluate(() => window.lab.viewport.camera())
  const place = ([x, , z]) => [800 + (x - target[0]) * zoom, 500 + (z - target[2]) * zoom]
  const wall = place(await at('object:stemLeft'))
  check('a wall is found from above', (await pick(...wall)) === 'object:stemLeft', await pick(...wall))
  await page.evaluate(() => {
    const camera = window.lab.viewport.camera()
    window.lab.viewport.setCamera({ ...camera, zoom: camera.zoom * 0.07 })
  })
  const far = await page.evaluate(() => window.lab.viewport.camera().zoom)
  const thin = [800 + (wall[0] - 800) * far / zoom, 500 + (wall[1] - 500) * far / zoom]
  check(
    'also where it is thinner than a pixel, a few pixels beside it',
    (await pick(thin[0] - 3, thin[1])) !== null, [far, await pick(thin[0] - 3, thin[1])],
  )
  await set({ view: 'perspective' })
  await page.sleep(400)
  await page.evaluate(() => window.lab.viewport.frame(undefined, { animate: false }))
  // The near wall of the right arm is cut away: what one sees behind it is found, its stump too
  const seen = await page.evaluate(() => {
    const found = {}
    for (let y = 300; y < 560; y += 4) found[window.lab.viewport.pick(1180, y) ?? 'nothing'] = [1180, y]
    return found
  })
  check(
    'things behind a wall that is cut away are found',
    'object:rightArmFar' in seen && 'object:rightArmNear' in seen && Object.keys(seen)
      .some(ref => /floor/i.test(ref)),
    seen,
  )
  const [fx, fy] = seen['object:rightArmFar']
  await page.evaluate(() => window.lab.model.setLocked(['object:rightArmFar'], true))
  check('a locked thing is not found', (await pick(fx, fy)) !== 'object:rightArmFar', await pick(fx, fy))
  await page.evaluate(
    () => { window.lab.model.setLocked(['object:rightArmFar'], false); window.lab.model.setHidden(
      ['object:rightArmFar'], true,
    ) },
  )
  check('nor is a hidden one', (await pick(fx, fy)) !== 'object:rightArmFar', await pick(fx, fy))
  await shot('one-hidden')
  await page.evaluate(() => window.lab.model.showAll())

  // The rectangle of a selection, while it is drawn
  await page.drag({ x: 1500, y: 180 }, { x: 760, y: 620 }, { hold: true, steps: 14 })
  await shot('rectangle')
  await page.release()
  const taken = await page.evaluate(() => window.lab.model.doc.selection)
  check('the rectangle selects what lies in it', taken.length > 2, taken)
  await shot('after-the-rectangle')

  // A right click that does not move asks for the menu; one that moves does not
  await select()
  await page.sleep(100)
  await page.evaluate(() => { window.lab.notes.length = 0 })
  await page.click({ x: fx, y: fy }, { button: 'right' })
  await page.drag({ x: 900, y: 500 }, { x: 930, y: 520 }, { button: 'right' })
  const menus = await page.evaluate(
    () => window.lab.notes.filter(([name]) => name === 'menu').map(([, at]) => at),
  )
  check(
    'a right click asks for the menu of what is there',
    menus.length === 1 && menus[0].ref === 'object:rightArmFar', menus,
  )

  // Lights with their signs, and how far one reaches
  await open('file=/mazes/Hallway02/Hallway02.experiment.json')
  await shot('lights')
  const lights = await page.evaluate(
    () => window.lab.model.scene.ir.world.lights.map(({ type }, i) => [`light:${i}`, type])
      .filter(([, type]) => type !== 'ambient'),
  )
  for (const [ref, type] of lights) {
    await select(ref)
    await shot(`light-${type}`)
  }

  // A zone that is too thin has a remark: its number is the same in the view and in the list
  await page.goto('/designer?maze=tMaze')
  await page.click('.page__contents [data-key="zone:goalLeft"]')
  await page.click('[role="spinbutton"][aria-label="Size along x"]')
  await page.type('4')
  await page.press('Enter')
  await page.waitFor('.vp-mark')
  await shot('remark')
  const looks = await page.evaluate(() => [['.vp-mark', '.vp-text--mark'], ['.entry .mark', '.entry .mark']].map(([square, number]) => {
    const { width, height } = document.querySelector(square).getBoundingClientRect(), { fontSize, fontWeight } = getComputedStyle(document.querySelector(number))
    return [width, height, fontSize, fontWeight].join()
  }))
  check('the number of a remark looks as in the list', looks[0] === looks[1], looks)
}

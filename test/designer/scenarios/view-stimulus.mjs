// The stimulus look of the 3D view shows exactly what the render host draws: the same experiment from
// the same places in the maze, through both, compared pixel by pixel. Poses are those an animal can
// have, given from the start spawn on: ahead, to the right, turn. Unlit textures, lit materials with a
// sky, and fog are each covered by an experiment. Then the same after a series of edits, which the view
// takes over piece by piece while the host builds the scene afresh, with shadows, and without
// antialiasing.
const SOURCES = [
  ['maze=tMaze', [[0, 0, 0], [60, 0, 20], [95, 3, 80]]],
  ['maze=radialArm', [[0, 0, 0], [8, 6, -40]]],
  ['maze=gridMaze', [[0, 0, 0], [10, 0, 180]]],
  ['file=/mazes/Hallway02/Hallway02.experiment.json', [[0, 0, 0], [-60, 10, 160]]],
  ['file=/mazes/Hallway_fog/Hallway_fog.experiment.json', [[0, 0, 0], [-50, 0, 20]]],
]

/** Runs in the page: draws one pose through both and counts the pixels that differ. */
async function compare([ahead, right, turn]) {
  const { viewport, model } = window.lab, canvas = document.querySelector('#view')
  const { position: [sx, feetY, sz], yaw: heading } = model.scene.ir.world.spawns.start
  const [s, c] = [Math.sin(heading), Math.cos(heading)]
  const x = sx - s * ahead + c * right
  const z = sz - c * ahead - s * right
  const yaw = heading + turn * Math.PI / 180
  const eye = 3.7
  const render = await import('/src/render/index.ts')
  viewport.setCamera({
    kind: 'perspective', position: [x, feetY + eye, z],
    target: [x - 50 * Math.sin(yaw), feetY + eye, z - 50 * Math.cos(yaw)], zoom: 1,
  })
  // Read as soon as the view has drawn it: later the browser may have taken the picture away
  const mine = await new Promise(done => requestAnimationFrame(() => done(createImageBitmap(canvas))))

  const other = document.createElement('canvas')
  const { width, height } = canvas.getBoundingClientRect()
  const { ir } = model.scene
  const host = render.createRenderHost({
    canvas: other, width, height, pixelRatio: devicePixelRatio,
    presentation: { mode: 'latest', samplePeriodUs: 50000 }, settings: ir.renderer,
  })
  const urls = new Map()
  for (const path of [
    ...Object.values(ir.world.textures).map(t => t.image),
    ...(ir.world.environment.skybox ? [ir.world.environment.skybox.image] : []),
  ]) {
    urls.set(path, await model.assets.url(path))
  }
  const content = await render.loadSceneContent(ir, render.createAssetLoaders(), path => urls.get(path))
  // The view's lens instead of the animal's
  host.setContent({ ...content, projection: { ...content.projection, fov: 19 } })
  await host.warmUp()
  host.setPose({ seq: 1, epoch: 0, t_dev_us: 50000, x, feetY, z, yaw })
  const outcome = host.renderFrame().outcome
  const pixelsOf = (image) => {
    const copy = new OffscreenCanvas(mine.width, mine.height).getContext('2d')
    copy.drawImage(image, 0, 0)
    return copy.getImageData(0, 0, mine.width, mine.height).data
  }
  const [a, b] = [pixelsOf(other), pixelsOf(mine)]
  let different = 0, most = 0
  const colours = new Set()
  for (let i = 0; i < a.length; i += 4) {
    const off = Math.max(Math.abs(a[i] - b[i]), Math.abs(a[i + 1] - b[i + 1]), Math.abs(a[i + 2] - b[i + 2]))
    if (off) different++
    most = Math.max(most, off)
    colours.add(a[i] << 16 | a[i + 1] << 8 | a[i + 2])
  }
  host.dispose()
  return {
    outcome, size: [mine.width, mine.height, other.width, other.height], different, most,
    colours: colours.size,
  }
}

/** Edits as a person makes them: in the middle of a drag, and finished ones. Each returns nothing. */
const EDITS = [
  ['a wall dragged', async () => {
    const { move } = await import('/src/designer/core/commands.ts')
    const { doc } = window.lab.model, gesture = doc.begin('Move')
    for (let i = 1; i <= 5; i++) {
      gesture.update(draft => move(draft, [`object:${window.wall}`], [0.3 * i, 0, 0.2 * i]))
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    }
    gesture.commit()
  }],
  ['a wall made longer', async () => {
    const { resize } = await import('/src/designer/core/commands.ts')
    window.lab.model.doc.edit('Resize', draft => { resize(draft, `object:${window.wall}`, 1, 1, 14) })
  }],
  ['a ball and a lit cylinder added', async () => {
    const { addNode } = await import('/src/designer/core/commands.ts')
    window.lab.model.doc.edit('Add', (draft) => {
      const [x, , z] = draft.world.spawns.start.position
      draft.world.materials = { ...draft.world.materials, clay: { shading: 'lambert', color: '#c08040' } }
      addNode(draft, {
        type: 'sphere', id: 'ball', radius: 1.5, position: [x + 2, 1.5, z - 20], material: 'clay',
      })
      addNode(draft, {
        type: 'cylinder', id: 'post', radius: 1, height: 6, position: [x - 2, 3, z - 25], material: 'clay',
      })
    })
  }],
  ['a light, and shadows', () => {
    window.lab.model.doc.edit('Light', (draft) => {
      draft.world.lights = [
        { type: 'ambient', intensity: 0.5 },
        { type: 'directional', intensity: 2, position: [30, 60, 20], castShadow: true },
      ]
      draft.file.renderer = { ...draft.file.renderer, shadows: true }
      for (const material of Object.values(draft.world.materials)) material.shading = 'lambert'
    }, { whole: true })
  }],
  ['the ball moved in its shadow', async () => {
    const { move } = await import('/src/designer/core/commands.ts')
    window.lab.model.doc.edit('Move', (draft) => { move(draft, ['object:ball'], [-1, 6, 3]) })
  }],
  ['another colour, fog, the post removed', async () => {
    const { remove } = await import('/src/designer/core/commands.ts')
    window.lab.model.doc.edit('Change', (draft) => {
      draft.world.materials.clay.color = '#3060d0'
      draft.world.environment = {
        ...draft.world.environment, background: '#d8d0c0',
        fog: { type: 'exp2', color: '#d8d0c0', density: 0.02 },
      }
      remove(draft, ['object:post'])
    })
  }],
  ['no antialiasing', () => {
    window.lab.model.doc.edit(
      'Plain', (draft) => { draft.file.renderer = { ...draft.file.renderer, antialias: false } },
      { whole: true },
    )
  }],
]

export default async ({ page, shot, check }) => {
  for (const [query, poses] of SOURCES) {
    await page.goto(`/test/designer/pages/viewport.html?${query}&shading=stimulus`)
    await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
    await page.evaluate(() => {
      window.lab.set({ overlays: {
        grid: false, zones: false, spawns: false, lights: false, labels: false, dimensions: false,
        colliders: false, walkable: false,
      } })
    })
    // The images and the sky are loaded when the look asks for them
    await page.waitFor(async () => {
      const { ir } = window.lab.model.scene
      const paths = [
        ...Object.values(ir.world.textures).map(t => t.image),
        ...(ir.world.environment.skybox ? [ir.world.environment.skybox.image] : []),
      ]
      return paths.every(path => window.lab.model.assets.urlNow(path))
    }, { timeout: 15000 })
    await page.sleep(600)
    for (const pose of poses) {
      const result = await page.evaluate(compare, pose)
      check(
        `${query} at ${pose.join(' ')}: the render host's picture`,
        result.outcome === 'scene' && result.colours > 3 && result.different === 0, result,
      )
    }
    await shot(query.replace(/^.*[=/]/, '').split('.')[0])
  }

  await page.goto('/test/designer/pages/viewport.html?maze=tMaze&shading=stimulus')
  await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
  await page.evaluate(() => {
    const { lab } = window
    lab.set({ overlays: Object.fromEntries(Object.keys(lab.bench.overlays).map(key => [key, false])) })
    window.wall = lab.model.scene.ir.world.primitives.find(p => /Left$/.test(p.id) && p.shape.kind === 'box').id
  })
  await page.sleep(600)
  for (const [name, edit] of EDITS) {
    await page.evaluate(edit)
    await page.sleep(120)
    const result = await page.evaluate(compare, [2, 0, 5])
    check(
      `after ${name}: the render host's picture`,
      result.outcome === 'scene' && result.colours > 3 && result.different === 0, result,
    )
    await shot(`edit-${EDITS.findIndex(e => e[0] === name) + 1}`)
  }
}

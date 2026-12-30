// How long a frame of the 3D view keeps the page busy, with a generated maze of more than 300 shapes:
// while the camera turns and moves, while a wall, forty walls or the whole maze is dragged (compiling not
// counted), how long it takes to find what is under the pointer, and what a tool does with each move of
// the pointer over all these shapes. The limits are for the median: single frames may wait for the
// garbage collector, or for other programs of a machine that several runs share.

export const options = { size: '1600x1000' }

export default async ({ page, shot, check, log }) => {
  await page.goto('/test/designer/pages/viewport.html?maze=gridMaze')
  await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
  const shapes = await page.evaluate(async () => {
    const {
      randomMaze, generateExperiment, generatorById, generatedAssets,
    } = await import('/src/designer/generators/index.ts')
    let values = {}
    for (let n = 21; n < 41; n += 2) {
      values = { cells: randomMaze(7, { columns: n, rows: n }), corridorWidth: 10 }
      window.lab.model.create(generateExperiment('gridMaze', values))
      if (window.lab.model.scene.ir.world.primitives.length >= 300) break
    }
    for (const { path, bytes } of generatedAssets(generatorById('gridMaze').build(values))) {
      window.lab.model.assets.add(path, { bytes, type: 'image/png' })
    }
    return window.lab.model.scene.ir.world.primitives.length
  })
  check('the maze has 300 shapes', shapes >= 300, shapes)
  await shot('maze')
  // The time of every animation frame's callback: everything the view does is in there
  await page.evaluate(() => {
    const ask = window.requestAnimationFrame.bind(window)
    window.times = []
    window.requestAnimationFrame = work => ask((now) => {
      const began = performance.now()
      work(now)
      window.times.push(performance.now() - began)
    })
    window.summary = (list) => {
      const sorted = [...list].sort((a, b) => a - b)
      const at = p => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))]
      return { n: sorted.length, median: at(0.5), p90: at(0.9), max: sorted.at(-1) }
    }
  })
  const report = async (what, limit) => {
    const t = await page.evaluate(() => window.summary(window.times.splice(0)))
    log(
      `${what}: ${t.n} frames, median ${t.median.toFixed(
        2,
      )} ms, 90 % under ${t.p90.toFixed(2)} ms, longest ${t.max.toFixed(2)} ms`,
    )
    if (limit) check(`${what}: under ${limit} ms`, t.n > 5 && t.median < limit, t)
  }
  // Every gesture begins with the whole maze in view, from the front right and above
  const first = await page.evaluate(() => window.lab.viewport.camera())
  const back = async () => {
    await page.evaluate(camera => window.lab.viewport.setCamera(camera), first)
    await page.sleep(200)
    await page.evaluate(() => window.times.splice(0))
  }
  await back()
  await page.drag({ x: 800, y: 500 }, { x: 1100, y: 560 }, { button: 'right', steps: 60, delay: 14 })
  await report('turning', 6)
  await page.drag({ x: 1100, y: 560 }, { x: 500, y: 480 }, { button: 'right', steps: 60, delay: 14 })
  await report('turning farther', 6)
  await back()
  await page.drag({ x: 700, y: 430 }, { x: 760, y: 480 }, { button: 'middle', steps: 40, delay: 14 })
  await report('moving across', 6)
  await page.move({ x: 1200, y: 700 }, { steps: 60, delay: 14 })
  await report('pointing', 6)

  // Names may still glide to their places for a moment; then there is nothing to do
  await page.sleep(500)
  await page.evaluate(() => window.times.splice(0))
  await page.sleep(400)
  const atRest = await page.evaluate(() => window.times.length)
  check('nothing is drawn while nothing changes', atRest === 0, atRest)

  const picks = await page.evaluate(() => {
    const list = []
    for (let i = 0; i < 400; i++) {
      const x = 200 + (i * 37) % 1200, y = 150 + (i * 53) % 700, began = performance.now()
      window.lab.viewport.pick(x, y)
      list.push(performance.now() - began)
    }
    return window.summary(list)
  })
  log(`picking: median ${picks.median.toFixed(2)} ms, longest ${picks.max.toFixed(2)} ms`)
  check('picking: under 2 ms', picks.p90 < 2, picks)

  await back()
  // Runs in the page: moves so many walls, or everything, step by step
  const drag = async (count) => {
    const { move } = await import('/src/designer/core/commands.ts')
    const { doc } = window.lab.model
    const shapes = doc.world.objects.flatMap(o => o.type === 'group' ? o.children : [o])
    const refs = (count ? shapes.filter(o => o.type === 'wall').slice(40, 40 + count) : shapes)
      .map(o => `object:${o.id}`)
    doc.select(refs)
    await new Promise(done => requestAnimationFrame(done))
    window.times.splice(0)
    window.compiled = []
    const gesture = doc.begin('Move')
    for (let i = 1; i <= 40; i++) {
      const began = performance.now()
      gesture.update(draft => move(draft, refs, [i * 0.25, 0, i * 0.1]))
      window.compiled.push(performance.now() - began)
      await new Promise(done => requestAnimationFrame(done))
      await new Promise(done => setTimeout(done, 4))
    }
    // Between them are the frames that only wait for the next step
    window.times = window.times.filter(t => t > 0.05)
    gesture.commit()
  }
  for (const [what, count, limit] of [['a wall', 1, 6], ['forty walls', 40, 12], ['everything', 0, 20]]) {
    await page.evaluate(drag, count)
    const compiled = await page.evaluate(() => window.summary(window.compiled))
    log(`compiling: median ${compiled.median.toFixed(2)} ms a step`)
    await report(`dragging ${what}`, limit)
    await shot(`dragged-${count || 'all'}`)
    await page.evaluate(() => { window.lab.model.doc.undo(); window.lab.model.doc.select([]) })
    await page.sleep(100)
  }

  // From the listeners of the window: before those of the canvas and after them
  await page.evaluate(() => {
    let began = 0
    window.events = []
    window.addEventListener('pointermove', () => { began = performance.now() }, { capture: true })
    window.addEventListener('pointermove', () => window.events.push(performance.now() - began))
  })
  for (const tool of ['wall', 'panel', 'zone', 'spawn', 'measure']) {
    await page.evaluate((tool) => { window.lab.set({ tool }) }, tool)
    await page.move({ x: 500, y: 400 })
    await page.evaluate(() => window.events.splice(0))
    await page.move({ x: 1000, y: 600 }, { steps: 30, delay: 14 })
    const event = await page.evaluate(() => window.summary(window.events.splice(0)))
    log(`the ${tool} tool: median ${event.median.toFixed(2)} ms a move, longest ${event.max.toFixed(2)} ms`)
    check(`the ${tool} tool: under 5 ms a move`, event.n > 5 && event.median < 5, event)
  }
  await page.evaluate(() => window.lab.set({ tool: 'select' }))
  await page.evaluate(() => { window.times.splice(0); window.lab.set({ shading: 'stimulus' }) })
  await page.sleep(300)
  await report('the first frames of the stimulus')
  await page.drag({ x: 800, y: 500 }, { x: 1100, y: 560 }, { button: 'right', steps: 60, delay: 14 })
  await report('turning in the stimulus', 6)
  await shot('stimulus')
}

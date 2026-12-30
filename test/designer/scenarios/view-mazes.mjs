// The look for building on every kind of maze the designer makes, each with its defaults, seen first as
// anyone sees it first and then from the other side. Look at the pictures: into every corridor one
// should see, and nothing should be drawn twice, torn or missing. What a script can see it checks: names
// lie on the plate and never on each other.
const NAMES = () => {
  const { width, height } = document.querySelector('#view').getBoundingClientRect()
  const boxes = [...document.querySelectorAll('.vp-item')].filter(item => !item.querySelector('.vp-axis'))
    .map((item) => {
    const box = item.getBBox(), at = item.transform.baseVal.consolidate().matrix, y = at.f
    return { text: item.textContent, x0: at.e + box.x, x1: at.e + box.x + box.width, y0: y - 6, y1: y + 6 }
  })
  const over = boxes.flatMap(
    (a, i) => boxes.slice(i + 1).filter(
      b => a.x0 < b.x1 - 1 && b.x0 < a.x1 - 1 && a.y0 < b.y1 - 1 && b.y0 < a.y1 - 1,
    ).map(b => [a.text, b.text]),
  )
  const out = boxes.filter(b => b.x0 < 71 || b.x1 > width - 15 || b.y0 < 15 || b.y1 > height - 15)
    .map(b => b.text)
  return { count: boxes.length, over, out }
}

export const options = { size: '1600x1000' }

export default async ({ page, shot, check }) => {
  await page.goto('/test/designer/pages/viewport.html?maze=tMaze')
  await page.waitFor(() => document.body.dataset.ready === '1', { timeout: 20000 })
  const mazes = await page.evaluate(
    async () => (await import('/src/designer/generators/index.ts')).GENERATORS.map(({ id }) => id),
  )
  const wrong = []
  const written = async (name) => {
    const { over, out } = await page.evaluate(NAMES)
    if (over.length || out.length) wrong.push({ name, over, out })
  }
  for (const maze of mazes) {
    const objects = await page.evaluate(async (id) => {
      const {
        generateExperiment, generatorById, generatedAssets,
      } = await import('/src/designer/generators/index.ts')
      window.lab.model.create(generateExperiment(id))
      for (const { path, bytes } of generatedAssets(generatorById(id).build({}))) {
        window.lab.model.assets.add(path, { bytes, type: 'image/png' })
      }
      return window.lab.model.scene.ir?.world.primitives.length ?? 0
    }, maze)
    check(`${maze} has something to draw`, objects > 0, objects)
    await page.sleep(80)
    await shot(maze)
    await written(maze)
    await page.drag({ x: 800, y: 480 }, { x: 1240, y: 520 }, { button: 'right', steps: 12 })
    await shot(`${maze}-from-behind`)
    await written(`${maze} from behind`)
  }
  check('names lie on the plate and never on each other', wrong.length === 0, wrong)
}

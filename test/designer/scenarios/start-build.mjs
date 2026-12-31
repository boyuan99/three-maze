// Building mazes from their lengths: on the start screen, in the dialog of the editor as another world,
// and changing one that was made before. What the form says must be what stands in the file, and what
// the link of the start screen promises must come into view.
export const options = { size: '1440x900' }

export default async ({ page, shot, check }) => {
  const number = async (label, value) => {
    await page.click(`[role=spinbutton][aria-label="${label}"]`)
    await page.press('Control+a')
    await page.type(String(value))
    await page.press('Enter')
  }
  const text = async () => {
    await page.press('Alt+3')
    await page.waitFor('.text__area')
    return page.evaluate(() => JSON.parse(document.querySelector('.text__area').value))
  }
  const command = async (words) => {
    await page.press('Control+k')
    await page.waitFor('.palette')
    await page.type(words)
    await page.press('Enter')
  }
  const plan = selector => page.text(`${selector} .plan`)

  // What is held with the mouse goes back with Escape, which closes nothing meanwhile
  await page.goto('/designer')
  await page.click('.maze>>text=Linear track')
  await page.waitFor('.segment__grip')
  const stretches = () => page.evaluate(() => [...document.querySelectorAll('.segment input')].map(input => input.value))
  const [first, ...others] = await stretches(), grip = await page.point('.segment__grip')
  await page.drag(grip, { x: grip.x, y: grip.y + 64 }, { steps: 16, hold: true })
  const pulled = await stretches()
  check('a stretch follows its grip over two others', pulled[2] === first && pulled[0] === others[0], pulled)
  await page.press('Escape')
  await page.release()
  check('Escape puts it back where it was', (await stretches()).join() === [first, ...others].join() && (await page.count('.panel__form')) === 1, await stretches())
  await page.press('Escape')
  await page.click('.maze>>text=Grid maze')
  await page.waitFor('.grid')
  /** The rows of the maze, an open cell as a dot. */
  const cells = () => page.evaluate(() => {
    const all = [...document.querySelectorAll('.cell')].map(cell => cell.classList.contains('is-open') ? '.' : '#').join('')
    return all.match(new RegExp(`.{${document.querySelector('[aria-label="Columns"]').textContent}}`, 'g'))
  })
  const before = await cells(), was = before.join(), from = await page.point('.grid', { at: [0.02, 0.02] }), to = await page.point('.grid', { at: [0.98, 0.02] })
  await page.drag(from, to, { steps: 10, hold: true })
  const drawn = await cells()
  await page.press('Escape')
  await page.release()
  check('and so does a stroke over the cells of a maze', drawn.join() !== was && (await cells()).join() === was && (await page.count('.grid')) === 1, [before, drawn])
  const columns = await page.point('[aria-label="Columns"]'), wide = before[0].length
  await page.drag(columns, { x: columns.x - 24, y: columns.y }, { steps: 8, hold: true })
  const cut = await cells()
  await page.move({ x: columns.x + 24, y: columns.y }, { steps: 8, modifiers: ['leftButtonDown'] })
  const back = await cells()
  check('columns that are cut off on the way come back with their cells', cut[0].length < wide && back.map(row => row.slice(0, wide)).join() === was, [cut, back])
  await page.press('Escape')
  await page.release()
  check('and Escape gives the maze back', back[0].length > wide && (await cells()).join() === was, [before, await cells()])

  await page.goto('/designer')
  await page.waitFor('.maze')
  await page.waitFor('.start__lead .link')
  for (const way of ['.start__lead .link', '.chapter.is-build .chapter__title']) {
    await page.evaluate(() => { document.querySelector('.start__page').scrollTop = 0 })
    await page.click(way)
    await page.waitFor(() => {
      const { top, bottom } = document.querySelector('.maze').getBoundingClientRect(), title = document.querySelector('.chapter.is-build').getBoundingClientRect()
      return title.top < innerHeight / 2 && top >= title.bottom && bottom < innerHeight
    }, { what: `the mazes under their title, after a press on ${way}` })
  }
  const read = await page.evaluate(() => [...document.querySelectorAll('.maze [aria-label]')].filter(e => !e.closest('[aria-hidden="true"]')).map(e => e.getAttribute('aria-label')))
  check('who hears the page is told no other size than the one that stands there', read.length === 0, read)
  await page.click('.maze>>text=Radial')
  await page.waitFor('.panel__form')
  await number('Hub', 10)
  check('a hub that is too small says so at its field', (await page.text('.field__message'))?.includes('do not fit'), await page.text('.field__message'))
  await number('Corridor width', 9000)
  check('a number beyond the limits is kept and says what is used', (await page.evaluate(() => [...document.querySelectorAll('.field__message')].map(m => m.textContent).join()))
    .includes('must be 2 to 100 cm; 100 cm is used'), await page.text('.field__message'))
  await number('Corridor width', 10)
  await number('Arms', 5)
  await number('Arm length', 55)
  check('the plan follows', (await plan('.panel')).includes('55 cm'), await plan('.panel'))
  await shot('form')
  await page.click('.panel__open')
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  let file = await text()
  check('five arms with their zones and the task', Object.keys(file.worlds.maze.zones).length === 5 && Object.keys(file.task.variables).length === 5)

  await page.press('Alt+1')
  await page.waitFor('.plate__canvas')
  await command('Add a world from a maze')
  await page.waitFor('.maker__form')
  await page.click('.choice>>text=T-maze')
  await number('Stem length', 70)
  // A quarter of a second of dragging: the plan must keep up
  const at = await page.evaluate(() => { const r = document.querySelector('[role=spinbutton][aria-label="Arm length"]').getBoundingClientRect(); return { x: r.right - 12, y: r.top + 11 } })
  await page.drag(at, { x: at.x + 40, y: at.y }, { steps: 20 })
  const arms = await page.evaluate(() => Number(document.querySelector('[role=spinbutton][aria-label="Arm length"]').textContent))
  check('dragging changes the length and the plan', arms > 40 && (await plan('.maker')).includes(`${arms} cm`), arms)
  await shot('world')
  await page.click('.maker__looks .word>>text=From outside')
  await page.waitFor('.maze3d canvas')
  await page.sleep(600)
  await shot('outside')
  await page.click('.dialog__foot .button.is-primary')
  file = await text()
  check('the experiment has two worlds and keeps its task', Object.keys(file.worlds).join() === 'maze,tMaze' && Object.keys(file.task.variables).length === 5, Object.keys(file.worlds))
  const wall = file.worlds.tMaze.objects.find(o => o.id === 'stem').children[0]
  check('the stem is 70 cm long', Math.abs(wall.from[1] - wall.to[1]) === 69, wall)

  await page.press('Alt+1')
  await page.waitFor('.plate__canvas')
  await command('Change the maze')
  await page.waitFor('.maker__form')
  await number('Corridor width', 8)
  await page.press('Control+Enter')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the dialog to close' })
  file = await text()
  check('the maze was changed', file.worlds.tMaze.zones.goalLeft.size[2] === 8, file.worlds.tMaze.zones)
  await page.press('Control+z')
  await page.sleep(200)
  file = await text()
  check('one undo takes the change back', file.worlds.tMaze.zones.goalLeft.size[2] === 10, file.worlds.tMaze.zones)

  // Another experiment with the keyboard alone. What was looked for in this one is not looked for there
  await page.press('Alt+1')
  await page.press('Control+f')
  await page.type('goal')
  const here = () => page.evaluate(() => document.activeElement.textContent)
  await page.press('Control+n')
  await page.waitFor('.maker .maze')
  const outside = await page.evaluate(() => {
    const { bottom } = document.querySelector('.maker__plates').getBoundingClientRect()
    return [...document.querySelectorAll('.maker .maze')].filter(maze => maze.getBoundingClientRect().bottom > bottom).map(maze => maze.textContent)
  })
  check('all mazes are in view, and the empty world is at the foot', !outside.length && (await page.text('.dialog__foot')).includes('Empty world'), outside)
  for (const key of ['Tab', 'Tab', 'ArrowDown', 'ArrowRight']) await page.press(key)
  check('the arrow keys go from maze to maze', (await here()).startsWith('Figure-eight maze') && await page.count('.maker__form') === 0, await here())
  await page.press('Enter')
  await page.waitFor('.maker__form')
  check('Enter leads to the numbers of one, and the keys are at it in the list', (await here()) === 'Figure-eight maze', await here())
  await page.press('Control+Enter')
  await page.click('.dialog__foot .button>>text=Do not save')
  await page.waitFor('[data-key="object:floor"], [data-key="object:floors"]', { what: 'the things of the new maze in the list' })
}

// A file that is not an experiment yet is read and mended as text, one that is none at all is only
// shown, and the list of problems leads to the places and repairs them, one by one and at once.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const options = { size: '1440x900', files: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02') }

export default async ({ page, shot, check }) => {
  await page.goto('/designer')
  await page.waitFor('.start')
  // Mazes in plain colours: their images would have to lie beside the files
  await page.evaluate(async () => {
    const { generateExperiment } = await import('/src/designer/generators/index.ts')
    const { formatExperiment } = await import('/src/experiment/index.ts')
    const plain = generateExperiment('tMaze')
    for (const [id, material] of Object.entries(plain.worlds.maze.materials)) plain.worlds.maze.materials[id] = { color: material.color ?? '#707070' }
    delete plain.worlds.maze.textures
    window.plain = plain
    window.print = formatExperiment
  })
  const write = async (name, make) => fs.writeFileSync(path.join(page.filesDir, name), await page.evaluate(make))
  // A key misspelt, a colour by its name, and a comma that is missing
  await write('broken.experiment.json', () => {
    return window.print(window.plain).replace('"height": 10,', '"hight": 10,').replace('#adadad', 'grey').replace('"fall": "none",', '"fall": "none"')
  })
  // Two spawn points and a panel in the wrong place, a wall that is there twice, three unused materials
  await write('checked.experiment.json', () => {
    const file = structuredClone(window.plain), world = file.worlds.maze, stem = world.objects.find(o => o.id === 'stem').children
    world.spawns.besideTheWall = { position: [4.8, 0, 50] }
    world.spawns.high = { position: [0, 3, 40] }
    stem.push({ ...structuredClone(stem[0]), id: 'stemLeftAgain' })
    world.objects.push({ type: 'plane', id: 'poster', size: [8, 8], position: [0, 5, -5] })
    for (let i = 1; i <= 3; i++) world.materials[`unused${i}`] = { color: '#808080' }
    return window.print(file)
  })

  page.answerDialog('broken.experiment.json')
  await page.press('Control+o')
  await page.waitFor('.text__area', { timeout: 10000 })
  await page.waitFor('.notice.is-bad')
  await shot('broken')
  await page.resize(960, 600)
  const remark = await page.evaluate(() => {
    const words = document.querySelector('.notice__words'), last = document.querySelector('.notice__does').getBoundingClientRect()
    return { share: words.clientWidth / words.scrollWidth, ends: last.right <= document.querySelector('.text').getBoundingClientRect().right }
  })
  check('in the smallest window what is wrong can be read, and what to do about it', remark.share > 0.8 && remark.ends, remark)
  await shot('broken-small')
  await page.resize(1440, 900)
  for (let i = 0; i < 5 && await page.count('.notice.is-bad'); i++) {
    await page.click('.notice.is-bad .link')
    await page.sleep(350)
  }
  check('its slips are mended one after the other', (await page.count('.notice.is-bad')) === 0, await page.text('.notice'))
  await page.press('Control+End')
  await page.type(',')
  await page.waitFor('.notice.is-bad')
  await page.click('.notice.is-bad .notice__quiet>>text=Back to the readable version')
  await page.waitFor(() => !document.querySelector('.notice.is-bad'), { what: 'the last version that could be read' })
  await page.press('Alt+1')
  await page.waitFor('.plate__canvas')
  check('and the maze is there to see', (await page.text('.checks'))?.includes('No problems'), await page.text('.checks'))

  // Somebody else's file, and an experiment with the mark that Notepad writes
  await write('settings.json', () => '{ "name": "app", "version": "0.3.0", "scripts": { "dev": "vite" } }\n')
  await write('notepad.experiment.json', () => `\ufeff${window.print(window.plain)}`)
  page.answerDialog('settings.json')
  await page.press('Control+o')
  await page.waitFor('.dialog')
  await page.click('.dialog__foot .button>>text=Do not save')
  await page.waitFor(() => document.querySelector('.sheet__name')?.textContent.includes('Not an experiment'), { what: 'what the file is' })
  check('nobody is led to repair it', (await page.count('.remark')) === 0 && (await page.count('.notice.is-bad .link')) === 0)
  await shot('foreign')

  // Opened in place of a text that is on the page: the first slip comes into view, wherever it is
  await write('late.experiment.json', () => window.print(window.plain).replace('"initialWorld"', '"initalWorld"'))
  page.answerDialog('late.experiment.json')
  await page.click('.sheet__leave .button>>text=Open another file')
  await page.waitFor(() => {
    const line = document.querySelector('.gutter__row.is-here'), frame = document.querySelector('.text__window').getBoundingClientRect()
    if (!line?.querySelector('.gutter__mark')) return false
    const { top, bottom } = line.getBoundingClientRect()
    return Number(line.querySelector('.gutter__number').textContent) > 50 && top > frame.top && bottom < frame.bottom
  }, { what: 'the line with the slip, in view and with the caret in it' })
  check('the unknown key is marked, not its value', (await page.text('.is-wrong')) === '"initalWorld"', await page.text('.is-wrong'))
  await shot('late')
  page.answerDialog('settings.json')
  await page.press('Control+o')
  await page.waitFor(() => document.querySelector('.sheet__name')?.textContent.includes('Not an experiment'), { what: 'the other file again' })
  check('another file begins at its top', (await page.evaluate(() => document.querySelector('.text__window').scrollTop)) === 0)
  page.answerDialog('notepad.experiment.json')
  await page.click('.sheet__leave .button>>text=Open another file')
  await page.waitFor('.plate__canvas')
  check('the mark is no part of it', (await page.count('.file__unsaved')) === 0)

  page.answerDialog('checked.experiment.json')
  await page.press('Control+o')
  await page.waitFor(() => document.querySelector('.file__name')?.textContent === 'checked', { what: 'the other file' })
  await page.press('Control+3')
  await page.waitFor('.problem')
  await page.waitFor(() => document.querySelectorAll('.problem').length > 5, { what: 'all checks' })
  const count = await page.count('.problem')
  await shot('problems')
  await page.evaluate(() => document.querySelector('.problems__list').focus())
  await page.press('ArrowDown')
  await page.press('Enter')
  await page.sleep(200)
  check('Enter shows the thing', (await page.count('.problem.is-selected')) >= 1)
  await page.press('Shift+Enter')
  await page.waitFor(n => document.querySelectorAll('.problem').length < n, { args: [count], what: 'one problem less' })
  await page.click('.problems__all')
  await page.waitFor(() => !document.querySelector('.problem .is-error') && !document.querySelector('.problem .is-warning'), { what: 'no errors or warnings' })
  // Three materials and two spawn points that nothing uses: somebody may have made them for later
  check('what needs a decision is left', (await page.count('.problem')) === 5, await page.count('.problem'))
  await page.press('Control+z')
  await page.waitFor(() => !!document.querySelector('.problem .is-warning, .problem .is-error'), { what: 'the repairs to be undone in one step' })

  // A remark about something that cannot be selected leads to its place in the text like any other
  await write('idle.experiment.json', () => {
    const file = structuredClone(window.plain)
    file.task.variables.idle = { initial: 0 }
    return window.print(file)
  })
  page.answerDialog('idle.experiment.json')
  await page.press('Control+o')
  await page.waitFor('.dialog')
  await page.click('.dialog__foot .button>>text=Do not save')
  await page.waitFor(() => document.querySelector('.file__name')?.textContent === 'idle', { what: 'the file with the idle variable' })
  await page.press('Alt+3')
  await page.waitFor('.remark')
  await page.click('.remark__go>>text=Nothing sets or reads the variable "idle"')
  await page.sleep(200)
  const there = await page.evaluate(() => document.querySelector('.gutter__row.is-here .gutter__mark')?.getAttribute('aria-label') ?? '')
  check('a remark about a variable leads to it', there.includes('"idle"'), there)

  // A broken maze of the old format does not become an experiment: it is only shown, and a message says why
  const old = JSON.stringify({ name: 'Old', objects: [{ type: 'cube' }] })
  fs.writeFileSync(path.join(page.filesDir, 'old.json'), old)
  page.answerDialog('old.json')
  await page.press('Control+o')
  await page.waitFor(() => /cannot be brought over: \S/.test(document.querySelector('.messages')?.textContent), { what: 'the reason why the old maze is not taken over' })
  const shown = await page.evaluate(() => document.querySelector('.text__area').value)
  check('a broken maze of the old format is shown as it is', shown === old, shown)
}

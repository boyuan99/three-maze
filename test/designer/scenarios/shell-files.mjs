// Opening, changing, saving, exporting and closing in the shell, on real files: what is asked before
// something is lost, what is said and where, and what is on disk afterwards.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02')
export const options = { size: '1440x900', files: MAZE }

export default async ({ page, shot, check }) => {
  const at = (...parts) => path.join(page.filesDir, ...parts)
  const read = file => JSON.parse(fs.readFileSync(at(file), 'utf8'))
  const says = words => page.waitFor(text => [...document.querySelectorAll('.message')].some(m => m.textContent.includes(text)), { args: [words], what: `the message "${words}"` })
  const command = async (words) => {
    await page.press('Control+k')
    await page.waitFor('.palette')
    await page.type(words)
    await page.press('Enter')
  }
  await page.goto('/designer')
  await page.waitFor('.designer')

  page.answerDialog('Hallway02.experiment.json')
  await page.press('Control+o')
  await page.waitFor('.plate__canvas')
  check('the file is open', (await page.text('.file'))?.startsWith('Hallway02'), await page.text('.file'))
  check('nothing is unsaved', (await page.count('.file__unsaved')) === 0)

  const need = async (words) => {
    await page.press('Control+k')
    await page.waitFor('.palette')
    await page.type(words)
    const line = await page.text('.line.is-off')
    await page.press('Escape')
    return line
  }
  const needs = [await need('mirror'), await need('align left'), await need('remove this world')]
  check('a command that does not apply says what it waits for', ['something first', 'two things first', 'one world only'].every((words, i) => needs[i]?.includes(words)), needs)

  await page.press('Control+a')
  await page.press('Control+d')
  await page.waitFor('.file__unsaved')
  const before = read('Hallway02.experiment.json')
  await page.press('Control+s')
  await says('Saved')
  const after = read('Hallway02.experiment.json')
  const count = file => Object.values(file.worlds)[0].objects.length
  check('the copies are in the file', count(after) === 2 * count(before), [count(before), count(after)])
  check('a sidecar lies beside it', fs.existsSync(at('Hallway02.designer.json')))

  // Changed by another program meanwhile
  fs.appendFileSync(at('Hallway02.experiment.json'), '\n')
  await page.press('Control+z')
  await page.waitFor('.file__unsaved')
  await page.press('Control+s')
  await page.waitFor('.dialog')
  await page.sleep(300)
  const said = await page.evaluate(() => [...document.querySelectorAll('.message')].map(message => message.textContent.trim()))
  check('nobody says "Saved" beside the question', !said.includes('Saved'), said)
  await shot('conflict')
  page.answerDialog('kept/other name.experiment.json')
  await page.click('.dialog__foot .button.is-primary')
  await says('Saved')
  const assets = Object.values(Object.values(after.worlds)[0].textures ?? {}).map(t => t.image)
  check('saved under another name, with its images', fs.existsSync(at('kept', 'other name.experiment.json')) && assets.every(a => fs.existsSync(at('kept', a))), assets)
  check('the name in the bar follows', (await page.text('.file'))?.startsWith('other name'), await page.text('.file'))

  // A name longer than its place pushes nothing out, and messages leave the foot of the plate free
  page.answerDialog('kept/实验 delayed alternation with two contexts and a long delay (3).experiment.json')
  await page.press('Control+Shift+s')
  await page.waitFor(() => document.querySelector('.file__name')?.textContent.includes('two contexts'), { what: 'the long name' })
  const box = selector => page.evaluate((s) => { const { left, right, top, bottom } = document.querySelector(s).getBoundingClientRect(); return { left, right, top, bottom } }, selector)
  const redo = await box('.bar__file > :last-child'), tabs = await box('.workspace')
  check('undo and redo stand before the workspaces', redo.right <= tabs.left, [redo.right, tabs.left])
  check('the name is cut', await page.evaluate(() => { const name = document.querySelector('.file__name'); return name.scrollWidth > name.clientWidth }))
  await page.waitFor('.message')
  const message = await box('.messages'), tray = await box('.tray')
  check('a message stands above the tray', message.bottom <= tray.top, [message.bottom, tray.top])
  await shot('long-name')

  // "Undo" in a message is about the step it came with
  const things = () => page.evaluate(() => document.querySelectorAll('.entry').length)
  const all = await things()
  await page.press('Control+a')
  await command('Mirror a copy to the other')
  await says('mirrored')
  const mirrored = await things()
  await page.press('Control+d')
  await page.waitFor(() => ![...document.querySelectorAll('.message')].some(m => m.textContent.includes('mirrored')), { what: 'the message to go with the next step' })
  await page.press('Control+z')
  await page.press('Control+z')
  check('both steps are taken back', mirrored > all && (await things()) === all, [all, mirrored, await things()])

  page.answerDialog(null)
  await command('Export for an older program')
  await page.answered()
  check('a cancelled export writes nothing and says nothing', (await page.count('.dialog')) === 0 && !fs.existsSync(at('exported')))
  page.answerDialog('exported')
  fs.mkdirSync(at('exported'), { recursive: true })
  await command('Export for an older program')
  await says('Exported to')
  const [folder] = fs.readdirSync(at('exported'))
  check('a v0 maze with its images', fs.existsSync(at('exported', folder, `${folder}.json`)), folder)
  await page.waitFor('.dialog')
  check('and what an older program does otherwise is said', (await page.text('.dialog')).includes('under its public/mazes'))
  await page.press('Escape')

  page.answerDialog('plan.svg')
  await command('Export the plan')
  await says('Drawing saved')
  check('the drawing is an SVG', fs.readFileSync(at('plan.svg'), 'utf8').startsWith('<svg'))

  // Closing with changes asks; the draft is gone once they are given up
  await page.press('Control+a')
  await page.press('Control+d')
  await page.waitFor('.file__unsaved')
  await command('Close the experiment')
  await page.waitFor('.dialog')
  await shot('unsaved')
  await page.press('Escape')
  check('Escape stays', (await page.count('.plate__canvas')) === 1)
  await command('Close the experiment')
  await page.waitFor('.dialog')
  await page.click('.dialog__foot .button>>text=Do not save')
  await page.waitFor(() => !document.querySelector('.plate__canvas'), { what: 'the start screen' })
  await shot('start')
}

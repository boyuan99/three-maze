// What the list and the sheets do with names of sixty letters, a dozen worlds, things of a millimetre
// and of five metres, and lengths written in metres: no figure may be cut to another one, no reason cut
// off, nothing small rounded to nothing, and the name of a thing stands at the same height on each sheet.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builder } from './_hands.mjs'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1440x900', files: MAZE, timeout: '90' }

const NAME = 'extremes.experiment.json'
const LONG = 'aNameThatSomebodyTypedToSayExactlyWhatThisIsAndWhereItStands'
const START = { start: { position: [0, 0, 45] } }
const FILE = {
  format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' },
  worlds: {
    [LONG]: {
      fall: 'none', spawns: { ...START, [`s${LONG}`]: { position: [20, 0, 45], heading: 90 } },
      objects: [
        { type: 'box', id: 'floor', size: [500, 1, 120], position: [0, -0.5, 0], material: `m${LONG}` },
        { type: 'group', id: `g${LONG}`, children: [{ type: 'wall', id: `w${LONG}`, from: [0, -60], to: [0, 62.5], height: 15 }] },
        { type: 'box', id: 'crumb', size: [0.1, 0.1, 0.1], position: [40, 0.05, 0] },
        { type: 'wall', id: 'sheet', from: [-100, 20], to: [-58.75, 20], height: 12.5, thickness: 0.5 }
      ],
      materials: { [`m${LONG}`]: { color: '#777777' } }, zones: { [`z${LONG}`]: { position: [60, 5, 0], size: [10.5, 10, 20] } }
    },
    ...Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`world${i + 2}`, { objects: [], spawns: START, fall: 'none' }]))
  },
  initialWorld: LONG
}

export default async ({ page, shot, check }) => {
  fs.writeFileSync(path.join(page.filesDir, NAME), JSON.stringify(FILE))
  const b = builder(page, NAME)
  const list = '.lines__box[role="tree"]', worlds = '.worlds .lines__box'
  await page.goto('/designer')
  await page.waitFor('.designer', { timeout: 20000 })
  page.answerDialog(NAME)
  await page.press('Control+o')
  await page.waitFor('[data-key="object:floor"]', { timeout: 15000 })

  /** Figures whose text is wider than its place, wherever that is. */
  const cut = within => page.evaluate(within => [...document.querySelectorAll(`${within} .entry__figure`)].flatMap((figure) => {
    const text = document.createRange()
    text.selectNodeContents(figure)
    return text.getBoundingClientRect().width > figure.getBoundingClientRect().width + 0.02 ? [figure.textContent] : []
  }), within)
  check('no figure of the list is cut', (await cut('.page__contents')).length === 0, await cut('.page__contents'))
  check('they are the lengths of the file', (await page.text(`[data-key="object:w${LONG}"]`)) === null || /122\.5$/.test(await page.text(`[data-key="object:w${LONG}"]`)), await page.text(`[data-key="object:w${LONG}"]`))
  await shot('names')
  await b.line(`object:g${LONG}`, { at: [0.2, 0.5] })
  check('nor on the sheet of a group', (await cut('.page__sheet')).length === 0, await cut('.page__sheet'))

  // The name stands where it stood when another thing is chosen
  const heights = {}
  for (const ref of ['object:floor', 'object:crumb', 'object:sheet', 'spawn:start', `zone:z${LONG}`, `material:m${LONG}`]) {
    await b.line(ref, { at: [0.2, 0.5] })
    await page.sleep(120)
    heights[ref] = await page.evaluate(() => Math.round(document.querySelector('.page__sheet .name__text, .page__sheet h1 .head__name').getBoundingClientRect().top))
  }
  await page.click({ x: 760, y: 90 })
  await page.sleep(120)
  heights.world = await page.evaluate(() => Math.round(document.querySelector('.page__sheet .name__text').getBoundingClientRect().top))
  check('every sheet has its name at the same height', new Set(Object.values(heights)).size === 1, heights)

  // Something of a millimetre in a hall of five metres is marked on the small plan beside its name
  await b.line('object:crumb')
  await page.sleep(100)
  const dot = await page.evaluate(() => { const e = document.querySelector('.key-plan .is-dot'); return e && Number.parseFloat(getComputedStyle(e).strokeWidth) })
  check('the crumb is seen on the plan', dot >= 4, dot)
  await b.command('Write lengths in metres')
  await page.waitFor(() => document.querySelector('.page__sheet .number__unit')?.textContent.trim() === 'm', { what: 'metres' })
  const drawn = () => page.evaluate(() => [...document.querySelectorAll('.page__sheet .drawing text')].map(e => e.textContent).filter(text => /\d/.test(text)))
  check('its drawing says a millimetre, not nothing', (await drawn()).every(text => text === '0.001'), await drawn())
  await b.line('object:sheet')
  await page.sleep(100)
  check('and a wall half a centimetre thick', JSON.stringify(await drawn()) === '["0.4125","0.125","0.005"]', await drawn())
  const figure = await page.text('[data-key="object:crumb"] .entry__figure')
  check('and so does its line in the list', figure === '0.001\u00d70.001\u00d70.001', figure)
  await shot('metres')

  // A name that is taken: why stands under the line, also under the last one of a list that scrolls
  const refuse = async (what, box, line, name) => {
    await page.evaluate(box => { document.querySelector(box).scrollTop = 1e6 }, box)
    await page.sleep(100)
    await page.click(line, { count: 2, at: [0.2, 0.5] })
    await page.waitFor(`${box} .text-input input`)
    await page.press('Control+a')
    await page.type(name)
    await page.press('Enter')
    await page.waitFor(`${box} [role="alert"]`)
    const seen = await page.evaluate((box) => {
      const reason = document.querySelector(`${box} [role="alert"]`), r = reason.getBoundingClientRect()
      return [3, r.height / 2, r.height - 3].every(y => document.elementFromPoint(r.left + 8, r.top + y) === reason)
    }, box)
    check(`${what}: the reason can be read`, seen, await page.text(`${box} [role="alert"]`))
    await shot(what)
    await page.press('Escape')
  }
  await refuse('last-world', worlds, '.worlds__one>>text=world12', 'world5')
  await page.press('Control+PageDown') // the presses on its name went into that world; after the last comes the first
  await page.waitFor('[data-key="object:floor"]')
  await page.resize(1440, 560)
  await refuse('last-line', list, `[data-key="material:m${LONG}"] .entry__name`, '7th')
}

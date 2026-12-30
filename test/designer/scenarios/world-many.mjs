// The contents list with a thousand objects: only the lines in view are on the page, finding and
// selecting take all of them, and a drag to the edge scrolls until the place one wants comes along.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MAZE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway04')
export const options = { size: '1440x900', files: MAZE }

const NAME = 'thousand.experiment.json'
const box = (id, x, z) => ({ type: 'box', id, size: [2, 4, 2], position: [x, 2, z] })
const FILE = {
  format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' },
  worlds: {
    field: {
      fall: 'none',
      objects: [
        { type: 'box', id: 'floor', size: [200, 1, 200], position: [0, -0.5, 0] },
        { type: 'group', id: 'near', children: Array.from({ length: 10 }, (_, i) => box(`near${i}`, 4 * i, 90)) },
        { type: 'group', id: 'far', children: Array.from({ length: 300 }, (_, i) => box(`far${i}`, 4 * (i % 40) - 80, -90 + 4 * Math.floor(i / 40))) },
        ...Array.from({ length: 700 }, (_, i) => box(`post${i}`, 4 * (i % 40) - 80, 4 * Math.floor(i / 40) - 40)),
      ],
      spawns: { start: { position: [0, 0, 80] } },
    },
  },
  initialWorld: 'field',
}

export default async ({ page, shot, check }) => {
  fs.writeFileSync(path.join(page.filesDir, NAME), JSON.stringify(FILE))
  const chosen = () => page.text('.sheet .head__name')
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8')).worlds.field.objects
  }
  await page.goto('/designer')
  await page.waitFor('.designer', { timeout: 20000 })
  page.answerDialog(NAME)
  await page.press('Control+o')
  await page.waitFor('[data-key="object:near"]', { timeout: 15000 })
  await shot('begin')
  check('a long group starts folded', (await page.count('[data-key="object:far0"]')) === 0)
  check('only what is in view is on the page', (await page.count('.contents__line')) < 70, await page.count('.contents__line'))
  await page.wheel({ x: 90, y: 500 }, 6000)
  await page.waitFor('[data-key="object:post250"]')
  check('also after scrolling', (await page.count('.contents__line')) < 70, await page.count('.contents__line'))

  await page.press('Control+f')
  await page.type('post')
  await page.press('ArrowDown')
  await page.press('Control+a')
  await page.waitFor(() => document.querySelector('.sheet .head__name')?.textContent.includes('700'), { what: '700 selected things' })
  await shot('found-and-selected')
  await page.click('.sheet [role="spinbutton"][aria-label="Height"]')
  await page.type('7')
  await page.press('Enter')
  check('one height for 700', (await saved()).filter(node => node.type === 'box' && node.size[1] === 7).length === 700)
  await page.press('Control+f')
  await page.press('Escape')

  // From the top of the list to its end: the pointer waits at the edge while the list goes by
  await page.wheel({ x: 90, y: 500 }, -100000)
  await page.waitFor('[data-key="object:floor"]')
  const from = await page.point('[data-key="object:floor"]')
  const edge = await page.evaluate(() => { const r = document.querySelector('.lines__box').getBoundingClientRect(); return r.bottom })
  await page.drag({ x: 90, y: from.y }, { x: 90, y: edge - 4 }, { hold: true })
  await page.waitFor('[data-key="object:post60"]', { timeout: 15000 })
  await shot('scrolling-by')
  // Away from the edge the list stands still, and the line shows between which two it will go
  await page.move({ x: 90, y: 500 }, { steps: 6, buttons: 'left', modifiers: ['leftButtonDown'] })
  await page.waitFor(() => document.querySelector('.hand')?.style.top === '512px' && !!document.querySelector('.drop'), { what: 'the hand in the middle of the list' })
  const between = await page.evaluate(() => {
    const y = document.querySelector('.drop').getBoundingClientRect().top
    const at = height => document.elementsFromPoint(90, height).map(e => e.closest('[data-key]')?.dataset.key).find(Boolean).slice(7)
    return [at(y - 8), at(y + 8)]
  })
  await page.release()
  const ids = (await saved()).map(node => node.id)
  const now = ids.indexOf('floor')
  check('it stands where it was let go', ids[now - 1] === between[0] && ids[now + 1] === between[1], [between, ids.slice(now - 2, now + 3)])
  check('and is still selected', (await chosen()) === 'floor', await chosen())

  // A folded group one waits on opens
  await page.press('Control+f')
  await page.press('Escape')
  await page.wheel({ x: 90, y: 500 }, -100000)
  const post = await page.point('[data-key="object:near3"]'), far = await page.point('[data-key="object:far"]')
  await page.drag({ x: 90, y: post.y }, { x: 90, y: far.y }, { hold: true })
  await page.waitFor('[data-key="object:far0"]')
  await shot('opened-by-waiting')
  await page.press('Escape')
  await page.release()
  check('Escape puts it back', (await saved()).find(node => node.id === 'near').children.length === 10)
}

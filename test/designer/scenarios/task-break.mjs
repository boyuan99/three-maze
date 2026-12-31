// Everything a task is made of, renamed and taken away while it is in use: states, timers, variables,
// conditions, blocks, parameters. Another name breaks nothing; what goes along with a thing that is gone
// is said; and undo brings all of it back, to the last word of the drawing.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DESIGN = 't-maze-alternation'
const FOLDER = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'experiments', DESIGN)
export const options = { size: '1600x1000', files: FOLDER, timeout: 120 }

export default async ({ page, shot, check }) => {
  await page.goto(
    `/designer?open=${encodeURIComponent(`${page.filesDir.replaceAll('\\', '/')}/${DESIGN}.experiment.json`)}&workspace=task`
  )
  await page.waitFor('.graph .state', { timeout: 20000 })
  await page.waitFor('.trials__length')
  const seen = () => page.evaluate(() => {
    const text = el => el.textContent.replace(/\s+/g, ' ').trim()
    const all = selector => [...document.querySelectorAll(selector)]
    return {
      said: all('.message').map(text), checks: text(document.querySelector('.checks')), saved: !document.querySelector('.file__unsaved'),
      drawing: [
        ...all('.graph .state').map(el => `${el.dataset.state}: ${[...el.querySelectorAll('.does')].map(text).join(' | ')}`),
        ...all('.graph .flow').map(el => el.getAttribute('aria-label')),
      ].join('\n'),
    }
  })
  const start = await seen()
  check('there is nothing wrong at the start', start.checks === 'No problems', start.checks)
  const keys = (await page.evaluate(() => [...document.querySelectorAll('.contents [role="treeitem"][data-key]')].map(el => el.dataset.key)))
    .filter(key => !/^(event|section|trials)\b/.test(key))
  check('there is something of every kind', new Set(keys.map(key => key.split(':')[0])).size >= 6, keys)

  const undone = async (key, what) => {
    await page.press('Control+z')
    const back = await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the task as it was saved' }).then(seen, seen)
    check(`${key}: undo after ${what}`, back.drawing === start.drawing && back.saved, back.drawing)
  }
  for (const key of keys) {
    await page.click(`.contents [data-key="${key}"]`)
    await page.press('F2')
    await page.waitFor('.line__input input, input.line__input')
    await page.press('Control+a')
    await page.type('another')
    await page.press('Enter')
    await page.waitFor(kind => !!document.querySelector(`.contents [data-key="${kind}:another"]`), { args: [key.split(':')[0]], what: 'the new name' })
    await page.sleep(200)
    const renamed = await seen()
    check(`${key}: with another name all is as before`, renamed.checks === start.checks, renamed.checks)
    await undone(key, 'another name')

    await page.click(`.contents [data-key="${key}"]`)
    await page.press('Delete')
    await page.waitFor(key => !document.querySelector(`.contents [data-key="${key}"]`), { args: [key], what: `${key} gone` })
    if (key === 'state:judge' || key === 'variable:choice' || key === 'guard:correct') {
      await page.sleep(350)
      const gone = await seen()
      check(`${key}: what went with it is said`, gone.said.some(said => said.includes('removed')), gone.said)
      await shot(`without-${key.replace(':', '-')}`)
    }
    await undone(key, 'Delete')
  }
}

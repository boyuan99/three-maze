// Recent files and work that was never saved: they are listed on the start screen, opened, taken off
// the list, brought back and discarded, on real files.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const options = { size: '1280x800', files: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'mazes', 'Hallway02') }

export default async ({ page, shot, check }) => {
  // Not at the top: test/designer/run.mjs reads `options` in Node, where there is no Electron
  const { app } = await import('electron')
  const at = (...parts) => path.join(page.filesDir, ...parts)
  const opens = async () => { await page.waitFor('.plate__canvas', { timeout: 10000 }) }
  const close = async () => {
    await page.press('Control+k')
    await page.waitFor('.palette')
    await page.type('Close the experiment')
    await page.press('Enter')
  }
  const drafts = path.join(app.getPath('userData'), 'designerDrafts')
  // What an earlier run left in its folder
  fs.rmSync(path.join(app.getPath('userData'), 'designerRecent.json'), { force: true })
  fs.rmSync(drafts, { recursive: true, force: true })
  fs.copyFileSync(at('Hallway02.experiment.json'), at('second.experiment.json'))
  await page.goto('/designer')
  await page.waitFor('.start')
  check('nothing yet', (await page.count('.recent')) === 0 && (await page.count('.side__none')) === 1)
  for (const name of ['Hallway02', 'second']) {
    page.answerDialog(`${name}.experiment.json`)
    await page.press('Control+o')
    await opens()
    await close()
    await page.waitFor('.recent')
  }
  check('both are listed, the last one first, each with its plan', (await page.count('.recent')) === 2 && (await page.count('.recent__plan img')) === 2)
  const names = await page.evaluate(() => [...document.querySelectorAll('.recent__name')].map(name => name.textContent))
  check('by the names of the files: their title is the same', names.join() === 'second,Hallway02', names)
  const when = () => page.evaluate(() => [...document.querySelectorAll('.recent .when')].map(e => e.textContent))
  const today = await when()
  await page.evaluate(() => {
    const { Date: Now } = window
    window.Date = class extends Now { constructor (...at) { super(...at.length ? at : [Now.now() + 864e5]) } }
    dispatchEvent(new Event('focus'))
    window.Date = Now
  })
  check('who comes back to the page the next day reads "yesterday"', today.every(text => /^\d\d:\d\d$/.test(text)) && (await when()).join() === 'yesterday,yesterday', [today, await when()])
  await page.click('.recent__open')
  await opens()
  check('a press opens it', (await page.text('.file'))?.startsWith('second'), await page.text('.file'))

  // The window goes away with a change that was never saved
  const text = fs.readFileSync(at('second.experiment.json'), 'utf8')
  fs.mkdirSync(drafts, { recursive: true })
  const draft = { savedAt: new Date(Date.now() - 3600e3).toISOString(), title: 'second.experiment.json', path: at('second.experiment.json'), text: text.replace(/"title": "[^"]*"/, '"title": "Rescued"'), sidecar: '{}', assets: {} }
  fs.writeFileSync(path.join(drafts, 'draft-one.json'), JSON.stringify(draft))
  fs.writeFileSync(path.join(drafts, 'draft-two.json'), JSON.stringify({ ...draft, path: null, title: 'Untitled experiment' }))
  fs.rmSync(at('Hallway02.experiment.json'))
  await page.goto('/designer')
  await page.waitFor('.draft')
  check('two pieces of work wait, and one file is missing', (await page.count('.draft')) === 2 && (await page.count('.recent.is-missing')) === 1)
  await shot('waiting')
  await page.click('.recent.is-missing .recent__remove')
  await page.waitFor(() => document.querySelectorAll('.recent').length === 1, { what: 'the missing file to leave the list' })

  await page.click('.draft:last-of-type .draft__drop')
  await page.waitFor('.dialog')
  await page.press('Escape')
  check('Escape keeps it', (await page.count('.draft')) === 2)
  await page.click('.draft:last-of-type .draft__drop')
  await page.click('.dialog__foot .button>>text=Discard them')
  await page.waitFor(() => document.querySelectorAll('.draft').length === 1, { what: 'the discarded work to go' })
  await page.click('.draft .link')
  await opens()
  await page.press('Control+s')
  await page.waitFor(() => [...document.querySelectorAll('.message')].some(m => m.textContent.includes('Saved')), { what: 'the message "Saved"' })
  check('the rescued work is in the file', JSON.parse(fs.readFileSync(at('second.experiment.json'), 'utf8')).meta.title === 'Rescued')
}

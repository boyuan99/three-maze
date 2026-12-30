// What goes wrong around saving only when one thing follows another: a state is moved and nothing else;
// a change is taken back after the first save of a ready-made design, which brings back a picture that
// never lay in the folder; a wall is copied into another experiment, which does not have its picture.
// (Saves that overtake each other are a matter of milliseconds: test/frontend/designer/app/model.test.ts.)
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DESIGN = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'experiments', 'three-rooms')
export const options = { size: '1440x900', files: DESIGN }

export default async ({ page, shot, check }) => {
  const at = (...parts) => path.join(page.filesDir, ...parts)
  const read = file => JSON.parse(fs.readFileSync(at(file), 'utf8'))
  const unsaved = async () => await page.count('.file__unsaved') > 0
  const messages = () => page.evaluate(() => [...document.querySelectorAll('.message')].map(m => m.textContent.trim()))
  const saved = () => page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the save' })
  /** The images that a saved file names, and which of them are not beside it. */
  const imagesOf = (file) => {
    const named = [...new Set(Object.values(read(file).worlds).flatMap(world => Object.values(world.textures ?? {}).map(texture => texture.image)))]
    return { named, gone: named.filter(image => !fs.existsSync(at(path.dirname(file), image))) }
  }
  await page.goto('/designer')
  await page.waitFor('.designer')
  page.answerDialog('three-rooms.experiment.json')
  await page.press('Control+o')
  await page.waitFor('.plate__canvas')

  // The place of a state is kept beside the file, and it is work like any other
  await page.press('Alt+2')
  await page.waitFor('.graph .state', { timeout: 20000 })
  check('nothing is unsaved', !await unsaved())
  await page.drag('[data-state="rewarded"] .state__name', { x: 760, y: 560 }, { steps: 12 })
  check('a state was moved: that is not saved yet', await unsaved())
  await shot('moved')
  await page.press('Control+z')
  check('put back, there is nothing to save', !await unsaved())
  await page.press('Control+Shift+z')
  await page.click('.bar .button>>text=Save')
  await saved()
  check('its place lies beside the file', Object.keys(read('three-rooms.designer.json').states).join() === 'rewarded', read('three-rooms.designer.json').states)

  // Another pattern, saved to a place of its own, and back
  await page.goto('/designer?example=/experiments/three-rooms/three-rooms.experiment.json')
  await page.waitFor('.tray__tab')
  await page.click('.tray__tab>>text=Materials')
  await page.click('.sample>>text=stripes', { count: 2 })
  await page.waitFor('.kinds')
  await page.click('.kind>>text=Checker')
  await page.click('.dialog__foot .button.is-primary')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the dialog to close' })
  page.answerDialog('lab/again.experiment.json')
  await page.press('Control+s')
  await saved()
  const first = imagesOf('lab/again.experiment.json')
  check('the new picture is saved', first.named.some(image => image.includes('checker')) && !first.gone.length, first)
  await page.press('Control+z')
  await page.waitFor('.file__unsaved')
  await page.press('Control+s')
  await saved()
  const second = imagesOf('lab/again.experiment.json')
  check('the picture that undo brought back is saved, too', second.named.join() !== first.named.join() && !second.gone.length, second)
  check('and nobody misses anything', (await messages()).every(text => text === 'Saved'), await messages())
  await shot('back')

  // The clipboard has the wall as a text, which only names its picture
  await page.click('.entry>>text=stripedColumn')
  await page.press('Control+c')
  await page.press('Control+n')
  await page.waitFor('.dialog')
  await page.click('.dialog__foot .button>>text=Empty world')
  await page.waitFor(() => !document.querySelector('.dialog'), { what: 'the empty world' })
  await page.press('Control+v')
  await page.waitFor(() => [...document.querySelectorAll('.entry__name')].some(e => e.textContent === 'stripedColumn'), { what: 'the column' })
  await page.sleep(500)
  // One warning is right: its material needs a light, and the empty world has none
  check('no picture is missing', !(await page.text('.checks')).includes('error'), await page.text('.checks'))
  await shot('pasted')
  page.answerDialog('elsewhere/pasted.experiment.json')
  await page.press('Control+s')
  await saved()
  const pasted = imagesOf('elsewhere/pasted.experiment.json')
  check('its picture is saved with it', pasted.named.length === 1 && !pasted.gone.length, pasted)
}

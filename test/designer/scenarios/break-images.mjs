// The pictures of experiments that lie in one folder, and pictures that are missing or none at all: no
// experiment shows another one's, and nothing says "No problems" while a cue cannot be shown.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const DESIGNS = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'experiments')
export const options = { size: '1280x800', files: path.join(DESIGNS, 'context-a-b-a') }

export default async ({ page, shot, check }) => {
  const at = (...parts) => path.join(page.filesDir, ...parts)
  /** Waits until something is said at the bottom of the window. */
  const says = words => page.waitFor(
    text => [...document.querySelectorAll('.message')].some(message => message.textContent.includes(text)),
    { args: [words], what: `the message "${words}"` }
  )
  const images = file => [...new Set(fs.readFileSync(at(file), 'utf8').match(/assets\/[^"]+/g))]
  /** Whether every picture of an experiment on the disk is the one of the design it was made from. */
  const isWhole = (file, design, names = {}) => images(file).every((image) => {
    const original = Object.keys(names).find(name => names[name] === image) ?? image
    return fs.readFileSync(at('lab', image)).equals(fs.readFileSync(path.join(DESIGNS, design, original)))
  })
  /** What the list of problems says once the checks are through. */
  const problems = async () => {
    if (!await page.count('.problems__list')) await page.press('Control+3')
    await page.waitFor(() => !document.querySelector('.checks.is-checking'), { what: 'the checks to end' })
    await page.sleep(500)
    return page.evaluate(() =>
      [...document.querySelectorAll('.problem')].map(problem => problem.textContent.replace(/\s+/g, ' ').trim()))
  }

  // Two ready-made designs with a sky of the same name, which is not the same sky
  for (const design of ['day-to-night', 'figure-eight']) {
    await page.goto(`/designer?example=/experiments/${design}/${design}.experiment.json`)
    await page.waitFor('.plate__canvas', { timeout: 10000 })
    page.answerDialog(`lab/${design}.experiment.json`)
    await page.press('Control+s')
    await says('Saved')
  }
  await shot('saved')
  check('the first one kept its sky', isWhole('lab/day-to-night.experiment.json', 'day-to-night'))
  const second = 'lab/figure-eight.experiment.json'
  const [own] = images(second).filter(name => !fs.existsSync(path.join(DESIGNS, 'figure-eight', name)))
  check('the second one has its own beside it', !!own && isWhole(second, 'figure-eight', { 'assets/dusk.exr': own }), own)

  // Pictures of a world that nobody has opened: gone, cut off, empty, and a text by the name of a picture
  const name = 'context-a-b-a.experiment.json'
  const { worlds } = JSON.parse(fs.readFileSync(at(name), 'utf8'))
  const shownIn = ({ textures, environment }) =>
    [...Object.values(textures).map(texture => texture.image), environment.skybox.image]
  const [here, there] = Object.values(worlds).map(shownIn)
  const [gone, cut, empty, text, ...others] = there.filter(image => !here.includes(image))
  const sky = others.find(image => image.endsWith('.exr'))
  fs.rmSync(at(gone))
  for (const image of [cut, sky]) fs.writeFileSync(at(image), fs.readFileSync(at(image)).subarray(0, 400))
  fs.writeFileSync(at(empty), '')
  fs.writeFileSync(at(text), 'this is no picture')
  page.answerDialog(name)
  await page.press('Control+o')
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  const said = await problems()
  await shot('unseen')
  const reasons = [[gone, 'not in the folder'], [cut, 'cut off'], [sky, 'cut off'], [empty, 'empty'], [text, 'no PNG']]
  for (const [image, words] of reasons) {
    check(`${words}: said of ${image}`, said.some(line => line.includes(image) && line.includes(words)), said)
  }

  // Put back, they are found again without opening the experiment anew
  for (const [image] of reasons) fs.copyFileSync(path.join(DESIGNS, 'context-a-b-a', image), at(image))
  await page.press('Control+a')
  await page.press('ArrowRight')
  const after = await problems()
  check('and no more once they are there', after.every(line => !line.includes('assets/')), after)
}

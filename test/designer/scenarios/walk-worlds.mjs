// An experiment with two worlds (format 1.1), saved by somebody else and opened from its file: walk mode
// offers to begin in the world being edited as well as in the first one, the walker's second trial fades
// from one corridor into the other, the names of its zones with it, and leaving "to look at this place" opens
// the world the animal was in. The file itself stays as it is. In a second file each world names an image
// that is not there: both are named before the walk begins, and one can walk without them or go back.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
export const options = { size: '1280x800', files: path.join(root, 'public', 'mazes', 'Hallway01') }

/** A corridor 60 cm long with a goal at its end, in one colour. */
const wall = (id, from, to) => ({ type: 'wall', id, from, to, height: 10, material: 'walls' })
const corridor = (color, background, more = {}) => ({
  fall: 'none', environment: { background }, materials: { walls: { color, ...more }, floor: { color: '#8a8a8a' } },
  objects: [
    { type: 'box', id: 'floor', size: [12, 1, 62], position: [0, -0.5, -30], material: 'floor' },
    wall('left', [-5.5, 1], [-5.5, -61]), wall('right', [5.5, 1], [5.5, -61]),
    wall('end', [-6, -60.5], [6, -60.5]), wall('back', [-6, 0.5], [6, 0.5]),
  ],
  spawns: { start: { position: [0, 0, -5] } }, zones: { goal: { position: [0, 5, -55], size: [10, 10, 10] } },
})
const FADE = { type: 'fade', duration: 2, color: '#f2efe6' }
const found = [{ reward: { durationMs: 60 } }, { trial: { end: 'found' } }, { set: { trials: { add: 1 } } }]
const experiment = {
  format: 'three-maze-experiment', version: '1.1', meta: { title: 'Two corridors' }, units: { length: 'cm' },
  worlds: { rust: corridor('#b3402e', '#30201c'), sea: corridor('#2e7fb3', '#dfe9ee') }, initialWorld: 'rust',
  task: {
    variables: { trials: { initial: 0 } },
    stateMachine: { initial: 'run', states: {
      run: { entry: [{ trial: 'start' }], on: { 'enter:goal': [{ do: found, goto: 'after' }] } },
      after: { always: [
        { if: { var: 'trials', eq: 1 }, do: [{ teleport: 'start' }], goto: 'run' },
        { do: [{ switchWorld: { world: 'sea', transition: FADE } }], goto: 'fading' },
      ] },
      fading: { on: { 'world:switched': [{ goto: 'run' }] } },
    } },
    end: { maxTrials: 6 },
  },
}
const barred = (name) => ({ ...corridor('#ffffff', '#30201c', { texture: 'bars' }), textures: { bars: { image: `assets/${name}.png` } } })
const missing = { ...experiment, worlds: { rust: barred('bars'), sea: barred('waves') }, task: undefined }

export default async ({ page, shot, check, sleep }) => {
  const file = path.join(page.filesDir, 'corridors.experiment.json')
  fs.writeFileSync(file, JSON.stringify(experiment, null, 2))
  fs.writeFileSync(path.join(page.filesDir, 'missing.experiment.json'), JSON.stringify(missing, null, 2))
  const text = fs.readFileSync(file, 'utf8')
  const cell = (name, part = 'value') => page.text(`.cell.is-${name} .cell__${part}`)
  /** The colours of the picture as they are on the screen, red, green and blue: their mean and how far they spread. */
  const seen = async () => {
    const pixels = (await page.webContents.capturePage({ x: 100, y: 60, width: 1080, height: 420 })).toBitmap()
    const channels = [2, 1, 0].map((at) => {
      const values = []
      for (let i = at; i < pixels.length; i += 4 * 101) values.push(pixels[i])
      const mean = values.reduce((sum, value) => sum + value, 0) / values.length
      return { mean, spread: Math.max(...values) - Math.min(...values) }
    })
    return { mean: channels.map(c => Math.round(c.mean)), spread: Math.max(...channels.map(c => c.spread)) }
  }
  const world = async () => (await page.text('.cell.is-zone .world')).replace('in ', '')
  const open = async (name) => {
    page.answerDialog(`${name}.experiment.json`)
    await page.press('Control+O')
    await page.waitFor(n => document.title.includes(n), { args: [name], what: name })
    await sleep(300)
  }

  await page.goto('/designer')
  const started = () => document.querySelector('.designer')?.textContent.includes('Open')
  await page.waitFor(started, { timeout: 10000, what: 'the start screen' })
  await sleep(800)
  await open('corridors')
  await page.press('Control+PageDown')
  await page.press('F5', { settle: 0 })
  await page.waitFor('.strip:not(.is-idle)', { timeout: 10000 })
  check('a walk begins in the first world', (await world()) === 'rust')
  const offered = await page.text('.card__begin')
  check('and offers the one being edited', offered.includes('rust') && offered.includes('sea'), offered)
  await shot('first')
  await page.click('.card__begin .word>>text=sea')
  await sleep(300)
  check('it can begin there instead', (await world()) === 'sea' && (await cell('trial')).startsWith('1'))
  await page.click('.card__begin .word>>text=rust')

  const rust = await seen()
  await page.press('g')
  await page.press(']')
  await page.waitFor(() => /^(0\.[3-9]|1\.)/.test(document.querySelector('.cell.is-state .cell__more')?.textContent ?? '')
    && document.querySelector('.cell.is-state .cell__value').textContent === 'fading', { timeout: 20000, what: 'the fade' })
  await page.press('Space')
  await sleep(200)
  // Lighter than the corridor in every channel, on the way to #f2efe6, and with less difference in it
  const fading = await seen()
  const covers = [242, 239, 230].every((to, i) => fading.mean[i] > rust.mean[i] + 30 && fading.mean[i] <= to + 1)
  check('the old world fades to the colour of the passage', covers && fading.spread < 0.8 * rust.spread, { rust, fading })
  check('the animal is held in the new one already', (await world()) === 'sea' && (await cell('speed', 'more')) === 'held still')
  await page.press('z')
  await sleep(200)
  const opacity = Number(await page.evaluate(() => document.querySelector('.zone-names').style.opacity))
  check('the names of the zones fade with it', opacity > 0.05 && opacity < 0.8, opacity)
  await shot('fade')
  await page.press('z')
  await page.press('Space')
  const third = () => document.querySelector('.cell.is-trial .cell__value').textContent.startsWith('3')
  await page.waitFor(third, { timeout: 12000, what: 'the third trial' })
  await sleep(600)
  const sea = await seen()
  check('and the new one comes out of it', sea.mean[2] > sea.mean[0] + 10 && sea.spread > 100, sea)
  await shot('second')

  await page.press('Enter')
  await page.waitFor('.bar')
  await sleep(600)
  const shown = await page.evaluate(() => document.body.textContent)
  check('the editor shows the world the animal was in', shown.includes('sea') && (await page.count('.walk')) === 0)
  await shot('back')
  check('the file has not been touched', fs.readFileSync(file, 'utf8') === text)

  await open('missing')
  await page.press('F5', { settle: 0 })
  await page.waitFor('.trouble', { timeout: 10000 })
  const trouble = await page.text('.trouble')
  const names = ['assets/bars.png', 'assets/waves.png', 'not in the folder'].every(words => trouble.includes(words))
  check('the missing images of both worlds are named', names, trouble)
  await shot('missing')
  await page.click('.trouble button>>text=Walk without them')
  await page.waitFor('.strip:not(.is-idle)', { timeout: 10000 })
  check('one can walk without them, and without a task', (await page.text('.strip')).includes('nothing reacts to the zones'))
  await page.press('Escape')
  await page.waitFor('.bar')
}

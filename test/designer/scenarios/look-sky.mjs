// The sky over the walls: a photograph turned with the mouse, then a drawn one whose landmarks are
// lifted over the walls, moved and stretched, and found again as they were when the dialog opens again.
// At last the animal looks another way at the start, and a new drawing still stands around it as it says.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { enter, field, openDesigner, saved } from './_hands.mjs'

const PUBLIC = fileURLToPath(new URL('../../../public', import.meta.url))
export const options = { files: path.join(PUBLIC, 'skies', 'previews') }

const closed = page => page.waitFor(() => !document.querySelector('.panorama'), { what: 'the dialog to close', timeout: 15000 })
/** The sheet of the world itself leads to its sky, whatever it is called now. */
const openSky = async (page) => {
  await page.click('.entry.is-world')
  await page.click(await field(page, 'Sky', { part: 'button' }))
  await page.waitFor('.panorama')
}

export default async ({ page, shot, check }) => {
  await openDesigner(page, '/designer?maze=tMaze', { tray: false })
  await openSky(page)
  await page.click('.photo>>text=Meadow')
  await page.waitFor(() => !document.querySelector('.button.is-primary[disabled]') && !!document.querySelector('.photo.is-on'), { what: 'the photograph' })
  await page.drag('.panorama__view', '.panorama__view', { at: [0.5, 0.1], to: [0.4, 0.1] })
  await shot('photograph')
  const ends = await page.evaluate(() => ['.panorama__view', '.about', '.photos', '.dialog__foot .is-primary'].map(at => Math.round(document.querySelector(at).getBoundingClientRect().right)))
  check('panorama, words, photographs and buttons end at the same edge', new Set(ends).size === 1, ends)
  await page.click('.button>>text=Use this sky')
  await closed(page)
  let now = await saved(page)
  const { skybox } = now.world.environment
  check('the photograph is the sky, turned to the left', skybox.image === 'assets/alps-meadow.exr' && skybox.yaw === 36, skybox)
  check('it is copied beside the experiment', now.image(skybox.image).equals(fs.readFileSync(path.join(PUBLIC, 'skies', 'alps-meadow.exr'))))

  await openSky(page)
  await page.waitFor('.photo.is-on')
  check('the dialog knows the photograph again', (await page.text('.about__title')) === 'Meadow between mountains', await page.text('.about__title'))
  await page.click('.ways .word>>text=From a file')
  page.answerDialog('alps-meadow.jpg')
  await page.click('.file .button')
  await page.waitFor('.about__note.is-bad')
  check('a photograph is no sky, in plain words', (await page.text('.about__note')) === 'Not an EXR image that can be read', await page.text('.about__note'))
  await page.click('.ways .word>>text=Drawn')
  await page.waitFor('.thing')
  const rules = await page.evaluate(() => {
    const thing = document.querySelector('.thing'), title = thing.closest('.section').querySelector('.section__title')
    return [title.getBoundingClientRect().width, parseFloat(getComputedStyle(thing, '::after').width)]
  })
  check('the rules of the list are as long as that of its heading', rules[0] === rules[1], rules)
  /** The first drawing: what its words promise, and where its landmarks are. */
  const asPromised = async (what) => {
    const places = await page.evaluate(() => [...document.querySelectorAll('.thing')].map(e => `${e.querySelector('.thing__name').textContent} ${e.querySelector('.thing__place').textContent}`))
    const words = await page.text('.about__note')
    check(what, ['Bars ahead', 'Cross behind', 'Disc to the left', 'Triangle to the right'].join() === [...places].sort().join()
      && words.startsWith('Bars ahead, a disc to the left'), [places, words])
  }
  await asPromised('the first drawing stands as its words say')
  await page.click('.preset>>text=Four landmarks')
  check('walls hide the landmarks beside and behind', await page.count('.thing__seen') === 4, await page.count('.thing__seen'))
  await shot('hidden')
  await page.click('.lift')
  await page.waitFor(() => !document.querySelector('.thing__seen'), { what: 'the landmarks to be seen' })
  await page.click('.thing>>text=Disc')
  await page.drag('.cue.is-chosen .cue__box', { x: 0, y: 0 }, { hold: true, steps: 1 }) // out of the picture: held at its edges
  const middle = await page.point('.panorama__view', { at: [0.3, 0.3] })
  await page.move(middle, { steps: 6, modifiers: ['leftButtonDown'] })
  await shot('moving')
  await page.release()
  await page.press('ArrowLeft')
  await page.click('.menu-button>>text=Add')
  await page.click('.menu__item>>text=Mountains')
  await shot('drawn')
  await page.click('.button>>text=Use this sky')
  await closed(page)
  now = await saved(page)
  const drawn = now.image(now.world.environment.skybox.image)
  const recipe = JSON.parse(/three-maze sky\0string\0[^]{4}(\{.*?\})\0/.exec(drawn.toString('latin1'))[1])
  const disc = recipe.cues.find(cue => cue.shape === 'disc')
  check('the drawing remembers what was moved', recipe.cues.length === 4 && Math.abs(disc.azimuth - 73) <= 1 && !!recipe.skyline, [disc, recipe.skyline])

  await openSky(page)
  await page.waitFor('.thing')
  check('and opens as it was', await page.count('.thing') === 5, await page.count('.thing'))
  await page.click('.button>>text=Take the sky away')
  await closed(page)
  check('no sky is left in the file', !(await saved(page)).world.environment.skybox)

  await page.click('[data-key="spawn:start"] .entry__name')
  await enter(page, 'Heading', '90')
  await openSky(page)
  await page.click('.ways .word>>text=Drawn')
  await page.waitFor('.thing')
  await asPromised('and so it does when the animal looks to the left')
  await shot('looking-left')
}

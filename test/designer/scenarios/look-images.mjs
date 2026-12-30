// Photographs as materials: one chosen in the file dialog, sized for the wall it goes on, two dropped
// on the tray, one that is far too large, and one that has gone missing.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { dropFiles, enter, field, openDesigner, saved } from './_hands.mjs'

export const options = { files: fileURLToPath(new URL('../../../public/skies/previews', import.meta.url)) }
const closed = page => page.waitFor(() => !document.querySelector('.dialog'), { what: 'the dialog to close', timeout: 10000 })

export default async ({ page, shot, check }) => {
  await openDesigner(page, '/designer?maze=tMaze')
  await page.click('.entry>>text=stemEnd')
  fs.writeFileSync(path.join(page.filesDir, 'notes.png'), 'no picture')
  page.answerDialog('notes.png')
  await page.click('.materials__action>>text=Image from a file')
  await page.waitFor(() => [...document.querySelectorAll('.message')].some(m => m.textContent.includes('notes.png: not an image that can be read')), { what: 'the message about the file' })
  await closed(page)
  page.answerDialog('alps-meadow.jpg')
  await page.click('.materials__action>>text=Image from a file')
  await page.waitFor('.corridor__picture')
  const width = await field(page, 'Width', { within: '.dialog' }), figure = () => page.text('.dialog [aria-label="Width on the wall"]')
  const usual = await figure()
  await page.drag(width, { x: width.x + 24, y: width.y }, { steps: 6, hold: true })
  const pulled = await figure()
  await page.press('Escape')
  await page.release()
  check('Escape gives the image its width back', pulled !== usual && (await figure()) === usual, [usual, pulled, await figure()])
  await enter(page, 'Width', '30', { within: '.dialog' })
  await shot('meadow')
  await page.click('.button>>text=Use on stemEnd')
  await closed(page)
  let now = await saved(page)
  const { textures, materials } = now.world
  check('the wall wears the image at the size that was typed', now.wears('stemEnd') === 'alpsMeadow' && textures[materials.alpsMeadow.texture].period.join() === '30,15', textures[materials.alpsMeadow?.texture])
  check('its bytes are the file\'s', now.image('assets/alps-meadow.jpg').equals(fs.readFileSync(path.join(page.filesDir, 'alps-meadow.jpg'))))

  // Dropped on the tray: two images and something that is none
  const read = name => ({ name, type: 'image/jpeg', base64: fs.readFileSync(path.join(page.filesDir, name)).toString('base64') })
  await dropFiles(page, '.materials', [read('dusk.jpg'), read('sunset.jpg'), { name: 'notes.txt', type: 'text/plain', base64: 'bm8=' }])
  await page.waitFor('.strip')
  const [message, dialog] = await page.evaluate(() => [document.querySelector('.message').getBoundingClientRect().bottom, document.querySelector('.dialog').getBoundingClientRect().top])
  check('what is said about the text stands over the dialog, not on it', message < dialog, [message, dialog])
  await page.click('.strip__one>>text=sunset')
  await page.click('.dialog .word>>text=Once')
  await shot('two')
  await page.click('.button>>text=Add 2 images')
  await closed(page)

  // One with 6000 pixels along its side is made smaller, unless one says no
  const wide = await page.evaluate(() => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 6000, height: 1500 }), pen = canvas.getContext('2d')
    for (let i = 0; i < 12; i++) { pen.fillStyle = `hsl(${30 * i} 40% 50%)`; pen.fillRect(500 * i, 0, 500, 1500) }
    return canvas.toDataURL('image/png').split(',')[1]
  })
  await dropFiles(page, '.materials', [{ name: 'wide.png', type: 'image/png', base64: wide }])
  await page.waitFor('.dialog .note.is-warned')
  await shot('too-large')
  await page.click('.button>>text=Only add it')
  await closed(page)
  now = await saved(page)
  const header = now.image('assets/wide.png')
  check('the large image is written with 4096 pixels', header.readUInt32BE(16) === 4096 && header.readUInt32BE(20) === 1024, [header.readUInt32BE(16), header.readUInt32BE(20)])
  check('an image that fills a face once has no period', now.world.textures.sunset.period === undefined && now.world.textures.dusk.period.join() === '20,10', [now.world.textures.sunset, now.world.textures.dusk])

  // The sheet of an image, stretched by hand and back
  await page.click('.sample>>text=alpsMeadow')
  await enter(page, 'Height', '20')
  await page.click('[aria-label="Back to the proportions of the image"]')
  await shot('sheet')
  check('its proportions are back', (await saved(page)).world.textures[materials.alpsMeadow.texture].period.join() === '30,15')
}

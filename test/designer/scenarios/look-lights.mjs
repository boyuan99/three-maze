// Lights and what they light: the sheet of a lamp says how strong it has to be, steps by a share of that,
// and stays as bright when it becomes another kind of light; a sun whose shadows are off for the whole
// experiment says so; and a light that is nowhere cannot be turned or repeated.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { builder } from './_hands.mjs'

export const options = { size: '1440x900', files: path.join(fileURLToPath(new URL('../../../public', import.meta.url)), 'mazes', 'Hallway04') }

export default async ({ page, shot, check }) => {
  const b = builder(page, 'lights.experiment.json')
  const lights = async () => Object.values((await b.saved()).worlds)[0].lights
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const become = async (kind) => {
    await page.click(`.page__sheet [aria-label="Kind of light"] .word>>text=${kind}`)
    return (await lights())[0]
  }
  await page.goto('/designer?maze=openField')
  await page.waitFor('.contents__line', { timeout: 20000 })

  await b.view('Top')
  const P = await b.plan()
  await page.press('l')
  await page.click(P(0, 0))
  await page.press('v')
  await b.enter('Height', '30')
  await b.enter('Intensity', '2830')
  const row = await page.waitFor(() => { const e = [...document.querySelectorAll('.page__sheet .row__label')].find(e => e.textContent === 'Intensity'), r = e?.getBoundingClientRect(); return r && { x: Math.round(r.left + 10), y: Math.round(r.top + 12) } })
  await page.move(row)
  await page.waitFor('.tip')
  check('it says what its figure means', (await page.text('.tip'))?.startsWith('2830 lights a white matt floor 30 cm below it fully'), await page.text('.tip'))
  await shot('lamp')
  const number = await page.point('.page__sheet [aria-label="Intensity"]', { at: [0.8, 0.5] })
  await page.drag(number, { x: number.x + 24, y: number.y }, { steps: 8 })
  const dragged = (await lights())[0].intensity
  // By 50 for a step: on a busy machine the first one may be missing
  check('some pixels of dragging change it by a part of itself', dragged >= 2900 && dragged <= 3400, dragged)
  await page.press('Control+z')
  same('as bright from everywhere', await become('Ambient'), { type: 'ambient', intensity: 3.14 })
  await page.press('Control+z')
  same('as bright as a sun', (await become('Sun')).intensity, 3.14)

  // Shadows: asked for by the sun, but the picture is drawn without any
  await page.click('.page__sheet [aria-label="Shadows"] .word>>text=On')
  await page.waitFor('.page__sheet .note')
  await shot('no-shadows')
  await page.click('.page__sheet .note .link')
  await page.waitFor(() => !document.querySelector('.page__sheet .note'), { what: 'the shadows' })
  same('they are on for the whole experiment', (await b.saved()).renderer.shadows, true)

  await become('Ambient')
  await b.line('light:0', { button: 'right' })
  await page.waitFor('.menu')
  const menu = await page.evaluate(() => [...document.querySelectorAll('.menu__label')].map(e => e.textContent))
  check('a light from everywhere is not turned, mirrored or repeated', !menu.some(label => /Turn|Mirror|Repeat|floor|Show/.test(label)) && menu.includes('Delete'), menu)
  await page.press('Escape')
}

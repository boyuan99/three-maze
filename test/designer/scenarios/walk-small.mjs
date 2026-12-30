// Walk mode in the smallest window there is, with the interface at its usual size and larger: whatever the
// strip has to leave out, nothing in it runs into anything else or out of the window.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
// The size of the interface is the window's, which only the app can change: it comes with the file handlers
export const options = { size: '960x600', files: path.join(root, 'public', 'mazes', 'Hallway01') }

/** Texts of the strip that lie over each other, as far as they are not cut off, and what sticks out. */
function clashes() {
  const strip = document.querySelector('.strip')
  const texts = [...strip.querySelectorAll('*')].filter(e => e.textContent.trim() && e.getClientRects().length
    && ![...e.children].some(child => child.textContent.trim()))
  const boxes = texts.map((text) => {
    let { left, right, top, bottom } = text.getBoundingClientRect()
    for (let e = text; e !== strip; e = e.parentElement) {
      if (getComputedStyle(e).overflowX === 'visible') continue
      const box = e.getBoundingClientRect()
      left = Math.max(left, box.left)
      right = Math.min(right, box.right)
      top = Math.max(top, box.top)
      bottom = Math.min(bottom, box.bottom)
    }
    return { text: text.textContent.trim(), left, right, top, bottom }
  })
  const found = boxes.filter(a => a.right > innerWidth + 0.5 || a.bottom > innerHeight + 0.5).map(a => `${a.text} sticks out`)
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    const wide = Math.min(a.right, b.right) - Math.max(a.left, b.left), high = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
    if (wide > 1 && high > 3) found.push(`${a.text} over ${b.text}`)
  }))
  return found
}

export default async ({ page, shot, check, sleep }) => {
  await page.goto('/designer?example=./experiments/evidence-towers/evidence-towers.experiment.json')
  await page.waitFor('.bar', { timeout: 10000 })
  await sleep(500)
  for (const [larger, name] of [[0, 'usual'], [2, 'larger'], [1, 'large']]) {
    for (let i = 0; i < larger; i++) await page.press('Control+=')
    await page.press('F5', { settle: 0 })
    await page.waitFor('.strip:not(.is-idle)', { timeout: 15000 })
    await page.press('g')
    await page.press(']')
    await page.press(']')
    await sleep(4500)
    const found = await page.evaluate(clashes), scale = await page.evaluate(() => devicePixelRatio)
    check(`at ${scale} nothing runs into anything`, found.length === 0, found)
    check(`at ${scale} it says the time and the state`, /\d:\d\d\.\d.*(run|interval)/.test(await page.text('.strip')), await page.text('.strip'))
    await shot(name)
    await page.press('Escape')
    await page.waitFor('.bar')
  }
}

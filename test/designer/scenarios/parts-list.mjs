// The long list of the interface (src/ui/parts/LineList.vue), here with a thousand lines: only
// what is in view is on the page, and it scrolls by the wheel and by its thumb.
export const options = { size: '1500x940' }

export default async ({ page, shot, check }) => {
  await page.goto('/test/ui/parts.html')
  await page.waitFor('body[data-ready="1"]')
  const see = () => page.evaluate(() => {
    const box = document.querySelector('.lines__box'), { top, bottom } = box.getBoundingClientRect()
    const rows = [...box.querySelectorAll('.lines__row')]
    const shown = rows.filter(row => row.getBoundingClientRect().bottom > top + 1 && row.getBoundingClientRect().top < bottom - 1)
    return { on: rows.length, first: shown[0].querySelector('.entry__name').textContent, last: shown.at(-1).querySelector('.entry__name').textContent, at: box.scrollTop, end: box.scrollHeight - box.clientHeight }
  })
  const list = await page.evaluate(() => { const { left, right, top, bottom } = document.querySelector('.lines__box').getBoundingClientRect(); return { left, right, top, bottom } })
  const middle = { x: list.left + 100, y: (list.top + list.bottom) / 2 }
  const start = await see()
  check('it begins with the first line', start.first === 'wall0' && start.on < 60, start)
  await page.wheel(middle, 2400)
  await page.sleep(120)
  const later = await see()
  check('the wheel goes a hundred lines on', later.first === 'wall100' && later.on < 60, later)

  await page.move({ x: list.right - 4, y: middle.y })
  await page.sleep(200)
  await shot('thumb', { clip: '.left' })
  const thumb = await page.evaluate(() => { const { left, top, width, height } = document.querySelector('.lines__thumb').getBoundingClientRect(); return { x: left + width / 2, y: top + height / 2 } })
  await page.drag(thumb, { x: thumb.x + 60, y: list.bottom + 200 }, { steps: 12, hold: true })
  await page.sleep(60)
  const pulled = await see()
  check('the thumb goes to the last line, also with the pointer beside it', pulled.last === 'wall999' && Math.abs(pulled.at - pulled.end) < 2, pulled)
  await shot('end', { clip: '.left' })
  await page.press('Escape')
  await page.sleep(60)
  check('Escape puts it back where it was', (await see()).first === 'wall100', await see())
  await page.release()
  await page.wheel(middle, -9999)
  await page.sleep(120)
  check('and the wheel goes back to the beginning', (await see()).at === 0)
}

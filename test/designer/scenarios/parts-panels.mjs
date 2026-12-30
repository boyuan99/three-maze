// What the parts promise, in the designer itself: nothing behind an open dialog changes, whatever was
// pressed before, and what is broken off with Escape leaves the experiment as it was and free for the
// next change.
export const options = { size: '1440x900' }

export default async ({ page, shot, check }) => {
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.plate__canvas')
  /** Whether an element with these words is there. */
  const has = (selector, words) => page.evaluate((selector, words) => [...document.querySelectorAll(selector)].some(el => el.textContent.includes(words)), selector, words)
  await page.waitFor(() => [...document.querySelectorAll('.entry')].some(line => line.textContent.includes('stemLeft')))
  const objects = () => page.evaluate(() =>
    Number([...document.querySelectorAll('.entry')].find(line => line.textContent.trim().startsWith('Objects')).querySelector('.entry__figure').textContent))
  /** The middle of a field on the data sheet, by the label of its row. */
  const field = (label, part = '.number__field') => page.waitFor((label, part) => {
    const row = [...document.querySelectorAll('.page__sheet .row')].find(row => row.querySelector('.row__label')?.textContent.trim() === label)
    const box = row?.querySelector(part)?.getBoundingClientRect()
    return box && { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  }, { args: [label, part] })
  const read = (label, part = '.number__value') => page.evaluate((label, part) => {
    const row = [...document.querySelectorAll('.page__sheet .row')].find(row => row.querySelector('.row__label')?.textContent.trim() === label)
    const at = row.querySelector(part)
    return at.value ?? at.textContent
  }, label, part)

  await page.click('.entry>>text=stemLeft')
  const before = await objects()
  await page.press('?')
  await page.waitFor('.dialog')
  await page.click({ x: 20, y: 450 })
  await page.press('Delete')
  await page.press('Control+D')
  await page.sleep(100)
  check('no key reaches what lies behind a dialog', await objects() === before, [before, await objects()])
  await page.press('Escape')
  await page.sleep(100)
  check('Escape closes it, though something beside it was pressed', await page.count('.dialog') === 0)

  const height = await field('Height'), was = await read('Height')
  await page.drag(height, { x: height.x + 60, y: height.y }, { steps: 6, hold: true })
  const dragged = await read('Height')
  await page.press('Escape')
  await page.release()
  await page.sleep(60)
  check('Escape puts a dragged number back', dragged !== was && await read('Height') === was, [was, dragged, await read('Height')])
  check('and the thing stays selected', await has('.entry.is-selected', 'stemLeft'))

  // The sheet of the world has a colour, and other fields beside it
  await page.press('Escape')
  await page.click(await field('Background', '.color__swatch'))
  await page.waitFor('.wheel__plane')
  await page.sleep(80)
  const focus = () => page.evaluate(() => document.activeElement.getAttribute('aria-label'))
  check('a panel has the focus itself where nothing in it is marked', await focus() === 'Background', await focus())
  const inside = []
  for (let i = 0; i < 8; i++) {
    await page.press(i < 5 ? 'Tab' : 'Shift+Tab')
    inside.push(await page.evaluate(() => !!document.activeElement.closest('.popover')))
  }
  check('Tab goes round inside it', inside.every(Boolean), inside)
  await shot('colour')
  const colour = await read('Background', 'input')
  const plane = await page.evaluate(() => { const box = document.querySelector('.wheel__plane').getBoundingClientRect(); return { x: box.left + 40, y: box.top + 40 } })
  await page.drag(plane, { x: plane.x + 60, y: plane.y + 30 }, { steps: 6, hold: true })
  const passing = await read('Background', 'input')
  await page.press('Escape')
  await page.release()
  check('Escape in a drag leaves the panel open', await page.count('.wheel') === 1)
  await page.press('Escape')
  await page.sleep(60)
  check('the next one closes it', await page.count('.wheel') === 0)
  check('Escape puts a dragged colour back', passing !== colour && await read('Background', 'input') === colour, [colour, passing, await read('Background', 'input')])
  await page.click('.page__sheet .word>>text=Falls')
  await page.sleep(60)
  check('the next change on the same sheet is taken', await has('.page__sheet .word.is-on', 'Falls'))
  await page.press('Control+Z')
  await page.sleep(60)
  check('and can be taken back', await has('.page__sheet .word.is-on', 'Stays'))
}

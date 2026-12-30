// Panels over the page where there is little room: at the edges of the window, and in the windows that
// remain when the interface is shown larger (a laptop of 1600 x 1000 at 125, 150 and 175 %). Every one
// has to lie wholly in the window and at its anchor, and to stay there when its column scrolls or its
// list gets shorter.
export const options = { size: '1600x1000' }

const WINDOWS = [[1600, 1000], [1280, 800], [1067, 667], [914, 571]]

export default async ({ page, shot, check }) => {
  await page.goto('/test/ui/parts.html')
  await page.waitFor('body[data-ready="1"]')
  const boxes = selector => page.evaluate((selector) => {
    const box = el => { const { left, top, right, bottom } = el.getBoundingClientRect(); return { left, top, right, bottom } }
    return { panels: [...document.querySelectorAll('.popover, .dialog')].map(box), anchor: selector && box(document.querySelector(selector)), page: [innerWidth, innerHeight] }
  }, selector)
  const lies = async (name, selector = null) => {
    await page.sleep(180)
    const { panels, anchor, page: [width, height] } = await boxes(selector)
    check(`${name}: wholly in the window`, panels.length > 0 && panels.every(b => b.left >= 0 && b.top >= 0 && b.right <= width && b.bottom <= height), { panels, width, height })
    if (!anchor) return
    const [panel] = panels
    const gap = Math.max(panel.top - anchor.bottom, anchor.top - panel.bottom)
    check(`${name}: at its anchor`, gap >= 0 && gap <= 6, { gap, panel, anchor })
  }
  const bring = selector => page.evaluate((selector) => { document.querySelector(selector).scrollIntoView({ block: 'center' }) }, selector)
  for (const [width, height] of WINDOWS) {
    const at = `${width} x ${height}`
    await page.resize(width, height)
    await page.sleep(120)
    for (const [name, selector] of [['a menu', '.menu-button.file'], ['a picker', '.picker.material'], ['a short picker', '.picker.shading']]) {
      await bring(selector)
      await page.sleep(60)
      await page.click(selector)
      await lies(`${name} at ${at}`, selector)
      if (selector === '.picker.material') {
        await page.type('cueF')
        await lies(`its list after a search at ${at}`, selector)
      }
      if (width === 914) await shot(`${name.split(' ').at(-1)}-${width}`)
      await page.press('Escape')
      if (await page.count('.popover')) await page.press('Escape')
    }
    // A menu in a menu goes to the other side where there is no room
    await bring('.menu-button.file')
    await page.click('.menu-button.file')
    for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowRight']) await page.press(key)
    await lies(`a menu in a menu at ${at}`)
    check(`a menu in a menu at ${at}: both are there`, (await boxes(null)).panels.length === 2)
    if (width === 914) await shot('menus-914')
    await page.press('Tab')
    for (const which of ['open-dialog', 'open-long']) {
      await bring(`.${which}`)
      await page.click(`.${which}`)
      await lies(`a dialog (${which}) at ${at}`)
      if (which === 'open-long') await shot(`dialog-${width}`)
      await page.press('Escape')
    }
  }

  // The column under an open panel scrolls: the panel goes along, and goes when its anchor is out of sight
  await page.resize(1067, 340)
  await page.sleep(200)
  await bring('.picker.shading')
  await page.sleep(60)
  await page.click('.picker.shading')
  const before = (await boxes('.picker.shading')).anchor
  await page.wheel({ x: 800, y: 60 }, 24)
  await page.waitFor((selector, top) => document.querySelector(selector).getBoundingClientRect().top !== top, {
    args: ['.picker.shading', before.top], what: 'the column to scroll'
  })
  await lies('a panel whose column has scrolled a little', '.picker.shading')
  await page.wheel({ x: 800, y: 60 }, 900)
  await page.waitFor(() => !document.querySelector('.popover'), { what: 'a panel whose anchor is out of sight to close' })
}

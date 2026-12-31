// The basic parts in the states that only a hand shows: under the pointer, with the focus of the
// keyboard, open, refused, being dragged. To look at; the page has every other state side by side. And
// all of it without motion, for those who ask the system for that.
import { linesOf } from './_hands.mjs'

export const options = { size: '1500x940' }

export default async ({ page, shot, check }) => {
  const open = async (theme) => {
    await page.goto(`/test/ui/parts.html?theme=${theme}`)
    await page.waitFor('body[data-ready="1"]')
  }
  const field = label => page.waitFor((label) => {
    const at = document.querySelector(`[role="spinbutton"][aria-label="${label}"]`)?.getBoundingClientRect()
    return at && { x: at.right - 12, y: at.top + at.height / 2 }
  }, { args: [label] })
  /** Is there a line of one colour along the upper edge of a field, whatever is selected in it? */
  const isFramed = async (selector) => {
    const { x, y, width } = await page.evaluate(selector => document.querySelector(selector).getBoundingClientRect().toJSON(), selector)
    const image = await page.webContents.capturePage({ x: Math.ceil(x) + 8, y: Math.floor(y) - 1, width: Math.floor(width) - 16, height: 4 })
    const pixels = image.toBitmap(), wide = image.getSize().width
    const [above, ...rows] = [0, 1, 2, 3].map(row => new Set(Array.from({ length: wide }, (_, i) => pixels.readUInt32LE((row * wide + i) * 4))))
    return rows.some(row => row.size === 1 && !above.has([...row][0]))
  }
  for (const theme of ['light', 'dark']) {
    await open(theme)
    await shot(`usual-${theme}`)
    const looks = await page.evaluate(() => ['is-selected', 'is-faint'].map(state =>
      [...document.querySelectorAll(`.entry.${state} :is(.entry__name, .own)`)].map((name) => {
        const { color, fontWeight, fontStyle } = getComputedStyle(name)
        return [color, fontWeight, fontStyle].join()
      })))
    check(`${theme}: a name that a page puts into a line looks as the line does`, looks.every(all => all.length > 1 && new Set(all).size === 1), looks)
    const titles = await page.evaluate(() => [...document.querySelectorAll('.section__title')].map(title => title.getBoundingClientRect().height))
    check(`${theme}: a title takes one line, whatever stands beside it`, new Set(titles).size === 1, titles)
    const uneven = async () => (await linesOf(page, '.row:not(.is-stacked), .entry, .section__title')).filter(line => new Set(line.map(([, low]) => low)).size > 1)
    check(`${theme}: label, figure and unit stand on one line`, (await uneven()).length === 0, await uneven())
    const names = (await linesOf(page, '.entry:not(.is-world)')).map(([name]) => name)
    check(`${theme}: a name in a list stands where it is, with a figure or without`, new Set(names.map(([, low]) => low)).size === 1, names)

    await page.click('.menu-button.file')
    await page.press('ArrowDown')
    await page.press('ArrowDown')
    await page.press('ArrowDown')
    await page.press('ArrowRight')
    await page.sleep(200)
    check(`${theme}: a menu in a menu`, await page.count('.menu') === 2)
    await shot(`menu-${theme}`)
    await page.press('Tab')

    await page.click('.picker.material')
    await page.sleep(200)
    await shot(`picker-${theme}`)
    await page.press('Escape')

    // A value that cannot be read, and a name that cannot be taken
    await page.click('button.name__text')
    check(`${theme}: the frame of a name is whole`, await isFramed('.name__input'))
    await page.press('Escape')
    await page.click(await field('Height'))
    check(`${theme}: and that of a number`, await isFramed('.number__input'))
    check(`${theme}: which stays where it is while it is typed`, (await uneven()).length === 0, await uneven())
    await page.type('10+')
    await page.press('Enter')
    await shot(`refused-number-${theme}`, { clip: '.right' })
    await page.press('Escape')
    await page.click('.text-input.name')
    await page.press('Control+A')
    check(`${theme}: and that of a text`, await isFramed('.text-input.name input'))
    await page.type('2nd wall')
    await page.press('Enter')
    await shot(`refused-name-${theme}`, { clip: '.right' })
    await page.press('Escape')

    const from = await field('Height')
    await page.drag(from, { x: from.x + 60, y: from.y }, { steps: 5, hold: true })
    await shot(`dragged-number-${theme}`, { clip: '.right' })
    await page.release()

    await page.click('.open-dialog')
    await page.sleep(350)
    await shot(`dialog-${theme}`)
    await page.press('Escape')

    // Every kind of part with the ring of the keyboard, one after another
    await page.click({ x: 4, y: 4 })
    const seen = []
    for (let i = 0; i < 52; i++) {
      await page.press('Tab')
      const what = await page.evaluate(() => {
        const at = document.activeElement, style = getComputedStyle(at), box = at.getBoundingClientRect()
        // A list shows the line the keys are on, once they are on one (world-contents.mjs)
        if (at.classList.contains('lines__box')) return { name: 'the list', ring: true }
        return { name: at.getAttribute('aria-label') ?? at.textContent.trim().slice(0, 24), ring: style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0 || style.boxShadow.includes('inset'), shown: box.width > 0 && box.top < innerHeight }
      })
      seen.push(what)
      if ([1, 9, 24, 33].includes(i)) await shot(`focus-${theme}-${i}`)
    }
    const bare = seen.filter(({ ring }) => !ring).map(({ name }) => name)
    check(`${theme}: whatever Tab reaches shows it`, bare.length === 0, bare)
    check(`${theme}: whatever Tab reaches has a name`, seen.every(({ name }) => name), seen)
  }

  // How far the flag of a 1 stands out from its stem, in hundredths of its size
  const flag = await page.evaluate(async () => {
    const font = '400 100px "Instrument Serif"', context = document.createElement('canvas').getContext('2d')
    await document.fonts.load(font, '1')
    context.font = font
    context.fillText('1', 10, 100)
    const inkAt = height => context.getImageData(0, 100 - height, 60, 1).data.findIndex((value, i) => i % 4 === 3 && value > 127) / 4
    return inkAt(30) - inkAt(60)
  })
  check('nobody takes a 1 in a name for an l', flag > 3, flag)

  const button = '.icon-button[aria-label="Small"]', tooltip = () => page.waitFor('.tip', { timeout: 2000 }).then(() => true, () => false)
  await page.move(button)
  check('a tooltip comes with the pointer', await tooltip())
  await page.click(button)
  await page.sleep(600)
  check('it goes with a press, and does not come back while the pointer stays', await page.count('.tip') === 0)
  await page.move({ x: 4, y: 4 })
  await page.move(button)
  check('but when the pointer comes again', await tooltip())
  const placeOfTip = () => page.evaluate(() => { const { left, top } = document.querySelector('.tip').getBoundingClientRect(); return [left, top] })
  const place = await placeOfTip()
  // It is the same element each time, and may have been at the right edge last
  await page.evaluate(() => { window.tip = document.querySelector('.tip') })
  await page.move({ x: 4, y: 4 })
  await page.waitFor(() => !document.querySelector('.tip'), { what: 'the tooltip to go' })
  await page.evaluate(() => { window.tip.style.left = `${innerWidth - 20}px` })
  await page.move(button)
  await tooltip()
  check('it stands in its place wherever the last one was', String(await placeOfTip()) === String(place), [place, await placeOfTip()])

  const { debugger: port } = page.webContents
  if (!port.isAttached()) port.attach('1.3')
  await port.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] })
  await page.sleep(100)
  const moving = () => page.evaluate(() => document.getAnimations().filter(one => one.playState === 'running').map(one => one.animationName ?? one.transitionProperty))
  check('nothing moves by itself', (await moving()).length === 0, await moving())
  const busy = await page.evaluate(() => [...document.querySelectorAll('.button.is-busy')].map(button => Number(getComputedStyle(button).opacity)))
  check('a button at work is still told from another', busy.length > 0 && busy.every(opacity => opacity < 0.7), busy)
  await page.click('.open-dialog')
  check('and a dialog is there at once', (await moving()).length === 0 && await page.count('.dialog') === 1, await moving())
}

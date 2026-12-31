// A pause in walk mode is the moment to look at things: the animal put somewhere on the plan is seen there at
// once, a trial taken back stands at its beginning with its state and its number, the same picture as when it
// began, and a replay that is paused says so. The wheel of a mouse and the small steps of a touchpad change
// the pace alike.
export default async ({ page, shot, check, sleep }) => {
  const cell = (name, part = 'value') => page.text(`.cell.is-${name} .cell__${part}`)
  const distance = async () => Number(/in ([\d.]+)/.exec(await page.text('.cell.is-zone .next'))?.[1])
  /** The picture as it is on the screen, one pixel in a hundred. */
  const picture = async () => {
    const pixels = (await page.webContents.capturePage({ x: 0, y: 0, width: 1500, height: 600 })).toBitmap()
    return Array.from({ length: Math.floor(pixels.length / 400) }, (_, i) => pixels[400 * i])
  }
  const differs = (a, b) => a.filter((value, i) => Math.abs(value - b[i]) > 8).length / a.length

  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.bar')
  await sleep(400)
  await page.press('F5', { settle: 0 })
  await page.waitFor('.strip:not(.is-idle)', { timeout: 10000 })
  await page.press('?') // the short card goes
  await page.press('?')
  // Its numbers and its first pictures may come later than the strip itself, on a busy computer
  await page.waitFor(() => /in [\d.]+/.test(document.querySelector('.cell.is-zone .next')?.textContent ?? ''), { what: 'the way to the zone' })
  await sleep(300)
  const begun = await picture(), whole = await distance()
  await page.press('w', { hold: 900 })
  await page.press('Space')
  await sleep(300)
  const stopped = await picture(), far = await distance()
  check('it has walked', differs(begun, stopped) > 0.05 && far < whole - 8, [whole, far])

  await page.click('.plan svg', { at: [0.5, 0.35], modifiers: ['alt'] })
  await sleep(300)
  const put = await picture(), near = await distance()
  check('in a pause the picture shows where the animal was put', differs(stopped, put) > 0.05, differs(stopped, put))
  check('and the strip says how far it is from there', near < far - 30 && (await cell('time', 'label')) === 'Paused', [far, near])
  await shot('put')

  await page.press('Backspace')
  await sleep(300)
  const says = [await cell('state'), await cell('state', 'more'), await cell('trial'), await cell('time', 'label')]
  check('a trial taken back is at its beginning', says.join('; ') === 'choose; for 0.0 s; 1of 110; Paused', says)
  check('and so is the picture', differs(begun, await picture()) < 0.002 && (await distance()) === whole, await distance())
  await shot('again')

  const pace = async () => Number(/[\d.]+/.exec(await page.text('.pace__inner'))?.[0])
  const before = await pace()
  await page.wheel({ x: 800, y: 300 }, -100)
  const notch = await pace()
  for (let i = 0; i < 10; i++) await page.wheel({ x: 800, y: 300 }, -4, { settle: 10 })
  check('a notch is a step, ten small ones are none', notch > before && (await pace()) === notch, [before, notch, await pace()])

  const frames = await page.evaluate(() => new Promise((resolve) => {
    const { requestAnimationFrame } = window
    let asked = 0
    window.requestAnimationFrame = (frame) => { asked++; return requestAnimationFrame(frame) }
    setTimeout(() => { window.requestAnimationFrame = requestAnimationFrame; resolve(asked) }, 1000)
  }))
  check('a walk that rests asks for no frame', frames === 0 && (await cell('time', 'label')) === 'Paused', frames)
  const seen = await picture()
  await page.evaluate(() => {
    const driver = document.querySelector('.walk__canvas').getContext('webgl2').getExtension('WEBGL_lose_context')
    driver.loseContext()
    setTimeout(() => driver.restoreContext(), 100)
  })
  await sleep(1000)
  check('its picture comes back when the graphics driver has dropped it', differs(seen, await picture()) < 0.002)

  await page.press('Space')
  await page.press('w', { hold: 1200 })
  await page.click('.controls .menu-button[aria-label="Begin again"]')
  await page.click('.menu__item>>text=Watch this walk')
  await page.waitFor('.notice')
  const playing = await cell('time', 'label')
  await page.press('Space')
  await sleep(200)
  check('a replay says that it is paused', playing === 'Replay' && (await cell('time', 'label')) === 'Paused', playing)
  check('and is one all the same', (await page.text('.notice')).startsWith('A replay'))
  await page.press('Space')
  await page.waitFor(() => document.querySelector('.cell.is-time .cell__label').textContent === 'Paused', { timeout: 15000, what: 'the end of the replay' })
  check('at its end it is no replay any more', (await page.count('.notice')) === 0)

  // A hidden window cannot lock the mouse: here only the page is told that it is, and that it is let go again. It
  // never hears of the button that is let go of in between, so no such thing is sent
  await page.press('Space')
  const lock = isLocked => page.evaluate((isLocked) => {
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, get: () => isLocked ? document.querySelector('.walk__canvas') : null })
    document.dispatchEvent(new Event('pointerlockchange'))
  }, isLocked)
  const heading = async () => { await sleep(300); return cell('speed', 'more') }
  const from = await heading()
  await page.drag({ x: 700, y: 300 }, { x: 760, y: 300 }, { hold: true })
  const turned = await heading()
  await lock(true)
  await lock(false)
  await page.move({ x: 900, y: 300 }, { steps: 8, modifiers: ['leftButtonDown'] })
  check('a mouse that was locked and let go turns nothing any more', turned !== from && (await heading()) === turned, [from, turned, await heading()])
  await page.release()
}

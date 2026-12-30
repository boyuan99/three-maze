// The T-maze walked by hand, as an author tries a new experiment: into walk mode with F5, up the stem and
// into the left arm with the keys and the mouse, the reward, the black interval, the next trial; a pause
// and a single sample; the trial from its start again; and back to the editor with nothing changed.
export default async ({ page, shot, check, sleep }) => {
  const cell = (name, part = 'value') => page.text(`.cell.is-${name} .cell__${part}`)
  const next = () => page.text('.cell.is-zone .next')
  const events = () => page.evaluate(() => [...document.querySelectorAll('.event .event__text')]
    .map(line => line.textContent.replace(/\s+/g, ' ').trim()))
  const until = (what, fn, ...args) => page.waitFor(fn, { args, timeout: 12000, what })

  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.bar')
  await sleep(400)
  const before = await page.text('.bar')
  await page.press('F5', { settle: 0 })
  const ready = await page.evaluate(() => new Promise((resolve) => {
    const from = performance.now()
    const look = () => {
      if (document.querySelector('.strip:not(.is-idle)')) resolve(performance.now() - from)
      else requestAnimationFrame(look)
    }
    look()
  }))
  check('the picture is there at once', ready < 3000, `${Math.round(ready)} ms`)
  await sleep(300)
  const begun = [await cell('state'), await cell('zone'), await next()]
  check('the trial has begun, at the start', begun[0] === 'choose' && begun[1] === 'none' && begun[2].includes('goal'), begun)
  check('the keys are explained', (await page.count('.card')) === 1)
  await shot('begin')

  // Up the stem until the wall at its end stops the animal, then a quarter turn to the left with the mouse
  await page.press('Shift+w', { hold: 3200 })
  check('the card has gone', (await page.count('.card')) === 0)
  await page.drag({ x: 1200, y: 400 }, { x: 450, y: 400 }, { steps: 30 })
  await sleep(300)
  const heading = Number(/-?\d+/.exec((await page.text('.cell.is-speed .cell__more')).replace('\u2212', '-'))?.[0])
  check('the mouse has turned it by a quarter', Math.abs(heading - 90) <= 2, heading)
  await shot('junction')
  await page.press('Shift+w', { hold: 1400 })
  await until('the reward', () => [...document.querySelectorAll('.event.is-good')].length >= 2)
  const said = (await events()).slice(-3).join('; ')
  check('the goal is entered, then rewarded, then the trial is over', said === 'Enters goalLeft; Reward 70 ms; Trial 1 correct', said)
  const held = [await cell('zone', 'more'), await cell('speed', 'more')]
  check('the screen is black and the animal held', held.join('; ') === 'the screen is black; held still', held)
  await shot('interval')
  await until('the second trial', () => document.querySelector('.cell.is-trial .cell__value').textContent.startsWith('2'))
  check('one trial is marked as rewarded', (await page.count('.marks .mark.is-good')) === 1)

  // A pause stands still; a single sample is a twentieth of a second
  await page.press('w', { hold: 500 })
  await page.press('Space')
  await sleep(250)
  const stopped = await cell('time')
  await sleep(500)
  check('a pause stops the time', (await cell('time')) === stopped && (await cell('time', 'label')) === 'Paused')
  await page.press('.')
  await page.press('.')
  await sleep(200)
  const later = await cell('time')
  check('two samples are a tenth of a second', Math.abs(seconds(later) - seconds(stopped) - 0.1) < 0.051, [stopped, later])
  await page.press('Space')

  await page.press('Backspace')
  await sleep(300)
  const again = (await events()).includes('Trial 2 from its start again')
  check('the trial begins again with its number', again && (await cell('trial')).startsWith('2'), await events())
  await page.press('z')
  await sleep(300)
  await shot('zones')

  // A name shows in full on hover, inside the window; the strip folds to a line and comes back at the newest event
  await page.move('.cell.is-state .cell__value')
  await page.waitFor('.tip')
  const tip = await page.evaluate(() => {
    const { top, bottom } = document.querySelector('.tip').getBoundingClientRect()
    return { text: document.querySelector('.tip').textContent, top, bottom, window: innerHeight }
  })
  check('a name shows in full on hover', tip.text === 'choose' && tip.top > 0 && tip.bottom < tip.window, tip)
  await page.press('h')
  check('the strip folds to a line', (await page.count('.line')) === 1 && (await page.count('.cell')) === 0)
  await page.press('h')
  const end = await page.evaluate(() => {
    const { scrollTop, scrollHeight, clientHeight } = document.querySelector('.events__list')
    return { scrollTop, left: scrollHeight - clientHeight - scrollTop }
  })
  check('and comes back at the newest event', end.scrollTop > 0 && end.left < 2, end)

  await page.press('Escape')
  await page.waitFor('.bar')
  check('the editor is as it was', (await page.text('.bar')) === before, [before, await page.text('.bar')])
  await sleep(400)
  await shot('back')
}
const seconds = (text) => { const [m, s] = text.split(':').map(Number); return 60 * m + s }

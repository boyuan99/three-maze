// The walker: it runs the task in the picture at four times the speed; then a hundred trials at once,
// whose sums must agree with each other; one of its sessions is watched again; and pressed into the plan
// it goes to a place.
export default async ({ page, shot, check, sleep }) => {
  const cell = (name, part = 'value') => page.text(`.cell.is-${name} .cell__${part}`)
  const first = (text) => Number(/[\d.]+/.exec(text)?.[0])

  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.bar')
  await page.press('F5', { settle: 0 })
  await page.waitFor('.strip:not(.is-idle)', { timeout: 10000 })
  await page.press('g')
  await page.press(']')
  await page.press(']')
  check('time runs four times as fast', (await page.text('.controls__rate')) === '4\u00d7')
  await page.waitFor(() => document.querySelectorAll('.marks .mark').length >= 3, { timeout: 15000, what: 'three trials' })
  await sleep(900)
  const marks = [await page.count('.marks .mark'), await page.count('.marks .mark.is-good')]
  check('the walker has been rewarded in every trial', marks[0] === marks[1], marks)
  await shot('walker')
  await page.press('a', { hold: 300 })
  await sleep(200)
  check('who presses a key walks himself', (await page.count('.controls .is-on')) === 0)

  await page.click('.controls .menu-button[aria-label="Walker"]')
  await page.click('.menu__item>>text=Run many trials')
  await page.waitFor('.dialog')
  check('the walk waits meanwhile', (await cell('time', 'label')) === 'Paused')
  const speed = await page.point('.dialog [aria-label="Speed"]'), pace = () => page.text('.dialog [aria-label="Speed"]'), usual = await pace()
  await page.drag(speed, { x: speed.x + 24, y: speed.y }, { steps: 6, hold: true })
  const pulled = await pace()
  await page.press('Escape')
  await page.release()
  check('Escape gives a dragged number back', pulled !== usual && (await pace()) === usual, [usual, pulled, await pace()])
  await page.click('.dialog__foot button>>text=Run 100')
  await page.waitFor('.outcomes', { timeout: 30000 })
  const pairs = (rows, name, value) => page.evaluate((...at) => [...document.querySelectorAll(at[0])]
    .map(row => [row.querySelector(at[1]).textContent, row.querySelector(at[2]).textContent]), rows, name, value)
  const outcomes = await pairs('.outcomes li', '.outcomes__name', '.outcomes__figure')
  const { Rewards } = Object.fromEntries(await pairs('.dialog .row', '.row__label', '.row__value'))
  const [[best, right]] = outcomes, all = outcomes.reduce((sum, [, count]) => sum + Number(count), 0)
  check('all hundred trials have an outcome', all === 100 && best === 'correct' && Number(right) > 80, outcomes)
  check('there is a reward for every right one', first(Rewards) === Number(right), Rewards)
  check('it got stuck nowhere', (await page.text('.dialog')).includes('nowhere'))
  await shot('summary')

  await page.click('.dialog__foot button>>text=Watch it')
  const replays = () => document.querySelector('.cell.is-time .cell__label')?.textContent === 'Replay'
  await page.waitFor(replays, { what: 'the replay' })
  await sleep(2500)
  check('the session is walked again', (await page.text('.notice')).startsWith('A replay') && first(await cell('speed')) >= 0)
  await shot('replay')
  await page.press('w', { hold: 200 })
  await sleep(200)
  check('a key takes over', (await cell('time', 'label')) === 'Time' && (await page.count('.notice')) === 0)

  // From the beginning, half way up the stem: the plan is 88 px high, the stem in its middle
  await page.press('Home')
  await page.click('.plan svg', { at: [0.5, 0.5] })
  const goes = () => /^[^0]|^0\.[^0]/.test(document.querySelector('.cell.is-speed .cell__value')?.textContent ?? '')
  await page.waitFor(goes, { what: 'the walker to go' })
  const stands = () => document.querySelector('.cell.is-speed .cell__value').textContent.startsWith('0.0')
    && !document.querySelector('.controls .is-on')
  await page.waitFor(stands, { timeout: 12000, what: 'the walker to be there' })
  const left = await page.text('.cell.is-zone .next'), cm = first(left.split('in ')[1])
  check('it stands half way', cm > 70 && cm < 95, left)
  await shot('sent')
}

// The walker in tasks that ask for more than going somewhere: in the arena with the hidden goal the reward is
// for staying at the place, so it waits there; and a whole session of an experiment whose worlds change by
// themselves after ten minutes, with ten seconds of black between them, goes on in the second world.
const at = id => `/designer?example=${encodeURIComponent(`./experiments/${id}/${id}.experiment.json`)}`

export default async ({ page, shot, check, sleep }) => {
  const walkInto = async (id) => {
    await page.goto(at(id))
    await page.waitFor('.bar', { timeout: 10000 })
    await sleep(500)
    await page.press('F5', { settle: 0 })
    await page.waitFor('.strip:not(.is-idle)', { timeout: 15000 })
  }
  await walkInto('hidden-goal-arena')
  await page.press('g')
  await page.press(']')
  await page.press(']')
  await page.waitFor(() => document.querySelectorAll('.marks .mark').length >= 3, { timeout: 25000, what: 'three trials' })
  const marks = [await page.count('.marks .mark'), await page.count('.marks .mark.is-good')]
  check('it was rewarded in every trial', marks[0] === marks[1], marks)
  const left = await page.evaluate(() => [...document.querySelectorAll('.event')].filter(line => /Leaves goal/.test(line.textContent)).length)
  check('it left the goal in none of them', left === 0, left)
  await shot('waited')
  await page.press('Escape')
  await page.waitFor('.bar')

  await walkInto('cue-rotation')
  await page.click('.controls .menu-button[aria-label="Walker"]')
  await page.click('.menu__item>>text=Run many trials')
  await page.waitFor('.dialog')
  await page.click('.dialog .number__field')
  await page.press('Control+a')
  await page.type('700')
  await page.press('Enter')
  await page.click('.dialog__foot button>>text=Run 700')
  await page.waitFor('.outcomes', { timeout: 60000 })
  await sleep(200)
  const said = await page.text('.dialog'), worlds = /cardAhead (\d+) trials, cardLeft (\d+) trials; 1 change/.exec(said)
  check('all the trials that were asked for were run', said.includes('What came of it700 trials'), said)
  check('in both worlds', worlds && Number(worlds[1]) + Number(worlds[2]) === 700, worlds?.[0])
  check('it got stuck nowhere', said.includes('nowhere'))
  const shown = await page.evaluate(() => {
    const box = document.querySelector('.dialog .marks').getBoundingClientRect(), all = [...document.querySelectorAll('.dialog .marks i')]
    return [all.length, all.filter(mark => mark.getBoundingClientRect().bottom <= box.bottom + 0.5).length]
  })
  check('and each of them is to be seen', shown[0] === 700 && shown[1] === 700, shown)
  await shot('session')
}

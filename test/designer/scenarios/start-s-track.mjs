// The S-shaped track from the first page to the walk: its form, folded and winding, with a radius that is too
// tight, the plan that follows every number, the maze in perspective and from above, and what the animal sees
// in a bend. The walker then runs the track to its end, where the reward is. Look at the pictures: a bend must
// look round, from outside and from inside, and nothing may show through its corners.
export const options = { size: '1440x900' }

export default async ({ page, shot, check, sleep }) => {
  const number = async (label, value) => {
    await page.click(`.panel [role=spinbutton][aria-label="${label}"]`)
    await page.press('Control+a')
    await page.type(String(value))
    await page.press('Enter')
  }
  const plan = () => page.text('.panel .plan'), note = () => page.text('.panel__note')
  const has = label => page.count(`.panel [role=spinbutton][aria-label="${label}"]`)

  await page.goto('/designer')
  await page.click('.maze>>text=S-shaped track')
  await page.waitFor('.panel__form')
  const first = await plan()
  check('the plan of the S has its lane, its radius and its width', ['60 cm', '15 cm', '10 cm'].every(length => first.includes(length)), first)
  check('and the length of the way is said', (await note()).includes('274.2 cm'), await note())
  await shot('folded')

  await page.click('.panel .word>>text=Winding')
  check('the winding track has a swing and no lanes', (await has('Swing')) === 1 && (await has('Lane length')) === 0)
  await number('Swing', 75)
  await number('Bends', 4)
  await number('Straight between bends', 10)
  await sleep(200)
  await shot('winding')

  await page.click('.panel .word>>text=Folded')
  await number('Bends', 3)
  await number('Bend radius', 2)
  check('a bend that is too tight says what is used', (await page.text('.field__message')).includes('6 cm is used'), await page.text('.field__message'))
  await sleep(200)
  await shot('tight')
  await number('Bend radius', 12)
  check('the plan follows', (await plan()).includes('12 cm') && (await note()).includes('353.1 cm'), [await plan(), await note()])

  await page.click('.panel__open')
  await page.waitFor('.plate__canvas', { timeout: 10000 })
  await sleep(700)
  check('it has no problems', (await page.text('.bar')).includes('No problems'), await page.text('.bar'))
  await shot('perspective')
  await page.click('.head__group .word>>text=Top')
  await sleep(700)
  await shot('from-above')
  await page.click('.head__group .word>>text=Perspective')

  // The walker runs it; in the middle of a bend, half way between two lanes, the time stands still for a picture
  const heading = () => page.evaluate(() =>
    Number(/-?\d+/.exec(document.querySelector('.cell.is-speed .cell__more')?.textContent.replace('\u2212', '-') ?? '')?.[0]))
  await page.press('F5', { settle: 0 })
  await page.waitFor('.strip:not(.is-idle)', { timeout: 10000 })
  await page.press('g')
  for (const [name, from, to] of [['first-bend', -70, -20], ['second-bend', 110, 60]]) {
    await page.waitFor((from, to) => {
      const text = document.querySelector('.cell.is-speed .cell__more')?.textContent.replace('\u2212', '-') ?? ''
      const now = Number(/-?\d+/.exec(text)?.[0])
      return now > Math.min(from, to) && now < Math.max(from, to)
    }, { args: [from, to], timeout: 20000, what: `the walker in the ${name}` })
    await page.press('Space')
    await sleep(250)
    await shot(name)
    check(`the ${name} is seen from its middle`, Math.abs((await heading()) - (from + to) / 2) < 60, await heading())
    await page.press('Space')
  }
  await page.press(']')
  await page.press(']')
  await page.waitFor(() => document.querySelectorAll('.marks .mark.is-good').length >= 2, { timeout: 20000, what: 'two rewards' })
  check('every run to the end was rewarded', (await page.count('.marks .mark')) === (await page.count('.marks .mark.is-good')))
}

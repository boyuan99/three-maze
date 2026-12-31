// The line at which a trial ends, as a setting of the operator: hallway02 as it ships, whose zones begin where the
// setting "Trial ends at" says. The sheets of the zone and of the setting say so, a zone that is moved or a setting that
// starts elsewhere keep the two together, and in a walk the line moves with the next trial, in the picture and in the plan.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const EXPERIMENT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'public', 'experiments', 'hallway02')
export const options = { size: '1440x900', files: EXPERIMENT }

const NAME = 'hallway02.experiment.json'

export default async ({ page, shot, check, sleep }) => {
  const same = (what, value, expected) => check(what, JSON.stringify(value) === JSON.stringify(expected), value)
  const saved = async () => {
    await page.press('Control+s')
    await page.waitFor(() => !document.querySelector('.file__unsaved'), { what: 'the saved file' })
    return JSON.parse(fs.readFileSync(path.join(page.filesDir, NAME), 'utf8'))
  }
  const sheet = async () => (await page.text('.page__sheet')).replace(/\s+/g, ' ')
  const line = key => page.click(`.contents [data-key="${key}"]`)
  /** Where the zones begin and end along z, in cm from the start. */
  const zones = ({ worlds }) => Object.fromEntries(Object.entries(worlds.hallway.zones).map(([id, { position: [, , z], size: [, , d] }]) => [id, [z - d / 2, z + d / 2]]))
  const events = () => page.evaluate(() => [...document.querySelectorAll('.event .event__text')].map(one => one.textContent.replace(/\s+/g, ' ').trim()))

  await page.goto('/designer')
  await page.waitFor('.start')
  page.answerDialog(NAME)
  await page.press('Control+O')
  await page.waitFor(() => document.title.includes('hallway02'), { what: 'hallway02' })
  await page.waitFor('canvas')
  await sleep(600)
  // One of its zones is 80 m deep, for an animal that falls for 5 s
  await shot('world')
  await line('zone:rewardAhead')
  await page.waitFor(() => document.querySelector('.page__sheet').textContent.includes('Moved by a setting'), { what: 'the sheet of the zone' })
  const text = await sheet()
  check('the zone says which side the setting has, and where', text.includes('Side +zTrial ends at-70cm'), text)
  await shot('zone')

  await page.click('button>>text=Task')
  await page.waitFor('.graph .state')
  await line('variable:trialEndCm')
  await page.waitFor(() => document.querySelector('.page__sheet').textContent.includes('Moves'), { what: 'the sheet of the setting' })
  check('the setting says what it moves, and from when on a change counts', /A change counts.*Next trial.*Moves2 sides of zones/.test(await sheet()), await sheet())
  await shot('setting')
  await page.click('.page__sheet [role="spinbutton"][aria-label="Start value"]')
  await page.type('60')
  await page.press('Enter')
  same('the zones begin where the setting does', zones(await saved()), {
    rewardAhead: [-110, -60], rewardBehind: [60, 110], below: [-110, 110],
  })

  // In a walk the line moves with the next trial
  await page.press('F5', { settle: 0 })
  await page.waitFor('.strip:not(.is-idle)', { timeout: 15000 })
  await sleep(500)
  await page.click('.controls [aria-label="For the operator"]')
  await page.waitFor('.offers')
  await page.click('.offers [role="spinbutton"][aria-label="Trial ends at"]')
  await page.type('30')
  await page.press('Enter')
  await page.waitFor('.offers__waits')
  same('it waits for the next trial', await page.text('.offers__waits'), 'From the next trial on, now 60 cm')
  await shot('waits')
  await page.press('Escape')
  check('the list says it, too', (await events()).includes('Set Trial ends at to 30 cm from the next trial on'), await events())
  await page.press('g')
  await page.press(']')
  await page.waitFor(() => document.querySelector('.cell.is-trial .cell__value').textContent.startsWith('2'), { timeout: 20000, what: 'the second trial' })
  await page.click('.controls [aria-label="For the operator"]')
  await page.waitFor('.offers')
  same('then it counts', [await page.count('.offers__waits'), await page.evaluate(() => document.querySelector('.offers [aria-label="Trial ends at"]').getAttribute('aria-valuenow'))], [0, '30'])
  await shot('moved')
}

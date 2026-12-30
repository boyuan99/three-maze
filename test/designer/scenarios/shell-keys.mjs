// Keys that are held a little long. Windows repeats them after half a second, thirty times a second:
// what moves something on goes on, everything else acts once for each press.
export const options = { size: '1440x900' }

export default async ({ page, shot, check }) => {
  const hold = async (keyCode, modifiers = [], times = 6) => {
    for (let i = 0; i < times; i++) {
      page.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers: i ? [...modifiers, 'isAutoRepeat'] : modifiers })
      await page.sleep(33)
    }
    page.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
    await page.sleep(150)
  }
  /** The value of a field of the data sheet. */
  const figure = label => page.evaluate((label) => {
    const row = [...document.querySelectorAll('.page__sheet .row')].find(r => r.querySelector('.row__label')?.textContent.trim() === label)
    return row?.querySelector('.number__value')?.textContent
  }, label)
  const groups = () => page.evaluate(() => [...document.querySelectorAll('.entry__name')].filter(e => /^group\d*$/.test(e.textContent.trim())).length)
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.plate__canvas')
  await page.click('.entry>>text=stemLeft')
  await page.click('.entry>>text=stemRight', { modifiers: ['control'] })
  await hold('G', ['control'])
  check('a long Ctrl+G makes one group', await groups() === 1, await groups())
  await shot('group')
  await page.press('Control+z')
  check('that is one step', await groups() === 0, await groups())

  const snap = () => page.text('.caption__snap b')
  const on = await snap()
  await hold('S')
  check('a long S switches the snapping once', on !== 'off' && await snap() === 'off', [on, await snap()])
  await hold('S', [], 5)
  check('and the next one switches it back', await snap() === on, await snap())

  await page.click('.entry>>text=stemLeft')
  const before = await figure('Direction')
  await hold('R', [], 3)
  const turned = await figure('Direction')
  check('a long R goes on turning, here three times by 90 degrees', before === '0' && turned === '\u221290', { before, turned })
  await hold('Z', ['control'], 3)
  check('and a long Ctrl+Z goes on taking back', await figure('Direction') === before, await figure('Direction'))
}

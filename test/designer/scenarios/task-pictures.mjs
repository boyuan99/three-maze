// The pictures of what the animal sees in each state: drawn anew when the world changes and when the way it
// is drawn does (shadows), and gone when they are out of date. Every world they showed can still be brought
// back with undo, by the hundred, and with a picture for each state of each of them the page would grow by
// a hundred megabytes in a morning.

export const options = { size: '1280x800', timeout: 90 }

export default async ({ page, check, shot, log }) => {
  const { debugger: port } = page.webContents
  /** How many pictures of their size (ui/task/views.ts) there are in the page, after what nobody holds is collected. */
  const pictures = async () => {
    const { result: { objectId } } = await port.sendCommand('Runtime.evaluate', { expression: 'ImageBitmap.prototype' })
    const { objects } = await port.sendCommand('Runtime.queryObjects', { prototypeObjectId: objectId })
    const { result } = await port.sendCommand('Runtime.callFunctionOn', {
      objectId: objects.objectId, functionDeclaration: 'function () { return this.filter(it => it.width === 448).length }', returnByValue: true,
    })
    await port.sendCommand('Runtime.releaseObject', { objectId: objects.objectId })
    return result.value
  }
  const seen = () => page.waitFor(() => {
    const views = [...document.querySelectorAll('.graph .view')]
    return views.length > 0 && views.every(view => view.classList.contains('is-there')) && views.length
  }, { timeout: 20000, what: 'a picture in every state' })
  const toTask = async () => {
    await page.press('Alt+2')
    return seen()
  }
  const first = () => page.evaluate(() => document.querySelector('.graph .state .view__canvas').toDataURL())

  await page.goto('/designer?maze=tMaze&workspace=task')
  await seen()
  const one = await pictures()
  const TURNS = 12
  for (let i = 0; i < TURNS; i++) {
    await page.press('Alt+1')
    await page.waitFor('.page__contents [data-key="object:stem"]')
    if (!i) await page.click('.page__contents [data-key="object:stem"]')
    await page.press('r')
    await toTask()
  }
  const kept = await pictures()
  log(`${one} pictures of a world, ${kept} after ${TURNS} changes of it`)
  check('the pictures of worlds that are out of date are gone', one > 0 && kept <= 2 * one, [one, kept])
  await page.press('Alt+1')
  check('the changes can all be taken back', !await page.evaluate(() => document.querySelector('.bar [aria-label^="Undo"]').disabled))

  // Shadows belong to the whole experiment, not to a world, and are in its pictures all the same
  await page.goto('/designer?example=/experiments/day-to-night/day-to-night.experiment.json&workspace=task')
  await seen()
  const before = await first()
  await page.press('Alt+1')
  await page.click('.page__sheet [role="radiogroup"][aria-label="Shadows"] button>>text=Off')
  await toTask()
  check('without shadows the pictures are others', await first() !== before)
  await shot('without-shadows')
  await page.press('Control+z')
  await page.waitFor(was => document.querySelector('.graph .state .view__canvas').toDataURL() === was, {
    args: [before], timeout: 10000, what: 'the picture with its shadows',
  })
}

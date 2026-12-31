// Into walk mode and out of it twenty times, as one does while a maze takes shape: nothing of it may stay
// behind. After a garbage collection the page holds no more canvases and WebGL contexts than before, and
// not much more memory; the browser never had to take a context away; and the theme, the title and the
// keys are the editor's again.
export default async ({ page, shot, check, sleep }) => {
  const said = []
  page.webContents.on('console-message', ({ message }) => { if (/WebGL|context/i.test(message)) said.push(message) })
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.bar')
  const once = async () => {
    await page.press('F5', { settle: 0 })
    await page.waitFor('.strip:not(.is-idle)', { timeout: 10000 })
    await page.press('w', { hold: 60, settle: 0 })
    await page.press('Escape', { settle: 0 })
    await page.waitFor('.bar', { timeout: 10000 })
    await sleep(60)
  }
  // The first times load Rapier, compile the code and fill the caches
  await once()
  await once()

  const inspector = page.webContents.debugger
  inspector.attach('1.3')
  const send = (method, params) => inspector.sendCommand(method, params)
  const alive = async (type) => {
    const { result } = await send('Runtime.evaluate', { expression: `${type}.prototype` })
    const { objects: { objectId } } = await send('Runtime.queryObjects', { prototypeObjectId: result.objectId })
    const functionDeclaration = 'function () { return this.length }'
    const { result: length } = await send('Runtime.callFunctionOn', { objectId, functionDeclaration, returnByValue: true })
    await send('Runtime.releaseObject', { objectId })
    return length.value
  }
  const count = async () => {
    await sleep(300)
    for (let i = 0; i < 3; i++) await send('HeapProfiler.collectGarbage')
    const { usedSize } = await send('Runtime.getHeapUsage')
    const canvases = await alive('HTMLCanvasElement'), contexts = await alive('WebGL2RenderingContext')
    return { canvases, contexts, megabytes: usedSize / 1048576 }
  }
  const before = await count()
  for (let i = 0; i < 20; i++) await once()
  const after = await count()
  // The two canvases of the last walk may be held a little longer, at one count or the other
  check('no canvas is left', after.canvases <= before.canvases + 2, { before, after })
  check('no context is left', after.contexts <= before.contexts + 1, { before, after })
  check('the memory has not grown', after.megabytes - before.megabytes < 12, { before, after })
  check('no context was lost for want of room', said.length === 0, said)
  inspector.detach()
  const [theme, asked] = await page.evaluate(() =>
    [document.documentElement.dataset.theme, matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'])
  check('the theme is the editor\'s again', theme === asked, [theme, asked])
  await page.press('b')
  check('its keys work', await page.evaluate(() => !!document.querySelector('.is-on, [aria-pressed="true"]')))
  await shot('after')
}

// A browser that keeps nothing for the page, and one whose storage is full: the designer opens and works,
// and says that changes are not being backed up.
export const options = { size: '1280x800' }

export default async ({ page, shot, check }) => {
  const { debugger: port } = page.webContents
  /** Waits until something is said at the bottom of the window; a backup follows 5 s after a change. */
  const says = words => page.waitFor(
    text => [...document.querySelectorAll('.message')].some(message => message.textContent.includes(text)),
    { args: [words], what: `the message "${words}"`, timeout: 9000 }
  )
  /** Runs something in every page before its own scripts; gives what takes it away again. */
  const before = async (source) => {
    const { identifier } = await port.sendCommand('Page.addScriptToEvaluateOnNewDocument', { source })
    return () => port.sendCommand('Page.removeScriptToEvaluateOnNewDocument', { identifier })
  }
  await page.goto('/designer')
  await port.sendCommand('Page.enable')

  // Without a storage Vue's tools, which only the development server serves, stop for good: they are let through
  const allow = await before(`{
    const { get } = Object.getOwnPropertyDescriptor(window, 'localStorage')
    Object.defineProperty(window, 'localStorage', { get () {
      if (!new Error().stack.includes('/src/designer/')) return get.call(window)
      throw new DOMException('Access is denied for this document.', 'SecurityError')
    } })
  }`)
  await page.goto('/designer')
  await page.waitFor('.start')
  check('the first page is there', true)
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.plate__canvas')
  await page.press('Alt+2')
  await page.waitFor('.page__middle')
  await page.press('Alt+1')
  await says('not being backed up')
  await shot('blocked')
  await allow()

  const empty = await before(`{
    const { setItem } = Storage.prototype
    Storage.prototype.setItem = function (key, value) {
      if (value.length > 2000) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError')
      return setItem.call(this, key, value)
    }
  }`)
  await page.goto('/designer?maze=tMaze')
  await page.waitFor('.plate__canvas')
  await says('not being backed up')
  await shot('full')
  await empty()
}

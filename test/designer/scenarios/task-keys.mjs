// The Task workspace with the keyboard alone: the list with the line the keys are on, its parts folded
// and opened, a new name, the menu key; an action put before another one, and the order in which two
// transitions are tried; what was found; a name typed from the table of states while the list is closed.
export const options = { size: '1280x800', timeout: 90 }

export default async ({ page, shot, check }) => {
  const label = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent.trim() ?? '')
  const cursor = () => page.evaluate(() => document.querySelector('.contents .is-cursor')?.dataset.key ?? null)
  const is = async (what, now, expected) => check(what, await now() === expected, await now())
  /** With the Tab key to a control. */
  const tabTo = async (words, most = 90) => {
    for (let i = 0; i < most; i++) {
      if ((await label()).startsWith(words)) return
      await page.press('Tab', { settle: 0 })
    }
    throw new Error(`the Tab key never came to "${words}"`)
  }
  const list = selector => page.evaluate(
    selector => [...document.querySelectorAll(selector)].map(el => el.getAttribute('aria-label')), selector
  )
  const ACTIONS = '.page__sheet .actions__list [aria-label^="Remove: "]', WAYS = '.page__sheet .flow'

  await page.goto('/designer?maze=tMaze&workspace=task')
  await page.waitFor('.graph .state', { timeout: 20000 })
  await tabTo('Contents of the task')
  await is('one sees where one has come', cursor, 'trials')
  await shot('the-list')
  await page.press('ArrowDown')
  await page.press('ArrowDown')
  await is('down to the first state', cursor, 'state:choose')
  check('its sheet is there', (await page.text('.page__sheet h2, .page__sheet .head__name')).includes('choose'))
  await page.press('ArrowLeft')
  await is('left to the title above it', cursor, 'section:states')
  await page.press('ArrowLeft')
  check('and left again folds it', await page.count('.contents [data-key="state:choose"]') === 0)
  await page.press('ArrowRight')
  await page.press('ArrowRight')
  await is('right opens it and goes in', cursor, 'state:choose')
  await page.press('ArrowDown')
  await page.press('F2')
  await page.waitFor('.line__input input, input.line__input')
  await page.press('Control+a')
  await page.type('decide')
  await page.press('Enter')
  await page.waitFor('.contents [data-key="state:decide"]')
  await is('after a new name the keys go on from there', cursor, 'state:decide')
  await page.press('Shift+F10')
  await page.waitFor('.popover .menu__item, .menu__item')
  await shot('the-menu-key')
  await page.press('Escape')

  // What is tried first
  const ways = await list(WAYS)
  await tabTo('More about this transition')
  await page.press('Alt+ArrowDown')
  await page.sleep(100)
  check('the first way out is the second now', (await list(WAYS))[1]?.includes('end the trial correct') ?? false, await list(WAYS))
  await is('and the keys are still on it', label, 'More about this transition')
  await shot('another-order')
  await page.press('Alt+ArrowUp')
  await page.sleep(100)
  check('and the first again', JSON.stringify(await list(WAYS)) === JSON.stringify(ways), await list(WAYS))

  // What is done first
  await page.press('Shift+Tab')
  await tabTo('Contents of the task', 200)
  await page.press('ArrowDown')
  await is('the next state', cursor, 'state:betweenTrials')
  const actions = await list(ACTIONS)
  await tabTo('Remove: freeze')
  await page.press('Alt+ArrowUp')
  await page.sleep(100)
  const moved = await list(ACTIONS)
  check('an action goes one up', moved.indexOf('Remove: freeze') === actions.indexOf('Remove: freeze') - 1, moved)
  await is('and the keys with it', label, 'Remove: freeze')
  await page.press('Control+z')
  await page.sleep(100)
  check('undo puts it back', JSON.stringify(await list(ACTIONS)) === JSON.stringify(actions), await list(ACTIONS))

  // What was found is a line like any other
  await page.press('Control+f')
  await page.type('decide')
  await page.press('ArrowDown')
  await is('down to what was found', cursor, 'state:decide')
  await page.press('F2')
  await page.waitFor('.line__input input, input.line__input')
  await shot('a-name-for-what-was-found')
  await page.press('Control+a')
  await page.type('weigh')
  await page.press('Enter')
  await page.sleep(100)
  const name = () => page.evaluate(() => document.querySelector('.page__sheet .head__name')?.textContent.trim())
  await is('and can be given another name', name, 'weigh')

  // A name is typed in the list: where that is closed it is opened for it, and not whenever it opens the next time
  await page.click('.word>>text=Table')
  await page.click('.state-cell__name>>text=weigh')
  await page.press('Control+1')
  check('the list is closed', await page.count('.contents') === 0)
  await page.press('F2')
  check('F2 opens it with the name as a field', await page.count('.contents .line__input') === 1)
}

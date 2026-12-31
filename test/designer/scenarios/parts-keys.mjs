// The basic parts by the keyboard, and the one way Escape, Enter and Tab go in all of them: Escape takes
// back or closes the innermost thing and nothing else, Enter chooses or keeps, Tab stays in what lies
// over the page, and the focus is never lost: it goes back to where it was.
export const options = { size: '1500x940' }

export default async ({ page, check }) => {
  await page.goto('/test/ui/parts.html')
  await page.waitFor('body[data-ready="1"]')
  /** What has the focus: its accessible name, else its words, else its class. */
  const focus = () => page.evaluate(() => {
    const at = document.activeElement
    if (!at || at === document.body) return 'nothing'
    return at.getAttribute('aria-label') ?? (at.matches('.popover, .dialog') ? at.className.split(' ')[0] : at.textContent.trim().slice(0, 30))
  })
  const marked = () => page.evaluate(() => {
    const holder = document.activeElement, line = document.getElementById(holder?.getAttribute('aria-activedescendant') ?? '')
    return line?.querySelector('.menu__label, .list__label')?.textContent ?? line?.textContent.trim() ?? null
  })
  const log = () => page.evaluate(() => document.querySelector('.log').textContent.split('\n')[0])
  const is = async (name, what, wanted) => {
    const got = await what()
    check(name, JSON.stringify(got) === JSON.stringify(wanted), { got, wanted })
  }
  const { debugger: port } = page.webContents
  if (!port.isAttached()) port.attach('1.3')
  /** Enter as a keyboard gives it, with the character that presses the button that has the focus by then. */
  const enter = async () => {
    const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 }
    await port.sendCommand('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', unmodifiedText: '\r', ...key })
    await port.sendCommand('Input.dispatchKeyEvent', { type: 'keyUp', ...key })
  }
  const press = async (...keys) => {
    for (const key of keys) key === 'Enter' ? await enter() : await page.press(key)
    await page.sleep(40)
  }
  const at = name => page.waitFor((name) => {
    const box = document.querySelector(`[aria-label="${name}"]`)?.getBoundingClientRect()
    return box && { x: box.right - 10, y: box.top + box.height / 2 }
  }, { args: [name] })
  const value = name => () => page.evaluate(name => document.querySelector(`[role="spinbutton"][aria-label="${name}"]`)?.getAttribute('aria-valuenow'), name)

  // ---- a menu ----
  await page.click('.menu-button.file')
  await page.waitFor('.menu')
  await is('a menu that a press opened has no line marked', marked, null)
  await press('Escape')
  await is('Escape gives the focus back to what opened a menu', focus, 'File')
  await press('ArrowDown')
  await is('one that a key opened has its first', marked, 'Duplicate')
  await press('ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowDown')
  await is('the arrows pass over titles and rules', marked, 'Snap to objects')
  await press('ArrowDown')
  await is('and over what cannot be chosen', marked, 'Delete')
  await press('ArrowDown')
  await is('and go on round the end', marked, 'Duplicate')
  await press('End')
  await is('End goes to the last', marked, 'Delete')
  await press('s')
  await is('a letter goes to a line that begins with it', marked, 'Snap to grid')
  await press('s')
  await is('the same letter again to the next', marked, 'Snap to objects')
  await press('a', 'ArrowRight')
  await is('Right opens the menu inside, its first line marked', marked, 'Left edges')
  await press('ArrowLeft')
  await is('Left closes only that one', marked, 'Align')
  await press('ArrowRight', 'Enter')
  await is('Enter does it', log, 'left edges')
  await is('and the focus is back where it was', focus, 'File')
  await press('ArrowDown', 'Tab')
  check('Tab closes a menu', await page.count('.menu') === 0)
  await is('and goes back, too', focus, 'File')

  // ---- a picker ----
  await page.click('.picker.shading')
  await press('m')
  await is('letters find an option', marked, 'Matte')
  await press('End')
  await is('End passes over one that cannot be chosen', marked, 'Standard')
  await press('Home', 'ArrowDown', 'Enter')
  check('Enter chooses it', (await page.text('.picker.shading')).trim() === 'Matte')
  await is('and the focus goes back to the field', focus, 'Shading')
  await page.click('.picker.material')
  await page.type('cue')
  await press('ArrowDown', 'ArrowDown')
  await is('in a long list one types and goes on with the arrows', marked, 'cueThree')
  await press('Escape')
  await is('Escape leaves the old choice', async () => [(await page.text('.picker.material')).trim(), await focus()], ['stemGrating', 'Material'])

  // ---- a number ----
  await page.click(await at('Height'))
  await press('Control+A')
  await page.type('2*6')
  await press('Enter')
  await is('Enter keeps what was typed', value('Height'), '12')
  // Else the next key for the view, 1 for instance, would be typed into it
  await is('opened with the mouse, the field gives the keys back to the page', focus, 'nothing')
  await page.evaluate(() => document.querySelector('[role="spinbutton"][aria-label="Height"]').focus())
  await press('Enter', 'Enter')
  await is('opened with a key, it keeps them', focus, 'Height')
  await press('ArrowUp', 'Shift+ArrowUp')
  await is('arrows step it', value('Height'), '23')
  await press('5')
  await press('Escape')
  await is('Escape puts the old number back', value('Height'), '23')
  const height = await at('Height')
  await page.drag(height, { x: height.x + 60, y: height.y }, { steps: 6, hold: true })
  await is('a drag shows as it goes', value('Height'), '37')
  await press('Escape')
  await is('Escape in a drag puts it back', value('Height'), '23')
  await page.release()
  await is('letting go after that does nothing', value('Height'), '23')
  await page.drag(height, { x: height.x + 60, y: height.y }, { steps: 1, hold: true })
  await is('a hand that goes there at once gets as far', value('Height'), '37')
  await press('Escape')
  await page.release()

  // ---- a name ----
  await page.click('button.name__text')
  await press('Control+A')
  await page.type('2nd')
  await press('Enter')
  check('Enter says why a name cannot be taken', (await page.text('.name__reason')) === 'A name starts with a letter')
  await press('Escape')
  await is('Escape puts the old name back, and the focus on it', focus, 'stemLeft: rename')
  await press('Enter')
  await press('Control+A')
  await page.type('stemWest')
  await press('Enter')
  await is('Enter takes a good one', focus, 'stemWest: rename')

  // ---- the page's own shortcuts from within a field ----
  await page.evaluate(() => {
    window.heard = []
    addEventListener('keydown', (event) => { if (!/^(Control|Shift|Alt)$/.test(event.key)) window.heard.push(`${event.ctrlKey ? 'Ctrl+' : ''}${event.key}`) })
  })
  const fields = [await at('Height'), await page.waitFor(() => {
    const box = document.querySelector('button.name__text').getBoundingClientRect()
    return { x: box.left + 20, y: box.top + 15 }
  }), await page.waitFor(() => {
    const box = document.querySelector('.text-input.name input').getBoundingClientRect()
    return { x: box.right - 10, y: box.top + 10 }
  })]
  for (const field of fields) {
    await page.click(field)
    await press('a', 'Delete', 'Control+S')
    await press('Escape')
  }
  await is('Ctrl+S is heard from every kind of field, letters and Delete from none', () => page.evaluate(() => window.heard), ['Ctrl+s', 'Ctrl+s', 'Ctrl+s'])

  // ---- a dialog ----
  await page.click('.open-dialog')
  await page.sleep(80)
  await is('a dialog begins where it is marked', focus, 'Copies')
  await page.click({ x: 20, y: 700 })
  await is('a press beside it changes nothing', async () => [await page.count('.dialog'), await focus()], [1, 'Copies'])
  await page.click('.dialog-name')
  await press('Control+A')
  await page.type('ring')
  await press('Enter')
  await press('Tab')
  await is('after Enter in a text Tab goes on from there', focus, 'Cancel')
  await press('Tab', 'Tab')
  await is('and round the dialog', focus, 'Close')
  await press('Shift+Tab')
  await is('in both directions', focus, 'Make 7 copies')
  await press('Enter', 'Enter', 'Space')
  await is('a button at work is not pressed twice', () => page.evaluate(() => document.querySelector('.log').textContent.split('\n').filter(line => line === 'made').length), 1)
  await is('and keeps the focus', focus, 'Make 7 copies')
  await page.click('.picker.in-dialog')
  await press('Escape')
  await is('Escape closes the list in a dialog, not the dialog', async () => [await page.count('.list'), await page.count('.dialog')], [0, 1])
  await page.click('.dialog-name')
  await page.type('x')
  await press('Escape')
  await is('Escape in a text of a dialog puts the text back', () => page.evaluate(() => document.querySelector('.dialog-name input').value), 'ring')
  await press('Escape')
  await is('the next one closes the dialog', async () => [await page.count('.dialog'), await focus()], [0, 'Open a dialog'])
}

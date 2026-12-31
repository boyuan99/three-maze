'use strict'
// Does what a file of hands/ says, with real keys and presses (README.md, Working the page).
const { pathToFileURL } = require('url')
const path = require('path')

const quoted = JSON.stringify

module.exports = async function hands ({ task: { file, parts, size }, createPage, errors }) {
  const page = await createPage(...size), { window } = page, { webContents } = window
  // On a PC that is busy the page is late, or the next step is. So the time of the page goes on only while a step waits for it
  const run = code => page.run(`clock.during(() => (0, eval)(${quoted(code)}))`), wait = ms => run(`clock.pass(${ms})`)
  const send = event => webContents.sendInputEvent(event)
  /**
   * The same with a time of its own, `after` so many ms from `from`: whether two presses are one hangs on how far apart they were made. Resolves
   * when the page has heard it
   */
  const sendAt = (from, after, method, ...events) =>
    Promise.all(events.map(event => webContents.debugger.sendCommand(`Input.${method}`, { ...event, timestamp: (from + after) / 1000 }).catch(() => {})))
  /** The page has heard all that was sent: the key that comes behind it does nothing, but it is answered */
  const heard = () => sendAt(Date.now(), 0, 'dispatchKeyEvent', { type: 'keyUp', key: 'Unidentified' })
  let checks = 0, failed = 0
  const lines = [], say = line => lines.push(line)

  const it = {
    run, wait, window,
    /** A state, whose time goes on; '' for the window at rest, which keeps what one chooses */
    async open (name, more = '') {
      await page.open(`${name ? `state=${name}&` : ''}theme=light&held${more}`)
      send({ type: 'mouseMove', x: 5, y: 5 })
      await wait(500) // what has just come takes no press yet
    },
    // ---- what stands there ----
    text: selector => run(`document.querySelector(${quoted(selector)})?.innerText.replace(/\\s+/g, ' ').trim() ?? null`),
    has: selector => run(`document.querySelector(${quoted(selector)}) !== null`),
    count: selector => run(`document.querySelectorAll(${quoted(selector)}).length`),
    value: selector => run(`document.querySelector(${quoted(selector)})?.value`),
    /** Until there is such a thing on the page, for which a busy PC takes its time */
    async until (selector) { for (let left = 100; left && !await it.has(selector); left--) await wait(100) },
    /** The data-key of what has the keyboard, else its tag */
    focused: () => run('document.activeElement?.dataset?.key ?? document.activeElement?.tagName'),
    /** Something of the page or the pretended PC: `code` has control, view, session, world and backend */
    state: code => run(`(() => { const { control, world } = globalThis.hands, { view } = control, session = control.session.value, { backend } = world; return ${code} })()`),
    // ---- hands ----
    at: selector => run(`(() => {
      const element = document.querySelector(${quoted(selector)})
      if (!element) return null
      element.scrollIntoView({ block: 'nearest' })
      const { left, top, width, height } = element.getBoundingClientRect()
      return [Math.round(left + width / 2), Math.round(top + height / 2)]
    })()`),
    async move (x, y) {
      send({ type: 'mouseMove', x, y })
      await heard()
      await wait(60)
    },
    /** `where`: a selector, or a place. `times`: so often, `gap` ms apart. `from`: made at that time, of which the page hears now */
    async press (where, { times = 1, gap = 60, button = 'left', after = 120, from = Date.now() } = {}) {
      const place = Array.isArray(where) ? where : await it.at(where)
      if (!place) throw new Error(`nothing is ${where}`)
      const [x, y] = place
      await sendAt(from, 0, 'dispatchMouseEvent', { type: 'mouseMoved', x, y })
      for (let i = 0; i < times; i++) {
        await sendAt(from, i * gap, 'dispatchMouseEvent', ...['mousePressed', 'mouseReleased'].map(type => ({ type, x, y, button, clickCount: i + 1 })))
        await wait(gap)
      }
      await wait(after)
    },
    /** 'g', ['control']. `types`: its letter arrives, too, as it does in a field. `times`, `gap`, `from`: as for a press, of a letter */
    async key (keyCode, modifiers = [], { types = keyCode.length === 1 && !modifiers.some(one => one !== 'shift'), pause = 120, times = 1, gap = 120, from } = {}) {
      // In a field it is the browser that copies and pastes, whatever clipboard the page has been given (electron.cjs)
      if (modifiers.includes('control') && /^[cvx]$/i.test(keyCode)) throw new Error(`Ctrl ${keyCode} would use the clipboard of whoever works at this computer`)
      if (times > 1 || from) {
        from ??= Date.now()
        const code = keyCode.toUpperCase(), held = (modifiers.includes('control') ? 2 : 0) + (modifiers.includes('shift') ? 8 : 0)
        const event = { key: keyCode, code: `Key${code}`, windowsVirtualKeyCode: code.charCodeAt(0), modifiers: held }
        for (let i = 0; i < times; i++) {
          await sendAt(from, i * gap, 'dispatchKeyEvent', { type: 'rawKeyDown', ...event }, { type: 'keyUp', ...event })
          await wait(gap)
        }
        return wait(pause)
      }
      send({ type: 'keyDown', keyCode, modifiers })
      // A button is pressed by the character of the Enter key, not by its going down
      if (keyCode === 'Enter' || keyCode === 'Space' || types) send({ type: 'char', keyCode, modifiers })
      send({ type: 'keyUp', keyCode, modifiers })
      await heard()
      await wait(pause)
    },
    async hold (keyCode, modifiers, times) {
      for (let i = 0; i < times; i++) {
        const held = { keyCode, modifiers: i ? [...modifiers, 'isAutoRepeat'] : modifiers }
        send({ type: 'keyDown', ...held })
        if (keyCode === 'Enter') send({ type: 'char', ...held })
        await wait(60)
      }
      send({ type: 'keyUp', keyCode, modifiers })
      await heard()
      await wait(150)
    },
    /** Letters, figures and signs, `gap` ms apart: too near to each other to be keys of the steps */
    async write (words, gap = 30) {
      const from = Date.now()
      for (const [i, letter] of [...words].entries()) {
        const code = letter === ' ' ? 'Space' : /\d/.test(letter) ? `Digit${letter}` : /[a-z]/i.test(letter) ? `Key${letter.toUpperCase()}` : '', event = { key: letter, code, modifiers: /[A-Z]/.test(letter) ? 8 : 0 }
        await sendAt(from, i * gap, 'dispatchKeyEvent', { type: 'keyDown', text: letter, ...event }, { type: 'keyUp', ...event })
        await wait(gap)
      }
      await wait(120)
    },
    /** Lets so many seconds pass at once, with all that happens in them */
    async later (seconds) {
      await run(`clock.advanceTo(clock.now() + ${1000 * seconds})`)
      await wait(150)
    },
    /** From here on the window of the results is worked, which the control window has opened, in its place */
    async results () {
      await run('showResults()')
      await wait(500) // what has just come takes no press yet
    },
    /** Of the errors of the page since the last part those that were meant to be */
    forgive (words) { for (let i = errors.length - 1; i >= 0; i--) if (words.test(errors[i])) errors.splice(i, 1) },
    check (what, got, wanted) {
      checks++
      const good = wanted instanceof RegExp ? wanted.test(String(got)) : typeof wanted === 'function' ? wanted(got) : got === wanted
      if (good) return
      failed++
      say(`  NOT  ${what}: got ${quoted(got)}, wanted ${wanted}`)
    }
  }

  const { default: all } = await import(pathToFileURL(file).href)
  await page.open('still')
  await run('localStorage.clear()')
  for (const name of parts) {
    const before = failed, began = Date.now(), at = lines.length
    try {
      await all[name](it)
    } catch (error) {
      failed++
      say(`  broke: ${error.message}`)
    }
    for (const error of errors.splice(0)) {
      failed++
      say(`  the page: ${error}`)
    }
    lines.splice(at, 0, `${failed === before ? 'ok  ' : 'FAIL'} ${name} (${((Date.now() - began) / 1000).toFixed(1)} s)`)
  }
  console.log([...lines, `${path.basename(file)}: ${checks} checks, ${failed} failed`].join('\n'))
  return failed === 0
}

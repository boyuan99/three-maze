// A monkey at the mouse and the keys: fast, thoughtless, real input. It drags and lets go outside, turns
// the camera while it draws, undoes in the middle of a gesture, deletes what it points at, changes tool,
// world, view, look and size of the plate, and now and then the graphics context is lost. What must hold
// afterwards: no error, the document takes a change, and undo leads back to the very first text.
//
// It is the same monkey every time: SEEDS and STEPS in the environment ask for others.
import { open, settled } from './tools-select.mjs'

export const options = { timeout: '90' }

const KEYS = [
  'v', 'b', 'f', 'w', 'c', 'o', 'p', 'z', 'n', 'l', 'm', '1', '2', '3', '4', '5', '0', '.', 'x', 's', 'g', 'h',
  'Escape', 'Escape', 'Return', 'Backspace', 'Delete', 'Tab', 'Left', 'Up', 'Home',
  'Control+z', 'Control+z', 'Control+Shift+z', 'Control+d', 'Control+c', 'Control+v', 'Control+a', 'Control+g',
  'Control+x',
]
const LOOKS = [
  { shading: 'stimulus' }, { shading: 'studio' }, { theme: 'dark' }, { theme: 'light' }, { cutaway: false },
  { cutaway: true },
]
const MAZES = ['tMaze', 'yMaze', 'gridMaze', 'figureEight']

/** The same numbers for the same seed, 0 to 1. */
function numbers (seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

export default async ({ page, shot, check, log }) => {
  const seeds = (process.env.SEEDS ?? '1,2,3').split(',').map(Number)
  const steps = Number(process.env.STEPS ?? 160)
  const web = page.webContents, send = event => web.sendInputEvent(event)
  for (const seed of seeds) {
    const random = numbers(seed * 7919), any = list => list[Math.floor(random() * list.length)]
    await open(page, `maze=${MAZES[seed % MAZES.length]}`)
    await page.evaluate(() => {
      window.errors = []
      addEventListener('error', event => window.errors.push(event.message))
      addEventListener('unhandledrejection', event => window.errors.push(String(event.reason)))
    })
    const first = await page.evaluate(() => window.lab.model.text())
    let x = 800, y = 500, held = null, modifiers = []
    const done = []
    const mouse = (type, button = held ?? 'left', clickCount = 1) => send({
      type, x, y, button, clickCount, modifiers: [...modifiers, ...(held ? [`${held}ButtonDown`] : [])],
    })
    const DEEDS = [
      [42, function move () {
        const [dx, dy] = [random() * 160 - 80, random() * 160 - 80], n = 1 + Math.floor(random() * 5)
        for (let k = 0; k < n; k++) {
          x = Math.max(1, Math.min(1598, Math.round(x + dx / n)))
          y = Math.max(1, Math.min(998, Math.round(y + dy / n)))
          mouse('mouseMove')
        }
      }],
      [14, function button () {
        if (held) {
          mouse('mouseUp')
          held = null
          return
        }
        modifiers = any([[], [], [], ['shift'], ['control'], ['alt']])
        const next = any(['left', 'left', 'left', 'left', 'right', 'middle'])
        mouse('mouseDown', next)
        held = next
      }],
      [6, function click () {
        if (held) return
        x = Math.round(80 + random() * 1440)
        y = Math.round(40 + random() * 900)
        mouse('mouseMove')
        for (let count = 1; count <= any([1, 1, 2]); count++) {
          mouse('mouseDown', 'left', count)
          mouse('mouseUp', 'left', count)
        }
      }],
      [4, function wheel () {
        send({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: any([-240, -120, 120, 240]), canScroll: true })
      }],
      [27, function key () {
        const parts = any(KEYS).split('+'), keyCode = parts.pop()
        const chord = parts.map(part => part.toLowerCase())
        send({ type: 'keyDown', keyCode, modifiers: chord })
        if (keyCode.length === 1 && !chord.length) send({ type: 'char', keyCode })
        send({ type: 'keyUp', keyCode, modifiers: chord })
        return parts.concat(keyCode).join('+')
      }],
      [2, async function world () {
        await page.evaluate(() => {
          const { doc } = window.lab.model
          const other = Object.keys(doc.file.worlds).find(name => name !== doc.worldId)
          // In the middle of a gesture the document says no; the shell asks it the same way
          try {
            if (other) doc.enter(other)
            else window.lab.run('world-duplicate')
          } catch (error) {
            if (!/gesture/.test(error.message)) throw error
          }
        })
      }],
      [2, async function size () { await page.resize(any([900, 1200, 1600]), any([620, 800, 1000])) }],
      [2, async function look () {
        const change = any(LOOKS)
        await page.evaluate(change => window.lab.set(change), change)
        return JSON.stringify(change)
      }],
      [1, async function lose () {
        await page.evaluate(() => {
          const lost = document.querySelector('#view').getContext('webgl2').getExtension('WEBGL_lose_context')
          lost.loseContext()
          setTimeout(() => lost.restoreContext(), 60)
        })
        await page.waitFor(
          () => !document.querySelector('#view').getContext('webgl2').isContextLost(), { timeout: 5000 },
        )
      }],
    ]
    const all = DEEDS.reduce((sum, [share]) => sum + share, 0)
    for (let i = 0; i < steps; i++) {
      let at = random() * all
      const [, deed] = DEEDS.find(([share]) => (at -= share) < 0)
      done.push(`${deed.name} ${(await deed()) ?? ''}`.trim())
      if (random() < 0.25) await page.sleep(Math.floor(random() * 30))
      const errors = await page.evaluate(() => window.errors.splice(0))
      if (errors.length) {
        check(`seed ${seed}, step ${i}: no error`, false, [errors, done.slice(-14)])
        await shot(`error-${seed}-${i}`)
        break
      }
    }
    if (held) mouse('mouseUp')
    held = null
    await settled(page)
    await page.evaluate(() => window.lab.viewport.cancel())
    const free = await page.evaluate(() => {
      try {
        window.lab.model.doc.edit('Probe', () => {})
        return true
      } catch (error) { return error.message }
    })
    check(`seed ${seed}: the document is free`, free === true, [free, done.slice(-20)])
    await settled(page)
    await shot(`end-${seed}`)
    const { undone, same } = await page.evaluate((first) => {
      let undone = 0
      while (window.lab.model.doc.undo()) undone++
      return { undone, same: window.lab.model.text() === first }
    }, first)
    check(`seed ${seed}: undo leads back to the first text`, same, undone)
    log(`seed ${seed}: ${done.length} deeds, ${undone} undo steps`)
    await page.resize(1600, 1000)
  }
}

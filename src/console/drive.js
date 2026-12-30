/**
 * Keys and mouse in the place of the treadmill, for a rehearsal (backend/src/rehearsal.py).
 *
 *   const detach = attachDrive(window, data => backend.send('drive', data), { mouse: canvas })
 *   detach()
 *
 * W and S or the arrows up and down run forward and back, the arrows left and right turn, A and D go
 * sideways; with Shift the animal is fast, with C slow. After a click on `mouse` the mouse turns it as well,
 * until Escape gives the pointer back. A window without `mouse` keeps its pointer.
 *
 * It sends { forward, left, turn }, each from -1 to 1 of full speed, at every change and 20 times a second as
 * long as the animal moves, and once when it stops. Should that last message be lost, the backend stops the
 * animal half a second after the one before.
 */

const FAST = 1, RUNNING = 0.6, SLOW = 0.2 // of full speed: 50, 30 and 10 cm/s
const EVERY_MS = 50
const MOUSE_PX = 50 // to the side in this time turn the animal at full speed, so about 8 px turn it by a degree
const MOUSE_AHEAD_PX = 15 * MOUSE_PX // what the animal has still to turn after a quick move: 90 degrees at most

const KEYS = {
  KeyW: ['forward', 1], ArrowUp: ['forward', 1], KeyS: ['forward', -1], ArrowDown: ['forward', -1],
  KeyA: ['left', 1], KeyD: ['left', -1], ArrowLeft: ['turn', 1], ArrowRight: ['turn', -1]
}
const SPEEDS = { ShiftLeft: FAST, ShiftRight: FAST, KeyC: SLOW }

const limited = (value, most) => Math.max(-most, Math.min(most, value))

/** Whether the keys belong to this element, because a person types into it or chooses with them */
export const isField = (element) => element?.isContentEditable || /^(TEXTAREA|SELECT)$/.test(element?.tagName) ||
  (element?.tagName === 'INPUT' && !/^(button|checkbox|color|file|image|reset|submit)$/.test(element.type))

/**
 * @param {Window} target the window whose keys count
 * @param {(data: { forward: number, left: number, turn: number }) => void} send
 * @param {{ mouse?: HTMLElement }} [options]
 * @returns {() => void} ends it
 */
export function attachDrive(target, send, { mouse } = {}) {
  const { document } = target
  const listeners = new AbortController()
  const listen = (where, type, handler) => where.addEventListener(type, handler, { signal: listeners.signal })
  const held = new Set() // the codes of the keys that are down
  let mousePx = 0 // to the right, of which the animal knows nothing yet
  let moved = false // whether the last message moved the animal
  let timer = null // for the next message, while it moves

  function tell() {
    clearTimeout(timer)
    const speed = [...held].map(code => SPEEDS[code]).find(Boolean) ?? RUNNING
    const parts = { forward: 0, left: 0, turn: 0 }
    for (const code of held) if (KEYS[code]) parts[KEYS[code][0]] += KEYS[code][1]
    const px = limited(mousePx, MOUSE_PX)
    mousePx -= px
    const data = {
      forward: speed * limited(parts.forward, 1),
      left: speed * limited(parts.left, 1),
      turn: limited(parts.turn - px / MOUSE_PX, 1)
    }
    const moves = Boolean(data.forward || data.left || data.turn)
    if (moves || moved) send(data)
    moved = moves
    timer = moves ? setTimeout(tell, EVERY_MS) : null
  }

  function letGo() {
    held.clear()
    mousePx = 0
    tell()
  }

  listen(target, 'keydown', (event) => {
    const { code } = event
    if (code === 'Escape' && mouse && document.pointerLockElement === mouse) document.exitPointerLock()
    if (!KEYS[code] && !SPEEDS[code]) return
    if (event.ctrlKey || event.altKey || event.metaKey || isField(event.composedPath()[0])) return
    if (event.defaultPrevented) return // a part of the page has used it, such as a list with the arrows
    event.preventDefault() // the arrows would scroll the page
    if (held.has(code)) return // the key repeats itself
    held.add(code)
    tell()
  })
  // Also of a key that was pressed before a field got the focus
  listen(target, 'keyup', ({ code }) => { if (held.delete(code)) tell() })
  listen(target, 'blur', letGo) // from now on another window gets the keys, their release included

  if (mouse) {
    // It is refused, for example, just after Escape
    listen(mouse, 'click', () => { Promise.resolve(mouse.requestPointerLock()).catch(() => {}) })
    listen(document, 'mousemove', ({ movementX }) => {
      if (document.pointerLockElement !== mouse || !movementX) return
      mousePx = limited(mousePx + movementX, MOUSE_AHEAD_PX)
      if (!timer) tell()
    })
  }

  return () => {
    listeners.abort()
    if (mouse && document.pointerLockElement === mouse) document.exitPointerLock()
    letGo()
  }
}

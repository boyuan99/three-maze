/**
 * Keys and mouse in the place of the treadmill, for a rehearsal (backend/src/rehearsal.py, and of v1
 * threemaze/runtime/rehearsal.py).
 *
 *   const detach = attachDrive(window, data => backend.send('drive', data), { mouse: canvas, look })
 *   detach()
 *
 * W and S or the arrows up and down run forward and back, the arrows left and right turn, A and D go
 * sideways; with Shift the animal is fast, with C slow.
 *
 * The window that shows what the animal sees gives `mouse` and `look` as well (src/rehearsal/mouseLook.ts): after a
 * click on `mouse` the mouse turns it, until Escape gives the pointer back. As long as the window has the pointer, mouse
 * and arrows turn the picture there and then, the mouse by RAD_PER_PX and as fast as it goes. The control window gives
 * neither: its picture is behind, and the mouse would feel so.
 *
 * It sends { forward, left, turn }, each from -1 to 1 of full speed, at every change and 20 times a second as
 * long as the animal moves, and once when it stops. Should that last message be lost, whoever has the ball stops the
 * animal half a second after the one before. With `look` each message also has { look }, what mouse and arrows have
 * turned the picture by in all, rad to the left: the ball turns by what of that it has not turned yet.
 */

const FAST = 1, RUNNING = 0.6, SLOW = 0.2 // of full speed: 50, 30 and 10 cm/s
const EVERY_MS = 50
const RAD_PER_PX = 0.0022 // 8 px a degree, as usual in games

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
 * @param {(data: { forward: number, left: number, turn: number, look?: number }) => void} send
 * @param {{ mouse: HTMLElement, look: import('../rehearsal/mouseLook.ts').MouseLook }} [view]
 * @returns {() => void} ends it
 */
export function attachDrive(target, send, { mouse, look } = /** @type {any} */ ({})) {
  const { document } = target
  const listeners = new AbortController()
  const listen = (where, type, handler) => where.addEventListener(type, handler, { signal: listeners.signal })
  const held = new Set() // the codes of the keys that are down
  let moved = false // whether the last message moved the animal
  let told = 0 // the last `look` in a message
  let timer = null // for the next message, while it moves

  function tell() {
    clearTimeout(timer)
    const speed = [...held].map(code => SPEEDS[code]).find(Boolean) ?? RUNNING
    const parts = { forward: 0, left: 0, turn: 0 }
    for (const code of held) if (KEYS[code]) parts[KEYS[code][0]] += KEYS[code][1]
    const turn = limited(parts.turn, 1), looks = Boolean(look) && document.pointerLockElement === mouse
    look?.spin(looks ? turn : 0)
    const data = {
      forward: speed * limited(parts.forward, 1),
      left: speed * limited(parts.left, 1),
      turn: looks ? 0 : turn,
      ...(look && { look: look.total })
    }
    const moves = Boolean(data.forward || data.left || turn)
    if (moves || moved || (look && data.look !== told)) send(data)
    moved = moves
    told = data.look ?? 0
    timer = moves ? setTimeout(tell, EVERY_MS) : null
  }

  function letGo() {
    held.clear()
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
    const take = async (how) => mouse.requestPointerLock(how)
    // As the hand moves it, without what Windows adds to a quick move; not every computer can do that
    listen(mouse, 'click', () => { take({ unadjustedMovement: true }).catch(() => take()).catch(() => {}) })
    listen(document, 'mousemove', ({ movementX }) => {
      if (document.pointerLockElement !== mouse || !movementX) return
      look.turn(-RAD_PER_PX * movementX)
      tell()
    })
    listen(document, 'pointerlockchange', tell) // an arrow that is held turns the ball from now on, or the picture
  }

  return () => {
    listeners.abort()
    if (mouse && document.pointerLockElement === mouse) document.exitPointerLock()
    letGo()
  }
}

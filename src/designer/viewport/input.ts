// Who gets the mouse. The camera takes the right button (turn; in a flat view move), the middle button
// and Space with the left one (move) and the wheel (nearer, farther); everything else goes to the
// active tool. Who knows Fusion 360 finds its mouse as well: the middle button with Shift turns, pressed
// twice it shows everything. A right click that goes nowhere asks for the context menu. While a button is
// down the canvas holds the pointer, so a drag may leave the plate, and a lost pointer ends it. Shift, Ctrl
// and Alt count for a tool as soon as they go down or up, not only when the mouse is moved again.
//
// It turns events into calls and decides nothing else.
import type { ToolPointer } from './stage.ts'

/** What the rest of the view does with the mouse. Places are in window coordinates. */
export interface InputTarget {
  /** Starts a camera gesture there; the function takes the way of the pointer since. */
  beginTurn(x: number, y: number, options: { leaveFlat: boolean }): (dx: number, dy: number) => void
  beginMove(x: number, y: number): (dx: number, dy: number) => void
  endCamera(): void
  zoom(x: number, y: number, by: Zoom): void
  showAll(): void
  /** Whether snapping is on. */
  snapping(): boolean
  toolMove(pointer: ToolPointer): void
  toolDown(pointer: ToolPointer): boolean
  toolUp(pointer: ToolPointer): void
  toolDoubleClick(pointer: ToolPointer): void
  /** The pointer is over the plate, or no longer (null). */
  hover(at: { x: number, y: number } | null): void
  contextMenu(x: number, y: number): void
  setCursor(cursor: 'grab' | 'grabbing' | null): void
}

/** How much nearer (below 1) or farther to go, and whether the view should glide there. */
export interface Zoom { factor: number, smooth: boolean }

export interface Input {
  /** Space went down (Viewport.key); true if the view takes it. */
  key(event: KeyboardEvent): boolean
  /** Whether a button is held for the tool. */
  readonly tooling: boolean
  /** Lets go of a camera gesture. */
  cancel(): boolean
  dispose(): void
}

/** A press that moves less than this is a click, CSS pixels. */
export const CLICK = 4
/** Two presses within this time are one double press, as Windows has it by default, ms. */
const TWICE = 500

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement
    && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))

/** What a turn of the wheel means: a notch goes about 14 %, in a glide; a trackpad goes as fine as it says. */
export function zoomOf({ deltaY, deltaMode, ctrlKey }: Pick<WheelEvent, 'deltaY' | 'deltaMode' | 'ctrlKey'>): Zoom {
  const pixels = deltaY * (deltaMode === 1 ? 33 : deltaMode === 2 ? 400 : 1)
  // A pinch arrives as a wheel with Ctrl and small steps
  const step = Math.max(-240, Math.min(240, pixels)) * (ctrlKey ? 6 : 1)
  return { factor: Math.exp(step * 0.0013), smooth: Math.abs(deltaY) >= 50 && !ctrlKey }
}

/** `life`: aborted when the view is gone. */
export function createInput(canvas: HTMLCanvasElement, target: InputTarget, life: AbortSignal): Input {
  let space = false
  /** The button that is down, and what for. A `turn` is the camera's as soon as it moves; so far it is a click. */
  let held: { id: number, button: number, x: number, y: number, moved: boolean } & (
    | { kind: 'tool' }
    | { kind: 'turn', leaveFlat: boolean }
    | { kind: 'camera', move: (dx: number, dy: number) => void }
  ) | null = null
  /** The last press of the wheel, unless it became a drag: another one soon after makes it a double press. */
  let pressed: { at: number, x: number, y: number } | null = null
  /** Where the pointer is while a tool hears of it. */
  let last: { clientX: number, clientY: number } | null = null

  type Keys = Pick<MouseEvent, 'clientX' | 'clientY' | 'shiftKey' | 'ctrlKey' | 'metaKey' | 'altKey'>
  const toolPointer = (event: Keys): ToolPointer => ({
    clientX: event.clientX, clientY: event.clientY, shift: event.shiftKey,
    ctrl: event.ctrlKey || event.metaKey, alt: event.altKey,
    snap: target.snapping() && !event.altKey,
  })

  function letGo(): void {
    const was = held
    held = null
    if (!was) return
    if (canvas.hasPointerCapture(was.id)) canvas.releasePointerCapture(was.id)
    if (was.kind === 'camera') target.endCamera()
    target.setCursor(space ? 'grab' : null)
  }

  canvas.addEventListener('pointerdown', (event) => {
    canvas.focus({ preventScroll: true })
    if (held) return // a second button changes nothing
    const { clientX: x, clientY: y, button, pointerId: id } = event
    if (button === 1) {
      event.preventDefault() // no autoscroll
      const isSecond = pressed && event.timeStamp - pressed.at < TWICE
        && Math.hypot(x - pressed.x, y - pressed.y) < CLICK
      pressed = isSecond ? null : { at: event.timeStamp, x, y }
      if (isSecond) return target.showAll()
    }
    const press = { id, button, x, y, moved: false }
    if (button === 2 || (button === 1 && event.shiftKey)) {
      canvas.setPointerCapture(id)
      held = { ...press, kind: 'turn', leaveFlat: event.shiftKey || event.altKey }
    } else if (button === 1 || (button === 0 && space)) {
      canvas.setPointerCapture(id)
      held = { ...press, kind: 'camera', move: target.beginMove(x, y) }
      target.setCursor('grabbing')
    } else if (button === 0 && target.toolDown(toolPointer(event))) {
      canvas.setPointerCapture(id)
      held = { ...press, kind: 'tool' }
    }
  }, { signal: life })
  canvas.addEventListener('pointermove', (event) => {
    const { clientX: x, clientY: y } = event
    last = { clientX: x, clientY: y }
    if (!held) {
      target.hover({ x, y })
      if (!space) target.toolMove(toolPointer(event))
      return
    }
    if (event.pointerId !== held.id) return
    const dx = x - held.x, dy = y - held.y
    held.moved ||= Math.hypot(dx, dy) >= CLICK
    if (held.moved) pressed = null
    if (held.kind === 'tool') {
      target.hover({ x, y })
      target.toolMove(toolPointer(event))
    } else if (held.kind === 'camera') held.move(dx, dy)
    else if (held.moved) {
      const move = target.beginTurn(held.x, held.y, { leaveFlat: held.leaveFlat })
      held = { ...held, kind: 'camera', move }
      target.setCursor('grabbing')
      move(dx, dy)
    }
  }, { signal: life })
  canvas.addEventListener('pointerup', (event) => {
    if (!held || event.pointerId !== held.id || event.button !== held.button) return
    const { kind, moved } = held
    if (kind === 'tool') target.toolUp(toolPointer(event))
    letGo()
    if (event.button === 2 && kind === 'turn' && !moved) target.contextMenu(event.clientX, event.clientY)
  }, { signal: life })
  canvas.addEventListener('lostpointercapture', (event) => {
    if (!held || event.pointerId !== held.id) return
    if (held.kind === 'tool') target.toolUp(toolPointer(event))
    letGo()
  }, { signal: life })
  canvas.addEventListener('pointerleave', () => {
    if (held) return
    last = null
    target.hover(null)
  }, { signal: life })
  canvas.addEventListener('dblclick', (event) => {
    if (event.button === 0 && !space) target.toolDoubleClick(toolPointer(event))
  }, { signal: life })
  canvas.addEventListener('contextmenu', event => event.preventDefault(), { signal: life })
  canvas.addEventListener('wheel', (event) => {
    event.preventDefault()
    if (event.deltaY !== 0 && held?.kind !== 'camera') target.zoom(event.clientX, event.clientY, zoomOf(event))
  }, { signal: life, passive: false })
  const modified = (event: KeyboardEvent) => {
    if (!last || (space && !held) || event.repeat || (held && held.kind !== 'tool') || typing(event.target)) return
    if (!/^(Shift|Control|Alt|Meta)$/.test(event.key)) return
    const { shiftKey, ctrlKey, metaKey, altKey } = event
    target.toolMove(toolPointer({ ...last, shiftKey, ctrlKey, metaKey, altKey }))
  }
  window.addEventListener('keydown', modified, { signal: life })
  window.addEventListener('keyup', modified, { signal: life })
  window.addEventListener('keyup', (event) => {
    if (event.code !== 'Space' || !space) return
    space = false
    if (held?.kind !== 'camera') target.setCursor(null)
  }, { signal: life })
  window.addEventListener('blur', () => {
    space = false
    if (!held) target.setCursor(null)
  }, { signal: life })

  return {
    key(event) {
      if (event.code !== 'Space' || event.ctrlKey || event.metaKey || event.altKey || typing(event.target)) {
        return false
      }
      // A focused button takes Space itself, unless the pointer is at work on the plate
      if (event.target instanceof HTMLButtonElement && !held) return false
      if (!space) {
        space = true
        if (!held) target.setCursor('grab')
      }
      return true
    },
    get tooling() { return held?.kind === 'tool' },
    cancel() {
      if (held?.kind !== 'camera') return false
      letGo()
      return true
    },
    dispose: letGo,
  }
}

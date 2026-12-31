// While a panel shows something in the 3D view that is not decided yet, the rest of the page waits:
// nothing else may change the experiment then. The view itself can still be turned, moved and zoomed,
// because looking is the point of it. What is pressed in the panel, a key or the mouse, is the panel's.
import { onBeforeUnmount, onMounted } from 'vue'

export interface Hold {
  /** The panel at work. */
  panel(): HTMLElement | null
  /** The middle of the page: the 3D view with the words and layers over it. */
  plate(): HTMLElement | null
  /** Escape was pressed outside of the panel. */
  escape(): void
}

export function useHold({ panel, plate, escape }: Hold): void {
  let turning: { x: number, y: number } | null = null
  const inside = (target: EventTarget | null) => target instanceof Element && (!!panel()?.contains(target) || !!target.closest('.popover'))
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const onPointer = (event: MouseEvent) => {
    if (inside(event.target)) return
    // On the canvas the left button belongs to the tools; the words over it only change the view
    const target = event.target as Element
    const looks = !!plate()?.contains(target) && !target.closest('[role="toolbar"]') && (event.button !== 0 || target.tagName !== 'CANVAS')
    if (event.type === 'pointerdown' && looks) turning = { x: event.clientX, y: event.clientY }
    // A right press that turned nothing would open a menu
    const moved = turning ? Math.hypot(event.clientX - turning.x, event.clientY - turning.y) : 0
    const still = event.type === 'pointerup' && event.button === 2 && moved < 5
    if (event.type === 'pointerup') turning = null
    if (!looks || still) stop(event)
  }
  const onKey = (event: KeyboardEvent) => {
    if (inside(event.target)) return
    stop(event)
    if (event.key === 'Escape') escape()
  }
  const POINTER = ['pointerdown', 'pointerup', 'mousedown', 'click', 'dblclick', 'contextmenu'] as const
  onMounted(() => {
    for (const name of POINTER) addEventListener(name, onPointer, true)
    addEventListener('keydown', onKey, true)
  })
  onBeforeUnmount(() => {
    for (const name of POINTER) removeEventListener(name, onPointer, true)
    removeEventListener('keydown', onKey, true)
  })
}

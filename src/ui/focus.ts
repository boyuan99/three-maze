// What a panel over the page (a dialog, a menu, a picker) does with the keyboard. The focus goes to the
// part marked data-first when it opens (or the first part in it that takes the focus), else to the panel
// itself, so that Escape and the arrow keys reach it in any case. It is not lost while the panel is
// open, and when it closes the focus goes back to where it was.
import { onBeforeUnmount } from 'vue'
import { hideTip } from './tip.ts'

const FOCUSABLE = 'button:not(:disabled):not([tabindex="-1"]), input:not(:disabled), textarea:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])'

const visible = (el: HTMLElement) => el.offsetParent !== null

/** Everything in an element that Tab reaches, in order. */
const focusable = (within: HTMLElement): HTMLElement[] => [...within.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible)

/**
 * A key press that is not typing, also while a field has the focus: Ctrl+S, F5. Ctrl with Enter ends a
 * block of text, and what Ctrl does to the text itself (copy, undo) no command of the page takes.
 */
export const isShortcut = (event: KeyboardEvent): boolean =>
  ((event.ctrlKey || event.metaKey) && event.key !== 'Enter') || /^F\d+$/.test(event.key)

export function focusFirst(panel: HTMLElement): void {
  const marked = panel.querySelector<HTMLElement>('[data-first]')
  marked?.focus({ preventScroll: true })
  if (marked && marked !== document.activeElement) focusable(marked)[0]?.focus({ preventScroll: true })
  if (!panel.contains(document.activeElement)) panel.focus({ preventScroll: true })
}

/** Tab goes round inside a panel. */
export function keepTab(panel: HTMLElement, event: KeyboardEvent): void {
  const all = focusable(panel), at = document.activeElement
  const isAtEnd = event.shiftKey ? at === all[0] || at === panel : at === all.at(-1)
  if (all.length && !isAtEnd) return
  event.preventDefault()
  ;(event.shiftKey ? all.at(-1) : all[0])?.focus()
}

interface Panel {
  element(): HTMLElement | null
  key(event: KeyboardEvent): void
}
/** The panels that are open, the topmost last. */
const panels: Panel[] = []
/** Whether a panel is open: then no key is for what lies behind it. */
export const isPanelOpen = (): boolean => panels.length > 0

const isNowhere = () => !document.activeElement || document.activeElement === document.body

/**
 * A key pressed while nothing has the focus belongs to the topmost panel. The button that had it may be
 * gone, a field may have been left with Enter: Escape would do nothing then, and Delete would take away
 * what lies behind the panel.
 */
function catchKey(event: KeyboardEvent): void {
  const top = panels.at(-1), element = top?.element()
  if (!top || !element || !isNowhere()) return
  if (event.key === 'Tab') {
    // The browser goes on from where the focus was; only it must not leave the panel
    setTimeout(() => { if (panels.at(-1) === top && !element.contains(document.activeElement)) focusFirst(element) }, 0)
    return
  }
  element.focus({ preventScroll: true })
  top.key(event)
}

/** For a panel to call in its setup; `key` is what it does with a key pressed in it. */
export function usePanel(element: () => HTMLElement | null, key: (event: KeyboardEvent) => void): { takeFocus(): void } {
  const before = document.activeElement
  const own: Panel = { element, key }
  onBeforeUnmount(() => {
    const at = panels.indexOf(own)
    if (at < 0) return
    /** In this panel, or in one that was opened from it and goes with it. */
    const isHere = panels.slice(at).some(panel => panel.element()?.contains(document.activeElement))
    panels.splice(at, 1)
    if (!panels.length) removeEventListener('keydown', catchKey, true)
    // Whoever has pressed something else is there already
    if (!isHere && !isNowhere()) return
    if (before instanceof HTMLElement && before.isConnected) before.focus({ preventScroll: true })
    else panels.at(-1)?.element()?.focus({ preventScroll: true })
  })
  return {
    takeFocus() {
      const panel = element()
      if (!panel) return
      hideTip()
      if (!panels.length) addEventListener('keydown', catchKey, true)
      panels.push(own)
      focusFirst(panel)
    },
  }
}

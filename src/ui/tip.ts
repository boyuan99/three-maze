// Tooltips: v-tip="'What it does'", or v-tip="{ text, keys: 'Ctrl+D', side: 'right' }". One element
// for the whole page; it comes after a moment's rest, at once when another was just there, and goes
// with the first press. The element it explains needs an accessible name of its own. An element with
// nothing to say leaves the word to the one around it.
import type { Directive } from 'vue'
import { placePanel } from './place.ts'
import type { Side } from './place.ts'

export interface TipOptions {
  text: string
  /** Its shortcut: 'Ctrl+Shift+Z'. */
  keys?: string
  side?: Side
  /** Beside the pointer, not beside the element: for a line that goes across the page. */
  atPointer?: boolean
}
export type Tip = string | TipOptions | null | undefined

const REST_MS = 450
const WARM_MS = 400

let element: HTMLElement | null = null
let waiting: ReturnType<typeof setTimeout> | null = null
let hiddenAt = -Infinity
/** Whose tooltip shows, or is about to. */
let shownFor: HTMLElement | null = null
let nextFor: HTMLElement | null = null
const pointer = { left: 0, top: 0, width: 0, height: 0 }
/** Where a press took a tooltip away. */
let pressedAt: { x: number, y: number } | null = null
const texts = new WeakMap<HTMLElement, Tip>()
const optionsOf = (anchor: HTMLElement): TipOptions => {
  const tip = texts.get(anchor)
  return typeof tip === 'object' && tip ? tip : { text: tip ?? '' }
}

/** 'Ctrl+Shift+Z' -> ['Ctrl', 'Shift', 'Z'], with signs for the arrows. */
export const keyParts = (keys: string): string[] => {
  const parts = keys.length > 1 ? keys.split(/\+(?=.)/) : [keys]
  const signs: Record<string, string> = { ArrowLeft: '\u2190', ArrowRight: '\u2192', ArrowUp: '\u2191', ArrowDown: '\u2193', Delete: 'Del', Escape: 'Esc', PageUp: 'PgUp', PageDown: 'PgDn' }
  return parts.map(part => signs[part] ?? part)
}

function show(anchor: HTMLElement): void {
  const { text, keys, side, atPointer } = optionsOf(anchor)
  if (!text || !anchor.isConnected) return
  const root = anchor.closest('.notebook') ?? document.body
  element ??= Object.assign(document.createElement('div'), { className: 'tip' })
  element.setAttribute('role', 'tooltip')
  element.replaceChildren(document.createTextNode(text), ...(keys ? keyParts(keys).map(part => Object.assign(document.createElement('kbd'), { textContent: part })) : []))
  root.append(element)
  // Measured at the corner: near the right edge, where the last one may have been, it would be narrower and higher
  Object.assign(element.style, { left: '0', top: '0', visibility: 'hidden' })
  const { left, top, width, height } = atPointer ? pointer : anchor.getBoundingClientRect()
  const at = placePanel({ left, top, width, height }, { width: element.offsetWidth, height: element.offsetHeight },
    { width: innerWidth, height: innerHeight }, { side: side ?? 'bottom', align: 'center', gap: atPointer ? 18 : 6 })
  Object.assign(element.style, { left: `${at.left}px`, top: `${at.top}px`, visibility: 'visible' })
  shownFor = anchor
}

export function hideTip(): void {
  if (waiting) clearTimeout(waiting)
  waiting = nextFor = null
  if (!shownFor) return
  shownFor = null
  hiddenAt = performance.now()
  element?.remove()
}

/** Once the pointer has gone from where it pressed. */
function forgetPress({ clientX, clientY }: PointerEvent): void {
  if (pressedAt && Math.hypot(clientX - pressedAt.x, clientY - pressedAt.y) >= 4) pressedAt = null
}
function enter(event: Event): void {
  const anchor = event.currentTarget as HTMLElement
  if (!optionsOf(anchor).text) return
  if (event instanceof PointerEvent) {
    forgetPress(event)
    // What takes hold of the pointer with a press lets go of it with the release: it has not come anew
    if (pressedAt) return
  }
  if (waiting) clearTimeout(waiting)
  // Focus by the keyboard shows it too; focus by a click does not
  if (event.type === 'focus' && !anchor.matches(':focus-visible')) return
  nextFor = anchor
  waiting = setTimeout(() => show(anchor), performance.now() - hiddenAt < WARM_MS || shownFor ? 0 : REST_MS)
}
function leave(event: PointerEvent): void {
  forgetPress(event)
  if (event.currentTarget === shownFor || event.currentTarget === nextFor) hideTip()
}
function press({ clientX, clientY }: PointerEvent): void {
  hideTip()
  pressedAt = { x: clientX, y: clientY }
}
function point(event: PointerEvent): void {
  pointer.left = event.clientX
  pointer.top = event.clientY
}

export const vTip: Directive<HTMLElement, Tip> = {
  mounted(el, { value }) {
    texts.set(el, value)
    el.addEventListener('pointerenter', enter)
    el.addEventListener('focus', enter)
    el.addEventListener('pointerleave', leave)
    el.addEventListener('pointerdown', press)
    for (const type of ['blur', 'keydown']) el.addEventListener(type, hideTip)
    if (optionsOf(el).atPointer) for (const type of ['pointerenter', 'pointermove'] as const) el.addEventListener(type, point)
  },
  updated(el, { value }) {
    texts.set(el, value)
    if (shownFor !== el) return
    if (optionsOf(el).text) show(el)
    else hideTip()
  },
  beforeUnmount(el) {
    if (shownFor === el || nextFor === el) hideTip()
  },
}

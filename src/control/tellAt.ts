// Words beside a thing that has just been pressed, which say why nothing came of it: as a tooltip looks (src/ui/tip.ts), but they
// come at once and stay for a time of their own, whatever the pointer does. One at a time.
import { keyParts } from '../ui/tip.ts'
import { placePanel } from '../ui/place.ts'
import type { Side } from '../ui/place.ts'

let element: HTMLElement | null = null
let going: ReturnType<typeof setTimeout> | undefined

export function tellAt(anchor: Element, text: string, { keys = '', side = 'bottom', lastsMs = 4000 }: { keys?: string, side?: Side, lastsMs?: number } = {}): void {
  endTelling()
  const root = anchor.closest('.notebook')
  if (!root || !text) return
  element = Object.assign(document.createElement('div'), { className: 'tip' })
  element.setAttribute('role', 'alert')
  const parts = keys ? keyParts(keys) : []
  element.append(text, ...parts.map(part => Object.assign(document.createElement('kbd'), { textContent: part })))
  root.append(element)
  const { left, top } = placePanel(anchor.getBoundingClientRect(), { width: element.offsetWidth, height: element.offsetHeight }, { width: innerWidth, height: innerHeight }, { side, align: 'center', gap: 6 })
  Object.assign(element.style, { left: `${left}px`, top: `${top}px` })
  going = setTimeout(endTelling, lastsMs)
}
export function endTelling(): void {
  clearTimeout(going)
  element?.remove()
  element = null
}

// Dragging objects in the contents list with the pointer: it begins after a few pixels, shows where
// the things would go (dropping.ts), scrolls at the edges, opens a folded group one waits on, and is
// taken back with Escape. The list says what is under the pointer; the document is changed once, at
// the end.
import { shallowRef } from 'vue'
import type { ShallowRef } from 'vue'
import type { Ref } from '../../core/refs.ts'
import { dropAt, dropChange, dropProblem, dropThings, movedBy } from './dropping.ts'
import type { Drop } from './dropping.ts'
import type { Line } from './lines.ts'
import type { DesignerUi } from '../context.ts'

/** What the page shows while something is dragged. */
export interface DragState {
  refs: readonly Ref[]
  /** Where it would go, and which group it comes into or leaves; null while there is no such place under the pointer. */
  drop: Drop | null
  change: ReturnType<typeof dropChange>
  /** Why it cannot go there. */
  problem: string
  at: { x: number, y: number }
}

export interface DragList {
  element: HTMLElement
  /** All lines of the list, and which one is at a height of the window. */
  lines(): readonly Line[]
  lineAt(clientY: number): { line: number, part: number }
  open(key: string): void
}

export interface LineDrag {
  state: ShallowRef<DragState | null>
  /** The pointer went down on an object's line. `click`: it came up again without a drag. */
  down(event: PointerEvent, line: Line, refs: readonly Ref[], click: () => void): void
  cancel(): void
}

const BEGIN_PX = 4
const INDENT_PX = 14
const EDGE_PX = 28
const OPEN_MS = 650

export function createLineDrag(ui: DesignerUi, list: () => DragList | null): LineDrag {
  const state = shallowRef<DragState | null>(null)
  let end: (() => void) | null = null

  function down(event: PointerEvent, line: Line, refs: readonly Ref[], click: () => void): void {
    end?.()
    const host = list()
    if (!host) return
    const { element } = host
    const from = { x: event.clientX, y: event.clientY }
    let at = from
    let waiting: { key: string, timer: ReturnType<typeof setTimeout> } | null = null
    let frame = 0

    const look = () => {
      const all = host.lines()
      const first = all.findIndex(l => l.section === 'objects') + 1
      const lines = all.filter(l => l.section === 'objects' && l.ref)
      const box = element.getBoundingClientRect()
      const under = host.lineAt(at.y)
      const drop = at.x < box.left - 40 || at.x > box.right + 40 ? null
        : dropAt({ lines, line: under.line - first, part: under.part, depth: line.depth + Math.round((at.x - from.x) / INDENT_PX) })
      const { scope } = ui.model.doc, moved = movedBy(scope, refs)
      const problem = drop && dropProblem(scope, moved, drop)
      state.value = {
        refs, at, problem: problem ?? '',
        drop: problem === '' ? null : drop, change: drop && problem === null ? dropChange(scope, moved, drop) : null,
      }
      // Waiting on a folded group opens it
      const target = drop?.kind === 'into' ? all.find(l => l.ref === `object:${drop.parent}` && l.open === false) : undefined
      if (target?.key === waiting?.key) return
      if (waiting) clearTimeout(waiting.timer)
      waiting = target ? { key: target.key, timer: setTimeout(() => { host.open(target.key); look() }, OPEN_MS) } : null
    }
    /** At the edges the list moves on, faster the farther out the pointer is. */
    const scroll = () => {
      const box = element.getBoundingClientRect()
      const by = at.y < box.top + EDGE_PX ? at.y - box.top - EDGE_PX : at.y > box.bottom - EDGE_PX ? at.y - box.bottom + EDGE_PX : 0
      if (by) {
        const before = element.scrollTop
        element.scrollTop += Math.sign(by) * Math.min(18, 1 + Math.abs(by) / 4)
        if (element.scrollTop !== before) look()
      }
      frame = requestAnimationFrame(scroll)
    }
    const move = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return
      at = { x: e.clientX, y: e.clientY }
      if (!state.value) {
        if (Math.hypot(at.x - from.x, at.y - from.y) < BEGIN_PX) return
        element.setPointerCapture(event.pointerId)
        frame = requestAnimationFrame(scroll)
      }
      look()
    }
    const up = (e: PointerEvent) => {
      if (e.pointerId !== event.pointerId) return
      const dragged = state.value
      end?.()
      if (!dragged) click()
      else if (dragged.drop && !dragged.problem) {
        const { drop } = dragged
        if (drop.kind === 'into') host.open(`object:${drop.parent}`)
        ui.model.doc.edit('Move in the list', draft => dropThings(draft, refs, drop))
      }
    }
    const lost = (e: PointerEvent) => { if (e.pointerId === event.pointerId && state.value) end?.() }
    const key = (e: KeyboardEvent) => {
      if (!state.value) return
      // Nothing else happens while something is in the hand
      e.preventDefault()
      e.stopPropagation()
      if (e.key === 'Escape') end?.()
    }
    end = () => {
      end = null
      state.value = null
      if (waiting) clearTimeout(waiting.timer)
      cancelAnimationFrame(frame)
      removeEventListener('pointermove', move)
      removeEventListener('pointerup', up)
      removeEventListener('pointercancel', lost)
      element.removeEventListener('lostpointercapture', lost)
      removeEventListener('keydown', key, true)
      if (element.hasPointerCapture(event.pointerId)) element.releasePointerCapture(event.pointerId)
    }
    addEventListener('pointermove', move)
    addEventListener('pointerup', up)
    addEventListener('pointercancel', lost)
    element.addEventListener('lostpointercapture', lost)
    addEventListener('keydown', key, true)
  }

  return { state, down, cancel: () => end?.() }
}

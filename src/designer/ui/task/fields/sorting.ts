// Putting the lines of a data sheet in another order by dragging their grips: an action also from one list to
// another, from 'on entry' into a transition, a transition among those for the same event. With the keyboard Alt
// and an arrow key move the line in which the focus is within its list. The lists and their lines are found on the
// page by data attributes (data-sort-kind, data-sort-list, data-sort-item).
import { computed, inject, nextTick, onBeforeUnmount, onMounted, provide, shallowRef } from 'vue'
import type { ComputedRef, InjectionKey } from 'vue'
import { useDrag } from '../../../../ui/drag.ts'
import { moveAction, moveTransition } from '../../../task/edit.ts'
import { placeOfKey } from '../../../task/parts.ts'
import { useEdit } from '../../edit.ts'

/** Actions go into lists of actions, transitions into lists of transitions. */
type Kind = 'action' | 'flow'
/** `list`: where the actions are written (placeKey), or the state and the event of the transitions: 'run/enter:goal'. */
interface Place {
  list: string
  index: number
}
interface Drag extends Place {
  kind: Kind
  /** Where it would go now, and where in the window that is shown; null outside every list, and at first. */
  over: Place | null
  line: { left: number, top: number, width: number } | null
}

interface Sorting {
  /** Where the line stands that shows where the dragged one would go. */
  line: ComputedRef<Drag['line']>
  isDragged(list: string, index: number): boolean
  /** Starts dragging the line of a grip. */
  down(event: PointerEvent, kind: Kind, list: string, index: number): void
}
const SORTING: InjectionKey<Sorting> = Symbol('sorting')
export const useSorting = (): Sorting => inject(SORTING)!

const LIST = '[data-sort-list]', ITEM = '[data-sort-item]'
/** The lines of a list, without those of the lists inside them. */
const linesOf = (list: Element) => [...list.querySelectorAll<HTMLElement>(ITEM)].filter(line => line.closest(LIST) === list)
const controlsOf = (line: Element | undefined) => [...line?.querySelectorAll<HTMLElement>('button, input, [tabindex]') ?? []]

/** The place between the lines of the lists of a kind that is nearest to a point of the window. */
function placeAt(kind: Kind, x: number, y: number): Pick<Drag, 'over' | 'line'> {
  let best: { list: HTMLElement, far: number } | null = null
  for (const list of document.querySelectorAll<HTMLElement>(`[data-sort-list][data-sort-kind="${kind}"]`)) {
    const box = list.getBoundingClientRect()
    if (x < box.left - 60 || x > box.right + 60) continue
    const far = Math.max(box.top - y, y - box.bottom, 0)
    if (far <= 18 && (!best || far < best.far)) best = { list, far }
  }
  if (!best) return { over: null, line: null }
  const { list } = best
  const { left, top, width } = list.getBoundingClientRect()
  const boxes = linesOf(list).map(line => line.getBoundingClientRect())
  const before = boxes.findIndex(box => y < box.top + box.height / 2)
  const index = before < 0 ? boxes.length : before
  return {
    over: { list: list.dataset.sortList!, index },
    line: { left, top: before < 0 ? boxes.at(-1)?.bottom ?? top : boxes[before]!.top, width },
  }
}

/** For the data sheet to call in its setup: the fields in it get it with useSorting(). */
export function provideSorting(): void {
  const edit = useEdit()
  const drag = shallowRef<Drag | null>(null)
  let start = { x: 0, y: 0 }

  function put(kind: Kind, from: Place, to: Place): void {
    if (kind === 'action') {
      edit.apply('Move an action', draft => moveAction(draft, placeOfKey(from.list), from.index, placeOfKey(to.list), to.index))
    } else if (from.list === to.list) {
      const [state = '', event = ''] = from.list.split('/')
      edit.apply('Change the order', (draft) => { moveTransition(draft, { state, event, index: from.index }, to.index) })
    }
  }
  const { hold } = useDrag({
    move({ clientX, clientY }) {
      const now = drag.value!
      if (!now.line && Math.hypot(clientX - start.x, clientY - start.y) < 4) return
      drag.value = { ...now, ...placeAt(now.kind, clientX, clientY) }
    },
    end() {
      const { kind, list, index, over } = drag.value!
      drag.value = null
      if (!over) return
      // The line itself is taken out first, so what lies behind it moves up by one
      const isSame = over.list === list, to = isSame && over.index > index ? over.index - 1 : over.index
      if (!isSame || to !== index) put(kind, { list, index }, { list: over.list, index: to })
    },
    cancel() { drag.value = null },
  })

  /** Alt with an arrow key: the line goes one place up or down, and the focus with it. */
  function onKey(event: KeyboardEvent): void {
    const by = event.key === 'ArrowUp' ? -1 : event.key === 'ArrowDown' ? 1 : 0
    const target = event.target as HTMLElement
    // On a number the arrow keys are its own
    if (!by || !event.altKey || drag.value || !target.closest || target.closest('[role="spinbutton"], input')) return
    const line = target.closest<HTMLElement>(ITEM), list = line?.closest<HTMLElement>(LIST)
    if (!line || !list) return
    event.preventDefault()
    event.stopPropagation()
    const lines = linesOf(list), index = lines.indexOf(line), to = index + by
    if (to < 0 || to >= lines.length) return
    const kind = list.dataset.sortKind as Kind, name = list.dataset.sortList!, control = controlsOf(line).indexOf(target)
    put(kind, { list: name, index }, { list: name, index: to })
    void nextTick(() => {
      const now = document.querySelector(`[data-sort-kind="${kind}"][data-sort-list="${CSS.escape(name)}"]`)
      if (now) controlsOf(linesOf(now)[to])[control]?.focus()
    })
  }
  onMounted(() => document.addEventListener('keydown', onKey, true))
  onBeforeUnmount(() => document.removeEventListener('keydown', onKey, true))

  provide(SORTING, {
    line: computed(() => drag.value?.line ?? null),
    isDragged: (list, index) => !!drag.value?.line && drag.value.list === list && drag.value.index === index,
    down(event, kind, list, index) {
      if (!hold(event)) return
      event.preventDefault()
      event.stopPropagation()
      start = { x: event.clientX, y: event.clientY }
      drag.value = { kind, list, index, over: null, line: null }
    },
  })
}

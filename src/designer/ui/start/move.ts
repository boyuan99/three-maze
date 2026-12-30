// The keys of a page of plates of different widths, which is one stop of the Tab key: left and right lead to
// the plate before and after, up and down to the one that lies nearest in the next row.
import { nextTick, ref } from 'vue'
import type { Ref } from 'vue'

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

const middle = ({ left, right }: Box) => (left + right) / 2

/** The index an arrow key leads to from a plate; the same one at the edge. */
export function plateAfter(boxes: readonly Box[], from: number, key: string): number {
  const here = boxes[from]
  if (!here) return boxes.length ? 0 : from
  switch (key) {
    case 'ArrowRight': return Math.min(boxes.length - 1, from + 1)
    case 'ArrowLeft': return Math.max(0, from - 1)
    case 'Home': return 0
    case 'End': return boxes.length - 1
    case 'ArrowDown': case 'ArrowUp': {
      const down = key === 'ArrowDown'
      const beyond = boxes.map((box, index) => ({ box, index }))
        .filter(({ box }) => down ? box.top >= here.bottom - 1 : box.bottom <= here.top + 1)
      if (!beyond.length) return from
      const row = down ? Math.min(...beyond.map(({ box }) => box.top)) : Math.max(...beyond.map(({ box }) => box.bottom))
      const inRow = beyond.filter(({ box }) => down ? box.top < row + 40 : box.bottom > row - 40)
      return inRow.reduce((best, next) =>
        Math.abs(middle(next.box) - middle(here)) < Math.abs(middle(best.box) - middle(here)) ? next : best).index
    }
    default: return from
  }
}

interface Plates {
  /** All of them in their order; each is a button in the box with its id in `data-id`. */
  ids(): readonly string[]
  chosen(): string | null
  /** An arrow key came to a plate. */
  choose(id: string): void
  /** Enter was pressed on it. */
  enter(id: string): void
}

export function usePlateKeys(box: Readonly<Ref<HTMLElement | null>>, { ids, chosen, choose, enter }: Plates) {
  /** Where the keyboard is, or was when it left. */
  const at = ref<string | null>(null)
  return {
    at,
    tabindex(id: string): 0 | -1 {
      const wanted = at.value ?? chosen(), all = ids()
      return id === (wanted !== null && all.includes(wanted) ? wanted : all[0]) ? 0 : -1
    },
    onKey(event: KeyboardEvent, id: string): void {
      if (event.key === 'Enter') enter(id)
      else {
        const all = ids(), buttons = all.map(one => box.value!.querySelector<HTMLElement>(`[data-id="${one}"]`)!)
        const from = all.indexOf(id), to = plateAfter(buttons.map(button => button.getBoundingClientRect()), from, event.key)
        if (to === from) return
        at.value = all[to]!
        void nextTick(() => buttons[to]!.focus())
        choose(all[to]!)
      }
      event.preventDefault()
    },
  }
}

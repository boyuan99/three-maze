// A column of buttons that is one stop for the Tab key, as a toolbar is: the arrow keys go from one button
// to the next, and Tab comes back to the one that was left. For a long column between two parts of a page:
// with a stop for each button it takes dozens of presses to get across.
import { ref } from 'vue'

export function useOneStop() {
  const box = ref<HTMLElement | null>(null)
  /** The button Tab goes to. */
  const stop = ref(0)
  const buttons = () => [...box.value?.querySelectorAll('button') ?? []]
  function onFocus(event: FocusEvent): void {
    const at = buttons().indexOf(event.target as HTMLButtonElement)
    if (at >= 0) stop.value = at
  }
  function onKey(event: KeyboardEvent): void {
    const by = { ArrowDown: 1, ArrowUp: -1 }[event.key]
    if (!by || event.ctrlKey || event.altKey || event.metaKey) return
    const all = buttons()
    all[(stop.value + by + all.length) % all.length]?.focus()
    event.preventDefault()
    event.stopPropagation()
  }
  return { box, stop, onFocus, onKey }
}

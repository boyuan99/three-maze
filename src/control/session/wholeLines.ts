// v-whole-lines: a list that is longer than its place ends there at a whole line, with a rule under it: one sees that it goes on. The class
// is-cut draws the rule.
import type { ObjectDirective } from 'vue'

/** What decides where the end is, when it was looked for last: to look again costs the page a layout */
const looked = new WeakMap<HTMLElement, string>()
function cut(list: HTMLElement): void {
  const now = [list.parentElement!.clientHeight, list.scrollHeight, list.childElementCount].join()
  if (list.scrollTop > 0 || looked.get(list) === now) return
  list.style.maxHeight = ''
  const isLong = list.scrollHeight > list.clientHeight + 1
  list.classList.toggle('is-cut', isLong)
  looked.set(list, now)
  if (!isLong) return
  const { top, bottom } = list.getBoundingClientRect()
  let end = 0
  for (const line of list.children) {
    const { bottom: at } = line.getBoundingClientRect()
    if (at > bottom) break
    end = at
  }
  if (end) list.style.maxHeight = `${Math.round(end - top)}px`
}
const observers = new WeakMap<HTMLElement, ResizeObserver>()

export const vWholeLines: ObjectDirective<HTMLElement> = {
  mounted(list) {
    // The place, and not the list itself, whose height is set here
    const observer = new ResizeObserver(() => cut(list))
    observer.observe(list.parentElement!)
    observers.set(list, observer)
    cut(list)
  },
  updated: cut,
  beforeUnmount: list => observers.get(list)?.disconnect(),
}

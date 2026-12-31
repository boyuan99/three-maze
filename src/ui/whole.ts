// v-whole: what an ellipsis cuts off is told in full by a tooltip; where all of it fits there is none.
// It does not matter whether the element itself is cut or something in it. `v-whole="'.entry__name'"` tells
// only a part of the element, where the rest is no part of the name; `v-whole:right` stands beside it.
import type { DirectiveBinding, ObjectDirective } from 'vue'
import { vTip } from './tip.ts'
import type { Side } from './place.ts'
import type { Tip } from './tip.ts'

const tip = vTip as Required<Pick<ObjectDirective<HTMLElement, Tip>, 'mounted' | 'updated' | 'beforeUnmount'>>

function isCut(el: Element): boolean {
  if (!(el instanceof HTMLElement)) return false
  const isClamped = getComputedStyle(el).webkitLineClamp !== 'none'
  return (isClamped ? el.scrollHeight > el.clientHeight : el.scrollWidth > el.clientWidth) || [...el.children].some(isCut)
}
const asTip = (el: HTMLElement, { value: selector, arg, ...binding }: DirectiveBinding<string | undefined>): DirectiveBinding<Tip> => ({
  ...binding, oldValue: undefined, dir: tip,
  value: {
    side: arg as Side | undefined,
    // Asked when the pointer comes: only then it matters whether the text has its place
    get text() {
      const part = selector ? el.querySelector<HTMLElement>(selector) ?? el : el
      return isCut(part) ? part.textContent!.replace(/\s+/g, ' ').trim() : ''
    },
  },
})

export const vWhole: ObjectDirective<HTMLElement, string | undefined> = {
  mounted: (el, binding, vnode) => tip.mounted(el, asTip(el, binding), vnode, null),
  updated: (el, binding, vnode, before) => tip.updated(el, asTip(el, binding), vnode, before),
  beforeUnmount: (el, binding, vnode) => tip.beforeUnmount(el, asTip(el, binding), vnode, null),
}

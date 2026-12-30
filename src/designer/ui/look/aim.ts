// What a material would be given to: the things selected now or, once a material is pressed and so
// selected itself, the things that were selected just before. One memory for the page, so that the
// tray, the sheets and the pattern editor all mean the same things.
import { computed, effectScope, shallowRef, watch } from 'vue'
import type { ComputedRef } from 'vue'
import { parseRef, refExists } from '../../core/refs.ts'
import type { Ref } from '../../core/refs.ts'
import { useDesigner } from '../context.ts'
import type { DesignerUi } from '../context.ts'

const isObject = (ref: Ref) => ref.startsWith('object:')

/** What the aim is after the selection changed: objects are aimed at, looking at a material keeps the aim. */
export function nextAim(before: readonly Ref[], selection: readonly Ref[]): readonly Ref[] {
  if (selection.some(isObject)) return selection.filter(isObject)
  return selection.length && selection.every(ref => /^(material|texture):/.test(ref)) ? before : []
}

const aims = new WeakMap<DesignerUi, ComputedRef<readonly Ref[]>>()

export function useAim(): ComputedRef<readonly Ref[]> {
  const ui = useDesigner()
  let aim = aims.get(ui)
  if (!aim) {
    aim = effectScope(true).run(() => {
      const last = shallowRef(nextAim([], ui.selection.value))
      watch(ui.selection, (selection) => { last.value = nextAim(last.value, selection) }, { flush: 'sync' })
      return computed(() => last.value.filter(ref => refExists(ui.scope.value, ref)))
    })!
    aims.set(ui, aim)
  }
  return aim
}

/** 'stemLeft', 'the 2 selected' */
export const aimName = (aim: readonly Ref[]): string => aim.length === 1 ? parseRef(aim[0]!).id : `the ${aim.length} selected`

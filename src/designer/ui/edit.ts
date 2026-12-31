// How a field of a data sheet changes the experiment. A typed value is one undo step; dragging a
// number or a colour is one gesture, drawn live and one undo step at its end; arrow keys pressed
// one after another join into one step.
//
//   const edit = useEdit()
//   <NumberInput :value="wall.height" v-on="edit.field('Change the height', (d, v) => ...)" />
import { onBeforeUnmount } from 'vue'
import type { Change, Gesture } from '../core/document.ts'
import type { Scope } from '../core/tree.ts'
import { useDesigner } from './context.ts'

/** A change of the experiment that a value of a field makes. */
export type Write<T> = (draft: Scope, value: T) => ReturnType<Change>

/** What a field tells: `change` once for a finished value, or start, move..., end (or cancel) while it is dragged. */
export interface FieldListeners<T> {
  change(value: T, step?: boolean): void
  start(): void
  move(value: T): void
  end(): void
  cancel(): void
}

export interface Edit {
  /** Listeners for a field, for v-on. */
  field<T>(label: string, write: Write<T>): FieldListeners<T>
  /** One finished change. `whole`: it may touch the whole file, not only the world being edited. */
  apply(label: string, change: Change, options?: { whole?: boolean }): boolean
}

export function useEdit(): Edit {
  const { model } = useDesigner()
  // One pointer drags one field: the gesture lives here, because listeners are made anew with every render
  let gesture: Gesture | null = null
  const finish = (how: 'commit' | 'cancel') => {
    gesture?.[how]()
    gesture = null
  }
  onBeforeUnmount(() => finish('commit'))
  return {
    field: (label, write) => ({
      change: (value, step = false) => {
        model.doc.edit(label, draft => write(draft, value), step ? { coalesce: `field:${label}` } : {})
      },
      start() {
        finish('commit')
        gesture = model.doc.begin(label)
      },
      move: value => gesture?.update(draft => write(draft, value)),
      end: () => finish('commit'),
      cancel: () => finish('cancel'),
    }),
    apply: (label, change, options) => model.doc.edit(label, change, options),
  }
}

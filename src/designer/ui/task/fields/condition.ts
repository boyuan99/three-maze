// A condition while it is edited, that of a transition or one with a name: rows of comparisons joined by 'all of
// these' or 'any of these', groups inside groups (src/designer/task/guards.ts). A single comparison is one row; a
// second one makes a group of them. ConditionPart.vue draws it.
import { computed } from 'vue'
import type { ComputedRef } from 'vue'
import type { GuardRef, Id } from '../../../../experiment/types.ts'
import type { MenuItem } from '../../../../ui/parts/menu.ts'
import type { Scope } from '../../../core/tree.ts'
import { addPart, likelyCompare, partAt, readGuard, replacePart, writeGuard } from '../../../task/guards.ts'
import type { Part, PartPath } from '../../../task/guards.ts'
import { useEdit } from '../../edit.ts'
import { useTask } from '../store.ts'

export interface Condition {
  /** null: there is none. */
  root: ComputedRef<Part | null>
  /** The conditions with a name that can be part of it. */
  names: ComputedRef<readonly Id[]>
  /** Puts another part in the place of one, or takes that away. */
  write(draft: Scope, path: PartPath, next: Part | null): void
  /** Whether something can be added beside its only part; a group has a button of its own for one more. */
  canGrow: ComputedRef<boolean>
  /** The menu of what can be added to the group at a place, or beside the only part. */
  toAdd(path: PartPath): MenuItem[]
}

/** `write` writes the condition into a draft, undefined for none; `self`: its own name, since it cannot be a part of itself. */
export function useCondition(
  guard: () => GuardRef | undefined, write: (draft: Scope, guard: GuardRef | undefined) => void, self?: () => Id
): Condition {
  const store = useTask()
  const edit = useEdit()
  const root = computed(() => {
    const there = guard()
    return there === undefined ? null : readGuard(there)
  })
  const names = computed(() => Object.keys(store.task.value?.guards ?? {}).filter(name => name !== self?.()))
  return {
    root, names, canGrow: computed(() => root.value?.kind !== 'group'),
    write(draft, path, next) {
      const changed = replacePart(root.value!, path, next)
      write(draft, changed ? writeGuard(changed) : undefined)
    },
    toAdd(path) {
      const add = (part: Part) => {
        edit.apply('Add a condition', draft => write(draft, writeGuard(addPart(root.value, path, part))))
      }
      const compare = likelyCompare(store.file.value)
      const group = root.value && partAt(root.value, path)
      return [
        {
          label: 'A comparison', icon: 'equals', disabled: !compare, hint: compare ? undefined : 'there is nothing to compare yet',
          run: () => { if (compare) add(compare) },
        },
        ...names.value.length ? [
          {
            label: 'A condition with a name', icon: 'git-branch',
            items: names.value.map((id): MenuItem => ({ label: id, run: () => add({ kind: 'name', id, not: false }) })),
          }
        ] : [],
        ...group?.kind === 'group' && compare ? [{
          label: group.join === 'any' ? 'A group: all of these' : 'A group: any of these', icon: 'brackets-curly',
          run: () => add({ kind: 'group', join: group.join === 'any' ? 'all' : 'any', parts: [compare, compare] }),
        }] : [],
      ]
    },
  }
}

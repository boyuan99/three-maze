// The experiment file as its author meant it (plan item TS-03): the validator makes the certain
// repairs (a misspelt key, one action where a list of them belongs) on a copy and lets the later
// checks read that copy, so that a misspelt "materials" is one diagnostic and not one more for every
// object that uses a material. What those checks find is translated back, because a diagnostic points
// into the file as it is written and its fix is applied to that.
import { pointerKeys, pointerToken, valueAt } from './diagnostics.ts'
import type { Diagnostic, PatchOperation } from './diagnostics.ts'
import { applyPatch } from './patch.ts'

export interface Repair {
  patch: PatchOperation[]
  /**
   * Where members of the repaired file come from: the pointer of a member, and the keys that lead to
   * it in the file as written from the place its parent came from. A renamed key has its old name; the
   * only entry of a list that was put around a value has none, since it is that value.
   */
  origins?: Record<string, string[]>
}

export interface Draft {
  readonly value: unknown
  repair(repair: Repair): void
  /** A pointer into the repaired file as one into the file as written: the innermost value there. */
  pointerAsWritten(pointer: string): string
  /** A diagnostic of the repaired file, about the file as written. */
  asWritten(diagnostic: Diagnostic): Diagnostic
}

const parentOf = (pointer: string): string => pointer.slice(0, pointer.lastIndexOf('/'))
const lastOf = (pointer: string): string => pointer.slice(pointer.lastIndexOf('/'))

export function createDraft(file: unknown): Draft {
  let value = file
  const origins = new Map<string, string[]>()

  function trace(pointer: string): string {
    if (!origins.size) return pointer
    let here = '', there = ''
    for (const key of pointerKeys(pointer)) {
      here += `/${pointerToken(key)}`
      there += (origins.get(here) ?? [key]).map(k => `/${pointerToken(k)}`).join('')
    }
    return there
  }

  const exists = (pointer: string) => valueAt(file, pointer) !== undefined

  function pointerAsWritten(pointer: string): string {
    let there = trace(pointer)
    while (there !== '' && !exists(there)) there = parentOf(there)
    return there
  }

  /** A patch for the file as written, or null if something it touches is not there as such. */
  function patchAsWritten(patch: readonly PatchOperation[]): PatchOperation[] | null {
    // What the steps before have put somewhere is new in both files
    const added = new Map<string, string>()
    const there = (pointer: string) => {
      const known = added.get(pointer)
      if (known !== undefined) return known
      const traced = trace(pointer)
      return exists(traced) ? traced : null
    }
    const beside = (pointer: string) => {
      const container = pointer === '' ? null : there(parentOf(pointer))
      if (container === null) return null
      const path = container + lastOf(pointer)
      added.set(pointer, path)
      return path
    }
    const steps: PatchOperation[] = []
    for (const operation of patch) {
      const from = 'from' in operation ? there(operation.from) : ''
      const isNew = operation.op === 'add' || 'from' in operation
      const path = isNew ? beside(operation.path) : there(operation.path)
      if (from === null || path === null) return null
      steps.push('from' in operation ? { ...operation, from, path } : { ...operation, path })
    }
    return steps
  }

  return {
    get value() { return value },
    repair(repair) {
      value = applyPatch(value, repair.patch)
      for (const [pointer, keys] of Object.entries(repair.origins ?? {})) origins.set(pointer, keys)
    },
    pointerAsWritten,
    asWritten({ fix, ...diagnostic }) {
      const result: Diagnostic = { ...diagnostic, pointer: pointerAsWritten(diagnostic.pointer) }
      if (diagnostic.related) result.related = diagnostic.related.map(pointerAsWritten)
      const patch = fix && patchAsWritten(fix.patch)
      if (fix && patch) result.fix = { label: fix.label, patch }
      return result
    },
  }
}

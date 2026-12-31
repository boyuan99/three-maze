// Which lines of the contents list a person folded or opened. It is remembered as long as the
// experiment is open, also while another workspace shows and the list is not on the page.
import { shallowRef } from 'vue'
import type { ShallowRef } from 'vue'
import type { Id } from '../../../experiment/types.ts'
import type { DesignerModel } from '../../app/model.ts'
import type { Folds } from './lines.ts'

/** Opening another experiment makes a new asset store: what belongs to the old one goes with it. */
const kept = new WeakMap<object, Map<Id, ShallowRef<Folds>>>()

export function foldsOf(model: Pick<DesignerModel, 'assets'>, world: Id): ShallowRef<Folds> {
  let worlds = kept.get(model.assets)
  if (!worlds) kept.set(model.assets, worlds = new Map())
  let folds = worlds.get(world)
  if (!folds) worlds.set(world, folds = shallowRef<Folds>(new Map()))
  return folds
}

export function setOpen(folds: ShallowRef<Folds>, keys: Iterable<string>, open: boolean): void {
  const next = new Map(folds.value)
  for (const key of keys) next.set(key, open)
  folds.value = next
}

// What one thing or several together are called in a sentence. How a thing gets its name is the business
// of src/designer/app/names.ts.
import { plural } from '../../core/words.ts'
import type { Thing, ThingKind } from './things.ts'

/** 'stemLeft', 'the light', '3 walls', '2 walls, 1 floor'; more than two kinds are '5 things'. */
export function nameOf(things: readonly Pick<Thing, 'kind' | 'id'>[]): string {
  const [first] = things
  if (first && things.length === 1) return first.kind === 'light' ? 'the light' : first.id
  const kinds = new Map<ThingKind, number>()
  for (const { kind } of things) kinds.set(kind, (kinds.get(kind) ?? 0) + 1)
  if (kinds.size > 2) return plural(things.length, 'thing')
  return [...kinds].sort((a, b) => b[1] - a[1])
    .map(([kind, n]) => plural(n, kind === 'spawn' ? 'spawn point' : kind, kind === 'box' ? 'boxes' : undefined)).join(', ')
}

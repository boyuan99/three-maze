// Conditions as a person edits them: rows of comparisons and named guards, joined by 'all of these',
// 'any of these', 'none of these' or 'not all of these', groups inside groups. The file can write
// the same condition in more ways (a negated comparison, two comparisons in one object); reading
// brings them into this one form, and writing gives the shortest guard that means the same.
//
// All functions return new values: the guards of the document are frozen.
import { COMPARISONS } from '../../experiment/types.ts'
import type { Action, Compare, Comparison, Guard, GuardRef, Id, Operand, Scalar } from '../../experiment/types.ts'
import {
  assignment, comparisonsOf, isCompare, isSame, parametersOf, rangeOf, sourceOf, trialCount, typeOfValue,
} from './parts.ts'
import type { Source, Tasked } from './parts.ts'

/** One entry of a `set` action: a value, or what is added. */
type Assigned = Extract<Action, { set: unknown }>['set'][Id]

export type Join = 'all' | 'any' | 'none' | 'notAll'
export const JOINS: ReadonlyArray<{ value: Join, label: string }> = [
  { value: 'all', label: 'all of these hold' }, { value: 'any', label: 'any of these holds' },
  { value: 'none', label: 'none of these holds' }, { value: 'notAll', label: 'not all of these hold' },
]

export type Part =
  | { kind: 'compare', source: Source, op: Comparison, right: Operand }
  | { kind: 'name', id: Id, not: boolean }
  | { kind: 'group', join: Join, parts: Part[] }

const INVERSE: Record<Comparison, Comparison> = { eq: 'ne', ne: 'eq', lt: 'ge', ge: 'lt', gt: 'le', le: 'gt' }
const OPPOSITE: Record<Join, Join> = { all: 'notAll', notAll: 'all', any: 'none', none: 'any' }

const negated = (part: Part): Part => part.kind === 'compare' ? { ...part, op: INVERSE[part.op] }
  : part.kind === 'name' ? { ...part, not: !part.not } : { ...part, join: OPPOSITE[part.join] }

export function readGuard(guard: GuardRef): Part {
  if (typeof guard === 'string') return { kind: 'name', id: guard, not: false }
  if (isCompare(guard)) {
    const source = sourceOf(guard)!
    const parts = comparisonsOf(guard).map(({ op, right }): Part => ({ kind: 'compare', source, op, right }))
    return parts.length === 1 ? parts[0]! : { kind: 'group', join: 'all', parts }
  }
  if ('not' in guard) return negated(readGuard(guard.not))
  const [join, parts] = 'all' in guard ? ['all', guard.all] as const : ['any', guard.any] as const
  return { kind: 'group', join, parts: parts.map(readGuard) }
}

/** The guard a part stands for; undefined for a group with nothing in it. */
export function writeGuard(part: Part): GuardRef | undefined {
  if (part.kind === 'compare') return { [part.source.kind]: part.source.id, [part.op]: part.right } as unknown as Compare
  if (part.kind === 'name') return part.not ? { not: part.id } : part.id
  const parts = part.parts.flatMap(inner => writeGuard(inner) ?? [])
  if (!parts.length) return undefined
  const positive = part.join === 'all' || part.join === 'any'
  if (parts.length === 1) {
    if (positive) return parts[0]
    const only = part.parts.find(inner => writeGuard(inner) !== undefined)!
    return only.kind === 'group' ? { not: parts[0]! } : writeGuard(negated(only))
  }
  const group: Guard = part.join === 'all' || part.join === 'notAll' ? { all: parts } : { any: parts }
  return positive ? group : { not: group }
}

/** The same as an object, which the task's `guards` need. */
export const writeNamed = (part: Part): Guard | undefined => {
  const guard = writeGuard(part)
  return typeof guard === 'string' ? { all: [guard] } : guard
}

// ---- changing a part inside others ----

/** The way to a part: its index in each group on the way, from the outermost. */
export type PartPath = readonly number[]

/** Puts another part in the place of one, or takes it away; null when nothing is left. */
export function replacePart(root: Part, path: PartPath, next: Part | null): Part | null {
  const [index, ...rest] = path
  if (index === undefined) return next
  if (root.kind !== 'group') return root
  const parts = root.parts.flatMap((part, i) => {
    if (i !== index) return [part]
    const changed = replacePart(part, rest, next)
    return changed ? [changed] : []
  })
  return parts.length ? { ...root, parts } : null
}

/** Adds a part beside or into the part at `path`: a single part becomes a group of two. */
export function addPart(root: Part | null, path: PartPath, added: Part, join: Join = 'all'): Part {
  if (!root) return added
  const there = partAt(root, path) ?? root
  const grown: Part = there.kind === 'group' ? { ...there, parts: [...there.parts, added] }
    : { kind: 'group', join, parts: [there, added] }
  return replacePart(root, partAt(root, path) ? path : [], grown)!
}

export function partAt(root: Part, path: PartPath): Part | null {
  let part: Part | undefined = root
  for (const index of path) part = part?.kind === 'group' ? part.parts[index] : undefined
  return part ?? null
}

/** The sources a condition can ask about: variables, then parameters, then factors. */
export function sourcesOf(file: Tasked): Source[] {
  const { task } = file
  return [
    ...Object.keys(task.variables ?? {}).map((id): Source => ({ kind: 'var', id })),
    ...parametersOf(file).map((id): Source => ({ kind: 'param', id })),
    ...Object.keys(task.trials?.factors ?? {}).map((id): Source => ({ kind: 'factor', id })),
  ]
}

/** A value to compare a source with, until a person chooses another: the first it can have. */
export function likelyValue(file: Tasked, source: Source): Operand {
  const { type, values } = rangeOf(file, source)
  return values?.[0] ?? (type === 'truth' ? true : type === 'text' ? 'value' : 0)
}

/** What a source is compared with that takes the place of another one: with the same as before, if it can be that. */
export function likelyRight(file: Tasked, source: Source, before: Operand): Operand {
  const { type, values } = rangeOf(file, source), from = sourceOf(before)
  const fits = from ? !isSame(from, source) && [null, type].includes(rangeOf(file, from).type)
    : typeOfValue(before as Scalar) === type && (values?.includes(before as Scalar) ?? true)
  return fits ? before : likelyValue(file, source)
}

/**
 * What a `set` action does to a variable that takes the place of another one: it goes on adding to it, if that can be;
 * one that counts over the last trials it begins anew.
 */
export function likelyAssignment(file: Tasked, id: Id, before: Assigned): Assigned {
  const { type } = rangeOf(file, { kind: 'var', id }), canAdd = type === 'number' && !trialCount(file.task, id)
  return assignment(before).how === 'add' && canAdd ? before : likelyValue(file, { kind: 'var', id })
}

/** A comparison to begin with: of the first source there is; null if there is nothing to compare. */
export function likelyCompare(file: Tasked): Part | null {
  const [source] = sourcesOf(file)
  return source ? { kind: 'compare', source, op: 'eq', right: likelyValue(file, source) } : null
}

/** Which comparisons make sense for a source: by size only for numbers. */
export const comparisonsFor = (file: Tasked, source: Source): Comparison[] => {
  const { type } = rangeOf(file, source)
  return type === 'number' || type === null ? [...COMPARISONS] : ['eq', 'ne']
}

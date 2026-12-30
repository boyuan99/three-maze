import { describe, expect, it } from 'vitest'
import {
  addPart, likelyAssignment, likelyCompare, likelyRight, partAt, readGuard, replacePart, sourcesOf, writeGuard,
} from '../../../../src/designer/task/guards.ts'
import type { Part } from '../../../../src/designer/task/guards.ts'
import type { Tasked } from '../../../../src/designer/task/parts.ts'
import { guardWords, textOf } from '../../../../src/designer/task/words.ts'
import type { GuardRef, Scalar } from '../../../../src/experiment/types.ts'
import { timed } from './tasks.ts'

/** Whether a guard holds for some values, as the task engine decides it. */
function holds(guard: GuardRef | undefined, values: Record<string, Scalar>): boolean {
  if (guard === undefined) return true
  if (typeof guard === 'string') return values[guard] === true
  if ('all' in guard) return guard.all.every(part => holds(part, values))
  if ('any' in guard) return guard.any.some(part => holds(part, values))
  if ('not' in guard) return !holds(guard.not, values)
  const { var: left, ...ops } = guard as { var: string } & Record<string, Scalar>
  const compare: Record<string, (a: Scalar, b: Scalar) => boolean> = {
    eq: (a, b) =>
      a === b, ne: (a, b) => a !== b, lt: (a, b) => a < b, le: (a, b) => a <= b, gt: (a, b) => a > b, ge: (a, b) => a >= b,
  }
  return Object.entries(ops).every(([op, right]) => compare[op]!(values[left]!, right))
}

const GUARDS: GuardRef[] = [
  'done', { not: 'done' }, { var: 'x', eq: 1 }, { not: { var: 'x', lt: 2 } }, { var: 'x', ge: 1, lt: 3 },
  { all: [{ var: 'x', gt: 0 }, 'done'] }, { any: [{ var: 'x', gt: 2 }, { not: 'done' }] },
  { not: { all: [{ var: 'x', gt: 0 }, 'done'] } },
  { not: { any: [{ var: 'x', eq: 1 }, { var: 'y', eq: 2 }] } }, { not: { not: { all: ['done', { var: 'y', le: 1 }] } } },
  { all: [{ any: ['done', { var: 'x', eq: 3 }] }, { not: { var: 'y', eq: 0 } }] },
  { not: { any: [{ all: ['done', { var: 'x', eq: 1 }] }] } }, { any: [{ var: 'x', eq: 2 }] },
]
const CASES = [true, false].flatMap(done => [0, 1, 2, 3].flatMap(x => [0, 1, 2].map(y => ({ done, x, y }))))

describe('conditions as rows', () => {
  it('mean the same after reading and writing', () => {
    for (const guard of GUARDS) {
      const again = writeGuard(readGuard(guard))
      for (const values of CASES) expect([again, holds(again, values)]).toEqual([again, holds(guard, values)])
      // And once more changes nothing
      expect(writeGuard(readGuard(again!))).toEqual(again)
    }
  })
  it('bring every way of writing a comparison into one', () => {
    expect(readGuard({ not: { var: 'x', lt: 2 } }))
      .toEqual({ kind: 'compare', source: { kind: 'var', id: 'x' }, op: 'ge', right: 2 })
    expect(readGuard({ not: 'done' })).toEqual({ kind: 'name', id: 'done', not: true })
    expect(writeGuard({ kind: 'group', join: 'none', parts: [{ kind: 'name', id: 'done', not: false }] })).toEqual({ not: 'done' })
    expect(writeGuard({ kind: 'group', join: 'all', parts: [] })).toBeUndefined()
  })
  it('are changed, added to and taken apart by their place', () => {
    const [one, two]: Part[] = [{ kind: 'name', id: 'a', not: false }, { kind: 'name', id: 'b', not: false }]
    const both = addPart(one!, [], two!)
    expect(writeGuard(both)).toEqual({ all: ['a', 'b'] })
    const deep = addPart(both, [1], { kind: 'name', id: 'c', not: false }, 'any')
    expect(writeGuard(deep)).toEqual({ all: ['a', { any: ['b', 'c'] }] })
    expect(partAt(deep, [1, 0])).toEqual(two)
    expect(writeGuard(replacePart(deep, [1, 0], null)!)).toEqual({ all: ['a', 'c'] })
    expect(replacePart(one!, [], null)).toBeNull()
    expect(addPart(null, [], one!)).toEqual(one)
  })
  it('begin with what there is to compare', () => {
    const file = timed() as Tasked
    expect(sourcesOf(file).map(source => source.id)).toEqual(['choice', 'lastChoice', 'rule', 'delay'])
    expect(likelyCompare(file)).toEqual({ kind: 'compare', source: { kind: 'var', id: 'choice' }, op: 'eq', right: 'none' })
  })
  it('keep what they compare with when they ask for something else that can be the same', () => {
    const file = timed() as Tasked
    Object.assign(file.task.variables!, { laps: { initial: 3 }, rewards: { initial: 0 } })
    const right = (id: string, before: Parameters<typeof likelyRight>[2]) => likelyRight(file, { kind: 'var', id }, before)
    expect([right('laps', 20), right('laps', { var: 'rewards' }), right('choice', 'left'), right('choice', { var: 'lastChoice' })])
      .toEqual([20, { var: 'rewards' }, 'left', { var: 'lastChoice' }])
    // Not itself, no word it cannot be, and no word for a number
    expect([right('laps', { var: 'laps' }), right('choice', 'late'), right('laps', 'left'), right('laps', { var: 'choice' })])
      .toEqual([0, 'none', 0, 0])
  })
  it('leave a count a count when it is of another variable', () => {
    const file = timed() as Tasked
    file.task.variables!.laps = { initial: 3 }
    expect(likelyAssignment(file, 'laps', { add: 2 })).toEqual({ add: 2 })
    expect(likelyAssignment(file, 'choice', { add: 2 })).toBe('none')
    expect(likelyAssignment(file, 'laps', 'left')).toBe(0)
    // Nothing can be added to one that goes by itself
    file.task.variables!.right = { countOf: 'correct', inLast: 10 }
    expect(likelyAssignment(file, 'right', { add: 2 })).toBe(0)
  })
  it('read as a sentence', () => {
    expect(textOf(
      guardWords({
        all: [{ any: ['done', { var: 'x', ge: 3 }] }, { not: { all: ['a', 'b'] } }, { var: 'last', ne: { var: 'choice' } }]
      })
    ))
      .toBe('(done or x is at least 3) and not (a and b) and last is not choice')
  })
})

// What things are called in a sentence (src/designer/ui/world/names.ts).
import { expect, it } from 'vitest'
import { nameOf } from '../../../../../src/designer/ui/world/names.ts'
import type { ThingKind } from '../../../../../src/designer/ui/world/things.ts'

const of = (...kinds: ThingKind[]) => nameOf(kinds.map((kind, i) => ({ kind, id: `it${i}` })))

it('sums up several things', () => {
  expect(of('wall', 'wall', 'wall')).toBe('3 walls')
  expect(of('floor', 'wall', 'wall')).toBe('2 walls, 1 floor')
  expect(of('box', 'box')).toBe('2 boxes')
  expect(of('wall', 'floor', 'zone')).toBe('3 things')
})

it('calls one thing by its name, but a light, whose name is only its place in the list', () => {
  expect(of('wall')).toBe('it0')
  expect(nameOf([{ kind: 'light', id: '0' }])).toBe('the light')
})

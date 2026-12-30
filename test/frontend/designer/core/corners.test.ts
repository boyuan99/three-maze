import { describe, expect, it } from 'vitest'
import type { ExperimentFile, SceneNode, Vec2, WallNode } from '../../../../src/experiment/types.ts'
import { cornerOf, moveEnds, planWalls } from '../../../../src/designer/core/corners.ts'
import type { WallEnd } from '../../../../src/designer/core/corners.ts'
import { groupFrame } from '../../../../src/designer/core/geometry.ts'
import { findNode, scopeOf } from '../../../../src/designer/core/tree.ts'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'

const wall = (id: string, from: Vec2, to: Vec2, more: Partial<WallNode> = {}): WallNode => ({
  type: 'wall',
  id,
  from,
  to,
  height: 10,
  ...more,
})
const fileOf = (objects: SceneNode[], length: 'cm' | 'mm' | 'm' = 'cm'): ExperimentFile => ({
  format: 'three-maze-experiment',
  version: '1.0',
  units: { length },
  initialWorld: 'maze',
  worlds: { maze: { fall: 'none', objects, spawns: { start: { position: [0, 0, 0] } } } },
})
const corner = (file: ExperimentFile, id: string, end: 'from' | 'to') =>
  cornerOf(planWalls(scopeOf(file)), { id, end })
    .map(e => `${e.id}.${e.end}`)
    .sort()
const node = (file: ExperimentFile, id: string) => findNode(scopeOf(file).world, id)!.node as WallNode

describe('corners of walls', () => {
  it('finds ends on the same point and ends of walls that run past each other', () => {
    const file = fileOf([
      wall('a', [0, 0], [40, 0]),
      wall('b', [40, 0], [40, -30]),
      // Built as the generators do: c ends at b's face, b runs on to c's far face
      wall('c', [39.5, -30.5], [0, -30.5]),
      wall('far', [44, 0], [60, 0]),
    ])
    expect(corner(file, 'a', 'to')).toEqual(['b.from'])
    expect(corner(file, 'b', 'to')).toEqual(['c.from'])
    expect(corner(file, 'c', 'from')).toEqual(['b.to'])
    expect(corner(file, 'a', 'from')).toEqual([])
    expect(corner(file, 'far', 'from')).toEqual([])
  })

  it('finds every corner of the T-maze, through its groups', () => {
    const file = generateExperiment('tMaze')
    expect(corner(file, 'stemLeft', 'to')).toEqual(['leftArmNear.from'])
    expect(corner(file, 'stemLeft', 'from')).toEqual(['stemEnd.to'])
    expect(corner(file, 'leftArmFar', 'to')).toEqual(['junctionWall.from'])
    expect(corner(file, 'rightArmEnd', 'to')).toEqual(['rightArmNear.from'])
    const free = planWalls(scopeOf(file)).flatMap(({ id }) =>
      (['from', 'to'] as const).filter(end => !corner(file, id, end).length).map(end => `${id}.${end}`),
    )
    expect(free).toEqual([])
  })

  it('takes three walls that share a corner, but not one that ends at the middle of another', () => {
    const file = fileOf([
      wall('a', [0, 0], [10, 0]),
      wall('b', [10, 0], [20, 0]),
      wall('c', [10, 0], [10, 20]),
      wall('d', [5, 0.5], [5, 12]),
    ])
    expect(corner(file, 'c', 'from')).toEqual(['a.to', 'b.from'])
    expect(corner(file, 'd', 'from')).toEqual([])
  })

  it('needs walls that reach each other in height', () => {
    const file = fileOf([
      wall('low', [0, 0], [10, 0]),
      wall('high', [10, 0], [10, 9], { base: 10.5 }),
      wall('on', [10, 0], [19, 0], { base: 10 }),
    ])
    expect(corner(file, 'low', 'to')).toEqual(['on.from'])
  })

  it('of a wall shorter than it is thick takes one end only', () => {
    const file = fileOf([
      wall('a', [0, 0], [10, 0], { thickness: 4 }),
      wall('stub', [10, 0], [10, 1], { thickness: 4 }),
    ])
    expect(corner(file, 'a', 'to')).toEqual(['stub.from'])
  })

  it('moves the ends of a corner together, in turned groups and other units', () => {
    // A group turned by 90 degrees: its -z runs along -x of the world
    const file = fileOf(
      [
        wall('a', [0, 0], [0.4, 0], { height: 0.1, thickness: 0.01 }),
        {
          type: 'group',
          id: 'arm',
          position: [0.4, 0, 0],
          yaw: 90,
          children: [wall('b', [0, 0], [0, -0.3], { height: 0.1, thickness: 0.01 })],
        },
      ],
      'm',
    )
    const scope = scopeOf(file)
    const ends: WallEnd[] = [{ id: 'a', end: 'to' }, ...cornerOf(planWalls(scope), { id: 'a', end: 'to' })]
    expect(ends).toEqual([
      { id: 'a', end: 'to' },
      { id: 'b', end: 'from' },
    ])
    expect(moveEnds(scope, ends, [5, -12.5])).toBe(true)
    expect(node(file, 'a').to).toEqual([0.45, -0.125])
    const b = planWalls(scope).find(w => w.id === 'b')!
    expect(b.from.map(v => Number(v.toFixed(6)))).toEqual([45, -12.5])
    expect(b.to.map(v => Number(v.toFixed(6)))).toEqual([10, 0])
    expect(groupFrame(findNode(scope.world, 'b')!.ancestors, 'm').origin).toEqual([40, 0, 0])
  })

  it('keeps how a corner is built: each end goes as far as the others', () => {
    const file = generateExperiment('tMaze')
    const scope = scopeOf(file)
    const before = planWalls(scope)
    const ends = [
      { id: 'stemLeft', end: 'from' } as const,
      ...cornerOf(before, { id: 'stemLeft', end: 'from' }),
    ]
    moveEnds(scope, ends, [-3, 2])
    expect(node(file, 'stemLeft').from).toEqual([-8.5, 107])
    expect(node(file, 'stemEnd').to).toEqual([-9, 107.5])
    expect(node(file, 'stemLeft').to).toEqual([-5.5, 6])
  })

  it('refuses to make a wall without a length, and then changes nothing', () => {
    const file = fileOf([wall('a', [0, 0], [10, 0]), wall('b', [10, 0], [10, 5])])
    const scope = scopeOf(file)
    const both: WallEnd[] = [
      { id: 'a', end: 'to' },
      { id: 'b', end: 'from' },
    ]
    expect(moveEnds(scope, both, [-10, 0])).toBe(false)
    expect(moveEnds(scope, both, [0, 5])).toBe(false)
    expect(moveEnds(scope, [{ id: 'gone', end: 'to' }], [1, 0])).toBe(false)
    expect([node(file, 'a').to, node(file, 'b').from]).toEqual([
      [10, 0],
      [10, 0],
    ])
    expect(moveEnds(scope, both, [-9.9, 0])).toBe(true)
    expect(node(file, 'a').to).toEqual([0.1, 0])
  })
})

// Where shapes stand in each other or go on in each other: the inner corner of two walls at an angle, a
// crate let into the floor, a round arena of many flat pieces with little posts in the gaps, a wall that
// ends in a round post.
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../../src/compiler/ir.ts'
import { bodyOf } from '../../../../src/designer/viewport/bodies.ts'
import type { Bodies, Body } from '../../../../src/designer/viewport/bodies.ts'
import { creasesOf } from '../../../../src/designer/viewport/creases.ts'
import { createDrawnList } from '../../../../src/designer/viewport/drawn.ts'
import type { Drawn } from '../../../../src/designer/viewport/drawn.ts'
import { holds, wholeEdges } from '../../../../src/designer/viewport/edges.ts'
import { goesOn, isFiller } from '../../../../src/designer/viewport/joints.ts'
import { box, shape, slab, wall } from './shapes.ts'

interface Line { from: Vec3, to: Vec3 }
const length = ({ from, to }: Line) => Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])
const sum = (lines: readonly Line[]) => lines.reduce((all, line) => all + length(line), 0)
const middle = ({ from, to }: Line) => from.map((v, i) => (v + to[i]!) / 2) as Vec3
const isUpright = ({ from, to }: Line) => Math.hypot(to[0] - from[0], to[2] - from[2]) < 1e-6
const post = (id: string, x: number, z: number, radius = 0.75, height = 10) =>
  bodyOf(shape(id, { kind: 'cylinder', radius, height }, [x, height / 2 - 0.1, z]))

function drawn(bodies: Body[]): ReadonlyMap<string, Drawn> {
  const list: Bodies = {
    list: bodies, byId: new Map(bodies.map(b => [b.id, b])), update: () => ({ changed: [], removed: [] }),
  }
  const now = createDrawnList()
  now.update(list, new Set(), new Map())
  return now.byId
}

/** A round arena of flat pieces, each from one corner to the next, with posts in the corners. */
function ring(count: number, radius: number): { pieces: Body[], posts: Body[] } {
  const at = (i: number): [number, number] => {
    const a = (2 * Math.PI * i) / count
    return [radius * Math.cos(a), radius * Math.sin(a)]
  }
  const all = Array.from({ length: count }, (_, i) => i)
  return {
    pieces: all.map(i => wall(`piece${i}`, at(i), at(i + 1), { thickness: 1.5 })),
    posts: all.map(i => post(`post${i}`, ...at(i))),
  }
}

describe('two walls that meet at an angle', () => {
  const [a, b] = [wall('a', [0, 0], [30, 0]), wall('b', [0, 0], [-15, -15 * Math.sqrt(3)])]
  const list = drawn([slab('floor', -40, -40, 40, 40), a!, b!])
  const lines = (id: string) => [...list.get(id)!.edges, ...list.get(id)!.creases]

  it('have a line in the corner, and none inside each other', () => {
    const creases = lines('a').filter(line => isUpright(line) && holds(b!, [
      line.from[0], 5, line.from[2]].map((v, i) => v + (i === 2 ? -0.05 : 0)) as Vec3))
    expect(creases.length).toBeGreaterThan(0)
    for (const [id, other] of [['a', b!], ['b', a!]] as const) {
      expect(lines(id).filter(line => holds(other, middle(line)))).toEqual([])
    }
    // Where the outlines cross, from the floor to the top, once for each side they cross on
    const crossed = creasesOf(a!, b!, [])
    expect(crossed.every(isUpright)).toBe(true)
    expect(crossed.map(length)).toEqual(crossed.map(() => expect.closeTo(10)))
    expect(crossed).toHaveLength(2)
  })

  it('do not go on in each other, as two pieces at a small angle do', () => {
    expect(goesOn(a!, b!)).toBe(false)
    expect(goesOn(a!, wall('c', [30, 0], [59, -6]))).toBe(true)
    // Not if one is higher, or stands off
    expect(goesOn(a!, wall('c', [30, 0], [59, -6], { height: 14 }))).toBe(false)
    expect(goesOn(a!, wall('c', [31, 0], [60, -6]))).toBe(false)
  })
})

describe('a round arena', () => {
  const { pieces, posts } = ring(36, 45)
  const floor = slab('floor', -50, -50, 50, 50)

  it('is drawn as a curve: only faint lines from piece to piece, and no posts', () => {
    const list = drawn([floor, ...pieces, ...posts])
    for (const { id } of posts) {
      expect(isFiller(list.get(id)!.body, list.get(id)!.beside), id).toBe(true)
      expect([list.get(id)!.edges, list.get(id)!.creases], id).toEqual([[], []])
    }
    for (const { id } of pieces) {
      const { edges, creases } = list.get(id)!, upright = [...edges, ...creases].filter(isUpright)
      expect(upright.filter(line => !line.seam), id).toEqual([])
      expect(edges.some(line => !line.seam), id).toBe(true)
    }
    // Each joint has its line, drawn by one of the two pieces
    const seams = pieces.flatMap(({ id }) => list.get(id)!.creases.filter(line => line.seam && isUpright(line)))
    expect(seams.length).toBeGreaterThanOrEqual(36)
  })

  it('has a filler in none but small gaps', () => {
    const corner = [wall('a', [0, 0], [30, 0]), wall('b', [0, 0], [0, 30])]
    expect(isFiller(post('p', 0, 0), corner)).toBe(false)
    expect(isFiller(post('p', 12, 0), corner)).toBe(false)
  })
})

describe('a wall that ends in a round post', () => {
  it('goes over into it without an edge', () => {
    const [a, round] = [wall('a', [0, 0], [30, 0]), post('post', 0, 0, 0.5)]
    const list = drawn([a!, round!]), ends = list.get('a')!.edges.filter(isUpright)
    // The two edges at the other end are left
    expect(ends.map(line => line.from[0])).toEqual([30, 30].map(v => expect.closeTo(v)))
    expect(list.get('a')!.creases.filter(isUpright)).toEqual([])
    // About half of the post's rim above is in the wall
    const share = sum(list.get('post')!.edges.filter(line => line.from[1] > 5)) / Math.PI
    expect([share > 0.45, share < 0.6]).toEqual([true, true])
  })
})

describe('a thick pillar that stands in a wall', () => {
  it('has a line where they meet, also near a joint that it does not touch', () => {
    const floors = [slab('floor', -7, -7, 7, 7), slab('arm', -55, -7, -7, 7)]
    const list = drawn([...floors, wall('wall', [-55, -6.5], [-7, -6.5]), post('pillar', -25, -6, 17)])
    expect(goesOn(floors[0]!, floors[1]!)).toBe(true)
    expect(list.get('wall')!.creases.some(line => line.with === 'pillar' && isUpright(line))).toBe(true)
  })
})

describe('a crate let into the floor', () => {
  const [floor, crate] = [slab('floor', -20, -20, 20, 20), box('crate', [6, 6, 6], [0, 1, 0])]

  it('has its outline on the floor', () => {
    const creases = creasesOf(floor!, crate!, [])
    expect(creases.every(({ from, to }) => from[1] === 0 && to[1] === 0)).toBe(true)
    expect(sum(creases)).toBeCloseTo(24)
    // Not where something else stands on that line: the side at x = 3 is inside the other one
    expect(sum(creasesOf(floor!, crate!, [box('other', [6, 4, 6], [3, 2, 0])]))).toBeCloseTo(18)
  })

  it('has none on a floor it only stands on, and all its edges as a whole', () => {
    expect(creasesOf(floor!, box('crate', [6, 6, 6], [0, 3, 0]), [])).toEqual([])
    expect(sum(wholeEdges(crate!))).toBeCloseTo(72)
  })
})

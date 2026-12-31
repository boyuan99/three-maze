// What is drawn of the shapes: their edges, the seams between neighbours that are one surface, what is
// left of a wall that is cut, and the shade on the floors.
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import type { Vec3 } from '../../../../src/compiler/ir.ts'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'
import { bodyOf, createBodies } from '../../../../src/designer/viewport/bodies.ts'
import type { Body } from '../../../../src/designer/viewport/bodies.ts'
import { createDrawnList } from '../../../../src/designer/viewport/drawn.ts'
import { edgesOf } from '../../../../src/designer/viewport/edges.ts'
import type { Edge } from '../../../../src/designer/viewport/edges.ts'
import { shadeOn } from '../../../../src/designer/viewport/shade.ts'
import { box, shape, slab, turnedY, wall } from './shapes.ts'

const length = ({ from, to }: Edge) => Math.hypot(to[0] - from[0], to[1] - from[1], to[2] - from[2])
const total = (edges: readonly Edge[], seam: boolean) =>
  edges.filter(e => e.seam === seam).reduce((sum, e) => sum + length(e), 0)
/** The edges of all bodies among each other, by id. */
const all = (bodies: Body[]) => new Map(bodies.map((body, i) =>
  [body.id, edgesOf(body, bodies.filter(b => b !== body), other => i < bodies.indexOf(other))]))

describe('edges', () => {
  it('has twelve on a box, a frame on a panel, two circles on a cylinder, none on a ball', () => {
    expect(edgesOf(box('a', [2, 3, 4], [0, 0, 0]), [], () => true)).toHaveLength(12)
    expect(total(edgesOf(box('a', [2, 3, 4], [0, 0, 0], turnedY(20)), [], () => true), false))
      .toBeCloseTo(4 * (2 + 3 + 4))
    expect(edgesOf(bodyOf(shape('p', { kind: 'plane', size: [2, 3] }, [0, 0, 0])), [], () => true))
      .toHaveLength(4)
    const round = edgesOf(
      bodyOf(shape('c', { kind: 'cylinder', radius: 2, height: 3 }, [0, 0, 0])), [], () => true,
    )
    expect(total(round, false)).toBeCloseTo(2 * 2 * Math.PI * 2, 0)
    expect(edgesOf(bodyOf(shape('b', { kind: 'sphere', radius: 2 }, [0, 0, 0])), [], () => true)).toEqual([])
  })

  it('makes a seam where two floors lie side by side, once, and only as far as they touch', () => {
    const edges = all([slab('stem', -5, -100, 5, 0), slab('arms', -45, -110, 45, -100)])
    // The stem's end is a seam above; below, where nobody looks, it is nothing
    expect(total(edges.get('stem')!, true)).toBeCloseTo(10)
    expect(edges.get('stem')!.some(e => e.seam && e.from[1] < -0.5)).toBe(false)
    expect(total(edges.get('arms')!, true)).toBeCloseTo(0)
    const [side] = [edges.get('arms')!.filter(
      e => Math.abs(e.from[2] + 100) < 1e-6 && Math.abs(e.to[2] + 100) < 1e-6 && Math.abs(e.from[1]) < 1e-6,
    )]
    expect(side.map(length).sort((a, b) => a - b)).toEqual([40, 40].map(v => expect.closeTo(v)))
  })

  it('keeps the crease between a wall and the floor, and joins the pieces of a long wall', () => {
    const pieces = [wall('a', [0, 0], [30, 0]), wall('b', [30, 0], [60, 0])]
    const edges = all([slab('floor', 0, 0, 60, 20), ...pieces])
    const foot = edges.get('a')!.filter(
      e => Math.abs(e.from[1]) < 1e-6 && Math.abs(e.to[1]) < 1e-6 && e.from[2] > 0.4 && e.to[2] > 0.4,
    )
    expect(foot.every(e => !e.seam)).toBe(true)
    // The joint: over the top and down both sides
    expect(total(edges.get('a')!, true)).toBeCloseTo(10 + 1 + 10)
    expect(total(edges.get('b')!, true)).toBe(0)
  })

  it('works for walls at an angle, and for a post that stands a little lower', () => {
    const turn = turnedY(33), c = Math.cos((33 * Math.PI) / 180), s = Math.sin((33 * Math.PI) / 180)
    const a = box('a', [20, 10, 1], [0, 5, 0], turn), b = box('b', [20, 10, 1], [20 * c, 5, -20 * s], turn)
    expect(total(all([a, b]).get('a')!, true)).toBeCloseTo(21)
    const thick = box('thick', [20, 10, 3], [0, 5, 0], turn)
    const post = bodyOf(shape('post', { kind: 'cylinder', radius: 0.5, height: 10 }, [10 * c, 4.9, -10 * s]))
    const top = all([thick, post]).get('post')!.filter(e => e.from[1] > 5)
    // Half of its upper rim is in the wall and not drawn
    expect([total(top, true), total(top, false) / Math.PI]).toEqual([0, expect.closeTo(0.5, 1)])
  })
})

describe('what is drawn', () => {
  const none = new Set<string>()
  function scene(bodies: Body[]) {
    const primitives = bodies.map(({ id, center, half, rotation }) => shape(
      id, { kind: 'box', size: half.map(h => 2 * h) as Vec3 }, [...center], [...rotation],
    ))
    const list = createBodies()
    list.update({ primitives })
    return { list, primitives }
  }

  it('leaves out what is hidden and joins the neighbours of what is gone', () => {
    const { list } = scene([slab('a', 0, 0, 10, 10), slab('b', 10, 0, 20, 10)]), drawn = createDrawnList()
    expect(drawn.update(list, none, new Map())).toBe(true)
    expect(total(drawn.byId.get('a')!.edges, true)).toBeCloseTo(1 + 10 + 1)
    expect(drawn.update(list, none, new Map())).toBe(false)
    expect(drawn.update(list, new Set(['b']), new Map())).toBe(true)
    expect(drawn.list.map(d => d.id)).toEqual(['a'])
    expect(total(drawn.byId.get('a')!.edges, true)).toBe(0)
  })

  it('draws a cut wall as a stump with the ghost of the rest, in one piece with the slab under it', () => {
    const { list } = scene([slab('floor', -1, -40, 11, 0), wall('near', [10.5, 0], [10.5, -40])])
    const drawn = createDrawnList()
    drawn.update(list, none, new Map([['near', 1.2]]))
    const near = drawn.byId.get('near')!
    expect(near.body.bounds.max[1]).toBeCloseTo(1.2)
    expect(near.ghost.every(e => Math.min(e.from[1], e.to[1]) >= 1.2 - 1e-6)).toBe(true)
    expect(Math.max(...near.ghost.map(e => e.to[1]))).toBeCloseTo(10)
    // The outer faces of wall and slab are one: no line between them
    const joint = [...near.edges, ...drawn.byId.get('floor')!.edges]
      .filter(
        e => Math.abs(e.from[0] - 11) < 1e-6 && Math.abs(e.to[0] - 11) < 1e-6 && Math.abs(e.from[1]) < 1e-6
          && Math.abs(e.to[1]) < 1e-6,
      )
    expect(joint).toEqual([])
    drawn.update(list, none, new Map([['near', 'gone' as const]]))
    expect(drawn.byId.get('near')!.edges).toEqual([])
    expect(drawn.byId.get('near')!.ghost.length).toBeGreaterThan(0)
  })

  it('draws a track of a thousand pieces in a moment, as one curve: no post is outlined, on the floor neither', () => {
    const { world } = compileExperiment(generateExperiment('sTrack', { bends: 10 }), { rapierVersion: 'test' }).ir!
    const bodies = createBodies(), drawn = createDrawnList(), isPost = (id: string) => /Post\d+$/.test(id)
    bodies.update(world)
    drawn.update(bodies, none, new Map())
    const posts = drawn.list.filter(({ id }) => isPost(id))
    expect(posts.length).toBeGreaterThan(300)
    expect(posts.filter(({ edges, creases }) => edges.length + creases.length > 0)).toEqual([])
    expect(drawn.byId.get('floor')!.creases.filter(line => isPost(line.with))).toEqual([])
  })

  it('works out again only what is near a change', () => {
    const bodies = Array.from({ length: 30 }, (_, i) => box(`b${i}`, [4, 4, 4], [5 * i, 2, 0]))
    const { list, primitives } = scene(bodies)
    const drawn = createDrawnList()
    drawn.update(list, none, new Map())
    const before = drawn.list.map(d => d.edges)
    list.update({
      primitives: primitives.map(p => p.id === 'b10' ? { ...p, position: [50, 2, 0.5] as Vec3 } : p),
    })
    drawn.update(list, none, new Map())
    expect(drawn.list.filter((d, i) => d.edges !== before[i]).map(d => d.id)).toEqual(['b10'])
  })
})

describe('things that are moved together', () => {
  const none = new Set<string>()
  const { world } = compileExperiment(generateExperiment('yMaze'), { rapierVersion: 'test' }).ir!
  /** The maze with some of its shapes moved. */
  const maze = (isMoved: (id: string) => boolean, [x, y, z]: Vec3) => ({ primitives: world.primitives.map(
    p => isMoved(p.id)
      ? { ...p, position: [p.position[0] + x, p.position[1] + y, p.position[2] + z] as Vec3 } : p,
  ) })
  const linesOf = (drawn: ReturnType<typeof createDrawnList>) => drawn.list.map(({ id, edges, creases, ghost }) =>
    [id, ...[...edges, ...creases, ...ghost].flatMap(({ from, to }) => [...from, ...to])
      .map(v => Math.round(v * 1e4) / 1e4 + 0)])

  it('have the lines they would have if everything was worked out anew', () => {
    const cuts = new Map(world.primitives.filter((_, i) => i % 3 === 1).map(p => [p.id, 1.2]))
    const everything = () => true, walls = (id: string) => /Left|Right|Near|Far/.test(id)
    for (const isMoved of [everything, walls, (id: string) => id === world.primitives[4]!.id]) {
      const bodies = createBodies(), drawn = createDrawnList()
      bodies.update(maze(isMoved, [0, 0, 0]))
      drawn.update(bodies, none, cuts)
      for (const by of [[3, 0, 1], [3.5, 0, 1], [40, 2, -7]] as Vec3[]) {
        bodies.update(maze(isMoved, by))
        drawn.update(bodies, none, cuts)
        const fresh = createBodies(), anew = createDrawnList()
        fresh.update(maze(isMoved, by))
        anew.update(fresh, none, cuts)
        expect(linesOf(drawn)).toEqual(linesOf(anew))
      }
    }
  })
})

describe('the shade on a floor', () => {
  const area = (points: ReadonlyArray<readonly [number, number]>) =>
    Math.abs(points.reduce((sum, [x, z], i) => {
    const [u, v] = points[(i + 1) % points.length]!
    return sum + x * v - u * z
  }, 0) / 2)

  it('is as wide as the wall is high, cut at the edge of the floor', () => {
    const floor = slab('floor', 0, -50, 10, 0), left = wall('left', [-0.5, 0], [-0.5, -50])
    const shade = shadeOn(floor, left)!
    expect(shade.height).toBe(0)
    // 0.42 cm to the right for each cm of height; the corner at the far end is cut off
    expect(Math.max(...shade.points.map(p => p[0]))).toBeCloseTo(4.2)
    expect(area(shade.points)).toBeCloseTo(4.2 * 50 - 4.2 * 4.2 / 2, 0)
    expect(shade.points.every(([x, z]) => x >= -1e-9 && x <= 10 + 1e-9 && z >= -50 - 1e-9 && z <= 1e-9))
      .toBe(true)
  })

  it('falls on the floor a thing stands on, not on one above it', () => {
    const lower = slab('lower', 0, 0, 40, 40)
    const upper = slab('upper', 0, 0, 40, 40, 30)
    const crate = box('crate', [4, 6, 4], [20, 3, 20])
    expect(shadeOn(lower, crate)).not.toBeNull()
    expect(shadeOn(upper, crate)).toBeNull()
    const far = box('far', [4, 6, 4], [90, 3, 20])
    expect(shadeOn(lower, far)).toBeNull()
  })

  it('is an ellipse under a ball', () => {
    const floor = slab('floor', -40, -40, 40, 40)
    const ball = bodyOf(shape('ball', { kind: 'sphere', radius: 3 }, [0, 10, 0]))
    const { points } = shadeOn(floor, ball)!
    expect(area(points)).toBeCloseTo(Math.PI * 3 * 3 * Math.hypot(1, 0.42 * Math.SQRT2), 0)
    expect(points.reduce((sum, p) => sum + p[0], 0) / points.length).toBeCloseTo(4.2)
  })
})

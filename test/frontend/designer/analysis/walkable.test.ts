// The walkable map (src/designer/analysis/walkable.ts): what it says of floors, walls, steps, drops,
// gaps and zones, at which height the feet are, where the open edges run, and that a coarse and a fine
// raster agree. Whether it is true is tested against the real mover (./mover.test.ts).
import { describe, expect, it } from 'vitest'
import type { Vec2, Vec3 } from '../../../../src/compiler/ir.ts'
import { ZONE_POINT_HEIGHT } from '../../../../src/motion/zones.ts'
import { lengthOf } from '../../../../src/designer/analysis/edges.ts'
import type { OpenEdge } from '../../../../src/designer/analysis/edges.ts'
import { distanceTo } from '../../../../src/designer/analysis/outline.ts'
import { DEFAULT_RIG, rigFacts } from '../../../../src/designer/analysis/rig.ts'
import type { Space } from '../../../../src/designer/analysis/space.ts'
import { CELL_STATES, explore, walkableMap } from '../../../../src/designer/analysis/walkable.ts'
import type { WalkableMap, WalkableOptions } from '../../../../src/designer/analysis/walkable.ts'
import { box, cylinder, floor, random, room, scene, spawn, sphere, tMaze, wall, zone } from './scenes.ts'
import type { SceneParts } from './scenes.ts'

const mapOf = (parts: SceneParts, options?: WalkableOptions) => walkableMap(scene(parts), DEFAULT_RIG, options)
const total = (edges: OpenEdge[]) => edges.reduce((sum, edge) => sum + lengthOf(edge), 0)
/** The cells the agent gets to, cm²: up to a cell more than its axis does, where a floor ends or a wall stands. */
const areaOf = ({ states, cell }: WalkableMap) =>
  cell * cell * states.reduce((sum, state) => sum + Number(state >= CELL_STATES.indexOf('edge')), 0)
/** Whether the agent gets to a point of the ground, or of a step on it. */
const isReached = (space: Space, x: number, z: number) => {
  const ground = space.groundAt(x, z, -1, 0.3)
  return !!ground && space.isReachedAt(x, z, ground)
}
/** A closed hall on a floor, `half` cm from its middle to each wall. */
const hall = (half: number) =>
  [floor('ground', [-half, -half], [half, half]), ...room('hall', [-half, -half], [half, half])]

describe('the rig facts', () => {
  it('are the documented limits (docs/movement-and-collision-limits.md, docs/rig-file-v1.md)', () => {
    expect(DEFAULT_RIG).toMatchObject({
      eyeHeight: 3.7, maxSpeed: 141, samplePeriodS: 0.05, reach: 0.52, narrowest: 1.04, bodyTop: 4.15,
      headroom: 4.17, step: 0.28, zonePoint: ZONE_POINT_HEIGHT, thinnestZone: 7.05,
    })
  })

  it('follow the eye height, the speed and the sample period', () => {
    expect(rigFacts({ eyeHeight: 2.5, maxSpeed: 100, samplePeriodS: 0.01 }))
      .toMatchObject({ headroom: 2.97, bodyTop: 2.95, thinnestZone: 1, step: 0.28 })
    // What is left out, or undefined, is the default; facts as they are can be given back in
    expect(rigFacts({ eyeHeight: undefined, maxSpeed: 100 })).toMatchObject({ eyeHeight: 3.7, thinnestZone: 5 })
    expect(rigFacts({ ...DEFAULT_RIG, maxSpeed: 100 }).thinnestZone).toBe(5)
    for (const wrong of [{ eyeHeight: 0 }, { maxSpeed: -1 }, { samplePeriodS: NaN }]) {
      expect(() => rigFacts(wrong)).toThrow(TypeError)
    }
  })
})

describe('the walkable map', () => {
  it('has the floor of a T-maze between its walls', () => {
    const map = mapOf(tMaze())
    expect(map).toMatchObject({ cell: 0.5, zones: ['goalLeft', 'goalRight'], edges: [] })
    // The axis keeps 0.52 off every wall: 8.96 by 198.96 in the arms, 8.96 by 100 in the stem
    expect(areaOf(map) / (8.96 * (198.96 + 100))).toBeCloseTo(1, 2)
    expect(map.stateAt(0, -5)).toEqual({ state: 'reachable', feet: 0 })
    expect(map.stateAt(99, -101).state).toBe('reachable')
    expect(map.stateAt(5.6, -50)).toEqual({ state: 'blocked', feet: null })
    expect(map.stateAt(50, -50)).toEqual({ state: 'void', feet: null })
    expect(map.stateAt(5000, 0)).toEqual({ state: 'void', feet: null })
  })

  it('is an array per cell, row by row, that stateAt reads', () => {
    const map = mapOf({
      fall: 'none', primitives: [floor('ground', [-10, -5], [10, 5]), box('step', [4, 0.2, 4], [6, 0.1, 0])],
    })
    expect([map.states.length, map.feet.length]).toEqual([map.columns * map.rows, map.columns * map.rows])
    for (let c = 0; c < map.states.length; c++) {
      const i = c % map.columns, j = Math.floor(c / map.columns)
      const { state, feet } = map.stateAt(map.x0 + (i + 0.5) * map.cell, map.z0 + (j + 0.5) * map.cell)
      expect([state, feet ?? NaN]).toEqual([CELL_STATES[map.states[c]!], map.feet[c]])
    }
    expect(map.stateAt(6.1, 0.1).feet).toBeCloseTo(0.2, 6)
  })

  it('keeps to about 400 by 400 cells of a round size, whatever the scene', () => {
    for (const half of [5, 40, 100, 400, 3000]) {
      const map = mapOf({ primitives: [floor('ground', [-half, -half], [half, half])], fall: 'none' })
      expect(map.columns * map.rows).toBeLessThanOrEqual(170_000)
      expect(areaOf(map) / (4 * half * half)).toBeCloseTo(1, 3)
    }
    const nothing = mapOf({ primitives: [] })
    expect([areaOf(nothing), nothing.edges, nothing.zones]).toEqual([0, [], []])
  })

  it('climbs steps up to 0.28 and stops at 0.29', () => {
    const steps = (rise: number) => mapOf({ fall: 'none', primitives: [
      ...hall(10), box('one', [20, rise, 10], [0, rise / 2, -5]), box('two', [20, 2 * rise, 5], [0, rise, -7.5]),
    ] })
    expect(steps(0.28).stateAt(0.1, -8.1).feet).toBeCloseTo(0.56, 5)
    expect(steps(0.28).stateAt(0.1, -8.1).state).toBe('reachable')
    expect(steps(0.29).stateAt(0.1, -8.1).state).toBe('blocked')
    // Down is as good as up
    const block = box('one', [6, 0.28, 6], [0, 0.14, 0])
    const down = mapOf({ fall: 'none', spawns: { start: spawn(0, 0, 0.28) }, primitives: [...hall(10), block] })
    expect(down.stateAt(8, 8)).toEqual({ state: 'reachable', feet: 0 })
  })

  it('wants the room of a whole stair: a second riser too close behind the first is a wall', () => {
    // Treads of 0.4 cm: at the first edge the body, 0.52 wide, already touches the second riser
    const stair = (tread: number) => {
      const steps = [1, 2, 3].map((k) => {
        const deep = 8 - tread * k
        return box(`s${k}`, [20, 0.28 * k, deep], [0, 0.14 * k, deep / 2 - 10])
      })
      return mapOf({ fall: 'none', primitives: [...hall(10), ...steps] }).stateAt(0.1, -8).state
    }
    expect([stair(0.6), stair(0.4)]).toEqual(['reachable', 'blocked'])
  })

  it('falls where the world has falls, and not where it has none', () => {
    const drop = (fall: 'gravity' | 'none') => mapOf({
      fall, spawns: { start: spawn(0, 0, 5) }, zones: { below: zone([15, 1, 0], [6, 4, 6]) },
      primitives: [floor('deck', [-5, -5], [5, 5], 5), floor('ground', [-20, -20], [20, 20])],
    })
    const falls = drop('gravity'), none = drop('none')
    expect(falls.stateAt(15, 15)).toEqual({ state: 'reachable', feet: 0 })
    expect(falls.zones).toEqual(['below'])
    expect(none.stateAt(15, 15)).toEqual({ state: 'unreachable', feet: 0 })
    expect(none.zones).toEqual([])
    // Under the deck's rim there is no room for the body
    expect(falls.stateAt(5.3, 0.1).state).toBe('blocked')
    expect(none.edges).toHaveLength(4)
    expect(total(none.edges)).toBeCloseTo(40, 6)
    expect(none.edges.map(({ height, below, floors }) => [height, below!.height, floors[0]!.surface.solid.id]))
      .toEqual(Array.from({ length: 4 }, () => [5, 0, 'deck']))
  })

  it('crosses a gap at the speed of a run, a narrow one at any speed, and none without falls', () => {
    const gap = (width: number, fall: 'gravity' | 'none' = 'gravity') => mapOf({
      fall, spawns: { start: spawn(0, 5) },
      primitives: [floor('near', [-10, 0], [10, 10]), floor('far', [-10, -10 - width], [10, -width])],
    })
    const isCrossed = (width: number, fall: 'gravity' | 'none') =>
      gap(width, fall).stateAt(0.1, -5 - width).state === 'reachable'
    // At 141 cm/s and 20 samples/s the agent moves 7.05 cm before it begins to fall
    expect([0.9, 3, 6.9, 7.2].map(width => isCrossed(width, 'gravity'))).toEqual([true, true, true, false])
    expect([0.2, 0.9, 3].map(width => isCrossed(width, 'none'))).toEqual([true, false, false])
    // A gap it cannot fall into is no open edge
    expect([total(gap(0.9).edges), total(gap(1.1).edges)]).toEqual([expect.closeTo(80, 6), expect.closeTo(120, 6)])
  })

  it('shows the highest floor the agent gets to where floors lie above one another', () => {
    // A bridge 5 cm up, with its foot on the floor by a stair at one end, and room to pass under it
    const ground = floor('ground', [-30, -20], [30, 20])
    const stairs = Array.from({ length: 19 }, (_, k) =>
      box(`s${k}`, [4, 0.26 * (k + 1), 1], [-20 + k, 0.13 * (k + 1), 0], { yaw: 90 }))
    const map = mapOf({
      fall: 'none', spawns: { start: spawn(-25, 0) },
      primitives: [ground, ...stairs, floor('bridge', [-1.5, -2], [20, 2], 5.2)],
    })
    expect(map.stateAt(10, 0.1)).toMatchObject({ state: 'reachable' })
    expect(map.stateAt(10, 0.1).feet).toBeCloseTo(5.2, 5)
    expect(map.stateAt(10, 10)).toEqual({ state: 'reachable', feet: 0 })
    // Its floor is 4.2 above the ground: just enough to walk under, which 4.1 is not
    const under = (top: number) => mapOf({
      fall: 'none', spawns: { start: spawn(0, 10) }, primitives: [ground, floor('bridge', [-30, -2], [30, 2], top)],
    }).stateAt(0, -10).state
    expect([under(5.2), under(5.1)]).toEqual(['reachable', 'unreachable'])
  })

  it('joins the edges of a floor made of several boxes, and leaves out what walls close', () => {
    // As Hallway02: three floors in a row, no walls
    const hallway = mapOf({ primitives: [
      floor('main', [-20, -70], [20, 70]), floor('front', [-20, 70], [20, 100]),
      floor('back', [-20, -100], [20, -70]),
    ] })
    expect(hallway.edges.map(lengthOf)).toEqual([200, 200, 40, 40])
    expect(hallway.edges[0]).toMatchObject({ height: 0, below: null })
    expect(hallway.edges[0]!.floors.map(({ surface }) => surface.solid.id)).toEqual(['main', 'front', 'back'])
    expect(hallway.stateAt(-19.9, 0).state).toBe('edge')
    // The floor lies on the side away from `out`
    for (const { from, to, out } of hallway.edges) {
      const x = (from[0] + to[0]) / 2, z = (from[1] + to[1]) / 2
      expect(hallway.stateAt(x - 0.1 * out[0], z - 0.1 * out[1]).state).toBe('edge')
      expect(hallway.stateAt(x + 0.1 * out[0], z + 0.1 * out[1]).state).toBe('void')
    }
    // A corridor without its end wall: only the end is open, 0.52 off the walls beside it
    const open = mapOf({ spawns: { start: spawn(0, -5) }, primitives: [
      floor('main', [-5, -40], [5, 0]), wall('left', [-5.5, 0], [-5.5, -40]),
      wall('right', [5.5, 0], [5.5, -40]), wall('end', [-6, 0.5], [6, 0.5]),
    ] })
    expect(open.edges).toHaveLength(1)
    expect(total(open.edges)).toBeCloseTo(8.96, 2)
    expect(open.edges[0]!.out).toEqual([0, -1])
    // A step down of 0.3 is no edge, one of 0.31 is
    const down = (depth: number) => mapOf({ primitives: [
      floor('low', [-20, -20], [20, 20], -depth), floor('high', [-5, -5], [5, 5]),
      ...room('hall', [-20, -20], [20, 20], { base: -1, height: 12 }),
    ] }).edges
    expect([down(0.3).length, total(down(0.31))]).toEqual([0, 40])
  })

  it('leaves an edge in one piece, on cells of any size', () => {
    // Points on an edge may fall on the border of two cells
    const parts: SceneParts = { primitives: [floor('ground', [-8, -8], [8, 8])], fall: 'none' }
    for (const cell of [undefined, 0.7, 1, 1.3, 2.5]) {
      expect([cell, mapOf(parts, { cell }).edges.map(lengthOf)]).toEqual([cell, [16, 16, 16, 16]])
    }
  })

  it('takes a turned floor for what it is', () => {
    const map = mapOf({ primitives: [box('floor', [30, 1, 8], [0, -0.5, 0], { yaw: 33 })], fall: 'none' })
    expect([areaOf(map) > 240, areaOf(map) < 255]).toEqual([true, true])
    expect(map.edges.map(lengthOf)).toEqual([30, 30, 8, 8].map(v => expect.closeTo(v, 6)))
  })

  it('tells unreachable rooms, their zones and obstacles from the rest', () => {
    const parts: SceneParts = {
      fall: 'none', spawns: { start: spawn(-10, 0), other: spawn(20, 10) },
      zones: { here: zone([-5, 5, 0], [6, 10, 6]), there: zone([20, 5, 10], [6, 10, 6]) }, primitives: [
        floor('ground', [-20, -20], [40, 20]), ...room('home', [-20, -20], [0, 20]),
        ...room('away', [10, -20], [40, 20]), cylinder('pillar', 2, 8, [-10, 4, 10]),
        sphere('ball', 2, [-10, 2, -10]), box('table', [6, 1, 6], [25, 0.5, 0]),
      ],
    }
    const map = mapOf(parts)
    expect(map.stateAt(15, 0)).toEqual({ state: 'unreachable', feet: 0 })
    expect(map.zones).toEqual(['here'])
    // The pillar, the ball, the table and the wall between the rooms
    for (const [x, z] of [[-10, 10], [-10, -10], [25, 0], [0.5, 0]] as const) {
      expect([x, z, map.stateAt(x, z).state]).toEqual([x, z, 'blocked'])
    }
    const other = mapOf(parts, { from: ['other'] }), both = mapOf(parts, { from: ['start', 'other'] })
    expect([other.zones, both.zones]).toEqual([['there'], ['here', 'there']])
    expect(other.stateAt(-10, 0).state).toBe('unreachable')
    expect(areaOf(both)).toBeCloseTo(areaOf(map) + areaOf(other), 6)
  })

  it('tells the floor on a platform from the floor under it, which is none', () => {
    const parts: SceneParts = {
      fall: 'none', spawns: { start: spawn(15, 0), top: spawn(0, 0, 5) },
      primitives: [...hall(20), box('platform', [20, 5, 20], [0, 2.5, 0])],
    }
    const ground = mapOf(parts), top = mapOf(parts, { from: ['top'] }), both = mapOf(parts, { from: ['start', 'top'] })
    expect([ground, top].map(map => map.stateAt(0.1, 0.1).state)).toEqual(['blocked', 'reachable'])
    expect(top.stateAt(0.1, 0.1).feet).toBe(5)
    expect(top.stateAt(15, 0)).toEqual({ state: 'unreachable', feet: 0 })
    // The hall 0.52 off its walls, less the platform and 0.52 round it, with round corners
    const around = 38.96 ** 2 - (20 ** 2 + 4 * 20 * 0.52 + Math.PI * 0.52 ** 2)
    expect([areaOf(ground) / around, areaOf(top) / 400]).toEqual([expect.closeTo(1, 1), expect.closeTo(1, 3)])
    expect(areaOf(both)).toBeCloseTo(areaOf(ground) + areaOf(top), 6)
  })

  it('has all of a floor and nothing beside it, on cells of any size', () => {
    const cases: Array<[string, SceneParts['primitives']]> = [
      ['an open floor', [floor('ground', [-13.3, -7.7], [13.3, 7.7])]],
      ['a turned floor', [box('ground', [30, 1, 8], [0, -0.5, 0], { yaw: 33 })]],
      ['a round floor', [cylinder('ground', 12, 1, [0, -0.5, 0])]],
      ['tiles', [-10, -5, 0, 5].map(x => floor(`x${x}`, [x, -4], [x + 5, 4]))],
      ['a hall with a pillar', [...hall(20), cylinder('pillar', 3, 8, [10, 4, 3])]],
      ['a hall with a turned block', [...hall(20), box('block', [8, 8, 5], [8, 4, 3], { yaw: 27 })]],
      ['a hall with a step', [...hall(20), box('step', [8, 0.28, 5], [8, 0.14, 3], { yaw: 27 })]],
    ]
    const next = random(8)
    for (const [name, primitives] of cases) {
      const { world } = scene({ fall: 'none', primitives })
      for (const cell of [undefined, 0.5, 1.7]) {
        const { space } = explore(world, DEFAULT_RIG, ['start'], { cell })
        for (let k = 0; k < 400; k++) {
          const x = 44 * next() - 22, z = 44 * next() - 22
          // From the border of the floor inwards, and from the walls; the search answers for parts of 0.7 cm
          const within = Math.max(...space.surfaces.map(floor => floor.height < 0.3 ? -distanceTo(floor.outline, x, z) : -Infinity))
          const room = Math.min(within, (space.nearestSolid(x, z, 0)?.distance ?? Infinity) - 0.52)
          if (Math.abs(room) > 1) expect([name, cell, x, z, isReached(space, x, z)]).toEqual([name, cell, x, z, room > 0])
        }
      }
    }
  })

  it('begins nowhere if the start is in a solid or over nothing', () => {
    const at = (x: number, z: number, y = 0) => areaOf(mapOf({ ...tMaze(), spawns: { start: spawn(x, z, y) } }))
    expect([at(5.5, -50), at(50, -50), at(0, -5, -3), at(4.7, -50)]).toEqual([0, 0, 0, 0])
    expect(at(4.49, -50)).toBeGreaterThan(2000) // within the skin of the wall, but not in it
    const falling = mapOf({ ...tMaze(), fall: 'gravity', spawns: { start: spawn(0, -5, 30) } })
    expect(falling.stateAt(0, -50)).toEqual({ state: 'reachable', feet: 0 })
  })

  it('agrees with itself on coarse and fine rasters', () => {
    // Crowded rooms with walls, pillars and slabs at random: a coarse search with parts of 0.7 cm and
    // searches on whole cells of other sizes must link the same floors
    let compared = 0, different = 0
    for (let seed = 1; seed <= 40; seed++) {
      const next = random(seed), about = (width: number) => width * (next() - 0.5), primitives = hall(14)
      for (let i = 0; i < 26; i++) {
        const x = about(28), z = about(28)
        if (Math.hypot(x, z) < 3) continue
        if (i % 3 === 0) primitives.push(cylinder(`c${i}`, 0.3 + 2 * next(), 8, [x, 4, z]))
        else if (i % 3 === 1) {
          const to: Vec2 = [x + about(14), z + about(14)]
          primitives.push(wall(`w${i}`, [x, z], to, { thickness: 0.1 + next() }))
        } else {
          const size: Vec3 = [2 + 5 * next(), 0.1 + 0.2 * next(), 2 + 5 * next()]
          primitives.push(box(`s${i}`, size, [x, 0.05, z], { yaw: 90 * next() }))
        }
      }
      const { world } = scene({ fall: 'none', primitives })
      const spaces = [{ coarse: true }, { cell: 0.3 }, { cell: 0.5 }, { cell: 1.7 }]
        .map(options => explore(world, DEFAULT_RIG, ['start'], options).space)
      for (let k = 0; k < 150; k++) {
        const x = about(28), z = about(28), near = spaces[0]!.nearestSolid(x, z, 0)
        if (near && near.distance < 0.6) continue
        compared++
        if (new Set(spaces.map(space => isReached(space, x, z))).size > 1) different++
      }
    }
    expect(compared).toBeGreaterThan(2000)
    // Single parts of slabs' corners differ; whole rooms would not go unnoticed
    expect(different).toBeLessThan(0.004 * compared)
  })
})

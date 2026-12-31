// How a scene is put together, floors and walls and which side of a wall is a corridor, and by that
// which walls the cut-away takes: on mazes with corners, islands, slanted walls and stacked floors.
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import type { Vec3 } from '../../../../src/compiler/ir.ts'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'
import type { ParameterValues } from '../../../../src/designer/generators/index.ts'
import { createBodies } from '../../../../src/designer/viewport/bodies.ts'
import type { Body } from '../../../../src/designer/viewport/bodies.ts'
import { createCutaway, stumpHeight } from '../../../../src/designer/viewport/cutaway.ts'
import { layOut } from '../../../../src/designer/viewport/layout.ts'
import type { Layout } from '../../../../src/designer/viewport/layout.ts'
import { bodyOf } from '../../../../src/designer/viewport/bodies.ts'
import { box, shape, slab, turnedY, wall } from './shapes.ts'

function mazeOf(generator: string, values: ParameterValues = {}): { bodies: readonly Body[], starts: Vec3[] } {
  const { world } = compileExperiment(generateExperiment(generator, values), { rapierVersion: 'test' }).ir!
  const bodies = createBodies()
  bodies.update(world)
  return { bodies: bodies.list, starts: Object.values(world.spawns).map(s => s.position) }
}

const sizeOf = ({ half }: Body): Vec3 => [2 * half[0], 2 * half[1], 2 * half[2]]

/** The ids of what is cut for a camera, with a fresh memory. */
function cutFrom(bodies: readonly Body[], layout: Layout, camera: Vec3): string[] {
  const cuts = createCutaway().decide(layout, new Map(bodies.map(b => [b.id, b])), camera)
  return [...cuts].map(([id, cut]) => cut === 'gone' ? `${id} gone` : id).sort()
}

/** A direction from above at an angle on the compass, 0 looking from +Z toward -Z, from far away. */
const from = (degrees: number): Vec3 =>
  [500 * Math.sin((degrees * Math.PI) / 180), 300, 500 * Math.cos((degrees * Math.PI) / 180)]

describe('how a scene is put together', () => {
  it('tells floors, walls, posts, panels and things apart', () => {
    const bodies = [
      slab('floor', -6, -50, 6, 1), wall('left', [-5.5, 0], [-5.5, -50]), wall('end', [-6, 0.5], [6, 0.5]),
      bodyOf(shape('post', { kind: 'cylinder', radius: 0.6, height: 10 }, [-5.6, 5, 0.4])),
      bodyOf(shape('panel', { kind: 'plane', size: [8, 6] }, [-4.9, 5, -20], turnedY(90))),
      bodyOf(shape('pillar', { kind: 'cylinder', radius: 1, height: 10 }, [1, 5, -30])),
      box('crate', [4, 4, 4], [0, 2, -40]),
    ]
    const { parts, wallHeight } = layOut(bodies)
    expect([...parts].map(([id, part]) => [id, part.kind])).toEqual([
      ['floor', 'floor'], ['left', 'wall'], ['end', 'wall'], ['post', 'post'], ['panel', 'mounted'],
      ['pillar', 'thing'], ['crate', 'thing'],
    ])
    expect(parts.get('panel')).toEqual({ kind: 'mounted', walls: ['left'] })
    expect(wallHeight).toBe(10)
  })

  it('takes a panel as high as its wall that ends in a corner for a panel, not for a post', () => {
    const bodies = [
      slab('floor', -6, -50, 6, 1), wall('left', [-5.5, 0], [-5.5, -50]), wall('end', [-6, 0.5], [6, 0.5]),
      bodyOf(shape('panel', { kind: 'plane', size: [30, 10] }, [-4.95, 5, -15], turnedY(90))),
    ]
    const layout = layOut(bodies)
    expect(layout.parts.get('panel')).toEqual({ kind: 'mounted', walls: ['left'] })
    // From the front right one looks at it over the end, which is cut; from the left it goes with its wall
    expect(cutFrom(bodies, layout, from(33))).toEqual(['end'])
    expect(cutFrom(bodies, layout, from(-90))).toContain('panel gone')
  })

  it('takes no crate for a wall, however it is stretched on the way to its new size', () => {
    const kindOf = (size: Vec3) =>
      layOut([slab('floor', -30, -30, 30, 30), box('it', size, [0, size[1] / 2, 0])]).parts.get('it')!.kind
    expect(([[6, 6, 6], [11, 6, 5], [20, 6, 5], [5, 6, 11]] as Vec3[]).map(kindOf)).toEqual(
      ['thing', 'thing', 'thing', 'thing'],
    )
    expect(([[20, 10, 1], [20, 10, 5], [10, 4, 2]] as Vec3[]).map(kindOf)).toEqual(['wall', 'wall', 'wall'])
  })

  it('takes the pieces of a curve for walls also where they are hardly longer than thick, and posts for posts', () => {
    for (const [generator, values] of [
      ...[1, 2, 3, 5].map(wallThickness => ['sTrack', { wallThickness }] as const),
      ['openField', { shape: 'round', wallThickness: 5 }],
    ] as const) {
      const { bodies, starts } = mazeOf(generator, values), { parts } = layOut(bodies, starts)
      const kinds = (ids: RegExp) => new Set([...parts].filter(([id]) => ids.test(id)).map(([, part]) => part.kind))
      expect(kinds(/post\d+$/i), JSON.stringify(values)).toEqual(new Set(['post']))
      expect(kinds(/^(bend1Right|bend2Left|wall)\d+$/), JSON.stringify(values)).toEqual(new Set(['wall']))
    }
  })

  it('takes the steps of a stair for floor, up to what they lead to, and what is higher for a thing', () => {
    // Each step is a block from the ground up, 0.3 higher than the one before
    const steps = Array.from({ length: 20 }, (_, i) =>
      box(`step${i}`, [8, 0.3 * (i + 1), 2], [0, (0.3 * (i + 1)) / 2, -11 - 2 * i]))
    const bodies = [
      slab('floor', -10, -10, 10, 10), ...steps, box('landing', [8, 6, 8], [0, 3, -54]),
      box('block', [8, 6, 8], [30, 3, 0]), slab('ground', 20, -10, 40, 10),
    ]
    const { parts } = layOut(bodies)
    for (const { id } of [...steps, bodies.find(b => b.id === 'landing')!]) {
      expect(parts.get(id)!.kind, id).toBe('floor')
    }
    expect(parts.get('block')!.kind).toBe('thing')
  })

  it('finds the inside of every wall of the generated mazes', () => {
    // Every wall of these stands between a corridor and the outside, or ground no animal gets to
    for (const generator of [
      'tMaze', 'yMaze', 'plusMaze', 'radialArm', 'figureEight', 'gridMaze', 'linearTrack', 'openField',
      'room',
    ]) {
      const { bodies, starts } = mazeOf(generator)
      for (const [id, part] of layOut(bodies, starts).parts) {
        if (part.kind === 'wall') expect(part.wall.inside.filter(Boolean), `${generator} ${id}`).toHaveLength(1)
      }
    }
  })

  it('gives what stands on walls, and a lintel over a door, to these walls', () => {
    // A room with a door in its far wall and a roofed passage behind it; a wall in two halves; a ball and a cap
    const bodies = [
      slab('floor', -28, -28, 28, 28), wall('farLeft', [-28, -27.5], [-4.5, -27.5]),
      wall('farRight', [4.5, -27.5], [28, -27.5]),
      wall('lintel', [-4.5, -27.5], [4.5, -27.5], { base: 6, height: 4 }),
      slab('passage', -5.5, -48, 5.5, -28), wall('passageLeft', [-5, -28], [-5, -48], { height: 6 }),
      wall('passageRight', [5, -28], [5, -48], { height: 6 }), slab('roof', -5.5, -48, 5.5, -28, 7),
      wall('left', [-27.5, 28], [-27.5, -27], { height: 5 }),
      box('leftUpper', [1, 5, 55], [-27.5, 7.5, 0.5]), wall('right', [27.5, -27], [27.5, 28]),
      box('cap', [2, 0.5, 40], [27.5, 10.25, 0]),
      bodyOf(shape('ball', { kind: 'sphere', radius: 2 }, [-27.5, 12, 20])),
      box('crate', [6, 6, 6], [0, 3, 0]), box('onCrate', [4, 4, 4], [0, 8, 0]),
    ]
    const layout = layOut(bodies, [[0, 0, 15], [0, 0, -40]]), { parts } = layout
    expect(parts.get('lintel')).toEqual({ kind: 'mounted', walls: ['farLeft', 'farRight'], over: 'gap' })
    // On a plan the upper part of a wall is as solid as the wall, and what stands out over it is not
    expect(parts.get('leftUpper')).toEqual({ kind: 'mounted', walls: ['left'], over: 'wall' })
    expect(parts.get('cap')).toEqual({ kind: 'mounted', walls: ['right'], over: 'gap' })
    expect(parts.get('ball')).toEqual({ kind: 'mounted', walls: ['left'] })
    expect(['crate', 'onCrate', 'roof'].map(id => parts.get(id)!.kind)).toEqual(['thing', 'thing', 'floor'])
    // The room's far walls stand and so does the lintel; from behind all three are gone
    const front = cutFrom(bodies, layout, from(33)), behind = cutFrom(bodies, layout, from(180))
    expect(front.filter(id => /far|lintel/.test(id))).toEqual([])
    expect(front).toEqual(expect.arrayContaining(['right', 'cap gone']))
    expect(behind).toEqual(expect.arrayContaining(['farLeft', 'farRight', 'lintel gone']))
    expect(cutFrom(bodies, layout, from(-90)))
      .toEqual(expect.arrayContaining(['left', 'leftUpper gone', 'ball gone']))
    // In the middle of a gesture just as well
    expect(layout.touched(bodies, ['leftUpper', 'ball', 'lintel']).parts).toEqual(parts)
  })

  it('measures a wall from the floor right before it, not from the ground far below or beside', () => {
    // Paths on a wide lawn that lies 1 lower, beds beside them that lie 0.6 higher
    const bodies = [
      slab('ground', -400, -400, 400, 400, -1), slab('paths', -50, -50, 50, 50),
      slab('bed', 6, -40, 30, 40, 0.6), wall('hedge', [5, -40], [5, 40], { height: 7, thickness: 2 }),
      wall('outer', [-49, -50], [-49, 50], { height: 7 }),
    ]
    const layout = layOut(bodies, [[0, 0, 0]])
    const floorOf = (id: string) => {
      const part = layout.parts.get(id)!
      return part.kind === 'wall' ? part.wall.floor : null
    }
    expect([floorOf('hedge'), floorOf('outer')]).toEqual([0.6, 0])
    // Where they meet they are cut at one height, that over the higher floor
    const joined = layOut([...bodies, wall('end', [6, -40.5], [-49, -40.5], { height: 7 })], [[0, 0, 0]])
    const floors = ['hedge', 'end'].map((id) => {
      const part = joined.parts.get(id)!
      return part.kind === 'wall' ? part.wall.floor : null
    })
    expect(floors).toEqual([0.6, 0.6])
    const cuts = createCutaway().decide(layout, new Map(bodies.map(b => [b.id, b])), from(-90))
    const cut = cuts.get('outer')
    // The stump stands out of the paths, or the two would lie in one plane and flicker
    expect(cut).toBeGreaterThan(0.5)
  })

  it('knows a wall between two corridors, and a free wall in a hall', () => {
    const { bodies, starts } = mazeOf('serpentine')
    const between = [...layOut(bodies, starts).parts.values()]
      .filter(p => p.kind === 'wall' && p.wall.inside[0] && p.wall.inside[1])
    expect(between.length).toBeGreaterThan(2)
    const hall = [slab('ground', -100, -100, 100, 100), wall('screen', [-10, 0], [10, 0])]
    const part = layOut(hall, [[0, 0, 50]]).parts.get('screen')
    expect(part?.kind === 'wall' && part.wall.inside).toEqual([false, false])
  })

  it('keeps the look of a maze when one wall of it is moved, leaves a gap or closes a corridor', () => {
    const insides = (layout: Layout, but: string) => new Map([...layout.parts].flatMap(
      ([id, part]) => part.kind === 'wall' && id !== but ? [[id, part.wall.inside.join()] as const] : [],
    ))
    for (const generator of ['gridMaze', 'radialArm', 'figureEight', 'yMaze']) {
      const { bodies, starts } = mazeOf(generator), before = layOut(bodies, starts)
      const walls = bodies.filter(b => before.parts.get(b.id)!.kind === 'wall')
      for (const moved of walls.filter((_, i) => i % 5 === 0)) {
        for (const [dx, dz] of [[7, 0], [0, 7], [300, 0]] as const) {
          const [x, y, z] = moved.center
          const there = box(moved.id, sizeOf(moved), [x + dx, y, z + dz], [...moved.rotation])
          const after = bodies.map(b => b === moved ? there : b)
          const now = insides(layOut(after, starts, before), moved.id)
          let turned = 0
          for (const [id, inside] of insides(before, moved.id)) if (now.get(id) !== inside) turned++
          // Its neighbours may have other ground before them now; the maze as a whole looks the same
          expect(turned, `${generator} ${moved.id} by ${dx} ${dz}`).toBeLessThanOrEqual(4)
        }
      }
    }
  })

  it('judges afresh once a maze is closed again', () => {
    // A ring with an island in it. The island has a gap at first: the animal can be on both sides of its walls
    const outside = [
      slab('floor', -30, -30, 30, 30), wall('north', [-20, -20], [20, -20]), wall('south', [-20, 20], [20, 20]),
      wall('west', [-20, -20], [-20, 20]), wall('east', [20, -20], [20, 20]),
    ]
    const island = [
      wall('islandNorth', [-8, -8], [8, -8]), wall('islandSouth', [-8, 8], [8, 8]),
      wall('islandWest', [-8, -8], [-8, 8]),
    ]
    const last = wall('islandEast', [8, -8], [8, 8])
    const starts: Vec3[] = [[0, 0, 14]]
    const insideOf = (layout: Layout, id: string) => {
      const part = layout.parts.get(id)!
      return part.kind === 'wall' ? part.wall.inside : null
    }
    const open = layOut([...outside, ...island], starts)
    expect(insideOf(open, 'islandNorth')).toEqual([true, true])
    const closed = layOut([...outside, ...island, last], starts, open)
    for (const id of ['islandNorth', 'islandSouth', 'islandWest', 'islandEast', 'north', 'east']) {
      expect(insideOf(closed, id)!.filter(Boolean), id).toHaveLength(1)
    }
    // A gap to the outside changes nothing of that, but for the wall that stands right behind it
    const gap = layOut([...outside.filter(b => b.id !== 'east'), ...island, last], starts, closed)
    for (const { id } of island) expect(insideOf(gap, id)).toEqual(insideOf(closed, id))
  })

  it('looks only at what has changed in the middle of a gesture', () => {
    const { bodies, starts } = mazeOf('tMaze')
    const whole = layOut(bodies, starts), id = [...whole.parts].find(([, p]) => p.kind === 'wall')![0]
    const moved = bodies.map(
      b => b.id === id ? { ...b, center: [b.center[0] + 1, b.center[1], b.center[2]] as Vec3, bounds: {
        min: [b.bounds.min[0] + 1, b.bounds.min[1], b.bounds.min[2]] as Vec3,
        max: [b.bounds.max[0] + 1, b.bounds.max[1], b.bounds.max[2]] as Vec3,
      } } : b,
    )
    const next = whole.touched(moved, [id])
    for (const [other, part] of whole.parts) if (other !== id) expect(next.parts.get(other)).toBe(part)
    expect(next.parts.get(id)).toEqual(layOut(moved, starts).parts.get(id))
    expect(next.touched(moved.slice(1), []).parts.has(moved[0]!.id)).toBe(false)
  })
})

describe('an arm of a maze on the way to another place', () => {
  /** Turned about the origin by an angle and moved. */
  const carry = (body: Body, degrees: number, [x, y, z]: Vec3): Body => {
    const c = Math.cos((degrees * Math.PI) / 180), s = Math.sin((degrees * Math.PI) / 180)
    const [a, b, d] = body.center, half = Math.atan2(body.rotation[1], body.rotation[3])
    return box(
      body.id, sizeOf(body), [c * a + s * d + x, b + y, -s * a + c * d + z],
      turnedY((2 * half * 180) / Math.PI + degrees),
    )
  }
  const { bodies, starts } = mazeOf('plusMaze'), layout = layOut(bodies, starts)
  const isArm = ({ center }: Body) => center[0] > 8
  const arm = bodies.filter(isArm).map(body => body.id)

  it('keeps its look: what was a wall with a corridor on one side still is one', () => {
    expect(arm.length).toBeGreaterThan(3)
    for (const [degrees, by] of [[0, [30, 0, 0]], [0, [3, 0, -200]], [20, [5, 2, 0]]] as Array<[number, Vec3]>) {
      const next = layout.touched(bodies.map(body => isArm(body) ? carry(body, degrees, by) : body), arm)
      for (const [id, part] of layout.parts) {
        const now = next.parts.get(id)!
        expect(now.kind, id).toBe(part.kind)
        if (now.kind !== 'wall' || part.kind !== 'wall') continue
        const { inside, sides, floor, normal } = now.wall
        expect([inside, sides], id).toEqual([part.wall.inside, part.wall.sides])
        if (!arm.includes(id)) continue
        expect(floor, id).toBeCloseTo(part.wall.floor + by[1])
        // Its normal has turned along
        const [x, z] = part.wall.normal, c = Math.cos((degrees * Math.PI) / 180)
        expect(normal[0] * x + normal[1] * z, id).toBeCloseTo(c)
      }
    }
  })

  it('is looked at anew when only a part of it moves', () => {
    const [first, second] = arm.filter(id => layout.parts.get(id)!.kind === 'wall') as [string, string]
    // The two go their own ways
    const after = bodies.map(body => body.id === first ? carry(body, 0, [500, 0, 0])
      : body.id === second ? carry(body, 0, [0, 0, 500]) : body)
    const next = layout.touched(after, [first, second])
    expect([first, second].map(id => next.parts.get(id)!.kind)).toEqual(['thing', 'thing'])
  })
})

describe('the cut-away', () => {
  it('cuts the walls between the camera and the floor of a T-maze, and no other', () => {
    const { bodies, starts } = mazeOf('tMaze'), layout = layOut(bodies, starts)
    const cut = cutFrom(bodies, layout, from(33))
    expect(cut).toEqual(['leftArmNear', 'rightArmEnd', 'rightArmNear', 'stemEnd', 'stemRight'])
    // From the other side it is the other walls
    const rest = [...layout.parts].filter(
      ([, p]) => p.kind === 'wall',
    ).map(([id]) => id).filter(id => !cut.includes(id)).sort()
    expect(cutFrom(bodies, layout, from(213))).toEqual(rest)
  })

  it('works at any angle', () => {
    const { bodies, starts } = mazeOf('radialArm'), layout = layOut(bodies, starts)
    for (const at of [0, 25, 90, 200, 310]) {
      const camera = from(at), cut = cutFrom(bodies, layout, camera)
      for (const [id, part] of layout.parts) {
        if (part.kind !== 'wall') continue
        const { center, normal, inside } = part.wall
        const side = (camera[0] - center[0]) * normal[0] + (camera[2] - center[1]) * normal[1]
        const away = (inside[0] ? -side : side) / Math.hypot(camera[0] - center[0], camera[2] - center[1])
        if (Math.abs(away) > 0.1) expect(cut.includes(id), `${id} from ${at}`).toBe(away > 0)
      }
    }
  })

  it('always cuts a wall between two corridors', () => {
    const { bodies, starts } = mazeOf('serpentine'), layout = layOut(bodies, starts)
    const between = [...layout.parts].filter(
      ([, p]) => p.kind === 'wall' && p.wall.inside[0] && p.wall.inside[1],
    ).map(([id]) => id)
    for (const at of [0, 90, 180, 270]) {
      expect(cutFrom(bodies, layout, from(at))).toEqual(expect.arrayContaining(between))
    }
  })

  it('takes posts and panels with their walls, and nothing else', () => {
    const bodies = [
      slab('floor', -6, -50, 6, 1), wall('left', [-5.5, 0], [-5.5, -50]), wall('right', [5.5, 0], [5.5, -50]),
      wall('end', [-6, 0.5], [6, 0.5]),
      bodyOf(shape('corner', { kind: 'cylinder', radius: 0.6, height: 10 }, [5.6, 5, 0.4])),
      bodyOf(shape('other', { kind: 'cylinder', radius: 0.6, height: 10 }, [-5.6, 5, 0.4])),
      bodyOf(shape('panel', { kind: 'plane', size: [8, 6] }, [4.9, 5, -20], turnedY(-90))),
      bodyOf(shape('pillar', { kind: 'cylinder', radius: 1, height: 10 }, [0, 5, -30])),
    ]
    const layout = layOut(bodies, [[0, 0, -10]])
    // The post at the corner of two cut walls goes, that between a cut and a standing one stays
    expect(cutFrom(bodies, layout, from(33))).toEqual(['corner', 'end', 'panel gone', 'right'])
    const cuts = createCutaway().decide(layout, new Map(bodies.map(b => [b.id, b])), from(33))
    expect(cuts.get('right')).toBe(stumpHeight(10))
    expect(stumpHeight(10)).toBeCloseTo(1.2)
  })

  it('goes by the floor a wall stands on, also upstairs', () => {
    const upstairs = [
      slab('lower', -20, -20, 20, 20), slab('upper', -20, -20, 20, 20, 30),
      wall('low', [20.5, -20], [20.5, 20]), wall('high', [20.5, -20], [20.5, 20], { base: 30 }),
      wall('highFar', [-20.5, -20], [-20.5, 20], { base: 30 }),
    ]
    const layout = layOut(upstairs, [[0, 30, 0], [0, 0, 0]])
    const cuts = createCutaway().decide(layout, new Map(upstairs.map(b => [b.id, b])), from(90))
    expect([...cuts.keys()].sort()).toEqual(['high', 'low'])
    expect(cuts.get('high')).toBe(30 + stumpHeight(10))
  })

  it('does not flicker where a wall is seen from its edge', () => {
    const bodies = [
      slab('floor', -5, -50, 5, 0), wall('left', [-5.5, 0], [-5.5, -50]), wall('right', [5.5, 0], [5.5, -50]),
    ]
    const layout = layOut(bodies, [[0, 0, -10]])
    const byId = new Map(bodies.map(b => [b.id, b]))
    const cutaway = createCutaway()
    const seen = new Set<string>(), from = (x: number) => [...cutaway.decide(layout, byId, [x, 200, 500]).keys()].join()
    const beside = from(400)
    // The camera trembles about the line along the walls
    for (let i = 0; i < 200; i++) seen.add(from(5.5 + 12 * Math.sin(i)))
    expect([...seen]).toEqual([beside])
    expect(from(-400)).not.toBe(beside)
    // Without a camera nothing is cut, and it begins anew
    expect(cutaway.decide(layout, byId, null).size).toBe(0)
  })
})

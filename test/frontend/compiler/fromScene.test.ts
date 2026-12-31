// From a compiled world to its collider manifest (src/compiler/physics/fromScene.ts; ADR-0001 R5, plan
// items TS-04 and MOT-08): the solids and zones, with their objects as sources; a T-maze and Hallway04
// against the manifests the partitioner gives for the same solids; the colliders where the shapes are
// drawn, checked in Rapier; objects that cannot collide, all of them; and the limit on pieces, without
// which a file in the wrong unit would take all memory.
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import type { CompiledPrimitive, CompiledWorld, CompiledZone, PrimitiveShape } from '../../../src/compiler/ir.ts'
import {
  MAX_PIECES, partitionScene, sceneManifest, sceneSolids, sceneZones,
} from '../../../src/compiler/physics/fromScene.ts'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import { buildManifest, manifestHash } from '../../../src/compiler/physics/manifest.ts'
import { partition, PartitionError, WHY } from '../../../src/compiler/physics/partition.ts'
import type { BoxSolid, Solid } from '../../../src/compiler/physics/partition.ts'
import { eulerRotation, quaternionOf, yawRotation } from '../../../src/compiler/rotation.ts'
import { describeColliders, GROUPS, instantiate } from '../../../src/motion/instantiate.ts'
import type { Quat, Vec3 } from '../../../src/motion/manifest.ts'
import { lcg } from '../motion/coreScript.ts'
import { readMaze, shippedMazes } from '../v0Reference/harness.ts'

const OPTIONS = { rapierVersion: '0.14.0' }
const UPRIGHT: Quat = [0, 0, 0, 1]

function world(primitives: CompiledPrimitive[], more: Partial<CompiledWorld> = {}): CompiledWorld {
  return {
    id: 'main', fall: 'none', gravity: -981, environment: { background: '#000000', fog: null, skybox: null },
    lights: [], textures: {}, materials: {}, primitives, spawns: { start: { position: [0, 0, 0], yaw: 0 } },
    zones: {}, ...more,
  }
}
type More = Partial<CompiledPrimitive>
const shape = (id: string, form: PrimitiveShape, position: Vec3, more: More = {}): CompiledPrimitive => ({
  id, groups: [], shape: form, position, rotation: UPRIGHT, material: null, solid: form.kind !== 'plane', ...more,
})
const box = (id: string, size: Vec3, position: Vec3, more: More = {}) =>
  shape(id, { kind: 'box', size }, position, more)
const cylinder = (id: string, radius: number, height: number, position: Vec3, more: More = {}) =>
  shape(id, { kind: 'cylinder', radius, height }, position, more)
const ball = (id: string, radius: number, position: Vec3) => shape(id, { kind: 'sphere', radius }, position)
const zone = (size: Vec3, position: Vec3, rotation: Quat = UPRIGHT): CompiledZone => ({ size, position, rotation })
/** A quaternion for a turn about +Y, and for Euler angles, degrees. */
const yaw = (degrees: number): Quat => quaternionOf(yawRotation(degrees))
const euler = (...degrees: Vec3): Quat => quaternionOf(eulerRotation(degrees))
/** The same box as a solid for partition(), written out. */
const solid = (id: string, [x, y, z]: Vec3, translation: Vec3): BoxSolid =>
  ({ id, halfExtents: [x / 2, y / 2, z / 2], translation, rotation: UPRIGHT })

beforeAll(async () => {
  await RAPIER.init()
})

describe('sceneSolids', () => {
  const lying = euler(0, 0, 90)
  const all = world([
    box('b', [4, 6, 8], [1, 2, 3], { rotation: yaw(30) }),
    shape('p', { kind: 'plane', size: [10, 5] }, [0, 0, 0]),
    cylinder('c', 2, 9, [4, 5, 6], { rotation: lying }),
    box('ghost', [1, 1, 1], [0, 0, 0], { solid: false }),
    { ...ball('s', 7, [7, 8, 9]), rotation: lying },
  ])

  it('are the solid shapes in their order, by the ids of their objects', () => {
    expect(sceneSolids(all)).toEqual([
      { id: 'b', halfExtents: [2, 3, 4], translation: [1, 2, 3], rotation: yaw(30) },
      {
        id: 'c', shape: { kind: 'cylinder', halfHeight: 4.5, radius: 2 },
        translation: [4, 5, 6], rotation: lying,
      },
      // a ball has no rotation worth a different hash
      { id: 's', shape: { kind: 'ball', radius: 7 }, translation: [7, 8, 9], rotation: UPRIGHT },
    ])
  })

  it('are copies: a manifest can be changed without changing the world', () => {
    const [first] = sceneSolids(all) as BoxSolid[]
    first!.translation[0] = 99
    first!.rotation[0] = 99
    expect(all.primitives[0]!.position).toEqual([1, 2, 3])
    expect(all.primitives[0]!.rotation[0]).toBe(0)
  })
})

describe('zones', () => {
  it('are entries named after them, sorted by id, that no object can share a name with', () => {
    const turned = yaw(45)
    const w = world([box('goal', [1, 1, 1], [0, 0, 0])], {
      zones: {
        start: zone([4, 6, 8], [0, 3, 0]), goal: zone([1, 2, 3], [9, 8, 7], turned),
        Zone10: zone([1, 1, 1], [0, 0, 0]),
      },
    })
    expect(sceneZones(w)).toEqual([
      expect.objectContaining({ id: 'zone:Zone10', zone: 'Zone10' }),
      {
        id: 'zone:goal', zone: 'goal', tags: [], shape: { kind: 'cuboid', halfExtents: [0.5, 1, 1.5] },
        translation: [9, 8, 7], rotation: turned, enabled: true, sources: ['goal'],
      },
      expect.objectContaining({ id: 'zone:start', zone: 'start' }),
    ])
    const { manifest } = sceneManifest(w, OPTIONS)
    expect(manifest.zones).toEqual(sceneZones(w))
    expect(manifest.colliders.map(c => c.id)).toEqual(['goal'])
  })
})

describe('the manifest of a T-maze', () => {
  // A stem 20 wide and 100 long that meets a crossbar 120 wide; its floor is two boxes, not one rectangle
  const parts: Array<[string, Vec3, Vec3]> = [
    ['stemFloor', [20, 1, 100], [0, -0.5, 50]],
    ['barFloor', [120, 1, 20], [0, -0.5, -10]],
    ['stemLeft', [1, 10, 100], [-10.5, 5, 50]],
    ['stemRight', [1, 10, 100], [10.5, 5, 50]],
    ['stemEnd', [20, 10, 1], [0, 5, 100.5]],
    ['barFar', [120, 10, 1], [0, 5, -20.5]],
    ['barLeftEnd', [1, 10, 20], [-60.5, 5, -10]],
    ['barRightEnd', [1, 10, 20], [60.5, 5, -10]],
    ['barNearLeft', [50, 10, 1], [-35, 5, 0.5]],
    ['barNearRight', [50, 10, 1], [35, 5, 0.5]],
  ]
  const maze = world(parts.map(([id, size, at]) => box(id, size, at)), {
    fall: 'gravity', gravity: -500,
    zones: { goalRight: zone([20, 10, 20], [50, 5, -10]), goalLeft: zone([20, 10, 20], [-50, 5, -10]) },
  })

  it('is what partition() gives for the same solids', () => {
    const solids = parts.map(([id, size, at]) => solid(id, size, at))
    const direct = partition({ solids, zones: sceneZones(maze) })
    const expected = buildManifest(direct, { ...OPTIONS, motion: { gravity: -500, fall: 'gravity' } })
    const { manifest, hash, notes } = sceneManifest(maze, OPTIONS)
    expect(manifest).toEqual(expected)
    expect(hash).toBe(manifestHash(expected))
    expect(notes).toEqual(direct.notes)
    // the walls of 100 and 120 in pieces of at most 40, those of 50 in halves
    const pieces = Object.fromEntries(manifest.colliders.filter(c => c.piece).map(c => [c.sources[0], c.piece![1]]))
    expect(pieces).toEqual({ stemLeft: 3, stemRight: 3, barFar: 3, barNearLeft: 2, barNearRight: 2 })
    // the floor's two boxes touch but form no rectangle, so both stay, uncut
    const floors = manifest.colliders.filter(c => c.why === WHY.floor)
    expect(floors.map(c => c.id)).toEqual(['stemFloor', 'barFloor'])
    expect(notes[0]).toMatch(/stemFloor, barFloor: coplanar walkable boxes whose union is not a box/)
  })

  it('stands in Rapier with its zones', () => {
    const { manifest } = sceneManifest(maze, OPTIONS)
    const q = instantiate(RAPIER, manifest)
    const records = describeColliders(RAPIER, q)
    expect(records.filter(r => r.sensor).map(r => r.id)).toEqual(['zone:goalLeft', 'zone:goalRight'])
    expect(records.filter(r => !r.sensor)).toHaveLength(manifest.colliders.length)
    q.world.free()
  })
})

it("Hallway04's boxes give the colliders of the v0 bridge", () => {
  // public/mazes/Hallway04/Hallway04.json as compiled primitives, for the walls and floors of the paper
  const blue: Array<[string, number]> = [['front', 85], ['back', -85]]
  const maze = world([
    box('mainFloor', [40, 1, 140], [0, -0.5, 0]),
    ...blue.map(([name, z]) => box(`${name}BlueFloor`, [40, 1, 30], [0, -0.5, z])),
    box('leftWall', [1, 10, 140], [-20.5, 5, 0]),
    box('rightWall', [1, 10, 140], [20.5, 5, 0]),
    box('leftFrontBlueWall', [1, 10, 30], [-20.5, 5, 85]),
    box('rightFrontBlueWall', [1, 10, 30], [20.5, 5, 85]),
    box('leftBackBlueWall', [1, 10, 30], [-20.5, 5, -85]),
    box('rightBackBlueWall', [1, 10, 30], [20.5, 5, -85]),
    box('frontWall', [40, 10, 1], [0, 5, 100.5]),
    box('backWall', [40, 10, 1], [0, 5, -100.5]),
  ], { fall: 'gravity' })
  const v0 = v0Manifest(readMaze(shippedMazes().find(m => m.name === 'Hallway04')!), OPTIONS)
  expect(sceneManifest(maze, OPTIONS)).toMatchObject({ manifest: v0.manifest, hash: v0.hash })
})

describe('colliders stand where the shapes are drawn (ADR-0001 R5)', () => {
  it('for boxes, balls and cylinders at any rotation that is allowed', () => {
    const random = lcg(12)
    const number = (low: number, high: number) => low + random() * (high - low)
    const rotations = [
      euler(0, 0, 0), euler(0, 33, 0), euler(90, 0, 20), euler(0, 70, 90), euler(50, 0, 0), euler(0, 15, 45),
      euler(180, 5, 0),
    ]
    const primitives = Array.from({ length: 40 }, (_, i): CompiledPrimitive => {
      const at: Vec3 = [number(-100, 100), number(-20, 20), number(-100, 100)]
      const rotation = rotations[i % rotations.length]!
      switch (i % 3) {
        case 0: return box(`n${i}`, [number(2, 90), number(2, 60), number(2, 50)], at, { rotation })
        case 1: return cylinder(`n${i}`, number(1, 20), number(2, 40), at, { rotation })
        default: return { ...ball(`n${i}`, number(1, 25), at), rotation }
      }
    })
    const { manifest } = sceneManifest(world(primitives), OPTIONS)
    const q = instantiate(RAPIER, manifest)

    /** How far a point is outside a drawn shape (negative inside), in the shape's own axes. */
    const outside = ({ shape: form, position, rotation }: CompiledPrimitive, point: Vec3): number => {
      const local = new THREE.Vector3(...point).sub(new THREE.Vector3(...position))
        .applyQuaternion(new THREE.Quaternion(...rotation).invert())
      const [x, y, z] = local.toArray().map(Math.abs)
      switch (form.kind) {
        case 'box': return Math.max(x! - form.size[0] / 2, y! - form.size[1] / 2, z! - form.size[2] / 2)
        case 'cylinder': return Math.max(Math.hypot(x!, z!) - form.radius, y! - form.height / 2)
        case 'sphere': return local.length() - form.radius
        case 'plane': return Infinity
      }
    }
    let inside = 0, compared = 0
    for (let i = 0; i < 4000; i++) {
      // near one of the shapes, where the faces are
      const near = primitives[i % primitives.length]!.position
      const point = near.map(v => v + number(-20, 20)) as Vec3
      const distances = primitives.map(p => outside(p, point))
      if (distances.some(d => Math.abs(d) < 1e-3)) continue // Rapier works in single precision
      const expected = primitives.filter((_, k) => distances[k]! < 0).map(p => p.id).sort()
      const found = new Set<string>()
      q.world.intersectionsWithPoint({ x: point[0], y: point[1], z: point[2] }, collider => {
        found.add(q.entries.get(collider.handle)!.sources[0]!)
        return true
      }, undefined, GROUPS.agent)
      expect([...found].sort(), `point ${point.join(', ')}`).toEqual(expected)
      if (expected.length) inside++
      compared++
    }
    expect(compared).toBeGreaterThan(3900)
    expect(inside).toBeGreaterThan(1000)
    q.world.free()
  })
})

describe('objects that cannot collide', () => {
  const primitives = [
    box('floor', [100, 1, 100], [0, -0.5, 0]),
    box('ramp', [10, 1, 20], [0, 2, 0], { rotation: euler(15, 0, 0) }),
    cylinder('tower', 3, 80, [20, 40, 0]),
    box('wall', [90, 10, 1], [0, 5, -30]),
    ball('dome', 61, [0, 0, 200]),
  ]

  it('are all found, each with what is wrong with it, and the rest is partitioned without them', () => {
    const { parts, refused } = partitionScene(world(primitives))
    expect(refused.map(({ id, field }) => [id, field])).toEqual(
      [['ramp', 'rotation'], ['tower', 'shape.halfHeight'], ['dome', 'shape.radius']])
    expect(refused[0]!.reason).toMatch(/^tilted 15\.000 degrees from upright/)
    expect(refused[1]!.reason).toMatch(/^a cylinder 80 high/)
    const rest = [primitives[0]!, primitives[3]!]
    expect(parts).toEqual(partition({ solids: sceneSolids(world(rest)) }))
  })

  it('make sceneManifest throw, naming the first', () => {
    const error = (() => {
      try {
        sceneManifest(world(primitives), OPTIONS)
        return null
      } catch (e) {
        return e
      }
    })()
    expect(error).toBeInstanceOf(PartitionError)
    expect((error as PartitionError).path).toBe('ramp.rotation')
    expect((error as PartitionError).message).toMatch(/^ramp\.rotation: tilted/)
  })

  it('do not hide a mistake of the caller: ids that are used twice throw', () => {
    const twice = world([box('a', [1, 1, 1], [0, 0, 0]), box('a', [1, 1, 1], [5, 0, 0])])
    expect(() => partitionScene(twice)).toThrow(/'a' is used twice/)
  })
})

describe(`the limit of ${MAX_PIECES} pieces`, () => {
  const refusedIds = (primitives: CompiledPrimitive[]) => partitionScene(world(primitives)).refused.map(r => r.id)

  it('lets through exactly that many and refuses the box that goes over, not the smaller ones after it', () => {
    // walls on a floor, so that they are cut: 100 x 40 pieces, 100 x 60, then 2, 1 and 2
    const wall = (id: string, long: number, high: number, z: number) =>
      box(id, [40 * long, 40 * high, 1], [0, 20 * high, z])
    const floor = box('floor', [39, 1, 39], [0, -0.5, 0])
    const full = [floor, wall('a', 100, 40, 5), wall('b', 100, 60, -5)]
    expect(refusedIds(full)).toEqual([])
    expect(partitionScene(world(full)).parts.colliders).toHaveLength(1 + MAX_PIECES)
    const { parts, refused } = partitionScene(world([
      floor, wall('a', 100, 40, 5), wall('b', 100, 61, -5), wall('c', 2, 1, 10), wall('d', 1, 1, 15),
    ]))
    expect(refused.map(r => r.id)).toEqual(['b'])
    expect(refused[0]!.reason).toMatch(/6100 pieces of at most 40 units .* over 10000/)
    expect(refused[0]!.pieces).toBe(6100)
    expect(parts.colliders).toHaveLength(1 + 4000 + 2 + 1)
  })

  it('does not count a floor that stays whole, however large', () => {
    const plain = box('ground', [20_000, 1, 20_000], [0, -0.5, 0])
    const walls = [
      box('w', [80, 10, 1], [0, 5, 0]), cylinder('post', 2, 10, [30, 5, 0]), ball('ball', 0.5, [0, 0.5, 40]),
    ]
    const { parts, refused } = partitionScene(world([plain, ...walls]))
    expect(refused).toEqual([])
    expect(parts.colliders[0]).toMatchObject({ id: 'ground', why: WHY.floor })
    // but beside lower ground the agent can reach its side, so it would be cut, 500 x 500
    expect(refusedIds([plain, box('pit', [100, 1, 100], [0, -8, 10_049]), ...walls])).toEqual(['ground'])
    // and a tilted slab of that size is a wall all over
    expect(refusedIds([{ ...plain, rotation: euler(45, 0, 0) }])).toEqual(['ground'])
  })

  it('never lets a floor through that partition() would then cut', () => {
    const random = lcg(31)
    const number = (low: number, high: number) => low + random() * (high - low)
    let cut = 0, through = 0
    for (let n = 0; n < 80; n++) {
      // 101 x 101 pieces if it is cut: just over the limit, and still few enough to try
      const ground = box('ground', [4040, 1, 4040], [0, -0.5, 0])
      const others = Array.from({ length: 4 }, (_, i): CompiledPrimitive => {
        const id = `n${i}`, radius = number(0.2, 6)
        const at: Vec3 = [number(-2100, 2100), number(-3, 6), number(-2100, 2100)]
        switch (Math.floor(random() * 4)) {
          case 0: return ball(id, radius, at)
          case 1: return cylinder(id, radius, number(1, 12), at)
          case 2: return cylinder(id, radius, number(1, 30), at, { rotation: euler(0, 40, 90) })
          default: {
            const size: Vec3 = [number(1, 60), number(0.1, 8), number(1, 60)]
            return box(id, size, at, { rotation: yaw(number(0, 90)) })
          }
        }
      })
      const solids = sceneSolids(world([ground, ...others]))
      const pieces = partition({ solids }).colliders.filter(c => c.sources.includes('ground')).length
      const refused = refusedIds([ground, ...others]).includes('ground')
      if (pieces > 1) cut++
      if (!refused) {
        through++
        expect(pieces, JSON.stringify(others)).toBe(1)
      }
    }
    expect(cut).toBeGreaterThan(20)
    expect(through).toBeGreaterThan(20)
  })

  it('answers at once where cutting would take minutes and all memory', () => {
    const t0 = performance.now()
    const huge = Array.from({ length: 50 }, (_, i) => box(`w${i}`, [100_000, 20_000, 500], [0, 10_000, 900 * i]))
    expect(refusedIds([box('floor', [100_000, 100, 100_000], [0, -50, 0]), ...huge])).toHaveLength(50)
    expect(performance.now() - t0).toBeLessThan(500)
  })
})

it('gives the same solids and manifest every time', () => {
  const w = world([box('a', [50, 1, 50], [0, -0.5, 0]), box('b', [10, 10, 1], [0, 5, 0])], {
    zones: { z: zone([1, 1, 1], [0, 0, 0]) },
  })
  const before: Solid[] = structuredClone(sceneSolids(w))
  const first = sceneManifest(w, OPTIONS)
  expect(sceneManifest(w, OPTIONS)).toEqual(first)
  expect(sceneSolids(w)).toEqual(before)
})

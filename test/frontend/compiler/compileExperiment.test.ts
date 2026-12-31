// compileExperiment() (src/compiler/compileExperiment.ts; ADR-0005 F3, F4, F9; plan item TS-04):
// ADR-0005's example in cm, mm and m gives one scene (its Validation 3); key order and whitespace do not
// change the hashes; nested groups against three.js's own world matrices; walls against the two points
// they were given; defaults and units of every quantity; objects that cannot collide, each reported on
// itself; files with errors, drawn as far as they go; the compiled example under the real motion core
// and Rapier; and the same hashes in Electron's V8 as in Node's.
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three'
import { beforeAll, describe, expect, it } from 'vitest'
import { COMPILER, compileExperiment, DEFAULTS } from '../../../src/compiler/compileExperiment.ts'
import { canonicalJson } from '../../../src/compiler/hash.ts'
import type { CompiledPrimitive, CompileResult } from '../../../src/compiler/ir.ts'
import { sceneManifest } from '../../../src/compiler/physics/fromScene.ts'
import { manifestHash } from '../../../src/compiler/physics/manifest.ts'
import { valueAt } from '../../../src/experiment/diagnostics.ts'
import type { Diagnostic, PatchOperation } from '../../../src/experiment/diagnostics.ts'
import { applyPatch, validateExperiment } from '../../../src/experiment/index.ts'
import type {
  ExperimentFile, GroupNode, LengthUnit, SceneNode, ShapeNode, Vec2, Vec3, World,
} from '../../../src/experiment/types.ts'
import { createMotionCore } from '../../../src/motion/core.ts'
import type { MotionEvent, PoseRecord } from '../../../src/motion/core.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import { createZones } from '../../../src/motion/zones.ts'
import { lcg } from '../motion/coreScript.ts'
import { buildWorkerBundle } from '../motion/workerBundle.ts'

const RAPIER_VERSION = '0.14.0'
const compile = (file: unknown) => compileExperiment(file, { rapierVersion: RAPIER_VERSION })

/** ADR-0005's example, as the record prints it. */
const ADR = readFileSync(new URL('../../../docs/adr/0005-experiment-file-format.md', import.meta.url), 'utf8')
const example = (): ExperimentFile => JSON.parse(/```json\r?\n([\s\S]*?)```/.exec(ADR)![1]!)

// Nodes of a file, written short
type More<T extends SceneNode['type']> = Partial<Extract<SceneNode, { type: T }>>
const box = (id: string, size: Vec3, more: More<'box'> = {}): ShapeNode => ({ type: 'box', id, size, ...more })
const plane = (id: string, size: Vec2, more: More<'plane'> = {}): ShapeNode =>
  ({ type: 'plane', id, size, ...more })
const cylinder = (id: string, radius: number, height: number, more: More<'cylinder'> = {}): ShapeNode =>
  ({ type: 'cylinder', id, radius, height, ...more })
const ball = (id: string, radius: number, more: More<'sphere'> = {}): ShapeNode =>
  ({ type: 'sphere', id, radius, ...more })
const wall = (id: string, from: Vec2, to: Vec2, height: number, more: More<'wall'> = {}): ShapeNode =>
  ({ type: 'wall', id, from, to, height, ...more })
const group = (id: string, children: SceneNode[], more: More<'group'> = {}): GroupNode =>
  ({ type: 'group', id, children, ...more })
const FLOOR = box('floor', [200, 1, 200], { position: [0, -0.5, 0] })

/** A file with one world, 'main', that has a start and whatever is given. */
function scene(world: Partial<World>, unit: LengthUnit = 'cm'): ExperimentFile {
  return {
    format: 'three-maze-experiment', version: '1.0', units: { length: unit }, initialWorld: 'main',
    worlds: { main: { fall: 'none', objects: [], spawns: { start: { position: [0, 0, 0] } }, ...world } },
  }
}
const objectsOf = (objects: SceneNode[], unit: LengthUnit = 'cm') => compile(scene({ objects }, unit))
const primitive = (result: CompileResult, id: string): CompiledPrimitive => {
  const found = result.ir?.world.primitives.find(p => p.id === id)
  if (!found) throw new Error(`no primitive '${id}'`)
  return found
}
const errors = (result: CompileResult) => result.diagnostics.filter(d => d.severity === 'error')
const placeOf = (d: Diagnostic) => [d.code, d.pointer]

/** The rotation of a primitive as a three.js quaternion, and a point of it in the world. */
const quaternion = (p: CompiledPrimitive) => new THREE.Quaternion(...p.rotation)
const inWorld = (p: CompiledPrimitive, local: Vec3): Vec3 =>
  new THREE.Vector3(...local).applyQuaternion(quaternion(p)).add(new THREE.Vector3(...p.position)).toArray()
const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(...a.map((v, i) => v - b[i]!))

describe("ADR-0005's example", () => {
  it('compiles without a diagnostic, every default written out', () => {
    const result = compile(example())
    expect(result.diagnostics).toEqual([])
    expect(result.ok).toBe(true)
    const { task, ...ir } = result.ir!
    const upright = [0, 0, 0, 1]
    const color = (hex: string) => ({
      shading: 'unlit', color: hex, texture: null, opacity: 1, side: 'front', emissive: '#000000',
      roughness: 1, metalness: 0,
    })
    const compiledBox = (id: string, size: Vec3, position: Vec3, material: string) =>
      ({ id, groups: [], shape: { kind: 'box', size }, position, rotation: upright, material, solid: true })
    expect(ir).toEqual({
      format: 'three-maze-compiled-experiment', version: 1,
      formatVersion: '1.0', compiler: COMPILER, sourceUnits: 'cm',
      title: 'Linear track, reward at either end, 2 s blank ITI', description: null,
      renderer: { shadows: false, anisotropy: 1, antialias: true },
      initialWorld: 'hallway',
      worlds: { hallway: {
        id: 'hallway', fall: 'none', gravity: -981,
        environment: { background: '#000000', fog: null, skybox: null },
        lights: [], textures: {}, materials: { ends: color('#0000ff'), track: color('#808080') },
        primitives: [
          compiledBox('floor', [40, 1, 200], [0, -0.5, 0], 'track'),
          compiledBox('leftWall', [1, 10, 200], [-20.5, 5, 0], 'track'),
          compiledBox('rightWall', [1, 10, 200], [20.5, 5, 0], 'track'),
          compiledBox('northWall', [40, 10, 1], [0, 5, 100.5], 'ends'),
          compiledBox('southWall', [40, 10, 1], [0, 5, -100.5], 'ends'),
        ],
        spawns: { start: { position: [0, 0, 0], yaw: 0 } },
        zones: {
          endNorth: { position: [0, 5, 85], size: [40, 10, 30], rotation: upright },
          endSouth: { position: [0, 5, -85], size: [40, 10, 30], rotation: upright },
        },
      } },
    })
    // The world in hand is a shortcut: it is not in the JSON form a second time
    expect(result.ir!.world).toBe(result.ir!.worlds.hallway)
    expect(Object.keys(JSON.parse(JSON.stringify(result.ir)))).not.toContain('world')
    expect(result.worlds.hallway).toEqual({ ir: result.ir, manifest: result.manifest, sources: result.sources, notes: result.notes })
    expect(task?.initial).toBe('run')
    expect(Object.keys(task!.states).sort()).toEqual(['interTrial', 'run'])
    expect(task?.end.maxTrials).toBe(100)
    // the two walls of 200 cm in pieces of 40, the rest whole
    expect(result.manifest!.colliders).toHaveLength(1 + 2 * 5 + 2)
    expect(result.manifest!.motion).toEqual({ gravity: -981, fall: 'none' })
    expect(result.notes).toHaveLength(3)
  })

  // The example's numbers, written in the other units by hand
  const track = { material: 'track' }, ends = { material: 'ends' }
  const inUnits: Array<[LengthUnit, SceneNode[], World['zones']]> = [
    ['m', [
      box('floor', [0.4, 0.01, 2], { position: [0, -0.005, 0], ...track }),
      box('leftWall', [0.01, 0.1, 2], { position: [-0.205, 0.05, 0], ...track }),
      box('rightWall', [0.01, 0.1, 2], { position: [0.205, 0.05, 0], ...track }),
      box('northWall', [0.4, 0.1, 0.01], { position: [0, 0.05, 1.005], ...ends }),
      box('southWall', [0.4, 0.1, 0.01], { position: [0, 0.05, -1.005], ...ends }),
    ], {
      endNorth: { position: [0, 0.05, 0.85], size: [0.4, 0.1, 0.3] },
      endSouth: { position: [0, 0.05, -0.85], size: [0.4, 0.1, 0.3] },
    }],
    ['mm', [
      box('floor', [400, 10, 2000], { position: [0, -5, 0], ...track }),
      box('leftWall', [10, 100, 2000], { position: [-205, 50, 0], ...track }),
      box('rightWall', [10, 100, 2000], { position: [205, 50, 0], ...track }),
      box('northWall', [400, 100, 10], { position: [0, 50, 1005], ...ends }),
      box('southWall', [400, 100, 10], { position: [0, 50, -1005], ...ends }),
    ], {
      endNorth: { position: [0, 50, 850], size: [400, 100, 300] },
      endSouth: { position: [0, 50, -850], size: [400, 100, 300] },
    }],
  ]

  it.each(inUnits)('written in %s is the same scene, apart from the unit (Validation 3)', (...row) => {
    const [unit, objects, zones] = row
    const file = example()
    file.units.length = unit
    file.worlds.hallway!.objects = objects
    file.worlds.hallway!.zones = zones
    const inCm = compile(example()), other = compile(file)
    expect(other.ir).toEqual({ ...inCm.ir, sourceUnits: unit })
    // the end walls, 1.005 m from the middle: 1.005 * 100 is 100.49999999999999
    expect(primitive(other, 'northWall').position[2]).toBe(100.5)
    expect(primitive(other, 'southWall').position[2]).toBe(-100.5)
    expect(other.manifest).toEqual(inCm.manifest)
    expect(other.hashes!.manifest).toBe(inCm.hashes!.manifest)
    expect(other.hashes!.compiled).not.toBe(inCm.hashes!.compiled) // the unit is part of the record
    expect(other.hashes!.source).not.toBe(inCm.hashes!.source)
  })

  it('names the place in the file of everything it compiled', () => {
    const { sources } = compile(example())
    expect(sources).toEqual({
      'object:floor': '/worlds/hallway/objects/0', 'object:leftWall': '/worlds/hallway/objects/1',
      'object:rightWall': '/worlds/hallway/objects/2', 'object:northWall': '/worlds/hallway/objects/3',
      'object:southWall': '/worlds/hallway/objects/4',
      'material:ends': '/worlds/hallway/materials/ends', 'material:track': '/worlds/hallway/materials/track',
      'spawn:start': '/worlds/hallway/spawns/start',
      'zone:endNorth': '/worlds/hallway/zones/endNorth', 'zone:endSouth': '/worlds/hallway/zones/endSouth',
    })
  })
})

describe('hashes', () => {
  /** The same JSON with the keys of every object in another order. */
  function reordered(value: unknown, random: () => number): unknown {
    if (Array.isArray(value)) return value.map(item => reordered(item, random))
    if (value === null || typeof value !== 'object') return value
    const entries = Object.entries(value)
      .map(([key, item]) => ({ key, item: reordered(item, random), at: random() }))
      .sort((a, b) => a.at - b.at)
    return Object.fromEntries(entries.map(({ key, item }) => [key, item]))
  }

  it('do not depend on key order or whitespace, nor does anything else', () => {
    const file = example()
    const world = file.worlds.hallway!
    world.textures = { b: { image: 'b.png' }, a: { image: 'a.png', period: [2, 3] } }
    world.materials!.track!.texture = 'b'
    world.materials!.ends!.texture = 'a'
    world.zones!.middle = { size: [40, 10, 8], position: [0, 5, 0] }
    world.spawns.other = { heading: 90, position: [0, 0, 10] }
    const reference = compile(file)
    expect(reference.ok).toBe(true)
    const expected = { ...reference.hashes! }
    const random = lcg(5)
    for (let i = 0; i < 20; i++) {
      const other = reordered(file, random)
      const result = compile(JSON.parse(JSON.stringify(other, null, i % 5)))
      expect(result.hashes).toEqual(expected)
      // the order in which things are listed is the same too, not only their hash
      expect(JSON.stringify([result.ir, result.manifest, result.notes]))
        .toBe(JSON.stringify([reference.ir, reference.manifest, reference.notes]))
    }
  })

  it('are the SHA-256 of the canonical JSON of the file, the compiled form and the manifest', () => {
    const file = example()
    const { hashes, ir, manifest } = compile(file)
    const sha256 = (value: unknown) => createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex')
    expect(hashes).toEqual({
      source: sha256(file), compiled: sha256(ir), manifest: sha256(manifest), manifests: { hallway: sha256(manifest) },
    })
    expect(hashes!.manifest).toBe(manifestHash(manifest!))
  })

  it('and results are the same with a cache, which compiles a world again only when it is another object', () => {
    const file = example()
    file.worlds.hallway!.objects.push(cylinder('column', 30, 10)) // a collider that is refused, so that there is something to say
    const cache = new WeakMap()
    const cached = (f: ExperimentFile) => compileExperiment(f, { rapierVersion: RAPIER_VERSION, cache })
    const first = cached(file)
    expect(first).toEqual(compile(file))
    const again = cached({ ...file, meta: { title: 'Another title' } })
    expect(again.ir!.world).toBe(first.ir!.world)
    expect(again.diagnostics).toEqual(first.diagnostics)
    expect(again.diagnostics.map(d => d.code)).toEqual(['TM402'])
    const changed = cached({ ...file, worlds: { hallway: structuredClone(file.worlds.hallway!) } })
    expect(changed.ir!.world).not.toBe(first.ir!.world)
    expect(cached({ ...file, units: { length: 'mm' } }).ir!.world.primitives[0]!.shape).toMatchObject({ size: [4, 0.1, 20] })
  })

  it('are of what was compiled, although they are computed when they are first read', () => {
    const file = example()
    const expected = { ...compile(file).hashes }
    const result = compile(file)
    file.worlds.hallway!.objects.pop()
    result.ir!.world.primitives.length = 0
    result.manifest!.colliders.length = 0
    expect(result.hashes).toEqual(expected)
    expect(structuredClone(result.hashes)).toEqual(expected) // plain data for whoever copies them
  })

  it('change with the scene, the manifest only with what collides', () => {
    const before = compile(example()).hashes!
    const changed = (change: (world: World, file: ExperimentFile) => void) => {
      const file = example()
      change(file.worlds.hallway!, file)
      const after = compile(file).hashes!
      return (['source', 'compiled', 'manifest'] as const).filter(name => after[name] !== before[name])
    }
    expect(changed(w => { (w.objects[1] as { position: Vec3 }).position[0] -= 1 }))
      .toEqual(['source', 'compiled', 'manifest'])
    expect(changed(w => { w.materials!.track!.color = '#808081' })).toEqual(['source', 'compiled'])
    expect(changed((_, f) => { f.$schema = '../schema.json' })).toEqual(['source'])
    // a default written out is another file, not another experiment; so is a colour in capitals
    expect(changed(w => { w.gravity = -981 })).toEqual(['source'])
    expect(changed(w => { w.materials!.ends!.color = '#0000FF' })).toEqual(['source'])
  })
})

describe('nested groups', () => {
  /** A random node tree next to the same tree of three.js objects, placed by three.js itself. */
  function randomTree(random: () => number) {
    const root = new THREE.Scene()
    const shapes = new Map<string, { object: THREE.Object3D, groups: string[] }>()
    const rounded = (value: number, digits: number) => Number(value.toFixed(digits))
    const place = () => [0, 1, 2].map(() => rounded((random() - 0.5) * 400, 3)) as Vec3
    const angle = () =>
      (random() < 0.4 ? 90 * Math.floor(random() * 9 - 4) : rounded((random() - 0.5) * 720, 2))
    const radians = THREE.MathUtils.degToRad
    // only the transforms matter here, so nothing collides: most of these would be ramps
    const collider = 'none'
    let count = 0

    const node = (parent: THREE.Object3D, groups: string[], depth: number): SceneNode => {
      const id = `n${count++}`
      const object = new THREE.Object3D()
      parent.add(object)
      const kinds = ['box', 'plane', 'cylinder', 'sphere', 'wall'] as const
      const kind = depth < 5 && random() < 0.4 ? 'group' : kinds[Math.floor(random() * 5)]
      if (kind !== 'group') shapes.set(id, { object, groups })
      if (kind === 'wall') {
        const [[x0, , z0], [x1, , z1]] = [place(), place()]
        const height = rounded(1 + random() * 20, 2)
        const base = random() < 0.5 ? undefined : rounded(random() * 30 - 15, 2)
        object.position.set((x0 + x1) / 2, (base ?? 0) + height / 2, (z0 + z1) / 2)
        object.rotation.y = -Math.atan2(z1 - z0, x1 - x0)
        return wall(id, [x0, z0], [x1, z1], height, { collider, ...(base === undefined ? {} : { base }) })
      }
      const placement: { position?: Vec3, yaw?: number, rotation?: Vec3 } = {}
      if (random() < 0.9) {
        placement.position = place()
        object.position.set(...placement.position)
      }
      const turned = random()
      if (turned < 0.4) {
        placement.yaw = angle()
        object.rotation.y = radians(placement.yaw)
      } else if (turned < 0.8) {
        placement.rotation = [angle(), angle(), angle()]
        object.rotation.set(...placement.rotation.map(d => radians(d)) as Vec3, 'XYZ')
      }
      switch (kind) {
        case 'group': {
          const children = Array.from({ length: Math.floor(random() * 4) }, () =>
            node(object, [...groups, id], depth + 1))
          return group(id, children, placement)
        }
        case 'plane': return plane(id, [3, 4], { collider, ...placement })
        case 'cylinder': return cylinder(id, 2, 5, { collider, ...placement })
        case 'sphere': return ball(id, 2, { collider, ...placement })
        default: return box(id, [3, 4, 5], { collider, ...placement })
      }
    }
    return { objects: Array.from({ length: 6 }, () => node(root, [], 0)), shapes, root }
  }

  it("stand where three.js's own groups put them, for random trees", () => {
    const random = lcg(42), one = new THREE.Vector3(1, 1, 1)
    let compared = 0, deepest = 0, worst = 0
    for (let n = 0; n < 200; n++) {
      const { objects, shapes, root } = randomTree(random)
      const result = objectsOf(objects)
      expect(errors(result)).toEqual([])
      expect(result.ir!.world.primitives.map(p => p.id).sort()).toEqual([...shapes.keys()].sort())
      root.updateMatrixWorld(true)
      for (const p of result.ir!.world.primitives) {
        const { object, groups } = shapes.get(p.id)!
        expect(p.groups).toEqual(groups)
        const ours = new THREE.Matrix4().compose(new THREE.Vector3(...p.position), quaternion(p), one).elements
        const theirs = object.matrixWorld.elements
        worst = Math.max(worst, ...ours.map((v, i) => Math.abs(v - theirs[i]!)))
        deepest = Math.max(deepest, groups.length)
        compared++
      }
    }
    expect(worst).toBeLessThan(1e-9)
    expect(compared).toBeGreaterThan(1000)
    expect(deepest).toBe(5)
  })

  it('are the same scene in every unit, whatever the numbers', () => {
    const lengths = new Set(['position', 'size', 'radius', 'height', 'from', 'to', 'base', 'thickness'])
    /** A node with its lengths written with the decimal point `places` further right, as text. */
    const shifted = (value: unknown, places: number, isLength = false): unknown => {
      if (typeof value === 'number') return isLength ? Number(`${value}e${places}`) : value
      if (Array.isArray(value)) return value.map(item => shifted(item, places, isLength))
      if (value === null || typeof value !== 'object') return value
      return Object.fromEntries(Object.entries(value).map(([key, item]) =>
        [key, shifted(item, places, lengths.has(key))]))
    }
    const random = lcg(77)
    for (let n = 0; n < 40; n++) {
      const awkward = box('dot', [1.005, 0.07, 3], { position: [0.1, 4.35, -0.0001] })
      const objects = [...randomTree(random).objects, awkward]
      const inCm = objectsOf(objects).ir!.world
      for (const [unit, places] of [['m', -2], ['mm', 1]] as const) {
        expect(objectsOf(shifted(objects, places) as SceneNode[], unit).ir!.world).toEqual(inCm)
      }
    }
  })

  it('come depth first, in the order of the file', () => {
    const cube = (id: string) => box(id, [1, 1, 1], { collider: 'none' })
    const result = objectsOf([
      cube('a'), group('g', [cube('b'), group('h', [cube('c')]), cube('d')]), cube('e'),
    ])
    expect(result.ir!.world.primitives.map(p => [p.id, p.groups])).toEqual(
      [['a', []], ['b', ['g']], ['c', ['g', 'h']], ['d', ['g']], ['e', []]])
    expect(result.sources['object:h']).toBe('/worlds/main/objects/1/children/1')
    expect(result.sources['object:c']).toBe('/worlds/main/objects/1/children/1/children/0')
  })

  it('leave no residue when they are turned by quarter turns: four times 90 is nothing', () => {
    const inside = (depth: number, node: SceneNode): SceneNode =>
      depth ? group(`g${depth}`, [inside(depth - 1, node)], { yaw: 90 }) : node
    const w = wall('w', [10.1, -3.3], [10.1, 12.7], 10.5)
    const plain = primitive(objectsOf([w]), 'w')
    expect({ ...primitive(objectsOf([inside(4, w)]), 'w'), groups: [] }).toEqual(plain)
    expect(plain.rotation).toEqual([0, -Math.SQRT1_2, 0, Math.SQRT1_2])
    // so a maze of four turned arms is made of boxes that stand exactly across
    const once = primitive(objectsOf([inside(1, w)]), 'w')
    expect(once.position).toEqual([4.699999999999999, 5.25, -10.1])
    expect(once.rotation).toEqual([0, 0, 0, 1])
  })
})

describe('walls', () => {
  it('stand between the two points they were given, at any angle and in any group', () => {
    const random = lcg(9)
    const number = (range: number) => Number(((random() - 0.5) * range).toFixed(2))
    for (let n = 0; n < 300; n++) {
      const from: Vec2 = [number(300), number(300)], to: Vec2 = [number(300), number(300)]
      const height = 2 + random() * 20, thickness = 0.5 + random() * 3, base = n % 3 ? number(20) : 0
      const at: Vec3 = [number(500), number(50), number(500)], yaw = n % 2 ? number(720) : 0
      const nodes = [group('g', [wall('w', from, to, height, { thickness, base })], { position: at, yaw })]
      const w = primitive(objectsOf(nodes), 'w')
      const { size } = w.shape as { size: Vec3 }
      expect(size.slice(1)).toEqual([height, thickness])
      // the group's own arithmetic: turned about +Y (toward -Z from +X), then moved
      const t = (yaw * Math.PI) / 180
      const corner = ([x, z]: Vec2, y: number): Vec3 =>
        [at[0] + x * Math.cos(t) + z * Math.sin(t), at[1] + y, at[2] - x * Math.sin(t) + z * Math.cos(t)]
      const lower = inWorld(w, [-size[0] / 2, -height / 2, 0]), upper = inWorld(w, [size[0] / 2, height / 2, 0])
      expect(distance(lower, corner(from, base))).toBeLessThan(1e-9)
      expect(distance(upper, corner(to, base + height))).toBeLessThan(1e-9)
      expect(Math.abs(w.rotation[0]) + Math.abs(w.rotation[2])).toBe(0) // upright
    }
  })

  it('along an axis are exact, whichever way they run, with a thickness of 1 cm in any unit', () => {
    const h = Math.SQRT1_2
    const cases: Array<[Vec2, Vec2, number, Vec3, number[]]> = [
      [[-0.703, 0.1], [0.703, 0.1], 140.6, [0, 5, 10], [0, 0, 0, 1]],
      [[0.703, 0.1], [-0.703, 0.1], 140.6, [0, 5, 10], [0, 1, 0, 0]],
      [[0.205, 0.7], [0.205, -0.7], 140, [20.5, 5, 0], [0, h, 0, h]],
      [[0.205, -0.7], [0.205, 0.7], 140, [20.5, 5, 0], [0, -h, 0, h]],
    ]
    for (const [from, to, length, position, rotation] of cases) {
      const result = objectsOf([wall('w', from, to, 0.1)], 'm')
      expect(result.ok).toBe(true)
      expect(primitive(result, 'w'))
        .toMatchObject({ shape: { kind: 'box', size: [length, 10, 1] }, position, rotation, solid: true })
    }
  })
})

describe('units and defaults', () => {
  it('converts every quantity with a length in it, and nothing else', () => {
    const result = compile(scene({
      gravity: -9.81,
      environment: { fog: { type: 'linear', color: '#102030', near: 0.05, far: 1.005 } },
      lights: [
        { type: 'point', position: [0.1, 0.2, 0.07], distance: 0.5, intensity: 900, decay: 1.5 },
        { type: 'directional', position: [1, 2, 3], target: [0, 0.01, 0], castShadow: true, intensity: 0.5 },
        { type: 'ambient', intensity: 0.25 },
      ],
      textures: { t: { image: 'a/b.png', period: [0.1, 0.035] } },
      materials: { m: { texture: 't', shading: 'standard', opacity: 0.5, roughness: 0.3, metalness: 0.2 } },
      objects: [
        cylinder('c', 0.02, 0.3, { position: [0.07, 0.15, -1.005], material: 'm' }),
        ball('s', 0.035, { position: [0, 0.035, 0], yaw: 45 }),
        plane('p', [0.2, 0.1], { position: [0, 0.05, 0.5], rotation: [0, 180, 0], material: 'm' }),
      ],
      spawns: {
        start: { position: [0.01, 0, 0.7], heading: 90 }, back: { position: [0, 0, 0], heading: -180 },
      },
      zones: { z: { position: [0, 0.05, 0], size: [0.4, 0.1, 0.3], yaw: 90 } },
    }, 'm'))
    expect(errors(result)).toEqual([])
    const h = Math.SQRT1_2
    expect(result.ir!.world).toMatchObject({
      gravity: -981,
      environment: { fog: { type: 'linear', color: '#102030', near: 5, far: 100.5 } },
      lights: [
        { type: 'point', position: [10, 20, 7], distance: 50, intensity: 900, decay: 1.5 },
        { type: 'directional', position: [100, 200, 300], target: [0, 1, 0], castShadow: true, intensity: 0.5 },
        { type: 'ambient', intensity: 0.25 },
      ],
      textures: { t: { image: 'a/b.png', period: [10, 3.5], filter: 'trilinear' } },
      materials: { m: { opacity: 0.5, roughness: 0.3, metalness: 0.2 } },
      primitives: [
        { shape: { kind: 'cylinder', radius: 2, height: 30 }, position: [7, 15, -100.5] },
        { shape: { kind: 'sphere', radius: 3.5 }, position: [0, 3.5, 0] },
        { shape: { kind: 'plane', size: [20, 10] }, position: [0, 5, 50], rotation: [0, 1, 0, 0], solid: false },
      ],
      spawns: {
        start: { position: [1, 0, 70], yaw: Math.PI / 2 }, back: { position: [0, 0, 0], yaw: -Math.PI },
      },
      zones: { z: { position: [0, 5, 0], size: [40, 10, 30], rotation: [0, h, 0, h] } },
    })
    // a density is per length: it goes the other way
    const fog = (density: number, unit: LengthUnit) =>
      compile(scene({ environment: { fog: { type: 'exp2', color: '#ffffff', density } } }, unit))
        .ir!.world.environment.fog
    expect(fog(0.7, 'm')).toEqual({ type: 'exp2', color: '#ffffff', density: 0.007 })
    expect(fog(0.0007, 'mm')).toEqual({ type: 'exp2', color: '#ffffff', density: 0.007 })
  })

  it('writes out the defaults of a file that gives only what it must', () => {
    const result = compile(scene({
      environment: { skybox: { image: 'sky.exr' } },
      lights: [
        { type: 'ambient' }, { type: 'directional', position: [1, 2, 3] },
        { type: 'point', position: [0, 5, 0] },
      ],
      textures: { t: { image: 't.png' } },
      materials: { m: { texture: 't' } },
      objects: [box('b', [1, 1, 1]), plane('p', [2, 1], { material: 'm' }), wall('w', [0, 0], [4, 0], 2)],
    }, 'mm'))
    expect(errors(result)).toEqual([])
    expect(result.ir).toMatchObject({
      title: null, description: null, renderer: { shadows: false, anisotropy: 1, antialias: true }, task: null,
    })
    const origin = { groups: [], position: [0, 0, 0], rotation: [0, 0, 0, 1], material: null, solid: true }
    expect(result.ir!.world).toEqual({
      id: 'main', fall: 'none', gravity: -981,
      environment: { background: '#000000', fog: null, skybox: { image: 'sky.exr', yaw: 0, lighting: false } },
      lights: [
        { type: 'ambient', color: '#ffffff', intensity: 1 },
        {
          type: 'directional', color: '#ffffff', intensity: 1, position: [0.1, 0.2, 0.3], target: [0, 0, 0],
          castShadow: false,
        },
        { type: 'point', color: '#ffffff', intensity: 1, position: [0, 0.5, 0], distance: 0, decay: 2 },
      ],
      textures: { t: { image: 't.png', period: null, filter: 'trilinear' } },
      materials: {
        m: {
          shading: 'unlit', color: '#ffffff', texture: 't', opacity: 1, side: 'front', emissive: '#000000',
          roughness: 1, metalness: 0,
        },
      },
      primitives: [
        { ...origin, id: 'b', shape: { kind: 'box', size: [0.1, 0.1, 0.1] } },
        { ...origin, id: 'p', shape: { kind: 'plane', size: [0.2, 0.1] }, material: 'm', solid: false },
        // a wall is 1 cm thick and stands on the floor plan, whatever the unit
        { ...origin, id: 'w', shape: { kind: 'box', size: [0.4, 0.2, 1] }, position: [0.2, 0.1, 0] },
      ],
      spawns: { start: { position: [0, 0, 0], yaw: 0 } },
      zones: {},
    })
    expect(DEFAULTS).toMatchObject({ gravity: -981, wallThickness: 1, shading: 'unlit' })
  })

  describe('written into the file, a default of the schema changes nothing', () => {
    interface Part { properties?: Record<string, { default?: unknown }> }
    const schema: { $defs: Record<string, Part> } = JSON.parse(readFileSync(
      new URL('../../../schema/experiment-v1.schema.json', import.meta.url), 'utf8'))
    const defaults = Object.entries(schema.$defs).flatMap(([part, { properties = {} }]) =>
      Object.entries(properties).filter(([, about]) => 'default' in about)
        .map(([key, about]): [string, string, unknown] => [part, key, about.default]))

    const leaves = (type: 'blank' | 'fade') =>
      ({ switchWorld: { world: 'main', transition: { type, duration: 1 } } })
    /** A file with one of every part that has a default, none of them written. */
    const bare: ExperimentFile = {
      ...scene({
        environment: { skybox: { image: 'sky.exr' } },
        lights: [
          { type: 'ambient' }, { type: 'directional', position: [1, 2, 3] },
          { type: 'point', position: [0, 5, 0] },
        ],
        textures: { t: { image: 't.png', period: [5, 5] } },
        materials: { m: { texture: 't' } },
        objects: [
          box('b', [1, 1, 1], { material: 'm' }), plane('p', [2, 1]), cylinder('c', 1, 2), ball('s', 1),
          wall('w', [0, 0], [4, 0], 2), group('g', [box('inside', [1, 1, 1])]),
        ],
        zones: { z: { position: [0, 5, 50], size: [10, 10, 10] }, line: { position: [0, 5, -5], size: [10, 10, 10], edges: { '+z': { var: 'n' } } } },
      }, 'mm'),
      version: '1.1',
      renderer: {},
      task: {
        variables: { n: { initial: 0, setting: { label: 'N', min: 0, max: 1 } } },
        trials: { blocks: [{ id: 'a', trials: 2 }] },
        stateMachine: {
          initial: 's',
          states: {
            s: { on: { 'enter:z': [{ do: [leaves('blank')] }], 'exit:z': [{ do: [leaves('fade')] }] } },
          },
        },
        end: {},
      },
    }
    const world = '/worlds/main', on = '/task/stateMachine/states/s/on'
    const places: Record<string, string> = {
      renderer: '/renderer', environment: `${world}/environment`, skybox: `${world}/environment/skybox`,
      ambientLight: `${world}/lights/0`, directionalLight: `${world}/lights/1`, pointLight: `${world}/lights/2`,
      texture: `${world}/textures/t`, material: `${world}/materials/m`, box: `${world}/objects/0`,
      plane: `${world}/objects/1`, cylinder: `${world}/objects/2`, sphere: `${world}/objects/3`,
      wall: `${world}/objects/4`, group: `${world}/objects/5`, spawn: `${world}/spawns/start`,
      zone: `${world}/zones/z`, edge: `${world}/zones/line/edges/+z`, plainVariable: '/task/variables/n',
      setting: '/task/variables/n/setting',
      trials: '/task/trials', end: '/task/end',
      worldSwitch: `${on}/enter:z/0/do/0/switchWorld`,
      blankTransition: `${on}/enter:z/0/do/0/switchWorld/transition`,
      fadeTransition: `${on}/exit:z/0/do/0/switchWorld/transition`,
    }

    it.each(defaults)('%s, %s: %j', (part, key, value) => {
      const at = places[part]!
      expect(valueAt(bare, at)).not.toHaveProperty(key)
      const without = compile(bare)
      const withIt = compile(applyPatch(bare, [{ op: 'add', path: `${at}/${key}`, value }]))
      expect(errors(withIt)).toEqual([])
      expect(withIt.hashes!.source).not.toBe(without.hashes!.source)
      expect(withIt.ir).toEqual(without.ir)
      expect(withIt.hashes!.compiled).toBe(without.hashes!.compiled)
      expect(withIt.hashes!.manifest).toBe(without.hashes!.manifest)
    })
  })

  it('keeps zeros and false: they are values, not absent ones', () => {
    const file = scene({
      lights: [{ type: 'point', position: [0, 0, 0], intensity: 0, decay: 0 }],
      materials: { m: { opacity: 0, roughness: 0, color: '#000000' } },
      objects: [box('b', [1, 1, 1], { material: 'm', yaw: 0 })],
    })
    file.renderer = { antialias: false }
    file.meta = { title: '', description: '' }
    const { ir } = compile(file)
    expect(ir).toMatchObject({ title: '', description: '', renderer: { antialias: false } })
    expect(ir!.world.lights).toMatchObject([{ intensity: 0, decay: 0 }])
    expect(ir!.world.materials.m).toMatchObject({ opacity: 0, roughness: 0, color: '#000000' })
  })
})

describe('what enters the compiled form', () => {
  it('is what the shapes use: no other material, and no texture only those had', () => {
    const file = scene({
      textures: { used: { image: 'u.png' }, spare: { image: 's.png' }, unknown: { image: 'x.png' } },
      materials: { m: { texture: 'used' }, plain: {}, unused: { texture: 'spare' } },
      objects: [box('a', [1, 1, 1], { material: 'm' }), box('b', [1, 1, 1], { position: [5, 0, 0] })],
    })
    const { ir, sources } = compile(file)
    expect(Object.keys(ir!.world.materials)).toEqual(['m'])
    expect(Object.keys(ir!.world.textures)).toEqual(['used'])
    expect(ir!.world.primitives.map(p => p.material)).toEqual(['m', null])
    // the places in the file are given for all of them
    for (const [name, at] of Object.entries(sources)) expect(valueAt(file, at), name).toBeDefined()
    expect(sources['texture:spare']).toBe('/worlds/main/textures/spare')
    expect(sources['material:unused']).toBe('/worlds/main/materials/unused')
  })

  it('shares nothing with the file, which it leaves as it was', () => {
    const file = example()
    /** Every object and array in a value, with where it is. */
    const inside = (value: unknown, at = '$'): Array<[object, string]> =>
      typeof value !== 'object' || value === null ? []
        : [[value, at], ...Object.entries(value).flatMap(([key, item]) => inside(item, `${at}.${key}`))]
    const parts = new Set(inside(file).map(([part]) => Object.freeze(part)))
    const { ir, manifest } = compile(file)
    const shared = inside({ ir, manifest }).filter(([part]) => parts.has(part)).map(([, at]) => at)
    expect(shared).toEqual([])
  })
})

describe('objects that cannot collide', () => {
  const slab = (id: string, more: More<'box'> = {}) => box(id, [10, 1, 20], { position: [0, 5, 0], ...more })

  /**
   * One bad object at a time: the code, the values it points at besides itself (keys of the object, or a
   * pointer from the top of the file), and what the message must say.
   */
  const cases: Array<[string, string, SceneNode, string[], RegExp[]]> = [
    ['a box tilted by 20°', 'TM401', slab('bad', { rotation: [20, 0, 0] }), ['rotation'], [
      /^The box "bad" is tilted by 20°, so its top is a slope/, /set it level, or tilt it by more than 30°/,
    ]],
    ['a box tilted by exactly 30°', 'TM401', slab('bad', { rotation: [0, 0, 30] }), ['rotation'], [
      / tilted by 30°/,
    ]],
    ['a quarter turn given to a few digits', 'TM401', slab('bad', { rotation: [89.99, 0, 0] }), ['rotation'], [
      / tilted by 0\.01°/, /write quarter turns exactly/,
    ]],
    ['a cylinder leaning by 10°', 'TM401', cylinder('bad', 2, 10, { rotation: [0, 0, 10] }), ['rotation'], [
      /cylinder "bad" leans by 10°, so its top .* stand it upright/,
    ]],
    ['a cylinder lying at 15°', 'TM401', cylinder('bad', 2, 10, { rotation: [0, 0, 75] }), ['rotation'], [
      /cylinder "bad" slopes by 15°, so its side .* lay it level/,
    ]],
    ['a cylinder too high', 'TM402', cylinder('bad', 5, 60), ['height'], [
      /60 cm high/, /at most 40 cm across and high/,
    ]],
    ['a cylinder too wide and too high', 'TM402', cylinder('bad', 25, 41), ['radius', 'height'], [
      /50 cm across and 41 cm high/,
    ]],
    ['a ball too large', 'TM403', ball('bad', 75), ['radius'], [/radius of 75 cm/, /at most 60 cm/]],
    ['a wall of 10 km', 'TM404', wall('bad', [-5e5, 0], [5e5, 0], 100), ['/units/length'], [
      /^The wall "bad" of 1000000 × 100 × 1 cm is too large to collide: it would take 75,000 pieces/,
    ]],
  ]

  it.each(cases)('%s is %s on the object, with a repair', (_name, code, node, keys, messages) => {
    const file = scene({
      objects: [FLOOR, group('g', [structuredClone(node)], { yaw: 45, position: [0, 0, 30] })],
    })
    const result = compile(file)
    const at = '/worlds/main/objects/1/children/0'
    const found = errors(result)
    expect(found.map(placeOf)).toEqual([[code, at]])
    expect(found[0]!.related).toEqual(keys.map(key => (key.startsWith('/') ? key : `${at}/${key}`)))
    for (const message of messages) expect(found[0]!.message).toMatch(message)
    expect([result.ok, result.manifest, result.hashes]).toEqual([false, null, null])
    // the repair makes the file compile, with the object drawn as before
    const repaired = compile(applyPatch(file, found[0]!.fix!.patch))
    expect(errors(repaired)).toEqual([])
    expect(primitive(repaired, 'bad')).toEqual(primitive(result, 'bad'))
    expect(new Set(repaired.manifest!.colliders.flatMap(c => c.sources))).toEqual(new Set(['floor']))
  })

  it('are all reported in one pass, and the others keep their colliders', () => {
    const bad = cases.map(([, , node], i) => ({ ...node, id: `bad${i}` }))
    const good = [FLOOR, wall('wall', [-60, 0], [60, 0], 10), ball('ball', 3, { position: [0, 3, 50] })]
    const objects = [good[0]!, ...bad.slice(0, 5), good[1]!, ...bad.slice(5), good[2]!]
    const result = objectsOf(objects)
    const file = scene({ objects })
    const reported = errors(result).map(({ code, pointer }) => [(valueAt(file, pointer) as SceneNode).id, code])
    expect(reported).toEqual(cases.map(([, code], i) => [`bad${i}`, code]))
    expect(result.manifest).toBeNull()
    // all are drawn; the refused ones are marked as not solid
    const drawn = result.ir!.world.primitives
    expect(drawn.map(p => p.id)).toEqual(objects.map(({ id }) => id))
    expect(drawn.filter(p => p.solid).map(p => p.id)).toEqual(['floor', 'wall', 'ball'])
    // so the colliders of the others can still be built and shown, as they are without the bad ones
    const alone = objectsOf(good)
    expect(sceneManifest(result.ir!.world, { rapierVersion: RAPIER_VERSION }).manifest).toEqual(alone.manifest)
    expect(result.notes).toEqual(alone.notes)
    expect(result.notes.join('\n')).toMatch(/wall: sweepable box 120 x 10 x 1 split into 3/)
  })

  it('stop where the limits do: what is just allowed collides', () => {
    const result = objectsOf([
      box('floor', [2, 0.01, 2], { position: [0, -0.005, 0] }),
      cylinder('c', 0.2, 0.4, { position: [0.5, 0.2, 0] }),
      ball('s', 0.6, { position: [-0.5, 0.6, 0.3] }),
      box('steep', [0.1, 0.01, 0.2], { position: [0, 0.3, 0.8], rotation: [31, 0, 0] }),
      cylinder('log', 0.02, 0.3, { position: [0, 0.02, -0.5], rotation: [0, 33, 90] }),
    ], 'm')
    expect(errors(result)).toEqual([])
    expect(result.manifest!.colliders.map(c => c.id)).toEqual(['floor', 'c', 's', 'steep', 'log'])
  })

  it('name the rotation of the group that tilts them, and give numbers in the unit of the file too', () => {
    const inner = group('h', [slab('turned', { rotation: [0, 0, 5] })], { yaw: 90 })
    const tilted = objectsOf([group('g', [slab('flat'), inner], { rotation: [10, 0, 0] })])
    const at = '/worlds/main/objects/0'
    expect(errors(tilted).map(d => [...placeOf(d), d.related])).toEqual([
      ['TM401', `${at}/children/0`, [`${at}/rotation`]],
      ['TM401', `${at}/children/1/children/0`, [`${at}/rotation`, `${at}/children/1/children/0/rotation`]],
    ])
    const [high] = errors(objectsOf([cylinder('c', 0.05, 0.6)], 'm'))
    expect(high!.message).toMatch(/60 cm \(0\.6 m\) high: .* at most 40 cm \(0\.4 m\) across/)
  })

  it('are only those that would collide', () => {
    const result = objectsOf([
      slab('ramp', { rotation: [20, 0, 0], collider: 'none' }), ball('moon', 300, { collider: 'none' }),
      plane('poster', [100, 80], { rotation: [-20, 0, 0] }),
    ])
    expect(errors(result)).toEqual([])
    expect(result.manifest!.colliders).toEqual([])
  })
})

describe('lengths no scene can have', () => {
  const cube = (id: string, more: More<'box'> = {}) => box(id, [1, 1, 1], more)

  it('leave out the part they belong to, once, and never reach the partitioner', () => {
    const result = compile(scene({
      gravity: -1e307,
      environment: { fog: { type: 'linear', color: '#000000', near: 1, far: 1e308 } },
      lights: [{ type: 'point', position: [0, 1e307, 0] }, { type: 'ambient' }],
      textures: { t: { image: 'a.png', period: [1, 1e307] } },
      materials: { m: { texture: 't' } },
      objects: [
        box('big', [1, 1e307, 1], { material: 'm' }),
        group('away', [cube('a'), cube('b')], { position: [0, 0, 1e307] }),
        plane('poster', [1e307, 1]),
        cube('fine', { material: 'm' }),
        // each number fits, their sum does not
        group('far', [cube('farther', { position: [2e36, 0, 0] })], { position: [2e36, 0, 0] }),
        group('f', [
          group('g', [cube('c'), cube('d')], { position: [0, 2e36, 0] }),
        ], { position: [0, 2e36, 0] }),
      ],
      spawns: { start: { position: [0, 0, 0] }, lost: { position: [1e307, 0, 0] } },
      zones: { z: { position: [0, 0, 0], size: [1, 1, 1e307] } },
    }, 'm'))
    expect(errors(result).map(placeOf).sort()).toEqual([
      ['TM105', '/worlds/main/environment/fog/far'],
      ['TM105', '/worlds/main/gravity'],
      ['TM105', '/worlds/main/lights/0/position/1'],
      ['TM105', '/worlds/main/objects/1/position/2'],
      ['TM105', '/worlds/main/objects/2/size/0'],
      ['TM105', '/worlds/main/objects/5/children/0'],
      ['TM105', '/worlds/main/spawns/lost/position/0'],
      ['TM105', '/worlds/main/textures/t/period/1'],
      ['TM105', '/worlds/main/zones/z/size/2'],
      ['TM404', '/worlds/main/objects/0'],
      ['TM404', '/worlds/main/objects/4/children/0'],
    ])
    const { world } = result.ir!
    expect(world.primitives.map(p => p.id)).toEqual(['fine'])
    expect(world).toMatchObject({
      gravity: -981, environment: { fog: null }, zones: {}, textures: {}, materials: { m: { texture: null } },
    })
    expect(world.lights.map(l => l.type)).toEqual(['ambient'])
    expect(Object.keys(world.spawns)).toEqual(['start'])
    expect(() => canonicalJson(result.ir)).not.toThrow() // every number is one JSON can hold
    // there is no manifest without what would have collided, also if it was in a group that is left out
    expect(result.manifest).toBeNull()
    const lost = group('g', [cube('c')], { position: [1e307, 0, 0] })
    expect(objectsOf([cube('b'), lost], 'm').manifest).toBeNull()
    expect(objectsOf([cube('b'), plane('p', [1e307, 1])], 'm').manifest!.colliders).toHaveLength(1)
  })

  it('are those that the physics and the graphics cannot hold: they count with 32 bits', () => {
    // the first of each pair can still be held; the largest number is 3.4e38, the least above 0 1.4e-45
    const isBuilt = (size: Vec3, position: Vec3 = [0, 0, 0]) =>
      errors(objectsOf([cube('b'), box('odd', size, { position, collider: 'none' })])).length === 0
    expect([isBuilt([1, 1, 1], [3.4e38, 0, 0]), isBuilt([1, 1, 1], [3.5e38, 0, 0])]).toEqual([true, false])
    expect([isBuilt([3e-45, 1, 1]), isBuilt([1e-45, 1, 1])]).toEqual([true, false])
    const zone = (size: number) =>
      compile(scene({ zones: { z: { position: [0, 0, 0], size: [size, 1, 1] } } })).ok
    expect([zone(1e-40), zone(1e-46), zone(1e39)]).toEqual([true, false, false])
    const long = (length: number) => errors(objectsOf([wall('w', [0, 0], [0, length], 10)])).map(placeOf)
    expect([long(1e-40), long(1e-46)]).toEqual([[], [['TM404', '/worlds/main/objects/0']]])
    // a repeated image as well: how often it fits a wall has to be a number
    const tile = (period: Vec2) => compile(scene({
      textures: { t: { image: 'a.png', period } }, materials: { m: { texture: 't' } },
      objects: [cube('b', { material: 'm' })],
    })).ok
    expect([tile([1e-40, 1]), tile([1e-46, 1])]).toEqual([true, false])
  })

  it('are also those that vanish in cm', () => {
    const result = objectsOf([box('b', [1, 5e-324, 1]), wall('w', [0, 0], [5e-324, 0], 10)], 'mm')
    expect(errors(result).map(d => [...placeOf(d), d.related])).toEqual([
      ['TM404', '/worlds/main/objects/0', ['/worlds/main/objects/0/size/1']],
      ['TM404', '/worlds/main/objects/1', ['/worlds/main/objects/1/to']],
    ])
    expect(errors(result)[0]!.message).toMatch(/5e-324 mm is no size/)
    expect(errors(result)[1]!.message).toMatch(/its two points are the same/)
    expect(errors(result)[1]!.fix!.patch).toEqual([{ op: 'remove', path: '/worlds/main/objects/1' }])
    expect(result.manifest).toBeNull()
  })

  it('do not stop the compiler when a whole maze is written in the wrong unit', () => {
    // millimetres that the file calls metres: walls of 1 km, which would be cut into millions of pieces
    const long = (id: string, z: number) => wall(id, [-500, z], [500, z], 200, { thickness: 10 })
    const t0 = performance.now()
    const result = objectsOf([
      box('floor', [1000, 10, 1000], { position: [0, -5, 0] }), long('a', 500), long('b', -500),
    ], 'm')
    expect(performance.now() - t0).toBeLessThan(1000)
    const found = errors(result)
    expect(found.map(placeOf)).toEqual(
      [['TM404', '/worlds/main/objects/1'], ['TM404', '/worlds/main/objects/2']])
    expect(found[0]!.message)
      .toMatch(/100000 × 20000 × 1000 cm is too large to collide: .* 31,250,000 pieces of 40 cm/)
    expect(found[0]!.related).toEqual(['/units/length'])
    expect(result.ir!.world.primitives).toHaveLength(3)
  })
})

describe('files with errors', () => {
  const none = { ok: false, ir: null, manifest: null, hashes: null, sources: {}, notes: [] }

  it('have no scene when the world is not one', () => {
    for (const value of [null, 7, {}, [], { ...example(), worlds: { hallway: { fall: 'none' } } }]) {
      const result = compile(value)
      expect(result).toMatchObject(none)
      expect(errors(result).length).toBeGreaterThan(0)
    }
  })

  it('keep their scene when the error is a reference: the part in error becomes the default', () => {
    const file = scene({
      materials: { m: { texture: 'nowhere', color: '#123456' } },
      objects: [
        box('a', [1, 1, 1], { material: 'm' }), box('b', [1, 1, 1], { position: [5, 0, 0], material: 'none' }),
      ],
    })
    file.initialWorld = 'elsewhere'
    const result = compile(file)
    expect(errors(result).map(d => d.code).sort()).toEqual(['TM201', 'TM201', 'TM203'])
    expect(result.ir!.world.id).toBe('main')
    expect(result.ir!.world.primitives.map(p => p.material)).toEqual(['m', null])
    expect(result.ir!.world.materials.m).toMatchObject({ color: '#123456', texture: null })
    // nothing is wrong with the colliders, so they are there; hashes are for files that can run
    expect(result.manifest!.colliders).toHaveLength(2)
    expect(result.hashes).toBeNull()
  })

  it('keep the rest of their scene while the two ends of a wall meet, or the fog ends before it begins', () => {
    const fog = { type: 'linear', color: '#ffffff', near: 50, far: 50 } as const
    const result = compile(scene({
      environment: { fog }, objects: [FLOOR, wall('dot', [3, 4], [3, 4], 10), box('b', [1, 1, 1])],
    }))
    // each once, as the validator says it
    expect(errors(result).map(placeOf).sort()).toEqual([
      ['TM404', '/worlds/main/objects/1'], ['TM405', '/worlds/main/environment/fog/far'],
    ])
    expect(result.ir!.world.primitives.map(p => p.id)).toEqual(['floor', 'b'])
    expect(result.ir!.world.environment.fog).toBeNull()
    expect(result.manifest).toBeNull() // the wall is missing from it
    // points that are not two numbers each are another matter: the file does not have the right form
    for (const to of [[3], [3, '4'], 'here', null]) {
      const broken = { ...wall('dot', [3, 4], [3, 4], 10), to } as unknown as SceneNode
      expect(objectsOf([broken])).toMatchObject(none)
    }
  })

  it('keep the first of two objects with one id', () => {
    const result = objectsOf([
      box('a', [1, 1, 1]), ball('a', 2, { position: [9, 2, 0] }),
      group('a', [box('b', [1, 1, 1], { position: [5, 0, 0] })]),
    ])
    expect(errors(result).map(d => d.code)).toEqual(['TM202', 'TM202'])
    expect(result.ir!.world.primitives.map(p => [p.id, p.shape.kind])).toEqual([['a', 'box'], ['b', 'box']])
    expect(result.sources['object:a']).toBe('/worlds/main/objects/0')
    expect(result.manifest!.colliders.map(c => c.id)).toEqual(['a', 'b'])
  })

  it('keep their scene when only the task, the title or the renderer settings have the wrong form', () => {
    const reference = compile(example())
    const cases: Array<[Partial<Record<keyof ExperimentFile, unknown>>, object]> = [
      [{ task: { stateMachine: 'run' } }, { task: null }],
      [{ meta: { title: 7 } }, { title: null }],
      [{ renderer: { shadows: 'yes', anisotropy: 4 } }, { renderer: { shadows: false, anisotropy: 1 } }],
    ]
    for (const [change, expected] of cases) {
      const result = compile({ ...example(), ...change })
      expect(errors(result).length).toBeGreaterThan(0)
      expect(result.ir).toMatchObject(expected)
      expect(result.ir!.world).toEqual(reference.ir!.world)
      expect(result.manifest).toEqual(reference.manifest)
      expect([result.ok, result.hashes]).toEqual([false, null])
    }
  })

  it('never make it throw, however they are damaged', () => {
    const whole = (): unknown => {
      const file = scene({
        environment: { fog: { type: 'linear', color: '#ffffff', near: 1, far: 5 }, skybox: { image: 's.exr' } },
        lights: [
          { type: 'directional', position: [1, 2, 3] }, { type: 'point', position: [0, 1, 0], distance: 3 },
        ],
        textures: { t: { image: 'a.png', period: [0.1, 0.1] } },
        materials: { m: { texture: 't' }, n: { shading: 'lambert' } },
        objects: [
          box('floor', [4, 0.01, 4], { position: [0, -0.005, 0], material: 'm' }),
          group('g', [
            wall('w', [0, 0], [1, 0.5], 0.1, { material: 'n' }), cylinder('c', 0.05, 0.2),
          ], { yaw: 30 }),
          group('h', [ball('s', 0.1), plane('p', [1, 1], { material: 'm' })], { rotation: [0, 90, 0] }),
        ],
        zones: {
          endNorth: { position: [0, 0.05, 0], size: [0.1, 0.1, 0.1], yaw: 5 },
          endSouth: { position: [0, 0.05, 1], size: [0.1, 0.1, 0.1] },
        },
      }, 'm')
      return { ...file, task: example().task } // whose zones are endNorth and endSouth
    }
    const random = lcg(3)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
    const numbers = [0, -1, 1, 30, 90, 200, 1e5, 1e9, 1e308, 5e-324]
    const values = [...numbers, 'm', 'floor', '', 'wall', 'cm', null, true, [], {}, [0, 0], [1, 2, 3],
      [1e308, 0, 0], { type: 'box' }]
    let drawn = 0, ran = 0
    for (let n = 0; n < 700; n++) {
      const file = whole()
      const places: Array<[Record<string, unknown>, string]> = []
      const walk = (value: unknown): void => {
        if (typeof value !== 'object' || value === null) return
        for (const key of Object.keys(value)) {
          places.push([value as Record<string, unknown>, key])
          walk((value as Record<string, unknown>)[key])
        }
      }
      walk(file)
      for (let changes = 1 + Math.floor(random() * 2); changes > 0; changes--) {
        const [holder, key] = pick(places)
        if (typeof holder[key] === 'number' && random() < 0.7) holder[key] = pick(numbers)
        else if (random() < 0.2 && !Array.isArray(holder)) delete holder[key]
        else holder[key] = structuredClone(pick(values))
      }
      const result = compile(file)
      expect(result.ok).toBe(errors(result).length === 0)
      expect(result.hashes !== null).toBe(result.ok)
      if (result.ok) expect([result.ir, result.manifest]).not.toContain(null)
      if (result.ir) {
        // numbers JSON can hold, and a world whose colliders can be built, whatever else is wrong
        canonicalJson(result.ir)
        const { manifest } = sceneManifest(result.ir.world, { rapierVersion: RAPIER_VERSION })
        if (result.manifest) expect(manifest).toEqual(result.manifest)
        drawn++
      }
      if (result.ok) ran++
    }
    expect(ran).toBeGreaterThan(50)
    expect(drawn).toBeGreaterThan(ran + 50)
  })

  it('list errors before warnings, and each problem once', () => {
    const { diagnostics } = objectsOf([ball('s', 75), box('b', [1, 1, 1], { material: 'none' })])
    const ranks = diagnostics.map(d => ['error', 'warning', 'info'].indexOf(d.severity))
    expect(ranks).toEqual([...ranks].sort())
    const keys = diagnostics.map(d => placeOf(d).join(' '))
    expect(new Set(keys).size).toBe(keys.length)
  })
})

describe('the task', () => {
  it('is compiled with the file, with the seed of the session if one is given', () => {
    const file = example()
    file.task!.trials = {
      seed: 11, factors: { side: { balancedShuffle: ['left', 'right'] } }, blocks: [{ id: 'main', trials: 8 }],
    }
    const own = compile(file)
    expect(errors(own)).toEqual([])
    const other = compileExperiment(file, { rapierVersion: RAPIER_VERSION, seed: 12 })
    expect([own, other].map(r => r.ir!.task!.trials!.seed)).toEqual([11, 12])
    expect(own.ir!.task!.trials!.trials).toHaveLength(8)
    // the seed is not in the file, so only the compiled form tells the two sessions apart
    expect(other.hashes!.source).toBe(own.hashes!.source)
    expect(other.hashes!.compiled).not.toBe(own.hashes!.compiled)
    // a seed that cannot be used is reported, and the scene is still there
    const wrong = compileExperiment(file, { rapierVersion: RAPIER_VERSION, seed: -1 })
    expect(errors(wrong)).toHaveLength(1)
    expect([wrong.ok, wrong.hashes]).toEqual([false, null])
    expect(wrong.ir!.world).toEqual(own.ir!.world)
  })

  it('starts as the operator has chosen, and a choice that cannot be is an error of the session', () => {
    const file = example()
    file.version = '1.1'
    file.task!.variables = { rewardMs: { initial: 70, setting: { label: 'Reward', unit: 'ms', min: 40, max: 300 } } }
    file.task!.buttons = { drop: { label: 'Reward now', do: [{ reward: { durationMs: { var: 'rewardMs' } } }] } }
    const chosen = (rewardMs: number) => compileExperiment(file, { rapierVersion: RAPIER_VERSION, variables: { rewardMs } })
    const own = compile(file), other = chosen(50)
    expect([own, other].map(r => [r.ok, r.ir!.task!.variables.rewardMs!.initial])).toEqual([[true, 70], [true, 50]])
    expect(chosen(70).hashes).toEqual(own.hashes)
    // the file is the same, so only the compiled form tells the two sessions apart
    expect(other.hashes!.source).toBe(own.hashes!.source)
    expect(other.hashes!.compiled).not.toBe(own.hashes!.compiled)
    const wrong = chosen(500)
    expect(errors(wrong)).toEqual([{
      severity: 'error', code: 'TM304', pointer: '/task/variables/rewardMs',
      message: 'The setting "Reward" can only be 40 to 300 ms, not 500.',
    }])
    expect([wrong.ok, wrong.hashes]).toEqual([false, null])
    expect(wrong.ir!.task!.variables.rewardMs!.initial).toBe(70)
    delete file.task
    expect(errors(chosen(50)).map(({ message }) => message))
      .toEqual(['The experiment has no task, so there is no setting whose value could be chosen.'])
  })
})

describe('several worlds', () => {
  /** test/frontend/experiment/contexts.experiment.json: a familiar track, a novel one and a room to rest. */
  const contexts = (): ExperimentFile =>
    JSON.parse(readFileSync(new URL('../experiment/contexts.experiment.json', import.meta.url), 'utf8'))

  it('are each compiled by themselves, with their own colliders and places in the file', () => {
    const file = contexts()
    // All that a world takes from the task
    delete file.worlds.familiar!.zones!.goal!.edges
    delete file.task!.variables!.goalAtCm
    const result = compile(file)
    expect(result.diagnostics).toEqual([])
    const { ir, worlds } = result
    expect(ir).toMatchObject({ formatVersion: '1.1', initialWorld: 'familiar' })
    expect(ir!.world).toBe(ir!.worlds.familiar)
    expect(Object.keys(worlds)).toEqual(['familiar', 'novel', 'rest'])
    for (const [id, part] of Object.entries(worlds)) {
      // what each compiles to is what it would compile to alone
      const { task: _, ...rest } = file
      const alone = compile({ ...rest, version: '1.0', initialWorld: id,
        worlds: { [id]: { ...file.worlds[id], taskParams: undefined } } })
      expect(part.ir!.world).toEqual(alone.ir!.world)
      expect(part.manifest).toEqual(alone.manifest)
      expect(part.sources).toEqual(alone.sources)
      for (const at of Object.values(part.sources)) expect(valueAt(file, at), at).toBeDefined()
      expect(part.ir!.worlds).toBe(ir!.worlds)
      expect(result.hashes!.manifests[id]).toBe(manifestHash(part.manifest!))
    }
    expect(result.manifest).toBe(worlds.familiar!.manifest)
    // the world that one falls out of says so to its mover only
    expect(Object.values(worlds).map(({ manifest }) => manifest!.motion!.fall))
      .toEqual(['none', 'gravity', 'none'])
    expect(ir!.worlds.novel!.environment.skybox)
      .toEqual({ image: 'assets/evening.exr', yaw: Math.PI / 2, lighting: false })
  })

  it('give the task their parameters and what it switches to in full', () => {
    const { task } = compile(contexts()).ir!
    expect(task!.worlds).toEqual({
      familiar: { taskParams: { rewardMs: 60, side: 'left' } },
      novel: { taskParams: { rewardMs: 90, side: 'right' } },
      rest: { taskParams: { restS: 4 } },
    })
    expect(task!.initialWorld).toBe('familiar')
    expect(task!.recordPerTrial).toEqual(['laps', 'falls', 'bonusMs', 'lately', 'rewardMs', 'side'])
    expect(task!.states.rest!.on['timer:rest']![0]!.do[1])
      .toEqual({ switchWorld: { world: 'familiar', spawn: 'start', transition: { type: 'cut' } } })
  })

  it('come in one order, whatever the order in the file', () => {
    const file = contexts(), { rest, novel, familiar } = file.worlds
    const other = compile({ ...file, worlds: { rest, novel, familiar } })
    const result = compile(file)
    expect({ ...other.hashes }).toEqual({ ...result.hashes })
    expect(JSON.stringify(other.ir)).toBe(JSON.stringify(result.ir))
    expect(Object.keys(other.worlds)).toEqual(Object.keys(result.worlds))
  })

  it('in a file that says 1.0 are drawn all the same, but do not run', () => {
    const file: ExperimentFile = { ...contexts(), version: '1.0' }
    const result = compile(file)
    expect(errors(result).map(placeOf)).toEqual([['TM107', '/version']])
    expect([result.ok, result.hashes]).toEqual([false, null])
    const right = compile(contexts())
    expect(result.ir!.worlds).toEqual(right.ir!.worlds)
    const manifestsOf = ({ worlds }: typeof result) => Object.values(worlds).map(({ manifest }) => manifest)
    expect(manifestsOf(result)).toEqual(manifestsOf(right))
    expect(compile(applyPatch(file, errors(result)[0]!.fix!.patch)).ok).toBe(true)
  })

  it('do not lose their colliders over a mistake in another one', () => {
    const file = contexts()
    file.worlds.novel!.objects.push(wall('dot', [3, 4], [3, 4], 10), ball('moon', 75))
    file.worlds.rest!.objects.push(box('far', [1, 1, 1], { material: 'none' }))
    const result = compile(file)
    expect(errors(result).map(placeOf).sort()).toEqual([
      ['TM201', '/worlds/rest/objects/1/material'], ['TM403', '/worlds/novel/objects/2'],
      ['TM404', '/worlds/novel/objects/1'],
    ])
    const colliders = Object.fromEntries(Object.entries(result.worlds)
      .map(([id, { manifest }]) => [id, manifest !== null]))
    expect(colliders).toEqual({ familiar: true, novel: false, rest: true })
    expect(result.worlds.novel!.ir!.world.primitives.map(({ id }) => id)).toEqual(['floor', 'moon'])
  })

  it('that have not changed are taken from the cache, wherever the change is', () => {
    const cache = new WeakMap()
    const cached = (file: ExperimentFile) => compileExperiment(file, { rapierVersion: RAPIER_VERSION, cache })
    const file = contexts()
    const first = cached(file)
    const same = (result: CompileResult) => Object.keys(result.worlds).filter(id =>
      result.ir!.worlds[id] === first.ir!.worlds[id]
      && result.worlds[id]!.manifest === first.worlds[id]?.manifest)
    const novel = structuredClone(file.worlds.novel!)
    novel.objects.push(box('step', [10, 0.2, 10]))
    const edited = cached({ ...file, worlds: { ...file.worlds, novel } })
    expect(edited).toEqual(compile({ ...file, worlds: { ...file.worlds, novel } }))
    expect(same(edited)).toEqual(['familiar', 'rest'])
    // the task is no part of a world, nor is which one comes first
    const task = structuredClone(file.task!)
    delete task.end
    expect(same(cached({ ...file, initialWorld: 'rest', task }))).toEqual(['familiar', 'novel', 'rest'])
    // a world under another name is another world
    const { novel: old, ...others } = file.worlds
    expect(same(cached({ ...file, worlds: { ...others, renamed: old! } }))).toEqual(['familiar', 'rest'])
  })

  it('come out of the cache as they would be compiled anew, whatever is edited before', () => {
    const random = lcg(20261224)
    const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!
    /** The pointers of the numbers in a value. */
    const numbersIn = (value: unknown, at = ''): string[] => (typeof value === 'number' ? [at]
      : typeof value !== 'object' || value === null ? []
        : Object.entries(value).flatMap(([key, item]) => numbersIn(item, `${at}/${key}`)))
    const edits: Array<(file: ExperimentFile, id: string) => PatchOperation[]> = [
      file => [{ op: 'replace', path: pick(numbersIn(file)), value: pick([0, -5, 30, 1e9, random() * 100]) }],
      (_, id) => [{ op: 'move', from: `/worlds/${id}`, path: `/worlds/${pick(['other', 'novel', 'A'])}` }],
      (_, id) => [{ op: 'copy', from: `/worlds/${id}`, path: `/worlds/${pick(['copy', 'rest', 'familiar'])}` }],
      () => [{ op: 'replace', path: '/units/length', value: pick(['cm', 'mm', 'm']) }],
      (_, id) => [{ op: 'replace', path: '/initialWorld', value: id }],
    ]
    let fromCache = 0
    for (let n = 0; n < 20; n++) {
      const cache = new WeakMap(), past = [contexts()]
      for (let k = 0; k < 15; k++) {
        // one time in six an edit is taken back, or something from further back comes again
        const file = random() < 1 / 6 ? pick(past) : past.at(-1)!
        const next = applyPatch(file, pick(edits)(file, pick(Object.keys(file.worlds))))
        fromCache += Object.values(next.worlds).filter(world => cache.has(world)).length
        past.push(next)
        const kept = compileExperiment(next, { rapierVersion: RAPIER_VERSION, cache })
        const anew = compile(structuredClone(next))
        expect(JSON.stringify(kept), `edit ${k} of sequence ${n}`).toBe(JSON.stringify(anew))
      }
    }
    expect(fromCache).toBeGreaterThan(400)
  })
})

describe('zones with sides that follow a setting', () => {
  /** The example with a line that a setting moves: the zone ends 100 cm ahead, and begins where the setting says. */
  const lined = (unit: LengthUnit = 'cm', times = -1): ExperimentFile => {
    const file = scene({
      objects: [FLOOR],
      zones: {
        ahead: { position: [0, 5, -85], size: [40, 10, 30], edges: { '+z': { var: 'endCm', times } } },
        still: { position: [0, 5, 85], size: [40, 10, 30] },
      },
    }, unit)
    const setting = { label: 'Trial ends at', unit: 'cm', min: 20, max: 90, applies: 'nextTrial' as const }
    return {
      ...file, version: '1.1',
      task: {
        variables: { endCm: { initial: 70, setting } },
        stateMachine: { initial: 'run', states: { run: { entry: [{ trial: 'start' }], on: { 'enter:ahead': [{ goto: 'run' }] } } } },
      },
    }
  }
  const withEnd = (endCm: number, file = lined()) => compileExperiment(file, { rapierVersion: RAPIER_VERSION, variables: { endCm } })

  it('are compiled where the session starts, with what is needed to move them, also in the manifest', () => {
    const { ir, manifest, ok, hashes } = compile(lined())
    expect(ok).toBe(true)
    const edges = { z: [-100, { var: 'endCm', times: -1 }] }
    expect(ir!.world.zones.ahead).toEqual({ position: [0, 5, -85], size: [40, 10, 30], rotation: [0, 0, 0, 1], edges })
    expect(Object.keys(ir!.world.zones.still!)).toEqual(['position', 'size', 'rotation'])
    expect(ir!.task!.variables.endCm!.setting).toEqual({ label: 'Trial ends at', unit: 'cm', min: 20, max: 90, applies: 'nextTrial' })
    const [ahead, still] = manifest!.zones
    expect(ahead).toMatchObject({ translation: [0, 5, -85], shape: { halfExtents: [20, 5, 15] }, edges })
    expect(still).not.toHaveProperty('edges')
    // With another start the zone stands there at once, and the record tells the two apart
    const near = withEnd(52.3)
    expect(near.ir!.world.zones.ahead).toEqual({ position: [0, 5, -76.15], size: [40, 10, 47.7], rotation: [0, 0, 0, 1], edges })
    expect(near.manifest!.zones[0]).toMatchObject({ translation: [0, 5, -76.15], shape: { halfExtents: [20, 5, 23.85] }, edges })
    expect(near.ir!.task!.variables.endCm!.initial).toBe(52.3)
    expect(near.hashes!.source).toBe(hashes!.source)
    expect(near.hashes!.compiled).not.toBe(hashes!.compiled)
    expect(near.hashes!.manifest).not.toBe(hashes!.manifest)
  })

  it('stand at the same places in a file of another unit', () => {
    const metres = lined('m', -0.01)
    metres.worlds.main!.zones!.ahead = { ...metres.worlds.main!.zones!.ahead!, position: [0, 0.05, -0.85], size: [0.4, 0.1, 0.3] }
    for (const end of [70, 52.3, 20]) {
      expect(withEnd(end, metres).ir!.world.zones.ahead).toEqual(withEnd(end).ir!.world.zones.ahead)
    }
  })

  it('come out of the cache with the value of the session, not that of the one before', () => {
    const cache = new WeakMap(), file = lined()
    const cached = (variables?: Record<string, number>) => compileExperiment(file, { rapierVersion: RAPIER_VERSION, cache, variables })
    const first = cached()
    expect(cached({ endCm: 40 }).ir!.world.zones.ahead!.size[2]).toBe(60)
    expect(cached().ir!.world.zones.ahead).toEqual(first.ir!.world.zones.ahead)
    // A new start of the setting is in the task alone, and moves the zone all the same
    const { variables } = file.task!
    const other = { ...file, task: { ...file.task!, variables: { ...variables, endCm: { ...variables!.endCm, initial: 30 } } } } as ExperimentFile
    expect(compileExperiment(other, { rapierVersion: RAPIER_VERSION, cache }).ir!.world.zones.ahead!.size[2]).toBe(70)
  })

  it('are drawn as the file has them where they cannot follow', () => {
    const cases: Array<[string, (file: ExperimentFile) => void]> = [
      ['a variable that is not there', (file) => { delete file.task!.variables }],
      ['no task', (file) => { delete file.task }],
      ['a zone that is turned', (file) => { file.worlds.main!.zones!.ahead!.yaw = 90 }],
    ]
    for (const [what, change] of cases) {
      const file = lined()
      change(file)
      const result = compile(file)
      expect(result.ok, what).toBe(false)
      expect(result.ir!.world.zones.ahead, what).toMatchObject({ position: [0, 5, -85], size: [40, 10, 30] })
      expect(result.ir!.world.zones.ahead, what).not.toHaveProperty('edges')
    }
    // A start beyond the limits is refused, and what would be no box is not made one
    const beyond = withEnd(120)
    expect(errors(beyond).map(placeOf)).toEqual([['TM304', '/task/variables/endCm']])
    expect(beyond.ir!.world.zones.ahead!.size).toEqual([40, 10, 30])
  })
})

describe('the compiled example under the motion core and Rapier', () => {
  beforeAll(async () => {
    await RAPIER.init()
  })

  /** A session on a compiled experiment, from its spawn `start`. */
  function session({ ir, manifest }: CompileResult) {
    const start = ir!.world.spawns.start!
    const world = instantiate(RAPIER, manifest!)
    const [x, feetY, z] = start.position
    const mover = createHoverMover(RAPIER, world.world, { x, z, feetY, ...manifest!.motion! })
    const events: MotionEvent[] = []
    const core = createMotionCore({
      mover, zones: createZones(RAPIER, world), yaw: start.yaw, onEvent: event => events.push(event),
    })
    let seq = 0
    const run = (count: number, d: [number, number, number]) => Array.from({ length: count }, (): PoseRecord => {
      seq++
      return core.apply({ seq, seq_source: 'device', t_dev_us: seq * 50_000, dt_us: 50_000, d })!
    })
    return { run, events, free: () => world.world.free() }
  }

  it("driven forward from start, enters 'endSouth' at z = -70 and stops at the end wall", () => {
    const result = compile(example())
    expect(RAPIER.version()).toBe(result.manifest!.rapierVersion)
    const s = session(result)
    try {
      // 1.5 cm per sample, 30 cm/s: straight ahead is -Z
      const records = s.run(80, [1.5, 0, 0])
      const entered = s.events.filter(e => e.type === 'zone')
      expect(entered).toMatchObject([{ zone: 'endSouth', edge: 'enter', cause: 'move' }])
      const first = records.find(r => r.z < -70)! // the zone reaches from -100 to -70
      expect(entered[0]!.seq).toBe(first.seq)
      expect(first.z).toBeGreaterThan(-71.5 - 1e-3)
      // the wall's face is at -100; the agent keeps its radius and the skin from it, and steps up to
      // 0.01 off a face it meets (ADR-0001 R4)
      const last = records.at(-1)!
      expect(last.z).toBeGreaterThan(-100 + 0.5 + 0.02 - 1e-4)
      expect(last.z).toBeLessThan(-100 + 0.5 + 0.02 + 0.0201)
      expect(last.contact).toBe(true)
      expect(Math.abs(last.x)).toBeLessThan(1e-3)
      expect(records.every(r => Math.abs(r.feetY) < 1e-6 && !r.airborne)).toBe(true)
    } finally {
      s.free()
    }
  })

  it('stands and turns as the spawn says: heading 90 looks to the left, down -X', () => {
    const file = example()
    file.worlds.hallway!.spawns.start = { position: [10, 0, 50], heading: 90 }
    const s = session(compile(file))
    try {
      const last = s.run(10, [1, 0, 0]).at(-1)!
      expect(last.x).toBeCloseTo(0, 4)
      expect(last.z).toBeCloseTo(50, 4)
      expect(last.yaw).toBe(Math.PI / 2)
    } finally {
      s.free()
    }
  })
})

// Electron's own Node runs the V8 the renderer runs, a newer one than Node's; its Math.sin and Math.cos
// give another last bit for one angle in thirty. The binary is not there in every CI job
// (test/frontend/compiler/partition.test.ts).
const ELECTRON = (() => {
  const dir = fileURLToPath(new URL('../../../node_modules/electron', import.meta.url))
  if (!existsSync(path.join(dir, 'path.txt'))) return null
  const file = path.join(dir, 'dist', readFileSync(path.join(dir, 'path.txt'), 'utf8'))
  return existsSync(file) ? file : null
})()

it.skipIf(!ELECTRON)('gives the same result and hashes in Electron as in Node, at any angle', async () => {
  const objects: SceneNode[] = [box('floor', [900, 1, 900], { position: [0, -0.5, 0] })]
  for (let i = 0; i < 240; i++) {
    const position: Vec3 = [(i % 20) * 40 - 400, 0, Math.floor(i / 20) * 50 - 380]
    objects.push(group(`g${i}`, [
      wall(`w${i}`, [0, 0], [20 + i / 7, i / 9], 9.7),
      box(`b${i}`, [3, 4, 5], { position: [0, 60, 0], rotation: [0, i * 1.3, 35 + i / 12] }),
      box(`c${i}`, [3, 4, 5], { position: [0, 90, 0], rotation: [i / 5, i * 1.3, i / 11], collider: 'none' }),
    ], { yaw: i * 1.23, position }))
  }
  const file = scene({
    objects, spawns: { start: { position: [0, 0, 0], heading: 33.3 } },
    zones: { z: { position: [0, 5, 0], size: [10, 10, 10], yaw: 17.7 } },
  })
  const { ok, ir, manifest, hashes } = compile(file)
  expect(ok).toBe(true)

  const dir = mkdtempSync(path.join(tmpdir(), 'three-maze-compiler-'))
  try {
    const compiler = fileURLToPath(new URL('../../../src/compiler/compileExperiment.ts', import.meta.url))
    writeFileSync(path.join(dir, 'entry.ts'), [
      `import { compileExperiment } from ${JSON.stringify(compiler.replaceAll(path.sep, '/'))}`,
      'self.onmessage = ({ data }) => {',
      `  const { ir, manifest, hashes } = compileExperiment(data, { rapierVersion: '${RAPIER_VERSION}' })`,
      '  const result = { ir, manifest, hashes: { ...hashes }, v8: process.versions.v8 }',
      '  self.postMessage({ ok: true, result })',
      '}',
    ].join('\n'))
    const bundle = await buildWorkerBundle(pathToFileURL(path.join(dir, 'entry.ts')))
    try {
      const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' }
      const there = bundle.runIn<Record<string, unknown>>(ELECTRON!, env, file)
      expect(there.v8).not.toBe(process.versions.v8)
      expect(there.hashes).toEqual({ ...hashes })
      expect(there.ir).toEqual(ir)
      expect(there.manifest).toEqual(manifest)
    } finally {
      bundle.remove()
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('speed', () => {
  /** The third fastest of many: the machine may be busy with something else in the others. */
  const time = (work: () => unknown): number => {
    const times = Array.from({ length: 60 }, () => {
      const t0 = performance.now()
      work()
      return performance.now() - t0
    })
    return times.sort((a, b) => a - b)[2]!
  }

  function crowded(): World {
    const materials = Object.fromEntries([0, 1, 2, 3, 4].map(i => [`m${i}`, { texture: 't' }]))
    const cm = (v: number) => Number((v / 100).toPrecision(12))
    const objects: SceneNode[] = [box('floor', [8, 0.01, 8], { position: [0, -0.005, 0], material: 'm0' })]
    for (let i = 1; i < 100; i++) {
      const id = `n${i}`, material = `m${i % 5}`
      const x = (i % 10) * 70 - 330.25, z = Math.floor(i / 10) * 70 - 330.25
      if (i % 3 === 0) objects.push(wall(id, [cm(x), cm(z)], [cm(x + 60), cm(z)], 0.1, { material }))
      else if (i % 7 === 0) objects.push(cylinder(id, 0.02, 0.1, { position: [cm(x), 0.05, cm(z)] }))
      else if (i % 10 === 0) {
        const inner = box(`${id}a`, [0.3, 0.08, 0.02], { position: [0, 0.04, 0], material })
        objects.push(group(id, [inner], { position: [cm(x), 0, cm(z)], yaw: 30 }))
      } else {
        objects.push(box(id, [0.455, 0.12, 0.01], { position: [cm(x), 0.06, cm(z)], yaw: 90 * i, material }))
      }
    }
    const textures: World['textures'] = { t: { image: 'a.png', period: [0.1, 0.1] } }
    return scene({ textures, materials, objects }, 'm').worlds.main!
  }

  it('compiles 100 objects in under 5 ms, so that a drag can compile on every frame', () => {
    const file = scene(crowded(), 'm')
    expect(compile(file).ok).toBe(true)
    // On the development PC (2026-12-24) the median was 0.85 ms, 0.05 ms of it the validator; reading the
    // three hashes, which a drag does not, took 3.2 ms more. 300 objects took 2.4 ms
    expect(time(() => compile(file)) - time(() => validateExperiment(file))).toBeLessThan(5)
  })

  it('compiles a drag in one of eight such worlds as fast as in the only one', () => {
    const file: ExperimentFile = { ...scene({}, 'm'), version: '1.1' }
    file.worlds = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`w${i}`, crowded()]))
    file.initialWorld = 'w0'
    const cache = new WeakMap()
    const drag = (cached: boolean) => () => {
      const edited = { ...file, worlds: { ...file.worlds, w3: { ...file.worlds.w3! } } }
      return compileExperiment(edited, { rapierVersion: RAPIER_VERSION, ...(cached ? { cache } : {}) })
    }
    expect(errors(drag(true)())).toEqual([])
    const check = time(() => validateExperiment(file))
    const one = time(drag(true)) - check, all = time(drag(false)) - check
    // Beside each other, so that a busy machine slows both; the limit in ms is for a compile gone astray
    expect(one).toBeLessThan(15)
    expect(one).toBeLessThan(all / 2)
  })
})

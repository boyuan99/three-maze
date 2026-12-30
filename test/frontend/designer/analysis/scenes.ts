// Compiled scenes for the tests of the scene analysis (src/designer/analysis), written by hand in the
// compiled form (src/compiler/ir.ts), so that a test says exactly which shape stands where and needs
// no compiler: shapes and zones by their centre in cm, turns in degrees. compiled() gives such a world
// as compileExperiment() does, with the collider manifest of the real partitioner.
import type {
  CompiledExperiment, CompiledLight, CompiledMaterial, CompiledPrimitive, CompiledSpawn, CompiledTexture,
  CompiledZone, PrimitiveShape, Quat, Vec2, Vec3, WorldResult,
} from '../../../../src/compiler/ir.ts'
import { COMPILED_FORMAT, COMPILED_VERSION, sceneOf } from '../../../../src/compiler/ir.ts'
import { buildManifest } from '../../../../src/compiler/physics/manifest.ts'
import { partition } from '../../../../src/compiler/physics/partition.ts'
import type { Solid } from '../../../../src/compiler/physics/partition.ts'
import type { ColliderManifest, FallMode } from '../../../../src/motion/manifest.ts'
import type { LengthUnit } from '../../../../src/experiment/types.ts'

const RAD = Math.PI / 180

/** Pseudo-random numbers in [0, 1), the same in every run (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The product a b of two rotations: first b, then a. */
const times = ([ax, ay, az, aw]: Quat, [bx, by, bz, bw]: Quat): Quat => [
  aw * bx + ax * bw + ay * bz - az * by,
  aw * by - ax * bz + ay * bw + az * bx,
  aw * bz + ax * by - ay * bx + az * bw,
  aw * bw - ax * bx - ay * by - az * bz,
]
/** A turn about one axis in degrees; quarter turns are exact, as the compiler's are. */
export function turn(axis: 0 | 1 | 2, degrees: number): Quat {
  const half = degrees * RAD / 2, isQuarter = Number.isInteger(degrees / 90), n = (((degrees / 90) % 4) + 4) % 4
  const q: Quat = [0, 0, 0, isQuarter ? [1, Math.SQRT1_2, 0, -Math.SQRT1_2][n]! : Math.cos(half)]
  q[axis] = isQuarter ? [0, Math.SQRT1_2, 1, Math.SQRT1_2][n]! : Math.sin(half)
  return q
}
/** Turns about the node's x, y and z axes in three.js's order XYZ (ADR-0005 F3). */
export const euler = (x: number, y: number, z: number): Quat => times(times(turn(0, x), turn(1, y)), turn(2, z))

export type Extra =
  Partial<Pick<CompiledPrimitive, 'material' | 'solid' | 'rotation' | 'groups'>> & { yaw?: number }

function primitive(
  id: string, shape: PrimitiveShape, position: Vec3, { yaw, ...extra }: Extra,
): CompiledPrimitive {
  return {
    id, groups: [], shape, position, rotation: yaw === undefined ? [0, 0, 0, 1] : turn(1, yaw), material: null,
    solid: shape.kind !== 'plane', ...extra,
  }
}

export const box = (id: string, size: Vec3, position: Vec3, extra: Extra = {}) =>
  primitive(id, { kind: 'box', size }, position, extra)
export const plane = (id: string, size: Vec2, position: Vec3, extra: Extra = {}) =>
  primitive(id, { kind: 'plane', size }, position, extra)
export const cylinder = (id: string, radius: number, height: number, position: Vec3, extra: Extra = {}) =>
  primitive(id, { kind: 'cylinder', radius, height }, position, extra)
export const sphere = (id: string, radius: number, position: Vec3, extra: Extra = {}) =>
  primitive(id, { kind: 'sphere', radius }, position, extra)
/** A floor slab 1 cm thick whose top is at `top`, over x0..x1 and z0..z1. */
export const floor = (id: string, [x0, z0]: Vec2, [x1, z1]: Vec2, top = 0, extra: Extra = {}) =>
  box(id, [x1 - x0, 1, z1 - z0], [(x0 + x1) / 2, top - 0.5, (z0 + z1) / 2], extra)
/** An upright wall between two points of its middle line, as the file's `wall` compiles. */
export function wall(id: string, from: Vec2, to: Vec2, options: WallOptions = {}) {
  const { height = 10, thickness = 1, base = 0, ...extra } = options
  const dx = to[0] - from[0], dz = to[1] - from[1]
  const middle: Vec3 = [(from[0] + to[0]) / 2, base + height / 2, (from[1] + to[1]) / 2]
  return box(id, [Math.hypot(dx, dz), height, thickness], middle, { yaw: -Math.atan2(dz, dx) / RAD, ...extra })
}
type WallOptions = { height?: number, thickness?: number, base?: number } & Extra
/** Walls round a rectangle, their inner faces on its sides. */
export function room(name: string, [x0, z0]: Vec2, [x1, z1]: Vec2, options: WallOptions = {}) {
  const t = (options.thickness ?? 1) / 2
  return [
    wall(`${name}North`, [x0 - 2 * t, z0 - t], [x1 + 2 * t, z0 - t], options),
    wall(`${name}South`, [x0 - 2 * t, z1 + t], [x1 + 2 * t, z1 + t], options),
    wall(`${name}West`, [x0 - t, z0], [x0 - t, z1], options),
    wall(`${name}East`, [x1 + t, z0], [x1 + t, z1], options),
  ]
}

export const spawn = (x: number, z: number, y = 0, headingDegrees = 0): CompiledSpawn =>
  ({ position: [x, y, z], yaw: headingDegrees * RAD })
export const zone = (position: Vec3, size: Vec3, yaw = 0): CompiledZone =>
  ({ position, size, rotation: turn(1, yaw) })
export const material = (extra: Partial<CompiledMaterial> = {}): CompiledMaterial => ({
  shading: 'unlit', color: '#ffffff', texture: null, opacity: 1, side: 'front',
  emissive: '#000000', roughness: 1, metalness: 0, ...extra,
})

export interface SceneParts {
  primitives: CompiledPrimitive[]
  spawns?: Record<string, CompiledSpawn>
  zones?: Record<string, CompiledZone>
  fall?: FallMode
  gravity?: number
  materials?: Record<string, CompiledMaterial>
  textures?: Record<string, CompiledTexture>
  lights?: CompiledLight[]
  skybox?: { image: string, lighting: boolean } | null
  units?: LengthUnit
}

export function scene(parts: SceneParts): CompiledExperiment {
  return sceneOf({
    format: COMPILED_FORMAT, version: COMPILED_VERSION, formatVersion: '1.0', compiler: 'by hand',
    sourceUnits: parts.units ?? 'cm', title: null, description: null,
    renderer: { shadows: false, anisotropy: 1, antialias: true }, task: null, initialWorld: 'main', worlds: {
      main: {
        id: 'main', fall: parts.fall ?? 'gravity', gravity: parts.gravity ?? -981,
        environment: { background: '#000000', fog: null, skybox: parts.skybox ? { yaw: 0, ...parts.skybox } : null },
        lights: parts.lights ?? [], textures: parts.textures ?? {}, materials: parts.materials ?? {},
        primitives: parts.primitives, spawns: parts.spawns ?? { start: spawn(0, 0) }, zones: parts.zones ?? {},
      },
    },
  })
}

/** The solids of a compiled world for the partitioner. */
function solidsFor(ir: CompiledExperiment): Solid[] {
  return ir.world.primitives.filter(p => p.solid).map(({ id, shape, position: translation, rotation }): Solid => {
    if (shape.kind === 'box') return { id, halfExtents: shape.size.map(s => s / 2) as Vec3, translation, rotation }
    if (shape.kind === 'plane') throw new Error(`${id}: a plane has no collider`)
    const { radius } = shape
    return shape.kind === 'sphere'
      ? { id, shape: { kind: 'ball', radius }, translation, rotation: [0, 0, 0, 1] }
      : { id, shape: { kind: 'cylinder', radius, halfHeight: shape.height / 2 }, translation, rotation }
  })
}

export function manifestOf(ir: CompiledExperiment): ColliderManifest {
  const zones = Object.entries(ir.world.zones).map(([id, z]) => ({
    id: `zone:${id}`, zone: id, tags: [], enabled: true, sources: [id], translation: z.position,
    rotation: z.rotation, shape: { kind: 'cuboid' as const, halfExtents: z.size.map(s => s / 2) as Vec3 },
  }))
  return buildManifest(partition({ solids: solidsFor(ir), zones }), {
    rapierVersion: '0.14.0', motion: { gravity: ir.world.gravity, fall: ir.world.fall },
  })
}

/**
 * What compileExperiment() makes of a world, the pointers as they are in a file with these ids in this
 * order; `unused` names looks that the file has and nothing shows.
 */
export function compiled(
  parts: SceneParts, options: { unused?: { materials?: string[], textures?: string[] } } = {},
): WorldResult {
  const ir = scene(parts)
  const sources: Record<string, string> = {}
  ir.world.primitives.forEach((p, i) => { sources[`object:${p.id}`] = `/worlds/main/objects/${i}` })
  for (const id of Object.keys(ir.world.zones)) sources[`zone:${id}`] = `/worlds/main/zones/${id}`
  for (const id of Object.keys(ir.world.spawns)) sources[`spawn:${id}`] = `/worlds/main/spawns/${id}`
  for (const id of [...Object.keys(ir.world.materials), ...options.unused?.materials ?? []]) {
    sources[`material:${id}`] = `/worlds/main/materials/${id}`
  }
  for (const id of [...Object.keys(ir.world.textures), ...options.unused?.textures ?? []]) {
    sources[`texture:${id}`] = `/worlds/main/textures/${id}`
  }
  ir.world.lights.forEach((_, i) => { sources[`light:${i}`] = `/worlds/main/lights/${i}` })
  let manifest: ColliderManifest | null = null
  try {
    manifest = manifestOf(ir)
  } catch { /* a collider the partitioner refuses: the compiler reports it and gives no manifest */ }
  return { ir, manifest, sources, notes: [] }
}

/** A T-maze: a stem of `stem` cm from the start to the junction, two arms, walls all round. */
export function tMaze(
  options: { stem?: number, arm?: number, width?: number, fall?: FallMode, walls?: boolean } = {},
): SceneParts {
  const { stem = 100, arm = 100, width = 10, fall = 'none', walls = true } = options
  const w = width / 2, top = -stem - width // the arms' far side; the start is at the origin's end of the stem
  const list = [
    floor('stemFloor', [-w, -stem], [w, 0]), floor('armFloor', [-arm, top], [arm, -stem]),
    ...walls ? [
      wall('startWall', [-w - 1, 0.5], [w + 1, 0.5]),
      wall('stemLeft', [-w - 0.5, 0], [-w - 0.5, -stem]), wall('stemRight', [w + 0.5, -stem], [w + 0.5, 0]),
      wall('armLeftNear', [-w - 1, -stem + 0.5], [-arm, -stem + 0.5]),
      wall('armRightNear', [arm, -stem + 0.5], [w + 1, -stem + 0.5]),
      wall('armFar', [-arm - 1, top - 0.5], [arm + 1, top - 0.5]),
      wall('leftEnd', [-arm - 0.5, top], [-arm - 0.5, -stem]),
      wall('rightEnd', [arm + 0.5, -stem], [arm + 0.5, top]),
    ] : [],
  ]
  const goal = (x: number) => zone([x, 5, -stem - w], [20, 10, width])
  return {
    fall, primitives: list, spawns: { start: spawn(0, -5) },
    zones: { goalLeft: goal(-arm + 10), goalRight: goal(arm - 10) },
  }
}

/** A radial maze: a hub and `arms` arms, all walls at angles of their own. */
export function radialMaze(
  options: { arms?: number, length?: number, width?: number, hub?: number } = {},
): SceneParts {
  const { arms = 8, length = 60, width = 8, hub = 14 } = options
  const list: CompiledPrimitive[] = [cylinder('hubFloor', hub, 1, [0, -0.5, 0])]
  const zones: Record<string, CompiledZone> = {}
  // The walls of neighbouring arms meet where their inner faces cross
  const inner = (width / 2) / Math.tan(Math.PI / arms)
  for (let a = 0; a < arms; a++) {
    const degrees = (360 / arms) * a, t = degrees * RAD
    const out: Vec2 = [-Math.sin(t), -Math.cos(t)], side: Vec2 = [Math.cos(t), -Math.sin(t)]
    const at = (along: number, across: number): Vec2 =>
      [out[0] * along + side[0] * across, out[1] * along + side[1] * across]
    const [x, z] = at((hub - 2 + length) / 2, 0)
    list.push(box(`arm${a + 1}Floor`, [width, 1, length - hub + 2], [x, -0.5, z], { yaw: degrees }))
    list.push(wall(`arm${a + 1}Left`, at(inner, -width / 2 - 0.5), at(length, -width / 2 - 0.5)))
    list.push(wall(`arm${a + 1}Right`, at(length, width / 2 + 0.5), at(inner, width / 2 + 0.5)))
    list.push(wall(`arm${a + 1}End`, at(length + 0.5, -width / 2 - 1), at(length + 0.5, width / 2 + 1)))
    const goal = at(length - 6, 0)
    zones[`food${a + 1}`] = zone([goal[0], 5, goal[1]], [width, 10, 12], degrees)
  }
  return { fall: 'none', primitives: list, spawns: { start: spawn(0, 0) }, zones }
}

/**
 * A walled arena of 2 m with pillars, blocks, walls at any angle and cue panels, `count` objects in
 * all, and eight zones.
 */
export function crowdedArena(count: number, fall: FallMode = 'none'): SceneParts {
  const next = random(5), half = 100
  const upTo = (most: number) => most * next(), about = (width: number) => width * (next() - 0.5)
  const list = [floor('ground', [-half, -half], [half, half]), ...room('hall', [-half, -half], [half, half])]
  for (let i = 0; list.length < count; i++) {
    const x = about(1.9 * half), z = about(1.9 * half), look = { material: i % 2 ? 'stripes' : 'red' }
    if (Math.hypot(x, z) < 12) continue
    const size = (height: number): Vec3 => [2 + upTo(6), height, 2 + upTo(6)]
    if (i % 4 === 0) list.push(cylinder(`pillar${i}`, 1 + upTo(3), 8, [x, 4, z], look))
    else if (i % 4 === 1) list.push(wall(`wall${i}`, [x, z], [x + about(30), z + about(30)], look))
    else if (i % 4 === 2) list.push(box(`block${i}`, size(6), [x, 3, z], { yaw: upTo(90), ...look }))
    else list.push(plane(`panel${i}`, [6, 6], [-half + 0.1, 4, z], { yaw: 90, ...look }))
  }
  const zones = Array.from({ length: 8 }, (_, i): [string, CompiledZone] =>
    [`z${i}`, zone([70 * Math.cos(i), 5, 70 * Math.sin(i)], [15, 10, 15], 10 * i)])
  return {
    fall, primitives: list, zones: Object.fromEntries(zones),
    materials: { red: material({ color: '#aa2222' }), stripes: material({ texture: 'stripes' }) },
    textures: { stripes: { image: 'stripes.png', period: [10, 10], filter: 'trilinear' } },
  }
}

// What the tests of the bridge between v0 mazes and experiment files share (src/compat/v0/migrate.ts and
// exportV0.ts, plan item TS-10): the shipped mazes with their migrated files, the way through the
// compiler, and analytic membership in colliders for comparing collisions point by point.
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { migrateV0 } from '../../../src/compat/v0/index.ts'
import type { MigrationNote } from '../../../src/compat/v0/index.ts'
import { compileExperiment } from '../../../src/compiler/compileExperiment.ts'
import type { CompiledExperiment } from '../../../src/compiler/ir.ts'
import type { ExperimentFile, LengthUnit, World } from '../../../src/experiment/types.ts'
import type { ColliderManifest, Quat, SolidShape, Vec3 } from '../../../src/motion/manifest.ts'
import { REPO_ROOT, shippedMazes } from '../v0Reference/harness.ts'
import type { Maze } from '../v0Reference/harness.ts'

export const RAPIER_VERSION = '0.14.0'

/** The six v0 mazes in public/mazes; the experiment files next to them are not v0 mazes. */
export const mazes: Maze[] = shippedMazes()

/** Where a maze's migrated file is, from the repository root. */
export const experimentPath = (maze: Maze) => maze.file.replace(/\.json$/, '.experiment.json')

/** A file of the repository as text, with the line ends it is committed with. */
export const readText = (file: string) =>
  readFileSync(path.join(REPO_ROOT, file), 'utf8').replace(/\r\n/g, '\n')

/** The experiment file of a v0 maze, which must have no error note. */
export function migrated(config: unknown, units: LengthUnit = 'cm'): ExperimentFile {
  const { file, notes } = migrateV0(config, { units })
  if (!file) throw new Error(`not migrated: ${notes.map(note => `${note.pointer} ${note.message}`).join('; ')}`)
  return file
}

export const worldOf = (file: ExperimentFile): World => file.worlds[file.initialWorld]!

/** The compiled form and the collider manifest of an experiment file, which must have no error. */
export function compiled(file: ExperimentFile): { ir: CompiledExperiment, manifest: ColliderManifest } {
  const { ok, ir, manifest, diagnostics } = compileExperiment(file, { rapierVersion: RAPIER_VERSION })
  if (!ok || !ir || !manifest) throw new Error(`not compiled: ${JSON.stringify(diagnostics)}`)
  return { ir, manifest }
}

/** Every place a note is about. */
export const placesOf = (note: MigrationNote): string[] => [note.pointer, ...(note.related ?? [])]

/** The notes about a place, as 'severity: message'. */
export const notesAt = (notes: readonly MigrationNote[], at: string): string[] =>
  notes.filter(note => placesOf(note).includes(at)).map(({ severity, message }) => `${severity}: ${message}`)

/** What the migrator says about a place in a maze. */
export const said = (config: unknown, at: string): string[] =>
  notesAt(migrateV0(config, { units: 'cm' }).notes, at)

/** A maze with one object and no lights, for looking at one thing at a time. */
export const withObject = (object: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
  name: 'One object',
  lights: [],
  objects: [{ name: 'thing', geometry: { type: 'box' }, physics: { enabled: true, type: 'static' }, ...object }],
  ...extra
})

/** Deterministic pseudo-random numbers in [0, 1) (mulberry32). */
export function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---- collisions, in double precision ----

/** A shape that stands somewhere: a collider of a manifest, or one that v0.3 made. */
export interface Placed {
  shape: SolidShape
  translation: Vec3
  rotation: Quat
}

/** The vector v turned by the unit quaternion [x, y, z, w]. */
function rotate([qx, qy, qz, qw]: Quat, [vx, vy, vz]: Vec3): Vec3 {
  const tx = 2 * (qy * vz - qz * vy), ty = 2 * (qz * vx - qx * vz), tz = 2 * (qx * vy - qy * vx)
  return [
    vx + qw * tx + (qy * tz - qz * ty), vy + qw * ty + (qz * tx - qx * tz), vz + qw * tz + (qx * ty - qy * tx)
  ]
}

/** How far a point lies outside a shape along the shape's own directions; negative inside it. */
function outside(p: Vec3, { shape, translation, rotation: [x, y, z, w] }: Placed): number {
  const from: Vec3 = [p[0] - translation[0], p[1] - translation[1], p[2] - translation[2]]
  const [a, b, c] = w === 1 ? from : rotate([-x, -y, -z, w], from)
  switch (shape.kind) {
    case 'cuboid': {
      const [ha, hb, hc] = shape.halfExtents
      return Math.max(Math.abs(a) - ha, Math.abs(b) - hb, Math.abs(c) - hc)
    }
    case 'ball': return Math.hypot(a, b, c) - shape.radius
    case 'cylinder': return Math.max(Math.abs(b) - shape.halfHeight, Math.hypot(a, c) - shape.radius)
    default: throw new Error(`no membership test for a ${shape.kind}`)
  }
}

/** The box around a shape, 1 cm larger on every side. */
function around({ shape, translation, rotation }: Placed): Array<[number, number]> {
  const half: Vec3 = shape.kind === 'cuboid' ? shape.halfExtents
    : shape.kind === 'ball' ? [shape.radius, shape.radius, shape.radius]
      : shape.kind === 'cylinder' ? [shape.radius, shape.halfHeight, shape.radius] : [0, 0, 0]
  const corners = [-1, 1].flatMap(a => [-1, 1].flatMap(b => [-1, 1].map(c =>
    rotate(rotation, [a * half[0], b * half[1], c * half[2]]))))
  return [0, 1, 2].map(i => {
    const along = corners.map(corner => corner[i]! + translation[i]!)
    return [Math.min(...along) - 1, Math.max(...along) + 1]
  })
}

export interface Membership {
  /** Points compared: those further than 1e-6 from every surface. */
  compared: number
  /** How many of them lie inside a shape of the reference. */
  inside: number
  /** For each other set of shapes, the points that lie inside it but not the reference, or the reverse. */
  different: Vec3[][]
}

/**
 * Asks at `count` random points, half of them anywhere around the shapes and half close to one of them,
 * whether the point lies inside some shape of the reference, and inside some shape of each other set.
 */
export function compareMembership(reference: readonly Placed[], others: ReadonlyArray<readonly Placed[]>,
  count: number, seed: number): Membership {
  const next = random(seed)
  const boxes = [reference, ...others].flat().map(around)
  const all = [0, 1, 2].map((i): [number, number] =>
    [Math.min(...boxes.map(box => box[i]![0])), Math.max(...boxes.map(box => box[i]![1]))])
  const result: Membership = { compared: 0, inside: 0, different: others.map(() => []) }
  /** Whether a point is inside; null if it is on a surface. */
  const within = (p: Vec3, shapes: readonly Placed[]): boolean | null => {
    let inside = false
    for (const shape of shapes) {
      const depth = outside(p, shape)
      if (Math.abs(depth) < 1e-6) return null
      if (depth < 0) inside = true
    }
    return inside
  }
  for (let n = 0; n < count; n++) {
    const region = n % 2 ? all : boxes[Math.floor(next() * boxes.length)]!
    const p = region.map(([low, high]) => low + (high - low) * next()) as Vec3
    const expected = within(p, reference)
    const found = others.map(shapes => within(p, shapes))
    if (expected === null || found.includes(null)) continue
    result.compared++
    if (expected) result.inside++
    found.forEach((inside, k) => { if (inside !== expected) result.different[k]!.push(p) })
  }
  return result
}

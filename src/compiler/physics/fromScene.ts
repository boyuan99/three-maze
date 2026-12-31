// Bridge from a compiled world (../ir.ts, plan item TS-04) to the partitioner (plan item MOT-08): its
// solid shapes as partition()'s solids, its zones as the manifest's, and from both the collider
// manifest of the scene, as ./fromV0.ts makes them for v0 mazes.
//
// Every entry of the manifest names the object of the experiment file it came from (ADR-0001 R5.5):
// a solid has its object's id, and a zone is '<id>' in task events and 'zone:<id>' as an entry, which
// no collider can be called (ids hold no ':', ADR-0005 F4). Zones come sorted by id, by character
// code, since the order of the keys in a file must not change a hash (ADR-0005 F4, F9).
//
// partition() stops at the first solid it cannot build. partitionScene() finds them all and
// partitions the rest, so that the compiler can report every one of them at once.
import type { Id } from '../../experiment/types.ts'
import type { ColliderManifest, ManifestZone, Quat, Vec3 } from '../../motion/manifest.ts'
import type { CompiledPrimitive, CompiledWorld } from '../ir.ts'
import { buildManifest, manifestHash } from './manifest.ts'
import { isRound, MAX_EXTENT, partition, PartitionError, RISE, SIDE_REACH } from './partition.ts'
import type { BoxSolid, Partition, Solid } from './partition.ts'

/**
 * The most pieces the boxes of one world may be cut into (ADR-0001 R5.2 cuts at 40 units). A maze has
 * tens or hundreds of pieces; a file whose lengths are in mm but which says m has walls of millions,
 * which would take all memory instead of giving an error.
 */
export const MAX_PIECES = 10_000

const half = (size: Readonly<Vec3>): Vec3 => [size[0] / 2, size[1] / 2, size[2] / 2]

function solidOf({ id, shape, position, rotation }: CompiledPrimitive): Solid | null {
  const translation: Vec3 = [...position]
  switch (shape.kind) {
    case 'box':
      return { id, halfExtents: half(shape.size), translation, rotation: [...rotation] }
    case 'cylinder':
      return {
        id, shape: { kind: 'cylinder', halfHeight: shape.height / 2, radius: shape.radius },
        translation, rotation: [...rotation],
      }
    case 'sphere':
      // the same at any rotation, so none is written (as for v0 mazes, ./fromV0.ts)
      return { id, shape: { kind: 'ball', radius: shape.radius }, translation, rotation: [0, 0, 0, 1] }
    case 'plane':
      return null // no volume, never a collider
  }
}

/** The world's solid shapes for partition(), in the order of the primitives, each with its object's id. */
export function sceneSolids(world: CompiledWorld): Solid[] {
  const solids: Solid[] = []
  for (const primitive of world.primitives) {
    const solid = primitive.solid ? solidOf(primitive) : null
    if (solid) solids.push(solid)
  }
  return solids
}

/** The world's zones as manifest entries, sorted by id. */
export function sceneZones(world: CompiledWorld): ManifestZone[] {
  return Object.keys(world.zones).sort().map((id): ManifestZone => {
    const { position, size, rotation, edges } = world.zones[id]
    return {
      id: `zone:${id}`, zone: id, tags: [], shape: { kind: 'cuboid', halfExtents: half(size) },
      translation: [...position], rotation: [...rotation], enabled: true, sources: [id],
      ...(edges ? { edges: structuredClone(edges) } : {}),
    }
  })
}

/** An object that cannot become a collider. */
export interface Refusal {
  id: Id
  /** What is wrong with it, as the partitioner names it: 'rotation', 'shape.radius', 'halfExtents', ... */
  field: string
  /** The partitioner's sentence, with the numbers and the rule. */
  reason: string
  /** For a box refused because of MAX_PIECES: how many pieces it would take. */
  pieces?: number
}

export interface ScenePartition {
  /** The partition of the world without the refused objects. */
  parts: Partition
  /** The objects left out, in the order of the primitives. */
  refused: Refusal[]
}

/** Partitions the world's solids; those that cannot become colliders are left out and listed. */
export function partitionScene(world: CompiledWorld): ScenePartition {
  const solids = sceneSolids(world)
  const zones = sceneZones(world)
  const refused = new Map(overCut(solids).map(refusal => [refusal.id, refusal]))
  const kept = () => refused.size ? solids.filter(({ id }) => !refused.has(id)) : solids
  let parts: Partition | null = null
  try {
    parts = partition({ solids: kept(), zones })
  } catch (error) {
    if (!(error instanceof PartitionError)) throw error
    // Whether a solid can be built does not depend on the others, so each is tried alone
    for (const solid of kept()) {
      const refusal = refusalOf(solid)
      if (refusal) refused.set(refusal.id, refusal)
    }
  }
  return {
    parts: parts ?? partition({ solids: kept(), zones }),
    refused: solids.flatMap(({ id }) => refused.get(id) ?? []),
  }
}

/** Why partition() refuses a solid, or null if it takes it. */
function refusalOf(solid: Solid): Refusal | null {
  try {
    partition({ solids: [solid] })
    return null
  } catch (error) {
    if (!(error instanceof PartitionError)) throw error
    return {
      id: solid.id,
      field: error.path.replace(/^solids\[0\]\.?/, ''),
      reason: error.message.slice(error.path.length + 2),
    }
  }
}

// ---- how many pieces ----

/** Pieces a box is cut into where it is cut: ceil(extent / 40) per axis (./partition.ts). */
const piecesOf = (box: BoxSolid): number =>
  box.halfExtents.reduce((n, h) => n * Math.max(1, Math.ceil((2 * h) / MAX_EXTENT - 1e-9)), 1)

/** The boxes, in order, with which the world's pieces would pass MAX_PIECES. */
function overCut(solids: readonly Solid[]): Refusal[] {
  const boxes = solids.filter((s): s is BoxSolid => !isRound(s) && piecesOf(s) > 1)
  if (boxes.reduce((n, box) => n + piecesOf(box), 0) <= MAX_PIECES) return []
  const refused: Refusal[] = []
  let total = 0
  for (const box of boxes) {
    const pieces = piecesOf(box)
    if (isUncutFloor(box, solids)) continue
    if (total + pieces > MAX_PIECES) {
      refused.push({
        id: box.id,
        field: 'halfExtents',
        reason: `cut into ${pieces} pieces of at most ${MAX_EXTENT} units (ADR-0001 R5.2), it would take the `
          + `world over ${MAX_PIECES} of them`,
        pieces,
      })
    } else {
      total += pieces
    }
  }
  return refused
}

/** Half the extent of a solid along the world's axes; of a ball or cylinder, half of a cube around it. */
function reachOf(solid: Solid): Vec3 {
  if (isRound(solid)) {
    const r = solid.shape.radius + (solid.shape.kind === 'cylinder' ? solid.shape.halfHeight : 0)
    return [r, r, r]
  }
  const [x, y, z, w] = solid.rotation, [a, b, c] = solid.halfExtents
  const along = (p: number, q: number, r: number) => Math.abs(p) * a + Math.abs(q) * b + Math.abs(r) * c
  return [
    along(1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)),
    along(2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)),
    along(2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)),
  ]
}

/**
 * Whether a box is certainly a floor that partition() leaves whole (ADR-0001 R5.1): upright, with
 * nothing near it one could stand on that is lower by RISE. "Near" is judged by bounding boxes and the
 * top of a ball or cylinder taken as its middle, so a floor beside lower ground may count as cut
 * although it would not be; this is only asked where MAX_PIECES is at stake.
 */
function isUncutFloor(box: BoxSolid, solids: readonly Solid[]): boolean {
  const [x, y, z, w]: Quat = box.rotation
  const up = [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)].map(Math.abs)
  if (Math.max(...up) < 1 - 1e-12) return false
  const reach = reachOf(box)
  const top = box.translation[1] + reach[1]
  return solids.every(other => {
    if (other === box) return true
    const r = reachOf(other)
    const stand = other.translation[1] + (isRound(other) ? 0 : r[1])
    const gap = Math.max(
      Math.abs(other.translation[0] - box.translation[0]) - r[0] - reach[0],
      Math.abs(other.translation[2] - box.translation[2]) - r[2] - reach[2],
    )
    return stand > top - RISE + 1e-6 || gap > SIDE_REACH
  })
}

// ---- the manifest ----

export interface SceneManifest {
  manifest: ColliderManifest
  /** manifestHash(manifest) */
  hash: string
  /** What the partitioner did: splits, merged floors. */
  notes: string[]
}

/** The manifest of a partitioned world, with its motion settings (ADR-0001 R3, R4), validated. */
export function worldManifest(
  world: CompiledWorld, parts: Partition, options: { rapierVersion: string },
): ColliderManifest {
  return buildManifest(parts, {
    rapierVersion: options.rapierVersion, motion: { gravity: world.gravity, fall: world.fall },
  })
}

/**
 * The collider manifest of a compiled world: sceneSolids() and sceneZones(), partition() and
 * buildManifest() in turn. An object that cannot become a collider throws a PartitionError whose path
 * starts with its id; compileExperiment() reports such objects as diagnostics and marks them as not
 * solid, so the manifest of a world it returns can always be built.
 */
export function sceneManifest(world: CompiledWorld, options: { rapierVersion: string }): SceneManifest {
  const { parts, refused } = partitionScene(world)
  if (refused.length) {
    const [{ id, field, reason }] = refused
    throw new PartitionError(field ? `${id}.${field}` : id, reason)
  }
  const manifest = worldManifest(world, parts, options)
  return { manifest, hash: manifestHash(manifest), notes: parts.notes }
}

// The solids of a compiled world as the agent meets them (ADR-0001 R3-R5): what each covers in the
// floor plan between two heights, and which of them have a top it can stand on. The shapes are the
// compiled ones, before the partitioner splits and merges them (src/compiler/physics/partition.ts):
// that changes no surface, and a box in one piece keeps the name the author gave it.
import type { CompiledPrimitive, CompiledWorld, Quat, Vec2, Vec3 } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import { areaOf, boundsOf, hullOf } from './outline.ts'
import type { Bounds, Outline } from './outline.ts'

/** A face with n_y at or above this can be walked on (src/motion/mover.ts cos30; ADR-0001 R3, R4). */
const WALKABLE = Math.cos(Math.PI / 6) - 1e-6
/** How far from exactly upright or level an axis may be, as 1 - |cos|: rounding, not a tilt anyone means. */
const UPRIGHT = 1e-9
/** A cylinder that neither stands nor lies is taken as a prism with this many sides. */
const PRISM_SIDES = 32

/** A top the agent can stand on. */
export interface Surface {
  /** Its number among the surfaces of its world (solidsOf). */
  index: number
  solid: Solid
  /** Where the agent's axis can be over it. */
  outline: Outline
  bounds: Bounds
  /** Its height; for a rounded top, its highest point. */
  height: number
  /** A ball or a lying cylinder: how its height falls off from the middle. Null for a level top. */
  round: { x: number, z: number, ux: number, uz: number, centre: number, r: number } | null
}

export interface Solid {
  /** Its number among the solids of its world (solidsOf). */
  index: number
  id: Id
  primitive: CompiledPrimitive
  bottom: number
  top: number
  /** What it covers seen from above. */
  outline: Outline
  bounds: Bounds
  /** The outline is the same at every height: an upright box or cylinder. */
  upright: boolean
  /** The outline of the part between two heights, for a solid that is not upright. */
  part: (lo: number, hi: number) => Outline | null
  surface: Surface | null
}

/** The columns of a rotation matrix: where a primitive's own x, y and z axes point. */
export function axesOf([x, y, z, w]: Quat): [Vec3, Vec3, Vec3] {
  const s = 2 / (x * x + y * y + z * z + w * w)
  return [
    [1 - s * (y * y + z * z), s * (x * y + z * w), s * (x * z - y * w)],
    [s * (x * y - z * w), 1 - s * (x * x + z * z), s * (y * z + x * w)],
    [s * (x * z + y * w), s * (y * z - x * w), 1 - s * (x * x + y * y)],
  ]
}

const upright = (axis: Vec3) => Math.abs(axis[1]) >= 1 - UPRIGHT

/** The horizontal direction of an axis, as a unit vector in the plan. */
function heading(axis: Vec3): Vec2 {
  const length = Math.hypot(axis[0], axis[2])
  return [axis[0] / length, axis[2] / length]
}

/** The corners and edges of a box or of the prism that stands for a tilted cylinder. */
interface Frame {
  corners: Vec3[]
  edges: Array<[number, number]>
}

/** The point a solid has at the coordinates a, b, c along its own axes. */
const pointIn = (centre: Vec3, [u, v, w]: [Vec3, Vec3, Vec3], a: number, b: number, c: number): Vec3 => [
  centre[0] + a * u[0] + b * v[0] + c * w[0],
  centre[1] + a * u[1] + b * v[1] + c * w[1],
  centre[2] + a * u[2] + b * v[2] + c * w[2],
]

function boxFrame(centre: Vec3, axes: [Vec3, Vec3, Vec3], half: Vec3): Frame {
  const corners: Vec3[] = []
  const edges: Array<[number, number]> = []
  for (let i = 0; i < 8; i++) {
    const [a, b, c] = [0, 1, 2].map(axis => ((i >> axis) & 1 ? 1 : -1) * half[axis]!) as Vec3
    corners.push(pointIn(centre, axes, a, b, c))
    for (let axis = 0; axis < 3; axis++) if (!((i >> axis) & 1)) edges.push([i, i | (1 << axis)])
  }
  return { corners, edges }
}

function prismFrame(centre: Vec3, axes: [Vec3, Vec3, Vec3], radius: number, half: number): Frame {
  const corners: Vec3[] = []
  const edges: Array<[number, number]> = []
  const n = PRISM_SIDES
  for (let i = 0; i < n; i++) {
    const t = (2 * Math.PI * i) / n, c = radius * Math.cos(t), s = radius * Math.sin(t)
    corners.push(pointIn(centre, axes, c, -half, s), pointIn(centre, axes, c, half, s))
    const next = (i + 1) % n
    edges.push([2 * i, 2 * i + 1], [2 * i, 2 * next], [2 * i + 1, 2 * next + 1])
  }
  return { corners, edges }
}

/** What the part between two heights covers seen from above; null for none. */
function slice({ corners, edges }: Frame, lo: number, hi: number): Outline | null {
  const found: Vec2[] = []
  for (const [x, y, z] of corners) if (y >= lo && y <= hi) found.push([x, z])
  for (const [i, j] of edges) {
    const a = corners[i]!, b = corners[j]!
    for (const y of [lo, hi]) {
      if ((a[1] - y) * (b[1] - y) >= 0) continue
      const t = (y - a[1]) / (b[1] - a[1])
      found.push([a[0] + t * (b[0] - a[0]), a[2] + t * (b[2] - a[2])])
    }
  }
  const points = hullOf(found)
  return points.length >= 3 && areaOf(points) > 1e-9 ? { kind: 'polygon', points } : null
}

/** A shape as a solid, but for what solidOf() adds. */
type Parts = Pick<Solid, 'bottom' | 'top' | 'outline' | 'upright' | 'part'>
  & { surface: Pick<Surface, 'outline' | 'height' | 'round'> | null }

/** An upright box or cylinder: one outline at every height, and a level top. */
const standing = (outline: Outline, middle: number, half: number): Parts => ({
  bottom: middle - half, top: middle + half, outline, upright: true, part: () => null,
  surface: { outline, height: middle + half, round: null },
})

/** One that leans: another outline at every height, and no top. */
function leaning(frame: Frame, middle: number, half: number): Parts | null {
  const outline = slice(frame, -Infinity, Infinity)
  return outline && {
    bottom: middle - half, top: middle + half, outline, upright: false,
    part: (lo, hi) => slice(frame, lo, hi), surface: null,
  }
}

/** Half the width that a circle of radius r standing upright has between two heights; 0 for none. */
function halfWidth(middle: number, r: number, lo: number, hi: number): number {
  const off = Math.max(0, lo - middle, middle - hi)
  return off < r ? Math.sqrt(r * r - off * off) : 0
}

function partsOf({ shape, position: c, rotation }: CompiledPrimitive): Parts | null {
  if (shape.kind === 'plane') return null
  const [x, y, z] = c, axes = axesOf(rotation)
  if (shape.kind === 'box') {
    const half = shape.size.map(s => s / 2) as Vec3
    const up = axes.findIndex(upright)
    if (up < 0) {
      const halfHeight = axes.reduce((sum, axis, i) => sum + Math.abs(axis[1]) * half[i]!, 0)
      return leaning(boxFrame(c, axes, half), y, halfHeight)
    }
    const [i, j] = [0, 1, 2].filter(a => a !== up) as [number, number]
    const [ux, uz] = heading(axes[i]!)
    // The other side runs along +-(-uz, ux): either way round it is the same rectangle
    return standing({ kind: 'rect', x, z, ux, uz, hu: half[i]!, hv: half[j]! }, y, half[up]!)
  }
  const r = shape.radius
  // Walkable where the normal leans 30 degrees or less: on a cap of half the radius
  const cap = r * Math.sqrt(1 - WALKABLE * WALKABLE)
  const disc = (radius: number): Outline => ({ kind: 'disc', x, z, r: radius })
  if (shape.kind === 'sphere') {
    return {
      bottom: y - r, top: y + r, outline: disc(r), upright: false,
      part: (lo, hi) => {
        const w = halfWidth(y, r, lo, hi)
        return w > 0 ? disc(w) : null
      },
      surface: { outline: disc(cap), height: y + r, round: { x, z, ux: 0, uz: 0, centre: y, r } },
    }
  }
  const half = shape.height / 2, axis = axes[1]
  if (upright(axis)) return standing(disc(r), y, half)
  if (Math.abs(axis[1]) > UPRIGHT) {
    return leaning(prismFrame(c, axes, r, half), y, Math.abs(axis[1]) * half + r * Math.sqrt(1 - axis[1] * axis[1]))
  }
  const [ux, uz] = heading(axis)
  const strip = (hv: number): Outline => ({ kind: 'rect', x, z, ux, uz, hu: half, hv })
  return {
    bottom: y - r, top: y + r, outline: strip(r), upright: false,
    part: (lo, hi) => {
      const w = halfWidth(y, r, lo, hi)
      return w > 0 ? strip(w) : null
    },
    surface: { outline: strip(cap), height: y + r, round: { x, z, ux, uz, centre: y, r } },
  }
}

/** A primitive as a solid, whether or not it collides; null for a panel, which has no volume. */
export function solidOf(primitive: CompiledPrimitive): Solid | null {
  const parts = partsOf(primitive)
  if (!parts) return null
  const { surface } = parts, cached = new Map<number, { hi: number, outline: Outline | null }>()
  const solid: Solid = {
    ...parts, index: 0, id: primitive.id, primitive, bounds: boundsOf(parts.outline), surface: null,
    // The agent asks for the same few heights again and again: those of the floors
    part: (lo, hi) => {
      const key = Math.round(lo * 1e4)
      const known = cached.get(key)
      if (known && known.hi === hi) return known.outline
      const outline = parts.part(lo, hi)
      cached.set(key, { hi, outline })
      return outline
    },
  }
  if (surface) solid.surface = { ...surface, index: 0, solid, bounds: boundsOf(surface.outline) }
  return solid
}

/**
 * The solids of a world, in the order of its primitives, numbered with their surfaces. A tilted face the agent could
 * walk up is no surface here: the compiler rejects walkable ramps (TM401), so such a scene never runs.
 */
export function solidsOf(world: CompiledWorld): Solid[] {
  const solids = world.primitives.flatMap(primitive => primitive.solid ? solidOf(primitive) ?? [] : [])
  solids.forEach((solid, i) => { solid.index = i })
  solids.flatMap(solid => solid.surface ?? []).forEach((surface, i) => { surface.index = i })
  return solids
}

/** The height of a surface at a point over it. */
export function heightAt(surface: Surface, x: number, z: number): number {
  const round = surface.round
  if (!round) return surface.height
  const dx = x - round.x, dz = z - round.z, along = dx * round.ux + dz * round.uz
  const off = dx * dx + dz * dz - along * along // squared distance from the top line, or from the top point
  return round.centre + Math.sqrt(Math.max(0, round.r * round.r - off))
}

/** Its height where it ends: for a rounded top, that of the steepest place one can stand on. */
export const rimOf = ({ round, height }: Surface): number => (round ? round.centre + round.r * WALKABLE : height)

/** What a solid covers of the heights between `lo` and `hi`, or null for nothing. */
export const outlineBetween = (solid: Solid, lo: number, hi: number): Outline | null =>
  solid.top <= lo || solid.bottom >= hi ? null : solid.upright ? solid.outline : solid.part(lo, hi)

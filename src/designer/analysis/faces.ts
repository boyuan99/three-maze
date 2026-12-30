// Faces that lie in one plane (TM418) and shapes that lie in one place (TM419). Where two drawn faces
// share a plane, the depth buffer cannot tell which is in front, and the picture flickers between them
// from frame to frame: a stimulus nobody designed. The usual case is a cue panel put exactly on a
// wall. Reported is only what an animal could see: both faces drawn on that side, unlike in their look,
// overlapping by a real area, and in sight from somewhere the agent gets to. Corners where the ends
// of two like walls overlap, and wall tops above the eye, are left alone.
import type { CompiledMaterial, CompiledPrimitive, CompiledWorld, Vec2, Vec3 } from '../../compiler/ir.ts'
import { areaOf, clipPolygon, lengthRound } from './outline.ts'
import { axesOf } from './solids.ts'
import { REACHED } from './space.ts'
import type { Space } from './space.ts'

/** Two planes closer than this, cm, count as one. */
const SAME_PLANE = 0.001
/** The least overlap that counts: its area in cm² and its mean width in cm. */
const LEAST_AREA = 0.01
const LEAST_WIDTH = 0.02
/** Two shapes this close, cm, are in the same place. */
const SAME_PLACE = 1e-4
const CAP_CORNERS = 32
/** How many viewpoints are tried for one overlap, and how many are chosen from in all. */
const EYES = 16
const ALL_EYES = 400

const DEFAULT_MATERIAL: CompiledMaterial = {
  shading: 'unlit', color: '#ffffff', texture: null, opacity: 1, side: 'front',
  emissive: '#000000', roughness: 1, metalness: 0,
}

export const materialOf = (world: CompiledWorld, primitive: CompiledPrimitive): CompiledMaterial =>
  primitive.material !== null && Object.hasOwn(world.materials, primitive.material)
    ? world.materials[primitive.material]! : DEFAULT_MATERIAL

const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const along = (p: Vec3, d: Vec3, t: number): Vec3 => [p[0] + t * d[0], p[1] + t * d[1], p[2] + t * d[2]]
const times = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s]
const distanceOf = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])

interface Face {
  primitive: number
  normal: Vec3
  corners: Vec3[]
  /** Distance of its plane from the origin, along the normal. */
  offset: number
  centre: Vec3
  /** How far its corners are from the centre. */
  radius: number
}

/** The flat faces of a primitive that its material draws, each with the normal of the side that is drawn. */
function facesOf(primitive: CompiledPrimitive, index: number, material: CompiledMaterial): Face[] {
  if (material.opacity === 0) return []
  const { shape, position: c } = primitive, axes = axesOf(primitive.rotation)
  const faces: Face[] = []
  const add = (centre: Vec3, normal: Vec3, corners: Vec3[]) => {
    const offset = dot(centre, normal), radius = distanceOf(corners[0]!, centre)
    const face = { primitive: index, corners, centre, radius }
    if (material.side !== 'back') faces.push({ ...face, normal, offset })
    if (material.side !== 'front') faces.push({ ...face, normal: times(normal, -1), offset: -offset })
  }
  /** A rectangle by its middle, the directions of its sides and their lengths. */
  const rectangle = (centre: Vec3, u: Vec3, v: Vec3, width: number, height: number): Vec3[] => {
    const [left, right] = [along(centre, u, -width / 2), along(centre, u, width / 2)], h = height / 2
    return [along(left, v, -h), along(right, v, -h), along(right, v, h), along(left, v, h)]
  }
  if (shape.kind === 'box') {
    for (let a = 0; a < 3; a++) {
      const b = (a + 1) % 3, d = (a + 2) % 3
      for (const sign of [-1, 1]) {
        const normal = times(axes[a]!, sign), centre = along(c, normal, shape.size[a]! / 2)
        add(centre, normal, rectangle(centre, axes[b]!, axes[d]!, shape.size[b]!, shape.size[d]!))
      }
    }
  } else if (shape.kind === 'plane') {
    add(c, axes[2], rectangle(c, axes[0], axes[1], shape.size[0], shape.size[1]))
  } else if (shape.kind === 'cylinder') {
    for (const sign of [-1, 1]) {
      const normal = times(axes[1], sign), centre = along(c, normal, shape.height / 2)
      add(centre, normal, Array.from({ length: CAP_CORNERS }, (_, i) => {
        const t = (2 * Math.PI * i) / CAP_CORNERS
        return along(along(centre, axes[0], shape.radius * Math.cos(t)), axes[2], shape.radius * Math.sin(t))
      }))
    }
  }
  return faces
}

/** Whether nobody could tell which of two faces is drawn: one plain colour, lit in the same way. */
const alike = (a: CompiledMaterial, b: CompiledMaterial): boolean =>
  a.texture === null && b.texture === null && a.shading === b.shading && a.color === b.color
  && a.opacity === b.opacity && a.emissive === b.emissive
  && a.roughness === b.roughness && a.metalness === b.metalness

export interface Overlap {
  /** Indices of the two primitives; the later one first. */
  primitives: [number, number]
  /** cm². */
  area: number
  /** The normal of the plane, towards who sees it. */
  normal: Vec3
}

/**
 * The pairs of primitives with flickering faces; `skip` names pairs not to look at (duplicates), by
 * their two indices in order. Without a space, or if the agent gets nowhere in it, every overlap counts
 * as seen.
 */
export function flickeringFaces(world: CompiledWorld, space: Space | null, skip: ReadonlySet<string>): Overlap[] {
  const materials = world.primitives.map(p => materialOf(world, p))
  const eyes = space ? eyesIn(space) : []
  // Tops above the eye and undersides below it are most of what lies in one plane, and out of sight
  const highest = eyes.reduce((most, eye) => Math.max(most, eye[1]), eyes.length ? -Infinity : Infinity)
  const lowest = eyes.reduce((least, eye) => Math.min(least, eye[1]), eyes.length ? Infinity : -Infinity)
  const inSight = ({ normal, centre }: Face) =>
    normal[1] > 0.999 ? centre[1] < highest : normal[1] < -0.999 ? centre[1] > lowest : true
  const faces = world.primitives.flatMap((p, i) => facesOf(p, i, materials[i]!)).filter(inSight)
    .sort((a, b) => a.offset - b.offset)
  const found = new Map<string, Overlap>()
  for (let i = 0; i < faces.length; i++) {
    const a = faces[i]!
    for (let j = i + 1; j < faces.length && faces[j]!.offset - a.offset <= SAME_PLANE; j++) {
      const b = faces[j]!
      if (a.primitive === b.primitive || dot(a.normal, b.normal) < 1 - 1e-9) continue
      if (distanceOf(a.centre, b.centre) > a.radius + b.radius) continue
      if (alike(materials[a.primitive]!, materials[b.primitive]!)) continue
      const later = Math.max(a.primitive, b.primitive), earlier = Math.min(a.primitive, b.primitive)
      const key = `${earlier} ${later}`
      if (skip.has(key)) continue
      const patch = overlapOf(a, b)
      if (!patch || (found.get(key)?.area ?? 0) >= patch.area) continue
      if (eyes.length && !isSeen(world, materials, patch.points, a.normal, eyes)) continue
      found.set(key, { primitives: [later, earlier], area: patch.area, normal: a.normal })
    }
  }
  return [...found.values()]
    .sort(({ primitives: [a, c] }, { primitives: [b, d] }) => a - b || c - d)
}

/** Where two faces of one plane overlap, if by a real area: its corners and its size. */
function overlapOf(a: Face, b: Face): { points: Vec3[], area: number } | null {
  const [o, p, , q] = a.corners as [Vec3, Vec3, Vec3, Vec3]
  const unit = (from: Vec3, to: Vec3): Vec3 => {
    const d = along(to, from, -1), length = Math.hypot(...d)
    return [d[0] / length, d[1] / length, d[2] / length]
  }
  const u = unit(o, p)
  // At right angles to u in the plane, whatever polygon the face is
  let v = unit(o, q)
  const lean = dot(u, v)
  v = unit([0, 0, 0], along(v, u, -lean))
  const flat = (face: Face): Vec2[] => {
    const points = face.corners.map((c): Vec2 => [dot(c, u), dot(c, v)])
    return areaOf(points) < 0 ? points.reverse() : points
  }
  const part = clipPolygon(flat(a), flat(b)), area = part.length < 3 ? 0 : areaOf(part)
  if (area < LEAST_AREA) return null
  if ((2 * area) / lengthRound(part) < LEAST_WIDTH) return null
  // Back into the world: the plane's own height along the normal, and the two coordinates in it
  const foot = times(a.normal, a.offset)
  return { area, points: part.map(([x, y]) => along(along(foot, u, x), v, y)) }
}

/** Places the agent's eye can be, spread over everything it gets to. */
function eyesIn(space: Space): Vec3[] {
  const places = space.placesOf(REACHED), every = Math.max(1, Math.ceil(places.length / ALL_EYES))
  return places.filter((_, i) => i % every === 0).map((p): Vec3 => {
    const { x, z } = space.pointOf(p)
    return [x, space.heightOf(p) + space.rig.eyeHeight, z]
  })
}

/** Whether a patch of a plane is in sight from one of the nearest viewpoints in front of it. */
function isSeen(
  world: CompiledWorld, materials: CompiledMaterial[], points: Vec3[], normal: Vec3, eyes: Vec3[],
): boolean {
  const n = points.length
  const middle = points.reduce((sum, p) => along(sum, p, 1 / n), [0, 0, 0] as Vec3)
  const spots = [middle, points[0]!, points[Math.floor(n / 2)]!].map((p, i) => {
    const inwards = i === 0 ? p : along(along(p, p, -0.3), middle, 0.3) // 30 % of the way in from a corner
    return along(inwards, normal, 0.002)
  })
  const near = eyes.filter(eye => dot(along(eye, middle, -1), normal) > 0.01)
    .map(eye => ({ eye, distance: distanceOf(eye, middle) }))
    .sort((a, b) => a.distance - b.distance).slice(0, EYES)
  return near.some(({ eye }) => spots.some(spot =>
    !world.primitives.some((p, i) => materials[i]!.opacity >= 1 && hides(p, eye, spot))))
}

/** Whether a segment enters a shape; one that begins inside, as in a sky dome, is not stopped by it. */
function hides({ shape, position: c, rotation }: CompiledPrimitive, from: Vec3, to: Vec3): boolean {
  if (shape.kind === 'plane') return false
  const a = along(from, c, -1), d = along(to, from, -1)
  if (shape.kind === 'sphere') {
    const t = Math.max(0, Math.min(1, -dot(a, d) / dot(d, d)))
    return Math.hypot(...along(a, d, t)) < shape.radius && Math.hypot(...a) > shape.radius
  }
  const axes = axesOf(rotation)
  let t0 = 0, t1 = 1
  const slab = (axis: Vec3, half: number): boolean => { // cuts the segment to |axis . p| < half
    const p = dot(a, axis), v = dot(d, axis)
    if (Math.abs(v) < 1e-12) return Math.abs(p) < half
    const s = (-half - p) / v, e = (half - p) / v
    t0 = Math.max(t0, Math.min(s, e))
    t1 = Math.min(t1, Math.max(s, e))
    return t0 < t1
  }
  if (shape.kind === 'box') return axes.every((axis, i) => slab(axis, shape.size[i]! / 2)) && t0 > 0
  if (!slab(axes[1], shape.height / 2)) return false
  const px = dot(a, axes[0]), pz = dot(a, axes[2]), vx = dot(d, axes[0]), vz = dot(d, axes[2])
  const v2 = vx * vx + vz * vz, t = v2 > 1e-12 ? Math.max(t0, Math.min(t1, -(px * vx + pz * vz) / v2)) : t0
  return Math.hypot(px + t * vx, pz + t * vz) < shape.radius
}

const close = (x: number, y: number) => Math.abs(x - y) <= SAME_PLACE
const isSamePoint = (p: Vec3, q: Vec3) => close(p[0], q[0]) && close(p[1], q[1]) && close(p[2], q[2])

/** The pairs of primitives that are the same shape in the same place, the later one first. */
export function identicalShapes(world: CompiledWorld): Array<[number, number]> {
  const pairs: Array<[number, number]> = []
  const twice = new Set<number>()
  const list = world.primitives
  for (let i = 0; i < list.length; i++) {
    if (twice.has(i)) continue
    for (let j = i + 1; j < list.length; j++) {
      const p = list[i]!, q = list[j]!
      if (!isSamePoint(p.position, q.position) || twice.has(j) || !sameShape(p, q)) continue
      twice.add(j)
      pairs.push([j, i])
    }
  }
  return pairs
}

function sameShape(p: CompiledPrimitive, q: CompiledPrimitive): boolean {
  const a = p.shape, b = q.shape
  if (a.kind === 'sphere') return b.kind === 'sphere' && close(a.radius, b.radius)
  if (a.kind === 'cylinder') {
    return b.kind === 'cylinder' && close(a.radius, b.radius) && close(a.height, b.height)
      && Math.abs(dot(axesOf(p.rotation)[1], axesOf(q.rotation)[1])) > 1 - 1e-9
  }
  if (a.kind !== b.kind) return false
  // Boxes and panels by their corners, so that a box turned by 180 degrees is found too
  const corners = (r: CompiledPrimitive) => facesOf(r, 0, DEFAULT_MATERIAL).flatMap(face => face.corners)
  const ours = corners(p), theirs = corners(q)
  return ours.every(corner => theirs.some(other => isSamePoint(corner, other)))
    && (a.kind === 'box' || dot(axesOf(p.rotation)[2], axesOf(q.rotation)[2]) > 0)
}

// Where things of the experiment file stand in the world, and how moving, turning, stretching and
// mirroring them in the world changes the numbers in the file. The designer's commands
// (./commands.ts) and handles work in world cm; the file has its own length unit and nested groups.
//
// This is editing arithmetic only: what the scene really is, the compiler says
// (src/compiler/compileExperiment.ts). Results are rounded to 1e-6 units (tidy), so a wall dragged by
// 0.1 ten times stands at 1, and turns by quarter turns are exact, because the collider partitioner
// calls a box upright only within 1e-6 degrees (src/compiler/physics/partition.ts).
import { fromCm, toCm } from '../../compiler/units.ts'
import type { GroupNode, LengthUnit, Light, SceneNode, Spawn, Vec2, Vec3, WallNode, Zone } from '../../experiment/types.ts'
import { tidy } from '../../ui/numbers.ts'
import { freeSide, heldAt, mirroredEdges } from './edges.ts'

/** A rotation matrix, row-major: column i is local axis i in the parent's frame. */
export type Matrix3 = [number, number, number, number, number, number, number, number, number]

export const IDENTITY: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1]

const RAD = Math.PI / 180

/** Cosine and sine of an angle in degrees, exact at quarter turns. */
export function cosSin(degrees: number): [number, number] {
  const turns = degrees / 90
  if (Number.isInteger(turns)) {
    const quarter = ((turns % 4) + 4) % 4
    return [[1, 0], [0, 1], [-1, 0], [0, -1]][quarter] as [number, number]
  }
  return [Math.cos(degrees * RAD), Math.sin(degrees * RAD)]
}

export function multiply(a: Matrix3, b: Matrix3): Matrix3 {
  const out = [] as unknown as Matrix3
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) {
      out[3 * r + c] = a[3 * r]! * b[c]! + a[3 * r + 1]! * b[3 + c]! + a[3 * r + 2]! * b[6 + c]!
    }
  }
  return out
}

export const transpose = (m: Matrix3): Matrix3 => [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]]

export const turn = (m: Matrix3, [x, y, z]: Readonly<Vec3>): Vec3 => [
  m[0] * x + m[1] * y + m[2] * z,
  m[3] * x + m[4] * y + m[5] * z,
  m[6] * x + m[7] * y + m[8] * z,
]

/** Rotation about +Y; positive turns -Z toward -X (ADR-0005 F3). */
export function yawMatrix(degrees: number): Matrix3 {
  const [c, s] = cosSin(degrees)
  return [c, 0, s, 0, 1, 0, -s, 0, c]
}

/** Euler angles in degrees, three.js's order XYZ: Rx * Ry * Rz. */
export function eulerMatrix([x, y, z]: Readonly<Vec3>): Matrix3 {
  const [cx, sx] = cosSin(x)
  const [cz, sz] = cosSin(z)
  const rx: Matrix3 = [1, 0, 0, 0, cx, -sx, 0, sx, cx]
  const rz: Matrix3 = [cz, -sz, 0, sz, cz, 0, 0, 0, 1]
  return multiply(multiply(rx, yawMatrix(y)), rz)
}

/** The Euler angles (degrees, order XYZ) of a rotation matrix. */
export function matrixEuler(m: Matrix3): Vec3 {
  const y = Math.asin(Math.max(-1, Math.min(1, m[2])))
  const level = Math.abs(m[2]) < 0.9999999
  const x = level ? Math.atan2(-m[5], m[8]) : Math.atan2(m[7], m[4])
  const z = level ? Math.atan2(-m[1], m[0]) : 0
  return [x, y, z].map(angle => tidy(angle / RAD)) as Vec3
}

/** An angle in (-180, 180]. */
export function wrapDegrees(degrees: number): number {
  const wrapped = tidy(degrees - 360 * Math.ceil((degrees - 180) / 360))
  return wrapped === -180 ? 180 : wrapped
}

type Placed = { position?: Vec3, yaw?: number, rotation?: Vec3 }

export const nodeMatrix = (node: Placed): Matrix3 =>
  node.rotation ? eulerMatrix(node.rotation) : node.yaw ? yawMatrix(node.yaw) : IDENTITY

/** Writes a rotation in its shortest form: nothing, `yaw`, or `rotation`. */
export function setMatrix(node: Placed, m: Matrix3): void {
  delete node.yaw
  delete node.rotation
  if (Math.abs(m[4] - 1) < 1e-12) {
    const yaw = wrapDegrees(Math.atan2(m[2], m[0]) / RAD)
    if (yaw !== 0) node.yaw = yaw
  } else {
    node.rotation = matrixEuler(m)
  }
}

/** A frame in the world: origin in cm, rotation. */
export interface Frame {
  origin: Vec3
  matrix: Matrix3
}

export const WORLD_FRAME: Frame = { origin: [0, 0, 0], matrix: IDENTITY }

/** A length in cm, written in the file's unit. */
const written = (cm: number, unit: LengthUnit): number => tidy(fromCm(cm, unit))
/** A point in cm, written in the file's unit. */
export const filePoint = ([x, y, z]: Readonly<Vec3>, unit: LengthUnit): Vec3 => [written(x, unit), written(y, unit), written(z, unit)]
/** The same on the floor plan. */
export const planPoint = (x: number, z: number, unit: LengthUnit): Vec2 => [written(x, unit), written(z, unit)]
/** A point of the file in cm. */
export const worldPoint = (p: Readonly<Vec3> | undefined, unit: LengthUnit): Vec3 =>
  p ? [toCm(p[0], unit), toCm(p[1], unit), toCm(p[2], unit)] : [0, 0, 0]

export const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
export const subtract = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]

/** A frame within another one. */
const inside = (frame: Frame, origin: Vec3, matrix: Matrix3): Frame =>
  ({ origin: add(frame.origin, turn(frame.matrix, origin)), matrix: multiply(frame.matrix, matrix) })

/** Where a node stands in the world and how it is turned, given the frame of the groups it is in. */
const nodeFrame = (node: Placed, frame: Frame, unit: LengthUnit): Frame => inside(frame, worldPoint(node.position, unit), nodeMatrix(node))

/** The frame the children of a chain of groups stand in. */
export const groupFrame = (ancestors: readonly GroupNode[], unit: LengthUnit): Frame =>
  ancestors.reduce((frame, group) => nodeFrame(group, frame, unit), WORLD_FRAME)

/** A point of the world in a frame, and a point of a frame in the world. */
export const frameLocal = (frame: Frame, point: Readonly<Vec3>): Vec3 => turn(transpose(frame.matrix), subtract(point, frame.origin))
export const frameWorld = (frame: Frame, point: Readonly<Vec3>): Vec3 => add(frame.origin, turn(frame.matrix, point))

/** Where an end of a wall stands in the world, cm: in the middle of its thickness, at its lower edge. */
export function wallEnd(wall: WallNode, end: 'from' | 'to', frame: Frame, unit: LengthUnit): Vec3 {
  const [x, z] = wall[end]
  return frameWorld(frame, worldPoint([x, wall.base ?? 0, z], unit))
}

/** A wall is 1 cm thick in every unit, unless the file says otherwise. */
export const thicknessOf = ({ thickness }: WallNode, unit: LengthUnit): number => thickness === undefined ? 1 : toCm(thickness, unit)

/** The box around a shape in its own axes: centre and rotation in the world, full extents in cm. */
export interface OrientedBox {
  center: Vec3
  matrix: Matrix3
  size: Vec3
  /** What fills it if that is round; a cylinder stands along its y axis. */
  round?: 'ball' | 'cylinder'
}

/** The box of a wall: its own +x runs along it, from -> to. */
function wallBox(wall: WallNode, frame: Frame, unit: LengthUnit): OrientedBox {
  const [x0, z0] = [toCm(wall.from[0], unit), toCm(wall.from[1], unit)]
  const [x1, z1] = [toCm(wall.to[0], unit), toCm(wall.to[1], unit)]
  const height = toCm(wall.height, unit)
  const base = toCm(wall.base ?? 0, unit)
  const length = Math.hypot(x1 - x0, z1 - z0)
  const c = length ? (x1 - x0) / length : 1
  const s = length ? -(z1 - z0) / length : 0
  const { origin, matrix } = inside(frame, [(x0 + x1) / 2, base + height / 2, (z0 + z1) / 2], [c, 0, s, 0, 1, 0, -s, 0, c])
  return { center: origin, matrix, size: [length, height, thicknessOf(wall, unit)] }
}

/** The oriented box of a shape node, given the frame of the groups it is in; null for a group. */
export function shapeBox(node: SceneNode, frame: Frame, unit: LengthUnit): OrientedBox | null {
  if (node.type === 'group') return null
  if (node.type === 'wall') return wallBox(node, frame, unit)
  const { origin: center, matrix } = nodeFrame(node, frame, unit)
  switch (node.type) {
    case 'box': return { center, matrix, size: worldPoint(node.size, unit) }
    case 'plane': return { center, matrix, size: [toCm(node.size[0], unit), toCm(node.size[1], unit), 0] }
    case 'sphere': {
      const across = 2 * toCm(node.radius, unit)
      return { center, matrix, size: [across, across, across], round: 'ball' }
    }
    case 'cylinder': {
      const across = 2 * toCm(node.radius, unit)
      return { center, matrix, size: [across, toCm(node.height, unit), across], round: 'cylinder' }
    }
  }
}

export function zoneBox(zone: Zone, unit: LengthUnit): OrientedBox {
  return { center: worldPoint(zone.position, unit), matrix: yawMatrix(zone.yaw ?? 0), size: worldPoint(zone.size, unit) }
}

/** An axis-aligned box in the world, cm. */
export interface Bounds {
  min: Vec3
  max: Vec3
}

/** The bounds of a point. */
export const pointBounds = (p: Vec3): Bounds => ({ min: p, max: [...p] })
export const boundsCenter = (b: Bounds): Vec3 => [0, 1, 2].map(i => (b.min[i]! + b.max[i]!) / 2) as Vec3
export const boundsSize = (b: Bounds): Vec3 => subtract(b.max, b.min)

export function mergeBounds(list: Iterable<Bounds | null>): Bounds | null {
  let all: Bounds | null = null
  for (const b of list) {
    if (!b) continue
    all = all
      ? { min: all.min.map((v, i) => Math.min(v, b.min[i]!)) as Vec3, max: all.max.map((v, i) => Math.max(v, b.max[i]!)) as Vec3 }
      : { min: [...b.min], max: [...b.max] }
  }
  return all
}

/** The world bounds of an oriented box, or of the round thing in it. */
export function boxBounds({ center, matrix, size, round }: OrientedBox): Bounds {
  const half = [0, 1, 2].map((i) => {
    const [x, y, z] = size.map((extent, k) => Math.abs(matrix[3 * i + k]!) * extent) as Vec3
    return (round === 'ball' ? size[0] : y + (round ? Math.hypot(x, z) : x + z)) / 2
  }) as Vec3
  return { min: subtract(center, half), max: add(center, half) }
}

/** World bounds of a node with everything in it; null for an empty group. */
export function nodeBounds(node: SceneNode, frame: Frame, unit: LengthUnit): Bounds | null {
  if (node.type !== 'group') return boxBounds(shapeBox(node, frame, unit)!)
  const own = nodeFrame(node, frame, unit)
  return mergeBounds(node.children.map(child => nodeBounds(child, own, unit)))
}

// ---- changes ----

/** A rigid motion of the world: p -> matrix * (p - pivot) + pivot + offset. */
export interface Motion {
  matrix: Matrix3
  pivot: Vec3
  offset: Vec3
}

export const moveBy = (offset: Readonly<Vec3>): Motion => ({ matrix: IDENTITY, pivot: [0, 0, 0], offset: [...offset] })
export const turnAbout = (pivot: Readonly<Vec3>, degrees: number): Motion =>
  ({ matrix: yawMatrix(degrees), pivot: [...pivot], offset: [0, 0, 0] })

/** What a node goes through that leaves one frame for another and stays where it is in the world: to^-1 * from. */
export const changeFrame = (from: Frame, to: Frame): Motion =>
  ({ matrix: multiply(transpose(to.matrix), from.matrix), pivot: [0, 0, 0], offset: frameLocal(to, from.origin) })

const movePoint = (motion: Motion, p: Readonly<Vec3>): Vec3 =>
  add(add(turn(motion.matrix, subtract(p, motion.pivot)), motion.pivot), motion.offset)

/** A point of the file after a motion of the world. */
const moved = (p: Readonly<Vec3> | undefined, unit: LengthUnit, motion: Motion): Vec3 => filePoint(movePoint(motion, worldPoint(p, unit)), unit)

/** Writes a number whose default is 0, which is left out. */
function setNumber<K extends 'base' | 'yaw' | 'heading'>(target: { [key in K]?: number }, key: K, value: number): void {
  if (value === 0) delete target[key]
  else target[key] = value
}

/** Moves the ends of a wall in the world; gives the height at which its lower edge is then, cm in its frame. */
function moveWallEnds(wall: WallNode, frame: Frame, unit: LengthUnit, motion: Motion): number {
  const [from, to] = (['from', 'to'] as const).map(end => frameLocal(frame, movePoint(motion, wallEnd(wall, end, frame, unit)))) as [Vec3, Vec3]
  wall.from = planPoint(from[0], from[2], unit)
  wall.to = planPoint(to[0], to[2], unit)
  return from[1]
}

/** Moves a node by a motion of the world. A wall stays upright, so only turns about +Y reach one. */
export function moveNode(node: SceneNode, frame: Frame, unit: LengthUnit, motion: Motion): void {
  if (node.type === 'wall') {
    setNumber(node, 'base', written(moveWallEnds(node, frame, unit, motion), unit))
    return
  }
  const position = filePoint(frameLocal(frame, movePoint(motion, frameWorld(frame, worldPoint(node.position, unit)))), unit)
  // A group without a place of its own is not given one for staying where it is
  if (node.position || position.some(v => v !== 0)) node.position = position
  if (motion.matrix !== IDENTITY) {
    // In the parent's frame the turn is F^-1 M F, before the node's own rotation
    const local = multiply(multiply(transpose(frame.matrix), motion.matrix), frame.matrix)
    setMatrix(node, multiply(local, nodeMatrix(node)))
  }
}

const yawOf = (m: Matrix3): number => Math.atan2(m[2], m[0]) / RAD

/** A zone of which a setting holds a side slides along the other axes only (./edges.ts). One that is turned cannot be held: the checks say so. */
export function moveZone(zone: Zone, unit: LengthUnit, motion: Motion): void {
  const place = moved(zone.position, unit, motion)
  zone.position = motion.matrix === IDENTITY ? heldAt(zone, place) : place
  setNumber(zone, 'yaw', wrapDegrees((zone.yaw ?? 0) + yawOf(motion.matrix)))
}

export function moveSpawn(spawn: Spawn, unit: LengthUnit, motion: Motion): void {
  spawn.position = moved(spawn.position, unit, motion)
  setNumber(spawn, 'heading', wrapDegrees((spawn.heading ?? 0) + yawOf(motion.matrix)))
}

export function moveLight(light: Light, unit: LengthUnit, motion: Motion): void {
  if (light.type === 'ambient') return
  light.position = moved(light.position, unit, motion)
  if (light.type === 'directional' && light.target) light.target = moved(light.target, unit, motion)
}

export type MirrorAxis = 'x' | 'z'

/** What a point goes through that is mirrored in the vertical plane x = 0 or z = 0 of the world. */
const MIRRORS: Readonly<Record<MirrorAxis, Motion>> = {
  x: { matrix: [-1, 0, 0, 0, 1, 0, 0, 0, 1], pivot: [0, 0, 0], offset: [0, 0, 0] },
  z: { matrix: [1, 0, 0, 0, 1, 0, 0, 0, -1], pivot: [0, 0, 0], offset: [0, 0, 0] },
}

export function mirrorNode(node: SceneNode, frame: Frame, unit: LengthUnit, axis: MirrorAxis): void {
  if (node.type === 'wall') {
    moveWallEnds(node, frame, unit, MIRRORS[axis])
    return
  }
  const own = nodeFrame(node, frame, unit)
  if (node.type === 'group') {
    // Its children are mirrored where they stand; the group itself keeps its place and rotation
    for (const child of node.children) mirrorNode(child, own, unit, axis)
    return
  }
  node.position = filePoint(frameLocal(frame, movePoint(MIRRORS[axis], own.origin)), unit)
  // M R M is the mirrored rotation of a symmetric body; a panel mirrored in z faces the other way
  const { matrix } = MIRRORS[axis]
  let turned = multiply(multiply(matrix, own.matrix), matrix)
  if (node.type === 'plane' && axis === 'z') turned = multiply(turned, yawMatrix(180))
  setMatrix(node, multiply(transpose(frame.matrix), turned))
}

export function mirrorZone(zone: Zone, unit: LengthUnit, axis: MirrorAxis): void {
  zone.position = moved(zone.position, unit, MIRRORS[axis])
  if (zone.yaw !== undefined) zone.yaw = wrapDegrees(-zone.yaw)
  if (zone.edges) zone.edges = mirroredEdges(zone.edges, axis)
}

export function mirrorSpawn(spawn: Spawn, unit: LengthUnit, axis: MirrorAxis): void {
  spawn.position = moved(spawn.position, unit, MIRRORS[axis])
  const heading = spawn.heading ?? 0
  setNumber(spawn, 'heading', wrapDegrees(axis === 'x' ? -heading : 180 - heading))
}

export function mirrorLight(light: Light, unit: LengthUnit, axis: MirrorAxis): void {
  if (light.type === 'ambient') return
  light.position = moved(light.position, unit, MIRRORS[axis])
  if (light.type === 'directional') light.target = moved(light.target, unit, MIRRORS[axis])
}

/** The smallest extent a handle leaves, cm. */
export const MIN_EXTENT = 0.1

/** A wall is stretched by its ends, by its height and base, or by its thickness. */
function stretchWall(wall: WallNode, unit: LengthUnit, axis: 0 | 1 | 2, side: -1 | 0 | 1, wanted: number): void {
  const { center, matrix, size: [length, height, thickness] } = wallBox(wall, WORLD_FRAME, unit)
  if (axis === 1) {
    wall.height = written(wanted, unit)
    setNumber(wall, 'base', written(toCm(wall.base ?? 0, unit) + (height - wanted) * (1 - side) / 2, unit))
    return
  }
  const shift = side * (wanted - (axis === 0 ? length : thickness)) / 2
  const [x, , z] = add(center, turn(matrix, axis === 0 ? [1, 0, 0] : [0, 0, 1]).map(v => v * shift) as Vec3)
  const [dx, , dz] = turn(matrix, [(axis === 0 ? wanted : length) / 2, 0, 0])
  if (axis === 2) wall.thickness = written(wanted, unit)
  wall.from = planPoint(x - dx, z - dz, unit)
  wall.to = planPoint(x + dx, z + dz, unit)
}

/**
 * Stretches a shape or a zone along one of its own axes (0 x, 1 y, 2 z) to `extent` cm, keeping the
 * face opposite to `side` where it is; side 0 keeps the centre. Round shapes keep their centre on
 * the axes of their radius. False for something that has no such extent (a panel's depth), and for the side of a zone
 * that a setting holds; what the other side has is then all that changes.
 */
export function stretch(target: SceneNode | Zone, unit: LengthUnit, axis: 0 | 1 | 2, asked: -1 | 0 | 1, extent: number): boolean {
  const wanted = Math.max(MIN_EXTENT, extent), side = 'edges' in target ? freeSide(target, axis, asked) : asked
  if (side === null) return false
  if ('from' in target) {
    stretchWall(target, unit, axis, side, wanted)
    return true
  }
  if ('children' in target) return false
  let before: number
  if ('size' in target) {
    if (target.size[axis] === undefined) return false
    before = toCm(target.size[axis], unit)
    target.size[axis] = written(wanted, unit)
  } else if ('height' in target && axis === 1) {
    before = toCm(target.height, unit)
    target.height = written(wanted, unit)
  } else {
    target.radius = written(wanted / 2, unit)
    return true
  }
  if (side !== 0) {
    const offset: Vec3 = [0, 0, 0]
    offset[axis] = side * (wanted - before) / 2
    target.position = filePoint(add(worldPoint(target.position, unit), turn(nodeMatrix(target), offset)), unit)
  }
  return true
}

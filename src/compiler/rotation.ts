// Rotations and nested groups for the scene compiler (ADR-0005 F3; plan item TS-04): angles in
// degrees to rotation matrices, groups flattened into world transforms, and the unit quaternions of
// the compiled form.
//
// Quarter turns are exact. Math.cos(Math.PI / 2) is 6e-17, not 0, and such residues would tilt floors
// by nothing one can see and still show up everywhere: in positions, in the manifest's hash, and in
// the partitioner, which calls a box upright only within 1.4e-6 rad
// (src/compiler/physics/partition.ts, AXIS_EPS). So sines and cosines of multiples of 90 degrees are
// exactly 0 and +-1, a rotation is kept as its matrix (products of quarter turns are then exact, where
// products of quaternions with their sqrt(1/2) are not), and the quaternion is taken from the matrix
// at the end. A product that comes within SNAP of a quarter turn is that quarter turn: a wall turned
// by 45 degrees in a group turned by 45 degrees stands exactly across.
//
// Every other angle is the same to the last bit in every JavaScript engine (cosSin), since the compiled
// form is hashed: one file must have one hash in Node and in Electron (ADR-0005, driver 6).
//
// Conventions (ADR-0001 R1, ADR-0005 F3): right-handed axes, +Y up, positive yaw counter-clockwise
// seen from above. Euler angles are applied as three.js's order XYZ (Euler, Quaternion.setFromEuler).
import type { Quat, Vec3 } from '../motion/manifest.ts'

/** A rotation matrix, row by row; column i, at [i], [i + 3] and [i + 6], is where local axis i points. */
export type Rotation = readonly [
  number, number, number,
  number, number, number,
  number, number, number,
]

/** Where a frame (a group, a shape) stands in the world. */
export interface Transform {
  position: Vec3
  rotation: Rotation
}

export const NO_ROTATION: Rotation = [1, 0, 0, 0, 1, 0, 0, 0, 1]
export const WORLD: Readonly<Transform> = { position: [0, 0, 0], rotation: NO_ROTATION }

/**
 * Entries of a product this close to 0 and +-1 are rounding, not an angle: the product of a few
 * rotations is off by about 1e-16 per factor, and 1e-12 rad moves a point 10 m away by 1e-9 cm.
 */
const SNAP = 1e-12

/** An angle in degrees as radians: 90 is Math.PI / 2 and 180 is Math.PI, to the last bit. */
export function radians(degrees: number): number {
  return (degrees / 180) * Math.PI + 0
}

/**
 * Cosine and sine of an angle in degrees, exact at multiples of 90.
 *
 * Not Math.cos and Math.sin: ECMAScript leaves their last bits to the engine, and those of Node 22.16.0
 * and Electron 44.7.0 differ at 2,412 and 2,350 of the 72,001 angles from -360 to 360 degrees in steps of
 * 0.01 (2026-12-24). These use only the basic operations, whose results IEEE 754 fixes, and are within
 * 3e-16 of both. The angle is brought to within 45 degrees of 0 without rounding: a remainder is exact,
 * and so is the difference of two numbers less than a factor of 2 apart. So 390 is 30 to the last bit.
 */
export function cosSin(degrees: number): [number, number] {
  const turn = Math.abs(degrees) % 360
  const quarters = Math.round(turn / 90)
  const x = radians(turn - 90 * quarters)
  const c = series(x * x, 1), s = x * series(x * x, 2)
  const [cos, sin] = [[c, s], [-s, c], [-c, -s], [s, -c]][quarters % 4]
  return [cos + 0, (degrees < 0 ? -sin : sin) + 0]
}

/**
 * 1 - xx/(n(n+1)) (1 - xx/((n+2)(n+3)) (1 - ...)), eight factors: the Taylor series of cos x for n = 1
 * and of sin(x) / x for n = 2, with xx = x^2. Up to 45 degrees the first term left out is below 3e-18.
 */
function series(xx: number, n: number): number {
  let sum = 1
  for (let k = n + 14; k >= n; k -= 2) sum = 1 - (xx / (k * (k + 1))) * sum
  return sum
}

/** The turn about +Y with the given cosine and sine. */
function aboutY(c: number, s: number): Rotation {
  return [c, 0, s, 0, 1, 0, 0 - s, 0, c]
}

/** A turn about +Y, degrees: positive turns -Z toward -X, to the left seen from above. */
export function yawRotation(degrees: number): Rotation {
  const [c, s] = cosSin(degrees)
  return aboutY(c, s)
}

/** Turns about the local x, y and z axes, degrees, in three.js's order XYZ: Rx Ry Rz. */
export function eulerRotation([x, y, z]: Readonly<Vec3>): Rotation {
  const [cx, sx] = cosSin(x), [cy, sy] = cosSin(y), [cz, sz] = cosSin(z)
  return settle([
    cy * cz, -cy * sz, sy,
    cx * sz + sx * sy * cz, cx * cz - sx * sy * sz, -sx * cy,
    sx * sz - cx * sy * cz, sx * cz + cx * sy * sz, cx * cy,
  ])
}

/** The length of a step (dx, dz) on the floor plan, exact along an axis. */
export function planLength(dx: number, dz: number): number {
  if (dx === 0 || dz === 0) return Math.abs(dx) + Math.abs(dz)
  return Math.sqrt(dx * dx + dz * dz)
}

/** The turn about +Y that points the local +X axis along (dx, dz), not both 0: a wall's rotation. */
export function alongRotation(dx: number, dz: number): Rotation {
  const length = planLength(dx, dz)
  return aboutY(dx / length + 0, 0 - dz / length)
}

/** Writes 0 for -0 and, in a matrix that is a quarter turn but for rounding, exact entries. */
function settle(r: Rotation): Rotation {
  const whole = r.every(v => Math.abs(v - Math.round(v)) < SNAP)
  return r.map(v => (whole ? Math.round(v) : v) + 0) as unknown as Rotation
}

/** a after b: a point is first turned by b, then by a. */
export function multiply(a: Rotation, b: Rotation): Rotation {
  const at = (row: number, column: number) =>
    a[3 * row] * b[column] + a[3 * row + 1] * b[column + 3] + a[3 * row + 2] * b[column + 6]
  return settle([
    at(0, 0), at(0, 1), at(0, 2),
    at(1, 0), at(1, 1), at(1, 2),
    at(2, 0), at(2, 1), at(2, 2),
  ])
}

/** A point of a frame in world coordinates. */
export function toWorld({ position, rotation: r }: Readonly<Transform>, [x, y, z]: Readonly<Vec3>): Vec3 {
  return [
    position[0] + (r[0] * x + r[1] * y + r[2] * z),
    position[1] + (r[3] * x + r[4] * y + r[5] * z),
    position[2] + (r[6] * x + r[7] * y + r[8] * z),
  ]
}

/** The world transform of a frame that stands at `position`, turned by `rotation`, in `parent`. */
export function place(parent: Readonly<Transform>, position: Readonly<Vec3>, rotation: Rotation): Transform {
  return { position: toWorld(parent, position), rotation: multiply(parent.rotation, rotation) }
}

/**
 * The unit quaternion [x, y, z, w] of a rotation matrix; of the two, the one with w > 0 (at w = 0, the
 * one whose first component that is not 0 is positive), so that equal rotations give equal numbers.
 * Quarter turns give 0, 1/2, Math.SQRT1_2 and 1 exactly.
 */
export function quaternionOf(r: Rotation): Quat {
  // Four times the square of w, x, y and z; the largest is at least 1, and dividing by it is stable
  const squares = [
    1 + r[0] + r[4] + r[8], 1 + r[0] - r[4] - r[8], 1 - r[0] + r[4] - r[8], 1 - r[0] - r[4] + r[8],
  ]
  const largest = Math.max(...squares)
  const component = Math.sqrt(largest) / 2
  // 4 component x (another one) is a sum or difference of entries across the diagonal; written as
  // entry * component / largest, sqrt(1/2) comes out the same in both components of a quarter turn
  const other = (entry: number) => (entry * component) / largest
  let q: Quat
  switch (squares.indexOf(largest)) {
    case 0: q = [other(r[7] - r[5]), other(r[2] - r[6]), other(r[3] - r[1]), component]; break
    case 1: q = [component, other(r[1] + r[3]), other(r[2] + r[6]), other(r[7] - r[5])]; break
    case 2: q = [other(r[1] + r[3]), component, other(r[5] + r[7]), other(r[2] - r[6])]; break
    default: q = [other(r[2] + r[6]), other(r[5] + r[7]), component, other(r[3] - r[1])]
  }
  const lead = q[3] || q[0] || q[1] || q[2]
  return q.map(v => (lead < 0 ? -v : v) + 0) as Quat
}

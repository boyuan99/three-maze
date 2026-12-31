// Rotations and nested frames of the scene compiler (src/compiler/rotation.ts): quarter turns exact to
// the last bit, alone, combined and nested; every other angle equal to three.js's Euler order XYZ; the
// conventions of ADR-0001 R1 (yaw 0 looks down -Z, positive yaw turns to the left, toward -X); and
// quaternions the collider partitioner takes as upright. The sine and cosine behind them do not depend
// on the JavaScript engine.
import * as THREE from 'three'
import { describe, expect, it, vi } from 'vitest'
import { partition, WHY } from '../../../src/compiler/physics/partition.ts'
import {
  alongRotation, cosSin, eulerRotation, multiply, NO_ROTATION, place, planLength, quaternionOf, radians,
  toWorld, WORLD, yawRotation,
} from '../../../src/compiler/rotation.ts'
import type { Rotation, Transform } from '../../../src/compiler/rotation.ts'
import type { Vec3 } from '../../../src/motion/manifest.ts'
import { lcg } from '../motion/coreScript.ts'

const H = Math.SQRT1_2
const QUARTERS = [-450, -360, -270, -180, -90, 0, 90, 180, 270, 360, 450, 3690]
const turn = (r: Rotation, p: Vec3): Vec3 => toWorld({ position: [0, 0, 0], rotation: r }, p)

/** three.js's rotation for angles in degrees, as the elements of our row-by-row matrix. */
function threeRotation([x, y, z]: Vec3): number[] {
  const euler = new THREE.Euler(...[x, y, z].map(d => (d * Math.PI) / 180) as Vec3, 'XYZ')
  return rowsOf(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromEuler(euler)))
}

const largestDifference = (a: readonly number[], b: readonly number[]) =>
  Math.max(...a.map((v, i) => Math.abs(v - b[i]!)))
/** The rotation part of a three.js matrix, row by row as ours. */
const rowsOf = (m: THREE.Matrix4) => new THREE.Matrix3().setFromMatrix4(m).transpose().toArray()

describe('quarter turns', () => {
  it('about +Y are exact: ahead (-Z) turns to the left (-X), and four times back', () => {
    expect(turn(yawRotation(90), [0, 0, -1])).toEqual([-1, 0, 0])
    expect(turn(yawRotation(180), [0, 0, -1])).toEqual([0, 0, 1])
    expect(turn(yawRotation(-90), [0, 0, -1])).toEqual([1, 0, 0])
    expect(quaternionOf(yawRotation(90))).toEqual([0, H, 0, H])
    expect(quaternionOf(yawRotation(180))).toEqual([0, 1, 0, 0])
    expect(quaternionOf(yawRotation(270))).toEqual([0, -H, 0, H])
    expect(quaternionOf(yawRotation(-90))).toEqual([0, -H, 0, H])
    expect(quaternionOf(yawRotation(360))).toEqual([0, 0, 0, 1])
  })

  it('about any axes give entries of exactly 0 and +-1, never -0, and exact unit quaternions', () => {
    const only = (values: readonly number[], allowed: number[]) =>
      values.every(v => allowed.includes(Math.abs(v)) && !Object.is(v, -0))
    const seen = new Set<string>()
    for (const x of QUARTERS) {
      for (const y of QUARTERS) {
        for (const z of QUARTERS) {
          const r = eulerRotation([x, y, z]), q = quaternionOf(r)
          if (!only(r, [0, 1]) || !only(q, [0, 0.5, H, 1])) throw new Error(`${[x, y, z]}: ${r} ${q}`)
          expect(largestDifference(r, threeRotation([x, y, z]))).toBeLessThan(1e-12)
          seen.add(r.join())
        }
      }
    }
    expect(seen.size).toBe(24) // all rotations of a cube
  })

  it('leave a box upright for the partitioner, also in a group turned to any side', () => {
    for (const yaw of [0, 33, 45.5]) {
      for (const x of QUARTERS) {
        for (const [y, z] of [[0, 0], [90, 270], [180, 90], [-90, 180], [0, 90], [270, 360]]) {
          const rotation = quaternionOf(multiply(yawRotation(yaw), eulerRotation([x, y, z])))
          const box = { id: 'box', halfExtents: [5, 0.5, 8] as Vec3, translation: [0, 0, 0] as Vec3, rotation }
          expect(partition({ solids: [box] }).colliders[0].why).toBe(WHY.floor)
        }
      }
    }
  })

  it('come out exact when other angles add up to one', () => {
    for (const [a, b] of [[45, 45], [30, 60], [-10, 100], [67.5, 22.5], [120, 150], [33, -33]]) {
      expect(multiply(yawRotation(a), yawRotation(b))).toEqual(yawRotation(a + b))
      expect(multiply(eulerRotation([a, 0, 0]), eulerRotation([b, 0, 0]))).toEqual(eulerRotation([a + b, 0, 0]))
      expect(multiply(eulerRotation([0, 0, a]), eulerRotation([0, 0, b]))).toEqual(eulerRotation([0, 0, a + b]))
    }
    // but not when they do not
    expect(multiply(yawRotation(45), yawRotation(45.0001))[0]).toBeCloseTo(-1.745e-6, 9)
  })
})

describe('sine and cosine', () => {
  it("are within 3e-16 of the engine's for every hundredth of a degree", () => {
    const worst = (from: number, to: number) => {
      let difference = 0
      for (let i = 100 * from; i <= 100 * to; i++) {
        const [c, s] = cosSin(i / 100), t = radians(i / 100)
        difference = Math.max(difference, Math.abs(c - Math.cos(t)), Math.abs(s - Math.sin(t)))
      }
      return difference
    }
    expect(worst(-45, 45)).toBeLessThan(3e-16)
    // further out it is the engine's angle that is off: 400 degrees are 6.98 rad to within 9e-16
    expect(worst(-400, 400)).toBeLessThan(2e-15)
  })

  it("ask nothing of the engine whose last bit it may choose (Node's and Electron's differ)", () => {
    const names = ['sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'pow', 'exp', 'log', 'hypot'] as const
    const spies = names.map(name => vi.spyOn(Math, name).mockImplementation(() => {
      throw new Error(`Math.${name}`)
    }))
    try {
      const group = place(WORLD, [1, 2, 3], yawRotation(12.34))
      const turned = place(group, [4, 5, 6], eulerRotation([1.1, 2.2, 3.3]))
      const wall = place(turned, [0, 0, 0], alongRotation(3.1, 0.7))
      expect(quaternionOf(wall.rotation).every(Number.isFinite)).toBe(true)
      expect(planLength(0.3, 0.7)).toBeCloseTo(0.7615773105863908, 15)
    } finally {
      for (const spy of spies) spy.mockRestore()
    }
  })

  it('are even and odd, and turn exactly by 90 and 360 degrees', () => {
    for (const d of [0.1, 12.5, 44.99, 45, 60, 89.9, 135, 200]) {
      const [c, s] = cosSin(d)
      expect(cosSin(-d)).toEqual([c, -s])
    }
    for (const d of [0.5, 12.5, 30, 44.25]) { // sums without rounding
      const [c, s] = cosSin(d)
      const turned = [90, 180, 270, 360, 1440].map(more => cosSin(d + more))
      expect(turned).toEqual([[-s, c], [-c, -s], [s, -c], [c, s], [c, s]])
    }
  })
})

describe('nested frames', () => {
  it('four groups turned by 90 give the identity, with no residue in positions', () => {
    for (const rotation of [yawRotation(90), eulerRotation([90, 0, 0]), eulerRotation([0, 0, -90])]) {
      let frame: Transform = WORLD
      for (let i = 0; i < 4; i++) frame = place(frame, [0, 0, 0], rotation)
      const box = place(frame, [12.3, -4.56, 0.1], NO_ROTATION)
      expect(box).toEqual({ position: [12.3, -4.56, 0.1], rotation: NO_ROTATION })
      expect(quaternionOf(box.rotation)).toEqual([0, 0, 0, 1])
    }
  })

  it('keep the numbers of positions through quarter turns', () => {
    const inner = place(place(WORLD, [10, 0, 0], yawRotation(90)), [0.1, 2.5, 0.7], yawRotation(90))
    expect(inner.position).toEqual([10.7, 2.5, -0.1])
    expect(inner.rotation).toEqual(yawRotation(180))
  })

  it("equal three.js's Object3D world matrices for random chains of up to six frames", () => {
    const random = lcg(1)
    const angle = () => (random() < 0.3 ? 90 * Math.floor(random() * 9 - 4) : (random() - 0.5) * 800)
    let worst = 0
    for (let n = 0; n < 500; n++) {
      let frame: Transform = WORLD
      let object: THREE.Object3D = new THREE.Scene()
      const root = object
      for (let depth = 1 + Math.floor(random() * 6); depth > 0; depth--) {
        const position = [0, 1, 2].map(() => (random() - 0.5) * 400) as Vec3
        const angles: Vec3 = [angle(), angle(), angle()]
        frame = place(frame, position, eulerRotation(angles))
        const child = new THREE.Object3D()
        child.position.set(...position)
        child.rotation.set(...angles.map(d => (d * Math.PI) / 180) as Vec3, 'XYZ')
        object.add(child)
        object = child
      }
      root.updateMatrixWorld(true)
      const theirs = object.matrixWorld
      // and our quaternion is that rotation too
      const q = new THREE.Quaternion(...quaternionOf(frame.rotation))
      worst = Math.max(worst,
        largestDifference(frame.position, new THREE.Vector3().setFromMatrixPosition(theirs).toArray()),
        largestDifference(frame.rotation, rowsOf(theirs)),
        largestDifference(frame.rotation, rowsOf(new THREE.Matrix4().makeRotationFromQuaternion(q))))
    }
    expect(worst).toBeLessThan(1e-9)
    expect(worst).toBeGreaterThan(0) // different arithmetic: the test compares something
  })
})

describe('quaternionOf', () => {
  it("is three's setFromEuler up to the sign, which it fixes: w at least 0", () => {
    const random = lcg(2)
    for (let n = 0; n < 2000; n++) {
      const angles = [0, 1, 2].map(() => (random() - 0.5) * 720) as Vec3
      const q = quaternionOf(eulerRotation(angles))
      const euler = new THREE.Euler(...angles.map(d => (d * Math.PI) / 180) as Vec3, 'XYZ')
      const expected = new THREE.Quaternion().setFromEuler(euler)
      const sign = expected.w < 0 ? -1 : 1
      expect(q[3]).toBeGreaterThanOrEqual(0)
      expect(Math.abs(Math.hypot(...q) - 1)).toBeLessThan(1e-15)
      expect(largestDifference(q, expected.toArray().map(v => v * sign))).toBeLessThan(1e-14)
    }
  })

  it('gives equal rotations equal numbers, whichever way round they are written', () => {
    for (const angle of [10, 33.5, 89, 120, 179]) {
      expect(quaternionOf(yawRotation(angle))).toEqual(quaternionOf(yawRotation(angle + 360)))
      expect(quaternionOf(yawRotation(-angle))).toEqual(quaternionOf(yawRotation(-angle - 720)))
      const [x, y, z, w] = quaternionOf(yawRotation(angle))
      expect(quaternionOf(yawRotation(-angle))).toEqual([x, -y, z, w])
      const other = quaternionOf(yawRotation(angle - 360)) // the same turn, reduced from the other side
      expect(largestDifference(other, [x, y, z, w])).toBeLessThan(1e-15)
    }
    // half turns, where both signs have w = 0
    expect(quaternionOf(eulerRotation([180, 0, 0]))).toEqual([1, 0, 0, 0])
    expect(quaternionOf(eulerRotation([-180, 0, 0]))).toEqual([1, 0, 0, 0])
    expect(quaternionOf(eulerRotation([0, 180, 90]))).toEqual([H, H, 0, 0])
  })
})

describe('a wall along two points', () => {
  it('points +X from the first to the second, exactly along an axis', () => {
    expect(alongRotation(5, 0)).toEqual(NO_ROTATION)
    expect(alongRotation(0, -0.7)).toEqual(yawRotation(90)) // toward -Z
    expect(alongRotation(-3, 0)).toEqual(yawRotation(180))
    expect(alongRotation(0, 0.1)).toEqual(yawRotation(270))
    for (const r of [alongRotation(5, -0), alongRotation(-0, 2)]) {
      expect(r.some(v => Object.is(v, -0))).toBe(false)
    }
  })

  it('at any angle', () => {
    const random = lcg(3)
    for (let n = 0; n < 500; n++) {
      const dx = (random() - 0.5) * 10 ** (random() * 6 - 3), dz = (random() - 0.5) * 10 ** (random() * 6 - 3)
      const length = planLength(dx, dz)
      const [x, y, z] = turn(alongRotation(dx, dz), [length, 0, 0])
      expect(Math.hypot(x - dx, z - dz)).toBeLessThan(1e-12 * length)
      expect(y).toBe(0)
    }
  })

  it('has the exact length along an axis and of Pythagorean triples', () => {
    expect(planLength(0, -0.3)).toBe(0.3)
    expect(planLength(140.1, 0)).toBe(140.1)
    expect(planLength(0, 0)).toBe(0)
    expect(planLength(5, -12)).toBe(13)
  })
})

describe('radians', () => {
  it('are the doubles nearest to the quarter turns, and three.js agrees on the rest', () => {
    expect([0, 90, 180, -90, 270, 360, -0].map(radians)).toEqual(
      [0, Math.PI / 2, Math.PI, -Math.PI / 2, 1.5 * Math.PI, 2 * Math.PI, 0])
    for (const d of [1, 33.3, -120, 720.5]) expect(radians(d)).toBeCloseTo(THREE.MathUtils.degToRad(d), 14)
  })
})

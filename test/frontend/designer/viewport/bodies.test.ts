// The shapes as numbers: that they stand where three.js would put them, and that a change of the world
// touches only the shapes it changes, which is what makes a drag cheap.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { CompiledPrimitive, PrimitiveShape, Quat, Vec3 } from '../../../../src/compiler/ir.ts'
import {
  bodyOf, createBodies, cutAt, outlinePoints, sameValue,
} from '../../../../src/designer/viewport/bodies.ts'
import { createPrimitiveGeometry } from '../../../../src/render/sceneContent.ts'
import { shape, turnedY } from './shapes.ts'

const TILTED = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4, 1.1, -0.7)).toArray() as Quat
const SHAPES: PrimitiveShape[] = [
  { kind: 'box', size: [8, 3, 5] }, { kind: 'plane', size: [6, 4] },
  { kind: 'cylinder', radius: 2, height: 9 }, { kind: 'sphere', radius: 3 },
]

/** The bounds of the shape's triangles where the render content puts them. */
function drawnBounds(form: PrimitiveShape, position: Vec3, rotation: Quat): THREE.Box3 {
  const mesh = new THREE.Mesh(createPrimitiveGeometry(form, null))
  mesh.position.fromArray(position)
  mesh.quaternion.fromArray(rotation)
  mesh.updateMatrixWorld(true)
  return new THREE.Box3().setFromObject(mesh, true)
}

describe('bodies', () => {
  it.each(SHAPES)('has the bounds of the drawn $kind, also tilted', (form) => {
    for (const rotation of [turnedY(0), turnedY(35), TILTED]) {
      const { bounds } = bodyOf(shape('a', form, [3, -2, 7], rotation))
      const drawn = drawnBounds(form, [3, -2, 7], rotation)
      for (const i of [0, 1, 2]) {
        // Round shapes are drawn as polygons a little inside their circle
        expect(Math.abs(bounds.min[i]! - drawn.min.getComponent(i))).toBeLessThan(0.02)
        expect(Math.abs(bounds.max[i]! - drawn.max.getComponent(i))).toBeLessThan(0.02)
      }
    }
  })

  it.each(SHAPES)('gives points around the $kind whose hull is it', (form) => {
    const body = bodyOf(shape('a', form, [1, 2, 3], TILTED)), points = outlinePoints(body)
    for (const i of [0, 1, 2]) {
      const [low, high] = [Math.min(...points.map(p => p[i]!)), Math.max(...points.map(p => p[i]!))]
      expect(low).toBeGreaterThan(body.bounds.min[i]! - 0.15)
      expect(low).toBeLessThan(body.bounds.min[i]! + 0.15)
      expect(high).toBeLessThan(body.bounds.max[i]! + 0.15)
      expect(high).toBeGreaterThan(body.bounds.max[i]! - 0.15)
    }
  })

  it('cuts an upright body at a height and leaves others whole', () => {
    const wall = bodyOf(shape('wall', { kind: 'box', size: [40, 10, 1] }, [5, 5, 0], turnedY(30)))
    const stump = cutAt(wall, 1.2)
    expect(stump.bounds.min[1]).toBe(0)
    expect(stump.bounds.max[1]).toBeCloseTo(1.2)
    expect(stump.half).toEqual([20, 0.6, 0.5])
    expect([stump.center[0], stump.center[2]]).toEqual([5, 0])
    expect(cutAt(wall, 20)).toBe(wall)
    const tilted = bodyOf(shape('beam', { kind: 'box', size: [40, 10, 1] }, [5, 5, 0], TILTED))
    expect(cutAt(tilted, 1.2)).toBe(tilted)
  })

  it('keeps the bodies of shapes that have the same values in the next state', () => {
    const a = shape('a', { kind: 'box', size: [1, 2, 3] }, [0, 0, 0])
    const b = shape('b', { kind: 'sphere', radius: 1 }, [5, 0, 0])
    const bodies = createBodies()
    expect(bodies.update({ primitives: [a, b] })).toEqual({ changed: ['a', 'b'], removed: [] })
    const first = [...bodies.list]
    expect(bodies.update({ primitives: structuredClone([a, b]) as CompiledPrimitive[] }))
      .toEqual({ changed: [], removed: [] })
    expect(bodies.list[0]).toBe(first[0])
    expect(bodies.update({ primitives: [structuredClone(a), { ...b, position: [6, 0, 0] }] }))
      .toEqual({ changed: ['b'], removed: [] })
    expect(bodies.list[0]).toBe(first[0])
    expect(bodies.byId.get('b')!.center).toEqual([6, 0, 0])
    expect(bodies.update({ primitives: [b] })).toEqual({ changed: ['b'], removed: ['a'] })
  })

  it('compares by value', () => {
    expect(sameValue({ a: [1, { b: null }] }, { a: [1, { b: null }] })).toBe(true)
    expect(sameValue({ a: 1 }, { a: 1, b: undefined })).toBe(false)
    expect(sameValue([1, 2], [1, 3])).toBe(false)
    expect(sameValue(null, {})).toBe(false)
  })
})

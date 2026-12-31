// What stands in the way (src/console/solids.ts): the exact answers for boxes, cylinders and balls at any angle.
import { Vector3 } from 'three'
import { describe, expect, it } from 'vitest'
import { v0Physics } from '../../../src/compat/v0/index.ts'
import type { V0Object } from '../../../src/compat/v0/index.ts'
import { createSolids } from '../../../src/console/solids.ts'

const GEOMETRIES: Record<string, V0Object['geometry']> = {
  box: { type: 'box', width: 6, height: 4, depth: 1 },
  cylinder: { type: 'cylinder', radiusTop: 1.5, radiusBottom: 1.5, height: 5 },
  sphere: { type: 'sphere', radius: 2 }
}
const solidsWith = (object: Partial<V0Object>) => createSolids(v0Physics({ objects: [{ geometry: GEOMETRIES.box!, physics: { enabled: true }, ...object }] }).solids)
const at = (x: number, y: number, z: number) => new Vector3(x, y, z)

/** Numbers from -1 to 1, the same in every run */
const numbers = (seed: number) => () => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff
  return 2 * (seed / 0x7fffffff) - 1
}

describe('near', () => {
  it('tells how far each solid is and which way is out', () => {
    const { near } = solidsWith({ position: { x: 10 } })
    expect(near(at(10, 0, 2), 2)).toEqual([{ apart: 1.5, out: at(0, 0, 1) }])
    expect(near(at(10, 0, 2), 1.5)).toEqual([])
    // Inside, out through the nearest face
    expect(near(at(10, 1.9, -0.3), 0)).toEqual([{ apart: expect.closeTo(-0.1), out: at(0, 1, 0) }])
    // Off a corner
    const [corner] = near(at(16, 2, -4.5), 9)
    expect(corner!.apart).toBeCloseTo(5)
    expect(corner!.out.toArray()).toEqual([0.6, 0, -0.8].map(v => expect.closeTo(v)))
  })

  it.each(Object.keys(GEOMETRIES))('leads to the surface of a turned %s from anywhere', (type) => {
    const next = numbers(1)
    for (let i = 0; i < 300; i++) {
      const { near } = solidsWith({ geometry: GEOMETRIES[type]!, position: { x: next(), y: next(), z: next() }, rotation: { x: 3 * next(), y: 3 * next(), z: 3 * next() } })
      const place = at(5 * next(), 5 * next(), 5 * next()), [{ apart, out }] = near(place, 100) as [{ apart: number, out: Vector3 }]
      expect(out.length()).toBeCloseTo(1)
      expect(near(place.clone().addScaledVector(out, -apart), 100)[0]!.apart).toBeCloseTo(0)
      expect(near(place.clone().addScaledVector(out, 1), 100)[0]!.apart).toBeCloseTo(apart + 1)
    }
  })

  it('leaves out what falls and can be pushed', () => {
    expect(solidsWith({ physics: { enabled: true, type: 'dynamic' } }).near(at(0, 0, 0), 100)).toEqual([])
  })
})

describe('stops', () => {
  it.each(Object.keys(GEOMETRIES))('gives the place where a ball first touches a turned %s', (type) => {
    const next = numbers(2)
    let touched = 0
    for (let i = 0; i < 300; i++) {
      const { near, stops } = solidsWith({ geometry: GEOMETRIES[type]!, position: { x: next(), y: next(), z: next() }, rotation: { x: 3 * next(), y: 3 * next(), z: 3 * next() } })
      const start = at(6 * next(), 6 * next(), 6 * next()), end = at(6 * next(), 6 * next(), 6 * next())
      const apartAt = (part: number) => near(start.clone().lerp(end, part), 100)[0]!.apart
      if (apartAt(0) < 0.3) continue
      const stop = stops(start, end, 0.3)
      const closest = Math.min(...Array.from({ length: 501 }, (_, k) => apartAt(k / 500)))
      if (stop === null) expect(closest).toBeGreaterThan(0.299)
      else {
        touched++
        expect(apartAt(stop)).toBeCloseTo(0.3, 4)
        for (let k = 0; k < 50; k++) expect(apartAt(stop * k / 50)).toBeGreaterThan(0.3)
      }
    }
    expect(touched).toBeGreaterThan(50)
  })

  it('does not hold a ball in what it is in already, unless it gets deeper into it', () => {
    const { stops } = solidsWith({})
    expect(stops(at(0, 0, 0.6), at(0, 0, 3), 0.3)).toBeNull()
    expect(stops(at(0, 0, 0.6), at(2, 0, 0.6), 0.3)).toBeNull()
    expect(stops(at(0, 0, 0.6), at(0, 0, 0.55), 0.3)).toBe(0)
    expect(stops(at(0, 0, 0.6), at(0, 0, -3), 0.3)).toBe(0)
  })

  it('misses no wall, however long and thin it is', () => {
    const { stops } = solidsWith({ geometry: { type: 'box', width: 1000, height: 10, depth: 0.1 } }), next = numbers(3)
    for (let i = 0; i < 20000; i++) {
      const start = at(400 * next(), 4 * next(), 1.4 + next()), end = at(start.x + 3 * next(), start.y + next(), -1.4 + next())
      if (stops(start, end, 0.3) === null) expect.fail(JSON.stringify([start, end]))
    }
  })
})

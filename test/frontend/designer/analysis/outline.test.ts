// The exact geometry under the scene analysis (src/designer/analysis/outline.ts, solids.ts): every
// measure on convex outlines against brute force over many points, and the part of a solid that is in
// the agent's way against Rapier's own overlap test of the agent's cylinder, for boxes and cylinders
// at any rotation and balls.
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Quat, Vec2, Vec3 } from '../../../../src/compiler/ir.ts'
import {
  areaOf, boundsOf, clipLine, clipLineNear, clipPolygon, comesNear, cornersOf, distanceTo, gapBetween, hullOf,
  nearest, rowSpan, segmentDistance,
} from '../../../../src/designer/analysis/outline.ts'
import type { Outline } from '../../../../src/designer/analysis/outline.ts'
import { heightAt, outlineBetween, rimOf, solidsOf } from '../../../../src/designer/analysis/solids.ts'
import { box, cylinder, euler, random, scene, sphere, turn } from './scenes.ts'

/** Outlines of every kind, of sizes and turns as they occur in scenes. */
function someOutlines(count: number, seed: number): Outline[] {
  const next = random(seed)
  return Array.from({ length: count }, (_, i): Outline => {
    const x = 6 * next() - 3, z = 6 * next() - 3
    if (i % 3 === 0) {
      const t = 2 * Math.PI * next()
      return { kind: 'rect', x, z, ux: Math.cos(t), uz: Math.sin(t), hu: 0.05 + 4 * next(), hv: 0.05 + 2 * next() }
    }
    if (i % 3 === 1) return { kind: 'disc', x, z, r: 0.1 + 3 * next() }
    const points = hullOf(Array.from({ length: 9 }, (): Vec2 => [x + 5 * next(), z + 4 * next()]))
    return { kind: 'polygon', points }
  })
}

/** Points along the border of an outline, close together. */
function borderOf(outline: Outline): Vec2[] {
  const corners = cornersOf(outline, 2000)
  return corners.flatMap(([ax, az], i) => {
    const [bx, bz] = corners[(i + 1) % corners.length]!, dx = bx - ax, dz = bz - az
    const n = Math.max(1, Math.ceil(Math.hypot(dx, dz) / 0.004))
    return Array.from({ length: n }, (_, k): Vec2 => [ax + (dx * k) / n, az + (dz * k) / n])
  })
}
const least = (points: Vec2[], x: number, z: number) =>
  points.reduce((d, p) => Math.min(d, Math.hypot(p[0] - x, p[1] - z)), Infinity)
/** Whether a point is in a polygon, by counting the borders to its right. */
function isIn(corners: readonly Vec2[], x: number, z: number): boolean {
  let inside = false
  for (let i = 0, j = corners.length - 1; i < corners.length; j = i++) {
    const [ax, az] = corners[j]!, [bx, bz] = corners[i]!
    if (az > z !== bz > z && x < ax + ((bx - ax) * (z - az)) / (bz - az)) inside = !inside
  }
  return inside
}

describe('convex outlines', () => {
  const outlines = someOutlines(36, 1)

  it('gives the distance to the border and the shortest way off the shape', () => {
    const next = random(2)
    for (const outline of outlines) {
      const border = borderOf(outline), corners = cornersOf(outline, 2000)
      for (let k = 0; k < 25; k++) {
        const x = 12 * next() - 6, z = 12 * next() - 6
        const { distance, nx, nz } = nearest(outline, x, z, { distance: 0, nx: 0, nz: 0 })
        expect(Math.abs(Math.abs(distance) - least(border, x, z))).toBeLessThan(0.004)
        if (Math.abs(distance) > 0.01) expect(distance < 0).toBe(isIn(corners, x, z))
        expect(Math.hypot(nx, nz)).toBeCloseTo(1, 9)
        // Going back by the distance ends on the border
        expect(Math.abs(distanceTo(outline, x - distance * nx, z - distance * nz))).toBeLessThan(1e-9)
      }
    }
  })

  it('finds where a line runs through an outline, and where it comes near one', () => {
    const next = random(3)
    for (const outline of outlines) {
      for (let k = 0; k < 12; k++) {
        const t = 2 * Math.PI * next(), dx = Math.cos(t), dz = Math.sin(t)
        const px = 8 * next() - 4, pz = 8 * next() - 4
        for (const [reach, range] of [
          [0, clipLine(outline, px, pz, dx, dz)], [0.52, clipLineNear(outline, 0.52, px, pz, dx, dz)],
        ] as const) {
          for (let s = -14; s <= 14; s += 0.23) {
            const off = distanceTo(outline, px + s * dx, pz + s * dz) - reach
            if (Math.abs(off) < 1e-6) continue
            expect(!!range && s >= range[0] && s <= range[1]).toBe(off < 0)
          }
        }
      }
    }
  })

  it('measures from a segment to an outline and between two outlines', () => {
    const next = random(4)
    for (const [i, outline] of outlines.entries()) {
      const other = outlines[(i + 7) % outlines.length]!, corners = cornersOf(outline, 400)
      for (let k = 0; k < 8; k++) {
        const [ax, az, bx, bz] = [0, 1, 2, 3].map(() => 10 * next() - 5) as [number, number, number, number]
        let brute = Infinity
        for (let i = 0; i <= 400; i++) {
          const s = i / 400
          brute = Math.min(brute, Math.max(0, distanceTo(outline, ax + (bx - ax) * s, az + (bz - az) * s)))
        }
        const exact = segmentDistance(outline, ax, az, bx, bz)
        expect(exact).toBeLessThanOrEqual(brute + 1e-9)
        expect(brute - exact).toBeLessThan(0.02)
        for (const reach of [0.3, 0.52, 1.5]) {
          if (Math.abs(exact - reach) > 1e-9) expect(comesNear(outline, reach, ax, az, bx, bz)).toBe(exact < reach)
        }
      }
      const toOther = (from: readonly Vec2[], to: Outline) =>
        from.reduce((d, [x, z]) => Math.min(d, Math.max(0, distanceTo(to, x, z))), Infinity)
      const brute = Math.min(toOther(corners, other), toOther(cornersOf(other, 400), outline))
      const gap = gapBetween(outline, other)
      expect(gap).toBeLessThanOrEqual(brute + 1e-3)
      expect(gapBetween(other, outline)).toBeCloseTo(gap, 9)
      if (gap > 0) expect(brute - gap).toBeLessThan(0.02)
    }
    // A shape within another meets it, though no borders cross
    const small: Outline = { kind: 'rect', x: 1, z: 0, ux: 1, uz: 0, hu: 1, hv: 1 }
    expect(gapBetween({ kind: 'disc', x: 0, z: 0, r: 5 }, small)).toBe(0)
    expect(gapBetween({ ...small, x: 0, hu: 5, hv: 5 }, small)).toBe(0)
  })

  it('finds what lies in a strip, and the overlap of two polygons', () => {
    const next = random(5)
    for (const [i, outline] of outlines.entries()) {
      const corners = cornersOf(outline, 720), box = boundsOf(outline)
      const z0 = box.z0 + (box.z1 - box.z0) * next() * 0.8, z1 = z0 + next()
      const inStrip = borderOf(outline).filter(([, z]) => z >= z0 && z <= z1).map(([x]) => x)
      const span = rowSpan(outline, corners, z0, z1)
      expect(span).not.toBeNull()
      expect(Math.abs(span![0] - Math.min(...inStrip))).toBeLessThan(0.15)
      expect(Math.abs(span![1] - Math.max(...inStrip))).toBeLessThan(0.15)
      expect(rowSpan(outline, corners, box.z1 + 0.1, box.z1 + 1)).toBeNull()

      const other = cornersOf(outlines[(i + 5) % outlines.length]!, 90), own = cornersOf(outline, 90)
      let hits = 0
      const n = 160, wide = box.x1 - box.x0, deep = box.z1 - box.z0, area = wide * deep
      for (let k = 0; k < n; k++) {
        for (let l = 0; l < n; l++) {
          const x = box.x0 + ((k + 0.5) / n) * wide, z = box.z0 + ((l + 0.5) / n) * deep
          if (isIn(own, x, z) && isIn(other, x, z)) hits++
        }
      }
      expect(Math.abs(areaOf(clipPolygon(own, other)) - (hits / (n * n)) * area)).toBeLessThan(0.02 * area + 0.02)
    }
  })
})

describe('solids', () => {
  beforeAll(async () => { await RAPIER.init() })

  it("are in the agent's way exactly where Rapier finds its cylinder overlapping them", () => {
    const next = random(6)
    const any = (): Quat => euler(360 * next(), 360 * next(), 360 * next())
    // As in the agent's body: radius 0.5, from 0.3 above the feet to 4.15 (ADR-0001 R3)
    const half = (4.15 - 0.3) / 2, agent = new RAPIER.Cylinder(half, 0.5)
    let compared = 0, touching = 0
    for (let i = 0; i < 90; i++) {
      const at: Vec3 = [2 * next() - 1, 6 * next() - 1, 2 * next() - 1]
      const size = (): Vec3 => [0.2 + 8 * next(), 0.2 + 6 * next(), 0.2 + 4 * next()]
      const [radius, height] = [0.2 + 3 * next(), 0.3 + 8 * next()]
      // Boxes, cylinders and a ball: turned anyhow, about the vertical, and lying
      const primitive = [
        () => box('solid', size(), at, { rotation: any() }),
        () => cylinder('solid', radius, height, at, { rotation: any() }),
        () => sphere('solid', 0.2 + 5 * next(), at),
        () => box('solid', size(), at, { rotation: turn(1, 360 * next()) }),
        () => cylinder('solid', radius, height, at, { rotation: euler(0, 360 * next(), 90) }),
      ][i % 5]!()
      const { shape, rotation: [x, y, z, w] } = primitive
      const collider = shape.kind === 'box' ? new RAPIER.Cuboid(...shape.size.map(s => s / 2) as Vec3)
        : shape.kind === 'cylinder' ? new RAPIER.Cylinder(shape.height / 2, shape.radius)
          : new RAPIER.Ball((shape as { radius: number }).radius)
      const [solid] = solidsOf(scene({ primitives: [primitive] }).world)
      for (let k = 0; k < 60; k++) {
        const px = 9 * next() - 4.5, pz = 9 * next() - 4.5, feet = 8 * next() - 5
        const outline = outlineBetween(solid!, feet + 0.3, feet + 4.15)
        const off = outline ? distanceTo(outline, px, pz) - 0.5 : Infinity
        if (Math.abs(off) < 0.02) continue // the prism that stands for a tilted cylinder misses it by up to 0.5 %
        const overlap = collider.intersectsShape({ x: at[0], y: at[1], z: at[2] }, { x, y, z, w }, agent,
          { x: px, y: feet + 0.3 + half, z: pz }, { x: 0, y: 0, z: 0, w: 1 })
        // Rapier's answer within a hair of touching depends on its solver: ask only where it is clear
        const taller = outlineBetween(solid!, feet + 0.28, feet + 4.17)
        const near = taller ? distanceTo(taller, px, pz) - 0.5 : Infinity
        if (overlap !== off < 0 && Math.sign(near) !== Math.sign(off)) continue
        expect({ i, k, overlap }).toEqual({ i, k, overlap: off < 0 })
        compared++
        if (overlap) touching++
      }
    }
    expect(compared).toBeGreaterThan(5000)
    expect(touching).toBeGreaterThan(1000)
  })

  it('have a top to stand on where their upper face is level enough', () => {
    const [slab, onSide, drum, ball, log, leaning, tilted] = solidsOf(scene({ primitives: [
      box('slab', [10, 1, 20], [0, 2, 0]), box('onSide', [1, 10, 20], [0, 5, 0], { rotation: turn(2, 90) }),
      cylinder('drum', 3, 2, [0, 1, 0]), sphere('ball', 4, [0, 3, 0]),
      cylinder('log', 2, 12, [0, 1, 0], { rotation: euler(0, 0, 90) }),
      box('leaning', [10, 1, 10], [0, 0, 0], { rotation: turn(0, 45) }),
      cylinder('tilted', 2, 9, [0, 0, 0], { rotation: turn(0, 45) }),
    ] }).world).map(s => s.surface)
    expect([slab!.height, onSide!.height, drum!.height, ball!.height, log!.height]).toEqual([2.5, 5.5, 2, 7, 3])
    expect([leaning, tilted]).toEqual([null, null])
    expect(boundsOf(onSide!.outline)).toEqual({ x0: -5, x1: 5, z0: -10, z1: 10 })
    // A ball can be walked on to where it leans 30 degrees: half its radius out, r cos 30 above its centre
    expect(boundsOf(ball!.outline).x1).toBeCloseTo(2, 4)
    expect(heightAt(ball!, 2, 0)).toBeCloseTo(3 + 4 * Math.cos(Math.PI / 6), 4)
    expect(rimOf(ball!)).toBeCloseTo(heightAt(ball!, 2, 0), 4)
    // A lying cylinder: along its whole length, half its radius to either side
    expect(boundsOf(log!.outline)).toMatchObject({ x0: -6, x1: 6 })
    expect(boundsOf(log!.outline).z1).toBeCloseTo(1, 4)
    expect(heightAt(log!, 5, 0)).toBeCloseTo(3, 9)
  })
})

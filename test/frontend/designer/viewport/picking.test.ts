// What the pointer meets: checked against three.js for every kind of shape, then the rules, thin walls,
// what is in front, zones, and the rectangle of a selection.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { PrimitiveShape, Quat, Vec2, Vec3 } from '../../../../src/compiler/ir.ts'
import { hullOf } from '../../../../src/designer/analysis/outline.ts'
import { bodyOf, cutAt } from '../../../../src/designer/viewport/bodies.ts'
import type { Body } from '../../../../src/designer/viewport/bodies.ts'
import {
  awayFrom, meet, meetsRectangle, narrowest, pickAt, pickRectangle,
} from '../../../../src/designer/viewport/picking.ts'
import type { Targets } from '../../../../src/designer/viewport/picking.ts'
import type { Rig } from '../../../../src/designer/viewport/camera.ts'
import { box, camera, shape, slab, wall } from './shapes.ts'

const targets = (objects: Body[], more: Partial<Targets> = {}): Targets =>
  ({
    objects: objects.map(body => ({ ref: `object:${body.id}`, body })), zones: [], spawns: [], lights: [],
    ...more,
  })

function pick(rig: Rig, at: Vec3, list: Targets, options?: { through?: boolean }, shift: Vec2 = [0, 0]) {
  const place = rig.project(at)!, [x, y] = [place.x + shift[0], place.y + shift[1]], ray = rig.ray(x, y)
  return pickAt(
    { origin: ray.origin.toArray() as Vec3, direction: ray.direction.toArray() as Vec3 }, x, y, list, rig, options,
  )
}

describe('where a line meets a body', () => {
  const TILTED = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.5, 0.3, 1.2)).toArray() as Quat
  const forms: Array<[PrimitiveShape, () => THREE.BufferGeometry]> = [
    [{ kind: 'box', size: [6, 2, 9] }, () => new THREE.BoxGeometry(6, 2, 9)],
    [{ kind: 'plane', size: [6, 8] }, () => new THREE.PlaneGeometry(6, 8)],
    [{ kind: 'cylinder', radius: 3, height: 7 }, () => new THREE.CylinderGeometry(3, 3, 7, 512)],
    [{ kind: 'sphere', radius: 4 }, () => new THREE.SphereGeometry(4, 256, 128)],
  ]
  it.each(forms)('agrees with triangles for %o', (form, geometry) => {
    const position: Vec3 = [2, 1, -3], body = bodyOf(shape('a', form, position, TILTED))
    const mesh = new THREE.Mesh(geometry(), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }))
    mesh.position.fromArray(position)
    mesh.quaternion.fromArray(TILTED)
    mesh.updateMatrixWorld(true)
    let met = 0
    for (let i = 0; i < 400; i++) {
      const origin = new THREE.Vector3(20 * Math.cos(i), 12 * Math.sin(1.7 * i), 20 * Math.sin(i * 0.77))
        .add(mesh.position)
      const goal = new THREE.Vector3(6 * Math.sin(3.1 * i), 5 * Math.cos(2.3 * i), 6 * Math.sin(1.3 * i))
        .add(mesh.position)
      const direction = goal.sub(origin).normalize()
      const [hit] = new THREE.Raycaster(origin, direction).intersectObject(mesh)
      const mine = meet(body, { origin: origin.toArray() as Vec3, direction: direction.toArray() as Vec3 })
      // A line that only grazes a round shape may miss its triangles
      if (!hit !== !mine) {
        expect(form.kind === 'cylinder' || form.kind === 'sphere').toBe(true)
        continue
      }
      if (!hit || !mine) continue
      met++
      expect(mine.distance).toBeCloseTo(hit.distance, 1)
      expect(new THREE.Vector3(...mine.point).distanceTo(hit.point)).toBeLessThan(0.1)
      expect(new THREE.Vector3(...mine.normal).length()).toBeCloseTo(1)
      expect(new THREE.Vector3(...mine.normal).dot(direction)).toBeLessThanOrEqual(1e-9)
    }
    expect(met).toBeGreaterThan(40)
  })

  it('is on the body itself when a margin was needed', () => {
    const thin = box('a', [10, 10, 0.2], [0, 5, 0])
    const near = meet(thin, { origin: [0, 5, 20], direction: [0.27, 0, -Math.sqrt(1 - 0.27 ** 2)] }, 0.8)!
    expect(near.point[0]).toBeCloseTo(5)
    expect(Math.abs(near.point[2])).toBeLessThanOrEqual(0.1001)
  })
})

describe('what the pointer meets', () => {
  const floor = slab('floor', -5, -100, 5, 0)
  const left = wall('left', [-5.5, 0], [-5.5, -100])
  const right = wall('right', [5.5, 0], [5.5, -100])

  it('is the nearest thing, with the place and the way its surface faces', () => {
    const rig = camera({ at: [0, 0, -50] })
    const found = pick(rig, [-5, 6, -50], targets([floor, left]))!
    expect(found.ref).toBe('object:left')
    expect(found.normal).toEqual([1, 0, 0].map(v => expect.closeTo(v)))
    expect(found.point).toEqual([-5, 6, -50].map(v => expect.closeTo(v, 5)))
    expect(pick(rig, [-60, 0, -50], targets([floor, left]))).toBeNull()
  })

  it('reaches what stands behind a cut wall, and still the stump', () => {
    const rig = camera({ at: [0, 0, -50] })
    // From the front right the right wall hides the floor
    expect(pick(rig, [2, 0, -50], targets([floor, left, right]))!.ref).toBe('object:right')
    const cut = targets([floor, left, cutAt(right, 1.2)])
    expect(pick(rig, [2, 0, -50], cut)!.ref).toBe('object:floor')
    expect(pick(rig, [5.5, 1.2, -50], cut)!.ref).toBe('object:right')
  })

  it('takes a wall of two pixels from a few pixels beside it, but not from farther away', () => {
    const rig = camera({ view: 'top', at: [0, 0, -50] })
    rig.place({ scale: 2 })
    const all = targets([slab('ground', -60, -110, 60, 10), left])
    expect(pick(rig, [-5.5, 10, -50], all, {}, [4, 0])!.ref).toBe('object:left')
    expect(pick(rig, [-5.5, 10, -50], all, {}, [-4, 0])!.ref).toBe('object:left')
    expect(pick(rig, [-5.5, 10, -50], all, {}, [9, 0])!.ref).toBe('object:ground')
  })

  it('does not take a thin thing that something hides', () => {
    const rig = camera({ at: [0, 0, 0], yaw: 0, pitch: 0.2 })
    const screen = box('screen', [40, 20, 1], [0, 10, 10]), post = box('post', [0.3, 20, 0.3], [0, 10, 0])
    expect(pick(rig, [0, 5, 10.5], targets([screen, post]), {}, [2, 0])!.ref).toBe('object:screen')
  })

  it('gives a zone where no object is in front, and the object behind it when asked', () => {
    const rig = camera({ at: [0, 0, -50] })
    const zone = { ref: 'zone:goal' as const, body: box('goal', [10, 10, 10], [0, 5, -50]) }
    const list = targets([floor, left], { zones: [zone] })
    expect(pick(rig, [0, 0, -50], list)!.ref).toBe('zone:goal')
    expect(pick(rig, [0, 0, -50], list, { through: true })!.ref).toBe('object:floor')
    expect(pick(rig, [0, 0, -20], list)!.ref).toBe('object:floor')
    expect(pick(rig, [2, 0, -50], targets([floor, right], { zones: [zone] }))!.ref).toBe('object:right')
  })

  it('gives a spawn over the floor and the zone around it, by its arrow or its body', () => {
    const rig = camera({ at: [0, 0, -5] })
    const spawn = {
      ref: 'spawn:start' as const,
      body: bodyOf(shape('start', { kind: 'cylinder', radius: 0.5, height: 4.15 }, [0, 2.075, -5])),
      arrow: [[-1, -6], [1, -6], [0, -12]] as Vec2[], height: 0,
    }
    const list = targets([floor], {
      spawns: [spawn], zones: [{ ref: 'zone:here', body: box('here', [10, 10, 20], [0, 5, -10]) }],
    })
    expect(pick(rig, [0, 0, -8], list)!.ref).toBe('spawn:start')
    expect(pick(rig, [0, 3, -5], list, {}, [3, 0])!.ref).toBe('spawn:start')
    expect(pick(rig, [3, 0, -8], list)!.ref).toBe('zone:here')
  })

  it('gives a light by its sign, whatever is behind', () => {
    const rig = camera({ at: [0, 0, -50] })
    const list = targets([floor], { lights: [{ ref: 'light:0', at: [0, 20, -50] }] })
    expect(pick(rig, [0, 20, -50], list, {}, [6, 5])!.ref).toBe('light:0')
    expect(pick(rig, [0, 20, -50], list, {}, [20, 5])?.ref).not.toBe('light:0')
  })
})

describe('a frame', () => {
  it('holds what lies in it wholly, or in part', () => {
    const rig = camera({ view: 'top', at: [0, 0, 0] })
    const a = box('a', [10, 10, 10], [0, 5, 0]), b = box('b', [10, 10, 10], [30, 5, 0])
    const list = targets([a, b], { lights: [{ ref: 'light:0', at: [0, 30, 20] }] })
    const taken = (from: Vec3, to: Vec3, whole: boolean) => {
      const p = rig.project(from)!, q = rig.project(to)!
      return pickRectangle(list, rig, { x0: p.x, y0: p.y, x1: q.x, y1: q.y }, whole)
    }
    expect(taken([-8, 0, -8], [28, 0, 8], true)).toEqual(['object:a'])
    expect(taken([-8, 0, -8], [28, 0, 8], false)).toEqual(['object:a', 'object:b'])
    expect(taken([-8, 0, -8], [2, 0, 25], false)).toEqual(['object:a', 'light:0'])
  })

  it('meets a slanted outline only where it is, not in its corners', () => {
    const slanted = hullOf([[0, 0], [100, 100], [104, 96], [4, -4]]), line = hullOf([[0, 0], [100, 100]])
    const meets = (outline: Vec2[], x0: number, y0: number, x1: number, y1: number) =>
      meetsRectangle(outline, { x0, y0, x1, y1 })
    for (const outline of [slanted, line]) {
      expect(meets(outline, 40, 40, 60, 60)).toBe(true)
      expect(meets(outline, 70, 10, 90, 30)).toBe(false)
      expect(meets(outline, 10, 70, 30, 90)).toBe(false)
      expect(meets(outline, -50, -50, 200, 200)).toBe(true)
    }
    expect(meets([], -50, -50, 200, 200)).toBe(false)
    expect(narrowest(slanted)).toBeCloseTo(5.66, 1)
    expect(narrowest(hullOf([[0, 0], [10, 0]]))).toBe(0)
    const square = hullOf([[10, 10], [30, 10], [30, 30], [10, 30]])
    expect([[20, 20], [35, 20], [33, 34], [20, 0], [10, 10]].map(([x, y]) => awayFrom(square, x!, y!))).toEqual([0, 5, 5, 10, 0])
    expect(awayFrom(hullOf([[0, 0], [10, 0]]), 5, 7)).toBe(7)
  })
})

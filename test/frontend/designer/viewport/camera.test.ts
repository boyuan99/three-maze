// The camera: that it agrees with three.js, that a gesture keeps the point it began over in its place
// and leaves no drift, that it stays above the ground, and that what is framed fills the free part.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { Vec3 } from '../../../../src/compiler/ir.ts'
import { VIEWS } from '../../../../src/designer/app/workbench.ts'
import type { Pose, Rig } from '../../../../src/designer/viewport/camera.ts'
import { MARGINS } from '../../../../src/designer/viewport/framing.ts'
import { distance } from '../../../../src/designer/viewport/tools/vectors.ts'
import { between, bezier } from '../../../../src/designer/viewport/travel.ts'
import { camera } from './shapes.ts'

const close = (a: readonly number[], b: readonly number[], digits = 6) =>
  a.forEach((v, i) => expect(v).toBeCloseTo(b[i]!, digits))
const placeOf = (rig: Rig, p: Vec3) => { const at = rig.project(p)!; return [at.x, at.y] }

/** Where three itself puts a point on the plate. */
function byThree(rig: Rig, p: Vec3): [number, number] {
  const v = new THREE.Vector3(...p).project(rig.camera)
  return [((v.x + 1) / 2) * rig.width, ((1 - v.y) / 2) * rig.height]
}

describe('the camera', () => {
  it.each(
    VIEWS,
  )('agrees with three on places and rays in the %s view', (view) => {
    const rig = camera({ view, at: [3, 4, -20] })
    for (const p of [[0, 0, 0], [12, 7, -33], [-20, 1, 10]] as Vec3[]) {
      close(placeOf(rig, p), byThree(rig, p))
      const [x, y] = placeOf(rig, p) as [number, number], ray = rig.ray(x, y)
      expect(ray.distanceToPoint(new THREE.Vector3(...p))).toBeLessThan(1e-9)
      expect(ray.direction.length()).toBeCloseTo(1)
      const right = [0, 1, 2].map(i => p[i]! + rig.axes.right[i]! * rig.pixelSize(p)) as Vec3
      expect(placeOf(rig, right)[0]! - x).toBeCloseTo(1, 6)
    }
  })

  it('shows a flat view the right way round', () => {
    // From above north (-Z) is up and east to the right; from a side y is up, and what is right is where it
    // is for who stands there
    const right = { top: [10, 0, 0], front: [10, 0, 0], back: [-10, 0, 0], left: [0, 0, 10], right: [0, 0, -10] }
    const axis = { top: 1, front: 2, back: 2, left: 0, right: 0 }
    for (const view of ['top', 'front', 'back', 'left', 'right'] as const) {
      const rig = camera({ view }), up: Vec3 = view === 'top' ? [0, 0, -10] : [0, 10, 0]
      close(placeOf(rig, right[view] as Vec3), [880, 500])
      close(placeOf(rig, up), [800, 420])
      expect(rig.flat).toEqual({ axis: axis[view] })
    }
  })

  it('turns about a point that keeps its place, whatever the way of the pointer', () => {
    const rig = camera({ at: [0, 0, -50] }), pivot: Vec3 = [12, 3, -80], before = placeOf(rig, pivot)
    const turn = rig.orbit(pivot)
    for (const [dx, dy] of [[40, 10], [300, -40], [-500, 60], [77, 77]] as const) {
      turn(dx, dy)
      close(placeOf(rig, pivot), before)
      // Upright: a vertical line of the world is vertical on the plate at the pivot, and up is up
      const up = placeOf(rig, [pivot[0], pivot[1] + 0.01, pivot[2]])
      expect(up[1]!).toBeLessThan(before[1]!)
      expect(rig.axes.right[1]).toBe(0)
    }
  })

  it('does not drift: a gesture that comes back leaves the camera where it was', () => {
    const rig = camera(), before = rig.save()
    const turn = rig.orbit([20, 0, -30])
    for (let i = 0; i < 2000; i++) turn(400 * Math.sin(i), 300 * Math.cos(1.3 * i))
    turn(0, 0)
    close(rig.save().position, before.position, 9)
    close(rig.save().target, before.target, 9)
    const move = rig.pan([0, 0, 0])
    for (let i = 0; i < 500; i++) move(300 * Math.sin(i), 200 * Math.cos(i))
    move(0, 0)
    close(rig.save().position, before.position, 9)
  })

  it('is out of the hand as soon as something else moves it, as a key does while the button is down', () => {
    for (const [view, begin] of [['front', 'pan'], ['perspective', 'pan'], ['perspective', 'orbit']] as const) {
      const rig = camera({ view }), move = rig[begin]([0, 0, -50])
      move(50, 20)
      rig.setView('top', rig.pose)
      const { pose } = rig
      move(90, 40)
      expect([rig.view, rig.pose], `${view} ${begin}`).toEqual(['top', pose])
    }
  })

  it('stays above the ground and never looks up, passing the vertical without a jump', () => {
    const rig = camera({ at: [0, 0, -50] }), turn = rig.orbit([0, 0, -50])
    let last = [...rig.position]
    for (let dy = 0; dy >= -900; dy -= 5) {
      turn(0, dy)
      expect(rig.position[1]).toBeGreaterThan(0)
      expect(rig.axes.forward[1]).toBeLessThanOrEqual(1e-12)
      expect(Math.hypot(...rig.position.map((v, i) => v - last[i]!))).toBeLessThan(12)
      last = [...rig.position]
    }
    for (let dy = -900; dy <= 900; dy += 5) turn(0, dy)
    expect(rig.axes.forward[1]).toBeCloseTo(-1)
    const x = rig.axes.right[0]
    turn(5, 900)
    expect(Math.abs(rig.axes.right[0] - x)).toBeLessThan(0.05)
    // A pivot high up would swing the camera below the ground
    const high = camera({ at: [0, 0, -50], distance: 400 }), swing = high.orbit([0, 20, 100])
    swing(0, -700)
    expect(high.position[1]).toBeGreaterThan(0)
  })

  it.each(
    VIEWS,
  )('moves and zooms with the point under the pointer in the %s view', (view) => {
    const rig = camera({ view, at: [0, 0, -40] })
    const anchor: Vec3 = [15, 5, -60]
    const [x, y] = placeOf(rig, anchor) as [number, number]
    rig.pan(anchor)(120, -45)
    close(placeOf(rig, anchor), [x + 120, y - 45])
    const size = rig.pixelSize(anchor)
    rig.zoom(anchor, 0.5)
    close(placeOf(rig, anchor), [x + 120, y - 45])
    expect(rig.pixelSize(anchor) / size).toBeCloseTo(0.5)
    for (let i = 0; i < 200; i++) rig.zoom(anchor, 0.8)
    expect(rig.pixelSize(anchor)).toBeGreaterThan(1e-5)
    for (let i = 0; i < 400; i++) rig.zoom(anchor, 1.2)
    // As far away as it goes the scene is still to be seen
    expect(150 / rig.pixelSize(anchor)).toBeGreaterThan(60)
  })

  it.each(
    VIEWS,
  )('fills the free part of the plate with points in the %s view', (view) => {
    const rig = camera({ view }), points: Vec3[] = []
    for (const x of [-46, 46]) for (const y of [0, 10]) for (const z of [-111, -99]) points.push([x, y, z])
    for (const x of [-6, 6]) for (const y of [0, 10]) points.push([x, y, 1])
    rig.place(rig.fit(view, rig.pose, points)!)
    const places = points.map(p => placeOf(rig, p) as [number, number])
    const [x0, x1] = [Math.min(...places.map(p => p[0])), Math.max(...places.map(p => p[0]))]
    const [y0, y1] = [Math.min(...places.map(p => p[1])), Math.max(...places.map(p => p[1]))]
    expect(x0).toBeGreaterThanOrEqual(MARGINS.left - 1e-6)
    expect(x1).toBeLessThanOrEqual(1600 - MARGINS.right + 1e-6)
    expect(y0).toBeGreaterThanOrEqual(MARGINS.top - 1e-6)
    expect(y1).toBeLessThanOrEqual(1000 - MARGINS.bottom + 1e-6)
    // In one direction they fill it, in the other they stand in the middle
    const slack = [
      x0 - MARGINS.left + (1600 - MARGINS.right - x1), y0 - MARGINS.top + (1000 - MARGINS.bottom - y1),
    ]
    expect(Math.min(...slack)).toBeLessThan(1e-6)
    expect(x0 - MARGINS.left).toBeCloseTo(1600 - MARGINS.right - x1, view === 'perspective' ? -2 : 6)
  })

  it('has everything on the plate before it, however low it stands', () => {
    // The scene is small and the ground runs on to the lower edge of the picture
    for (const pitch of [0.05, 0.15, 0.4, 1, Math.PI / 2]) {
      for (const distance of [60, 200, 900]) {
        const rig = camera({ pitch, distance }), { ray } = rig, { near, far } = rig.camera
        const { origin, direction } = ray(800, 999)
        const away = origin.y / -direction.y, [fx, fy, fz] = rig.axes.forward
        const depth = away * (direction.x * fx + direction.y * fy + direction.z * fz)
        expect(near, `pitch ${pitch} distance ${distance}`).toBeLessThan(Math.max(depth, 0.011 * distance))
        expect(far / near).toBeLessThan(2e4)
      }
    }
  })

  it('is remembered and comes back', () => {
    for (const view of VIEWS) {
      const rig = camera({ view, at: [5, 0, -33] })
      const other = camera()
      const saved = JSON.parse(JSON.stringify(rig.save()))
      other.restore(saved)
      expect(other.view).toBe(view)
      for (const p of [[0, 0, 0], [20, 5, -60]] as Vec3[]) close(placeOf(other, p), placeOf(rig, p), 4)
    }
  })

  it('is remembered looking straight down, with what was up in the picture', () => {
    for (const yaw of [0, 0.7, -2, 3]) {
      const rig = camera({ yaw, pitch: Math.PI / 2, at: [5, 0, -33] }), other = camera()
      const saved = JSON.parse(JSON.stringify(rig.save()))
      other.restore(saved)
      expect(other.pose.pitch).toBe(Math.PI / 2)
      for (const p of [[0, 0, 0], [20, 5, -60]] as Vec3[]) close(placeOf(other, p), placeOf(rig, p), 1)
      // A camera that is only near the vertical stays so
      const near = camera({ yaw, pitch: Math.PI / 2 - 0.01 })
      other.restore(near.save())
      expect(other.pose.pitch).toBeCloseTo(Math.PI / 2 - 0.01, 6)
    }
    expect(camera({ yaw: 0, pitch: Math.PI / 2 }).save().position).toEqual([0, 300, 0].map(v => expect.closeTo(v, 9)))
  })

  it('keeps what is in the middle there, at its size, when the plate changes', () => {
    const rig = camera({ at: [0, 0, -50] }), size = rig.pixelSize([0, 0, -50])
    rig.resize(1100, 700)
    close(placeOf(rig, [0, 0, -50]), [550, 350])
    expect(rig.pixelSize([0, 0, -50])).toBeCloseTo(size)
    // Also while a hand turns it
    const turn = rig.orbit([0, 0, -50])
    turn(40, 0)
    rig.resize(1600, 1000)
    turn(60, 0)
    expect(rig.pixelSize([0, 0, -50])).toBeCloseTo(size)
  })

  it('names the place that another view should show', () => {
    const rig = camera({ at: [10, 6, -40] })
    const ahead = (t: number) => rig.position.map((v, i) => v + rig.axes.forward[i]! * t) as Vec3
    const away = distance(rig.position, rig.pose.point), onFloor = (at: Vec3) => at[1] / -rig.axes.forward[1]
    // The camera was brought to a thing 6 cm above the floor, which one sees behind it
    close(rig.lookedAt(ahead(away + onFloor(ahead(away)))), [10, 6, -40])
    // A surface before it is what one looks at
    close(rig.lookedAt(ahead(away - 5)), ahead(away - 5))
    // Moved up across the view, what it was brought to hangs in the air; the scene ends at 20 cm
    rig.pan([10, 6, -40])(0, 300)
    const top = ahead(away), floor = ahead(away + onFloor(top))
    expect(top[1]).toBeGreaterThan(25)
    expect(rig.lookedAt(floor)[1]).toBeCloseTo(20)
    // A flat view shows its middle, at the depth it came with
    expect(camera({ view: 'top', at: [10, 6, -40] }).lookedAt([10, 0, -40])).toEqual([10, 6, -40])
  })

  it.each(
    VIEWS.filter(view => view !== 'perspective'),
  )('leaves the %s view for a perspective that looks the same way, with what one holds in its place', (view) => {
    for (const p of [[20, 0, -60], [10, 8, -40], [-20, 15, 10]] as Vec3[]) {
      const rig = camera({ view, at: [10, 0, -40] }), before = placeOf(rig, p), size = rig.pixelSize(p)
      rig.orbit(p)
      expect(rig.view).toBe('perspective')
      close(placeOf(rig, p), before)
      expect(rig.pixelSize(p)).toBeCloseTo(size)
    }
  })

  it('knows in a flat view how far back the place in the middle is, until it is moved', () => {
    const rig = camera({ view: 'front', at: [10, 6, -40] }), surface: Vec3 = [30, 2, -100]
    expect(rig.lookedAt(surface)).toEqual([10, 6, -40])
    rig.pan([0, 0, 0])(80, 0)
    const before = placeOf(rig, [3, 4, 5])
    close(rig.lookedAt(surface), [0, 6, -100])
    // One does not see that it has learned this, and it does not forget it
    close(placeOf(rig, [3, 4, 5]), before)
    close(rig.lookedAt([0, 0, 0]), [0, 6, -100])
    // One that was read from a file has been moved, for all one knows
    const other = camera()
    other.restore(rig.save())
    close(other.lookedAt([0, 0, 0]), [0, 6, 0])
  })

  it('fits things in the middle of the free part when they are to be no larger than something', () => {
    const points: Vec3[] = [[-6, 0, -40], [6, 10, -30], [0, 4, -20]]
    for (const view of ['perspective', 'front'] as const) {
      const rig = camera({ view }), sizes: number[] = []
      for (const most of [undefined, 1e6, 12]) {
        rig.place(rig.fit(view, rig.pose, points, MARGINS, most)!)
        sizes.push(1 / rig.pixelSize([0, 5, -30]))
        const places = points.map(p => placeOf(rig, p)), middle = [0, 1].map((i) => {
          const all = places.map(place => place[i]!)
          return (Math.min(...all) + Math.max(...all)) / 2
        })
        close(middle, [(MARGINS.left + 1600 - MARGINS.right) / 2, (MARGINS.top + 1000 - MARGINS.bottom) / 2], -1)
      }
      expect(sizes[1]).toBeCloseTo(sizes[0]!)
      expect(sizes[0]).toBeGreaterThan(40)
      expect(sizes[2]! / 12).toBeCloseTo(1, 1)
    }
  })

  it('shows the plan with another side up, remembers it, and has it in no other view', () => {
    const rig = camera({ view: 'top', at: [10, 0, -40] }), p: Vec3 = [20, 0, -60]
    const [x, y] = placeOf(rig, p) as [number, number]
    rig.remember('top', { yaw: Math.PI / 2, pitch: Math.PI / 2 })
    rig.setView('top', rig.pose)
    // A quarter turn clockwise about the middle: what was up is right
    close(placeOf(rig, p), [800 - (y - 500), 500 + (x - 800)])
    expect(rig.flat).toEqual({ axis: 1 })
    close(byThree(rig, p), placeOf(rig, p))
    const saved = JSON.parse(JSON.stringify(rig.save()))
    expect(saved).toMatchObject({ kind: 'top', target: [10, 0, -40], turn: 90 })
    const other = camera()
    other.restore(saved)
    close(placeOf(other, p), placeOf(rig, p))
    // Who goes by the two points of the camera finds the top of the picture ahead
    const [dx, , dz] = saved.target.map((v: number, i: number) => v - saved.position[i])
    close([dx / Math.hypot(dx, dz), dz / Math.hypot(dx, dz)], [rig.axes.up[0], rig.axes.up[2]])
    // Kept while one looks from elsewhere
    rig.setView('front', rig.pose)
    expect(rig.pose.yaw).toBe(0)
    other.restore(rig.save())
    other.setView('top', other.pose)
    expect(other.pose.yaw).toBeCloseTo(Math.PI / 2)
    other.restore({ kind: 'top', position: [0, 300, 0], target: [0, 0, 0], zoom: 5 })
    expect([other.lookOf('top').yaw, other.save().turn]).toEqual([0, undefined])
    close([other.save().position[0], other.save().position[2]], [0, 0])
  })

  it('is lifted to look level at a floor, but no farther', () => {
    const rig = camera(), level: Pose = { yaw: 0.8, pitch: 0, point: [0, 0, -50], scale: 6, lens: 1 }
    const above = rig.above(level), [before, after] = [level, above].map(pose => rig.standing(pose).position)
    expect(before![1]).toBeCloseTo(0)
    expect(after![1]).toBeGreaterThan(0)
    expect(after![1]).toBeLessThan(1)
    expect([above.yaw, above.pitch, after![0], after![2]]).toEqual([level.yaw, level.pitch, before![0], before![2]])
    expect(rig.above(rig.pose)).toBe(rig.pose)
  })
})

describe('a way of the camera', () => {
  it('follows the curve of the stylesheet', () => {
    const ease = bezier(0.16, 1, 0.3, 1)
    expect([ease(0), ease(1)]).toEqual([0, 1])
    // Half-way along the curve's own parameter: x = 0.2975, y = 0.875
    expect(ease(0.2975)).toBeCloseTo(0.875, 6)
    let last = 0
    for (let t = 0; t <= 1; t += 0.01) {
      expect(ease(t)).toBeGreaterThanOrEqual(last)
      last = ease(t)
    }
    expect(bezier(1 / 3, 1 / 3, 2 / 3, 2 / 3)(0.37)).toBeCloseTo(0.37)
  })

  it('goes from pose to pose and turns the short way', () => {
    const a = camera({ at: [0, 0, 0], yaw: 3, distance: 100 }).pose
    const b = camera({ at: [40, 0, 0], yaw: -3, distance: 400 }).pose
    const [start, half, end] = [0, 0.5, 1].map(k => between(a, b, k))
    expect(start).toEqual(a)
    close([...end!.point, end!.scale], [...b.point, b.scale])
    close([...half!.point, half!.scale], [20, 0, 0, a.scale / 2])
    expect(Math.abs(Math.cos(half!.yaw) + 1)).toBeLessThan(1e-9)
  })
})

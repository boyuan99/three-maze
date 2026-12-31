// The view cube: that what one points at is what one sees there, from many directions and against the
// triangles of three.js; where each press leads; that dragging it comes back without a rest; how its words
// lie; and that it finds its place on a plate of any size or leaves it to the drawing.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import type { Vec2, Vec3 } from '../../../../src/experiment/types.ts'
import { COMMANDS } from '../../../../src/designer/app/commands.ts'
import {
  axisBeside, cornersOf, eyeOf, FACES, gripAt, isSame, LETTER, lookFrom, looksFrom, nearestView, neighbours,
  onFace, patchesOf, placeCube, REACH, regionAt, REGIONS, SIGNS, signAt, topTurn, viewOf, wordsFor, wordsOf,
} from '../../../../src/designer/viewport/cube.ts'
import type { Region } from '../../../../src/designer/viewport/cube.ts'
import { hullOf } from '../../../../src/designer/analysis/outline.ts'
import { FIRST } from '../../../../src/designer/viewport/camera.ts'
import { axesFrom, MARGINS } from '../../../../src/designer/viewport/framing.ts'
import { meets } from '../../../../src/designer/viewport/placement.ts'
import { createTravel } from '../../../../src/designer/viewport/travel.ts'
import { camera } from './shapes.ts'

const HALF = 26.5
const DEG = Math.PI / 180
const LOOKS = [0, 7, 15, 35.264, 45, 62, 80, 90].flatMap(pitch =>
  Array.from({ length: 24 }, (_, i) => ({ yaw: (i * 15 + (pitch % 7)) * DEG, pitch: pitch * DEG })))
/** Whether a place of the plate is in a convex outline, by at least so many pixels. */
function inside(outline: readonly Vec2[], [x, y]: Vec2, by = 0): boolean {
  const corners = hullOf(outline)
  return corners.every(([ax, ay], i) => {
    const [bx, by_] = corners[(i + 1) % corners.length]!, length = Math.hypot(bx - ax, by_ - ay)
    return ((bx - ax) * (y - ay) - (by_ - ay) * (x - ax)) / length >= by
  })
}

describe('what lies under a point of the cube', () => {
  /** The same cube in three.js, with a triangle mesh and a camera as far away as the cube's. */
  function byThree(yaw: number, pitch: number, [x, y]: Vec2): Region | null {
    const { right, up, forward } = axesFrom(yaw, pitch), away = Math.sqrt(3) / Math.sin(9.5 * DEG)
    const scale = HALF * (away - 1), at = new THREE.Vector3(...forward).multiplyScalar(-away)
    const way = new THREE.Vector3(...forward)
      .addScaledVector(new THREE.Vector3(...right), x / scale).addScaledVector(new THREE.Vector3(...up), -y / scale)
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2))
    const [hit] = new THREE.Raycaster(at, way.normalize()).intersectObject(mesh)
    if (!hit) return null
    const face = hit.face!.normal.toArray()
    const part = hit.point.toArray().map((v, i) => face[i] || (Math.abs(v) < 0.54 ? 0 : Math.sign(v)))
    // What touches the bottom belongs to the rest of it
    return [part[0], Math.max(0, part[1]!), part[2]] as unknown as Region
  }

  it('is what a ray through the triangles meets, from every direction', () => {
    const met = new Set<string>()
    let beside = 0
    for (const { yaw, pitch } of LOOKS) {
      const axes = axesFrom(yaw, pitch)
      for (let x = -44.3; x < 45; x += 5.1) {
        for (let y = -44.7; y < 45; y += 5.3) {
          const region = regionAt(axes, HALF, x, y), other = byThree(yaw, pitch, [x, y])
          expect(region, `${yaw / DEG} ${pitch / DEG} at ${x} ${y}`).toEqual(other)
          if (region) met.add(region.join())
          else beside++
        }
      }
    }
    expect(met.size).toBe(REGIONS.length)
    expect(beside).toBeGreaterThan(1000)
    expect(REGIONS).toHaveLength(5 + 8 + 4)
  })

  it('is what is drawn and marked there', () => {
    for (const { yaw, pitch } of LOOKS) {
      const axes = axesFrom(yaw, pitch), eye = eyeOf(axes, HALF)
      for (const region of REGIONS) {
        for (const { face, corners } of patchesOf(region)) {
          if (eye.facing(face) <= 0) continue
          const outline = corners.map(eye.at), whole = cornersOf(face).map(eye.at)
          const middle = eye.at([0, 1, 2].map(i => corners.reduce((sum, p) => sum + p[i]!, 0) / 4) as Vec3)
          expect(inside(whole, middle)).toBe(true)
          // Of an edge or a corner the mark is all there is to press; of a face its middle
          if (inside(outline, middle, 1)) {
            expect(isSame(regionAt(axes, HALF, ...middle), region), `${region} ${yaw / DEG} ${pitch / DEG}`).toBe(true)
          }
        }
      }
    }
  })

  it('is seen as the maze is: the face one stands before has its size, what is behind is smaller', () => {
    const eye = eyeOf(axesFrom(0, 0), HALF)
    const [front, back] = [FACES[1]!, FACES[2]!].map(face => cornersOf(face).map(eye.at))
    expect(front!.map(p => p.map(v => Math.abs(v)))).toEqual(Array(4).fill([expect.closeTo(HALF), expect.closeTo(HALF)]))
    expect(Math.abs(back![0]![0])).toBeCloseTo(21.9, 1)
    expect(FACES.map(face => eye.facing(face) > 0)).toEqual([false, true, false, false, false])
    expect(eye.facing(FACES[1]!)).toBeCloseTo(1)
    // However it is turned, it stays in its place
    for (const { yaw, pitch } of LOOKS) {
      const turned = eyeOf(axesFrom(yaw, pitch), HALF)
      for (const p of FACES.flatMap(cornersOf)) expect(Math.hypot(...turned.at(p))).toBeLessThan(42.2)
    }
  })
})

describe('where a press leads', () => {
  it('a face to its flat view, an edge between two of them, a corner between three', () => {
    const rig = camera()
    for (const region of REGIONS) {
      const look = lookFrom(region), { forward } = axesFrom(look.yaw, look.pitch), n = Math.hypot(...region)
      expect(region.map(v => -v / n)).toEqual(forward.map(v => expect.closeTo(v, 9)))
      expect(looksFrom(look, region)).toBe(true)
      expect(REGIONS.filter(other => looksFrom(look, other))).toEqual([region])
      const view = viewOf(region)
      expect(view !== null).toBe(n === 1)
      if (!view) continue
      const flat = rig.lookOf(view)
      expect([Math.cos(flat.yaw), Math.sin(flat.yaw), flat.pitch])
        .toEqual([Math.cos(look.yaw), Math.sin(look.yaw), look.pitch].map(v => expect.closeTo(v, 9)))
    }
    expect(REGIONS.filter(viewOf).map(viewOf).sort()).toEqual(['back', 'front', 'left', 'right', 'top'])
    // The corners are the isometric views
    expect(lookFrom([1, 1, 1])).toEqual({ yaw: expect.closeTo(45 * DEG), pitch: expect.closeTo(35.2644 * DEG, 5) })
  })

  it('never under the floor, and the lower part of an upright edge is that edge', () => {
    expect(REGIONS.every(region => lookFrom(region).pitch >= 0)).toBe(true)
    const axes = axesFrom(30 * DEG, 20 * DEG), eye = eyeOf(axes, HALF)
    expect(regionAt(axes, HALF, ...eye.at([0.97, -0.97, 1]))).toEqual([1, 0, 1])
    expect(regionAt(axes, HALF, ...eye.at([0, -0.97, 1]))).toEqual([0, 0, 1])
  })

  it('to the nearest flat view with Enter', () => {
    expect(nearestView({ yaw: 33 * DEG, pitch: 37 * DEG })).toBe('front')
    expect(nearestView({ yaw: 33 * DEG, pitch: 60 * DEG })).toBe('top')
    expect(nearestView({ yaw: 260 * DEG, pitch: 0 })).toBe('left')
    expect(nearestView({ yaw: -170 * DEG, pitch: 10 * DEG })).toBe('back')
    expect(nearestView({ yaw: 100 * DEG, pitch: 40 * DEG })).toBe('right')
  })

  it('by the triangles to what lies beside a face, also on a plan that is turned', () => {
    const views = (yaw: number, pitch: number) => {
      const sides = neighbours(axesFrom(yaw * DEG, pitch * DEG))
      return sides && [sides.left, sides.up, sides.right, sides.down].map(part => part && viewOf(part))
    }
    expect(views(0, 0)).toEqual(['left', 'top', 'right', null])
    expect(views(180, 0)).toEqual(['right', 'top', 'left', null])
    expect(views(-90, 0)).toEqual(['back', 'top', 'front', null])
    expect(views(0, 90)).toEqual(['left', 'back', 'right', 'front'])
    expect(views(90, 90)).toEqual(['front', 'left', 'back', 'right'])
    expect(views(33, 37)).toBe(null)
    expect(views(15, 90)).toBe(null)
    expect(views(45, 0)).toBe(null)
  })
})

describe('what is said and written', () => {
  it('has the same names on the cube, in the commands and in the hints', () => {
    for (const { view, name } of FACES) {
      expect(COMMANDS.find(({ id }) => id === `view-${view}`)?.title).toBe(`${name} view`)
      expect(name.toLowerCase()).toBe(view)
    }
    expect(REGIONS.map(wordsOf)).toHaveLength(new Set(REGIONS.map(wordsOf)).size)
    expect(wordsOf([1, 1, 1])).toBe('from the front right and above')
    expect(wordsOf([-1, 0, -1])).toBe('from the back left')
    expect(wordsFor({ yaw: 33 * DEG, pitch: 37 * DEG })).toBe('from the front right and above')
    expect(wordsFor({ yaw: 4 * DEG, pitch: 5 * DEG })).toBe('from the front')
    expect(wordsFor({ yaw: 210 * DEG, pitch: 85 * DEG })).toBe('from above')
  })

  it('never stands upside down, nor goes to and fro', () => {
    let turn = 0, changes = 0
    for (let yaw = 0; yaw <= 1080; yaw += 3) {
      const next = topTurn(yaw * DEG, turn)
      if (next !== turn) changes++
      turn = next
      for (const pitch of [15, 40, 90]) {
        const { up } = axesFrom((turn * Math.PI) / 2, Math.PI / 2), eye = eyeOf(axesFrom(yaw * DEG, pitch * DEG), HALF)
        const [x, y] = eye.at([0, 1, 0]), [ux, uy] = eye.at([up[0] / 2, 1, up[2] / 2])
        expect(uy - y).toBeLessThan(0)
        if (pitch === 90) expect(Math.abs(Math.atan2(ux - x, y - uy))).toBeLessThan(55 * DEG)
      }
    }
    expect(changes).toBe(12)
    expect(topTurn(-40 * DEG, 0)).toBe(0)
    expect(topTurn(-60 * DEG, 0)).toBe(3)
  })

  it('lies on its face: what is drawn flat there comes out where the face is', () => {
    for (const { yaw, pitch } of LOOKS) {
      const eye = eyeOf(axesFrom(yaw, pitch), HALF)
      for (const face of FACES) {
        if (eye.facing(face) <= 0.1) continue
        const p = onFace(face, 0.3, -0.2), [a, b, c, d, e, f] = eye.flatOn(p, face.right, face.up)
        // A pixel to the right and one down on the face, against the places themselves
        const [x, y] = eye.at(onFace(face, 0.3 + 1e-4, -0.2)), [u, v] = eye.at(onFace(face, 0.3, -0.2 - 1e-4))
        expect([e, f]).toEqual(eye.at(p).map(value => expect.closeTo(value, 9)))
        const step = 1e-4 * HALF
        expect([a, b, c, d]).toEqual([(x - e) / step, (y - f) / step, (u - e) / step, (v - f) / step]
          .map(value => expect.closeTo(value, 3)))
        // Right is right of up, as in every line of text
        expect(a * d - b * c).toBeGreaterThan(0)
      }
    }
  })
})

describe('the axes beside it', () => {
  const boxOf = ([x, y]: Vec2) =>
    ({ x0: x - LETTER.width, y0: y - LETTER.height, x1: x + LETTER.width, y1: y + LETTER.height })
  const seen = ({ yaw, pitch }: { yaw: number, pitch: number }, half = HALF) => {
    const axes = axesFrom(yaw, pitch), eye = eyeOf(axes, half)
    return { axes, beside: ([0, 1, 2] as const).map(i => axisBeside(eye, half, i)).filter(({ strength }) => strength) }
  }

  it('have letters that the cube never cuts, close to where the axis comes out from behind it', () => {
    let turned = 0
    for (const half of [HALF, 19.5]) {
      for (const look of LOOKS) {
        const { axes, beside } = seen(look, half), what = `${look.yaw / DEG} ${look.pitch / DEG}`
        expect(beside.length).toBeGreaterThan(0)
        for (const { line: [from, to], letter } of beside) {
          const { x0, y0, x1, y1 } = boxOf(letter)
          for (const [x, y] of [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] as const) {
            expect(regionAt(axes, half, x, y), what).toBe(null)
          }
          expect(regionAt(axes, half, ...to), what).toBe(null)
          const [away, way] = [letter, to].map(([x, y]): Vec2 => [x - from[0], y - from[1]]) as [Vec2, Vec2]
          expect(Math.hypot(...away)).toBeCloseTo(11)
          if (Math.abs(away[0] * way[1] - away[1] * way[0]) > 1e-6) turned++
          // Never back over the cube
          expect(away[0] * way[0] + away[1] * way[1], what).toBeGreaterThan(0)
          // In the room that is kept free for them, but for the rim of a letter, and clear of the words above
          expect(Math.max(Math.abs(x0), Math.abs(y0), x1, y1), what).toBeLessThan((half === HALF ? 54 : 42) + 5)
        }
      }
    }
    expect(turned).toBeGreaterThan(20)
  })

  it('are there or not where a press leads, never half, and never on a triangle', () => {
    for (const look of [...REGIONS.map(lookFrom), FIRST.perspective]) {
      const { axes, beside } = seen(look), sides = neighbours(axes), place = placeCube(1034, 892)!
      expect(beside.map(({ strength }) => strength)).toEqual(Array(beside.length).fill(1))
      expect(beside.length).toBe(sides ? 2 : 3)
      if (!sides) continue
      for (const [side, region] of Object.entries(sides)) {
        if (!region) continue
        const [x, y] = signAt(side as keyof typeof sides, place), r = REACH - 2
        const triangle = { x0: x - r, y0: y - r, x1: x + r, y1: y + r }
        for (const { letter } of beside) expect(meets(boxOf(letter), triangle)).toBe(false)
      }
    }
  })
})

describe('its place on the plate', () => {
  it('is at the upper right, below the words, and small where the legend is', () => {
    const large = placeCube(1034, 892)!, small = placeCube(394, 318)!
    expect(large.room).toEqual({ x0: 920, y0: 42, x1: 1028, y1: 150 })
    expect([large.half, small.half]).toEqual([26.5, 19.5])
    // Edges on whole pixels, seen face on
    for (const { x, y, half } of [large, small]) expect([(x - half) % 1, (y + half) % 1]).toEqual([0.5, 0.5])
    expect(placeCube(280, 600)).toBe(null)
    expect(placeCube(600, 220)).toBe(null)
  })

  it('leaves room for the legend below it on every plate: 176 px high, or two columns of 92', () => {
    for (let height = 230; height < 1000; height += 7) {
      for (const width of [290, 394, 559, 560, 1034]) {
        const { room } = placeCube(width, height)!
        const legend = height < 314 ? 92 : 176
        expect(height - 8 - legend - room.y1, `${width} x ${height}`).toBeGreaterThanOrEqual(0)
        // The words for the look stand at the left there, up to 185 px
        expect(room.x0).toBeGreaterThan(185)
      }
    }
  })

  it('has room for every sign beside it, and none lies on another or on the cube', () => {
    for (const place of [placeCube(1034, 892)!, placeCube(394, 318)!]) {
      const { half, room, x, y } = place
      const boxes = SIGNS.map((sign) => {
        const [sx, sy] = signAt(sign, place)
        return { x0: sx - REACH + 1.5, x1: sx + REACH - 1.5, y0: sy - REACH + 1.5, y1: sy + REACH - 1.5 }
      })
      boxes.forEach((box, i) => {
        expect(box.x0 >= room.x0 - x && box.x1 <= room.x1 - x && box.y0 >= room.y0 - y && box.y1 <= room.y1 - y).toBe(true)
        expect(meets(box, { x0: -half, y0: -half, x1: half, y1: half })).toBe(false)
        for (const other of boxes.slice(i + 1)) expect(meets(box, other)).toBe(false)
      })
    }
    expect(MARGINS.top).toBeLessThan(placeCube(1034, 892)!.room.y1)
  })
})

describe('turning the view by the cube', () => {
  it('takes what one has hold of along with the pointer', () => {
    for (const { yaw, pitch } of LOOKS) {
      const axes = axesFrom(yaw, pitch), eye = eyeOf(axes, HALF)
      for (const face of FACES.filter(face => eye.facing(face) > 0.4)) {
        for (const [a, b] of [[0, 0], [0.6, 0.5], [-0.7, -0.4]] as const) {
          const place = onFace(face, a, b), [x, y] = eye.at(place), { round, over } = gripAt(axes, HALF, x, y)
          const after = (dx: number, dy: number) =>
            eyeOf(axesFrom(yaw - dx * round, pitch + dy * over), HALF).at(place)
          const armOf = (way: readonly number[]) => way.reduce((sum, v, i) => sum + v * place[i]!, 0)
          // It goes as far as the finger, unless it is so near the axis that the cube would whirl
          const arms = [armOf([Math.sin(yaw), 0, Math.cos(yaw)]), -armOf(axes.forward)]
          const ways = [after(3, 0)[0] - x, after(0, 3)[1] - y]
          ways.forEach((way, i) => {
            const what = `${face.name} ${yaw / DEG} ${pitch / DEG}`
            if (arms[i]! >= 1) expect(Math.abs(way - 3), what).toBeLessThan(0.7)
            else if (arms[i]! > 0) expect(way, what).toBeGreaterThan(-0.7)
          })
          for (const rate of [round, over]) {
            expect(rate / DEG).toBeGreaterThan(1.1)
            expect(rate / DEG).toBeLessThan(2.6)
          }
        }
      }
    }
    // From the front to the side it takes no more than the width of a face
    expect((gripAt(axesFrom(0, 0), HALF, 0, 0).round * 2 * HALF) / DEG).toBeGreaterThan(90)
  })

  it('comes back without a rest, however far and long it goes', () => {
    const rig = camera(), before = rig.save(), turn = rig.orbit([5, 0, -30], 1)
    for (let i = 0; i < 3000; i++) turn(7 * Math.sin(i), 5 * Math.cos(1.7 * i))
    turn(0, 0)
    const { position, target } = rig.save()
    expect([...position, ...target]).toEqual([...before.position, ...before.target].map(v => expect.closeTo(v, 8)))
  })

  it('goes on from where the camera is when one press follows another, and home stays home', () => {
    const rig = camera(), travel = createTravel(rig, () => false), home = rig.lookOf('perspective')
    const done: string[] = []
    const goal = { point: [0, 0, 0] as Vec3, scale: 5 }
    travel.turnTo('front', { ...FIRST.front, ...goal }, true, () => done.push('front'))
    travel.step(0)
    travel.step(60)
    const there = [...rig.position]
    travel.turnTo('top', { ...FIRST.top, ...goal }, true, () => done.push('top'))
    expect(travel.goal).toEqual({ view: 'top', pose: { ...FIRST.top, ...goal } })
    travel.step(100)
    expect([...rig.position]).toEqual(there.map(v => expect.closeTo(v, 6)))
    travel.step(500)
    expect([rig.view, done]).toEqual(['top', ['top']])
    // Back in perspective one looks as before all that
    expect(rig.lookOf('perspective')).toEqual(home)
  })
})

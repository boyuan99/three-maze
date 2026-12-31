// The map from above (src/console/plan.ts): what becomes a floor, a wall, a block or scenery, shapes as
// three.js draws them, the reward places, ways with fewer points, the arrow, and the picture they fit into.
import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { buildV0Scene, placeV0Camera } from '../../../src/compat/v0/index.ts'
import type { V0Object, V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { arrowOf, isJump, planOf, rewardsOf, viewOf, wayOf } from '../../../src/console/plan.ts'
import type { Bounds, PositionRow } from '../../../src/console/plan.ts'
import { read } from '../repositoryFiles.ts'
import { allMazes, nodeLoaders, readMaze } from '../v0Reference/harness.ts'

type Place = [x: number, y: number, z: number]
const SOLID = { physics: { enabled: true, type: 'static' } }
const at = ([x, y, z]: Place) => ({ position: { x, y, z } })
const box = ([width, height, depth]: Place, middle: Place, more: Partial<V0Object> = SOLID): V0Object =>
  ({ geometry: { type: 'box', width, height, depth }, ...at(middle), ...more })
const turned = (x: number, y: number, z: number) => ({ rotation: { x, y, z } })
const maze = (name: string) => readMaze(allMazes().find(found => found.name === name)!)

/** The points of path data: a disc as the ends of its diameters */
const pointsOf = (d: string) => [...d.matchAll(/[ML](\S+) ([^LZaM]+)/g)].map(([, x, z]) => [Number(x), Number(z)] as const)
/** The box round path data without discs */
function boundsOf(d: string): Bounds {
  const points = pointsOf(d), xs = points.map(([x]) => x), zs = points.map(([, z]) => z)
  return { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) }
}
const rect = (x0: number, z0: number, x1: number, z1: number) => `M${x0} ${z0}L${x1} ${z0}L${x1} ${z1}L${x0} ${z1}Z`

describe('the plan of a maze', () => {
  it('has the floor of a hallway as one shape, its walls, and water at both ends', () => {
    expect(planOf(maze('Hallway04'), [{ z1: -70 }, { z0: 70 }])).toEqual({
      bounds: { x0: -21, x1: 21, z0: -101, z1: 101 },
      floors: [rect(-20, -70, 20, 70) + rect(-20, 70, 20, 100) + rect(-20, -100, 20, -70)],
      rewards: `M-20 -70L-20 -100L20 -100L20 -70Z${rect(-20, 70, 20, 100)}`,
      walls: [
        rect(-21, -70, -20, 70), rect(20, -70, 21, 70), rect(-21, 70, -20, 100), rect(20, 70, 21, 100),
        rect(-21, -100, -20, -70), rect(20, -100, 21, -70), rect(-20, 100, 20, 101), rect(-20, -101, 20, -100)
      ].join(''),
      scenery: '', blocks: '', above: ''
    })
  })

  it('has a pillar as a disc, and a reward place only where there is floor', () => {
    const { walls, rewards, bounds } = planOf(maze('LCorridor'), [{ x0: 55 }])
    expect(walls).toContain('M2 -30a2 2 0 1 1 4 0a2 2 0 1 1 -4 0Z')
    expect(rewards).toBe(rect(55, -83, 73, -57)) // the floor goes on under the walls, and ends at x = 13 in the first arm
    expect(bounds).toEqual({ x0: -13, x1: 73, z0: -83, z1: 13 })
    const within = planOf(maze('LCorridor'), [{ x0: 20, x1: 30, z0: -90, z1: -70 }]).rewards
    expect(boundsOf(within)).toEqual({ x0: 20, x1: 30, z0: -83, z1: -70 })
  })

  it('tells by the height what an object is to the animal, and floors a step apart from each other', () => {
    const objects = [
      box([10, 1, 10], [0, -0.5, 0]), // the floor
      box([4, 1, 4], [20, 0, 0]), // 0.5 higher: it walks up
      box([4, 1, 4], [30, -5.5, 0]), // a pit
      box([2, 1.2, 2], [0, 0.6, -10]), // it sees over it
      box([2, 3.7, 2], [0, 1.85, -20]), // as high as its eye
      box([2, 1, 2], [0, 1.5, -30]), // it passes under it
      box([2, 1, 2], [0, 5, -25], {}) // a lamp
    ]
    expect(planOf({ objects })).toMatchObject({
      floors: [rect(28, -2, 32, 2), rect(-5, -5, 5, 5), rect(18, -2, 22, 2)],
      blocks: rect(-1, -11, 1, -9), walls: rect(-1, -21, 1, -19), above: rect(-1, -31, 1, -29) + rect(-1, -26, 1, -24), scenery: ''
    })
  })

  it('has as scenery what has no physics, even a floor, and leaves out what is far off', () => {
    const objects = [
      box([100, 1, 100], [0, -0.5, 0]),
      box([4, 0.1, 4], [0, 0, 0], {}), // a mark on the floor
      { geometry: { type: 'sphere', radius: 3 }, ...at([55, 1, 0]) },
      { geometry: { type: 'sphere', radius: 400 } }, // a dome
      box([30, 80, 5], [0, 40, -300], {}) // a mountain
    ]
    const { scenery, bounds } = planOf({ objects })
    expect(scenery).toBe(`${rect(-2, -2, 2, 2)}M52 0a3 3 0 1 1 6 0a3 3 0 1 1 -6 0Z`)
    expect(bounds).toEqual({ x0: -50, x1: 58, z0: -50, z1: 50 })
    // Alone it is all there is to see
    expect(planOf({ objects: [box([2, 5, 2], [9, 2, 9], {})] }).bounds).toEqual({ x0: 8, x1: 10, z0: 8, z1: 10 })
    // Far off is more than 12 % of the longer side, on every side: here 24
    const isShown = (x: number, z: number) => planOf({ objects: [box([100, 1, 200], [0, -0.5, 0]), box([2, 2, 2], [x, 1, z], {})] }).scenery !== ''
    for (const [x, z] of [[50, 0], [-50, 0], [0, 100], [0, -100]] as const) {
      const off = (cm: number) => [x + cm * Math.sign(x), z + cm * Math.sign(z)] as const
      expect([isShown(...off(22)), isShown(...off(24))]).toEqual([true, false])
    }
  })

  it('shows a turned object as it is seen, and as it stands in the way', () => {
    const wall = box([10, 8, 1], [0, 4, -20], { ...SOLID, ...turned(0, Math.PI / 4, 0) })
    // Turned to the left, its right end is the far one
    const outline = 'M-3.89 -16.82L3.18 -23.89L3.89 -23.18L-3.18 -16.11Z'
    expect(planOf({ objects: [wall] })).toMatchObject({ walls: outline, scenery: '' })
    expect(planOf({ objects: [{ ...wall, physics: undefined }] })).toMatchObject({ walls: '', scenery: outline })
  })

  it('takes a cone as v0.3 does: it stands in the way as wide as its top', () => {
    const cone = { geometry: { type: 'cylinder', radiusTop: 1, radiusBottom: 3, height: 10 }, ...at([0, 5, 0]), ...SOLID }
    expect(planOf({ objects: [cone] })).toMatchObject({ walls: 'M-1 0a1 1 0 1 1 2 0a1 1 0 1 1 -2 0Z', scenery: 'M-3 0a3 3 0 1 1 6 0a3 3 0 1 1 -6 0Z' })
    // A radius below that is missing is 1
    const spike = { ...cone, geometry: { type: 'cylinder', radiusTop: 0.5, height: 10 } }
    expect(planOf({ objects: [spike] })).toMatchObject({ walls: 'M-0.5 0a0.5 0.5 0 1 1 1 0a0.5 0.5 0 1 1 -1 0Z', scenery: 'M-1 0a1 1 0 1 1 2 0a1 1 0 1 1 -2 0Z' })
  })

  it('takes sizes that are missing as 1, and leaves out what a session leaves out', () => {
    const objects = [
      { geometry: { type: 'box', width: 0, height: 9 }, ...SOLID }, { geometry: { type: 'torus' }, ...SOLID }, { name: 'nothing' } as V0Object
    ]
    expect(planOf({ objects }).walls).toBe(rect(-0.5, -0.5, 0.5, 0.5))
    const nothing = { floors: [], walls: '', scenery: '', rewards: '', bounds: { x0: -10, x1: 10, z0: -10, z1: 10 } }
    expect(planOf({}, [{ z0: 5 }])).toMatchObject(nothing)
  })

  it('outlines turned boxes and cylinders as three.js draws them, and knows how low they reach', () => {
    const turns = [[0.4, 0, 0], [0, 0.9, 0], [0, 0, -0.7], [0.3, 1.1, -2], [Math.PI / 2, 0, 0], [0, 0, Math.PI / 2], [-2.5, 0.2, 0.8]] as Place[]
    for (const [x, y, z] of turns) {
      for (const geometry of [{ type: 'box', width: 6, height: 3, depth: 2 }, { type: 'cylinder', radiusTop: 2, radiusBottom: 2, height: 9 }]) {
        const what = `${geometry.type} ${x} ${y} ${z}`
        const mesh = new THREE.Mesh(geometry.type === 'box' ? new THREE.BoxGeometry(6, 3, 2) : new THREE.CylinderGeometry(2, 2, 9, 256))
        mesh.position.set(5, 0, -7)
        mesh.rotation.set(x, y, z)
        mesh.updateMatrixWorld()
        const { min, max } = new THREE.Box3().setFromObject(mesh, true)
        const planAt = (height: number) => planOf({ objects: [{ geometry, ...at([5, height, -7]), ...turned(x, y, z) }] })
        const { bounds } = planAt(0)
        const expected = { x0: min.x, x1: max.x, z0: min.z, z1: max.z }
        for (const side of ['x0', 'x1', 'z0', 'z1'] as const) expect(Math.abs(bounds[side] - expected[side]), what).toBeLessThan(0.02)
        // Just over the animal's body, and just not
        expect(planAt(1.02 - min.y), what).toMatchObject({ above: expect.stringMatching(/^M/), scenery: '' })
        expect(planAt(0.98 - min.y), what).toMatchObject({ above: '', scenery: expect.stringMatching(/^M/) })
      }
    }
  })

  it('finds the reward places in the settings that the experiment offers to the operator', () => {
    const setting = (name: string, value: number) => ({ name, label: name, unit: 'cm', min: 0, max: 99, value })
    expect(rewardsOf([setting('WATER_DURATION_MS', 70), setting('TRIAL_END_Y', 60)])).toEqual([{ z1: -60 }, { z0: 60 }])
    expect(rewardsOf([setting('TRIAL_END_X', 55)])).toEqual([{ x0: 55 }])
    expect(rewardsOf([])).toEqual([])
    // The names mean this to the experiments
    expect(read('backend/src/hallway_base.py')).toMatch(/def trial_ended\(self\)[^]*?return abs\(self\.position\[1\]\) >= self\.TRIAL_END_Y\n/)
  })

  it('cuts reward places out of turned and round floors too', () => {
    // A ball that is sunk into the ground is walked over; of its disc only the half with x > 0 counts
    const hill = { geometry: { type: 'sphere', radius: 50 }, ...at([0, -49.8, 0]), ...SOLID }
    const { x0, x1, z0, z1 } = boundsOf(planOf({ objects: [hill] }, [{ x0: 0 }]).rewards)
    expect([x0, x1, z0, z1]).toEqual([0, 50, -50, 50])
    expect(planOf({ objects: [hill] }, [{ x0: 60 }]).rewards).toBe('')
  })

  it('takes a moment for 100,000 objects', () => {
    const objects = Array.from({ length: 100_000 }, (_, i) =>
      box([1, 10, 1], [i % 400, i % 2 ? 5 : -5, Math.floor(i / 400)], { ...SOLID, ...(i % 10 ? {} : turned(0, 1, 0)) }))
    const started = performance.now()
    const { walls, floors } = planOf({ objects })
    expect(performance.now() - started).toBeLessThan(4000) // about 0.3 s; more than 10 s if every object asks for all others
    expect(walls.length + floors[0]!.length).toBeGreaterThan(100_000 * 20)
  })
})

describe('the way of the animal', () => {
  const row = (t: number, x: number, z: number, heading = 0): PositionRow => [t, x, z, 0.5, heading, 1]
  /** Every 50 ms a position */
  const walk = (points: Array<[number, number]>) => points.map(([x, z], i) => row(50 * i, x, z))
  const pathOf = (d: string) => d.split('M').slice(1).map(line => pointsOf(`M${line}`))
  const distance = ([px, pz]: readonly [number, number], line: ReadonlyArray<readonly [number, number]>) =>
    Math.min(...line.slice(1).map(([bx, bz], i) => {
      const [ax, az] = line[i]!, square = (bx - ax) ** 2 + (bz - az) ** 2
      const t = Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (pz - az) * (bz - az)) / (square || 1)))
      return Math.hypot(px - ax - t * (bx - ax), pz - az - t * (bz - az))
    }))

  it('keeps only the points where it turns', () => {
    expect(wayOf(walk([[0, 0], [0, -4], [0, -8], [0.2, -12], [0, -16], [4, -16], [8, -16]]))).toBe('M0 0L0 -16L8 -16')
    // There and back, all the way or half of it: the farthest point stays
    expect(wayOf(walk([[0, 0], [0, -4], [0, -8], [0, -4], [0, 0]]))).toBe('M0 0L0 -8L0 0')
    expect(wayOf(walk([[0, 0], [0, -4], [0, -8], [0, -4]]))).toBe('M0 0L0 -8L0 -4')
  })

  it('passes every position within the distance that is asked', () => {
    let heading = 0, x = 0, z = 0
    const rows = Array.from({ length: 1000 }, (_, i) => {
      heading += 0.5 * Math.sin(i * i)
      x += 2 * Math.sin(heading)
      z += 2 * Math.cos(heading)
      return row(50 * i, x, z)
    })
    for (const least of [0.2, 1, 5]) {
      const [line] = pathOf(wayOf(rows, least))
      expect(Math.max(...rows.map(([, px, pz]) => distance([px, pz], line!)))).toBeLessThan(least + 0.01)
      expect(line!.length).toBeLessThan(rows.length / [1.2, 3, 10][[0.2, 1, 5].indexOf(least)]!)
    }
  })

  it('begins a new line where the animal was put back, however late the next position comes', () => {
    const rows = [row(0, 0, -60), row(50, 0, -65), row(100, 0, -70), row(150, 0, 0), row(200, 0, -3), row(1200, 0, -80)]
    expect(wayOf(rows)).toBe('M0 -60L0 -70M0 0L0 -80')
    // The end of a trial at 40 cm with a reward of 300 ms, during which no position comes
    const [end, back, on]: PositionRow[] = [[50, 0, -40, 0.5, 0, 1], [400, 0, 0, 0.5, 0, 2], [450, 0, -3, 0.5, 0, 2]]
    expect(wayOf([row(0, 0, -37), end!, back!, on!])).toBe('M0 -37L0 -40M0 0L0 -3')
    // To the side, within a trial
    expect(wayOf([row(0, 40, 0), row(50, 45, 0), row(100, 0, 0), row(150, 5, 0)])).toBe('M40 0L45 0M0 0L5 0')
    expect(wayOf([row(0, 1, 1)])).toBe('')
    expect(wayOf([])).toBe('')
  })

  it('goes on in another world as a line of its own, and only what lies in one can be asked for', () => {
    const inWorld = (t: number, z: number, world: string): PositionRow => [t, 0, z, 0.5, 0, 1, world]
    // Where the animal leaves one world is close to where it begins in the next
    const rows = [inWorld(0, 0, 'day'), inWorld(50, -4, 'day'), inWorld(100, -5, 'dusk'), inWorld(150, -9, 'dusk'), inWorld(200, -8, 'day'), inWorld(250, -2, 'day')]
    expect([isJump(rows[0]!, rows[1]!), isJump(rows[1]!, rows[2]!)]).toEqual([false, true])
    expect(wayOf(rows)).toBe('M0 0L0 -4M0 -5L0 -9M0 -8L0 -2')
    expect(['day', 'dusk', 'night'].map(world => wayOf(rows, 0.5, world))).toEqual(['M0 0L0 -4M0 -8L0 -2', 'M0 -5L0 -9', ''])
  })
})

describe('the animal and the picture', () => {
  it('points the arrow where the animal looks', async () => {
    const { rig, scene, camera } = await buildV0Scene({ objects: [] }, { aspect: 1, loaders: nodeLoaders })
    for (const heading of [0, 0.7, Math.PI / 2, -2, 7]) {
      placeV0Camera(rig, { x: 3, y: 0.5, z: -8 }, heading)
      scene.updateMatrixWorld(true)
      const ahead = camera.getWorldDirection(new THREE.Vector3())
      const [tip, left, notch, right] = pointsOf(arrowOf([0, 3, -8, 0.5, heading, 1], 10)) as Array<[number, number]>
      expect([tip![0] - 3, tip![1] + 8]).toEqual([expect.closeTo(5.5 * ahead.x, 1), expect.closeTo(5.5 * ahead.z, 1)])
      expect(Math.hypot(left![0] - right![0], left![1] - right![1])).toBeCloseTo(7.6, 1)
      expect(Math.hypot(notch![0] - 3, notch![1] + 8)).toBeCloseTo(2.4, 1)
    }
  })

  /** Where a view shows a place, px */
  const shown = ({ viewBox, transform, width, height }: ReturnType<typeof viewOf>, x: number, z: number) => {
    const [left, top, w, h] = viewBox.split(' ').map(Number) as [number, number, number, number]
    const [u, v] = transform === 'rotate(90)' ? [-z, x] : [x, z]
    expect(width / w).toBeCloseTo(height / h, 1)
    return [(u - left) / w * width, (v - top) / h * height]
  }

  it('lays a long maze on its side, ahead to the right, if it gets larger by that', () => {
    const { bounds } = planOf(maze('Hallway04'))
    const wide = viewOf(bounds, 900, 260)
    expect(wide).toMatchObject({ transform: 'rotate(90)', scale: expect.closeTo(884 / 202, 5) })
    expect([wide.width, wide.height]).toEqual([expect.closeTo(900, 5), expect.closeTo(42 * 884 / 202 + 16, 5)])
    expect(shown(wide, 0, -101)).toEqual([expect.closeTo(892, 0), expect.closeTo(wide.height / 2, 0)])
    expect(shown(wide, 21, 0)[1]).toBeGreaterThan(shown(wide, -21, 0)[1]!) // the right side is below

    const high = viewOf(bounds, 260, 900)
    expect(high.transform).toBe('')
    expect(shown(high, 0, -101)).toEqual([expect.closeTo(high.width / 2, 0), expect.closeTo(8, 0)])
    // The start need not be in the middle
    const uneven = viewOf({ x0: -10, x1: 70, z0: -190, z1: 10 }, 900, 260)
    expect(shown(uneven, -10, 10)).toEqual([expect.closeTo(8, 0), expect.closeTo(8, 0)])
    expect(shown(uneven, 70, -190)).toEqual([expect.closeTo(uneven.width - 8, 0), expect.closeTo(uneven.height - 8, 0)])
    // Not one that is about as wide as long, nor one for which there is no more room on its side
    expect(viewOf({ x0: 0, x1: 60, z0: 0, z1: 90 }, 900, 260).transform).toBe('')
    expect(viewOf(bounds, 500, 450).transform).toBe('')
  })

  it('has a picture for a maze that is a point, and for no room', () => {
    for (const [width, height] of [[300, 200], [0, 0]]) {
      const view = viewOf({ x0: 0, x1: 0, z0: 0, z1: 0 }, width!, height!)
      for (const value of [view.scale, view.width, view.height]) expect(value).toBeGreaterThan(0)
      expect(view.viewBox).not.toContain('NaN')
    }
  })
})

it.each(allMazes())('draws $name', maze => {
  const { floors, bounds } = planOf(readMaze(maze) as V0SceneConfig)
  expect(floors.join('')).not.toBe('')
  expect(Object.values(bounds).every(Number.isFinite)).toBe(true)
})

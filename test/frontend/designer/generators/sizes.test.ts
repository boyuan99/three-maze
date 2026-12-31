// The inner sizes of the generated mazes (src/designer/generators/mazes), measured with rays between
// the compiled walls (./plan.ts) and compared with the parameters: along the axes to the last bits of
// a double, at other angles to the micrometre that coordinates are written to.
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import type { Zone } from '../../../../src/experiment/types.ts'
import {
  generateExperiment, gridSize, isOpen, randomMaze,
} from '../../../../src/designer/generators/index.ts'
import type { ParameterValues, PatternSpec, Segment } from '../../../../src/designer/generators/index.ts'
import { createRandom } from '../../../../src/designer/generators/random.ts'
import { cast, clearance, footprints, gaps, obstacles, widthAt } from './plan.ts'
import type { Footprint, Point } from './plan.ts'

/** Digits after the point that must agree: along the axes, and for walls at other angles. */
const EXACT = 9
const MICROMETRE = 3

function compiled(id: string, values: ParameterValues) {
  const { ir, diagnostics } = compileExperiment(generateExperiment(id, values), { rapierVersion: '0.14.0' })
  expect(diagnostics).toEqual([])
  return { plan: obstacles(footprints(ir!)), zones: ir!.world.zones, primitives: ir!.world.primitives }
}

const walls = (id: string, values: ParameterValues): Footprint[] => compiled(id, values).plan

/** The point some way from the origin in the direction of a heading. */
function out(heading: number, distance: number): Point {
  const a = (heading * Math.PI) / 180
  return [-Math.sin(a) * distance, -Math.cos(a) * distance]
}

/** The size of a wall along its run, as the compiled box has it. */
function lengthOf(plan: Footprint[], id: string): number {
  const [a, b, c] = plan.find(f => f.id === id)!.corners as [Point, Point, Point, Point]
  return Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - b[0], c[1] - b[1]))
}

const PLAIN: PatternSpec = { kind: 'plain', color: '#888888' }
/** Corridors and walls the mazes are measured with. */
const SHAPES = [
  { width: 10, wallThickness: 1, wallHeight: 10 },
  { width: 7.5, wallThickness: 0.4, wallHeight: 10 },
  { width: 16, wallThickness: 2.5, wallHeight: 4 },
]

describe('inner sizes', () => {
  it('of the linear track: the length is the sum of the segments, each with walls of its own', () => {
    const lengths = [12.5, 40, 7.3, 25]
    const segments = lengths.map((length, i): Segment => ({ name: `part${i}`, length, look: PLAIN }))
    for (const shape of SHAPES) {
      const plan = walls('linearTrack', { ...shape, segments, rewards: 'none' })
      expect(clearance(plan, [0, 0], 0) + clearance(plan, [0, 0], 180)).toBeCloseTo(84.8, EXACT)
      let near = 42.4
      for (const [i, length] of lengths.entries()) {
        expect(widthAt(plan, [0, near - length / 2], 0)).toBeCloseTo(shape.width, EXACT)
        // The segment's walls on both sides end where the segment does
        for (const side of ['Left', 'Right']) {
          const zs = plan.find(f => f.id === `part${i}${side}`)!.corners.map(c => c[1])
          const covered = [Math.max(Math.min(...zs), -42.4), Math.min(Math.max(...zs), 42.4)]
          expect(covered[0]).toBeCloseTo(near - length, EXACT)
          expect(covered[1]).toBeCloseTo(near, EXACT)
        }
        near -= length
      }
    }
  })

  it('of the T-maze', () => {
    for (const shape of SHAPES) {
      const { width } = shape, stemLength = 73.5, armLength = 31
      const plan = walls('tMaze', { ...shape, stemLength, armLength })
      expect(widthAt(plan, [0, width / 2 + stemLength / 2], 0)).toBeCloseTo(width, EXACT)
      expect(clearance(plan, [0, 0], 180)).toBeCloseTo(width / 2 + stemLength, EXACT)
      for (const [x, heading] of [[-1, 90], [1, -90]] as const) {
        expect(clearance(plan, [0, 0], heading)).toBeCloseTo(width / 2 + armLength, EXACT)
        expect(widthAt(plan, [x * (width / 2 + armLength / 2), 0], heading)).toBeCloseTo(width, EXACT)
      }
    }
  })

  it('of the Y-maze: three corridors of the same width at the angle asked for', () => {
    for (const shape of SHAPES) {
      const { width, wallThickness } = shape, stemLength = 50, armLength = 40
      for (const armAngle of [60, 90, 120, 145]) {
        const plan = walls('yMaze', { ...shape, armAngle, stemLength, armLength })
        expect(widthAt(plan, [0, 45], 0)).toBeCloseTo(width, EXACT)
        for (const heading of [armAngle / 2, -armAngle / 2]) {
          const end = clearance(plan, [0, 0], heading)
          // As far as the arm is long, its walls stand one arm's width apart, and no farther in
          for (const back of [0.5, armLength / 2, armLength - 0.01]) {
            const free = widthAt(plan, out(heading, end - back), heading)
            expect(free, `${armAngle} degrees, ${back} cm from the end`).toBeCloseTo(width, MICROMETRE)
          }
        }
        // The shorter wall of an arm is as long as the arm; the one on the left fills the corner at the end
        const inner = (id: string) => lengthOf(plan, id), filled = (id: string) => inner(id) - wallThickness
        const left = Math.min(filled('leftArmOuter'), inner('leftArmInner'))
        const right = Math.min(filled('rightArmInner'), inner('rightArmOuter'))
        for (const length of [left, right]) expect(length).toBeCloseTo(armLength, MICROMETRE)
        expect(lengthOf(plan, 'stemLeft')).toBeCloseTo(stemLength, MICROMETRE)
        // A post rounds off each corner of the fork: around the point where the outer faces of two walls
        // meet, and just about as far as their inner faces
        const posts = plan.filter(f => f.circle).map(f => f.circle!)
        expect(posts.length).toBe(3)
        for (const { centre: [x, z], radius } of posts) {
          const ends = plan.filter(f => f.corners.some(c => Math.hypot(c[0] - x, c[1] - z) < 1e-3))
          expect(ends.length, 'walls that meet at the post').toBe(2)
          expect(radius / wallThickness).toBeGreaterThan(0.95)
          expect(radius / wallThickness).toBeLessThan(1)
        }
      }
    }
  })

  it('of the two arms of a T, a Y and a figure eight are the same to the last digit', () => {
    const random = createRandom(6)
    for (let i = 0; i < 300; i++) {
      const id = ['tMaze', 'yMaze', 'figureEight'][i % 3]!
      // Sizes to the micrometre: halves of them must be rounded alike on both sides
      const size = (from: number, to: number) => from + random.below(1e4 * (to - from)) / 1e4
      const { zones } = generateExperiment(id, {
        width: size(3, 20), armLength: size(30, 80), goalLength: size(5, 20), armAngle: size(60, 160),
      }).worlds.maze!
      const [left, right] = Object.values(zones!) as [Zone, Zone]
      const [x, y, z] = left.position
      expect(right).toEqual({ ...left, position: [-x, y, z], ...(left.yaw ? { yaw: -left.yaw } : {}) })
    }
  })

  it('of the plus maze', () => {
    for (const shape of SHAPES) {
      const { width } = shape, armLength = 27.25, middle = width / 2 + armLength / 2
      const plan = walls('plusMaze', { ...shape, armLength })
      const arms: Array<[number, Point]> =
        [[0, [0, -middle]], [90, [-middle, 0]], [180, [0, middle]], [270, [middle, 0]]]
      for (const [heading, at] of arms) {
        expect(clearance(plan, [0, 0], heading)).toBeCloseTo(width / 2 + armLength, EXACT)
        expect(widthAt(plan, at, heading)).toBeCloseTo(width, EXACT)
      }
    }
  })

  it('of the radial arm maze: arm widths and lengths, and the hub from mouth to mouth', () => {
    for (const arms of [3, 5, 6, 8, 11, 12]) {
      for (const hubSize of [5, 75]) {
        const plan = walls('radialArm', { arms, hubSize, armLength: 33 })
        // The hub is the smallest that has room for the arms, or the size asked for
        const hub = Math.max(hubSize, 12 / Math.tan(Math.PI / arms))
        for (let i = 0; i < arms; i++) {
          const heading = (-360 * i) / arms, end = clearance(plan, [0, 0], heading)
          const width = (back: number) => widthAt(plan, out(heading, end - back), heading)
          expect(end, `arm ${i + 1} of ${arms}`).toBeCloseTo(hub / 2 + 33, 1)
          for (const back of [0.5, 16, 32.9]) expect(width(back)).toBeCloseTo(10, MICROMETRE)
          expect(width(33.3), 'the hub is wider than an arm').toBeGreaterThan(10.4)
        }
        if (hubSize === 75) expect(clearance(plan, [0, 0], 0) - 33).toBeCloseTo(37.5, MICROMETRE)
      }
    }
  })

  it('of the open field, square, rectangular and round', () => {
    const square = walls('openField', { shape: 'square', size: 47 })
    const rectangle = walls('openField', { shape: 'rectangle', sizeX: 90, sizeZ: 35.5, cueCard: false })
    for (const heading of [0, 90, 180, 270]) {
      expect(clearance(square, [0, 0], heading)).toBeCloseTo(23.5, EXACT)
      expect(clearance(rectangle, [0, 0], heading)).toBeCloseTo(heading % 180 === 0 ? 17.75 : 45, EXACT)
    }
    for (const sides of [8, 32, 72]) {
      const ring = walls('openField', { shape: 'round', size: 81, sides })
      const rays = Array.from({ length: 360 }, (_, i) => clearance(ring, [0, 0], i + 0.5))
      // From the middle of a side to a corner of the polygon, where a ray may just meet the post behind it
      expect(Math.min(...rays)).toBeGreaterThan(40.5 - 1e-3)
      expect(Math.max(...rays)).toBeLessThan(40.5 / Math.cos(Math.PI / sides) + 0.06)
      for (let i = 0; i < sides; i++) {
        expect(clearance(ring, [0, 0], (360 * i) / sides)).toBeCloseTo(40.5, MICROMETRE)
      }
    }
  })

  it('of the figure-eight maze: every corridor of the loop', () => {
    for (const shape of SHAPES) {
      const { width } = shape, stemLength = 66, armLength = 45
      const plan = walls('figureEight', { ...shape, stemLength, armLength })
      const x = armLength, z = stemLength / 2 + width / 2 // the middle lines of the outer corridors
      for (const at of [0, x, -x]) expect(widthAt(plan, [at, 0], 0)).toBeCloseTo(width, EXACT)
      const between = (width / 2 + armLength) / 2
      for (const at of [[between, z], [-between, z], [between, -z], [-between, -z]] as Point[]) {
        expect(widthAt(plan, at, 90)).toBeCloseTo(width, EXACT)
      }
      expect(clearance(plan, [0, z], 90)).toBeCloseTo(width / 2 + armLength, EXACT)
      const both = clearance(plan, [0, 0], 0) + clearance(plan, [0, 0], 180)
      expect(both).toBeCloseTo(stemLength + 2 * width, EXACT)
      // The blocks beside the stem are as long as the stem
      const before = clearance(plan, [-between, z], 0), behind = clearance(plan, [-between, -z], 180)
      expect(2 * z - before - behind).toBeCloseTo(stemLength, EXACT)
    }
  })

  it.each<[string, ParameterValues, string, number, string]>([
    ['linearTrack', {}, 'rewardFar', 0, 'farWall'],
    ['linearTrack', {}, 'rewardNear', 180, 'nearWall'],
    ['tMaze', {}, 'goalLeft', 90, 'leftArmEnd'],
    ['tMaze', {}, 'goalRight', -90, 'rightArmEnd'],
    ['yMaze', { armAngle: 90 }, 'goalLeft', 45, 'leftArmEnd'],
    ['yMaze', { armAngle: 90 }, 'goalRight', -45, 'rightArmEnd'],
    ['plusMaze', {}, 'eastEnd', -90, 'eastEnd'],
    ['plusMaze', {}, 'southEnd', 180, 'southEnd'],
    ['radialArm', {}, 'arm2End', -45, 'arm2End'],
    ['radialArm', {}, 'arm7End', 90, 'arm7End'],
    ['serpentine', { lanes: 5 }, 'goal', 0, 'goalWall'],
    ['serpentine', { lanes: 4 }, 'goal', 180, 'goalWall'],
    ['sTrack', {}, 'goal', -90, 'goalWall'],
    ['sTrack', { form: 'winding', swings: 1 }, 'goal', -30, 'goalWall'],
  ])('of a zone with a reward: in the %s %j, %s ends at the end wall', (id, values, zone, heading, wall) => {
    const { plan, zones } = compiled(id, { ...values, goalLength: 13, rewardLength: 13 })
    const [x, , z] = zones[zone]!.position, hit = cast(plan, [x, z], out(heading, 1))
    expect(hit?.id).toBe(wall)
    expect(hit?.distance).toBeCloseTo(6.5, MICROMETRE)
  })

  it('of the stretches of wall that have a look of their own', () => {
    /** Checks from where to where a wall goes along x. */
    const expectWall = (plan: Footprint[], id: string, from: number, to: number) => {
      const xs = plan.find(f => f.id === id)!.corners.map(c => c[0])
      expect(Math.min(...xs), id).toBeCloseTo(from, EXACT)
      expect(Math.max(...xs), id).toBeCloseTo(to, EXACT)
    }
    for (const shape of SHAPES) {
      const { width, wallThickness } = shape, w = width / 2, armLength = 44, end = w + armLength
      expectWall(walls('tMaze', { ...shape, armLength }), 'junctionWall', -w, w)
      const eight = walls('figureEight', { ...shape, armLength })
      expectWall(eight, 'junctionWall', -w, w)
      expectWall(eight, 'leftRewardFar', -end, -end + width)
      expectWall(eight, 'rightRewardFar', end - width, end + wallThickness) // it fills the corner
    }
    expectWall(walls('openField', { size: 50, cueWidth: 13 }), 'cueCard', -6.5, 6.5)
  })

  it('of the serpentine: lanes as wide and long as asked, and a gap of one lane width at every turn', () => {
    for (const shape of SHAPES) {
      const { width, wallThickness } = shape, laneLength = 58, nearEnd = laneLength / 2 - 0.1
      for (const lanes of [2, 3, 6]) {
        const plan = walls('serpentine', { ...shape, lanes, laneLength })
        const left = -(lanes * width + (lanes - 1) * wallThickness) / 2
        for (let i = 0; i < lanes; i++) {
          const x = left + i * (width + wallThickness) + width / 2
          expect(widthAt(plan, [x, 0], 0)).toBeCloseTo(width, EXACT)
          expect(clearance(plan, [x, 0], 0) + clearance(plan, [x, 0], 180)).toBeCloseTo(laneLength, EXACT)
          if (i === lanes - 1) continue
          // The wall on the lane's right ends one lane width before the far end, or before the near one
          const far = i % 2 === 0, wall = x + (width + wallThickness) / 2
          const gap = clearance(plan, [wall, far ? -nearEnd : nearEnd], far ? 180 : 0)
          expect(gap, 'the gap at the turn').toBeCloseTo(width - 0.1, EXACT)
          const beside = clearance(plan, [x, far ? nearEnd : -nearEnd], -90)
          expect(beside, 'closed at the other end').toBeCloseTo(width / 2, EXACT)
        }
      }
    }
  })

  it('of the grid maze: from every open cell to the next closed one, in all four directions', () => {
    for (const seed of [1, 2, 3, 4]) {
      const cells = randomMaze(seed, { columns: 11, rows: 7, loops: seed })
      const { columns, rows } = gridSize(cells)
      for (const [cellSize, wallThickness] of [[10, 1], [6.5, 3.25]] as const) {
        const plan = walls('gridMaze', { cells, cellSize, wallThickness })
        for (let row = 0; row < rows; row++) {
          for (let column = 0; column < columns; column++) {
            if (!isOpen(cells, column, row)) continue
            const at: Point = [(column + 0.5 - columns / 2) * cellSize, (row + 0.5 - rows / 2) * cellSize]
            for (const [heading, dx, dy] of [[0, 0, -1], [90, -1, 0], [180, 0, 1], [270, 1, 0]] as const) {
              let free = 0
              while (isOpen(cells, column + (free + 1) * dx, row + (free + 1) * dy)) free++
              expect(clearance(plan, at, heading)).toBeCloseTo((free + 0.5) * cellSize, EXACT)
            }
          }
        }
      }
    }
  })

  it('of the room', () => {
    const plan = walls('room', { sizeX: 33.3, sizeZ: 71 })
    expect(widthAt(plan, [0, 0], 0)).toBeCloseTo(33.3, EXACT)
    expect(widthAt(plan, [0, 0], 90)).toBeCloseTo(71, EXACT)
  })

  it('of the corridor to insert, whichever ends are closed, and of the opening in a wall', () => {
    for (const shape of SHAPES) {
      const corridor = (ends: string) => walls('corridor', { ...shape, corridorLength: 26, ends })
      for (const [ends, ahead, behind] of [
        ['open', Infinity, Infinity], ['far', 13, Infinity], ['both', 13, 13],
      ] as const) {
        const plan = corridor(ends)
        for (const z of [-12.99, 0, 12.99]) expect(widthAt(plan, [0, z], 0)).toBeCloseTo(shape.width, EXACT)
        expect(clearance(plan, [0, 0], 0)).toBeCloseTo(ahead, EXACT)
        expect(clearance(plan, [0, 0], 180)).toBeCloseTo(behind, EXACT)
      }
      // Closed corners: from within, one sees out through the open end only, which is behind
      expect(gaps(corridor('both'), [1, 3])).toEqual([])
      const seen = gaps(corridor('far'), [1, 3])
      expect(seen.length).toBeGreaterThan(0)
      expect(Math.min(...seen.map(Math.abs))).toBeGreaterThan(130)
      const { wallThickness } = shape
      const plan = walls('doorway', { wallThickness, wallLength: 31, opening: 6.5, offset: -4 })
      expect(widthAt(plan, [-4, 0], 0)).toBeCloseTo(6.5, EXACT)
      expect(clearance(plan, [-4, 0], 90)).toBeCloseTo(3.25, EXACT)
      expect(lengthOf(plan, 'doorwayLeft') + 6.5 + lengthOf(plan, 'doorwayRight')).toBeCloseTo(31, EXACT)
    }
  })

  it('of the cue panels: a row in the middle, with the same gaps, off the wall and the floor', () => {
    const lengths = [6, 9.5, 3]
    const panels = lengths.map((length, i): Segment => ({ name: `p${i}`, length, look: PLAIN }))
    const { primitives } = compiled('cuePanels', { panels, panelHeight: 7, gap: 2.5, base: 1.5, offset: 0.2 })
    let left = -(18.5 + 2 * 2.5) / 2
    for (const [i, length] of lengths.entries()) {
      const { shape, position } = primitives.find(p => p.id === `p${i}`)!
      expect(shape).toEqual({ kind: 'plane', size: [length, 7] })
      expect(position).toEqual([left + length / 2, 5, 0.2])
      left += length + 2.5
    }
  })
})

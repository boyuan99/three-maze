import { describe, expect, it } from 'vitest'
import type { Vec2, Vec3, WallNode } from '../../../../../src/experiment/types.ts'
import type { Bounds } from '../../../../../src/designer/core/geometry.ts'
import { planWalls } from '../../../../../src/designer/core/corners.ts'
import { DEFAULT_SNAP, snapLines } from '../../../../../src/designer/core/snapping.ts'
import {
  atLength,
  besideFloors,
  cornerAngle,
  land,
  outsideOf,
  wallsOf,
} from '../../../../../src/designer/viewport/tools/chain.ts'
import type { Piece } from '../../../../../src/designer/viewport/tools/chain.ts'
import {
  freeWay,
  headingOf,
  obstaclesAt,
  passageAt,
  sensibleHeading,
} from '../../../../../src/designer/viewport/tools/corridor.ts'
import { wallAngle } from '../../../../../src/designer/viewport/tools/ends.ts'
import { groundAt } from '../../../../../src/designer/viewport/tools/sheet.ts'
import { thingsUnder } from '../../../../../src/designer/viewport/tools/stack.ts'
import { placeOnLine, placeOnPlane } from '../../../../../src/designer/viewport/tools/vectors.ts'
import {
  faceOf,
  facing,
  isSameFace,
  openPart,
  placeOnFace,
  yawOut,
} from '../../../../../src/designer/viewport/tools/walls.ts'
import { generateExperiment } from '../../../../../src/designer/generators/index.ts'
import { bench, experiment } from './bench.ts'

const box = (x0: number, z0: number, x1: number, z1: number, y0 = 0, y1 = 10): Bounds => ({
  min: [x0, y0, z0],
  max: [x1, y1, z1],
})
const wall = (id: string, from: Vec2, to: Vec2, more: Partial<WallNode> = {}): WallNode => ({
  type: 'wall',
  id,
  from,
  to,
  height: 10,
  ...more,
})

describe('lines of sight', () => {
  const sight = {
    origin: [0, 10, 0] as [number, number, number],
    direction: [0, -Math.SQRT1_2, -Math.SQRT1_2] as [number, number, number],
  }

  it('pass a line and a plane somewhere, or not at all', () => {
    // It goes down at 45 degrees and meets the floor 10 before the eye
    expect(placeOnPlane(sight, [0, 0, 0], [0, 1, 0])!.map(v => Number(v.toFixed(9)) + 0)).toEqual([0, 0, -10])
    expect(placeOnPlane(sight, [0, 20, 0], [0, 1, 0])).toBeNull()
    expect(placeOnLine(sight, [0, 0, -4], [0, 1, 0])).toBeCloseTo(6)
    expect(placeOnLine(sight, [3, 0, 0], [0, 0, -1])).toBeCloseTo(10)
    expect(placeOnLine(sight, [0, 0, 0], sight.direction)).toBeNull()
  })
})

describe('the corners of a chain of walls', () => {
  const lines = snapLines([box(20, -30, 21, 30)])
  const around = {
    lines,
    walls: planWalls({
      ...{ file: experiment([]), worldId: 'maze', unit: 'cm' as const },
      world: experiment([wall('w', [20.5, -30], [20.5, 30])]).worlds.maze!,
    }),
    floors: { bounds: [], half: 0.5 },
  }
  const from = (corners: Vec2[], wanted: Vec2, typed: number | null = null) =>
    land(wanted, corners, around, DEFAULT_SNAP, 1.5, typed)

  it('land on ends, then on steps of the angle as far as a face or a whole length', () => {
    expect(from([[0, 0]], [20.1, 29.2])).toMatchObject({ at: [20.5, 30], on: 'end' })
    expect(from([[0, 0.3]], [9.8, 0.9])).toMatchObject({ at: [10, 0.3], on: null })
    // To the wall's face along x, with the guide along it
    expect(from([[0, 0]], [19.2, 0.4])).toMatchObject({ at: [20, 0], guides: [{ axis: 0, at: 20 }] })
    // At 45 degrees: where that way meets the face
    const slanted = from([[0, 0]], [19.6, 20.3])
    expect(slanted.at).toEqual([20, 20])
    expect(slanted.guides).toMatchObject([{ axis: 0, at: 20 }])
    // At 30 degrees a whole number of cm
    const [x, z] = from([[0, 0]], [8.7, 5.1]).at
    expect([Math.hypot(x, z), (Math.atan2(z, x) * 180) / Math.PI]).toEqual([
      expect.closeTo(10, 5),
      expect.closeTo(30, 4),
    ])
  })

  it('close on the first corner once there are two pieces', () => {
    const square: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 10],
    ]
    expect(from(square, [0.7, 0.9])).toMatchObject({ at: [0, 0], on: 'first' })
    expect(from(square.slice(0, 2), [0.4, 0.3]).on).toBeNull()
    expect(from([...square, [0, 10]], [0, 6], 10)).toEqual({ at: [0, 0], on: 'first', guides: [] })
    expect(land([3.21, 4.56789], square, around, { ...DEFAULT_SNAP, enabled: false }, 1, null)).toEqual({
      at: [3.21, 4.568],
      on: null,
      guides: [],
    })
  })

  it('have an angle and an exact length', () => {
    expect([
      cornerAngle([0, 0], [10, 0], [10, 5]),
      cornerAngle([0, 0], [10, 0], [20, 0]),
      cornerAngle([0, 0], [10, 0], [5, 5]),
    ]).toEqual([90, 180, 45])
    expect(atLength([1, 1], [4, 5], 10)).toEqual([7, 9])
    // Seen from above, with -z up: along x and then toward the viewer is a turn to the right
    const turn: Vec2[] = [
      [0, 0],
      [10, 0],
      [10, 5],
    ]
    expect([outsideOf(turn), outsideOf([...turn].reverse()), outsideOf(turn.slice(0, 2))]).toEqual([-1, 1, 0])
    expect([
      wallAngle([0, 0], [5, 0]),
      wallAngle([0, 0], [0, 5]),
      wallAngle([0, 0], [5, -5]),
      wallAngle([5, -5], [0, 0]),
    ]).toEqual([0, 90, 45, 45])
  })

  it('are filled by one wall each where they are square, with no gap and no overlap', () => {
    /** What a wall along an axis covers on the plan. */
    const rectangle = ({ from, to }: Piece, thickness: number) => {
      const [wide, deep] = from[0] === to[0] ? [thickness / 2, 0] : [0, thickness / 2]
      return {
        x: [Math.min(from[0], to[0]) - wide, Math.max(from[0], to[0]) + wide] as const,
        z: [Math.min(from[1], to[1]) - deep, Math.max(from[1], to[1]) + deep] as const,
      }
    }
    const room: Vec2[] = [
      [0, 0],
      [12, 0],
      [12, 8],
      [0, 8],
      [0, 0],
    ]
    for (const corners of [room, [...room].reverse()]) {
      for (const thickness of [1, 3]) {
        const half = thickness / 2
        const walls = wallsOf(corners, thickness).map(piece => rectangle(piece, thickness))
        // Between the outline and the room itself every point belongs to one wall, any other to none
        const wrong: Vec2[] = []
        for (let x = -2.05; x < 14.1; x += 0.1) {
          for (let z = -2.05; z < 10.1; z += 0.1) {
            const outer = x > -half && x < 12 + half && z > -half && z < 8 + half
            const inner = x > half && x < 12 - half && z > half && z < 8 - half
            const covered = walls.filter(w => x > w.x[0] && x < w.x[1] && z > w.z[0] && z < w.z[1]).length
            if (covered !== (outer && !inner ? 1 : 0)) wrong.push([x, z])
          }
        }
        expect(wrong).toEqual([])
      }
    }
    // What is not square ends in the middle of the corner; what is hardly longer than wide stays whole
    expect(
      wallsOf(
        [
          [0, 0],
          [10, 0],
          [20, 10],
          [20, 11],
        ],
        1,
      ),
    ).toEqual([
      { from: [0, 0], to: [10, 0] },
      { from: [10, 0], to: [20, 10] },
      { from: [20, 10], to: [20, 11] },
    ])
    expect(
      wallsOf(
        [
          [0, 0],
          [10, 0],
          [10, 1.5],
        ],
        1,
      )[1],
    ).toEqual({ from: [10, 0], to: [10, 1.5] })
    expect(
      wallsOf(
        [
          [3, 4],
          [3, 4],
        ],
        1,
      ),
    ).toEqual([])
  })

  it('stand beside a floor by half a wall, but on the lines of everything else', () => {
    const slab = box(-5, -50, 5, 50, -1, 0)
    const both = snapLines([slab, box(8, 0, 9, 10)])
    const beside = besideFloors(both, new Set([slab]), 0.5)
    expect(beside.x.map(line => line.at)).toEqual([-5.5, 0, 5.5, 8, 8.5, 9])
    expect(beside.z.map(line => line.at)).toEqual([-50.5, 0, 50.5, 0, 5, 10])
  })
})

describe('a corner at the edge of a floor', () => {
  const floors = { bounds: [box(-20, -20, 20, 20, -1, 0), box(20, -5, 60, 5, -1, 0)], half: 0.5 }
  const lines = besideFloors(snapLines(floors.bounds), new Set(floors.bounds), 0.5)
  const at = (x: number, z: number, reach: number, corners: Vec2[] = []) =>
    land([x, z], corners, { lines, walls: [], floors }, DEFAULT_SNAP, reach, null).at

  it('lands beside it, however near one is and wherever on the edge one points', () => {
    for (const reach of [0.05, 0.3, 1.5]) {
      for (const [x, z] of [[-20, 20], [-20.4, 20.1], [-20.5, 20.5], [-20, 20.4]] as const) {
        expect(at(x, z, reach), `${x} ${z} within ${reach}`).toEqual([-20.5, 20.5])
      }
      // The next one along the edge, and round the next corner
      expect(at(20, 20.2, reach, [[-20.5, 20.5]])).toEqual([20.5, 20.5])
      expect(at(20.1, -20, reach, [[-20.5, 20.5], [20.5, 20.5]])).toEqual([20.5, -20.5])
    }
    // Close by, a place clearly inside is a place inside
    expect(at(-19, 18, 0.05)).toEqual([-19, 18])
  })

  it('is no corner at an edge where the next floor begins', () => {
    expect(at(20, 0, 0.05)).toEqual([20, 0])
    expect(at(20, 12, 0.05)).toEqual([20.5, 12])
    // Far beyond the end of the edge there is none either
    expect(at(20, 40, 0.05)).toEqual([20, 40])
  })
})

describe('passages', () => {
  const maze = () => bench(generateExperiment('tMaze'))

  it('are found by the nearest wall, with the ways out', () => {
    const { stage } = maze()
    const stem = passageAt(obstaclesAt(stage, 0), [1, 60])!
    expect([stem.width, stem.right + stem.left, stem.ahead, stem.back]).toEqual([10, 10, 65, 45])
    expect(stem.along.map(v => Math.round(v) + 0)).toEqual([0, -1])
    expect(passageAt(obstaclesAt(stage, 0), [500, 500])).toBeNull()
    // Seen by somebody on a floor 20 higher there is nothing in the way
    expect(obstaclesAt(stage, 20)).toEqual([])
  })

  it('may run at any angle', () => {
    const arm = bench(
      experiment([
        {
          type: 'group',
          id: 'arm',
          yaw: 30,
          children: [wall('l', [-5.5, 0], [-5.5, -40]), wall('r', [5.5, 0], [5.5, -40])],
        },
      ]),
    )
    const { along, width } = passageAt(obstaclesAt(arm.stage, 0), [-5, -8.66])!
    expect(width).toBeCloseTo(10, 6)
    expect(Math.abs(headingOf(along) % 180)).toBeCloseTo(30, 6)
    expect(freeWay(obstaclesAt(arm.stage, 0), [0, -30], [0, 1])).toBeLessThan(40)
  })

  it('are longer than wide: a room is none', () => {
    const roomOf = (wide: number, long: number) => {
      const [x, z] = [wide / 2 + 0.5, long / 2 + 0.5]
      const { stage } = bench(experiment([
        wall('left', [-x, -z], [-x, z]), wall('right', [x, -z], [x, z]),
        wall('far', [-x, -z], [x, -z]), wall('near', [-x, z], [x, z]),
      ]))
      return passageAt(obstaclesAt(stage, 0), [wide / 2 - 3, 2])
    }
    expect(roomOf(39, 39)).toBeNull()
    expect(roomOf(30, 38)).toBeNull()
    expect(roomOf(30, 90)!.width).toBeCloseTo(30)
    // A narrow stub is one, however short
    expect(roomOf(10, 12)!.width).toBeCloseTo(10)
  })

  it('say where an animal looks: out of a dead end, along the corridor, to the middle', () => {
    const { stage } = maze()
    expect([
      sensibleHeading(stage, [0, 100], 0),
      sensibleHeading(stage, [-40, 0], 0),
      sensibleHeading(stage, [40, 1], 0),
    ]).toEqual([0, -90, 90])
    expect(sensibleHeading(bench(experiment([])).stage, [0, 0], 0)).toBe(0)
  })
})

describe('the ground', () => {
  it('is the highest floor or box at a place, but no wall', () => {
    const { stage } = bench(
      experiment([
        { type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0] },
        { type: 'box', id: 'stand', size: [10, 3, 10], position: [0, 1.5, 0] },
        wall('w', [10, -5], [10, 5]),
      ]),
    )
    expect([
      groundAt(stage, 0, 0, 20),
      groundAt(stage, 12, 0, 20),
      groundAt(stage, 10, 0, 20),
      groundAt(stage, 90, 0, 20),
      groundAt(stage, 0, 0, 1),
    ]).toEqual([3, 0, 0, 0, 0])
  })
})

describe('faces', () => {
  it('face out of the wall, with right and up as one sees them', () => {
    const { stage } = bench(experiment([wall('w', [0, 0], [40, 0])]))
    const front = faceOf(stage, 'object:w', [0, 0, 1])!
    const back = faceOf(stage, 'object:w', [0, 0, -1])!
    expect(front).toMatchObject({
      width: 40,
      height: 10,
      right: [1, 0, 0],
      up: [0, 1, 0],
      center: [20, 5, 0.5],
    })
    expect(back.right.map(v => v + 0)).toEqual([-1, 0, 0])
    expect([yawOut(front.out), yawOut(back.out), yawOut([1, 0, 0])]).toEqual([0, 180, 90])
    expect(facing(front)).toEqual([1, 0, 0, 0, 1, 0, 0, 0, 1])
    expect(faceOf(stage, 'object:w', [0, 1, 0])).toBeNull()
  })

  it('keep a panel on themselves, in the middle, at the height of another, or on the grid', () => {
    const { stage } = bench(experiment([wall('w', [0, 0], [40, 0], { height: 20 })]))
    const face = faceOf(stage, 'object:w', [0, 0, 1])!
    const put = (a: number, b: number, levels: number[] = []) =>
      placeOnFace(face, [8, 6], [a, b], DEFAULT_SNAP, 0.6, levels)
    expect(put(0.4, -0.5)).toEqual([0, 0])
    expect(put(99, 99)).toEqual([16, 7])
    // Its left end 7 from the wall's end, its foot 5 up
    expect(put(-9.2, -2.2)).toEqual([-9, -2])
    // Its foot at 5.5, as something else has it
    expect(put(-9.2, -1.8, [5.5])[1]).toBe(-1.5)
    expect(placeOnFace(face, [60, 6], [3, 0], DEFAULT_SNAP, 0.6)).toEqual([0, 0])
  })
})

describe('the open part of a face', () => {
  // A room of 40 by 40 whose walls each fill one corner, and a wall that divides it
  const { stage } = bench(experiment([
    wall('far', [-20, -20.5], [21, -20.5]), wall('right', [20.5, -20], [20.5, 21]),
    wall('near', [20, 20.5], [-21, 20.5]), wall('left', [-20.5, 20], [-20.5, -21]),
    wall('middle', [5, -20], [5, 0]), wall('low', [-10, -20], [-10, 0], { height: 3 }),
  ]))
  const far = faceOf(stage, 'object:far', [0, 0, 1])!

  it('goes from wall to wall, so that its middle is that of the room', () => {
    expect([far.width, far.center[0]]).toEqual([41, 0.5])
    const near = faceOf(stage, 'object:near', [0, 0, -1])!, open = openPart(stage, near, [3, 5, 20])
    expect([open.width, open.center]).toEqual([40, [0, 5, 20]])
    // On either side of what divides the room; what is low divides nothing
    const parts = [[-14, 5, -20], [12, 5, -20], [4.8, 5, -20]].map(at => openPart(stage, far, at as Vec3))
    expect(parts.map(part => [part.center[0], part.width]))
      .toEqual([[-7.75, 24.5], [12.75, 14.5], [-7.75, 24.5]])
    expect([isSameFace(parts[0]!, parts[2]!), isSameFace(parts[0]!, parts[1]!), isSameFace(far, parts[0]!)])
      .toEqual([true, false, false])
  })

  it('is the whole face outside, and where nothing is left', () => {
    const outside = faceOf(stage, 'object:far', [0, 0, -1])!
    expect(openPart(stage, outside, [0, 5, -21])).toBe(outside)
    const { stage: full } = bench(experiment([
      wall('w', [0, 0], [10, 0]), { type: 'box', id: 'before', size: [30, 20, 4], position: [5, 10, 2.5] },
    ]))
    const face = faceOf(full, 'object:w', [0, 0, 1])!
    expect(openPart(full, face, [5, 5, 0.5])).toBe(face)
  })
})

describe('what lies behind', () => {
  it('is listed from front to back, without what is hidden or locked', () => {
    const b = bench(
      experiment(
        [
          { type: 'box', id: 'floor', size: [80, 1, 80], position: [0, -0.5, 0] },
          wall('a', [-20, 10], [20, 10]),
          wall('b', [-20, 0], [20, 0]),
        ],
        { zones: { goal: { position: [0, 5, 5], size: [10, 10, 9] } } },
      ),
      { view: 'front' },
    )
    const { x, y } = b.at([0, 5, 0])
    const pointer = { clientX: x, clientY: y, shift: false, ctrl: true, alt: false, snap: true }
    expect(thingsUnder(b.stage, pointer)).toEqual(['object:a', 'zone:goal', 'object:b'])
    b.model.setLocked(['object:a'], true)
    b.model.setHidden(['zone:goal'], true)
    expect(thingsUnder(b.stage, pointer)).toEqual(['object:b'])
  })
})

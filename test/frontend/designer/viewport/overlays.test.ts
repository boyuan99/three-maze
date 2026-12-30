// What lies over the scene: the figures of spawns, the pieces of the collider manifest as lines; and
// two small things that all of it leans on, the colours of the stylesheet and the steps of the wheel.
import { describe, expect, it } from 'vitest'
import type { CompiledSpawn } from '../../../../src/compiler/ir.ts'
import type { ColliderManifest, SolidShape } from '../../../../src/motion/manifest.ts'
import { colliderLines } from '../../../../src/designer/viewport/colliders.ts'
import { zoomOf } from '../../../../src/designer/viewport/input.ts'
import { ARROW_TIP, arrowScale, spawnFigure } from '../../../../src/designer/viewport/spawns.ts'
import { parseInk } from '../../../../src/designer/viewport/theme.ts'
import { slab, turnedY, wall } from './shapes.ts'

const RIG = { radius: 0.5, bodyTop: 4.15 } as Parameters<typeof spawnFigure>[2]
const floor = slab('floor', -50, -50, 50, 50)
const spawnAt = (position: [number, number, number], degrees = 0) =>
  ({ position, yaw: (degrees * Math.PI) / 180 }) as CompiledSpawn

describe('a spawn', () => {
  it('is an arrow in the direction of its heading and the body of the agent', () => {
    const north = spawnFigure('a', spawnAt([1, 0, 2]), RIG, [floor], 1), [x, z] = north.arrow[ARROW_TIP]!
    // Heading 0 looks along -Z, 90 along -X
    expect(x).toBeCloseTo(1)
    expect(z).toBeLessThan(-8)
    const [wx, wz] = spawnFigure('b', spawnAt([1, 0, 2], 90), RIG, [floor], 1).arrow[ARROW_TIP]!
    expect(wx).toBeLessThan(-9)
    expect(wz).toBeCloseTo(2)
    expect(north.body.half).toEqual([0.5, 4.15 / 2, 0.5])
    expect(north.body.center).toEqual([1, 4.15 / 2, 2])
  })

  it('ends before a wall, but keeps its head', () => {
    const near = spawnFigure('a', spawnAt([0, 0, 0]), RIG, [floor, wall('w', [-10, -8], [10, -8])], 1)
    expect(near.arrow[ARROW_TIP]![1]).toBeCloseTo(-8 + 0.5 + 0.6)
    const close = spawnFigure('a', spawnAt([0, 0, 0]), RIG, [floor, wall('w', [-10, -2], [10, -2])], 1)
    expect(close.arrow[ARROW_TIP]![1]).toBeLessThan(-4)
    // A wall behind it or a beam over its head is no matter
    const free = spawnFigure(
      'a', spawnAt([0, 0, 0]), RIG,
      [floor, wall('w', [-10, 3], [10, 3]), wall('beam', [-10, -4], [10, -4], { base: 9 })], 1,
    )
    expect(free.arrow[ARROW_TIP]![1]).toBeCloseTo(-12.2)
  })

  it('has an arrow that can be seen from afar and does not fill the picture from close by', () => {
    const seen = (pixel: number) => (12.2 * arrowScale(pixel)) / pixel
    expect(seen(0.13)).toBeCloseTo(12.2 / 0.13)
    expect(seen(3)).toBeCloseTo(30)
    expect(seen(0.001)).toBeCloseTo(124)
  })
})

describe('the colliders', () => {
  const lines = (shape: SolidShape, more: Partial<ColliderManifest['colliders'][number]> = {}) => {
    const collider = { enabled: true, shape, translation: [0, 0, 0], rotation: [0, 0, 0, 1], ...more }
    return colliderLines({ colliders: [collider] } as unknown as ColliderManifest)
  }
  const longest = (list: ReturnType<typeof lines>) =>
    Math.max(...list.map(([a, b]) => Math.hypot(...a.map((v, i) => v - b[i]!))))

  it('are drawn by their edges, where they are', () => {
    const cuboid: SolidShape = { kind: 'cuboid', halfExtents: [10, 5, 0.5] }
    const edges = lines(cuboid, { translation: [3, 5, 0], rotation: turnedY(90) })
    expect(edges).toHaveLength(12)
    const xs = edges.flat().map(p => p[0]), zs = edges.flat().map(p => p[2])
    const extent = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)]
    extent.forEach((value, i) => expect(value).toBeCloseTo([2.5, 3.5, -10, 10][i]!))
    expect(lines(cuboid, { enabled: false })).toEqual([])
    expect(longest(lines({ kind: 'cylinder', radius: 2, halfHeight: 8 }))).toBeCloseTo(16)
    expect(lines({ kind: 'ball', radius: 3 }).flat().every(p => Math.abs(Math.hypot(...p) - 3) < 1e-9))
      .toBe(true)
  })
})

describe('a colour of the stylesheet', () => {
  it.each([
    ['#1F6C9F', [0x1f / 255, 0x6c / 255, 0x9f / 255, 1]],
    ['#fff', [1, 1, 1, 1]],
    ['#00000080', [0, 0, 0, 128 / 255]],
    ['rgb(17 34 51 / 0.72)', [17 / 255, 34 / 255, 51 / 255, 0.72]],
    [' rgba(17, 34, 51, 0.5) ', [17 / 255, 34 / 255, 51 / 255, 0.5]],
    ['rgb(100% 0% 50% / 25%)', [1, 0, 0.5, 0.25]],
  ])('is read: %s', (text, ink) => {
    parseInk(text).forEach((part, i) => expect(part).toBeCloseTo(ink[i]!))
  })

  it.each([
    '', 'red', '#12345', 'rgb(1 2)', 'rgb(1 2 3 4 5)', 'rgb(a b c)', 'var(--ink)',
  ])('must be one: %j', (text) => {
    expect(() => parseInk(text)).toThrow(SyntaxError)
  })
})

describe('the wheel', () => {
  const turn = (deltaY: number, more: Partial<WheelEvent> = {}) =>
    zoomOf({ deltaY, deltaMode: 0, ctrlKey: false, ...more }).factor

  it('goes by a notch at a time, there and back again, whatever counts it', () => {
    expect(turn(-120)).toBeCloseTo(1 / 1.17, 2)
    expect(turn(-120) * turn(120)).toBeCloseTo(1)
    // Three lines are a notch of about a hundred pixels; one page is the most there is
    expect(turn(3, { deltaMode: 1 })).toBeCloseTo(turn(99))
    expect(turn(1, { deltaMode: 2 })).toBeCloseTo(turn(5000))
    // A pinch comes in small steps
    expect(turn(4, { ctrlKey: true })).toBeCloseTo(turn(24))
    // Only a notch glides
    const smooth = [[120, false], [4, false], [120, true]].map(([deltaY, ctrlKey]) =>
      zoomOf({ deltaY: deltaY as number, deltaMode: 0, ctrlKey: ctrlKey as boolean }).smooth)
    expect(smooth).toEqual([true, false, false])
  })
})

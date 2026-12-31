import { describe, expect, it } from 'vitest'
import type { Bounds } from '../../../../src/designer/core/geometry.ts'
import { DEFAULT_SNAP, snapDirection, snapFace, snapLines, snapMove, snapPoint } from '../../../../src/designer/core/snapping.ts'

const box = (x0: number, z0: number, x1: number, z1: number, y1 = 10): Bounds => ({ min: [x0, 0, z0], max: [x1, y1, z1] })
const wall = box(-0.5, -100, 0.5, 0)
const lines = snapLines([wall])

describe('snapping', () => {
  it('brings a face onto another face before it goes to the grid, and says where', () => {
    // A box 3 wide whose left face comes to 0.8: the wall's face at 0.5 is 0.3 away, the grid at 1
    const { offset, guides } = snapMove(box(10, -20, 13, -10), [-9.2, 0, 0], lines, DEFAULT_SNAP, 0.4)
    expect(offset).toEqual([-9.5, 0, 0])
    expect(guides).toEqual([{ axis: 0, at: 0.5, from: -100, to: 0 }])
  })

  it('goes to the grid by its lower corner, but what is on the grid already stays on it by whole steps', () => {
    expect(snapMove(box(10.25, -20.3, 13.6, -10.4), [4.3, 0, 7.6], lines, DEFAULT_SNAP, 0.2).offset).toEqual([4.75, 0, 7.3])
    // By its lower side, by its upper one, and by its middle, as a wall 1 cm thick that was drawn from corner to corner
    expect(snapMove(box(10, -20.3, 13.3, -10), [4.3, 0, 7.6], lines, DEFAULT_SNAP, 0.2).offset).toEqual([4, 0, 8])
    expect(snapMove(box(9.5, -20, 10.5, -10), [4.3, 0, -0.4], lines, DEFAULT_SNAP, 0.2).offset).toEqual([4, 0, 0])
  })

  it('leaves an axis alone that does not move, and everything while it is off', () => {
    expect(snapMove(box(10.25, -20.7, 13, -10), [4, 0, 0], lines, DEFAULT_SNAP, 0.2).offset[2]).toBe(0)
    expect(snapMove(box(10.25, 0, 13, 1), [0.123, 0.4, 0], lines, { ...DEFAULT_SNAP, enabled: false }, 5)).toEqual({ offset: [0.123, 0.4, 0], guides: [] })
  })

  it('lifts onto the top of things', () => {
    expect(snapMove(box(0, 0, 1, 1, 2), [0, 9.8, 0], lines, DEFAULT_SNAP, 0.5).offset).toEqual([0, 10, 0])
    expect(snapMove(box(0, 0, 1, 1, 2), [0, -0.1, 0], lines, DEFAULT_SNAP, 0.5).offset).toEqual([0, 0, 0])
  })

  it('takes points to lines, else to the grid', () => {
    expect(snapPoint(0.6, -37.4, lines, DEFAULT_SNAP, 0.3)).toEqual({ x: 0.5, z: -37, guides: [{ axis: 0, at: 0.5, from: -100, to: 0 }] })
    expect(snapPoint(7.51, -99.9, lines, DEFAULT_SNAP, 0.3)).toMatchObject({ x: 8, z: -100 })
    expect(snapPoint(7.1234567, 1, lines, { ...DEFAULT_SNAP, enabled: false }, 0.3)).toEqual({ x: 7.123, z: 1, guides: [] })
    expect(snapPoint(7.4, 3.2, lines, { ...DEFAULT_SNAP, grid: 5, objects: false }, 9)).toMatchObject({ x: 5, z: 5 })
  })

  it('takes faces to levels and directions to steps', () => {
    expect([snapFace(9.7, [10.05], DEFAULT_SNAP, 0.5), snapFace(9.3, [10.05], DEFAULT_SNAP, 0.5)]).toEqual([10.05, 9])
    const [x, z] = snapDirection([0, 0], [10, 0.9], 15)
    expect([z, Math.hypot(x, z)]).toEqual([0, expect.closeTo(Math.hypot(10, 0.9), 5)])
    expect(snapDirection([2, 2], [2, 2], 15)).toEqual([2, 2])
    const diagonal = snapDirection([0, 0], [7, -8], 45)
    expect(diagonal[0]).toBeCloseTo(-diagonal[1], 5)
  })
})

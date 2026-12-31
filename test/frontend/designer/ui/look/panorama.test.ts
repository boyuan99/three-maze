// The view all around from the start (src/designer/ui/look/panorama.ts): what the walls hide, against
// angles worked out by hand and against rays.
import { describe, expect, it } from 'vitest'
import { compileExperiment } from '../../../../../src/compiler/compileExperiment.ts'
import type { CompiledPrimitive, CompiledWorld } from '../../../../../src/compiler/ir.ts'
import { generateExperiment } from '../../../../../src/designer/generators/index.ts'
import { wrapAngle } from '../../../../../src/designer/skies/index.ts'
import {
  bandSeen, coverAround, cueReach, cueSeen, directionAt, directionWord, eyeAtStart, liftOver, skyEdge, visibleSky, wallLine, xOf,
} from '../../../../../src/designer/ui/look/panorama.ts'
import type { Cover, Eye } from '../../../../../src/designer/ui/look/panorama.ts'

const NONE = { fall: 'none', gravity: -981, lights: [], textures: {}, materials: {}, zones: {}, id: 'w', environment: { background: '#000000', fog: null, skybox: null } } as const
const shape = (more: Partial<CompiledPrimitive>): CompiledPrimitive =>
  ({ id: 'a', groups: [], shape: { kind: 'box', size: [10, 10, 10] }, position: [0, 0, 0], rotation: [0, 0, 0, 1], material: null, solid: true, ...more })
const worldOf = (...primitives: CompiledPrimitive[]): CompiledWorld => ({ ...NONE, spawns: { start: { position: [0, 0, 0], yaw: 0 } }, primitives } as unknown as CompiledWorld)
const eye: Eye = { position: [0, 0, 0], heading: 0 }
const ATAN = (y: number, x: number) => Math.atan2(y, x) * 180 / Math.PI
/** What is hidden in a direction, 1 degree per column. */
const at = (cover: Cover[], direction: number, ahead = 0) => cover[Math.floor(xOf(direction, cover.length, ahead))]!

describe('directions', () => {
  it('unrolls the circle with ahead in the middle and left on the left', () => {
    expect([0, 90, -90, 179.9].map(d => Math.round(xOf(d, 360, 0)))).toEqual([180, 90, 270, 0])
    expect(xOf(90, 360, 90)).toBe(180)
    for (const x of [0, 17, 200, 359]) expect(xOf(directionAt(x, 360, 35), 360, 35)).toBeCloseTo(x, 9)
    expect([190, -190, 180, 540].map(wrapAngle)).toEqual([-170, 170, -180, -180])
  })

  it('lays a sky so that its "ahead" is ahead', () => {
    // A quarter into the sky's picture is heading 0; the picture's left edge is therefore 90 degrees left
    const edge = skyEdge(360, 0, 0)
    expect(edge).toBeLessThan(0)
    expect((((edge + 90) % 360) + 360) % 360).toBe(180)
    // Turned to the left by 30 degrees, what was ahead is left of the middle
    expect((((skyEdge(360, 0, 30) + 90) % 360) + 360) % 360).toBe(150)
    // Seen by somebody who starts looking left, it is right of the middle
    expect((((skyEdge(360, 90, 0) + 90) % 360) + 360) % 360).toBe(270)
  })

  it('says directions in words', () => {
    expect([0, 40, 90, 150, 180, -90, -30].map(directionWord)).toEqual(['ahead', 'ahead, to the left', 'to the left', 'behind, to the left', 'behind', 'to the right', 'ahead, to the right'])
  })
})

describe('what hides the sky', () => {
  it('is a box as high as its nearest edge stands', () => {
    // 10 cm wide, 20 cm ahead (its face 15 cm away), from 5 below the eye to 5 above it
    const cover = coverAround(worldOf(shape({ position: [0, 0, -20] })), eye, 360)
    const [low, high] = at(cover, 0)[0]!
    expect([low, high].map(v => Math.round(v * 10) / 10)).toEqual([-ATAN(5, 15), ATAN(5, 15)].map(v => Math.round(v * 10) / 10))
    expect([at(cover, 17).length, at(cover, 20).length, at(cover, 180).length]).toEqual([1, 0, 0])
  })

  it('counts a ceiling and a floor, a turned box, a ball and a cylinder', () => {
    const over = coverAround(worldOf(shape({ shape: { kind: 'box', size: [20, 1, 20] }, position: [0, 10, 0] })), eye, 360)
    expect(at(over, 0)[0]![0]).toBeCloseTo(ATAN(9.5, 10), 1)
    expect(at(over, 0)[0]![1]).toBe(90)
    const under = coverAround(worldOf(shape({ shape: { kind: 'box', size: [20, 1, 20] }, position: [0, -4, 0] })), eye, 360)
    expect([at(under, 90)[0]![0], wallLine(under)[0], visibleSky(under)]).toEqual([-90, 0, 1])
    const s = Math.SQRT1_2
    const tilted = coverAround(worldOf(shape({ position: [0, 0, -20], rotation: [0, Math.sin(Math.PI / 8), 0, Math.cos(Math.PI / 8)] })), eye, 360)
    expect(at(tilted, 0)[0]![1]).toBeCloseTo(ATAN(5, 20 - 10 * s), 0)
    const ball = coverAround(worldOf(shape({ shape: { kind: 'sphere', radius: 5 }, position: [0, 0, -20] })), eye, 3600)
    expect(at(ball, 0)[0]![1]).toBeCloseTo(Math.asin(0.25) * 180 / Math.PI, 1)
    expect([at(ball, 14.3).length, at(ball, 14.6).length]).toEqual([1, 0])
    const post = coverAround(worldOf(shape({ shape: { kind: 'cylinder', radius: 5, height: 10 }, position: [0, 0, -20] })), eye, 360)
    expect(at(post, 0)[0]![1]).toBeCloseTo(ATAN(5, 15), 0)
  })

  it('does not count a panel from behind, nor glass', () => {
    const panel = (yaw: number, material: string | null = null) =>
      worldOf(shape({ shape: { kind: 'plane', size: [10, 10] }, position: [0, 0, -20], rotation: [0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2)], material, solid: false }))
    expect(at(coverAround(panel(0), eye, 360), 0)).toHaveLength(1)
    expect(at(coverAround(panel(Math.PI), eye, 360), 0)).toHaveLength(0)
    const both = { ...panel(Math.PI, 'm'), materials: { m: { opacity: 1, side: 'double' } } } as unknown as CompiledWorld
    expect(at(coverAround(both, eye, 360), 0)).toHaveLength(1)
    const glass = { ...panel(0, 'm'), materials: { m: { opacity: 0.3, side: 'front' } } } as unknown as CompiledWorld
    expect(at(coverAround(glass, eye, 360), 0)).toHaveLength(0)
  })

  it('leaves a T-maze only the sky above its walls, and the view along the stem', () => {
    const { ir } = compileExperiment(generateExperiment('tMaze'), { rapierVersion: '0.14.0' })
    const from = eyeAtStart(ir!.world, 3.7)
    const cover = coverAround(ir!.world, from, 720), line = wallLine(cover)
    const top = (relative: number) => line[Math.floor(xOf(relative, 720, 0))]!
    // Walls 10 cm high stand 5 cm to the left and to the right of the eye at 3.7 cm
    expect(top(90)).toBeCloseTo(ATAN(6.3, 5), 0)
    expect(top(-90)).toBeCloseTo(ATAN(6.3, 5), 0)
    expect(top(0)).toBeLessThan(6)
    expect(top(0)).toBeGreaterThan(2)
    expect(visibleSky(cover)).toBeLessThan(0.45)
    expect(visibleSky([])).toBe(1)
  })
})

describe('cues over the walls', () => {
  const wall = Array.from({ length: 360 }, (): Cover => [[-30, 20]])
  it('are seen wholly, in part or not at all', () => {
    const cue = { azimuth: 0, elevation: 40, width: 20, height: 20 }
    expect(cueSeen(wall, cue, 0)).toBe('whole')
    expect(cueSeen(wall, { ...cue, elevation: 20 }, 0)).toBe('part')
    expect(cueSeen(wall, { ...cue, elevation: 5 }, 0)).toBe('none')
    // Turning the sky brings it over a gap
    const gap = wall.map((c, i): Cover => i >= 80 && i < 101 ? [] : c)
    expect([0, 90].map(turn => cueSeen(gap, { ...cue, elevation: 5, width: 18 }, 0, turn))).toEqual(['none', 'whole'])
    expect(cueReach({ elevation: 0, height: 30 })).toEqual({ low: expect.closeTo(-15, 6), high: expect.closeTo(15, 6) })
  })
})

describe('mountains behind walls', () => {
  it('are seen where the walls are lower than half of them', () => {
    const walls = (share: number) => Array.from({ length: 360 }, (_, i): Cover => i < 360 * share ? [[-30, 40]] : [[-30, 3]])
    expect([0, 0.5, 1].map(share => bandSeen(walls(share), 15))).toEqual(['whole', 'part', 'none'])
  })
})

describe('lifting a cue', () => {
  it('sets it just over the walls in its direction', () => {
    const wall = Array.from({ length: 360 }, (_, i): Cover => [[-30, i < 180 ? 20 : 50]])
    for (const azimuth of [90, -90]) {
      const cue = { azimuth, elevation: 10, width: 26, height: 26 }
      const elevation = liftOver(wall, cue, 0)!
      expect(cueSeen(wall, { ...cue, elevation }, 0)).toBe('whole')
      expect(cueSeen(wall, { ...cue, elevation: elevation - 3 }, 0)).toBe('part')
      expect(cueReach({ ...cue, elevation }).low).toBeCloseTo(azimuth > 0 ? 21.5 : 51.5, -0.3)
    }
    expect(liftOver(wall.map((): Cover => [[-30, 84]]), { azimuth: 0, elevation: 0, width: 10, height: 10 }, 0)).toBe(null)
  })
})

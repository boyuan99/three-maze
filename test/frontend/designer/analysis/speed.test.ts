// How long the analysis takes (src/designer/analysis): the designer runs the checks after every edit
// and keeps the walkable map and the generator's preview up to date, on the thread that draws the
// interface. What the interface needs, for a scene of 100 objects: 15 ms for the checks, 60 ms for the
// map on a raster of 408 by 408 cells. The tests allow three times that: they are here to notice work
// that grows out of proportion, and must pass on a machine that is busy with other things. The best
// of several runs counts. Measured 2026-12-24 on the development machine, medians: checks
// 11 ms, map 39 ms; for the T-maze checks 3 ms, map 4 ms, and its plan, drawn, 4 ms. Larger worlds take
// longer: 600 generated mazes with random sizes up to 10 m and more, 2 ms in the median, 16 ms at the
// 95th percentile and 230 ms for a stair of 70 steps, 24 m long and 4.6 m wide.
import { describe, expect, it } from 'vitest'
import type { CompiledExperiment, Vec3, WorldResult } from '../../../../src/compiler/ir.ts'
import { lintScene } from '../../../../src/designer/analysis/lints.ts'
import { planDrawing } from '../../../../src/designer/analysis/plan.ts'
import { planSvg } from '../../../../src/designer/analysis/planSvg.ts'
import { DEFAULT_RIG } from '../../../../src/designer/analysis/rig.ts'
import { walkableMap } from '../../../../src/designer/analysis/walkable.ts'
import { box, compiled, crowdedArena, scene, tMaze, wall } from './scenes.ts'

/** Limits, ms: three times what the interface needs. */
const CHECKS = 45
const MAP = 180

/** The shortest of some runs, ms, after a few to warm up. */
function best(work: () => unknown, runs = 25): number {
  let least = Infinity
  for (let i = 0; i < runs; i++) {
    const start = performance.now()
    work()
    if (i > 4) least = Math.min(least, performance.now() - start)
  }
  return least
}

/** The same scene as another world: what was found out about a world is not looked for again. */
const anew = <T extends Pick<WorldResult, 'ir'>>(scene: T): T & { ir: CompiledExperiment } =>
  ({ ...scene, ir: { ...scene.ir!, world: { ...scene.ir!.world } } })

describe('the analysis is quick', () => {
  const falls = ['none', 'gravity'] as const
  it.each(falls)('on 100 objects in an arena of 2 m, fall %s', (fall) => {
    const world = compiled(crowdedArena(100, fall)), map = walkableMap(world.ir!, DEFAULT_RIG)
    expect(world.ir!.world.primitives).toHaveLength(100)
    expect([map.columns, map.rows, map.zones.length]).toEqual([408, 408, 8])
    expect(best(() => lintScene(anew(world), DEFAULT_RIG))).toBeLessThan(CHECKS)
    expect(best(() => walkableMap(world.ir!, DEFAULT_RIG))).toBeLessThan(MAP)
  })

  it('on a T-maze of 2 m', () => {
    const world = compiled(tMaze()), ir = world.ir!
    expect(best(() => walkableMap(ir, DEFAULT_RIG))).toBeLessThan(MAP)
    expect(best(() => lintScene(anew(world), DEFAULT_RIG))).toBeLessThan(CHECKS)
    expect(best(() => planSvg(planDrawing(anew(world).ir), { style: 'thumbnail' }))).toBeLessThan(CHECKS)
  })

  it('does not run away on a world a thousand times too large', () => {
    // A maze in cm whose file says m, and one of a kilometre that nobody means
    for (const scale of [100, 1000]) {
      const scaled = (v: Vec3): Vec3 => [v[0] * scale, v[1] * scale, v[2] * scale]
      const primitives = tMaze().primitives.map(({ id, position, shape, rotation }) =>
        box(id, scaled((shape as { size: Vec3 }).size), scaled(position), { rotation }))
      primitives.push(wall('thin', [-50 * scale, -105 * scale], [-20 * scale, -100 * scale]))
      const ir = scene({ primitives }), start = performance.now()
      lintScene({ ir, sources: {} }, DEFAULT_RIG)
      walkableMap(ir, DEFAULT_RIG)
      planSvg(planDrawing(ir))
      expect(performance.now() - start).toBeLessThan(3000)
    }
  })
})

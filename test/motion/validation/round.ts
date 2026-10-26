// Upright cylinders run into head-on (owner decision DEC-052: v1.0-rc supports cylinders up to 40
// units across and high, ADR-0001 R5.2). ADR-0001 Validation 5 has balls and a lying cylinder, but
// no upright one, and Rapier 0.14.0's sweeps are known to miss upright cylinders near head-on: the
// proxy study's head-on stress (three-maze-notes proto/verify/inclined/proxy/headon_pillar.mjs,
// out/headon_pillar_out.txt) ran pillars 10 high of radius 0.5, 3 and 10, Rapier cylinders, from
// 2,505 starts each, and its mover, which has no recovery, reverted in 4, 8 and 20 runs (192, 336
// and 804 guard reverts; none on 32-gon hull prisms). Its starts run here on the adopted mover,
// whose recovery (ADR-0001 R6) has to catch every such miss: 20 samples at 141 units/s and 250
// samples/s from 2 units outside contact, along the four world axes with lateral offsets of
// j x 1e-6 (|j| <= 250), and along 501 random directions with offsets up to 5e-4 from the study's
// generator and seed (4711). The study drew one sequence through all its pillars and hulls; here
// it restarts for each radius, so only radius 0.5 gets the study's random directions, the others
// get the same ones. Radius 20 is added: the largest R5.2 allows.
import type { World } from '@dimforge/rapier3d-compat'
import { R } from '../reference/lib/rapier.mjs'
import { makeWorld } from '../reference/lib/geom.mjs'
import { f } from '../reference/lib/run.mjs'
import type { MotionDriver } from './driver.ts'
import { addOutcome, emptyTotals, runCase, tick, withStream } from './run.ts'
import type { Stream, Totals } from './run.ts'
import { constant } from './streams.ts'

const G2 = ((2 << 16) | 0xffff) >>> 0 // the study's wall group

/** Radii of the pillars, units: the study's three and the largest R5.2 allows. */
export const PILLAR_RADII = [0.5, 3, 10, 20]

export interface PillarResult {
  rows: string[]
  totals: Totals
  /** Samples deeper than the 0.02 skin into a pillar; the smallest gap of the agent's cylinder. */
  overlaps: number
  minGap: number
  /** Smallest distance of the eye point (feet + 3.7, on the axis) from a pillar. */
  eyeMin: number
}

/** The head-on starts of headon_pillar.mjs: [ux, uz, lateral offset]. */
export function pillarStarts(J = 250): Array<[number, number, number]> {
  let s = 4711
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const starts: Array<[number, number, number]> = []
  for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    for (let j = -J; j <= J; j++) starts.push([ux, uz, j * 1e-6])
  }
  for (let j = -J; j <= J; j++) {
    const a = 2 * Math.PI * rnd()
    starts.push([Math.cos(a), Math.sin(a), (2 * rnd() - 1) * 5e-4])
  }
  return starts
}

/** Every start against pillars of the given radii: one row per radius. */
export async function pillarsHeadOn(driver: MotionDriver, stream: Stream,
  radii = PILLAR_RADII, J = 250): Promise<PillarResult> {
  const res: PillarResult = {
    rows: [], totals: emptyTotals(), overlaps: 0, minGap: Infinity, eyeMin: Infinity,
  }
  const step = 141 / 250
  let k = 0
  for (const r of radii) {
    const world = (): World => {
      const w = makeWorld([], [-60, 60, -60, 60])
      w.createCollider(R.ColliderDesc.cylinder(5, r).setTranslation(0, 5, 0).setCollisionGroups(G2))
      w.step()
      return w
    }
    const t = emptyTotals()
    let undoRuns = 0, minGap = Infinity, overlaps = 0
    for (const [ux, uz, off] of pillarStarts(J)) {
      const d0 = r + 0.52 + 2
      const c = withStream({
        name: `pillar r ${r} head-on (${ux}, ${uz}) offset ${off}`, world,
        start: { x: -ux * d0 - uz * off, z: -uz * d0 + ux * off },
        samples: constant(ux * step, uz * step, 250, 20),
      }, stream, k++)
      const outcome = runCase(driver, c, ({ after: p }) => {
        // the pillar's side is vertical and spans the agent's cylinder (feet on the floor)
        const gap = Math.hypot(p.x, p.z) - r - 0.5
        minGap = Math.min(minGap, gap)
        if (gap < -0.02) overlaps++
      })
      if (outcome.stats.reverts) undoRuns++
      addOutcome(t, outcome)
      addOutcome(res.totals, outcome)
      if (k % 50 === 0) await tick()
    }
    res.overlaps += overlaps
    res.minGap = Math.min(res.minGap, minGap)
    // the eye point lies on the axis, 3.7 above the feet, beside the pillar's side (10 high)
    res.eyeMin = Math.min(res.eyeMin, minGap + 0.5)
    res.rows.push(`  pillar r ${String(r).padEnd(4)} runs ${t.runs} samples ${t.samples} KCC calls `
      + `${t.calls} guard undo ${t.reverts} in ${undoRuns} runs recoveries ${t.recoveries} (clear `
      + `${t.recoverOk}) min gap ${f(minGap, 4)} overlaps ${overlaps}`)
  }
  return res
}

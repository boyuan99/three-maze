// Full tier: balls and cylinders (owner decision DEC-052: v1.0-rc supports balls up to radius 60
// and cylinders up to 40 units across and high, ADR-0001 R5.2) on the shipped configuration, in
// worlds built the way the application builds them: every collider of a case's world becomes an
// entry of a collider manifest, and instantiate() (src/motion/instantiate.ts) builds the world in
// which the TypeScript mover runs through the motion core (validation/instantiated.ts):
//
// - t2's balls of radius 3, 10 and 25 on the floor and as domes (ADR-0001 Validation 5), on the
//   archived stream, where every row must equal t2's archived row for U+RS at top 4.15, and on
//   its rotating variant.
// - X1's balls of radius 3, 10, 25 and 60 and its cylinder of radius 3 lying on the floor, in
//   three pieces 40 long, on the archived stream: every row must equal X1's archived row, at 16:9
//   and at 32:9. Equal rows mean that these worlds give the study's runs; the rotating variants
//   of these runs, in the study's worlds, are validation.inclined-rotating.test.ts's.
// - Upright cylinders of radius 0.5, 3, 10 and 20 run into head-on (validation/round.ts), a case
//   Validation 5 does not have: the proxy study's 2,505 starts per radius (its random directions
//   restarted for each radius) on the archived stream, 1,005 of them (the 201 first random
//   directions, axis offsets up to 1e-4) on the rotating one, to keep the motion-suite job within
//   its timeout (test/motion/README.md, Runtimes).
//
// Thresholds (ADR-0001 Validation 5): no overlap with the true shapes (deeper than the 0.02 skin),
// no guard undo, eye-point clearance >= 0.43, and near-plane clearance > 0 at 16:9 and 32:9 where
// X1 measures it (elsewhere the eye clearance implies it: validation/inclinedSuite.ts).
// MOTION_VALIDATION_DRIVER does not apply here: a world built by instantiate() has the
// application's collision groups, which only the TypeScript mover's queries meet.
import { describe, expect, it } from 'vitest'
import { R, RAPIER_VERSION } from '../reference/lib/rapier.mjs'
import { coreDriver } from '../validation/driver.ts'
import { t2Curved, x1Directed } from '../validation/inclined.ts'
import type { Result } from '../validation/inclined.ts'
import { instantiated } from '../validation/instantiated.ts'
import { PILLAR_RADII, pillarsHeadOn } from '../validation/round.ts'
import { STREAMS, archivedRows, costLine, x1Archived, x1Port } from '../validation/suite.ts'

const DRIVER = instantiated(R, coreDriver)
/** X1's round shapes, by the names of its table. */
const X1_ROUND = ['sphere R3', 'sphere R10', 'sphere R25', 'cylinder lying',
  'sphere R60 (split circle)']

const fixed = (v: number | null, d = 4) => (v === null ? '-' : v.toFixed(d))
const summary = (r: Pick<Result, 'minGap' | 'overlaps' | 'totals' | 'eyeMin'>) =>
  `min gap ${fixed(r.minGap)}, overlaps ${r.overlaps}, undo ${r.totals.reverts}, recoveries `
  + `${r.totals.recoveries} (clear ${r.totals.recoverOk}), eye ${fixed(r.eyeMin, 3)}`

function thresholds(r: Pick<Result, 'minGap' | 'overlaps' | 'totals' | 'eyeMin'>) {
  expect({ overlaps: r.overlaps, undo: r.totals.reverts }).toEqual({ overlaps: 0, undo: 0 })
  expect(r.minGap).toBeGreaterThanOrEqual(-0.02)
  expect(r.eyeMin).toBeGreaterThanOrEqual(0.43)
}

describe(`Balls and cylinders (DEC-052) on ${DRIVER.name}`, () => {
  it('runs on Rapier 0.14.0, the build the archived numbers come from', () => {
    expect(RAPIER_VERSION).toBe('0.14.0')
  })

  it("X1's balls of radius 3, 10, 25, 60 and its lying cylinder, archived stream", async () => {
    const t0 = Date.now()
    const r = await x1Directed(DRIVER, 'archived', { only: (shape) => X1_ROUND.includes(shape) })
    console.log(costLine('round X1 (balls, lying cylinder)', 'archived', r.totals, Date.now() - t0,
      `${summary(r)}; near plane 32:9 rect ${r.camera.rect329.value.toFixed(3)} any-yaw `
      + `${r.camera.env329.value.toFixed(3)}`))
    expect(r.table.map((row) => `${row.shape} ${row.approach}`)).toEqual(['sphere R3 radial',
      'sphere R10 radial', 'sphere R25 radial', 'cylinder lying side', 'cylinder lying end',
      'sphere R60 (split circle) radial'])
    const round = (rows: Array<Record<string, string>>) =>
      rows.filter((row) => X1_ROUND.includes(row.shape))
    expect(x1Port(r.table)).toEqual(round(x1Archived('X1_directed_B415_out.txt')))
    expect(x1Port(r.table329)).toEqual(round(x1Archived('X1_directed_B415_aspect32x9_out.txt')))
    expect(r.failures).toEqual([])
    thresholds(r)
    expect(r.camera.clips).toBe(0)
    for (const l of [r.camera.rect169, r.camera.env169, r.camera.rect329, r.camera.env329]) {
      expect(l.value).toBeGreaterThan(0)
    }
    expect(r.minRetention).toBeGreaterThanOrEqual(0.99)
  })

  describe.each(STREAMS)('%s stream', (stream) => {
    const archived = stream === 'archived'
    const log = (group: string, r: Pick<Result, 'minGap' | 'overlaps' | 'totals' | 'eyeMin'>,
      t0: number, extra = '') =>
      console.log(costLine(group, stream, r.totals, Date.now() - t0, summary(r) + extra))

    it("t2's balls of radius 3, 10, 25 on the floor and as domes", async () => {
      const t0 = Date.now()
      const r = await t2Curved(DRIVER, stream, { only: (shape) => shape.startsWith('sphere ') })
      log('round t2 (balls, domes)', r, t0)
      expect(r.rows).toHaveLength(6)
      if (archived) {
        const rows = archivedRows('t2_curved_out.txt', /^ {2}sphere .*U\+RS top4\.15 +D /,
          / \/ [\d.]+ \d+$/)
        expect(rows).toHaveLength(6)
        expect(r.rows).toEqual(rows)
      }
      expect(r.failures).toEqual([])
      thresholds(r)
    })

    const J = archived ? 250 : 100
    it(`upright cylinders of radius 0.5, 3, 10 and 20 run into head-on (${5 * (2 * J + 1)} runs `
      + 'each)', async () => {
        const t0 = Date.now(), r = await pillarsHeadOn(DRIVER, stream, PILLAR_RADII, J)
        log('round pillars head-on', r, t0)
        for (const row of r.rows) console.log(row)
        expect(r.totals.runs).toBe(5 * (2 * J + 1) * PILLAR_RADII.length)
        thresholds(r)
        // every recovery came out clear of the pillar (ADR-0001 R6)
        expect(r.totals.recoverOk).toBe(r.totals.recoveries)
      })
  })
})

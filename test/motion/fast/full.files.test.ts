// Fast tier: the full tier spreads its longest groups of runs over small files, so that the test
// runner runs them side by side. No stream, room, rate or part of them may be missing, or run twice.
import { expect, it, vi } from 'vitest'
import { SOAK_RATES } from '../validation/soaks.ts'
import { STREAMS } from '../validation/suite.ts'

// Notes what a file asks for instead of running it
const { asked, note } = vi.hoisted(() => {
  const asked: unknown[][] = []
  return { asked, note: (group: string) => (...what: unknown[]) => { asked.push([group, ...what]) } }
})
vi.mock('../full/wallStudy.ts', () => ({ wallStudyTest: note('wall study') }))
vi.mock('../validation/wallsSuite.ts', () => ({ wallTests: note('walls') }))
vi.mock('../validation/inclinedSuite.ts', () => ({ inclinedTests: note('inclined') }))
vi.mock('../validation/soakSuite.ts', () => ({ soakTests: note('soak') }))

it('the files of the full tier hold every group of runs once', async () => {
  const files = import.meta.glob('../full/{mover.{walls,seams},validation.{walls,inclined,soak}-*}.test.ts')
  await Promise.all(Object.values(files).map((load) => load()))
  const runs = asked.flatMap(([group, what, stream, rates = SOAK_RATES]) => (group === 'soak'
    ? (rates as number[]).map((rate) => `soak ${what} ${stream} ${rate}`) : `${group} ${what}`))
  expect(runs.sort()).toEqual([
    'wall study walls', 'wall study seams',
    ...STREAMS.flatMap((stream) => [`walls ${stream}`, `inclined ${stream}`,
      ...['cuboid', 'trimesh', 'inclined', 'proxy'].flatMap((room) =>
        SOAK_RATES.map((rate) => `soak ${room} ${stream} ${rate}`))]),
  ].sort())
})

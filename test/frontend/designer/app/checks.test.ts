// The checks of a world that cannot be worked out (src/designer/app/checks.ts): that is a finding. An
// empty list would say that nothing is wrong, and a list that waits for ever says nothing.
import { afterEach, expect, it, vi } from 'vitest'
import { compileExperiment } from '../../../../src/compiler/compileExperiment.ts'
import { createChecks } from '../../../../src/designer/app/checks.ts'
import { generateExperiment } from '../../../../src/designer/generators/index.ts'

vi.mock('../../../../src/designer/analysis/index.ts', async importOriginal => ({
  ...await importOriginal<object>(), lintScene() { throw new RangeError('Array buffer allocation failed') },
}))
afterEach(() => vi.restoreAllMocks())

it('says of a world that it could not be checked, and is through with it', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const file = generateExperiment('tMaze'), checks = createChecks()
  const { worlds } = compileExperiment(file, { rapierVersion: '0.14.0' }), [id] = Object.keys(worlds)
  expect(checks.step(file, worlds, id!)).toBe(false)
  expect(checks.found(file, worlds)).toContainEqual(expect.objectContaining({
    severity: 'error', code: 'TM400', pointer: `/worlds/${id}`, message: expect.stringContaining('could not be checked'),
  }))
})

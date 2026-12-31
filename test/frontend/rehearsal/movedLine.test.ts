// The walker of a rehearsal goes to a line where a setting has it, and not where it stood at first.
// For test/frontend/rehearsal/, once p1/r9-hallways-task and p1/r9-rehearse-v1 are joined
import { readFileSync } from 'node:fs'
import RAPIER from '@dimforge/rapier3d-compat'
import { beforeAll, expect, it } from 'vitest'
import { rehearse } from './rehearsalHarness.ts'

beforeAll(() => RAPIER.init())

it.each([20, 90])('the walker goes to the line of a hallway where a setting has it: at %i cm', (trialEndCm) => {
  const rehearsal = rehearse(JSON.parse(readFileSync(new URL('../../../public/experiments/hallway04/hallway04.experiment.json', import.meta.url), 'utf8')))
  rehearsal.run(0.2)
  rehearsal.ask({ set: { trialEndCm } })
  rehearsal.walk(true)
  rehearsal.run(120, () => rehearsal.of('reward').length >= 6)
  expect([rehearsal.of('reward').length, rehearsal.of('walker')]).toEqual([6, []])
})

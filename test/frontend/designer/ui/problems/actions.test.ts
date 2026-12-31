// Taking a repair that a problem offers (src/designer/ui/problems/actions.ts).
import { createApp } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import type { Problem } from '../../../../../src/designer/app/model.ts'
import { DESIGNER } from '../../../../../src/designer/ui/context.ts'
import { useProblemActions } from '../../../../../src/designer/ui/problems/actions.ts'
import { fixture } from '../../core/fixture.ts'
import { desk } from '../task/desk.ts'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('repairs in one step, and says so if what it is about has gone meanwhile', () => {
  const { model, ui, told } = desk(fixture())
  const { repair } = createApp({}).provide(DESIGNER, ui).runWithContext(useProblemActions)
  const problem: Problem = {
    severity: 'warning', code: 'TM404', pointer: '/worlds/maze/objects/0', message: '', world: 'maze', ref: null,
    fix: { label: 'Take it out', patch: [{ op: 'remove', path: `/worlds/maze/objects/${model.doc.world.objects.length - 1}` }] },
  }
  const count = model.doc.world.objects.length
  repair(problem)
  expect([model.doc.world.objects.length, model.doc.undoLabel, told()]).toEqual([count - 1, 'Take it out', ['Take it out']])
  const { file } = model.doc
  repair(problem)
  expect([model.doc.file === file, told().at(-1)]).toEqual([true, 'This repair does not fit any more'])
})

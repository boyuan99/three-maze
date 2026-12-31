// The floors of the worlds, which the rehearsals and the pictures of the states go by.
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { afterEach, expect, it, vi } from 'vitest'
import { move } from '../../../../../src/designer/core/commands.ts'
import { floorsOf } from '../../../../../src/designer/ui/task/floors.ts'
import { timed } from '../../task/tasks.ts'
import { desk } from './desk.ts'

afterEach(() => vi.restoreAllMocks())

it('are worked out once for a world as it is', () => {
  const { model } = desk(timed())
  const floors = floorsOf(model, 'maze')
  model.doc.edit('Change the task', ({ file }) => { file.task!.end = { maxTrials: 7 } })
  expect(floorsOf(model, 'maze')).toBe(floors)
  expect(floorsOf(model, 'nowhere')).toBe(null)
})

// The undo history holds every old version of a world. A floor with the ways over it takes megabytes in a
// large arena and must not stay as long as they do (as in app/speed.test.ts)
it('go with the version of the world they belong to', async () => {
  setFlagsFromString('--expose-gc')
  const collect = runInNewContext('gc') as () => void
  const { model } = desk(timed())
  const zone = Object.keys(model.doc.world.zones!)[0]!
  const old: Array<WeakRef<object>> = []
  for (let i = 0; i < 30; i++) {
    model.doc.edit(`Move ${i}`, draft => move(draft, [`zone:${zone}`], [0.1, 0, 0]))
    old.push(new WeakRef(floorsOf(model, 'maze')!))
    await new Promise(resolve => setTimeout(resolve, 0))
  }
  collect()
  expect(old.filter(ref => ref.deref()).length).toBeLessThanOrEqual(2)
  expect(model.doc.undoLabel).toBe('Move 29')
})

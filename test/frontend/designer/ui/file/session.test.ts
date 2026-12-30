// The File workspace's text as its three parts share it (src/designer/ui/file/session.ts), on a real model with only as
// much of the page around it as it asks for.
import { createApp, shallowRef } from 'vue'
import { beforeEach, expect, it, vi } from 'vitest'
import { createModel } from '../../../../../src/designer/app/model.ts'
import { DESIGNER } from '../../../../../src/designer/ui/context.ts'
import type { DesignerUi } from '../../../../../src/designer/ui/context.ts'
import { useFileSession } from '../../../../../src/designer/ui/file/session.ts'
import type { FileSession } from '../../../../../src/designer/ui/file/session.ts'
import { formatExperiment } from '../../../../../src/experiment/index.ts'
import type { ExperimentFile } from '../../../../../src/experiment/index.ts'
import { memoryFiles } from '../../app/fakes.ts'

beforeEach(() => { vi.spyOn(console, 'warn').mockImplementation(() => {}) }) // no component around: Vue says so

function open(file: ExperimentFile): FileSession {
  const model = createModel({ files: memoryFiles(), rapierVersion: '0.14.0', file, after: () => () => {} })
  const ui = {
    model, file: shallowRef(model.doc.file), worldId: shallowRef(model.doc.worldId),
    selection: shallowRef(model.doc.selection), problems: shallowRef([]), live: shallowRef(false),
    status: { checking: false }, bench: {}, notify() {},
  }
  model.subscribe(() => {
    ui.file.value = model.doc.file
    ui.selection.value = model.doc.selection
  })
  return createApp({}).provide(DESIGNER, ui as unknown as DesignerUi).runWithContext(useFileSession)
}

it('repairs what a remark is about, also where another one says the same', () => {
  const world: ExperimentFile['worlds'][string] = {
    fall: 'none', objects: [{ type: 'wall', id: 'left', from: [0, 0], to: [0, -10], height: 10 }],
    spawns: { start: { position: [5, 0, 0] } },
  }
  const file: ExperimentFile = {
    format: 'three-maze-experiment', version: '1.1', units: { length: 'cm' },
    worlds: { maze: world, copy: world }, initialWorld: 'maze',
  }
  const { marks, type, writing } = open(file), good = formatExperiment(file), wrong = good.replaceAll('"height"', '"hight"')
  type({ from: 0, to: good.length, by: wrong }, { from: 0, to: 0 }, 'insert')
  writing.settle()
  const [first, second] = marks.value
  // Neither says in which of the two worlds the wall is
  expect([marks.value.length, second!.message]).toEqual([2, first!.message])
  second!.repair!.run()
  const at = wrong.lastIndexOf('"hight"')
  expect(writing.text).toBe(`${wrong.slice(0, at)}"height"${wrong.slice(at + 7)}`)
})

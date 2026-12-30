// The Task workspace without a page: a real model with the interface's state around it, as components
// get it from useDesigner().
import { createApp } from 'vue'
import { vi } from 'vitest'
import { createModel } from '../../../../../src/designer/app/model.ts'
import type { DesignerModel } from '../../../../../src/designer/app/model.ts'
import { createDesignerUi, DESIGNER } from '../../../../../src/designer/ui/context.ts'
import type { DesignerUi } from '../../../../../src/designer/ui/context.ts'
import { useTaskActions } from '../../../../../src/designer/ui/task/actions.ts'
import type { TaskActions } from '../../../../../src/designer/ui/task/actions.ts'
import { useTask } from '../../../../../src/designer/ui/task/store.ts'
import type { TaskStore } from '../../../../../src/designer/ui/task/store.ts'
import type { ExperimentFile, Task } from '../../../../../src/experiment/types.ts'
import { memoryFiles } from '../../app/fakes.ts'

export interface Desk {
  model: DesignerModel
  ui: DesignerUi
  store: TaskStore
  actions: TaskActions
  task(): Task
  /** The texts of the messages that stand at the edge of the page. */
  told(): string[]
}

export function desk(file: ExperimentFile): Desk {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value),
  })
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  // Fields tidy up when their component goes; here there is none
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const files = memoryFiles()
  const model = createModel({ files, rapierVersion: '0.14.0', file, after: () => () => {} })
  const ui = createDesignerUi(model, files)
  const app = createApp({}).provide(DESIGNER, ui)
  const { store, actions } = app.runWithContext(() => ({ store: useTask(), actions: useTaskActions() }))
  return { model, ui, store, actions, task: () => model.doc.file.task!, told: () => ui.messages.map(message => message.text) }
}

// The shared part of the control window (src/control/control.ts) without a page: the real store of the session with the stand-in for the
// backend of ../console/sessionBackend.ts, in virtual time, and what the window asks of Electron's main process. `runtimeRig()` has the one for
// the rig runtime of v1 as well.
import { createPinia, setActivePinia } from 'pinia'
import { computed, effectScope, reactive, shallowRef } from 'vue'
import { vi } from 'vitest'
import { createControl } from '../../../src/control/control.ts'
import type { Control } from '../../../src/control/control.ts'
import type { Start } from '../../../src/control/course.ts'
import type { Results } from '../../../src/control/results/given.ts'
import type { Told } from '../../../src/console/results.ts'
import type { Screen, ShownScene } from '../../../src/electron.d.ts'
import type { View } from '../../../src/control/view.ts'
import { bothStandIns, DESIGN } from '../console/bothStandIns.ts'
import { sessionBackend } from '../console/sessionBackend.ts'

/** The list, which is the matter of others: experiments by their files. One of them has a second maze, and one that was imported and is called
 *  as the first one is */
const ENTRIES = [
  { id: 'hallway04', file: 'hallway04_experiment.py', maze: 'Hallway04' }, { id: 'hallway01', file: 'hallway01_experiment.py', maze: 'Hallway01' }, { id: 'pair', file: 'hallway04_experiment.py', maze: 'TMaze' },
  { id: 'twin', file: 'hallway04_experiment.py', maze: 'Hallway04' }, { id: `design:${DESIGN}`, file: DESIGN, maze: null },
]
vi.mock('../../../src/control/rest/rest.ts', () => ({
  createRest: (view: View) => ({
    chosen: computed(() => {
      const { id, maze } = ENTRIES.find(one => one.id === view.chosen.id) ?? ENTRIES[0]!
      return { kind: view.chosen.kind, id, name: id, about: '', maze: maze && { name: maze, floor: '' }, design: maze ? null : { worlds: ['contextA', 'contextB'] } }
    }),
    look: shallowRef(null), rig: { now: shallowRef(null) }, choice: { now: shallowRef(null), typing: { size: 0 }, isTyped: vi.fn(async () => true) }, counts: shallowRef({}), isEmpty: shallowRef(false),
    startOf: vi.fn((id: string, rehearsal: boolean): Start | null => {
      const { file, maze } = ENTRIES.find(one => one.id === id) ?? {}
      return file ? { entry: id, experiment: file, maze: maze ?? null, rehearsal, settings: [], open: async () => ({ isOpen: true, why: '' }) } : null
    }),
    entryOf: ({ experiment, maze }: { experiment: string, maze: string | null }) => ENTRIES.find(one => one.file === experiment && one.maze === maze)?.id ?? null,
    file: vi.fn(async () => {}),
    /** What was typed of the next animal, and the kept records: none, unless a test has some */
    animal: { typed: reactive({ isNobody: false, values: {} as Record<string, string> }) },
    sessions: { recordOf: vi.fn(() => null), say: vi.fn(async () => '') },
    nameOf: ({ entry, experiment }: { entry?: string, experiment: string }) => entry || experiment, mazeOf: () => null, drawingOf: () => null, worldOf: () => '',
  }),
}))

const screen = (id: number, x: number, isOwn = false): Screen =>
  ({ id, name: 'LG', isPrimary: isOwn, isOwn, bounds: { x, y: 0, width: 1920, height: 1080 }, displayFrequency: 60, scaleFactor: 1, pixels: { width: 1920, height: 1080 } })

type Stand = Pick<ReturnType<typeof sessionBackend>, 'backend' | 'closeStimulusWindow'>
export function controlRig(kept: Record<string, unknown> = {}, { backend, closeStimulusWindow }: Stand = sessionBackend()) {
  const storage = new Map([['three-maze-control', JSON.stringify(kept)]])
  const heard = { closeAsked: () => {}, covered: (_: boolean, _how?: 'covered' | 'minimised' | null) => {}, screens: () => {}, resultsClosed: () => {}, said: async (_sessionId: string, _note: string) => '' }
  const rig = {
    backend, closeStimulusWindow, storage, heard,
    screens: [screen(1, 0, true), screen(2, -1920)],
    chosen: null as number | null,
    askAttention: vi.fn(async (_: boolean) => true),
    closeWindow: vi.fn(async () => true),
    openDesigner: vi.fn(async () => true),
    /** The window of a stimulus that is open, as the main process knows it */
    shown: null as ShownScene | null,
    /** What the window of the results was given, and whether somebody has pressed something for it */
    results: [] as Array<{ given: Results, told: Told, isAsked: boolean }>,
    /** What has the keyboard, by its data-key */
    focused: [] as string[],
  }
  Object.assign(window.electron!, {
    askAttention: rig.askAttention, closeWindow: rig.closeWindow, openDesigner: rig.openDesigner, shownScene: async () => rig.shown,
    onCloseAsked: (take) => { heard.closeAsked = take; return () => { heard.closeAsked = () => {} } },
    onStimulusCovered: (take) => { heard.covered = (is, how = is ? 'covered' : null) => take(is, how); return () => {} },
    openResults: async (given, told, isAsked) => { rig.results.push({ given: JSON.parse(given), told, isAsked }); return true },
    onResultsClosed: (take) => { heard.resultsClosed = take; return () => {} }, onSaidInResults: (answer) => { heard.said = answer; return () => {} },
    onDisplaysChanged: (take) => { heard.screens = () => take(rig.screens); return () => {} },
    getDisplays: async () => rig.screens, setPreferredDisplay: (id) => { rig.chosen = id },
    stimulusDisplay: async () => rig.screens.find(({ id }) => id === rig.chosen) ?? rig.screens.at(-1)!,
  } satisfies Partial<ElectronBridge>)
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => storage.set(key, value) })
  vi.stubGlobal('CSS', { escape: (text: string) => text })
  vi.stubGlobal('HTMLInputElement', class {})
  vi.stubGlobal('document', {
    querySelector: (selector: string) => selector.endsWith(' input') ? null : { focus: () => rig.focused.push(/data-key="(.*)"/.exec(selector)![1]!), closest: () => null },
  })
  vi.spyOn(console, 'error').mockImplementation(() => {}) // the link says when it finds no backend

  setActivePinia(createPinia())
  const scope = effectScope(), control = scope.run(createControl)!
  return Object.assign(rig, {
    control,
    async connect(): Promise<Control> {
      control.store.connect()
      await vi.advanceTimersByTimeAsync(5)
      return control
    },
    /** As the button of an experiment gives it. The window that it opens registers with the backend */
    start: (more: Partial<Start> = {}): Start => ({
      entry: 'hallway04', experiment: 'hallway04_experiment.py', maze: 'Hallway04', rehearsal: false, settings: [],
      open: vi.fn(async () => ({ isOpen: true, why: '' })), ...more,
    }),
    end(): void {
      scope.stop()
      void control.store.disconnect()
      vi.useRealTimers()
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    },
  })
}

/** With a rig runtime of v1 beside the backend, and what tells the page of it (`main`): then it is that whose session begins */
export function runtimeRig(kept: Record<string, unknown> = {}) {
  const both = bothStandIns(), { shownScene } = window.electron!, rig = controlRig(kept, both)
  window.electron!.shownScene = async () => rig.shown ?? shownScene!()
  return Object.assign(rig, { runtime: both.runtime, main: both.main })
}

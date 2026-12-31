// The page of the experiments without a page: the whole control window (src/control/control.ts) with its real stores, on a pretended PC, in virtual
// time. ../console/libraryRig.ts is the main process with the folders and the stores, ../console/bothStandIns.ts the backend and the rig runtime of a
// session of v1. A test changes what lies there, as a person or another program would, and lets the window look again.
import { createHash } from 'node:crypto'
import { createPinia, setActivePinia } from 'pinia'
import { createApp, effectScope } from 'vue'
import { vi } from 'vitest'
import type { SessionStatus } from '../../../src/console/sessionLink.js'
import { CONTROL, createControl } from '../../../src/control/control.ts'
import type { Description } from '../../../src/control/rest/descriptions.ts'
import { useShelf } from '../../../src/control/rest/shelf.ts'
import type { KnownAnimal, Rig, Subject } from '../../../src/electron.d.ts'
import { useLibraryStore } from '../../../src/stores/library.ts'
import { choiceOf, NOTHING } from '../../control/standIn/choice.ts'
import type { Chosen } from '../../control/standIn/choice.ts'
import { bothStandIns } from '../console/bothStandIns.ts'
import { libraryRig } from '../console/libraryRig.ts'
import { described, rigSaid, screen } from './restSamples.ts'

/** In real time, also while that of the page is pretended */
const soon = setImmediate

export const OWN = 'serial_custom_experiment_'

/** What lies on the PC before the window opens */
type Pc = ReturnType<typeof libraryRig>

/** `lay`: puts it there. `chosen`: for this PC, before. The window reads both as soon as it is made */
export function restRig(lay: (pc: Pc) => void = () => {}, chosen: Partial<Chosen> = {}) {
  const { backend, closeStimulusWindow, runtime, main } = bothStandIns(), { shownScene: _, getRig: __, getLibrary: ___, ...link } = window.electron!, library = libraryRig()
  lay(library)
  const rig = {
    backend, closeStimulusWindow, library, runtime, main,
    /** Timers that are not those of the window */
    timers: vi.getTimerCount(),
    /** What the backend answers for a file, or why it does not. Without a file it tells the ports of the last one */
    says: {} as Record<string, Partial<Description> | string>,
    ports: [{ name: 'COM3', description: 'USB Serial Device (COM3)' }],
    /** The files that were asked for, '' for the rig alone */
    describes: () => backend.received.filter(({ type }) => type === 'describe').map(({ data }) => (data.filename as string | undefined) ?? ''),
    screens: [screen(1, 0, { isOwn: true }), screen(2, -1920)],
    /** What the main process says of the rig file that is chosen, and has chosen next in its dialog; and what it knows besides, for the sessions of v1 */
    rigFile: rigSaid() as Rig | null, nextRig: null as Rig | null, animals: [] as KnownAnimal[], typed: null as unknown,
    /** What is chosen for this PC, as the main process has it, and why nothing else can be now */
    choice: { ...NOTHING, ...chosen } as Chosen, refuses: '',
    tellRig: (_: Rig | null) => {}, tellBlack: (_: number | null) => {}, tellSaved: (_: string) => {},
    opened: [] as unknown[][],
    storage: new Map<string, string>(),
    /** Says that a window of a scene has opened or closed */
    tellScenes: (_: boolean) => {}
  }
  backend.onAsk = ({ data: { filename }, answer }) => {
    if (backend.status && ['starting', 'running'].includes(backend.status.state)) return answer('describe_error', { error: 'A session is running, and that comes first' })
    if (filename === undefined) return answer('description', { experiment: null, ports: rig.ports, warnings: [] })
    const said = rig.says[filename] ?? {}
    if (typeof said === 'string') return answer('describe_error', { error: said })
    answer('description', described(filename, { ports: rig.ports, ...said }))
  }
  const note = (name: string) => async (...given: unknown[]) => { rig.opened.push([name, ...given]); return true }
  const choose = async (change: Partial<Chosen>) => {
    if (!rig.refuses) Object.assign(rig.choice, change)
    return { isDone: !rig.refuses, why: rig.refuses, choice: choiceOf(rig.choice) }
  }
  Object.assign(window.electron!, link, {
    getRigChoice: async () => choiceOf(rig.choice), chooseForRig: (what, text) => choose({ [what]: text }), chooseDataFolder: () => choose({ dataFolder: 'E:\\mice' }),
    getDisplays: async () => rig.screens, stimulusDisplay: async () => rig.screens.at(-1)!, onDisplaysChanged: () => () => {},
    openFolder: note('openFolder'), openDesigner: note('openDesigner'), showSessionFile: note('showSessionFile'),
    onSceneWindowsChanged: (take) => { const { tellScenes } = rig; rig.tellScenes = (isOpen) => { tellScenes(isOpen); take(isOpen) }; return () => {} }, getSceneWindowState: async () => ({ open: library.shown !== null }),
    getRig: async () => { rig.opened.push(['getRig']); return structuredClone(rig.rigFile) }, getRigFiles: async () => [...rig.rigFile ? [rig.rigFile.path] : [], 'C:\\three-maze\\rigs\\sim.json'],
    chooseRig: async (...file) => { rig.opened.push(['chooseRig', ...file]); return rig.rigFile = rig.nextRig ?? rig.rigFile }, onRigChanged: (take) => { rig.tellRig = take; return () => {} },
    getAnimals: async () => structuredClone({ animals: rig.animals, typed: rig.typed }), keepTypedAnimal: async (typed) => { rig.typed = structuredClone(typed); return true },
    onBlackScreen: (take) => { rig.tellBlack = take; take(null); return () => {} }, freeScreen: note('freeScreen'), onDesignSaved: (take) => { rig.tellSaved = take; return () => {} },
  } satisfies Partial<ElectronBridge>)
  vi.stubGlobal('localStorage', { getItem: (key: string) => rig.storage.get(key) ?? null, setItem: (key: string, value: string) => rig.storage.set(key, value) })
  vi.stubGlobal('CSS', { escape: (text: string) => text })
  vi.stubGlobal('HTMLInputElement', class {})
  vi.stubGlobal('document', { querySelector: () => null, hidden: false })
  for (const level of ['error', 'warn'] as const) vi.spyOn(console, level).mockImplementation(() => {})
  // It would come from another thread, at a time of its own
  vi.spyOn(crypto.subtle, 'digest').mockImplementation(async (_, text) => new Uint8Array(createHash('sha256').update(text as Uint8Array).digest()).buffer)

  /** Until what was asked for is there */
  async function settle(): Promise<void> {
    for (let i = 0; i < 12; i++) {
      await vi.advanceTimersByTimeAsync(60)
      await new Promise(resolve => soon(resolve))
    }
  }

  setActivePinia(createPinia())
  let sessions = 0
  const scope = effectScope(), control = scope.run(createControl)!, app = createApp({ render: () => null })
  app.provide(CONTROL, control)
  return Object.assign(rig, {
    control, rest: control.rest, view: control.view, store: useLibraryStore(),
    shelf: app.runWithContext(() => scope.run(useShelf)!),
    /** The backend answers, and the list is there with all that is known of its mazes */
    async open(): Promise<void> {
      control.store.connect()
      await settle()
    },
    settle,
    /** The window gets the focus, and looks at everything again */
    async focus(): Promise<void> {
      window.dispatchEvent(new Event('focus'))
      await settle()
    },
    /**
     * A session as the main process and the backend have it once its window has opened: `id` is the entry that was started. The main process has
     * forgotten what was typed of its animal then
     */
    async runs(id: string, change: Partial<SessionStatus> = {}): Promise<void> {
      const file = useLibraryStore().entries.find(entry => entry.id === id)!.file
      library.shown = { id, experimentFile: file, rehearsal: change.rehearsal === true }
      rig.tellScenes(true)
      const { subject = null } = library.asked.filter(([what]) => what === 'openScene').at(-1)?.[2] as { subject?: Subject | null } | undefined ?? {}
      backend.begin({ experiment: file, ...subject && { animal: subject.id }, ...change })
      if (subject) Object.assign(rig, { animals: [{ subject, ranAt: Date.now() }, ...rig.animals.filter(one => one.subject.id !== subject.id)], typed: null })
      await settle()
    },
    /** The same of v1: the runtime runs, and the main process has forgotten what was typed of its animal */
    async runsV1(id: string, subject: Subject | null = null, { rehearsal = false } = {}): Promise<void> {
      const { file, design } = useLibraryStore().entries.find(entry => entry.id === id)!
      library.shown = { id, experimentFile: file, rehearsal, config: null, design }
      rig.tellScenes(true)
      Object.assign(runtime, { isUp: true, rehearsal }) // each session has one of its own
      main.start({ experiment: file.replace('.experiment.json', ''), animal: subject?.id ?? null })
      runtime.begin({ session: `ses-${++sessions}` })
      if (subject) Object.assign(rig, { animals: [{ subject, ranAt: Date.now() }, ...rig.animals.filter(one => one.subject.id !== subject.id)], typed: null })
      await settle()
    },
    async endsV1(reason = ''): Promise<void> {
      runtime.enter('complete', reason, 'operator')
      await settle()
      main.gone()
      library.shown = null
      rig.tellScenes(false)
      await settle()
    },
    /** It is over */
    async ends(change: Partial<SessionStatus> = {}): Promise<void> {
      backend.say({ state: 'ended', endedAt: Date.now(), endedBy: 'operator', steps: [], ...change })
      library.shown = null
      rig.tellScenes(false)
      await settle()
    },
    /** The page is closed, and the program goes on */
    leave(): void {
      scope.stop()
      void control.store.disconnect()
    },
    end(): void {
      this.leave()
      vi.useRealTimers()
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })
}
export type RestRig = ReturnType<typeof restRig>

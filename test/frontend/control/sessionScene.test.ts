// In which maze a session runs, for its live view and its map (src/control/session/scene.ts): what the main process has given to the stimulus
// window. The backend knows only which maze the experiment names, and a pair can run in another one.
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createWatch } from '../../../src/console/watch.ts'
import { useGivenScene } from '../../../src/control/session/scene.ts'
import { designOf } from '../../../src/control/session/shown.ts'
import type { ShownScene } from '../../../src/electron.d.ts'
import { useSessionStore } from '../../../src/stores/session.js'
import { sessionBackend } from '../console/sessionBackend.ts'

const FILE = 'hallway04_experiment.py'
const scene = (name: string, more: Partial<ShownScene> = {}): ShownScene =>
  ({ id: 'one', experimentFile: FILE, rehearsal: false, config: { name, objects: [] }, basePath: null, size: { width: 1920, height: 1080 }, ...more })

let backend: ReturnType<typeof sessionBackend>['backend'], shown: ShownScene | null, tellWindows: () => Promise<unknown>
let given: ReturnType<typeof useGivenScene>, store: ReturnType<typeof useSessionStore>, watch: ReturnType<typeof createWatch>
beforeEach(async () => {
  vi.useFakeTimers()
  ;({ backend } = sessionBackend())
  shown = null
  Object.assign(window.electron!, {
    // What goes over the bridge is a copy
    shownScene: async () => structuredClone(shown),
    onSceneWindowsChanged: (take: (isOpen: boolean) => void) => { tellWindows = async () => { take(shown !== null); await vi.advanceTimersByTimeAsync(1) }; return () => {} },
  } satisfies Partial<ElectronBridge>)
  setActivePinia(createPinia())
  ;[store, given, watch] = [useSessionStore(), useGivenScene(), createWatch()]
  store.connect()
  await vi.advanceTimersByTimeAsync(5)
})
afterEach(() => {
  void store.disconnect()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const session = () => watch.see(store, Date.now()).session!
const nameOf = (what: ShownScene | null) => what && what.config!.name
async function begin(more = {}): Promise<void> {
  backend.begin(more)
  await vi.advanceTimersByTimeAsync(1)
}

it('is what the window was given, whatever maze the experiment names', async () => {
  shown = scene('TMaze')
  await begin({ maze: 'Hallway04' })
  expect([nameOf(given.of(session())), nameOf(given.keptOf(session()))]).toEqual(['TMaze', 'TMaze'])
})

it('is known as soon as the window is there, before the backend has heard of the session', async () => {
  shown = scene('of the session before')
  await tellWindows()
  await vi.advanceTimersByTimeAsync(1000)
  watch.ask({ file: FILE, maze: 'Hallway04' }, Date.now())
  expect(given.of(session())).toBe(null)
  shown = scene('Hallway04')
  await vi.advanceTimersByTimeAsync(300)
  await tellWindows()
  // Its size it has only once the backend tells of the session
  expect([nameOf(given.of(session())), given.keptOf(session())]).toEqual(['Hallway04', null])
  shown = scene('Hallway04', { size: { width: 1280, height: 1024 } })
  await begin()
  expect(given.keptOf(session())!.size).toEqual({ width: 1280, height: 1024 })
})

it('is the same one as long as the session runs, also if another window closes: with a new one the live view would be built anew', async () => {
  shown = scene('Hallway04')
  await begin()
  const first = given.of(session())
  await tellWindows()
  await backend.goOn(3)
  expect(first).not.toBe(null)
  expect(given.of(session())).toBe(first)
})

it('stays known when the window has closed, and is not that of the next session', async () => {
  shown = scene('TMaze')
  await begin()
  shown = null
  await tellWindows()
  backend.say({ state: 'ended', endedAt: Date.now() })
  expect(nameOf(given.of(session()))).toBe('TMaze')
  await vi.advanceTimersByTimeAsync(1000)
  await begin()
  expect(given.of(session())).toBe(null)
  // Nor is that of one which opens later the one in which this session ran
  backend.say({ state: 'ended', endedAt: Date.now() })
  shown = scene('Hallway04')
  await tellWindows()
  expect(given.of(session())).toBe(null)
})

it('is in v1 the experiment with its worlds, if there is a text of it', async () => {
  const design = { path: 'C:\\a.experiment.json', name: 'A', worlds: ['day', 'night'], hash: 'x', content: '{}', basePath: 'experiments/a/', eyeHeight: 3.7 }
  shown = scene('', { config: null, design })
  await begin()
  expect(designOf(given.keptOf(session()))).toEqual(design)
  expect(designOf(given.keptOf(session()))).toBe(designOf(given.of(session()))) // the maps know it again by that
  shown = scene('', { config: null, design: { ...design, content: null } })
  await begin()
  expect(given.of(session())).toBe(null)
  expect(designOf(scene('Hallway04'))).toBe(null)
})

it('is not taken from the window of another experiment', async () => {
  shown = scene('Hallway04')
  await begin({ experiment: 'zigzag_experiment.py' })
  expect(given.of(session())).toBe(null)
})

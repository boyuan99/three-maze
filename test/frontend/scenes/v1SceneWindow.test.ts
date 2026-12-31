// The window of the v1 experiment scene (src/scenes/v1/ExperimentScene.vue), mounted in Node through the app's own
// routes (test/frontend/pages/host.ts) with a stand-in for the motion worker: what it tells the worker when it is left
// or closed, and the screen that it puts over the picture. The scene in it is tested in v1Scene.test.ts, the words
// of the screen in endScreen.test.ts.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ToMotionWorker, WorkerExperimentInit, WorkerStatus } from '../../../src/motion/port.ts'
import type { WalkerInit } from '../../../src/rehearsal/port.ts'
import { buildPages, PageElement, pageRenderer } from '../pages/host.ts'

const ROOM = {
  objects: [{ name: 'floor', geometry: { type: 'box', width: 20, height: 1, depth: 20 }, position: { x: 0, y: -0.5, z: 0 }, physics: { enabled: true } }]
}

let built: Awaited<ReturnType<typeof buildPages>>
beforeAll(async () => { built = await buildPages() })
afterAll(() => built.remove())
beforeEach(() => { vi.spyOn(console, 'info').mockImplementation(() => {}) })
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const ADDRESS = '?link=ws://127.0.0.1:52011&session=ses-1&maze=Room&displayMode=latest'

/** The window; `electron`: what the main process answers it */
async function mountWindow({ address = '', electron }: { address?: string, electron?: object } = {}) {
  const { pages } = built, posted: ToMotionWorker[] = []
  let worker!: { onmessage(event: { data: WorkerStatus }): void }
  vi.stubGlobal('Worker', class {
    constructor() { worker = this as unknown as typeof worker }
    postMessage(message: ToMotionWorker) { posted.push(message) }
    terminate() {}
  })
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  vi.stubGlobal('fetch', async () => Response.json(ROOM))
  const window = Object.assign(new EventTarget(), electron && { electron })
  vi.stubGlobal('window', window)
  const router = pages.createRouter({ history: pages.createMemoryHistory(), routes: pages.generateRoutes() })
  await router.push(`/v1/experiment${address}`)
  const page = new PageElement('main')
  const app = pageRenderer(pages).createApp({ render: () => pages.h(pages.RouterView) }).use(router)
  app.mount(page)
  const settled = () => new Promise(resolve => setImmediate(resolve))
  return {
    page, posted,
    /** Closed as a person closes it: the page goes, and nothing in it is unmounted */
    close: () => { window.dispatchEvent(new Event('pagehide')) },
    unmount: () => { app.unmount() },
    async tell(status: WorkerStatus) {
      worker.onmessage({ data: status })
      await settled()
    }
  }
}

/** The window, whose scene has started its motion worker; the runtime has not answered yet */
async function openWindow(...how: Parameters<typeof mountWindow>) {
  const window = await mountWindow(...how.length ? how : [{ address: ADDRESS }])
  await vi.waitFor(() => expect(window.posted).toMatchObject([{ type: 'init', session: 'ses-1' }]))
  await new Promise(resolve => setImmediate(resolve))
  return window
}

describe('in Electron the main process gives the window what it shows', () => {
  const experiment = (initialWorld = 'room') => new TextEncoder().encode(JSON.stringify({
    format: 'three-maze-experiment', version: '1.0', units: { length: 'cm' }, initialWorld,
    worlds: { room: { fall: 'none', objects: [{ type: 'box', id: 'floor', size: [40, 1, 40], position: [0, -0.5, 0] }], spawns: { start: { position: [0, 0, 5] } } } }
  }))
  const v1 = { link: 'ws://127.0.0.1:52012', session: 'ses-1', experiment: '实验 1.experiment.json', eyeHeight: 2.5, displayMode: 'smooth', displayDelayUs: 7000 }
  /** As electron/preload.cjs has it */
  const electron = (more: object) => ({ refuseScene: vi.fn(), getWindowDisplayInfo: async () => null, ...more })

  it('its settings, and the file with its bytes, which need not lie in the app; the address counts for nothing', async () => {
    const main = electron({ getSceneConfig: async () => ({ sceneName: 'x', config: null, v1: { ...v1, given: { bytes: experiment(), base: 'maze://m1/' } } }) })
    const { posted, page, unmount } = await openWindow({ address: ADDRESS, electron: main })
    expect(posted[0]).toMatchObject({
      type: 'init', url: 'ws://127.0.0.1:52012', session: 'ses-1', motion: { eyeHeight: 2.5 },
      experiment: { id: '实验 1', initialWorld: 'room', worlds: { room: { spawns: { start: { position: [0, 0, 5] } } } } }
    })
    expect([page.textContent, main.refuseScene.mock.calls]).toEqual(['', []])
    unmount()
  })

  it('in a rehearsal also a worker for the walker, which gets the floors and an end of a port to the motion worker, and the keys at this window go there', async () => {
    const given = { bytes: experiment(), base: 'maze://m1/' }, page = Object.assign(new EventTarget(), { title: '', pointerLockElement: null })
    vi.stubGlobal('document', page)
    for (const rehearsal of [true, false]) {
      const main = electron({ document: page, getSceneConfig: async () => ({ sceneName: 'x', config: null, v1: { ...v1, given, ...rehearsal && { rehearsal } } }) })
      const { posted, unmount } = await mountWindow({ electron: main })
      Object.assign(window, { document: page })
      await vi.waitFor(() => expect(posted).toHaveLength(rehearsal ? 2 : 1))
      if (!rehearsal) {
        expect(posted[0]).not.toHaveProperty('walker')
        unmount()
        continue
      }
      const [walker, motion] = posted as unknown as [WalkerInit, WorkerExperimentInit]
      expect(walker).toMatchObject({ type: 'init', eyeHeight: 2.5, seed: expect.any(Number), experiment: { initialWorld: 'room', worlds: { room: { zones: {} } } } })
      walker.port.postMessage('from the walker')
      expect(await new Promise(resolve => { motion.walker!.onmessage = ({ data }) => resolve(data) })).toBe('from the walker')
      motion.walker!.close()
      await vi.waitFor(() => expect(page.title).toBe('Rehearsal: 实验 1.experiment.json'))
      await vi.waitFor(() => {
        window.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { code: 'ArrowUp', key: 'ArrowUp', composedPath: () => [null] }))
        expect(posted[2]).toEqual({ type: 'drive', parts: { forward: 0.6, left: 0, turn: 0, look: 0 } })
      })
      unmount()
      expect(posted.at(-2)).toEqual({ type: 'drive', parts: { forward: 0, left: 0, turn: 0, look: 0 } })
    }
  })

  it('and hears why it cannot show it, for the rig runtime would wait in vain', async () => {
    const main = electron({ getSceneConfig: async () => ({ sceneName: 'x', config: null, v1: { ...v1, given: { bytes: experiment('rom'), base: 'maze://m1/' } } }) })
    const { page, posted, unmount } = await mountWindow({ electron: main })
    await vi.waitFor(() => expect(main.refuseScene).toHaveBeenCalled())
    expect(main.refuseScene.mock.calls).toEqual([[expect.stringMatching(/^实验 1\.experiment\.json cannot run:\n.*rom/)]])
    expect(page.textContent).toMatch(/^The session cannot start实验 1\.experiment\.json cannot run:/)
    expect(posted).toEqual([])
    unmount()
  })

  it('and what keeps the scene from joining the session; of all that comes later the runtime hears over the link', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const given = { bytes: experiment(), base: 'maze://m1/' }, reason = "the world 'room' could not be built: the animal at its spawn point 'start' (0, 0, 5) overlaps 'wall'"
    for (const [before, told] of [[['loading', 'connecting'], [[reason]]], [['loading', 'connecting', 'running'], []]] as const) {
      const main = electron({ getSceneConfig: async () => ({ sceneName: 'x', config: null, v1: { ...v1, given } }) })
      const { tell, unmount } = await openWindow({ electron: main })
      for (const state of before) await tell({ type: 'status', state })
      await tell({ type: 'status', state: 'fault', reason })
      expect(main.refuseScene.mock.calls).toEqual(told)
      unmount()
    }
  })
})

describe('the window of the scene', () => {
  it('tells the worker that it was closed, once', async () => {
    const { posted, close, unmount } = await openWindow()
    close()
    unmount()
    expect(posted.slice(1)).toEqual([{ type: 'stop', reason: 'its window was closed or reloaded' }])
  })

  it('stops the scene too when it goes to another page', async () => {
    const { posted, close, unmount } = await openWindow()
    unmount()
    close()
    expect(posted.slice(1)).toEqual([{ type: 'stop' }])
  })

  it('shows why the scene has stopped, and goes on doing so when the worker has stopped as well', async () => {
    const { page, tell, unmount } = await openWindow()
    expect(page.textContent).toBe('')
    await tell({ type: 'status', state: 'fault', reason: 'the link to the rig runtime closed (code 1006)', code: 1006 })
    const said = page.textContent
    expect(said).toMatch(/^The scene has stoppedThe link to the rig runtime closed \(code 1006\)\. The session ends with it\./)
    await tell({ type: 'status', state: 'stopped', reason: 'x' })
    expect(page.textContent).toBe(said)
    unmount()
  })
})

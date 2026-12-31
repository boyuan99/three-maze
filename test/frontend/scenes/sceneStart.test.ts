// How the page of an experiment starts: it asks the main process for its configuration as soon as it is
// there, and says so if there is none. What a page draws needs WebGL and is not tested here.
import { createRenderer, h, ssrContextKey } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import PythonCustomScene from '../../../src/scenes/serial/PythonCustomScene.vue'
import { PageElement, pageRenderer } from '../pages/host.ts'

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout'] }) // no time passes: a page that waits never asks
  for (const level of ['log', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('the page asks for its configuration at once', async () => {
  const getSceneConfig = vi.fn(async () => null)
  vi.stubGlobal('window', { electron: { getSceneConfig } })
  // Vitest compiles a page for server-side rendering, without a render function; a canvas is all that
  // its start needs of it
  let error = null as string | null
  const render = (...[, , , setup]: [unknown, unknown, unknown, { error: string | null }]) => {
    error = setup.error
    return h('canvas', { ref: 'canvas' })
  }
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:id', component: {} }] })
  await router.push('/serial_custom_1')
  pageRenderer({ createRenderer } as never).createApp({ ...PythonCustomScene, render }).provide(ssrContextKey, {}).use(router).mount(new PageElement('main'))
  expect(getSceneConfig).toHaveBeenCalledTimes(1)
  await vi.waitFor(() => expect(error).toMatch(/^Scene configuration not found/))
})

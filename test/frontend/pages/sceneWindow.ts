// Opens the page of a scene window with a Python experiment (src/scenes/serial/PythonCustomScene.vue) in Node
// (host.ts), through the app's own routes. The frames, the backend's messages and the WebGL that three.js draws with
// are the test's; the page, its physics, the keys and the client of the backend are real.
import { expect, vi } from 'vitest'
import { socketStandIn } from '../fakeBackend.ts'
import { buildPages, PageElement, pageRenderer } from './host.ts'

const ROOM = {
  name: 'Room',
  objects: [{ name: 'floor', geometry: { type: 'box', width: 2000, height: 1, depth: 2000 }, position: { x: 0, y: -0.5, z: 0 }, physics: { enabled: true } }]
}

/** A WebGL 2 context that draws nothing */
function webGL() {
  const numbers = new Map<string, number>()
  const answers: Record<string, (...args: any[]) => unknown> = {
    getContextAttributes: () => ({ alpha: true, antialias: true }),
    getExtension: () => null,
    getParameter: (name) => name === gl.VERSION ? 'WebGL 2.0' : name === gl.VIEWPORT || name === gl.SCISSOR_BOX ? [0, 0, 1, 1] : 4096,
    getProgramParameter: (_program, name) => name === gl.LINK_STATUS ? true : 0,
    getProgramInfoLog: () => '',
    getShaderInfoLog: () => '',
    getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
    isContextLost: () => false
  }
  const gl: any = new Proxy(answers, {
    get(_, name: string) {
      if (answers[name]) return answers[name]
      if (/^create/.test(name)) return () => ({})
      if (!/^[A-Z]/.test(name)) return () => {}
      if (!numbers.has(name)) numbers.set(name, 2 ** 14 + numbers.size) // apart from each other is all that counts
      return numbers.get(name)
    }
  })
  return gl
}

/** The window at this address, connected; it has just asked the backend for its experiment, room_experiment.py */
export async function openSceneWindow({ pages }: Awaited<ReturnType<typeof buildPages>>, address: string) {
  const sockets = socketStandIn()
  let next = (_time: number) => {}
  let time = 1000
  vi.stubGlobal('requestAnimationFrame', (callback: typeof next) => { next = callback })
  const document = Object.assign(new EventTarget(), {
    title: 'three-maze', pointerLockElement: null as object | null, exitPointerLock() { document.pointerLockElement = null }
  })
  const window = Object.assign(new EventTarget(), {
    document,
    innerWidth: 1920,
    innerHeight: 1080,
    cancelAnimationFrame() {},
    electron: {
      getSceneConfig: async () => ({ config: structuredClone(ROOM), experimentFile: 'room_experiment.py' }),
      getWindowDisplayInfo: async () => null,
      getWsPort: async () => 8765
    }
  })
  for (const [name, value] of Object.entries({ window, self: window, document })) vi.stubGlobal(name, value)
  Object.assign(PageElement.prototype, {
    getContext: webGL,
    async requestPointerLock(this: PageElement) { document.pointerLockElement = this }
  })

  const router = pages.createRouter({ history: pages.createMemoryHistory(), routes: pages.generateRoutes() })
  await router.push(`/scene/custom/${address}`)
  const page = new PageElement('main')
  const app = pageRenderer(pages).createApp({ render: () => pages.h(pages.RouterView) }).use(pages.createPinia()).use(router)
  app.mount(page)
  await vi.waitFor(() => expect(sockets).toHaveLength(1), { interval: 1, timeout: 10_000 })
  const socket = sockets[0]!
  const settled = () => new Promise(resolve => setImmediate(resolve))
  socket.onopen()
  await settled()
  const registration = socket.sent.find(message => message.type === 'experiment_register')!

  return {
    window,
    document,
    canvas: page.byTag('canvas')[0]!,
    text: () => page.textContent,
    /** With which data the window has sent messages of this type */
    sent: (type: string) => socket.sent.filter(message => message.type === type).map(message => message.data),
    /** A message of the backend, by itself or as the answer to the window's registration */
    receive: async (type: string, data: object = {}, isAnswer = false) => {
      socket.onmessage({ data: JSON.stringify({ type, data, requestId: isAnswer ? registration.requestId : undefined }) })
      await settled()
    },
    frame: () => { next(time += 1000 / 60) },
    close: async () => { app.unmount(); await settled() }
  }
}

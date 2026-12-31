// The stimulus window of v0.3 for a test page: its own page (src/scenes/serial/PythonCustomScene.vue), with the test in
// the place of the backend and of the main process. The test puts the animal somewhere and reads the pixels in the very
// frame that reports the position.
//
//   const stimulus = await openV0Stimulus(maze)                  // the maze as the main process gives it to the window
//   const { position, pixels } = await stimulus.put([x, z, heading])
import { createPinia } from 'pinia'
import { createApp, h } from 'vue'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'
import type { V0SceneConfig } from '../../src/compat/v0/index.ts'
import PythonCustomScene from '../../src/scenes/serial/PythonCustomScene.vue'
import { frame, pixelsOf, sleep } from './pixels.ts'

interface Message { type: string, data: Record<string, number>, requestId?: string }
/** The middle of the ball that is the animal, cm, and its heading, radians */
export interface Position { x: number, y: number, z: number, theta: number }

/** Its canvas goes into the element #stimulus */
export async function openV0Stimulus(maze: V0SceneConfig) {
  const sent: Message[] = []
  let receive = (_message: { type: string, data: object, requestId?: string }) => {}
  window.WebSocket = class {
    readyState = 1
    onopen?: () => void
    onmessage?: (event: { data: string }) => void
    constructor() {
      receive = message => this.onmessage?.({ data: JSON.stringify(message) })
      setTimeout(() => this.onopen?.(), 0)
    }
    send(text: string) {
      const message = JSON.parse(text) as Message
      sent.push(message)
      if (message.type === 'connect') setTimeout(() => receive({ type: 'connected', data: { blank: false } }), 0)
      // It answers the backend only while its own experiment runs
      if (message.type === 'experiment_register') {
        setTimeout(() => receive({ type: 'experiment_registered', requestId: message.requestId, data: { state: {} } }), 0)
      }
    }
    close() {}
  } as unknown as typeof WebSocket
  const getSceneConfig = async () => ({ config: structuredClone(maze), experimentFile: 'room_experiment.py' })
  Object.assign(window, { electron: { getSceneConfig, getWsPort: async () => 8765 } })
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:id', component: PythonCustomScene }] })
  await router.push('/serial_custom_test')
  createApp({ render: () => h(RouterView) }).use(createPinia()).use(router).mount('#stimulus')
  while (!sent.some(({ type }) => type === 'experiment_start')) await sleep(20)
  const canvas = document.querySelector<HTMLCanvasElement>('#stimulus canvas')!, gl = canvas.getContext('webgl2')!
  let seq = 0
  /** The position that the page reports, and what it shows in that frame */
  async function look() {
    receive({ type: 'serial_data', data: { seq: ++seq, velocity: { x: 0, y: null, z: 0 }, deltaTheta: 0 } })
    for (;;) {
      await frame() // after the page's own callback, before the picture is shown and the buffer cleared
      const report = sent.find(({ type, data }) => type === 'position_update' && data.seq === seq)
      if (report) return { position: report.data as unknown as Position, pixels: pixelsOf(canvas, gl) }
    }
  }
  return {
    canvas,
    look,
    /** Puts the animal somewhere, and looks. From higher than 0.5 cm, and beside the floor, it falls meanwhile */
    async put([x, z, theta]: readonly [number, number, number], y = 0.5) {
      receive({ type: 'position_confirm', data: { action: 'set', x, y, z, theta } })
      await frame()
      await frame()
      return look()
    }
  }
}

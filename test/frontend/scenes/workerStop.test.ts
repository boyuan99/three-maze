// The motion worker's answer to the scene's stop message (src/motion/worker.ts): the reason the scene
// gives goes to the rig runtime with the close of the link, where the session record can name it. It comes
// on the worker itself or, once there are reports of the render host, behind these on the render port. The
// worker's module runs here in Node, with stand-ins for its realm's messages and WebSocket.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import type { FromRenderHost, ToMotionWorker, WorkerInit, WorkerStatus } from '../../../src/motion/port.ts'
import { welcome } from '../motion/linkHarness.ts'

const FLOOR = { geometry: { type: 'box', width: 20, height: 1, depth: 20 }, position: { x: 0, y: -0.5, z: 0 }, physics: { enabled: true } }
const INIT: Omit<WorkerInit, 'port'> = {
  type: 'init', manifest: v0Manifest({ objects: [FLOOR] }, { rapierVersion: '0.14.0' }).manifest, motion: { eyeHeight: 3.7 },
  start: { x: 0, feetY: 0, z: 0, yaw: 0 }, url: 'ws://127.0.0.1:52011', session: 'ses-1', versions: {},
}

describe('a stop message', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  /** A new motion worker: post() is the scene's end of it */
  async function startWorker() {
    const statuses: WorkerStatus[] = []
    const closes: Array<[number, string]> = [], sent: Array<{ type: string, data: unknown }> = []
    let socket!: WebSocket
    vi.stubGlobal('onmessage', null)
    vi.stubGlobal('postMessage', (status: WorkerStatus) => statuses.push(status))
    vi.stubGlobal('WebSocket', class {
      constructor() { socket = this as unknown as WebSocket }
      send(text: string) { if (!closes.length) sent.push(JSON.parse(text)) }
      close(code: number, reason: string) { closes.push([code, reason]) }
    })
    await import('../../../src/motion/worker.ts')
    const post = (data: ToMotionWorker) => (globalThis.onmessage as unknown as (event: { data: unknown }) => void)({ data })
    return { statuses, closes, sent, post, receive: (message: object) => socket.onmessage!({ data: JSON.stringify(message) } as MessageEvent) }
  }

  it('closes the link with the reason the scene gives', async () => {
    const { statuses, closes, post } = await startWorker()
    const { port1, port2 } = new MessageChannel()
    post({ ...INIT, port: port2 })
    await vi.waitFor(() => expect(statuses.at(-1)?.state).toBe('connecting'), { timeout: 20_000 }) // it starts Rapier first
    post({ type: 'stop', reason: 'a frame could not be drawn: x' })
    expect(closes).toEqual([[1000, 'a frame could not be drawn: x']])
    expect(statuses.at(-1)).toEqual({ type: 'status', state: 'stopped', reason: 'a frame could not be drawn: x' })
    port1.close()
  })

  it('on the render port leaves the reports that came before it time to go out', async () => {
    const { statuses, closes, sent, post, receive } = await startWorker()
    const { port1, port2 } = new MessageChannel()
    post({ ...INIT, port: port2 })
    await vi.waitFor(() => expect(statuses.at(-1)?.state).toBe('connecting'))
    receive(welcome({ session: INIT.session }))
    expect(statuses.at(-1)?.state).toBe('running')
    const reports = ['red', 'green', 'blue'].map((world, frame) => ({
      kind: 'frames' as const, time_origin_us: 1, world,
      frames: [{ frame, t_raf_us: frame, t_start_us: frame, t_end_us: frame, epoch: frame, flags: 0 }]
    }))
    const messages: FromRenderHost[] = [
      ...reports.map((report) => ({ type: 'render_report' as const, report })), { type: 'stop', reason: 'a frame could not be drawn: x' }
    ]
    for (const message of messages) port1.postMessage(message)
    port1.close() // as the scene does, which closes
    await vi.waitFor(() => expect(closes).toEqual([[1000, 'a frame could not be drawn: x']]))
    expect(sent.flatMap(({ type, data }) => (type === 'render.report' ? [data] : []))).toEqual(reports)
    expect(statuses.at(-1)).toEqual({ type: 'status', state: 'stopped', reason: 'a frame could not be drawn: x' })
  })

  it('before the link exists gives the reason back, or says that the scene closed', async () => {
    const early = await startWorker()
    early.post({ type: 'stop', reason: 'the render host could not start: x' })
    expect(early.statuses).toEqual([{ type: 'status', state: 'stopped', reason: 'the render host could not start: x' }])
    early.post({ type: 'stop' })
    expect(early.statuses.at(-1)?.reason).toBe('the scene closed')
  })
})

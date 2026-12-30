// The operator's live view (src/console/liveView.ts) of a session that runs in the v1 scene beside it (smoke.mjs
// --view, and test/perf/view). It is a monitor of the rig runtime (protocol/v1/SPEC.md), as the control window is, and draws the same
// experiment file. The positions are those of the telemetry, ten a second, and the feet are on a floor at height 0; the
// events of the session do not reach a monitor here, so the view has the ways between the worlds from the file.
//
//   ?link=ws://127.0.0.1:<port>&experiment=<path from the root of the site>[&seed=<that of the session>]
//
// window.viewResult() says how it went.
import type * as THREE from 'three'
import { WebGLRenderer } from 'three'
import type { Design } from '../../src/console/design.ts'
import { createLiveView } from '../../src/console/liveView.ts'
import type { LiveState } from '../../src/console/liveView.ts'

interface Counts { programs: number, textures: number, linked: number }
export interface ViewResult {
  error?: string
  /** What it said, and when, ms since the page was opened */
  said: Array<LiveState & { ms: number }>
  /** Pictures drawn, and how long the page took for one, ms */
  pictures: number
  longest: number
  mean: number
  /** What else held the page up for 50 ms and more since it was live first, ms */
  tasks: number[]
  /** Of its graphics context: when it was live first, and now. `linked`: shader programs handed to the graphics card */
  opened: Counts | null
  now: Counts | null
  /** The worlds that the telemetry named */
  worlds: string[]
}
declare global {
  interface Window { viewResult?: () => ViewResult }
}

const query = new URLSearchParams(location.search), experiment = query.get('experiment')!
const result: ViewResult = { said: [], pictures: 0, longest: 0, mean: 0, tasks: [], opened: null, now: null, worlds: [] }
let renderer: THREE.WebGLRenderer | null = null, linked = 0, spent = 0
window.viewResult = () => ({ ...result, now: counts(), mean: spent / Math.max(1, result.pictures) })
const counts = (): Counts | null => renderer && { programs: renderer.info.programs!.length, textures: renderer.info.memory.textures, linked }

class Counted extends WebGLRenderer {
  constructor(parameters: THREE.WebGLRendererParameters) {
    super(parameters)
    renderer = this
    const gl = this.getContext(), { linkProgram } = gl, { render } = this
    gl.linkProgram = (program) => {
      linked++
      linkProgram.call(gl, program)
    }
    this.render = (scene, camera) => {
      const start = performance.now()
      render.call(this, scene, camera)
      if (this.getRenderTarget() || !result.opened) return
      const ms = performance.now() - start
      result.pictures++
      result.longest = Math.max(result.longest, ms)
      spent += ms
    }
  }
}

new PerformanceObserver((list) => {
  if (result.opened) result.tasks.push(...list.getEntries().map(({ duration }) => duration))
}).observe({ type: 'longtask' })

async function open(): Promise<void> {
  const answer = await fetch(`/${experiment}`)
  const design: Design = {
    content: await answer.text(), basePath: experiment.slice(0, experiment.lastIndexOf('/') + 1), ...query.has('seed') && { seed: Number(query.get('seed')) }
  }
  const view = createLiveView(document.getElementById('view')!, {
    design, aspect: 16 / 9, WebGLRenderer: Counted,
    onChange(state) {
      result.said.push({ ...state, ms: Math.round(performance.now()) })
      if (state.isLive) result.opened ??= counts()
    }
  })
  const link = new WebSocket(query.get('link')!), now = () => Math.round(performance.now() * 1000)
  link.onopen = () => link.send(JSON.stringify({
    type: 'hello', t: now(), id: 'hello', data: { protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'view-smoke', version: '1' } }
  }))
  link.onmessage = ({ data }) => {
    const { type, data: { state, telemetry } = {} as any } = JSON.parse(data)
    if (type !== 'session.state') return
    const { pose, task, late_frames: lateFrames } = telemetry ?? {}
    view.setStatus({ state: state === 'complete' ? 'ended' : state === 'aborted' ? 'failed' : 'running', blackBy: task?.black_by, window: { lateFrames } })
    if (!pose) return
    if (!result.worlds.includes(pose.world)) result.worlds.push(pose.world)
    view.addPositions([[Date.now(), pose.x, pose.z, 0, pose.yaw, task?.trial ?? 0]], pose.world)
  }
}
open().catch((error) => { result.error = String(error?.stack ?? error) })

// The stimulus of an experiment file for a test page: the scene of a session of v1 (src/scenes/v1/experimentScene.ts),
// with the test in the place of the motion worker. The test puts the animal somewhere, takes it from world to world and
// reads the pixels.
//
//   const stimulus = await openV1Stimulus('experiments/s-track/s-track.experiment.json')
//   const pixels = await stimulus.at({ x, y, z, heading }, time)   // the feet, cm; ms, later each time
import type { CompiledWorldTransition } from '../../src/compiler/ir.ts'
import type { Standing } from '../../src/console/mazeView.ts'
import type { ToRenderHost, WorkerExperimentInit, WorkerStatus } from '../../src/motion/port.ts'
import type { MotionWorkerHandle } from '../../src/scenes/v1/experimentScene.ts'
import { startExperimentScene } from '../../src/scenes/v1/experimentScene.ts'
import { pixelsOf, sleep } from './pixels.ts'

/** The eye above the feet, cm, as in the rig files that come with the app */
export const EYE = 3.7

/** Its canvas goes into the element #stimulus, over all of the window */
export async function openV1Stimulus(path: string) {
  const canvas = document.createElement('canvas')
  canvas.style.cssText = 'position: fixed; inset: 0; width: 100%; height: 100%'
  document.getElementById('stimulus')!.append(canvas)
  let init: WorkerExperimentInit | null = null
  const worker: MotionWorkerHandle = {
    postMessage(message) { if (message.type === 'init') init = message as WorkerExperimentInit },
    onmessage: null, onerror: null, terminate() {}
  }
  const scene = await startExperimentScene({
    canvas, config: { experiment: path, link: 'ws://127.0.0.1:1', session: 'pixels', eyeHeight: EYE, displayMode: 'latest' },
    width: innerWidth, height: innerHeight, pixelRatio: 1, onStatus: ({ state, reason }) => { if (state === 'fault') throw new Error(reason) },
    scheduler: { request: callback => requestAnimationFrame(callback), cancel: handle => cancelAnimationFrame(handle) },
    createWorker: () => worker
  })
  const { port, experiment: { initialWorld } } = init!
  const running: WorkerStatus = {
    type: 'status', state: 'running', world: initialWorld,
    device: { profile: 'v1', completeness: 'counted', integrity: 'crc8', seq_source: 'device', time_source: 'device', period_us: 50_000 }
  }
  worker.onmessage!({ data: running } as MessageEvent)
  await scene.ready
  const gl = canvas.getContext('webgl2')!
  let seq = -1, epoch = 0, last: Standing & { time: number }
  const post = (message: ToRenderHost) => port.postMessage(message)
  const pose = (at: Standing, time: number) => {
    last = { ...at, time }
    post({ type: 'pose', pose: { seq: ++seq, epoch, t_dev_us: 1000 * time, x: at.x, feetY: at.y, z: at.z, yaw: at.heading } })
  }
  return {
    canvas,
    /** What is seen at a time from a place */
    async at(at: Standing, time: number): Promise<Uint8Array> {
      pose(at, time)
      for (let tries = 0; tries < 200; tries++) {
        await sleep(2) // the pose comes through the port
        // By its time: while a fade covers the old world, the pose is still the last one there
        if (scene.host!.renderFrame().tDevUs === 1000 * time) return pixelsOf(canvas, gl)
      }
      throw new Error(`the stimulus did not draw sample ${seq}; it refused ${scene.refused}`)
    },
    /** The task takes the animal to another world, at the time of the last pose, or changes the world around it */
    go(world: string, transition: CompiledWorldTransition, isInPlace = false) {
      post({ type: 'render_state', change: { seq, epoch: ++epoch, t_dev_us: 1000 * last.time, world, transition, ...isInPlace && { kept: true } } })
    },
    /** The transition is over: the motion worker says so */
    end(world: string) { post({ type: 'render_state', change: { seq, epoch, t_dev_us: 1000 * last.time, world, transition: null } }) }
  }
}

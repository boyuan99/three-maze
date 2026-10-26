// The motion worker against the rig runtime (plan item MOT-12): the Vite bundle of
// src/motion/worker.ts in a worker thread, with Node's WebSocket, connects to the link server of
// threemaze/ (test/backend/runtime/link_runtime_child.py), which runs a session on the simulated v1
// device at 20 and 250 samples per second, with samples dropped on the way. The scene is Hallway04
// through the v0 bridge, the gate's fallback scene.
//
// Checked from the runtime's own records (its link log, link.jsonl): every sample the device's
// reader handed to the session got exactly one pose, in seq order, equal bit for bit to the same
// samples through the same modules in Node; the dropped samples gave one seq_gap event; the runtime
// measured no missing heartbeat and no gap of 100 ms or more; nothing was refused or undelivered;
// the session ended with complete and the 4004 close.
//
// It needs the Python environment that npm ci creates (.venv); without it, as in the JavaScript CI
// job, it is skipped. No real device is opened: the child refuses a rig with any device that is not
// simulated.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { V0_PLAYER } from '../../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import { createMotionCore } from '../../../src/motion/core.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { linkEvent, linkPose } from '../../../src/motion/link.ts'
import type { ColliderManifest } from '../../../src/motion/manifest.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import type { StartPose, ToRenderHost, WorkerStatus } from '../../../src/motion/port.ts'
import { createZones } from '../../../src/motion/zones.ts'
import type { EventData, Pose, Sample } from '../../../src/protocol/linkTypes.ts'
import { REPO_ROOT } from '../v0Reference/harness.ts'
import { buildWorkerBundle } from './workerBundle.ts'
import type { WorkerBundle } from './workerBundle.ts'

const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const CHILD = path.join(REPO_ROOT, 'test', 'backend', 'runtime', 'link_runtime_child.py')
const WORLD = 'hallway04'
const EYE_HEIGHT = 3.7
const [, centreY] = V0_PLAYER.position
const START: StartPose = { x: V0_PLAYER.position[0], feetY: centreY - V0_PLAYER.shape.radius,
  z: V0_PLAYER.position[2], yaw: 0 }
// Forward runs, sideways steps and turns both ways, looped (as test/backend/runtime/test_link.py)
const ALL_AXES = { kind: 'segments', segments: [
  { durationS: 0.3, forwardCmPerS: 11.168 },
  { durationS: 0.25, yawDegPerS: 45, leftCmPerS: 3.0 },
  { durationS: 0.25, forwardCmPerS: -5.0, yawDegPerS: -90, leftCmPerS: -1.5 },
] }

interface RuntimeEnd {
  state: string
  folder: string
  counts: Record<string, number>
  alarms: string[]
  stream: Record<string, unknown> | null
  samples: Sample[]
}

type LogRecord = { event: string, message?: any, [key: string]: any }

function hallway04(): V0SceneConfig {
  const file = path.join(REPO_ROOT, 'public', 'mazes', 'Hallway04', 'Hallway04.json')
  return { ...JSON.parse(readFileSync(file, 'utf8')), _basePath: 'mazes/Hallway04/' }
}

/** The samples through the same modules in Node: the poses and events the worker must send. */
async function reference(manifest: ColliderManifest, samples: Sample[]) {
  await RAPIER.init()
  const world = instantiate(RAPIER, manifest)
  const mover = createHoverMover(RAPIER, world.world, {
    x: START.x, z: START.z, feetY: START.feetY, eyeHeight: EYE_HEIGHT,
    gravity: manifest.motion?.gravity, fall: manifest.motion?.fall,
  })
  const events: EventData[] = []
  const core = createMotionCore({
    mover, zones: createZones(RAPIER, world), yaw: START.yaw, epoch: 0,
    onEvent: (event) => {
      const data = linkEvent(event, WORLD)
      if (data && data !== 'unstamped') events.push(data)
    },
  })
  const poses = samples.map((s) => {
    if (s.gap > 0) {
      events.push({ kind: 'seq_gap', seq: s.seq, epoch: 0, t_dev_us: s.t_dev_us, world: WORLD, lost: s.gap })
    }
    return linkPose(core.apply({ ...s, seq_source: 'device' })!)
  })
  world.world.free()
  return { poses, events }
}

/** Starts the runtime; resolves with its link URL, then (end) with its last report. */
function startRuntime(rigFile: string, dataRoot: string, session: string, seconds: number) {
  const child = spawn(PYTHON, [CHILD, rigFile, dataRoot, session, WORLD, String(seconds)], {
    cwd: REPO_ROOT, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', THREEMAZE_SIM: '' },
  })
  let stderr = ''
  child.stderr.on('data', (chunk: Buffer) => { stderr += chunk.toString() })
  const lines = createInterface({ input: child.stdout })
  const queue: string[] = []
  const waiting: Array<(line: string) => void> = []
  lines.on('line', (line) => {
    const next = waiting.shift()
    if (next) next(line)
    else queue.push(line)
  })
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
  const nextLine = () => new Promise<string>((resolve, reject) => {
    const line = queue.shift()
    if (line !== undefined) return resolve(line)
    waiting.push(resolve)
    exited.then((code) => reject(new Error(`the runtime exited (${code}): ${stderr}`)))
  })
  return {
    first: nextLine().then((line) => JSON.parse(line) as { url: string, session: string }),
    end: () => nextLine().then((line) => JSON.parse(line) as RuntimeEnd),
    exited,
    kill: () => { if (child.exitCode === null) child.kill() },
  }
}

const run = existsSync(PYTHON) ? describe : describe.skip

run('the motion worker against the rig runtime and the simulated v1 device', () => {
  let bundle: WorkerBundle
  let dir: string
  const config = hallway04()
  const manifest = v0Manifest(config, { rapierVersion: '0.14.0' }).manifest

  beforeAll(async () => {
    bundle = await buildWorkerBundle(new URL('../../../src/motion/worker.ts', import.meta.url))
    dir = mkdtempSync(path.join(tmpdir(), 'three-maze-motion-runtime-'))
  }, 120_000)
  afterAll(() => {
    bundle?.remove()
    if (dir) rmSync(dir, { recursive: true, force: true })
  })

  for (const { rate, periodUs, drop } of [
    { rate: 20, periodUs: 50_000, drop: { seq: 12, count: 2 } },
    { rate: 250, periodUs: 4000, drop: { seq: 300, count: 3 } },
  ]) {
    it(`at ${rate} samples/s: one pose per sample, the same as in Node, heartbeat gaps under 100 ms`,
      async () => {
        const rig = JSON.parse(readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8'))
        Object.assign(rig.devices.ball, {
          periodUs, trajectory: ALL_AXES, faults: [{ type: 'drop', ...drop }],
        })
        delete rig.$schema
        const rigFile = path.join(dir, `rig-${rate}.json`)
        writeFileSync(rigFile, JSON.stringify(rig, null, 2))
        const runtime = startRuntime(rigFile, path.join(dir, 'data'), `ses-motion-${rate}`, 3)
        const worker = bundle.start()
        const statuses: WorkerStatus[] = []
        worker.on('message', (status: WorkerStatus) => statuses.push(status))
        const channel = new NodeMessageChannel()
        const toHost: ToRenderHost[] = []
        channel.port1.on('message', (message: ToRenderHost) => toHost.push(message))
        let end: RuntimeEnd
        try {
          const { url, session } = await runtime.first
          worker.postMessage({
            type: 'init', manifest, motion: { eyeHeight: EYE_HEIGHT }, start: START, url, session,
            world: WORLD, versions: { three: '0.169.0' }, port: channel.port2,
          }, [channel.port2])
          end = await runtime.end()
          expect(await runtime.exited).toBe(0)
          const deadline = Date.now() + 5000
          while (!statuses.some((s) => s.state === 'ended' || s.state === 'fault') && Date.now() < deadline) {
            await new Promise((resolve) => setTimeout(resolve, 10))
          }
        } finally {
          runtime.kill()
          channel.port1.close()
          await worker.terminate()
        }

        // The session ran, nothing went wrong on the link
        expect(end.state).toBe('complete')
        expect(end.alarms).toEqual([])
        expect(end.stream).toMatchObject({ undelivered: 0 })
        expect(end.counts).toMatchObject({ pose_order_errors: 0, client_errors: 0, refused: 0,
          stale_events: 0, unknown_ignored: 0 })
        expect(statuses.map((s) => s.state)).toEqual(['loading', 'connecting', 'running', 'ended'])
        expect(statuses.at(-1)).toMatchObject({ code: 4004 })
        const samples = end.samples
        expect(samples.length).toBeGreaterThan(rate * 2)
        expect(samples.filter((s) => s.gap > 0).map((s) => [s.seq, s.gap]))
          .toEqual([[drop.seq + drop.count, drop.count]])

        // P1: from the runtime's link log, one pose per sample, in order, as in Node
        const log: LogRecord[] = readFileSync(path.join(end.folder, 'link.jsonl'), 'utf8')
          .trim().split('\n').map((line) => JSON.parse(line))
        expect(log.filter((r) => ['bad_message', 'bad_json', 'not_permitted', 'ignored'].includes(r.event)))
          .toEqual([])
        const poses: Pose[] = log.filter((r) => r.event === 'pose.batch')
          .flatMap((r) => r.message.data.poses)
        const expected = await reference(manifest, samples)
        expect(poses.map((p) => p.seq)).toEqual(samples.map((s) => s.seq))
        expect(poses).toEqual(expected.poses)
        expect(log.filter((r) => r.event === 'event').map((r) => r.message.data)).toEqual(expected.events)
        // and to the render host
        expect(toHost.filter((m) => m.type === 'pose').map((m) => (m as { pose: { seq: number } }).pose.seq))
          .toEqual(samples.map((s) => s.seq))

        // C5: the hello's versions; B1: the heartbeats as the runtime received them
        const hello = log.find((r) => r.event === 'hello')!
        expect(hello.message.data.versions).toMatchObject({ three: '0.169.0', 'rapier3d-compat': '0.14.0' })
        const closed = log.find((r) => r.event === 'closed' && r.client === hello.client)!
        expect(closed.close_code).toBe(4004)
        expect(closed.missing_heartbeats).toBe(0)
        expect(closed.heartbeats).toBeGreaterThan(50)
        expect(closed.max_heartbeat_gap_us).toBeLessThan(100_000)
        console.log(`${rate} samples/s: ${samples.length} samples, ${poses.length} poses in `
          + `${log.filter((r) => r.event === 'pose.batch').length} batches, ${expected.events.length} events; `
          + `heartbeats ${closed.heartbeats}, longest gap ${closed.max_heartbeat_gap_us / 1000} ms`)
      }, 90_000)
  }
})

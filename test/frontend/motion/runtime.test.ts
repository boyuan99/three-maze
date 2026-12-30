// The motion worker against the rig runtime (plan item MOT-12): the Vite bundle of
// src/motion/worker.ts in a worker thread, with Node's WebSocket, connects to the link server of
// threemaze/ (test/backend/runtime/link_runtime_child.py), which runs a session on the simulated v1
// device at 20 and 250 samples per second, with samples dropped on the way. The scene is Hallway04
// through the v0 bridge, the gate's fallback scene.
//
// Checked from the runtime's own records (pose.tsv and link.jsonl): every sample the device's
// reader handed to the session got exactly one pose, in seq order, equal bit for bit to the same
// samples through the same modules in Node; the dropped samples gave one seq_gap event; the runtime
// measured no missing heartbeat and no gap of 100 ms or more; nothing was refused or undelivered;
// the session ended with complete and the 4004 close.
//
// Then two sessions of an experiment with two worlds (plan items TS-14, TS-09) on the runtime as its
// launcher starts it (threemaze/runtime/process.py). The task in the worker ends the first, whose folder
// holds what the same samples give the core with its task alone in Node; a fault aborts the second. In a
// third an operator steps in: a monitor that has the runtime's token sends every kind of command, and the
// folder is held against what was asked for and answered. Another monitor looks on. In the fourth two
// operators send command after command, whatever comes. What the folders of these say of the task is also what
// the second interpreter of tasks (../task/reference.ts) makes of their samples and requests. The next one never
// begins: the scene has opened another experiment than the launcher named. In the last a shipped experiment
// runs on the shipped rig, both as they are, and every trial has the water that its task asked for.
//
// It needs the Python environment that npm ci creates (.venv). Without it, it is skipped, but fails
// in CI, where no other test joins the two languages. No real device is opened: the child refuses a
// rig with any device that is not simulated.
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads'
import RAPIER from '@dimforge/rapier3d-compat'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { V0_PLAYER } from '../../../src/compat/v0/index.ts'
import type { V0SceneConfig } from '../../../src/compat/v0/index.ts'
import { v0Manifest } from '../../../src/compiler/physics/fromV0.ts'
import { createSplitMix64 } from '../../../src/compiler/splitmix64.ts'
import type { Action, ExperimentFile, Task } from '../../../src/experiment/types.ts'
import { createMotionCore } from '../../../src/motion/core.ts'
import { instantiate } from '../../../src/motion/instantiate.ts'
import { linkEvent, linkPose } from '../../../src/motion/link.ts'
import type { ColliderManifest } from '../../../src/motion/manifest.ts'
import { createHoverMover } from '../../../src/motion/mover.ts'
import type { StartPose, ToRenderHost, WorkerStatus } from '../../../src/motion/port.ts'
import { createZones } from '../../../src/motion/zones.ts'
import type { EventData, OperatorAction, Pose, Sample } from '../../../src/protocol/linkTypes.ts'
import {
  beginTrial, blank, cancel, endSession, endTrial, go, goTo, machine, move, set, show, start, stop, teleport,
} from '../task/harness.ts'
import { REPO_ROOT } from '../v0Reference/harness.ts'
import {
  alone, askedIn, byReference, eventsOf, EXPERIMENT, initOf, posesOf, saidIn, shipped,
} from './experimentHarness.ts'
import type { Said } from './experimentHarness.ts'
import type { Sent } from './linkHarness.ts'
import { buildWorkerBundle } from './workerBundle.ts'
import type { WorkerBundle } from './workerBundle.ts'

const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
const CHILD = path.join(REPO_ROOT, 'test', 'backend', 'runtime', 'link_runtime_child.py')
const WORLD = 'hallway04'
const EYE_HEIGHT = 3.7
/** The operator's token, of which nothing the runtime writes may say anything. */
const TOKEN = '5ec4e7000000000000000000ba5eba11'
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

/** What session.json says that went wrong. That a busy computer held up one of the two programs is no fault of either */
const wrongIn = ({ alarms }: { alarms: Array<{ data?: { code?: string } | null }> }) => alarms.filter(({ data }) => data?.code !== 'worker_late')

function hallway04(): V0SceneConfig {
  const file = path.join(REPO_ROOT, 'public', 'mazes', 'Hallway04', 'Hallway04.json')
  return { ...JSON.parse(readFileSync(file, 'utf8')), _basePath: 'mazes/Hallway04/' }
}

/** The poses of a session folder's pose.tsv, as the worker sent them (docs/data-format-v1.md). */
function readPoses(folder: string): Pose[] {
  const [, ...rows] = readFileSync(path.join(folder, 'pose.tsv'), 'utf8').trimEnd().split('\n')
  return rows.map((row) => {
    const [seq, epoch, t_dev_us, x, feet_y, z, yaw, contact, airborne] = row.split('\t').map(Number)
    return { seq, epoch, t_dev_us, x, feet_y, z, yaw, contact: contact === 1, airborne: airborne === 1 }
  })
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

/** When the session begins: once the worker is there, or once its render host has reported too. */
type Start = 'client' | 'ready'

/** Starts the runtime as its launcher does; it serves on the port that it prints until it is told to stop. */
function launchRuntime(rigFile: string, dataRoot: string, session: string, world: string, start: Start) {
  const child = spawn(PYTHON, ['-m', 'threemaze.runtime.process', '--rig', rigFile, '--data-root', dataRoot,
    '--experiment', EXPERIMENT, '--world', world, '--session-id', session, '--port', '0',
    '--start', start], {
    cwd: REPO_ROOT, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env, PYTHONIOENCODING: 'utf-8', THREEMAZE_SIM: '', THREEMAZE_PARENT_PIPE: '1',
      THREEMAZE_OPERATOR_TOKEN: TOKEN,
    },
  })
  let output = ''
  const exited = new Promise<number | null>((resolve) => child.on('exit', resolve))
  const port = new Promise<number>((resolve, reject) => {
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => {
        output += chunk.toString()
        const ready = /server ready on port (\d+)/.exec(output)
        if (ready) resolve(Number(ready[1]))
      })
    }
    exited.then((code) => reject(new Error(`the runtime exited (${code}): ${output}`)))
  })
  return {
    port, exited,
    /** All that it has written so far. */
    output: () => output,
    shutDown: () => { child.stdin.write('shutdown\n') },
    kill: () => { if (child.exitCode === null) child.kill() },
  }
}

async function until<T>(find: () => T | undefined | false, ms = 20_000): Promise<T> {
  for (const end = Date.now() + ms; ;) {
    const found = find()
    if (found) return found
    if (Date.now() > end) throw new Error(`timed out: ${String(find)}`)
    await new Promise((resolve) => setTimeout(resolve, 2))
  }
}

/** What a monitor has asked for, and the answer. */
interface Asked { client: string, action: OperatorAction, answer: Sent }

/** What the runtime does itself of what an operator asks for; the motion worker does the rest. */
const RUNTIMES_OWN = ['note', 'mark', 'reward', 'prime', 'endSession']

/** A monitor, as the control window is one: all that it gets; and its commands, each with the answer to it. */
async function lookOn(url: string, operator_token?: string) {
  const ws = new WebSocket(url), got: Sent[] = []
  let commands = 0
  const ask = (type: string, id: string, data: object) => {
    ws.send(JSON.stringify({ type, t: Math.round(performance.now() * 1000), id, data }))
    return until(() => got.find(({ re }) => re === id))
  }
  ws.onmessage = ({ data }) => got.push(JSON.parse(String(data)))
  await new Promise((open) => { ws.onopen = open })
  const welcome = await ask('hello', 'h', {
    protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'test', version: '1' }, operator_token,
  })
  const { client_id: client, operator } = welcome.data
  return {
    client, operator, got, close: () => ws.close(),
    async command(
      action: OperatorAction, how: { id?: string, apply_seq?: number, trial?: number } = {},
    ): Promise<Asked> {
      const { id = `c${commands++}`, ...when } = how
      return { client, action, answer: await ask('command', id, { action, ...when }) }
    },
  }
}

/**
 * Holds the rows of events.jsonl about commands to what was asked for and answered. Returns what the motion
 * worker has done of it, for the core alone to do again; the events of each must come before its row.
 */
function expectRecorded(events: LogRecord[], asked: Asked[]): Array<{ action: Action, applySeq: number }> {
  const rows = events.filter(({ src }) => src === 'operator')
  expect(new Map(rows.map(({ kind, seq, data: { client, id, action, outcome, reason } }) =>
    [`${client} ${id}`, { kind, seq, action, outcome, reason }])))
    .toEqual(new Map(asked.map(({ client, action, answer: { type, re, data } }) => [`${client} ${re}`, {
      kind: 'command', action, ...(type === 'ack' ? { outcome: 'done', seq: data.applied_seq }
        : { outcome: data.code, reason: data.message }),
      // if the end of the session has cut it off
      ...(data.outcome === 'truncated' ? { reason: expect.any(String) } : {}),
    }])))
  expect(rows).toHaveLength(asked.length)
  const caused = new Set<number>()
  return events.flatMap(({ src, seq, data }) => {
    if (data?.source === 'operator') caused.add(seq)
    const isDone = src === 'operator' && data.outcome === 'done'
    if (!isDone || RUNTIMES_OWN.includes(Object.keys(data.action)[0])) return []
    expect(caused).toContain(seq)
    return [{ action: data.action, applySeq: seq }]
  })
}

/** The rows of a table of a session folder, each by its column names. */
function readTable(file: string): Array<Record<string, string>> {
  const [header, ...rows] = readFileSync(file, 'utf8').trimEnd().split('\n').map((line) => line.split('\t'))
  return rows.map((cells) => Object.fromEntries(cells.map((cell, i) => [header[i], cell])))
}

/** Which of its rewards a trial was given, and for how long the valve was open. */
const waterOf = (trial: Record<string, string>) => `${trial.rewards_done} of ${trial.rewards_requested} for `
  + `${trial.reward_delivered_us} of ${trial.reward_requested_us} us`

const readLog = (file: string): LogRecord[] =>
  readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))

/** The events of events.jsonl from these sources, as the motion worker said them. */
const toldBy = (events: LogRecord[], ...sources: string[]): EventData[] =>
  events.filter(({ src }) => sources.includes(src)).map(({ kind, seq, epoch, t_dev_us, world, data }) =>
    ({ kind, seq, epoch, t_dev_us, world, ...data }) as EventData)

/**
 * What the motion worker said, in order: the link log has its events whole, and says of a batch of poses when
 * it came; pose.tsv has the rows of that moment (docs/data-format-v1.md, section 2).
 */
function saidBy(log: LogRecord[], folder: string): Said[] {
  const batches = new Map<string, Array<{ pose: Pose, world: string }>>(), poses = readPoses(folder)
  readTable(path.join(folder, 'pose.tsv')).forEach(({ t_host_ns, world }, i) => {
    batches.set(t_host_ns, [...batches.get(t_host_ns) ?? [], { pose: poses[i], world }])
  })
  return log.flatMap(({ event, message, t_ns }): Said[] =>
    (event === 'pose.batch' ? batches.get(String(t_ns))! : event === 'event' ? saidIn([message]) : []))
}

const hasPython = existsSync(PYTHON)
if (!hasPython && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)
const run = hasPython ? describe : describe.skip

run('the motion worker against the rig runtime and the simulated v1 device', () => {
  let bundle: WorkerBundle
  let dir: string
  const config = hallway04()
  const manifest = v0Manifest(config, { rapierVersion: '0.14.0' }).manifest

  beforeAll(async () => {
    await RAPIER.init()
    bundle = await buildWorkerBundle(new URL('../../../src/motion/worker.ts', import.meta.url))
    dir = mkdtempSync(path.join(tmpdir(), 'three-maze-motion-runtime-'))
  }, 120_000)
  afterAll(() => {
    bundle?.remove()
    // The runtime of a session that has failed may hold its files for a moment yet
    if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })

  for (const { rate, periodUs, drop } of [
    { rate: 20, periodUs: 50_000, drop: { seq: 12, count: 2 } },
    { rate: 250, periodUs: 4000, drop: { seq: 300, count: 3 } },
  ]) {
    it.concurrent(`at ${rate} samples/s: one pose per sample, the same as in Node, heartbeat gaps under 100 ms`,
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

        // P1: from pose.tsv, one pose per sample, in order, as in Node
        const poses = readPoses(end.folder)
        const log: LogRecord[] = readFileSync(path.join(end.folder, 'link.jsonl'), 'utf8')
          .trim().split('\n').map((line) => JSON.parse(line))
        expect(log.filter((r) => ['bad_message', 'bad_json', 'not_permitted', 'ignored'].includes(r.event)))
          .toEqual([])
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

  /** The shipped rig, but with a ball that runs at 150 cm/s. */
  function hurriedRig(session: string): string {
    const rig = JSON.parse(readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8'))
    Object.assign(rig.devices.ball, { periodUs: 4000, trajectory: { kind: 'segments', segments: [
      { durationS: 0.3, forwardCmPerS: 150, leftCmPerS: 12, yawDegPerS: 10 },
      { durationS: 0.3, forwardCmPerS: 150, leftCmPerS: -12, yawDegPerS: -10 },
    ] } })
    delete rig.$schema
    const rigFile = path.join(dir, `${session}.rig.json`)
    writeFileSync(rigFile, JSON.stringify(rig, null, 2))
    return rigFile
  }

  const samplesIn = (folder: string) => readTable(path.join(folder, 'samples.tsv')).map((row): Sample => {
    const [seq, t_dev_us, dt_us, gap, flags, ...d] = ['seq', 't_dev_us', 'dt_us', 'gap', 'flags', 'd_fwd_cm',
      'd_left_cm', 'd_yaw_rad'].map((name) => Number(row[name]))
    return { seq, t_dev_us, dt_us, gap, flags, raw: [], d: d as Sample['d'] }
  })

  /**
   * A session of an experiment, or of the shipped corridors contextA and contextB with another task, on the
   * runtime as a launcher starts it, until the worker has ended and the process was told to stop. `during` goes
   * on beside it: it gets the link's URL and the number of samples applied so far. `opened`: the experiment
   * that the scene has opened, by its name.
   */
  async function taskSession(
    session: string, what: Task | ExperimentFile, during?: (url: string, applied: () => number) => Promise<void>,
    { opened = EXPERIMENT, start = 'client' as Start, rigFile = hurriedRig(session) } = {},
  ) {
    const file = 'worlds' in what ? what : shipped('context-a-b-a', what), init = initOf(file, {}, opened)
    const data = path.join(dir, 'data'), folder = path.join(data, session)
    const runtime = launchRuntime(rigFile, data, session, file.initialWorld, start)
    const worker = bundle.start()
    const statuses: WorkerStatus[] = [], host: ToRenderHost[] = []
    let applied = 0
    worker.on('message', (status: WorkerStatus) => statuses.push(status))
    const channel = new NodeMessageChannel()
    channel.port1.on('message', (message: ToRenderHost) => {
      host.push(message)
      if (message.type === 'pose') applied++
    })
    try {
      const url = `ws://127.0.0.1:${await runtime.port}`
      worker.postMessage({ ...init, url, session, port: channel.port2 }, [channel.port2])
      await during?.(url, () => {
        // Whoever waits for samples of a worker that has left would wait for ever
        const last = statuses.at(-1)
        if (last?.state === 'fault') throw new Error(`the motion worker has left: ${last.reason}`)
        return applied
      })
      await until(() => statuses.some((s) => s.state === 'ended' || s.state === 'fault'))
      // Told to shut down before it has heard of that, the runtime would end the session as complete
      await until(() => /: (?:complete|aborted)\b/.test(runtime.output()))
      runtime.shutDown()
      expect(await runtime.exited).toBe(0)
    } finally {
      runtime.kill()
      channel.port1.close()
      await worker.terminate()
    }
    const table = (name: string) => readTable(path.join(folder, name))
    const log = readLog(path.join(folder, 'link.jsonl'))
    const refused = ['bad_message', 'bad_json', 'not_permitted', 'ignored']
    expect(log.filter((r) => refused.includes(r.event))).toEqual([])
    return {
      file, init, statuses, host, samples: samplesIn(folder), table, folder, output: runtime.output(),
      said: saidBy(log, folder),
      events: readLog(path.join(folder, 'events.jsonl')),
      commands: readLog(path.join(folder, 'commands.jsonl')),
      record: JSON.parse(readFileSync(path.join(folder, 'session.json'), 'utf8')),
    }
  }

  it('runs the task of an experiment with two worlds, and the end of the task ends the session', async () => {
    const lap = [{ reward: { durationMs: 70 } }, set({ laps: { add: 1 } }), endTrial('rewarded')]
    const task = machine({
      run: { entry: [beginTrial], on: { 'enter:reward': go('between', ...lap) } },
      between: {
        entry: [goTo({ world: { param: 'next' }, transition: { type: 'blank', duration: 0.2 } })],
        on: { 'world:switched': go('run') },
      },
    }, { variables: { laps: { initial: 0 } }, end: { maxTrials: 4 }, record: { perTrial: ['laps'] } })
    const { file, init, statuses, host, samples, said, table, events, commands, record } =
      await taskSession('ses-two-worlds', task)
    expect(statuses.map((s) => s.state)).toEqual(['loading', 'connecting', 'running', 'ended'])
    expect(statuses.at(-1)).toMatchObject({ code: 4004, reason: 'the session ended (complete)' })
    expect(record.status).toBe('complete')

    // The samples of the session folder through the core and its task in Node give what the worker said
    const expected = alone(init, samples)
    expect(JSON.stringify(said)).toBe(JSON.stringify(expected.said))
    expect(toldBy(events, 'task')).toEqual(byReference(file, init, samples))
    const pictures = host.filter(({ type }) => type !== 'flush')
    expect(JSON.stringify(pictures.slice(0, -1))).toBe(JSON.stringify(expected.host))
    expect(host.at(-1)).toMatchObject({ change: { seq: samples.at(-1)!.seq, freeze: true } })
    // The render host is asked once for the frames it holds, while the runtime still waits for them
    expect(host.length - pictures.length).toBe(1)

    // Four trials, there and back twice, and the runtime's tables of them. Every reward was given, also the last
    // one, for which the task asked at the very sample at which it ended the session
    expect(expected.core.engine.ended).toBe('maxTrials')
    expect(table('trials.tsv').map((row) => `${row.trial} ${row.world} ${row.outcome}, ${waterOf(row)}`))
      .toEqual(['1 contextA rewarded', '2 contextB rewarded', '3 contextA rewarded', '4 contextB rewarded']
        .map((trial) => `${trial}, 1 of 1 for 70000 of 70000 us`))
    expect(table('pose.tsv').map((row) => [Number(row.seq), row.world]))
      .toEqual(posesOf(expected.said).map(({ seq, world }) => [seq, world]))
    expect(commands.flatMap(({ outcome }) => outcome ?? [])).toEqual(Array(4).fill('done'))
    expect(wrongIn(record)).toEqual([])
  }, 90_000)

  it('aborts the session with the words of a fault that stops the task, and the worker leaves', async () => {
    const task = machine({
      run: { entry: [beginTrial], on: { 'enter:reward': go('bad', set({ ms: 0 }), goTo('contextB')) } },
      bad: { entry: [{ reward: { durationMs: { var: 'ms' } } }] },
    }, { variables: { ms: { initial: 70 } } })
    const { init, statuses, host, samples, said, record } = await taskSession('ses-fault', task)
    const reason = 'the task stopped: A reward cannot have the size 0: it needs a number of milliseconds '
      + 'above 0.'
    expect(statuses.at(-1)).toEqual({ type: 'status', state: 'fault', reason, code: 1000 })
    expect([record.status, record.abort_reason]).toEqual(['aborted', reason])
    // everything up to the sample at which it stopped, and nothing of those that came after it
    const last = eventsOf(said).find(({ kind }) => kind === 'task_fault')!.seq
    const expected = alone(init, samples.filter(({ seq }) => seq <= last))
    expect(JSON.stringify(said)).toBe(JSON.stringify(expected.said))
    expect(JSON.stringify(host.slice(0, -1))).toBe(JSON.stringify(expected.host))
    expect(host.at(-1)).toMatchObject({ change: { seq: last, epoch: 0, freeze: true } })
  }, 90_000)

  it('lets an operator act in a running session, which can be run again from its folder', async () => {
    const lap = [{ reward: { durationMs: 70 } }, set({ laps: { add: 1 } }), endTrial('rewarded')]
    const task = machine({
      run: { entry: [beginTrial], on: { 'enter:reward': go('between', ...lap) } },
      between: { entry: [start('pause', 0.2)], on: { 'timer:pause': go('run', goTo('contextA')) } },
    }, {
      variables: { laps: { initial: 0 } }, trials: { blocks: [{ id: 'main', trials: 20 }] },
      record: { perTrial: ['laps'] },
    })
    const asked: Asked[] = [], heard: Sent[] = []
    const { file, init, statuses, samples, said, table, folder, output, events, commands, record } =
      await taskSession('ses-operator', task, async (url, applied) => {
        const [operator, other, monitor] = [await lookOn(url, TOKEN), await lookOn(url, TOKEN), await lookOn(url)]
        expect([operator, other, monitor].map((one) => one.operator)).toEqual([true, true, false])
        const at = async (count: number, ...actions: OperatorAction[]) => {
          await until(() => applied() >= count)
          for (const action of actions) asked.push(await operator.command(action))
        }
        await at(1)
        asked.push(await monitor.command(stop))
        // A lap takes 265 samples, and longer if the operator holds the agent or puts it back
        await at(50, { mark: { label: 'cable' } }, stop, blank)
        await at(100, show, move, { note: { text: 'It is free again.' } })
        // Nobody has measured the valve of this rig, and its file does not say how long the line may be flushed
        await at(150, { reward: { volumeUl: 3 } }, { reward: { durationMs: 40 } }, { prime: { durationMs: 5000 } },
          endTrial('by_hand'))
        await at(250, beginTrial, goTo({ world: 'contextB', transition: { type: 'fade', duration: 0.1 } }))
        // Pressed for the trial that is over already: the one that has begun meanwhile goes on
        asked.push(await operator.command(endTrial('too_late'), { trial: 1 }))
        await at(400, set({ laps: 10 }), teleport('start'), start('pause', 5))
        // At 717 the task has gone on from the zone in contextB to its next trial. Two want to end that at
        // once, and number their requests alike
        await at(800)
        asked.push(...await Promise.all([operator, other].map(({ command }) => command(endTrial('hit'), { id: 'mine' }))))
        // One for a sample to come is answered when that has been, and does not hold up those behind it
        const later = operator.command(beginTrial, { apply_seq: 950 })
        await at(900, teleport('roof'))
        asked.push(await later)
        // The task ends that trial at 983 and starts one more at 1033
        await at(1100, endSession, stop)
        heard.push(...monitor.got)
        for (const { close } of [operator, other, monitor]) close()
      })
    expect(statuses.at(-1)).toMatchObject({ state: 'ended', reason: 'the session ended (complete)' })
    expect(asked.flatMap(({ answer: { type, data } }) => (type === 'error' ? [`${data.code}: ${data.message}`] : [])))
      .toEqual([
        "refused: This monitor may only look on: its hello did not bring the operator's token.",
        expect.stringMatching('^refused: The rig file has no calibration of the valve, '),
        expect.stringMatching('^refused: The rig file does not say how long the line may be flushed: '),
        'refused: Trial 2 has started since.',
        'refused: No trial is open.',
        'refused: The world "contextA" has no spawn "roof".',
        expect.stringMatching(/^refused: The session (is ending|has ended)\.$/),
      ])

    // events.jsonl has every request, and with what the worker did of them the session is the same again, also
    // by the other interpreter of tasks. The events of these say the same of them
    const byWorker = expectRecorded(events, asked)
    expect(byWorker).toHaveLength(12)
    expect(byWorker.at(-1)).toEqual({ action: beginTrial, applySeq: 950 })
    const expected = alone(init, samples, 0, byWorker)
    expect(JSON.stringify(said)).toBe(JSON.stringify(expected.said))
    const told = toldBy(events, 'motion', 'task')
    expect(told).toEqual(eventsOf(expected.said))
    expect(toldBy(events, 'task')).toEqual(byReference(file, init, samples, byWorker))
    expect(askedIn(told).map(({ applySeq }) => applySeq)).toEqual(byWorker.map(({ applySeq }) => applySeq))
    expect(table('pose.tsv').map((row) =>
      [Number(row.seq), Number(row.epoch), row.world, Number(row.x_cm), Number(row.z_cm), Number(row.yaw_rad)]))
      .toEqual(posesOf(expected.said).map(({ seq, epoch, world, x, z, yaw }) => [seq, epoch, world, x, z, yaw]))

    // the trials are the task's and the operator's alike
    const { trials } = expected.core.engine, trialRows = table('trials.tsv')
    expect(trialRows.slice(0, trials.length).map((row) => [Number(row.trial), row.block, row.world, row.outcome]))
      .toEqual(trials.map(({ trial, block, world, outcome }) => [trial, block, world, outcome ?? '']))
    expect(trials.map(({ outcome }) => outcome)).toEqual(expect.arrayContaining(['by_hand', 'hit']))
    expect([record.status, wrongIn(record)]).toEqual(['complete', []])

    // The operator's water: what they are told is what the record says, and no trial has earned it
    const theirs = commands.filter(({ src }) => src === 'operator')
    expect(theirs.map(({ action, width_us: us, data }) => ({ action, us, data }))).toEqual([
      { action: 'reward', data: { volume_ul: 3, source: 'operator' } },
      { action: 'reward', us: 40_000, data: { source: 'operator' } },
      { action: 'prime', us: 5_000_000, data: { source: 'operator' } },
    ])
    const [, { cmd_id }] = theirs, answer = asked.find(({ action }) => 'durationMs' in (action.reward ?? {}))!.answer
    expect(answer.data).toMatchObject({ cmd_id, outcome: 'done', width_us: 40_000 })
    expect(commands.find((row) => row.kind === 'outcome' && row.cmd_id === cmd_id))
      .toMatchObject({ outcome: 'done', width_us: 40_000, timing: 'hardware', device: 'valve' })
    expect([trialRows[0].operator, waterOf(trialRows[0])]).toEqual(['1', '0 of 0 for 0 of 0 us'])
    expect(record.states.find(({ state }: { state: string }) => state === 'stopping').reason)
      .toBe(`an operator ended the session (${asked.at(-1)!.client})`)

    // and a monitor has seen where the task was, and how much water there was
    const numbers = heard.flatMap(({ data }) => (data.telemetry?.samples ? [data.telemetry] : []))
    const { valve, water, task: where } = numbers.at(-1)!
    expect(valve).toMatchObject({ available: true })
    expect(water).toEqual({ manual: 1, rewards: expect.any(Number), open_us: 40_000 + 70_000 * water!.rewards })
    expect(water!.rewards).toBeGreaterThan(0)
    const isWorld = expect.stringMatching(/^context[AB]$/)
    expect(where).toEqual({
      world: isWorld, state: expect.any(String), trial: trialRows.length, block: 'main', spawn: 'start',
      trial_since_us: expect.any(Number), variables: { laps: expect.any(Number) }, reward: { duration_ms: 70 },
    })
    const seen = new Set(numbers.map(({ task: at }) => at && `${at.trial} ${at.world}`))
    for (const place of ['1 contextA', '2 contextB']) expect(seen).toContain(place)

    // the token is nowhere
    const files = readdirSync(folder, { recursive: true, encoding: 'utf8' }).map((name) => path.join(folder, name))
    const written = files.filter((file) => statSync(file).isFile()).map((file) => readFileSync(file, 'utf8'))
    expect(written.length).toBeGreaterThan(10)
    for (const text of [...written, output, JSON.stringify(heard)]) expect(text).not.toContain(TOKEN)
  }, 90_000)

  it('answers each of hundreds of commands of two operators once, and does what it says it has done', async () => {
    const task = machine({
      run: {
        entry: [beginTrial, start('limit', 0.5)],
        on: { 'enter:reward': go('run', endTrial('hit'), goTo('contextA')), 'timer:limit': go('run', endTrial('late')) },
      },
    }, { variables: { laps: { initial: 0 } }, trials: { blocks: [{ id: 'main', trials: 5000 }] } })
    const actions: OperatorAction[] = [
      teleport('start'), stop, move, blank, show, goTo('contextB'), goTo('contextA'), beginTrial, endTrial('by_hand'),
      goTo({ world: 'contextB', transition: { type: 'fade', duration: 0.05, motion: 'continue' } }),
      goTo({ world: 'contextA', transition: { type: 'blank', duration: 0.03 } }), set({ laps: { add: 1 } }),
      start('limit', 0.04), cancel('limit'), teleport('roof'), { mark: {} }, { reward: { durationMs: 5 } },
      { prime: { durationMs: 5 } },
    ]
    const asked: Asked[] = [], random = createSplitMix64(20261225)
    const { file, init, samples, said, events } = await taskSession('ses-busy', task, async (url, applied) => {
      const operators = [await lookOn(url, TOKEN), await lookOn(url, TOKEN)]
      await until(() => applied() > 0)
      const goOn = async ({ command }: (typeof operators)[number]) => {
        while (applied() < 700) {
          const how = random.below(4) ? {} : { apply_seq: applied() + random.below(12) }
          asked.push(await command(actions[random.below(actions.length)]!, how))
        }
      }
      // three requests of each wait for their answers at a time
      await Promise.all(operators.flatMap((who) => [goOn(who), goOn(who), goOn(who)]))
      asked.push(await operators[0].command(endSession))
      const answers = operators.flatMap(({ got }) => got.filter(({ re }) => re !== undefined))
      expect(answers).toHaveLength(asked.length + operators.length) // each hello has one too
      for (const { close } of operators) close()
    })
    expect(asked.length).toBeGreaterThan(300)
    const byWorker = expectRecorded(events, asked)
    const expected = alone(init, samples, 0, byWorker)
    expect(JSON.stringify(said)).toBe(JSON.stringify(expected.said))
    expect(toldBy(events, 'task')).toEqual(byReference(file, init, samples, byWorker))
  }, 90_000)

  it('leaves a session that the launcher has named after another experiment, before a sample is recorded', async () => {
    const task = machine({ run: { entry: [beginTrial] } })
    const { statuses, samples, record } =
      await taskSession('ses-other', task, undefined, { opened: 'context-a-b-a', start: 'ready' })
    const reason = `the session runs the experiment ${EXPERIMENT}, but this scene opened context-a-b-a`
    expect(statuses.at(-1)).toEqual({ type: 'status', state: 'fault', reason, code: 4000 })
    expect([samples, record.status]).toEqual([[], 'aborted'])
    expect(record.abort_reason).toContain(reason)
  }, 90_000)

  it('gives the water of a shipped experiment on the shipped rig, and each trial says how much', async () => {
    const file = shipped('longer-corridor'), us = 1000 * Number(file.worlds.corridor60.taskParams!.rewardMs)
    const { init, samples, said, folder, table, commands, record } = await taskSession('ses-shipped', file, async (url) => {
      const { got, command, close } = await lookOn(url, TOKEN)
      const third = await until(() => got.find(({ data }) => data.telemetry?.task?.trial === 3), 60_000)
      expect(third.data.telemetry).toMatchObject({
        valve: { available: true, open: false }, water: { open_us: 2 * us, rewards: 2, manual: 0 },
      })
      await command(endSession)
      close()
    }, { rigFile: path.join(REPO_ROOT, 'rigs', 'sim.json') })
    expect(table('trials.tsv').map((row) => `${row.trial} ${row.outcome}, ${waterOf(row)}`)).toEqual([
      `1 rewarded, 1 of 1 for ${us} of ${us} us`, `2 rewarded, 1 of 1 for ${us} of ${us} us`, '3 , 0 of 0 for 0 of 0 us',
    ])
    expect([record.status, wrongIn(record)]).toEqual(['complete', []])
    // The valve keeps a log of its own, which says the same as the record
    const pulses = readLog(path.join(folder, 'sim', 'valve.jsonl')).filter(({ event }) => event === 'pulse_off')
    expect(pulses.map(({ cmd_id, width_us }) => ({ cmd_id, width_us })))
      .toEqual(commands.flatMap(({ kind, cmd_id, width_us }) => (kind === 'outcome' ? [{ cmd_id, width_us }] : [])))
    // The task knows nothing of the valve: without one, the samples give the same session
    expect(JSON.stringify(said)).toBe(JSON.stringify(alone(init, samples).said))
  }, 120_000)
})

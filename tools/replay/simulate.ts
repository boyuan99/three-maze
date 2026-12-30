// A whole session on the simulated rig, for the tests of the replay and as an example to look at (./example.ts): the
// rig runtime as its launcher starts it, an animal that knows the task on the simulated ball, the code of the motion
// worker in this process, and somebody who steps in from a control window. Only the picture is missing, so its record
// has no frames. It takes as long as it takes: the ball sends its samples when they are due.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import RAPIER from '@dimforge/rapier3d-compat'
import { compileExperiment } from '../../src/compiler/compileExperiment.ts'
import type { CompileResult } from '../../src/compiler/ir.ts'
import { rigFacts } from '../../src/designer/analysis/index.ts'
import { createWalkSession } from '../../src/designer/walk/session.ts'
import type { Locomotion } from '../../src/designer/walk/session.ts'
import { createWalker, DEFAULT_WALKER } from '../../src/designer/walk/walker.ts'
import { prepareCore } from '../../src/motion/experiment.ts'
import { createMotionLink } from '../../src/motion/link.ts'
import type { WorkerExperiment, WorkerStatus } from '../../src/motion/port.ts'
import { provenanceOf } from '../../src/motion/provenance.ts'
import { workerExperiment } from '../../src/motion/workerExperiment.ts'
import type { OperatorAction } from '../../src/protocol/linkTypes.ts'
import { waysOf } from '../gallery/animal.ts'

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url))
export const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')

/** Waits until `find` finds something, at most `seconds` */
async function until<T>(find: () => T | undefined | false, seconds = 20): Promise<T> {
  for (const end = Date.now() + 1000 * seconds; ;) {
    const found = find()
    if (found) return found
    if (Date.now() > end) throw new Error(`timed out: ${String(find)}`)
    await new Promise(resolve => { setTimeout(resolve, 2) })
  }
}

// ---- the runtime ----

interface Runtime {
  /** The link's address, once it listens */
  url: Promise<string>
  exited: Promise<number | null>
  /** All that it has written so far */
  output(): string
  shutDown(): void
  /** Ends it as a crash does */
  kill(): void
}

/** Starts the rig runtime as its launcher does, on any free port; `token`: what an operator has to know */
function launchRuntime(args: readonly string[], token: string): Runtime {
  const child = spawn(PYTHON, ['-m', 'threemaze.runtime.process', '--port', '0', ...args], {
    cwd: REPO_ROOT, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    env: {
      ...process.env, PYTHONIOENCODING: 'utf-8', THREEMAZE_SIM: '', THREEMAZE_PARENT_PIPE: '1',
      THREEMAZE_OPERATOR_TOKEN: token,
    },
  })
  let output = ''
  const exited = new Promise<number | null>((resolve, reject) => {
    child.on('exit', resolve)
    child.on('error', reject)
  })
  const url = new Promise<string>((resolve, reject) => {
    for (const stream of [child.stdout, child.stderr]) {
      stream.on('data', (chunk: Buffer) => {
        output += chunk.toString()
        const ready = /server ready on port (\d+)/.exec(output)
        if (ready) resolve(`ws://127.0.0.1:${ready[1]}`)
      })
    }
    exited.then(code => reject(new Error(`the runtime exited (${code}): ${output}`)), reject)
  })
  return {
    url, exited,
    output: () => output,
    shutDown() { child.stdin.write('shutdown\n') },
    kill() { if (child.exitCode === null) child.kill() },
  }
}

// ---- a control window ----

/** What the runtime has answered to a command: `ack`, or `error` with the reason */
export interface Answer { type: string, re?: string, data: { applied_seq?: number, code?: string, message?: string } }

export interface Operator {
  command(action: OperatorAction, when?: { apply_seq?: number, trial?: number }): Promise<Answer>
  close(): void
}

/** Connects as the control window does; with the token it may step in */
async function stepIn(url: string, operator_token: string): Promise<Operator> {
  const ws = new WebSocket(url), got: Answer[] = []
  let asked = 0
  const ask = (type: string, data: object) => {
    const id = `${type}${asked++}`
    ws.send(JSON.stringify({ type, t: Math.round(performance.now() * 1000), id, data }))
    return until(() => got.find(({ re }) => re === id))
  }
  ws.onmessage = ({ data }) => {
    const message = JSON.parse(String(data))
    if (message.re !== undefined) got.push(message) // the rest is news of the session
  }
  await new Promise((open, fail) => { ws.onopen = open; ws.onerror = fail })
  await ask('hello', {
    protocol: 'three-maze/link', version: '1.0', role: 'monitor', client: { impl: 'three-maze-example', version: '1' }, operator_token,
  })
  return { close: () => ws.close(), command: (action, when) => ask('command', { action, ...when }) }
}

// ---- the motion worker ----

/**
 * The motion worker's link and core (src/motion/worker.ts) in this process. Nobody looks at a picture here, so a
 * runtime that is held up for a moment by a busy computer does not end the session: its welcome is given another
 * time limit.
 */
function startWorker(url: string, session: string, experiment: WorkerExperiment, eyeHeight: number) {
  let status: WorkerStatus | null = null, samples = 0
  const init = { experiment, motion: { eyeHeight } }
  const link = createMotionLink({
    url, session, world: experiment.initialWorld, experiment: experiment.id,
    client: { impl: 'three-maze-example', version: '1' }, versions: { 'rapier3d-compat': RAPIER.version() },
    provenance: provenanceOf(RAPIER, init), createCore: prepareCore(RAPIER, init),
    postToHost({ type }) { if (type === 'pose') samples++ },
    postStatus(next) { status = next },
    env: {
      connect(address, handlers) {
        const ws = new WebSocket(address)
        ws.onopen = () => handlers.open()
        ws.onmessage = ({ data }) => handlers.message(String(data).replace(/"watchdog_ms": ?\d+/, '"watchdog_ms":60000'))
        ws.onclose = ({ code, reason }) => handlers.close(code, reason)
        return { send: text => ws.send(text), close: (code, reason) => ws.close(code, reason) }
      },
      now: () => performance.now(),
      every(ms, callback) {
        const timer = setInterval(callback, ms)
        return () => clearInterval(timer)
      },
    },
  })
  link.start()
  return {
    /** Samples that it has applied */
    get samples() { return samples },
    /** How the link has ended, once it has */
    get end() { return status && ['ended', 'fault', 'stopped'].includes(status.state) ? status : null },
    stop: () => link.stop(),
  }
}

// ---- the animal and its ball ----

/** What one count of the ball is: cm forward or to the left, and rad */
const SENSOR = { cmPerCount: 0.002, radPerCount: 0.0005 }

/**
 * What an animal that knows the task does to the ball, sample by sample; the first one starts the task. It runs
 * by what the ball measures, whole counts, so the session goes for it as it did here.
 */
function walk(result: CompileResult, count: number, periodUs: number, { pace = 60, mistakes = 0.25, seed = 1 }): Locomotion[] {
  const rig = rigFacts({ samplePeriodS: periodUs / 1e6 })
  const session = createWalkSession({ R: RAPIER, result, rig })
  const walker = createWalker(session, waysOf(result), rig.samplePeriodS, { ...DEFAULT_WALKER, pace, mistakes, seed })
  const { cmPerCount: cm, radPerCount: rad } = SENSOR, left = [0, 0, 0]
  const measured = (way: number, axis: number, perCount: number) => {
    const exact = way / perCount + left[axis]!, counts = Math.round(exact)
    left[axis] = exact - counts // comes with a later sample
    return counts * perCount
  }
  walker.send({ kind: 'task' })
  const moves = Array.from({ length: count }, (_, i): Locomotion => {
    const [forward, sideways, turn] = i && !session.ended ? walker.sample() : [0, 0, 0]
    const move = [measured(forward, 0, cm), measured(sideways, 1, cm), measured(turn, 2, rad)] as const
    session.step(move)
    return move
  })
  session.free()
  return moves
}

export interface Play {
  /** The experiment file */
  file: string
  /** Where the session folder goes, and its name */
  dataRoot: string
  session: string
  /** Samples of the ball, and the time between two of them, us */
  samples: number
  periodUs?: number
  /** Its pace, cm/s, the share of its choices that are wrong, and what these are drawn from */
  animal?: { pace?: number, mistakes?: number, seed?: number }
  /** What the ball does in every sample, without an animal */
  move?: Locomotion
  /** Of the trials, in the place of the one in the experiment file */
  seed?: number
  /** What the operator chooses before the session for settings of the experiment, by the ids of their variables */
  settings?: Record<string, number>
  /** cm */
  eyeHeight?: number
  /** What goes wrong with the ball (docs/rig-file-v1.md, faults) */
  faults?: object[]
  /** What the operator has filled in about the animal (schema/subject-v1.schema.json) */
  subject?: object
  /** Changes what stands in the rig file (docs/rig-file-v1.md) */
  rig?(rig: Record<string, any>): void
  /** A control window of the caller's own can connect now */
  onListen?(access: { url: string, token: string, folder: string }): void
  /** What somebody at a control window does meanwhile; `wait` is over once so many more samples have been applied */
  operate?(operator: Operator, wait: (samples: number) => Promise<unknown>): Promise<void>
  /** Kills the runtime at the end, instead of asking it to end the session */
  isKilled?: boolean
}

/** Runs a session and returns its folder */
export async function playSession(play: Play): Promise<string> {
  const { file, dataRoot, session, samples, periodUs = 4000, animal = {}, faults = [], subject, operate, isKilled } = play
  const id = path.basename(file, '.experiment.json'), token = randomBytes(16).toString('hex')
  await RAPIER.init()
  const { seed, settings } = play
  const result = compileExperiment(JSON.parse(fs.readFileSync(file, 'utf8')), { rapierVersion: RAPIER.version(), seed, variables: settings })
  const experiment = workerExperiment(id, result, settings)
  const moves = play.move ? Array<Locomotion>(samples).fill(play.move) : walk(result, samples, periodUs, animal)
  const own = fs.mkdtempSync(path.join(os.tmpdir(), 'three-maze-simulated-'))
  try {
    const place = (name: string, text: string) => {
      fs.writeFileSync(path.join(own, name), text)
      return path.join(own, name)
    }
    const { cmPerCount: cm, radPerCount: rad } = SENSOR
    const { $schema: _, ...rig } = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8'))
    Object.assign(rig.devices.ball, {
      periodUs, sensor: SENSOR, faults,
      trajectory: {
        kind: 'samples', loop: false,
        file: place('ball.tsv', ['forward_cm\tleft_cm\tdyaw_rad', ...moves.map(move => move.join('\t'))].join('\n')),
      },
    })
    rig.calibration.ball = { matrix: [[0, cm, 0], [cm, 0, 0], [0, 0, rad]] }
    play.rig?.(rig)

    const runtime = launchRuntime([
      '--rig', place('rig.json', JSON.stringify(rig, null, 2)), '--data-root', dataRoot, '--session-id', session,
      '--experiment', id, '--experiment-file', file, '--world', experiment.initialWorld, '--start', 'client',
      ...(subject ? ['--subject-file', place('subject.json', JSON.stringify(subject))] : []),
    ], token)
    try {
      const url = await runtime.url
      play.onListen?.({ url, token, folder: path.join(dataRoot, session) })
      const worker = startWorker(url, session, experiment, play.eyeHeight ?? 3.7)
      const isOver = () => worker.end !== null || worker.samples >= samples
      const operator = operate && await stepIn(url, token)
      const wait = (more: number) => {
        const enough = worker.samples + more
        return until(() => isOver() || worker.samples >= enough, 60)
      }
      await Promise.all([operate?.(operator!, wait), until(isOver, 60 + (samples * periodUs) / 1e6)])
      operator?.close()
      if (isKilled) runtime.kill()
      else runtime.shutDown()
      const code = await runtime.exited
      if (!isKilled && code !== 0) throw new Error(`the runtime ended with code ${code}: ${runtime.output()}`)
      worker.stop()
    } finally {
      runtime.kill()
    }
    return path.join(dataRoot, session)
  } finally {
    fs.rmSync(own, { recursive: true, force: true })
  }
}

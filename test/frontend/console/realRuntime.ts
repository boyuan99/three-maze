// The real thing for a test of the control window: the rig runtime as its launcher starts it, on the simulated rig, and the motion worker
// that the stimulus window has, in Node (../motion/workerBundle.ts), with a shipped experiment and its own task. What draws is played: a
// render host that reports what the real one does (src/scenes/v1), but draws nothing. No real device is opened.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { MessageChannel as NodeMessageChannel } from 'node:worker_threads'
import RAPIER from '@dimforge/rapier3d-compat'
import type { RuntimeAccess } from '../../../src/console/runtimeLink.ts'
import type { ToRenderHost, WorkerStatus } from '../../../src/motion/port.ts'
import type { RenderReportData } from '../../../src/protocol/linkTypes.ts'
import { initOf, shipped } from '../motion/experimentHarness.ts'
import { buildWorkerBundle } from '../motion/workerBundle.ts'
import { REPO_ROOT } from '../v0Reference/harness.ts'
import { TOKEN } from './runtimeStandIn.ts'

export const PYTHON = path.join(REPO_ROOT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
export const hasPython = existsSync(PYTHON)
if (!hasPython && process.env.CI) throw new Error(`no ${PYTHON}: run npm ci, or node setup/setup-python.js`)

export const EXPERIMENT = 'context-a-b-a'
/**
 * The runtime with more patience: a computer with much to do can hold up the heartbeats for longer than the valve stays free and a trial
 * counts (rule B2 of the protocol), and the frames and answers for longer than a session bears
 */
const RUNTIME = `
import sys
from threemaze.link import server, telemetry
from threemaze.runtime import guard, process
server.WATCHDOG_MS, server.SILENT_S = 3000, 3.0
server.SILENCE_US = 60_000_000
guard.LIMIT_NS = 60_000_000_000
telemetry.SAMPLES_SILENT_S = telemetry.FRAMES_SILENT_S = 60.0
server.LinkServer.__init__.__kwdefaults__["answer_s"] = 4.0
sys.exit(process.main())`
/** A ball that runs at 75 cm/s down the corridor, 250 samples a second: a trial takes 2.1 s, and 2 s lie between two */
const BALL = { periodUs: 4000, trajectory: { kind: 'segments', segments: [{ durationS: 0.3, forwardCmPerS: 75, leftCmPerS: 6 }, { durationS: 0.3, forwardCmPerS: 75, leftCmPerS: -6 }] } }

export async function until<T>(find: () => T | undefined | null | false, seconds = 60): Promise<T> {
  for (const end = performance.now() + 1000 * seconds; ;) {
    const found = find()
    if (found) return found
    if (performance.now() > end) throw new Error(`timed out: ${String(find)}`)
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

export async function realRuntimes() {
  await RAPIER.init()
  const bundle = await buildWorkerBundle(new URL('../../../src/motion/worker.ts', import.meta.url))
  const dir = mkdtempSync(path.join(tmpdir(), 'three-maze-console-runtime-')), closing: Array<() => unknown> = []

  /** Resolves once the runtime listens, as the main process waits for it */
  async function launch(session: string, ball: object = BALL) {
    const rig = JSON.parse(readFileSync(path.join(REPO_ROOT, 'rigs', 'sim.json'), 'utf8')), rigFile = path.join(dir, `${session}.rig.json`)
    Object.assign(rig.devices.ball, ball)
    delete rig.$schema
    mkdirSync(path.join(dir, 'data'), { recursive: true })
    writeFileSync(rigFile, JSON.stringify(rig, null, 2))
    const child = spawn(PYTHON, [
      '-c', RUNTIME, '--rig', rigFile, '--data-root', path.join(dir, 'data'), '--experiment', EXPERIMENT, '--world', 'contextA', '--session-id', session, '--port', '0'
    ], {
      cwd: REPO_ROOT, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', THREEMAZE_SIM: '', THREEMAZE_PARENT_PIPE: '1', THREEMAZE_OPERATOR_TOKEN: TOKEN }
    })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => { output += chunk.toString() })
    const exited = new Promise<number | null>(resolve => child.on('exit', resolve)), kill = () => { if (child.exitCode === null) child.kill() }
    closing.push(kill)
    const port = await until(() => {
      if (child.exitCode !== null) throw new Error(`the runtime exited (${child.exitCode}): ${output}`)
      return /server ready on port (\d+)/.exec(output)?.[1]
    })
    const folder = path.join(dir, 'data', session), access: RuntimeAccess = { url: `ws://127.0.0.1:${port}`, token: TOKEN, folder }
    const read = (name: string) => readFileSync(path.join(folder, name), 'utf8')
    return {
      access, session, exited, kill,
      output: () => output,
      /** All of it stands still, until what it gives is called */
      async hang(): Promise<() => Promise<unknown>> {
        const holder = spawn(PYTHON, [path.join(import.meta.dirname, 'suspend.py'), String(child.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
        const gone = once(holder, 'exit'), [first] = await Promise.race([once(holder.stdout, 'data'), gone])
        if (String(first).trim() !== 'stopped') throw new Error(`the runtime could not be stopped (${first})`)
        closing.push(() => holder.stdin.end())
        return () => {
          holder.stdin.end()
          return gone
        }
      },
      async shutDown(): Promise<number | null> {
        child.stdin.write('shutdown\n')
        return exited
      },
      /** The rows of events.jsonl, and those of a table by their columns */
      events: () => read('events.jsonl').split('\n').filter(Boolean).map(line => JSON.parse(line) as { src: string, kind: string, data: Record<string, any>, [more: string]: any }),
      table(name: string): Array<Record<string, string>> {
        const [head, ...rows] = read(name).trimEnd().split('\n').map(line => line.split('\t'))
        return rows.map(cells => Object.fromEntries(cells.map((cell, i) => [head![i], cell])))
      }
    }
  }

  /** The stimulus window of a session: its worker, and a render host that says when its pictures are there */
  function openStimulus({ access: { url }, session }: Pick<Awaited<ReturnType<typeof launch>>, 'access' | 'session'>) {
    const worker = bundle.start(), channel = new NodeMessageChannel(), statuses: WorkerStatus[] = [], poses: number[] = []
    worker.on('message', (status: WorkerStatus) => statuses.push(status))
    channel.port1.on('message', (message: ToRenderHost) => {
      if (message.type === 'pose') poses.push(message.pose.seq)
      // As the real one does: the runtime waits a quarter of a second for the last of them
      else if (message.type === 'flush') reportFrames()
    })
    worker.postMessage({ ...initOf(shipped(EXPERIMENT), {}, EXPERIMENT), url, session, port: channel.port2 }, [channel.port2])
    const time_origin_us = Math.round(performance.timeOrigin * 1000), us = () => Math.round(performance.now() * 1000)
    const report = (data: object) => channel.port1.postMessage({ type: 'render_report', report: { time_origin_us, ...data } as RenderReportData })
    let frame = 0, from = 0, frames: ReturnType<typeof setInterval> | undefined
    function reportFrames(): void {
      const seq = poses.at(-1) ?? 0
      report({ kind: 'frames', world: 'contextA', frames: Array.from({ length: 30 }, () => {
        const at = from + 16_667 * ++frame
        return { frame, t_raf_us: at, t_start_us: at + 200, t_end_us: at + 1200, epoch: 0, seq, t_dev_us: 4000 * seq, flags: 0 }
      }) })
    }
    const close = async () => {
      clearInterval(frames)
      channel.port1.close()
      await worker.terminate()
    }
    closing.push(close)
    return {
      statuses, close,
      /** Its pictures are loaded, and from now on it draws */
      isReady(): void {
        report({
          kind: 'ready', host: 'main', warmup_us: 812_345, programs: 6, textures: 2, geometries: 12, canvas_width: 1920, canvas_height: 1080, pixel_ratio: 1, refresh_hz: 60,
          settings: { shadows: false }, assets: [{ id: 'experiment', sha256: 'ab'.repeat(32) }]
        })
        from = us()
        frames = setInterval(reportFrames, 500)
      },
      /** Its frames keep time: after this the session begins */
      keepsTime(): void {
        report({ kind: 'clock', phase: 'self_test', pass: true, intervals: 299, median_hz: 60, display_hz: 60, spread_us: 310 })
      }
    }
  }

  return {
    launch, openStimulus,
    async remove(): Promise<void> {
      for (const close of closing) await close()
      bundle.remove()
      await new Promise(resolve => setTimeout(resolve, 300)) // Windows lets go of the files of a process a moment after its end
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
    }
  }
}

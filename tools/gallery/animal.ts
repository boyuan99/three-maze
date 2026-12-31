// The animals that try a ready-made design out, for its tests. The first one walks in the scene designer
// (src/designer/walk), so with the colliders, the mover, the zones and the task engine of a session, but
// without a picture. It either runs the task by itself, or does what a test tells it: go to a zone, wait.
// The second one, the runner, is for whole sessions: it has no body unless it is given one, and an hour of
// its time takes well under a second.
import RAPIER from '@dimforge/rapier3d-compat'
import { compileExperiment } from '../../src/compiler/compileExperiment.ts'
import type { CompileResult, Vec2 } from '../../src/compiler/ir.ts'
import { DEFAULT_RIG, walkableMap } from '../../src/designer/analysis/index.ts'
import { createWalkSession } from '../../src/designer/walk/session.ts'
import type { WalkSession } from '../../src/designer/walk/session.ts'
import { createTrialRun } from '../../src/designer/walk/trialRun.ts'
import type { TrialRunSummary } from '../../src/designer/walk/trialRun.ts'
import { createWalker, DEFAULT_WALKER } from '../../src/designer/walk/walker.ts'
import { createWays } from '../../src/designer/walk/ways.ts'
import type { Way, Ways } from '../../src/designer/walk/ways.ts'
import type { ExperimentFile, Id } from '../../src/experiment/types.ts'
import { createFreeMover } from '../../src/motion/core.ts'
import { instantiate } from '../../src/motion/instantiate.ts'
import type { QueryWorld } from '../../src/motion/instantiate.ts'
import type { ColliderManifest } from '../../src/motion/manifest.ts'
import { createHoverMover } from '../../src/motion/mover.ts'
import { feetAt } from '../../src/motion/standing.ts'
import type { Place } from '../../src/motion/standing.ts'
import { createZones } from '../../src/motion/zones.ts'
import { createCoreTask } from '../../src/task/coreTask.ts'
import type { TaskRenderChange } from '../../src/task/coreTask.ts'
import type { TaskEngine, TaskRecord } from '../../src/task/engine.ts'

export interface Animal {
  readonly session: WalkSession
  /**
   * Walks to the middle of a zone of the present world, or to a point; ends early if the task moves the
   * animal or holds it.
   */
  goTo(target: Id | Vec2): void
  /** Stands still for some seconds. */
  wait(seconds: number): void
  /** The outcomes of the trials so far. */
  outcomes(): Array<Id | null>
  free(): void
}

/** No walk through a design takes longer than this, s. */
const LONGEST = 240

/** The compiled experiment for the Rapier build that is loaded here; throws if it has errors. */
export async function compiled(file: ExperimentFile): Promise<CompileResult> {
  await RAPIER.init()
  const result = compileExperiment(file, { rapierVersion: RAPIER.version() })
  if (!result.ok) throw new Error(result.diagnostics.map(d => `${d.code} ${d.message}`).join('\n'))
  return result
}

/** The ways through each world, worked out when they are first asked for. */
export function waysOf(result: CompileResult): (world: Id) => Ways {
  const known = new Map<Id, Ways>()
  return (id) => {
    let ways = known.get(id)
    if (!ways) {
      const ir = result.worlds[id]!.ir!
      const map = walkableMap(ir, DEFAULT_RIG, { from: Object.keys(ir.world.spawns) })
      known.set(id, ways = createWays(ir.world, map, DEFAULT_RIG))
    }
    return ways
  }
}

/** An animal at the start of a session, to be told where to go; `pace` in cm/s. */
export function createAnimal(result: CompileResult, pace = DEFAULT_WALKER.pace): Animal {
  const session = createWalkSession({ R: RAPIER, result, rig: DEFAULT_RIG })
  const walker = createWalker(session, waysOf(result), DEFAULT_RIG.samplePeriodS, { pace })
  session.step([0, 0, 0]) // the first sample starts the task
  return {
    session,
    goTo(target) {
      const { epoch } = session, until = session.seconds + LONGEST, where = String(target)
      const to = typeof target === 'string' ? { zone: target } : { x: target[0], z: target[1] }
      walker.send({ kind: 'go', to })
      while (walker.errand && session.epoch === epoch && !session.frozen && !session.ended) {
        if (session.seconds > until) throw new Error(`the animal did not get to ${where} within ${LONGEST} s`)
        session.step(walker.sample())
      }
      if (walker.lost) throw new Error(`no way leads to ${where}`)
      walker.send(null)
    },
    wait(seconds) {
      const until = session.seconds + seconds
      while (session.seconds < until && !session.ended) session.step([0, 0, 0])
    },
    outcomes: () => session.trials.map(trial => trial.outcome),
    free: () => session.free(),
  }
}

/** How fast the animal is that runs by itself, cm/s: brisk, so that a trial has fewer samples. */
const BRISK = 50

/** So many trials of an animal that knows the task. */
export function runByItself(result: CompileResult, trials: number): TrialRunSummary {
  const walker = { ...DEFAULT_WALKER, pace: BRISK }
  const run = createTrialRun({ R: RAPIER, result, rig: DEFAULT_RIG, waysOf: waysOf(result), walker, trials })
  return run.advance() ?? run.stop()
}

/**
 * The outcomes of the trials of an animal that goes wrong at every second choice, until `isEnough` of
 * them or `seconds` have passed.
 */
export function runCarelessly(
  result: CompileResult, isEnough: (outcomes: ReadonlyArray<Id | null>) => boolean, seconds: number,
): Array<Id | null> {
  const session = createWalkSession({ R: RAPIER, result, rig: DEFAULT_RIG }), outcomes: Array<Id | null> = []
  const walker = createWalker(session, waysOf(result), DEFAULT_RIG.samplePeriodS, { pace: BRISK, mistakes: 0.5 })
  walker.send({ kind: 'task' })
  while (!session.ended && !walker.lost && session.seconds < seconds) {
    session.step(walker.sample())
    if (session.trials.length === outcomes.length) continue
    outcomes.push(session.trials.at(-1)!.outcome)
    if (isEnough(outcomes)) break
  }
  session.free()
  return outcomes
}

// ---- whole sessions ----

type Of<T extends TaskRecord['type']> = Extract<TaskRecord, { type: T }>

/** A change of world: after how many finished trials, from where to where, to which spawn (null: in place) and when, s. */
export interface Change { after: number, from: Id, to: Id, spawn: Id | null, at: number }

export interface Runner {
  readonly engine: TaskEngine
  /** All that the task did. */
  readonly log: readonly TaskRecord[]
  /** What it changed in the picture. */
  readonly shown: readonly TaskRenderChange[]
  /** The rewards it gave, ms. */
  readonly rewards: readonly number[]
  /** What went wrong with the movement: falls, steps that had to be undone. */
  readonly accidents: readonly string[]
  readonly world: Id
  /** Since the first sample, s. */
  readonly seconds: number
  /** Which way it looks, rad. */
  readonly yaw: number
  /** Whether it can neither see nor run: the screen is black, or the task holds it. */
  readonly isHeld: boolean
  /** The zones it is in. */
  readonly zones: readonly Id[]
  /** Where it stands now, after what the last sample did to it. */
  place(): Vec2
  /** The middle of a zone, or null if this world has none of the name. */
  middleOf(zone: Id): Vec2 | null
  /** One sample in which the ball moves it by [dx, dz], if nothing stops it. */
  sample(dx?: number, dz?: number, seconds?: number): void
  /**
   * Runs to a zone of this world, or to a point, by the shortest way. It is over there, or when the task
   * puts the animal elsewhere, holds it, or ends. To run to a zone where it is already is a mistake: a task
   * takes note of who comes in. `pace` in cm/s.
   */
  to(target: Id | Vec2, pace?: number): Runner
  /** Stands still. */
  wait(seconds: number): Runner
  /** Waits until it can see and run again. For one that lives through many sessions time can go by in larger steps, s. */
  ready(step?: number): Runner
  records<T extends TaskRecord['type']>(type: T): Array<Of<T>>
  switches(): Change[]
  outcomes(): Array<Id | null>
}

/** Seconds from one sample of the ball to the next, and how fast the runner is by itself, cm/s. */
export const SAMPLE = 0.05
const RUN = 40

/** What runners without a body can share, since nothing in it moves: the colliders of a world, and the steps of a way. */
const shared = { colliders: new WeakMap<ColliderManifest, QueryWorld>(), steps: new WeakMap<object, Map<string, Vec2[]>>() }
function collidersOf(manifest: ColliderManifest, isShared: boolean): QueryWorld {
  const colliders = (isShared && shared.colliders.get(manifest)) || instantiate(RAPIER, manifest)
  if (isShared) shared.colliders.set(manifest, colliders)
  return colliders
}

/**
 * A runner at the start of a session. Without a body nothing stops it: it goes by the shortest way over the
 * walkable map, which keeps it off the walls. Where a wall is what matters it needs one.
 */
export function createRunner(result: CompileResult, ways: (world: Id) => Ways, { body = false } = {}): Runner {
  const { worlds, initialWorld, task } = result.ir!, log: TaskRecord[] = [], shown: TaskRenderChange[] = []
  const rewards: number[] = [], accidents: string[] = []
  const bodies = Object.fromEntries(Object.entries(worlds).map(([world, { gravity, fall, spawns }]) => {
    const queries = collidersOf(result.worlds[world]!.manifest!, !body), [x, feetY, z] = spawns.start!.position
    const hover = body ? createHoverMover(RAPIER, queries.world, { x, z, feetY, gravity, fall }) : null
    return [world, {
      mover: hover ?? createFreeMover({ x, z, feetY }), zones: createZones(RAPIER, queries), spawns,
      ...hover ? { feetAt: (place: Place) => feetAt(RAPIER, queries, hover, place) } : {},
    }]
  }))
  const core = createCoreTask({
    worlds: bodies, initialWorld, task: task!, yaw: worlds[initialWorld]!.spawns.start!.yaw,
    log: record => log.push(record), renderState: change => shown.push(change),
    reward: amount => rewards.push('durationMs' in amount ? amount.durationMs : NaN),
    onEvent: ({ type }) => { if (!['zone', 'teleport', 'params'].includes(type)) accidents.push(type) },
  })
  const { engine } = core
  let seq = 0, micros = 0

  function sample(dx = 0, dz = 0, seconds = SAMPLE): void {
    const s = Math.sin(core.yaw), c = Math.cos(core.yaw), dt_us = Math.round(1e6 * seconds)
    const d = [-s * dx - c * dz, -c * dx + s * dz, 0] as const // forward, left, turn
    micros += dt_us
    core.apply({ seq: seq++, seq_source: 'device', t_dev_us: micros, dt_us, d })
  }
  sample() // the first one starts the task

  const place = (): Vec2 => { const { mover } = bodies[core.world]!; return [mover.x, mover.z] }
  function middleOf(zone: Id): Vec2 | null {
    const { position } = worlds[core.world]!.zones[zone] ?? {}
    return position ? [position[0], position[2]] : null
  }
  const isHeld = () => core.freeze.fwd || engine.display === 'blank'
  /** The steps of every way that has been gone, by where they begin and lead: it goes them again without looking. */
  const known = shared.steps.get(ways) ?? new Map<string, Vec2[]>()
  shared.steps.set(ways, known)
  const run: Runner = {
    engine, log, shown, rewards, accidents, place, middleOf, sample,
    get world() { return core.world },
    get seconds() { return micros / 1e6 - SAMPLE },
    get yaw() { return core.yaw },
    get isHeld() { return isHeld() },
    get zones() { return bodies[core.world]!.zones.inside },
    to(target, pace = RUN) {
      const { epoch, world } = core, stride = pace * SAMPLE, { zones } = bodies[world]!
      const isZone = typeof target === 'string', middle = isZone ? middleOf(target) : target
      if (!middle) throw new Error(`${world} has no zone ${target}`)
      const farTo = ([tx, tz]: Vec2) => { const [x, z] = place(); return Math.hypot(tx - x, tz - z) }
      const isThere = () => (isZone ? zones.inside.includes(target) : farTo(middle) < 1e-3)
      if (isZone && isThere()) throw new Error(`the runner is in ${target} already`)
      // With a body it can be pushed off its way, and has to look for it at every step
      const key = [world, target, ...place(), pace].join(), steps = body ? [] : known.get(key) ?? []
      known.set(key, steps)
      let way: Way | null = null
      for (let n = 0; !isThere() && core.epoch === epoch && !engine.ended && !core.freeze.fwd; n++) {
        if (n === steps.length) {
          way ??= ways(world).to(isZone ? { zone: target } : { x: middle[0], z: middle[1] })
          const [x, z] = place(), next = way.ahead(x, z, 2 * stride) ?? middle, far = farTo(next)
          if (n > 5000 || far < 1e-3) throw new Error(`no way to ${target} in ${world} from ${x}, ${z}`)
          const share = Math.min(1, stride / far)
          steps.push([(next[0] - x) * share, (next[1] - z) * share])
        }
        sample(...steps[n]!)
      }
      return run
    },
    wait(seconds) {
      for (let left = seconds; left > 1e-9; left -= SAMPLE) sample()
      return run
    },
    ready(step = SAMPLE) {
      for (let n = 0; !engine.ended && isHeld(); n++) {
        if (n * step > 100) throw new Error(`still held after 100 s, in state ${engine.state}`)
        sample(0, 0, step)
      }
      return run
    },
    records: <T extends TaskRecord['type']>(type: T) => log.filter((r): r is Of<T> => r.type === type),
    switches() {
      let after = 0
      return log.flatMap((r) => {
        if (r.type === 'trial' && r.edge === 'end') after++
        if (r.type !== 'world' || r.edge !== 'switch') return []
        return [{ after, from: r.from, to: r.to, spawn: r.spawn ?? null, at: r.t_dev_us / 1e6 - SAMPLE }]
      })
    },
    outcomes: () => engine.trials.map(trial => trial.outcome),
  }
  return run
}

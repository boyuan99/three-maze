// What the motion worker builds from its init message (./port.ts) before its link opens (plan items
// TS-14, TS-09): for every world a query world with its zones and a mover (./instantiate.ts,
// ./zones.ts, ./mover.ts), and the core that runs on them. With a task that is src/task/coreTask.ts,
// which takes the agent from world to world; without one it is the motion core alone (./core.ts), in
// one world.
//
// The worlds are all built at the start, and what would stop a session at some later sample is
// looked for then, while the scene can still say so and nothing has been recorded:
// - a manifest that is not valid or was made for another Rapier build (ADR-0001 R8);
// - a place where the agent starts or where the task can put it, and which it could not leave (./standing.ts):
//   one inside a solid, because the overlap guard (R6) undoes every move there, or, in a world with
//   "fall": "none", one without a floor, because the mover takes no step without one (R4);
// - a task that names a world, a spawn or a state that is not there, or that the engine cannot run.
//
// A spawn of this kind that the task never uses stops nothing. But an operator can name every spawn
// (src/task/coreTask.ts, perform()), and must not put the agent there: so the core is told of it.
//
// Rapier is passed in, initialised, as to instantiate(), so that the same code runs in the worker
// and in Node.
import type { CompiledSpawn } from '../compiler/ir.ts'
import { createCoreTask, usedSpawns } from '../task/coreTask.ts'
import type { TaskWorld } from '../task/coreTask.ts'
import { createMotionCore } from './core.ts'
import { instantiate } from './instantiate.ts'
import type { Rapier } from './instantiate.ts'
import type { MotionLinkOptions } from './link.ts'
import type { ColliderManifest } from './manifest.ts'
import { createHoverMover } from './mover.ts'
import type { WorkerExperimentInit, WorkerInit } from './port.ts'
import { feetAt, putAt } from './standing.ts'
import type { Place } from './standing.ts'
import { createZones } from './zones.ts'

type CreateCore = MotionLinkOptions['createCore']

/** What an init message says about the worlds and the agent in them. */
export type CoreSource = Pick<WorkerInit, 'manifest' | 'motion' | 'start'>
  | Pick<WorkerExperimentInit, 'experiment' | 'motion'>

const placeOf = ({ position: [x, feetY, z] }: CompiledSpawn): Place => ({ x, feetY, z })

/** What the agent moves in, in one world. */
interface Body extends Pick<TaskWorld, 'mover' | 'zones' | 'feetAt'> {
  /** Puts the agent's feet there. Says why it could not move away again, to go on from "it", or null. */
  put(at: Place): string | null
}

function createBody(R: Rapier, manifest: ColliderManifest, eyeHeight: number): Body {
  if (manifest.rapierVersion !== undefined && manifest.rapierVersion !== R.version()) {
    throw new Error(`the manifest was compiled for Rapier ${manifest.rapierVersion}; this `
      + `worker runs ${R.version()} (ADR-0001 R8)`)
  }
  const queries = instantiate(R, manifest)
  const zones = createZones(R, queries)
  const mover = createHoverMover(R, queries.world, {
    eyeHeight, gravity: manifest.motion?.gravity, fall: manifest.motion?.fall,
  })
  return {
    mover,
    zones,
    feetAt: (place) => feetAt(R, queries, mover, place),
    put: (place) => putAt(queries, mover, place),
  }
}

/** For the start of a session. `what`: the place, in words. */
const cannotStart = (what: string, { x, feetY, z }: Place, why: string) =>
  new Error(`the animal at ${what} (${x}, ${feetY}, ${z}) ${why}`)

/** Does `make`, whose errors then say what it was that did not work. */
function named<T>(what: string, make: () => T): T {
  try {
    return make()
  } catch (error) {
    throw new Error(`${what}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

/** Builds the worlds of an init message; throws, with the reason, if no session can run in them. */
export function prepareCore(R: Rapier, init: CoreSource): CreateCore {
  const { eyeHeight } = init.motion
  /** The motion core alone. */
  const alone = ({ mover, zones }: Body, yaw: number): CreateCore => (epoch, onEvent) =>
    createMotionCore({ mover, zones, yaw, epoch, onEvent })

  if (!('experiment' in init)) {
    const { manifest, start } = init
    return named('the world could not be built', () => {
      const body = createBody(R, manifest, eyeHeight), why = body.put(start)
      if (why) throw cannotStart('its start', start, why)
      return alone(body, start.yaw)
    })
  }

  const { task, worlds, initialWorld } = init.experiment
  if (!Object.hasOwn(worlds, initialWorld)) {
    throw new Error(`there is no world '${initialWorld}' to start in`)
  }
  const { start } = worlds[initialWorld].spawns
  const used = [...(task ? usedSpawns(task, worlds) : []), { world: initialWorld, spawn: 'start' }]
  const build = (id: string) => named(`the world '${id}' could not be built`, () => {
    const { manifest, spawns } = worlds[id]
    const body = createBody(R, manifest, eyeHeight)
    const blocked: Record<string, string> = {}
    for (const name of Object.keys(spawns)) {
      const place = placeOf(spawns[name]), why = body.put(place)
      if (!why) continue
      const isUsed = used.some(({ world, spawn }) => world === id && spawn === name)
      if (isUsed) throw cannotStart(`its spawn point '${name}'`, place, why)
      blocked[name] = `The animal cannot stand on the spawn point "${name}" of the world "${id}": it ${why}.`
    }
    if (id === initialWorld) body.put(placeOf(start)) // it stays where it is put last
    return { ...body, spawns, blocked }
  })
  if (!task) return alone(build(initialWorld), start.yaw)
  const bodies = Object.fromEntries(Object.keys(worlds).map((id) => [id, build(id)]))
  const create: CreateCore = (epoch, onEvent, { log, renderState }) => createCoreTask({
    task, worlds: bodies, initialWorld, yaw: start.yaw, epoch, onEvent, log, renderState,
  })
  // The real one needs the welcome's epoch. This one moves nothing: it shows that the task can run
  named('the task cannot run', () => create(0, () => {}, { log() {}, renderState() {} }))
  return create
}

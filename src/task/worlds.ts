// Several worlds behind one motion core (ADR-0005, Amendment 2026-12-24). The core (src/motion/core.ts)
// knows one mover and one zone sensor and need not know more: here is a mover that passes every call on to
// that of the world the agent is in, and a zone sensor that does the same. A change of world is then a
// teleport of the core, between two samples and with a new epoch, for which the mover underneath has
// been exchanged first.
//
// The zones of a teleport into another world are not those of one within a world: the agent leaves every
// zone it was in, although it did not move out of any, and enters every zone it now stands in, although
// the sensor of that world may remember it there from an earlier visit. So membership is kept here, one
// set for each world, from the changes that the world's sensor reports.
import type { Id } from '../experiment/types.ts'
import type { Mover, ZoneChange, ZoneSensor } from '../motion/core.ts'

/** The parts of a world that a motion core needs. */
export interface WorldParts {
  mover: Mover
  zones?: ZoneSensor
}

export interface WorldChanger {
  /** The world the agent is in. */
  readonly world: Id
  /** For the motion core: the mover and the zones of that world. */
  readonly mover: Mover
  readonly zones: ZoneSensor
  /**
   * Goes on in another world, which can be the same one again. The caller teleports the core right after
   * it: the zones that this reports are those left in the old world, then those entered in the new one.
   */
  enter(world: Id): void
}

const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

export function createWorldChanger(worlds: Readonly<Record<Id, WorldParts>>, start: Id): WorldChanger {
  const partsOf = (world: Id): WorldParts => {
    if (!Object.hasOwn(worlds, world)) throw new TypeError(`there is no world '${world}'`)
    return worlds[world]
  }
  let world = start
  let parts = partsOf(start)
  /** The zones of each world that its sensor takes the agent to be in. */
  const inside = new Map<Id, Set<string>>()
  /** The zones of the old world, from a change of world to the teleport that follows it. */
  let left: string[] | null = null

  const insideOf = (id: Id): Set<string> => {
    let zones = inside.get(id)
    if (!zones) inside.set(id, zones = new Set())
    return zones
  }

  const mover: Mover = {
    get x() { return parts.mover.x },
    get feetY() { return parts.mover.feetY },
    get z() { return parts.mover.z },
    get airborne() { return parts.mover.airborne },
    get contact() { return parts.mover.contact },
    subStep: (dx, dz, n, emit) => parts.mover.subStep(dx, dz, n, emit),
    endSample: (dt, emit) => parts.mover.endSample(dt, emit),
    place: (x, z, feetY) => parts.mover.place(x, z, feetY),
  }

  const zones: ZoneSensor = {
    update(x, feetY, z) {
      const changes = parts.zones?.update(x, feetY, z) ?? []
      const now = insideOf(world)
      for (const { zone, edge } of changes) {
        if (edge === 'enter') now.add(zone)
        else now.delete(zone)
      }
      if (!left) return changes
      const exits = left.map((zone): ZoneChange => ({ zone, edge: 'exit' }))
      left = null
      return [...exits, ...[...now].sort(byId).map((zone): ZoneChange => ({ zone, edge: 'enter' }))]
    },
  }

  return {
    get world() { return world },
    mover,
    zones,
    enter(next) {
      const target = partsOf(next)
      left = [...insideOf(world)].sort(byId)
      world = next
      parts = target
    },
  }
}

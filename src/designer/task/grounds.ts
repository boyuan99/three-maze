// The floors of a world for an animal that runs over them only on paper: for a rehearsal (./rehearse.ts), and
// for the picture of what the animal sees when it comes into a zone. It says in which zones a place lies, and
// what one crosses on the way from there into another zone. The ways are those of the walker of walk mode
// (src/designer/walk/ways.ts), so an animal that rehearses a task goes where one that walks by itself goes.
//
// The ways into a zone are searched once, which takes some milliseconds for a zone of a large floor;
// prepare() does it in slices.
import type { CompiledWorld } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import { distanceTo } from '../analysis/outline.ts'
import type { RigFacts } from '../analysis/rig.ts'
import { roomIn } from '../analysis/room.ts'
import type { Room } from '../analysis/room.ts'
import type { WalkableMap } from '../analysis/walkable.ts'
import { zoneShape } from '../analysis/zoneAccess.ts'
import { createWays } from '../walk/ways.ts'
import type { Goal, Ways } from '../walk/ways.ts'

/** A place on the floor, cm. */
export interface Spot {
  x: number
  z: number
}

/** A border of a zone on a way, so many cm from its beginning. */
export interface Border {
  zone: Id
  edge: 'enter' | 'exit'
  at: number
}

export interface Route {
  /** cm */
  length: number
  /** The borders of all zones that are crossed, in their order. */
  borders: readonly Border[]
  /** The place after so many cm. */
  place(cm: number): Spot
}

/** What a rehearsal has to know of a world. */
export interface Grounds {
  zones: readonly Id[]
  spawn(id: Id): Spot | null
  /** The zones a place lies in. */
  inside(spot: Spot): readonly Id[]
  /** The height of the floor at a place, cm. */
  height(spot: Spot): number
  /** Whether an animal with its feet so high has room at a place: whether it can stay there when it comes from another world. */
  hasRoom(spot: Spot, feet: number): boolean
  /** Whether a way leads from a place into a zone. */
  leads(from: Spot, zone: Id): boolean
  /** The shortest way into a zone, for a place within it out of it and in again; null if none leads there. */
  into(from: Spot, zone: Id): Route | null
  /** The shortest way out of a zone. */
  outOf(from: Spot, zone: Id): Route | null
}

export interface Floors extends Grounds {
  /** Goes on with the search for the ways for about so many milliseconds; true once all are known. */
  prepare(budgetMs?: number): boolean
}

/** How far ahead on its way the animal looks round a bend, cm. */
const LOOK = 6
/** More than any maze has: a way that has not ended after so many corners does not end. */
const MOST_CORNERS = 5_000

export function createFloors(world: CompiledWorld, map: WalkableMap, rig: RigFacts): Floors {
  const zones = Object.entries(world.zones).map(([id, zone]) => ({ id, ...zoneShape(zone) }))
  const known = new Map<string, Route | null>()
  let made: Ways | null = null
  const ways = () => made ??= createWays(world, map, rig)
  let ready = 0
  let room: Room | null = null

  const height = ({ x, z }: Spot) => map.stateAt(x, z).feet ?? 0
  const inside = (spot: Spot): readonly Id[] => {
    const point = height(spot) + rig.zonePoint
    return zones.filter(({ outline, bottom, top }) => point >= bottom && point <= top && distanceTo(outline, spot.x, spot.z) <= 0)
      .map(zone => zone.id)
  }

  /** The way to a goal, from corner to corner; `there`: the border that it has to end with. */
  function follow(from: Spot, goal: Goal, there: Omit<Border, 'at'>): Route | null {
    const way = ways().to(goal)
    if (way.distance(from.x, from.z) === Infinity) return null
    const corners: Spot[] = [from], far: number[] = [0], borders: Border[] = []
    let here = from, now = inside(from)
    while (corners.length < MOST_CORNERS) {
      const next = way.ahead(here.x, here.z, LOOK)
      if (!next) break
      const corner = { x: next[0], z: next[1] }, begins = far.at(-1)!
      const length = Math.hypot(corner.x - here.x, corner.z - here.z)
      if (length < 1e-9) break
      const steps = Math.ceil(length / map.cell)
      for (let i = 1; i <= steps; i++) {
        const share = i / steps
        const then = inside({ x: here.x + (corner.x - here.x) * share, z: here.z + (corner.z - here.z) * share })
        const at = begins + length * share
        for (const zone of now) if (!then.includes(zone)) borders.push({ zone, edge: 'exit', at })
        for (const zone of then) if (!now.includes(zone)) borders.push({ zone, edge: 'enter', at })
        now = then
      }
      corners.push(here = corner)
      far.push(begins + length)
    }
    const length = far.at(-1)!
    // A zone too thin to be hit by one of the steps is crossed all the same
    if (!borders.some(border => border.zone === there.zone && border.edge === there.edge)) borders.push({ ...there, at: length })
    return {
      length, borders,
      place(cm) {
        const next = far.findIndex(at => at >= cm)
        if (next < 0) return corners.at(-1)!
        if (next === 0) return from
        const [a, b] = [corners[next - 1]!, corners[next]!], share = (cm - far[next - 1]!) / (far[next]! - far[next - 1]!)
        return { x: a.x + (b.x - a.x) * share, z: a.z + (b.z - a.z) * share }
      },
    }
  }
  function remembered(key: string, make: () => Route | null): Route | null {
    let route = known.get(key)
    if (route === undefined) known.set(key, route = make())
    return route
  }
  const outOf = (from: Spot, zone: Id) => remembered(
    `${from.x} ${from.z} out of ${zone}`, () => follow(from, { zone, outside: true }, { zone, edge: 'exit' })
  )
  const into = (from: Spot, zone: Id): Route | null => remembered(`${from.x} ${from.z} into ${zone}`, () => {
    if (!inside(from).includes(zone)) return follow(from, { zone }, { zone, edge: 'enter' })
    const out = outOf(from, zone)
    const back = out && into(out.place(out.length), zone)
    return out && back && {
      length: out.length + back.length,
      borders: [...out.borders, ...back.borders.map(border => ({ ...border, at: border.at + out.length }))],
      place: cm => cm <= out.length ? out.place(cm) : back.place(cm - out.length),
    }
  })

  return {
    zones: zones.map(zone => zone.id),
    spawn(id) {
      const position = Object.hasOwn(world.spawns, id) ? world.spawns[id]!.position : null
      return position && { x: position[0], z: position[2] }
    },
    inside, into, outOf, height,
    hasRoom: ({ x, z }, feet) => (room ??= roomIn(world, rig))(x, z, feet) === null,
    leads: (from, zone) => ways().to({ zone }).distance(from.x, from.z) !== Infinity,
    prepare(budgetMs = Infinity) {
      const until = performance.now() + budgetMs
      while (ready < zones.length) {
        if (!ways().to({ zone: zones[ready]!.id }).advance(Math.max(1, until - performance.now()))) return false
        ready++
        if (performance.now() > until) break
      }
      return ready >= zones.length
    },
  }
}

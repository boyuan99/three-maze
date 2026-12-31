// The shortest ways through a world, for the walker (./walker.ts) and for how far it is to a zone. They are
// searched on the net of places where the agent can stand (./net.ts): from the places of a goal the
// distance along the floor spreads over all others (Dijkstra's search), once per goal, and is kept. From
// then on every place knows its way.
//
// A step near a wall counts as longer, so that the ways keep to the middle of corridors and doorways as
// an animal does, and one beside an open edge much longer. From one place to the next the feet may rise
// by a step the agent climbs and sink by one that is not a fall (ADR-0001 R3, R4).
//
// From place to place there are only eight directions, so in the open a way is up to a twelfth longer than
// the straight line, with a bend where none is needed. What is told and walked is therefore the way with
// such bends pulled straight, as far as nothing is in the way: for the distance past every corner, for the
// walker as far off the walls as the way itself is.
//
// The net has one height per place, the highest floor the agent gets to: there are no ways under a bridge
// that can itself be walked on. The search can be done in slices of a few milliseconds, so that it never
// holds up a frame.
import type { CompiledWorld, CompiledZone, Vec2 } from '../../compiler/ir.ts'
import type { Id } from '../../experiment/types.ts'
import { boundsOf, distanceTo } from '../analysis/outline.ts'
import type { Rect } from '../analysis/outline.ts'
import type { RigFacts } from '../analysis/rig.ts'
import type { WalkableMap } from '../analysis/walkable.ts'
import { zoneShape } from '../analysis/zoneAccess.ts'
import type { ZoneShape } from '../analysis/zoneAccess.ts'
import { createNet } from './net.ts'

export type Goal =
  /** Into a zone, or out of it. */
  | { zone: Id, outside?: boolean }
  /** To a point of the floor. */
  | { x: number, z: number }

export interface Way {
  /** Goes on with the search for about so many milliseconds; true once it is complete. */
  advance(budgetMs?: number): boolean
  /**
   * How far it is to walk from a point, cm: to the border of a zone, or to a point itself. 0 at the goal,
   * Infinity if no way leads there. Completes the search, as the two below do.
   */
  distance(x: number, z: number): number
  /** The same as the places count it: up to a twelfth more, but told at once, and less with every step of the way. */
  roughly(x: number, z: number): number
  /**
   * What to head for from a point: the farthest point of the way that can be walked to in a straight line,
   * keeping off the walls; round a bend or where it is narrow, one at most `reach` cm on. Null in the goal
   * and without a way.
   */
  ahead(x: number, z: number, reach: number): Vec2 | null
}

export interface Ways {
  readonly map: WalkableMap
  /** `zones`: those of the world as they stand now, if a setting of the task has moved the side of one. */
  to(goal: Goal, zones?: CompiledWorld['zones']): Way
  /**
   * The nearest point at which the agent can stand, or null if there is none. `free`: a little farther
   * if that is off the walls, as one would put an animal down.
   */
  nearest(x: number, z: number, options?: { free?: boolean }): { x: number, z: number, feetY: number } | null
  /** How near one gets to a point, walking from another: where the way ends that does not lead there. */
  asFarAs(from: { x: number, z: number }, to: { x: number, z: number }): { x: number, z: number }
}

/** The distance to walls that a way keeps where there is room, cm, and how much more a step at the wall counts. */
const MARGIN = 3
const NEAR_WALL = 6
/** A step beside an open edge, off which the agent would fall. */
const NEAR_EDGE = 30
/** Who goes into a zone goes so far, cm, that it is in it and not on its border. */
const INSIDE = 0.5
/** How near to a wall one can go past it, cm: for how far it is, and round a bend where the way itself is narrow. */
const PAST_WALL = 1
/** Who begins nearer to a wall than that gets away from it by at least so much per cm. */
const LEAVING = 0.25
/** Places between two looks at the clock. */
const SLICE = 2000

const length = (dx: number, dz: number) => Math.sqrt(dx * dx + dz * dz)

/** A heap of places by their cost, the cheapest first. */
function createHeap() {
  const places: number[] = [], costs: number[] = []
  return {
    /** What the first one costs; undefined once there is none. */
    least: (): number | undefined => costs[0],
    push(place: number, cost: number): void {
      let at = places.length
      while (at > 0) {
        const up = (at - 1) >> 1
        if (costs[up]! <= cost) break
        places[at] = places[up]!
        costs[at] = costs[up]!
        at = up
      }
      places[at] = place
      costs[at] = cost
    },
    /** Takes out the first one. */
    pop(): number {
      const top = places[0]!, place = places.pop()!, cost = costs.pop()!, size = places.length
      if (!size) return top
      let at = 0
      for (let down = 1; down < size; down = 2 * at + 1) {
        if (down + 1 < size && costs[down + 1]! < costs[down]!) down++
        if (costs[down]! >= cost) break
        places[at] = places[down]!
        costs[at] = costs[down]!
        at = down
      }
      places[at] = place
      costs[at] = cost
      return top
    },
  }
}

export function createWays(world: CompiledWorld, map: WalkableMap, rig: RigFacts): Ways {
  const net = createNet(world, map, rig)
  const { count, x: px, z: pz, feet, room, first, links } = net
  const known = new Map<string, Way>()

  const weight = new Float32Array(count)
  for (let n = 0; n < count; n++) {
    const short = Math.max(0, MARGIN - room[n]!) / MARGIN
    weight[n] = 1 + NEAR_WALL * short * short + (net.isEdge(n) ? NEAR_EDGE : 0)
  }

  const inHeight = ({ bottom, top }: ZoneShape, n: number) => {
    const point = feet[n]! + rig.zonePoint
    return point >= bottom && point <= top
  }

  /** The places of a zone, or those round it for the way out. */
  function placesOf({ outside = false }: Extract<Goal, { zone: Id }>, zone: CompiledZone | undefined): number[] {
    if (!zone) return []
    const shape = zoneShape(zone), { x0, z0, x1, z1 } = boundsOf(shape.outline)
    const round = outside ? INSIDE + 3 * map.cell : 0
    const search = (counts: (n: number) => boolean) => {
      const places: number[] = []
      net.within(x0 - round, z0 - round, x1 + round, z1 + round, (n) => { if (counts(n)) places.push(n) })
      return places
    }
    const off = (n: number) => distanceTo(shape.outline, px[n]!, pz[n]!)
    if (outside) return search(n => !inHeight(shape, n) || off(n) >= Math.max(INSIDE, net.side))
    // A little inside, so that who gets there is in the zone and not on its border. Of a zone too thin or
    // too small for that, the places that touch it: from there one gets in
    for (const most of [-Math.min(INSIDE, 2 * map.cell), 0]) {
      const places = search(n => inHeight(shape, n) && off(n) <= most)
      if (places.length) return places
    }
    return search(n => inHeight(shape, n) && off(n) <= Math.SQRT2 * net.half(n))
  }

  /** Whether one can walk straight from one point to another and keep so far off the walls, cm. */
  function straight(x: number, z: number, tx: number, tz: number, away: number): boolean {
    let last = net.at(x, z)
    if (last < 0 || net.at(tx, tz) < 0) return false
    const far = length(tx - x, tz - z), least = away - net.side, start = room[last]! - net.side
    for (let gone = 0; gone < far;) {
      // Where there is room, on to where it may first be too little: over the links a way is up to 1.09
      // times as long as straight, and a point is up to half a diagonal off the middle of its square
      const stride = (room[last]! - Math.max(least, net.side)) / 1.09 - 2 * Math.SQRT2 * net.half(last)
      gone = Math.min(far, gone + Math.max(stride, net.side / 2))
      const here = net.at(x + ((tx - x) * gone) / far, z + ((tz - z) * gone) / far)
      if (here === last) continue
      if (here < 0 || room[here]! < Math.min(least, start + LEAVING * gone)) return false
      if (stride < net.side / 2 && !net.leads(last, here)) return false
      last = here
    }
    return true
  }

  /** `there`: the zone that the goal names. */
  function search(goal: Goal, there?: CompiledZone): Way {
    // What the way costs with the weights, by which it is found, how long it is, and where it goes on to
    let cost = new Float32Array(count).fill(Infinity)
    const rest = new Float32Array(count).fill(Infinity), onward = new Int32Array(count).fill(-1)
    /** What the search has come to and not gone on from; a place that turns out to be nearer is in it twice. */
    let heap: ReturnType<typeof createHeap> | null = null
    let done = false
    /** The zone it leads into, if it does. */
    const zone = 'zone' in goal && !goal.outside ? there : undefined
    const shape = zone && zoneShape(zone)
    const inside = shape ? Math.min(INSIDE, shape.outline.hu, shape.outline.hv) : 0

    function advance(budgetMs = Infinity): boolean {
      if (done) return true
      const until = performance.now() + budgetMs
      if (!heap) {
        heap = createHeap()
        for (const n of 'x' in goal ? [net.nearest(goal.x, goal.z)] : placesOf(goal, there)) {
          if (n < 0) continue
          cost[n] = 0
          rest[n] = 0
          heap.push(n, 0)
        }
      }
      for (let turn = 1; ; turn++) {
        const taken = heap.least()
        if (taken === undefined) break
        const to = heap.pop()
        if (taken > cost[to]!) continue
        for (let l = first[to]!; l < first[to + 1]!; l++) {
          const from = links[l]!
          if (!net.climbs(from, to)) continue
          const step = length(px[to]! - px[from]!, pz[to]! - pz[from]!)
          // Rounded as the array rounds it: otherwise a place would seem to come nearer again and again
          const total = Math.fround(taken + (step * (weight[to]! + weight[from]!)) / 2)
          if (total >= cost[from]!) continue
          cost[from] = total
          rest[from] = rest[to]! + step
          onward[from] = to
          heap.push(from, total)
        }
        if (turn % SLICE === 0 && performance.now() > until) return false
      }
      done = true
      cost = new Float32Array(0)
      return true
    }

    /** The place from which one goes on at a point; -1 if no way leads on from there. */
    function placeOn(x: number, z: number): number {
      advance()
      const here = net.nearest(x, z)
      return here < 0 || rest[here] === Infinity ? -1 : here
    }

    /**
     * The place `far` cm on along the way, or its last one, and how near the way comes to walls until there,
     * cm, not counting how it gets away from one where it begins.
     */
    function goOn(from: number, far: number): { place: number, off: number } {
      let place = from, off = room[from]!, leaving = true
      while (onward[place]! >= 0 && rest[from]! - rest[place]! < far) {
        place = onward[place]!
        leaving &&= room[place]! >= off
        off = leaving ? room[place]! : Math.min(off, room[place]!)
      }
      return { place, off }
    }

    /**
     * The goal's own point nearest to another, so many cm behind its border; null for the way out of a zone,
     * and where the floor at that point is too low or too high to be in the zone.
     */
    function endFrom(x: number, z: number, behind: number): Vec2 | null {
      if ('x' in goal) return [goal.x, goal.z]
      const end = shape && nearestIn(shape.outline, x, z, behind), there = end ? net.at(end[0], end[1]) : -1
      return end && there >= 0 && inHeight(shape, there) ? end : null
    }

    /** Whether one can walk straight to the goal's point, so far off the walls or as near to them as the way comes. */
    function straightTo([tx, tz]: Vec2, x: number, z: number, here: number, away: number): boolean {
      return straight(x, z, tx, tz, onward[here]! < 0 ? 0 : Math.min(away, goOn(here, Infinity).off))
    }

    /** The farthest place of the way that can be walked to like that, looked for from `least` cm on; -1 if there is none. */
    function farthest(x: number, z: number, here: number, least: number, away: number): number {
      const sees = ({ place, off }: ReturnType<typeof goOn>) => straight(x, z, px[place]!, pz[place]!, Math.min(away, off))
      let seen = -1, far = least
      for (;; far *= 2) {
        const next = goOn(here, far)
        if (next.place === seen) return seen // the way ends there
        if (!sees(next)) break
        seen = next.place
      }
      if (seen < 0) return -1
      // Between the last that is seen and the first that is not
      for (let near = far / 2, k = 0; k < 5; k++) {
        const middle = (near + far) / 2, next = goOn(here, middle)
        if (sees(next)) {
          seen = next.place
          near = middle
        } else far = middle
      }
      return seen
    }

    /** How long the way pulled straight is from a point, going on at the place it belongs to. */
    function pulled(x: number, z: number, here: number): number {
      const end = endFrom(x, z, 0)
      if (end && straightTo(end, x, z, here, PAST_WALL)) return length(end[0] - x, end[1] - z)
      if (onward[here]! < 0) return 0
      const seen = farthest(x, z, here, Math.max(1, 2 * net.side), PAST_WALL), next = seen < 0 ? onward[here]! : seen
      return length(px[next]! - x, pz[next]! - z) + pulled(px[next]!, pz[next]!, next)
    }

    return {
      advance,
      roughly(x, z) {
        const here = placeOn(x, z)
        return here < 0 ? Infinity : rest[here]!
      },
      distance(x, z) {
        const here = placeOn(x, z)
        return here < 0 ? Infinity : pulled(x, z, here)
      },
      ahead(x, z, reach) {
        const here = placeOn(x, z)
        if (here < 0 || (shape && inHeight(shape, here) && distanceTo(shape.outline, x, z) <= 1e-6 - inside)) return null
        const end = endFrom(x, z, inside)
        if (end && straightTo(end, x, z, here, MARGIN)) return end
        if (onward[here]! < 0) return null
        const seen = farthest(x, z, here, reach, MARGIN)
        if (seen >= 0) return [px[seen]!, pz[seen]!]
        // The farthest within reach first, and in the end the next one, whatever is in the way
        const places: number[] = [], away = Math.min(PAST_WALL, goOn(here, reach).off)
        for (let n = onward[here]!; n >= 0; n = onward[n]!) {
          places.unshift(n)
          if (rest[here]! - rest[n]! >= reach) break
        }
        const n = places.find(place => straight(x, z, px[place]!, pz[place]!, away)) ?? places.at(-1)!
        return [px[n]!, pz[n]!]
      },
    }
  }

  return {
    map,
    to(goal, zones = world.zones) {
      // Points are asked for once; the zones again and again
      if ('x' in goal) return search(goal)
      const zone = zones[goal.zone], isMoved = zone !== world.zones[goal.zone]
      const key = `${goal.outside ? 'out of' : 'into'} ${goal.zone}${isMoved ? ` ${zone!.position} ${zone!.size}` : ''}`
      let way = known.get(key)
      if (!way) known.set(key, way = search(goal, zone))
      return way
    },
    nearest(x, z, { free = false } = {}) {
      const near = net.nearest(x, z)
      if (near < 0) return null
      let place = near
      if (free) {
        // Over the floor round the nearest place, half as far again as the margin: where there is the most
        // room for the least way
        const seen = new Set([near])
        let best = Math.min(room[near]!, MARGIN)
        for (const n of seen) {
          const far = length(px[n]! - px[near]!, pz[n]! - pz[near]!), worth = Math.min(room[n]!, MARGIN) - 0.3 * far
          if (worth > best) {
            best = worth
            place = n
          }
          if (far > 1.5 * MARGIN) continue
          for (let l = first[n]!; l < first[n + 1]!; l++) seen.add(links[l]!)
        }
      }
      const [tx, tz] = place === net.at(x, z) ? [x, z] : [px[place]!, pz[place]!]
      return { x: tx, z: tz, feetY: feet[place]! }
    },
    asFarAs(from, to) {
      const way = search(from)
      let best = from, least = length(to.x - from.x, to.z - from.z)
      for (let n = 0; n < count; n++) {
        const far = length(to.x - px[n]!, to.z - pz[n]!)
        if (far >= least || way.roughly(px[n]!, pz[n]!) === Infinity) continue
        least = far
        best = { x: px[n]!, z: pz[n]! }
      }
      return best
    },
  }
}

/** The point of a rectangle nearest to another one, at least so far inside it, or in its middle where it is narrow. */
function nearestIn({ x, z, ux, uz, hu, hv }: Rect, px: number, pz: number, inside: number): Vec2 {
  const within = (value: number, half: number) => {
    const most = Math.max(0, half - inside)
    return Math.max(-most, Math.min(most, value))
  }
  const dx = px - x, dz = pz - z, u = within(dx * ux + dz * uz, hu), v = within(dz * ux - dx * uz, hv)
  return [x + u * ux - v * uz, z + u * uz + v * ux]
}

// Switches of worlds that are to leave the animal where it is, though the other world has no room for it there
// (docs/scene-designer.md, code TM420): from such a place it goes to a spawn point, and in the middle of a run that
// is a jump which nobody meant. In a session it would show only once an animal stands there.
//
// The task says from which world the animal comes and where it can be then (staysOf in ./situation.ts): on a spawn
// point, just past the border of a zone, or anywhere that it gets to. The other world is asked for its room at points
// all over that floor (src/designer/analysis/room.ts, by the rules of the mover).
import type { CompileResult, Vec3 } from '../../compiler/ir.ts'
import { pointer } from '../../experiment/diagnostics.ts'
import type { Diagnostic } from '../../experiment/diagnostics.ts'
import type { ExperimentFile, Id } from '../../experiment/types.ts'
import { distanceTo } from '../analysis/outline.ts'
import type { RigFacts } from '../analysis/rig.ts'
import { roomIn } from '../analysis/room.ts'
import { heightAt } from '../analysis/solids.ts'
import { REACHED } from '../analysis/space.ts'
import type { Space } from '../analysis/space.ts'
import { explore, searchOf, zonesReached } from '../analysis/walkable.ts'
import type { Exploration } from '../analysis/walkable.ts'
import { names } from '../analysis/words.ts'
import { fits, zoneShape } from '../analysis/zoneAccess.ts'
import { staysOf } from './situation.ts'
import type { Spot, Stay } from './situation.ts'

/** How far apart the points are, cm; farther on a floor that would have more than so many of them. */
const SPACING = 0.5
const MOST_POINTS = 40_000
/** Of these, evenly, so many at most from which another world is searched: every part of a floor with a zone in it has some. */
const MOST_STARTS = 4000
/** From this share of the places on it is more than a remark. */
const MOSTLY = 0.5

/** A point where the animal can stand, and how much of the floor it speaks for, cm². */
interface Point { x: number, z: number, feet: number, area: number }

/** Where the animal can be in a world, given what is known about it. */
function pointsOf(space: Space, spots: ReadonlyArray<Spot | null>): Point[] {
  const { world, rig, x0, z0, cell, parts } = space, part = cell / parts
  const points: Point[] = []
  /** Whether a point is one where the animal can be; in the sample that crosses a border it gets at most a stride past it. */
  const counts = spots.flatMap((spot) => {
    if (!spot) return () => true
    if ('spawn' in spot) {
      const position = world.spawns[spot.spawn]?.position
      if (!position) return []
      const [x, y, z] = position, place = space.land(x, z, y)
      if (space.stateOf(place) === REACHED) points.push({ x, z, feet: space.heightOf(place), area: part * part })
      return []
    }
    const zone = world.zones[spot.zone], shape = zone && zoneShape(zone), side = spot.edge === 'enter' ? -1 : 1
    return !shape ? [] : (x: number, z: number, feet: number) => {
      const past = side * distanceTo(shape.outline, x, z)
      return past >= 0 && past <= rig.thinnestZone && fits(space, shape, feet)
    }
  })
  const add = (x: number, z: number, feet: number, area: number) => {
    if (counts.some(isThere => isThere(x, z, feet))) points.push({ x, z, feet, area })
  }
  const places = space.placesOf(REACHED), sides = places.map(place => space.squareOf(place).n * part)
  const apart = Math.max(SPACING, Math.sqrt(sides.reduce((sum, side) => sum + side * side, 0) / MOST_POINTS))
  places.forEach((place, k) => {
    const { i, j, n } = space.squareOf(place), side = sides[k]!, surface = space.surfaceOf(place)
    if (n < parts || parts === 1) {
      const { x, z } = space.pointOf(place)
      return add(x, z, space.heightOf(place), side * side)
    }
    // A whole cell is free all over
    const steps = Math.ceil(side / apart), step = side / steps
    for (let a = 0; a < steps; a++) {
      for (let b = 0; b < steps; b++) {
        const x = x0 + i * part + (a + 0.5) * step, z = z0 + j * part + (b + 0.5) * step
        add(x, z, heightAt(surface, x, z), step * step)
      }
    }
  })
  return points
}

const percent = (share: number): string =>
  share < 0.01 ? 'less than 1 %' : `${share < 1 ? Math.min(99, Math.round(100 * share)) : 100} %`

/**
 * Of the zones to which no way leads in their own world (`missed`, by their JSON Pointers) those that the animal gets to
 * all the same, because the world changes around it: such as the goal behind a door that opens.
 */
export function reachedLater(
  file: ExperimentFile, worlds: CompileResult['worlds'], rig: RigFacts, missed: ReadonlySet<string>
): Set<string> {
  const stays = missed.size ? staysOf(file) : [], entered = new Set(stays.map(stay => stay.to)), later = new Set<string>()
  const all = Object.keys(file.worlds).filter(id => worlds[id]?.ir)
  let anywhere: Set<Id> | null = null
  for (const id of stays.length ? all : []) {
    const zones = Object.keys(file.worlds[id]!.zones ?? {}).map(zone => [zone, pointer('worlds', id, 'zones', zone)] as const)
      .filter(([, at]) => missed.has(at))
    if (!zones.length) continue
    // Into a world that another one can become it may come at any place: there a zone counts that is reached in no world
    const reached = entered.has(id) ? anywhere ??= zonesAround(all, stays, worlds, rig) : zonesAround([id], stays, worlds, rig)
    for (const [zone, at] of zones) if (reached.has(zone)) later.add(at)
  }
  return later
}

/**
 * The zones that the animal gets to from the spawn points of some worlds, in whatever worlds these become around it. Such
 * a world is searched from where the animal is then: its own spawn points may lie on the other side of a door.
 */
function zonesAround(firsts: readonly Id[], stays: readonly Stay[], worlds: CompileResult['worlds'], rig: RigFacts): Set<Id> {
  const searches = new Map(firsts.map(id => [id, searchOf(worlds[id]!.ir!.world, rig)])), entered = new Map<Id, Vec3[]>()
  /** From which search a switch was looked at last. */
  const seen = new Map<Stay, Exploration>()
  // Until no door leads to a new place: the animal may come back into a world on the other side of a wall
  for (let isNew = true; isNew;) {
    isNew = false
    for (const stay of stays) {
      const { from, to, spot, spotIn = from } = stay, there = worlds[to]?.ir?.world, came = searches.get(spotIn)
      if (!there || !came || !searches.has(from) || seen.get(stay) === came) continue
      seen.set(stay, came)
      // Before the animal has been there, the search from its spawn points can say what is where
      const known = searches.get(to), { space } = known ?? searchOf(there, rig), points = pointsOf(came.space, [spot])
      const apart = Math.ceil(points.length / MOST_STARTS), places = new Map<number, Vec3>()
      points.forEach(({ x, z, feet }, i) => {
        // Right beside a thin wall it might be taken to stand behind it
        if (i % apart || space.nearestSolid(x, z, feet, rig.reach)) return
        const place = space.land(x, z, feet)
        if (place >= 0 && !(known && space.stateOf(place) === REACHED)) places.set(place, [x, feet, z])
      })
      if (!places.size) continue
      const at = [...entered.get(to) ?? [], ...places.values()]
      entered.set(to, at)
      searches.set(to, explore(there, rig, firsts.includes(to) ? Object.keys(there.spawns) : [], { coarse: true, at }))
      isNew = true
    }
  }
  return new Set([...searches.values()].flatMap(zonesReached))
}

/** One finding for every switch that finds the animal where the other world has no room, for a compiled experiment. */
export function lintStays(file: ExperimentFile, worlds: CompileResult['worlds'], rig: RigFacts): Diagnostic[] {
  // An action can be come to in several ways: what counts is where the animal can be in any of them
  const switches = new Map<string, { stay: Stay, spots: Array<Spot | null> }>()
  for (const stay of staysOf(file)) {
    const key = JSON.stringify([stay.at, stay.from, stay.to, stay.spotIn]), known = switches.get(key)
    if (known) known.spots.push(stay.spot)
    else switches.set(key, { stay, spots: [stay.spot] })
  }
  const found = new Map<string, Diagnostic>()
  for (const { stay: { at, from, to, spawn, spotIn = from }, spots } of switches.values()) {
    const here = worlds[spotIn]?.ir?.world, there = worlds[to]
    if (!here || !there?.ir) continue
    const room = roomIn(there.ir.world, rig), inTheWay = new Map<Id, number>()
    let all = 0, lost = 0, isFloorless = false
    for (const { x, z, feet, area } of pointsOf(searchOf(here, rig).space, spots)) {
      const why = room(x, z, feet)
      all += area
      if (why === null) continue
      lost += area
      if (why === 'no floor') isFloorless = true
      else inTheWay.set(why.id, (inTheWay.get(why.id) ?? 0) + area)
    }
    if (!lost) continue
    const solids = [...inTheWay].sort((a, b) => b[1] - a[1]).map(([id]) => id), isMost = lost / all >= MOSTLY
    const reasons = [
      ...solids.length ? [`${names(solids)} ${solids.length > 1 ? 'are' : 'is'} in its way`] : [],
      ...isFloorless ? ['it has no floor'] : [],
    ]
    const message = `At ${percent(lost / all)} of the places where the animal can be when "${from}" changes into "${to}", `
      + `${reasons.join(' or ')}, so it is put on spawn point "${spawn}".`
      + (isMost ? ' Build the two worlds in the same place, or let it arrive at a spawn point.' : '')
    const known = found.get(message)
    if (known) known.related!.unshift(at)
    else found.set(message, {
      severity: isMost ? 'warning' : 'info', code: 'TM420', pointer: at, message,
      related: solids.flatMap(id => there.sources[`object:${id}`] ?? []),
    })
  }
  return [...found.values()]
}

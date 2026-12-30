// Whether the agent can be in a zone (ADR-0001 R1): it is in one while the point on its axis 1.15 cm
// above its feet is. So a zone needs a floor under it at the right height, a way to that floor, and
// room for the agent's axis, which stays 0.52 cm off every wall; or it is a zone the agent falls
// through, such as one below an open edge that tells the task about a fall (ADR-0005 F5).
import type { CompiledZone } from '../../compiler/ir.ts'
import { areaOf, boundsMeet, boundsOf, clipPolygon, cornersOf, segmentDistance } from './outline.ts'
import type { Rect } from './outline.ts'
import type { OpenEdge } from './edges.ts'
import { axesOf } from './solids.ts'
import type { Surface } from './solids.ts'
import { REACHED } from './space.ts'
import type { Space } from './space.ts'

export interface ZoneShape {
  outline: Rect
  bottom: number
  top: number
}

/** A zone's outline in the floor plan and its heights; a zone only turns about the vertical. */
export function zoneShape({ position, size, rotation }: CompiledZone): ZoneShape {
  const [x, , z] = axesOf(rotation)[0], length = Math.hypot(x, z)
  return {
    outline: {
      kind: 'rect', x: position[0], z: position[2], ux: x / length, uz: z / length,
      hu: size[0] / 2, hv: size[2] / 2,
    },
    bottom: position[1] - size[1] / 2,
    top: position[1] + size[1] / 2,
  }
}

/** The zone point of an agent standing at `feet` is in the zone's heights. */
export const fits = (space: Space, zone: ZoneShape, feet: number): boolean =>
  feet + space.rig.zonePoint >= zone.bottom - 1e-6 && feet + space.rig.zonePoint <= zone.top + 1e-6

/** How much of a zone's outline lies over a floor, from 0 to 1. */
export function shareOver(floor: Surface, { outline }: ZoneShape): number {
  if (!boundsMeet(floor.bounds, boundsOf(outline))) return 0
  return areaOf(clipPolygon(cornersOf(floor.outline), cornersOf(outline))) / (4 * outline.hu * outline.hv)
}

/** The floors that lie under a zone, whether or not the agent gets to them. */
export const floorsUnder = (space: Space, zone: ZoneShape): Surface[] =>
  space.surfaces.filter(s => shareOver(s, zone) > 1e-6)

/** Whether an agent that falls off an open edge can pass through the zone on its way down. */
export function fallsInto(space: Space, zone: ZoneShape, edge: OpenEdge): boolean {
  const { rig, world } = space
  if (world.fall !== 'gravity') return false
  const start = edge.height + rig.zonePoint
  const end = edge.below ? edge.below.height + rig.zonePoint : -Infinity
  if (zone.bottom >= start || zone.top <= end) return false
  // The way it runs on in the air until it is as deep as the zone's lower side
  const seconds = Math.sqrt((2 * (start - Math.max(zone.bottom, end))) / Math.abs(world.gravity))
  const range = rig.reach + rig.maxSpeed * (seconds + rig.samplePeriodS)
  return segmentDistance(zone.outline, edge.from[0], edge.from[1], edge.to[0], edge.to[1]) <= range
}

const isRoomAt = (space: Space, zone: ZoneShape, place: number): boolean =>
  fits(space, zone, space.heightOf(place)) && space.hasRoomIn(place, zone.outline)

/** Whether some floor under the zone has room for the agent inside it, whether or not it gets there. */
export const hasRoom = (space: Space, zone: ZoneShape): boolean =>
  space.surfaces.flatMap(floor => space.placesOn(floor, zone.outline)).some(place => isRoomAt(space, zone, place))

/** Whether the agent can walk into the zone, or land in it. */
export const walksInto = (space: Space, zone: ZoneShape): boolean =>
  space.placesIn(zone.outline).some(place => space.stateOf(place) === REACHED && isRoomAt(space, zone, place))

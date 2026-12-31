// The sides of zones that stand where a setting says (Zone.edges, src/experiment/edges.ts), as a change of the experiment
// leaves them: the setting has the last word. A zone that is moved stays where its side is held and slides along the
// other axes; one that is stretched gives way at the other side; and where a setting starts elsewhere, its zones follow.
import { axisOf, boxWith, isUpper, movedSides } from '../../experiment/edges.ts'
import type { EdgePlace, ExperimentFile, Id, Vec3, World, Zone, ZoneEdge } from '../../experiment/types.ts'

/** A place for a zone, but along the axes on which a setting holds one of its sides the one that it has. */
export const heldAt = (zone: Zone, wanted: Readonly<Vec3>): Vec3 =>
  wanted.map((value, axis) => movedSides(zone).some(([side]) => axisOf(side) === axis) ? zone.position[axis]! : value) as Vec3

/** Which side of a zone moves if it is to be stretched along an axis: 0 for both, null if a setting holds what would move. */
export function freeSide(zone: Zone, axis: 0 | 1 | 2, side: -1 | 0 | 1): -1 | 0 | 1 | null {
  const held = movedSides(zone).filter(([one]) => axisOf(one) === axis).map(([one]) => isUpper(one) ? 1 : -1)
  if (held.length === 0) return side
  if (held.length === 2 || side === held[0]) return null
  return held[0] === 1 ? -1 : 1
}

/** The same sides of a zone that is mirrored in the plane where the coordinate of an axis is 0. */
export function mirroredEdges(edges: NonNullable<Zone['edges']>, axis: 'x' | 'z'): NonNullable<Zone['edges']> {
  return Object.fromEntries(Object.entries(edges).map(([side, place]): [string, EdgePlace] => {
    if (side[1] !== axis) return [side, place]
    const { times = 1, ...rest } = place
    return [`${side[0] === '+' ? '-' : '+'}${axis}`, times === -1 ? rest : { ...rest, times: -times }]
  }))
}

/** Puts another zone in the place of each, in all worlds of a draft. Those that are not being edited are frozen, so a changed one is a copy. */
function changeZones(file: ExperimentFile, change: (zone: Zone) => Zone): void {
  for (const [id, world] of Object.entries(file.worlds)) {
    const changed = Object.entries(world.zones ?? {}).flatMap(([name, zone]) => {
      const next = zone.edges ? change(zone) : zone
      return next === zone ? [] : [[name, next] as const]
    })
    if (!changed.length) continue
    if (Object.isFrozen(world)) file.worlds[id] = { ...world, zones: { ...world.zones, ...Object.fromEntries(changed) } }
    else Object.assign(world.zones!, Object.fromEntries(changed))
  }
}

/** The sides go to where their settings start now. A zone that would be no box stays: the checks say what is wrong with it. */
export function followSettings(file: ExperimentFile): void {
  const { variables = {} } = file.task ?? {}
  const startOf = (id: Id) => Object.hasOwn(variables, id) && 'initial' in variables[id]! ? variables[id].initial : undefined
  changeZones(file, (zone) => {
    const { position, size } = boxWith(zone, startOf)
    const isSame = [0, 1, 2].every(axis => position[axis] === zone.position[axis] && size[axis] === zone.size[axis])
    return isSame || !size.every(extent => extent > 0) ? zone : { ...zone, position, size }
  })
}

/** What follows a variable goes on doing so under its new name. */
export const renameFollowed = (file: ExperimentFile, from: Id, to: Id): void => changeZones(file, (zone) => {
  const edges = Object.entries(zone.edges!)
  if (!edges.some(([, place]) => place.var === from)) return zone
  return { ...zone, edges: Object.fromEntries(edges.map(([side, place]) => [side, place.var === from ? { ...place, var: to } : place])) }
})

/** The sides that follow a variable, with their zones and worlds. */
export interface Followed { world: Id, zone: Id, side: ZoneEdge, place: EdgePlace }
export const followedBy = ({ worlds }: { worlds: Readonly<Record<Id, Pick<World, 'zones'>>> }, variable: Id): Followed[] =>
  Object.entries(worlds).flatMap(([world, { zones = {} }]) => Object.entries(zones).flatMap(([zone, value]) =>
    movedSides(value).flatMap(([side, place]) => place.var === variable ? [{ world, zone, side, place }] : [])))

/** Lets the sides that follow a variable stand still where they are; gives how many. */
export function letGo(file: ExperimentFile, variable: Id): number {
  const { length } = followedBy(file, variable)
  changeZones(file, (zone) => {
    const { edges = {}, ...rest } = zone, left = Object.entries(edges).filter(([, place]) => place.var !== variable)
    if (left.length === Object.keys(edges).length) return zone
    return left.length ? { ...rest, edges: Object.fromEntries(left) } : rest
  })
  return length
}

/** What a side stands at, as a formula: 'endCm', '−endCm', '2 × endCm'. */
export const placeText = ({ var: id, times = 1 }: EdgePlace): string =>
  times === 1 ? id : times === -1 ? `\u2212${id}` : `${String(times).replace('-', '\u2212')} \u00d7 ${id}`
